import { Router, type Request, type Response } from "express";
import { prisma } from "@priscify/db";
import {
  assertDoctorOwnership,
  assertSameClinic,
  BadRequestError,
  canDoctorTransitionQueue,
  ConflictError,
  NotFoundError,
  queueTransitionSchema,
} from "@priscify/shared";
import { writeAuditLog } from "../../lib/audit";
import { invalidateSessionQueueCache } from "../../lib/redis";
import { getClinicDateString } from "../../lib/timezone";
import { authenticate } from "../../middleware/authenticate";
import { requireRoles } from "../../middleware/authorize";
import { ensureDailySlotsForClinic } from "../slots/slotMaterializer";

export const queueRouter = Router();

queueRouter.get(
  "/reception/queue",
  authenticate,
  requireRoles("RECEPTIONIST"),
  async (req: Request, res: Response, next) => {
    try {
      const clinicId = req.user!.clinicId!;
      const slotId = typeof req.query.slotId === "string" ? req.query.slotId : "";
      if (!slotId) {
        throw new BadRequestError("MISSING_SLOT_ID", "slotId query parameter is required");
      }

      const slot = await prisma.doctorSlot.findFirst({
        where: { id: slotId, clinicId },
        include: {
          doctor: { select: { id: true, fullName: true, specialization: true } },
        },
      });
      if (!slot) throw new NotFoundError("SLOT_NOT_FOUND");

      const entries = await prisma.queueEntry.findMany({
        where: { slotId, clinicId },
        orderBy: { tokenNumber: "asc" },
        select: {
          id: true,
          tokenNumber: true,
          displayToken: true,
          status: true,
          version: true,
          patient: { select: { id: true, mrn: true, fullName: true, phone: true } },
          appointment: {
            select: {
              id: true,
              status: true,
              reason: true,
              prescription: { select: { pdfStatus: true } },
            },
          },
        },
      });

      res.json({ slot, entries });
    } catch (error) {
      next(error);
    }
  }
);

queueRouter.get(
  "/doctor/slots",
  authenticate,
  requireRoles("DOCTOR"),
  async (req: Request, res: Response, next) => {
    try {
      const clinicId = req.user!.clinicId!;
      const doctorId = req.user!.sub;
      const clinic = await prisma.clinic.findUnique({
        where: { id: clinicId },
        select: { timezone: true },
      });
      if (!clinic) throw new NotFoundError("CLINIC_NOT_FOUND");

      const dateStr =
        typeof req.query.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date)
          ? req.query.date
          : getClinicDateString(clinic.timezone);

      await ensureDailySlotsForClinic(clinicId, dateStr, doctorId);

      const slots = await prisma.doctorSlot.findMany({
        where: {
          clinicId,
          doctorId,
          slotDate: new Date(`${dateStr}T00:00:00.000Z`),
        },
        orderBy: { startsAt: "asc" },
      });

      res.json({ date: dateStr, slots });
    } catch (error) {
      next(error);
    }
  }
);

queueRouter.get(
  "/doctor/queue",
  authenticate,
  requireRoles("DOCTOR"),
  async (req: Request, res: Response, next) => {
    try {
      const clinicId = req.user!.clinicId!;
      const doctorId = req.user!.sub;
      const slotId = typeof req.query.slotId === "string" ? req.query.slotId : "";
      if (!slotId) {
        throw new BadRequestError("MISSING_SLOT_ID", "slotId query parameter is required");
      }

      const slot = await prisma.doctorSlot.findUnique({ where: { id: slotId } });
      if (!slot) throw new NotFoundError("SLOT_NOT_FOUND");
      assertSameClinic(clinicId, slot.clinicId);
      assertDoctorOwnership(doctorId, slot.doctorId);

      const entries = await prisma.queueEntry.findMany({
        where: {
          slotId,
          clinicId,
          doctorId,
          status: { in: ["WAITING", "SKIPPED"] },
        },
        orderBy: { tokenNumber: "asc" },
        select: {
          id: true,
          tokenNumber: true,
          displayToken: true,
          status: true,
          version: true,
          patient: {
            select: {
              id: true,
              mrn: true,
              fullName: true,
              email: true,
              phone: true,
              gender: true,
              dateOfBirth: true,
            },
          },
          appointment: {
            select: {
              id: true,
              status: true,
              reason: true,
              createdAt: true,
            },
          },
        },
      });

      const counts = await prisma.queueEntry.groupBy({
        by: ["status"],
        where: { slotId, clinicId, doctorId },
        _count: { _all: true },
      });

      const summary = { WAITING: 0, SKIPPED: 0, COMPLETED: 0, CANCELLED: 0 };
      for (const row of counts) {
        summary[row.status] = row._count._all;
      }

      res.json({ slot, entries, summary });
    } catch (error) {
      next(error);
    }
  }
);

queueRouter.get(
  "/doctor/history",
  authenticate,
  requireRoles("DOCTOR"),
  async (req: Request, res: Response, next) => {
    try {
      const clinicId = req.user!.clinicId!;
      const doctorId = req.user!.sub;
      const clinic = await prisma.clinic.findUnique({
        where: { id: clinicId },
        select: { timezone: true },
      });
      if (!clinic) throw new NotFoundError("CLINIC_NOT_FOUND");

      const dateStr =
        typeof req.query.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date)
          ? req.query.date
          : getClinicDateString(clinic.timezone);

      const closed = await prisma.queueEntry.findMany({
        where: {
          clinicId,
          doctorId,
          status: "COMPLETED",
          slot: { slotDate: new Date(`${dateStr}T00:00:00.000Z`) },
        },
        orderBy: [{ completedAt: "desc" }],
        select: {
          id: true,
          displayToken: true,
          completedAt: true,
          slot: { select: { sessionType: true, startsAt: true, endsAt: true } },
          patient: { select: { id: true, mrn: true, fullName: true, email: true } },
          appointment: {
            select: {
              id: true,
              reason: true,
              prescription: {
                select: {
                  id: true,
                  diagnosis: true,
                  pdfStatus: true,
                  createdAt: true,
                },
              },
            },
          },
        },
      });

      res.json({ date: dateStr, history: closed });
    } catch (error) {
      next(error);
    }
  }
);

queueRouter.get(
  "/doctor/patients/:patientId/prescriptions",
  authenticate,
  requireRoles("DOCTOR"),
  async (req: Request, res: Response, next) => {
    try {
      const clinicId = req.user!.clinicId!;
      const patientId = String(req.params.patientId);

      const patient = await prisma.patient.findFirst({
        where: { id: patientId, clinicId },
        select: { id: true, mrn: true, fullName: true, gender: true, dateOfBirth: true },
      });
      if (!patient) throw new NotFoundError("PATIENT_NOT_FOUND");

      const prescriptions = await prisma.prescription.findMany({
        where: { clinicId, patientId },
        orderBy: { createdAt: "desc" },
        take: 25,
        select: {
          id: true,
          diagnosis: true,
          clinicalNotes: true,
          medications: true,
          pdfStatus: true,
          createdAt: true,
          doctor: { select: { id: true, fullName: true, specialization: true } },
        },
      });

      res.json({ patient, prescriptions });
    } catch (error) {
      next(error);
    }
  }
);

queueRouter.patch(
  "/doctor/queue/:entryId/transition",
  authenticate,
  requireRoles("DOCTOR"),
  async (req: Request, res: Response, next) => {
    try {
      const clinicId = req.user!.clinicId!;
      const doctorId = req.user!.sub;
      const entryId = String(req.params.entryId);
      const input = queueTransitionSchema.parse(req.body);

      let slotIdToInvalidate = "";
      let entryIdsToInvalidate: string[] = [];

      const updatedEntry = await prisma.$transaction(async (tx) => {
        const entry = await tx.queueEntry.findUnique({ where: { id: entryId } });
        if (!entry) throw new NotFoundError("QUEUE_ENTRY_NOT_FOUND");

        assertSameClinic(clinicId, entry.clinicId);
        assertDoctorOwnership(doctorId, entry.doctorId);

        if (!canDoctorTransitionQueue(entry.status, input.targetStatus)) {
          throw new ConflictError(
            "INVALID_QUEUE_TRANSITION",
            `Cannot transition from ${entry.status} to ${input.targetStatus}`
          );
        }

        const isClosing = input.targetStatus === "COMPLETED";
        const now = new Date();

        // Optimistic lock enforcement on version
        const updated = await tx.queueEntry.update({
          where: {
            id: entry.id,
            version: input.expectedVersion,
          },
          data: {
            status: input.targetStatus,
            completedAt: isClosing ? now : entry.completedAt,
            version: { increment: 1 },
          },
        });

        if (isClosing) {
          await tx.appointment.update({
            where: { id: entry.appointmentId },
            data: {
              status: "COMPLETED",
              completedAt: now,
              version: { increment: 1 },
            },
          });
        }

        slotIdToInvalidate = entry.slotId;
        const peers = await tx.queueEntry.findMany({
          where: { slotId: entry.slotId, status: { in: ["WAITING", "SKIPPED"] } },
          select: { id: true },
        });
        entryIdsToInvalidate = [...new Set([entry.id, ...peers.map((p) => p.id)])];

        await tx.outboxEvent.createMany({
          data: [
            ...(isClosing
              ? [
                  {
                    aggregateType: "QUEUE_ENTRY",
                    aggregateId: entry.id,
                    eventType: "CONSULTATION_COMPLETED",
                    correlationId: req.requestId,
                    payload: {
                      clinicId,
                      slotId: entry.slotId,
                      doctorId,
                      queueEntryId: entry.id,
                      reason: "COMPLETED",
                    },
                  },
                ]
              : []),
            {
              aggregateType: "QUEUE",
              aggregateId: entry.slotId,
              eventType: "QUEUE_UPDATED",
              correlationId: req.requestId,
              payload: {
                clinicId,
                slotId: entry.slotId,
                doctorId,
                entryIds: entryIdsToInvalidate,
              },
            },
          ],
        });

        await writeAuditLog(tx, {
          clinicId,
          actorId: doctorId,
          actorRole: req.user!.role,
          action: isClosing ? "APPOINTMENT_CLOSED_BY_DOCTOR" : `QUEUE_${input.targetStatus}`,
          resourceType: "QUEUE_ENTRY",
          resourceId: entry.id,
          ipAddress: req.ip,
          userAgent: req.get("user-agent"),
          metadata: { from: entry.status, to: input.targetStatus },
        });

        return updated;
      });

      if (slotIdToInvalidate) {
        await invalidateSessionQueueCache(slotIdToInvalidate, entryIdsToInvalidate);
      }

      res.json({ entry: updatedEntry });
    } catch (error) {
      next(error);
    }
  }
);
