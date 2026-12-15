import { Router, type Request, type Response } from "express";
import { Prisma, prisma } from "@priscify/db";
import {
  BadRequestError,
  ConflictError,
  createAppointmentSchema,
  formatDisplayToken,
  NotFoundError,
  type SessionType,
} from "@priscify/shared";
import { signPatientQueueToken } from "@priscify/shared/server";
import { config } from "../../config";
import { writeAuditLog } from "../../lib/audit";
import { invalidateSessionQueueCache } from "../../lib/redis";
import { formatSlotDateOnly, getClinicDateString } from "../../lib/timezone";
import { authenticate } from "../../middleware/authenticate";
import { requireRoles } from "../../middleware/authorize";
import { requireIdempotency } from "../../middleware/idempotency";
import { ensureDailySlotsForClinic } from "../slots/slotMaterializer";

export const appointmentsRouter = Router();

interface LockedSlotRow {
  id: string;
  clinic_id: string;
  doctor_id: string;
  slot_date: Date;
  session_type: SessionType;
  starts_at: Date;
  ends_at: Date;
  max_capacity: number;
  booked_count: number;
  next_token_number: number;
  status: "AVAILABLE" | "FULL" | "BLOCKED";
  version: number;
}

appointmentsRouter.get(
  "/doctors",
  authenticate,
  requireRoles("RECEPTIONIST"),
  async (req: Request, res: Response, next) => {
    try {
      const clinicId = req.user!.clinicId!;
      const doctors = await prisma.user.findMany({
        where: { clinicId, role: "DOCTOR", isActive: true },
        orderBy: { fullName: "asc" },
        select: {
          id: true,
          fullName: true,
          specialization: true,
          avgConsultMinutes: true,
        },
      });
      res.json({ doctors });
    } catch (error) {
      next(error);
    }
  }
);

appointmentsRouter.get(
  "/slots",
  authenticate,
  requireRoles("RECEPTIONIST", "DOCTOR"),
  async (req: Request, res: Response, next) => {
    try {
      const clinicId = req.user!.clinicId!;
      const clinic = await prisma.clinic.findUnique({
        where: { id: clinicId },
        select: { timezone: true },
      });
      if (!clinic) throw new NotFoundError("CLINIC_NOT_FOUND");

      const dateStr =
        typeof req.query.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date)
          ? req.query.date
          : getClinicDateString(clinic.timezone);

      const doctorFilter =
        req.user!.role === "DOCTOR"
          ? req.user!.sub
          : typeof req.query.doctorId === "string" && req.query.doctorId
            ? req.query.doctorId
            : undefined;

      await ensureDailySlotsForClinic(clinicId, dateStr, doctorFilter);

      const slots = await prisma.doctorSlot.findMany({
        where: {
          clinicId,
          slotDate: new Date(`${dateStr}T00:00:00.000Z`),
          ...(doctorFilter ? { doctorId: doctorFilter } : {}),
        },
        orderBy: [{ startsAt: "asc" }, { doctor: { fullName: "asc" } }],
        include: {
          doctor: {
            select: { id: true, fullName: true, specialization: true },
          },
        },
      });

      res.json({ date: dateStr, slots });
    } catch (error) {
      next(error);
    }
  }
);

appointmentsRouter.get(
  "/appointments",
  authenticate,
  requireRoles("RECEPTIONIST"),
  async (req: Request, res: Response, next) => {
    try {
      const clinicId = req.user!.clinicId!;
      const clinic = await prisma.clinic.findUnique({
        where: { id: clinicId },
        select: { timezone: true },
      });
      if (!clinic) throw new NotFoundError("CLINIC_NOT_FOUND");

      const dateStr =
        typeof req.query.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date)
          ? req.query.date
          : getClinicDateString(clinic.timezone);

      const slotId = typeof req.query.slotId === "string" && req.query.slotId ? req.query.slotId : undefined;

      const appointments = await prisma.appointment.findMany({
        where: {
          clinicId,
          ...(slotId
            ? { slotId }
            : { slot: { slotDate: new Date(`${dateStr}T00:00:00.000Z`) } }),
        },
        orderBy: [{ createdAt: "desc" }],
        select: {
          id: true,
          status: true,
          reason: true,
          createdAt: true,
          completedAt: true,
          cancelledAt: true,
          patient: {
            select: { id: true, mrn: true, fullName: true, phone: true, email: true },
          },
          doctor: {
            select: { id: true, fullName: true, specialization: true },
          },
          slot: {
            select: {
              id: true,
              slotDate: true,
              sessionType: true,
              startsAt: true,
              endsAt: true,
            },
          },
          queueEntry: {
            select: {
              id: true,
              tokenNumber: true,
              displayToken: true,
              status: true,
              tokenVersion: true,
              version: true,
            },
          },
          prescription: {
            select: { pdfStatus: true },
          },
        },
      });

      const enriched = appointments.map((appt) => {
        let patientQueueUrl: string | null = null;
        if (
          appt.queueEntry &&
          (appt.queueEntry.status === "WAITING" || appt.queueEntry.status === "SKIPPED")
        ) {
          const expSec = Math.floor(appt.slot.endsAt.getTime() / 1000) + 12 * 60 * 60;
          const token = signPatientQueueToken(
            {
              sub: appt.queueEntry.id,
              aid: appt.id,
              sid: appt.slot.id,
              cid: clinicId,
              did: appt.doctor.id,
              tv: appt.queueEntry.tokenVersion,
            },
            config.patientTokenSecret,
            expSec
          );
          patientQueueUrl = `/queue/${token}`;
        }

        return {
          ...appt,
          patientQueueUrl,
        };
      });

      res.json({ date: dateStr, appointments: enriched });
    } catch (error) {
      next(error);
    }
  }
);

appointmentsRouter.post(
  "/appointments",
  authenticate,
  requireRoles("RECEPTIONIST"),
  requireIdempotency,
  async (req: Request, res: Response, next) => {
    try {
      const clinicId = req.user!.clinicId!;
      const input = createAppointmentSchema.parse(req.body);

      const activeEntriesInSlot: string[] = [];

      const responsePayload = await prisma.$transaction(async (tx) => {
        // Pessimistic row lock on capacity-based DoctorSlot row
        const lockedSlots = await tx.$queryRaw<LockedSlotRow[]>`
          SELECT id, clinic_id, doctor_id, slot_date, session_type, starts_at, ends_at,
                 max_capacity, booked_count, next_token_number, status, version
          FROM doctor_slots
          WHERE id = ${input.slotId}::uuid AND clinic_id = ${clinicId}::uuid
          FOR UPDATE
        `;

        const slot = lockedSlots[0];
        if (!slot) {
          throw new NotFoundError("SLOT_NOT_FOUND", "Doctor session slot not found");
        }
        if (slot.status === "BLOCKED") {
          throw new ConflictError("SLOT_BLOCKED", "This session slot is currently blocked");
        }
        if (slot.booked_count >= slot.max_capacity || slot.status === "FULL") {
          throw new ConflictError(
            "SLOT_CAPACITY_FULL",
            "Maximum appointment capacity has been reached for this session"
          );
        }

        const patient = await tx.patient.findFirst({
          where: { id: input.patientId, clinicId },
        });
        if (!patient) {
          throw new NotFoundError("PATIENT_NOT_FOUND", "Patient not found in this clinic");
        }

        const clinic = await tx.clinic.findUnique({
          where: { id: clinicId },
          select: { name: true, timezone: true },
        });
        const doctor = await tx.user.findUnique({
          where: { id: slot.doctor_id },
          select: { fullName: true },
        });

        const tokenNumber = slot.next_token_number;
        const displayToken = formatDisplayToken(slot.session_type, tokenNumber);
        const nextBookedCount = slot.booked_count + 1;
        const nextSlotStatus = nextBookedCount >= slot.max_capacity ? "FULL" : "AVAILABLE";

        const appointment = await tx.appointment.create({
          data: {
            clinicId,
            patientId: patient.id,
            doctorId: slot.doctor_id,
            slotId: slot.id,
            bookedByUserId: req.user!.sub,
            status: "BOOKED",
            reason: input.reason ?? null,
          },
        });

        const queueEntry = await tx.queueEntry.create({
          data: {
            clinicId,
            appointmentId: appointment.id,
            slotId: slot.id,
            doctorId: slot.doctor_id,
            patientId: patient.id,
            tokenNumber,
            displayToken,
            status: "WAITING",
            tokenVersion: 1,
          },
        });

        await tx.doctorSlot.update({
          where: { id: slot.id },
          data: {
            bookedCount: nextBookedCount,
            nextTokenNumber: tokenNumber + 1,
            status: nextSlotStatus,
            version: { increment: 1 },
          },
        });

        const peers = await tx.queueEntry.findMany({
          where: { slotId: slot.id, status: { in: ["WAITING", "SKIPPED"] } },
          select: { id: true },
        });
        for (const p of peers) {
          activeEntriesInSlot.push(p.id);
        }

        const expUnix = Math.floor(slot.ends_at.getTime() / 1000) + 12 * 60 * 60;
        const signedToken = signPatientQueueToken(
          {
            sub: queueEntry.id,
            aid: appointment.id,
            sid: slot.id,
            cid: clinicId,
            did: slot.doctor_id,
            tv: queueEntry.tokenVersion,
          },
          config.patientTokenSecret,
          expUnix
        );
        const patientQueuePath = `/queue/${signedToken}`;
        const patientQueueFullUrl = `${config.appPublicUrl}${patientQueuePath}`;

        await tx.outboxEvent.createMany({
          data: [
            {
              aggregateType: "APPOINTMENT",
              aggregateId: appointment.id,
              eventType: "APPOINTMENT_BOOKED",
              correlationId: req.requestId,
              payload: {
                clinicId,
                clinicName: clinic?.name ?? "Clinic",
                clinicTimezone: clinic?.timezone ?? "Asia/Kolkata",
                appointmentId: appointment.id,
                slotId: slot.id,
                doctorId: slot.doctor_id,
                doctorName: doctor?.fullName ?? "Doctor",
                patientId: patient.id,
                patientName: patient.fullName,
                patientEmail: patient.email,
                sessionType: slot.session_type,
                slotDate: formatSlotDateOnly(slot.slot_date),
                startsAt: slot.starts_at.toISOString(),
                endsAt: slot.ends_at.toISOString(),
                displayToken,
                patientQueueUrl: patientQueueFullUrl,
              },
            },
            {
              aggregateType: "QUEUE",
              aggregateId: slot.id,
              eventType: "QUEUE_UPDATED",
              correlationId: req.requestId,
              payload: {
                clinicId,
                slotId: slot.id,
                doctorId: slot.doctor_id,
                entryIds: activeEntriesInSlot,
              },
            },
          ],
        });

        await writeAuditLog(tx, {
          clinicId,
          actorId: req.user!.sub,
          actorRole: req.user!.role,
          action: "APPOINTMENT_BOOKED",
          resourceType: "APPOINTMENT",
          resourceId: appointment.id,
          ipAddress: req.ip,
          userAgent: req.get("user-agent"),
          metadata: { slotId: slot.id, displayToken, patientId: patient.id },
        });

        const payload = {
          appointment: {
            id: appointment.id,
            status: appointment.status,
            reason: appointment.reason,
            slotId: slot.id,
            doctorId: slot.doctor_id,
            patientId: patient.id,
          },
          queueEntry: {
            id: queueEntry.id,
            tokenNumber: queueEntry.tokenNumber,
            displayToken: queueEntry.displayToken,
            status: queueEntry.status,
            version: queueEntry.version,
          },
          patientQueueUrl: patientQueuePath,
        };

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

      await invalidateSessionQueueCache(input.slotId, activeEntriesInSlot);
      res.status(201).json(responsePayload);
    } catch (error) {
      next(error);
    }
  }
);

appointmentsRouter.patch(
  "/appointments/:id/cancel",
  authenticate,
  requireRoles("RECEPTIONIST"),
  async (req: Request, res: Response, next) => {
    try {
      const clinicId = req.user!.clinicId!;
      const appointmentId = String(req.params.id);

      let slotIdToInvalidate = "";
      let entryIdsToInvalidate: string[] = [];

      const updated = await prisma.$transaction(async (tx) => {
        const appointment = await tx.appointment.findFirst({
          where: { id: appointmentId, clinicId },
          include: { queueEntry: true },
        });

        if (!appointment) {
          throw new NotFoundError("APPOINTMENT_NOT_FOUND", "Appointment not found");
        }
        if (appointment.status === "COMPLETED") {
          throw new ConflictError(
            "CANNOT_CANCEL_COMPLETED",
            "Completed appointments cannot be cancelled"
          );
        }
        if (appointment.status === "CANCELLED") {
          throw new BadRequestError("ALREADY_CANCELLED", "Appointment is already cancelled");
        }

        slotIdToInvalidate = appointment.slotId;

        const lockedSlots = await tx.$queryRaw<LockedSlotRow[]>`
          SELECT id, clinic_id, doctor_id, booked_count, status, version
          FROM doctor_slots
          WHERE id = ${appointment.slotId}::uuid AND clinic_id = ${clinicId}::uuid
          FOR UPDATE
        `;
        const slot = lockedSlots[0];
        if (!slot) throw new NotFoundError("SLOT_NOT_FOUND");

        const cancelledAppt = await tx.appointment.update({
          where: { id: appointment.id },
          data: {
            status: "CANCELLED",
            cancelledAt: new Date(),
            version: { increment: 1 },
          },
        });

        if (appointment.queueEntry) {
          await tx.queueEntry.update({
            where: { id: appointment.queueEntry.id },
            data: {
              status: "CANCELLED",
              tokenVersion: { increment: 1 },
              version: { increment: 1 },
            },
          });
          entryIdsToInvalidate.push(appointment.queueEntry.id);
        }

        const nextBookedCount = Math.max(0, slot.booked_count - 1);
        const nextSlotStatus = slot.status === "BLOCKED" ? "BLOCKED" : "AVAILABLE";

        await tx.doctorSlot.update({
          where: { id: slot.id },
          data: {
            bookedCount: nextBookedCount,
            status: nextSlotStatus,
            version: { increment: 1 },
          },
        });

        const peers = await tx.queueEntry.findMany({
          where: { slotId: slot.id, status: { in: ["WAITING", "SKIPPED"] } },
          select: { id: true },
        });
        entryIdsToInvalidate = [...new Set([...entryIdsToInvalidate, ...peers.map((p) => p.id)])];

        await tx.outboxEvent.createMany({
          data: [
            ...(appointment.queueEntry
              ? [
                  {
                    aggregateType: "QUEUE_ENTRY",
                    aggregateId: appointment.queueEntry.id,
                    eventType: "CONSULTATION_COMPLETED",
                    correlationId: req.requestId,
                    payload: {
                      clinicId,
                      slotId: slot.id,
                      doctorId: slot.doctor_id,
                      queueEntryId: appointment.queueEntry.id,
                      reason: "CANCELLED",
                    },
                  },
                ]
              : []),
            {
              aggregateType: "QUEUE",
              aggregateId: slot.id,
              eventType: "QUEUE_UPDATED",
              correlationId: req.requestId,
              payload: {
                clinicId,
                slotId: slot.id,
                doctorId: slot.doctor_id,
                entryIds: entryIdsToInvalidate,
              },
            },
          ],
        });

        await writeAuditLog(tx, {
          clinicId,
          actorId: req.user!.sub,
          actorRole: req.user!.role,
          action: "APPOINTMENT_CANCELLED",
          resourceType: "APPOINTMENT",
          resourceId: appointment.id,
          ipAddress: req.ip,
          userAgent: req.get("user-agent"),
        });

        return cancelledAppt;
      });

      if (slotIdToInvalidate) {
        await invalidateSessionQueueCache(slotIdToInvalidate, entryIdsToInvalidate);
      }

      res.json({ appointment: updated });
    } catch (error) {
      next(error);
    }
  }
);
