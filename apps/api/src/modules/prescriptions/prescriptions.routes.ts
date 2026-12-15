import { Router, type Request, type Response } from "express";
import { Prisma, prisma } from "@priscify/db";
import {
  AppError,
  assertDoctorOwnership,
  assertSameClinic,
  ConflictError,
  createPrescriptionSchema,
  NotFoundError,
} from "@priscify/shared";
import { buildSignedImageKitUrl, verifyPrescriptionDownloadToken } from "@priscify/shared/server";
import { config } from "../../config";
import { writeAuditLog } from "../../lib/audit";
import { invalidateSessionQueueCache } from "../../lib/redis";
import { authenticate } from "../../middleware/authenticate";
import { requireRoles } from "../../middleware/authorize";
import { requireIdempotency } from "../../middleware/idempotency";
import { rateLimit } from "../../middleware/rateLimit";

export const prescriptionsRouter = Router();

const publicDownloadRateLimit = rateLimit({
  prefix: "rx:download",
  windowMs: 60 * 1000,
  maxRequests: 30,
});

prescriptionsRouter.post(
  "/",
  authenticate,
  requireRoles("DOCTOR"),
  requireIdempotency,
  async (req: Request, res: Response, next) => {
    try {
      const clinicId = req.user!.clinicId!;
      const doctorId = req.user!.sub;
      const input = createPrescriptionSchema.parse(req.body);

      let slotIdToInvalidate = "";
      let entryIdsToInvalidate: string[] = [];

      const responsePayload = await prisma.$transaction(async (tx) => {
        const appointment = await tx.appointment.findUnique({
          where: { id: input.appointmentId },
          include: {
            queueEntry: true,
            prescription: { select: { id: true } },
            patient: { select: { id: true, fullName: true, email: true, mrn: true } },
            slot: { select: { id: true, sessionType: true, slotDate: true } },
          },
        });

        if (!appointment) {
          throw new NotFoundError("APPOINTMENT_NOT_FOUND", "Appointment not found");
        }
        assertSameClinic(clinicId, appointment.clinicId);
        assertDoctorOwnership(doctorId, appointment.doctorId);

        if (appointment.prescription) {
          throw new ConflictError(
            "PRESCRIPTION_ALREADY_EXISTS",
            "An immutable prescription has already been issued for this consultation"
          );
        }

        const queueEntry = appointment.queueEntry;
        if (!queueEntry || (queueEntry.status !== "WAITING" && queueEntry.status !== "SKIPPED")) {
          throw new ConflictError(
            "APPOINTMENT_NOT_OPEN",
            "Only waiting or skipped consultations can be closed with a prescription"
          );
        }

        const now = new Date();

        // Optimistic lock on QueueEntry version
        await tx.queueEntry.update({
          where: {
            id: queueEntry.id,
            version: input.expectedVersion,
          },
          data: {
            status: "COMPLETED",
            completedAt: now,
            version: { increment: 1 },
          },
        });

        await tx.appointment.update({
          where: { id: appointment.id },
          data: {
            status: "COMPLETED",
            completedAt: now,
            version: { increment: 1 },
          },
        });

        const prescription = await tx.prescription.create({
          data: {
            clinicId,
            appointmentId: appointment.id,
            doctorId,
            patientId: appointment.patientId,
            diagnosis: input.diagnosis,
            clinicalNotes: input.clinicalNotes ?? null,
            medications: input.medications as unknown as Prisma.InputJsonValue,
            pdfStatus: "PENDING",
          },
        });

        slotIdToInvalidate = appointment.slotId;
        const peers = await tx.queueEntry.findMany({
          where: { slotId: appointment.slotId, status: { in: ["WAITING", "SKIPPED"] } },
          select: { id: true },
        });
        entryIdsToInvalidate = [...new Set([queueEntry.id, ...peers.map((p) => p.id)])];

        await tx.outboxEvent.createMany({
          data: [
            {
              aggregateType: "QUEUE_ENTRY",
              aggregateId: queueEntry.id,
              eventType: "CONSULTATION_COMPLETED",
              correlationId: req.requestId,
              payload: {
                clinicId,
                slotId: appointment.slotId,
                doctorId,
                queueEntryId: queueEntry.id,
                reason: "COMPLETED",
              },
            },
            {
              aggregateType: "QUEUE",
              aggregateId: appointment.slotId,
              eventType: "QUEUE_UPDATED",
              correlationId: req.requestId,
              payload: {
                clinicId,
                slotId: appointment.slotId,
                doctorId,
                entryIds: entryIdsToInvalidate,
              },
            },
            {
              aggregateType: "PRESCRIPTION",
              aggregateId: prescription.id,
              eventType: "PRESCRIPTION_CREATED",
              correlationId: req.requestId,
              payload: {
                clinicId,
                doctorId,
                appointmentId: appointment.id,
                prescriptionId: prescription.id,
              },
            },
          ],
        });

        await writeAuditLog(tx, {
          clinicId,
          actorId: doctorId,
          actorRole: req.user!.role,
          action: "PRESCRIPTION_CREATED",
          resourceType: "PRESCRIPTION",
          resourceId: prescription.id,
          ipAddress: req.ip,
          userAgent: req.get("user-agent"),
          metadata: { appointmentId: appointment.id, patientId: appointment.patientId },
        });

        const payload = { prescription };
        if (req.idempotencyRecordId) {
          await tx.idempotencyRecord.update({
            where: { id: req.idempotencyRecordId },
            data: {
              status: "COMPLETED",
              statusCode: 201,
              responseBody: payload as unknown as Prisma.InputJsonValue,
            },
          });
        }

        return payload;
      });

      if (slotIdToInvalidate) {
        await invalidateSessionQueueCache(slotIdToInvalidate, entryIdsToInvalidate);
      }

      res.status(201).json(responsePayload);
    } catch (error) {
      next(error);
    }
  }
);

// Public scoped prescription download route (redirect to short-lived 120s ImageKit signed URL)
prescriptionsRouter.get(
  "/download/:downloadToken",
  publicDownloadRateLimit,
  async (req: Request, res: Response, next) => {
    try {
      const token = String(req.params.downloadToken);
      const payload = verifyPrescriptionDownloadToken(token, config.prescriptionDownloadSecret);

      const prescription = await prisma.prescription.findUnique({
        where: { id: payload.sub },
        select: {
          id: true,
          clinicId: true,
          pdfStatus: true,
          imagekitFilePath: true,
        },
      });

      if (!prescription || prescription.clinicId !== payload.cid) {
        throw new NotFoundError("PRESCRIPTION_NOT_FOUND", "Prescription document not found");
      }

      if (prescription.pdfStatus !== "READY" || !prescription.imagekitFilePath) {
        throw new AppError(
          503,
          "PRESCRIPTION_PDF_NOT_READY",
          "Your prescription PDF is still being generated. Please try again in a moment."
        );
      }

      const signedUrl = buildSignedImageKitUrl(prescription.imagekitFilePath, 120);

      await writeAuditLog(prisma, {
        clinicId: prescription.clinicId,
        actorRole: "PATIENT",
        action: "PRESCRIPTION_PDF_DOWNLOADED",
        resourceType: "PRESCRIPTION",
        resourceId: prescription.id,
        ipAddress: req.ip,
        userAgent: req.get("user-agent"),
      });

      res.redirect(302, signedUrl);
    } catch (error) {
      next(error);
    }
  }
);

prescriptionsRouter.get(
  "/:id",
  authenticate,
  requireRoles("DOCTOR"),
  async (req: Request, res: Response, next) => {
    try {
      const clinicId = req.user!.clinicId!;
      const doctorId = req.user!.sub;
      const id = String(req.params.id);

      const prescription = await prisma.prescription.findUnique({
        where: { id },
        include: {
          patient: { select: { id: true, mrn: true, fullName: true, email: true, gender: true } },
          doctor: { select: { id: true, fullName: true, specialization: true, licenseNumber: true } },
        },
      });

      if (!prescription) throw new NotFoundError("PRESCRIPTION_NOT_FOUND");
      assertSameClinic(clinicId, prescription.clinicId);
      assertDoctorOwnership(doctorId, prescription.doctorId);

      res.json({ prescription });
    } catch (error) {
      next(error);
    }
  }
);

prescriptionsRouter.get(
  "/:id/pdf-url",
  authenticate,
  requireRoles("DOCTOR"),
  async (req: Request, res: Response, next) => {
    try {
      const clinicId = req.user!.clinicId!;
      const doctorId = req.user!.sub;
      const id = String(req.params.id);

      const prescription = await prisma.prescription.findUnique({
        where: { id },
        select: {
          id: true,
          clinicId: true,
          doctorId: true,
          pdfStatus: true,
          imagekitFilePath: true,
        },
      });

      if (!prescription) throw new NotFoundError("PRESCRIPTION_NOT_FOUND");
      assertSameClinic(clinicId, prescription.clinicId);
      assertDoctorOwnership(doctorId, prescription.doctorId);

      if (prescription.pdfStatus !== "READY" || !prescription.imagekitFilePath) {
        throw new ConflictError("PRESCRIPTION_PDF_NOT_READY", "Prescription PDF is not ready yet");
      }

      const url = buildSignedImageKitUrl(prescription.imagekitFilePath, 120);
      await writeAuditLog(prisma, {
        clinicId,
        actorId: doctorId,
        actorRole: req.user!.role,
        action: "PRESCRIPTION_PDF_VIEWED",
        resourceType: "PRESCRIPTION",
        resourceId: prescription.id,
        ipAddress: req.ip,
      });

      res.json({ url });
    } catch (error) {
      next(error);
    }
  }
);
