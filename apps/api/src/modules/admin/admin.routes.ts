import bcrypt from "bcryptjs";
import { Router, type Request, type Response } from "express";
import { prisma } from "@priscify/db";
import {
  BadRequestError,
  ConflictError,
  createStaffSchema,
  NotFoundError,
  updateClinicSettingsSchema,
  upsertSessionScheduleSchema,
} from "@priscify/shared";
import { writeAuditLog } from "../../lib/audit";
import { formatSlotDateOnly, getClinicDateString, zonedDateTimeToUtc } from "../../lib/timezone";
import { authenticate } from "../../middleware/authenticate";
import { requireRoles } from "../../middleware/authorize";

export const adminRouter = Router();
adminRouter.use(authenticate, requireRoles("ADMIN"));

adminRouter.get("/clinic", async (req: Request, res: Response, next) => {
  try {
    const clinicId = req.user!.clinicId!;
    const clinic = await prisma.clinic.findUnique({ where: { id: clinicId } });
    if (!clinic) throw new NotFoundError("CLINIC_NOT_FOUND");
    res.json({ clinic });
  } catch (error) {
    next(error);
  }
});

adminRouter.patch("/clinic", async (req: Request, res: Response, next) => {
  try {
    const clinicId = req.user!.clinicId!;
    const input = updateClinicSettingsSchema.parse(req.body);

    const clinic = await prisma.$transaction(async (tx) => {
      const updated = await tx.clinic.update({
        where: { id: clinicId },
        data: {
          defaultConsultMinutes: input.defaultConsultMinutes,
          ...(input.address !== undefined ? { address: input.address } : {}),
          ...(input.phone !== undefined ? { phone: input.phone } : {}),
        },
      });
      await writeAuditLog(tx, {
        clinicId,
        actorId: req.user!.sub,
        actorRole: req.user!.role,
        action: "CLINIC_SETTINGS_UPDATED",
        resourceType: "CLINIC",
        resourceId: clinicId,
        ipAddress: req.ip,
      });
      return updated;
    });

    res.json({ clinic });
  } catch (error) {
    next(error);
  }
});

adminRouter.get("/staff", async (req: Request, res: Response, next) => {
  try {
    const clinicId = req.user!.clinicId!;
    const staff = await prisma.user.findMany({
      where: { clinicId },
      orderBy: [{ role: "asc" }, { fullName: "asc" }],
      select: {
        id: true,
        email: true,
        fullName: true,
        role: true,
        specialization: true,
        licenseNumber: true,
        avgConsultMinutes: true,
        isActive: true,
        createdAt: true,
      },
    });
    res.json({ staff });
  } catch (error) {
    next(error);
  }
});

adminRouter.post("/staff", async (req: Request, res: Response, next) => {
  try {
    const clinicId = req.user!.clinicId!;
    const input = createStaffSchema.parse(req.body);
    const passwordHash = await bcrypt.hash(input.password, 12);

    const member = await prisma.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: {
          clinicId,
          email: input.email,
          passwordHash,
          fullName: input.fullName,
          role: input.role,
          specialization: input.role === "DOCTOR" ? input.specialization : null,
          licenseNumber: input.role === "DOCTOR" ? input.licenseNumber : null,
          avgConsultMinutes: input.role === "DOCTOR" ? input.avgConsultMinutes ?? null : null,
          isActive: true,
        },
        select: {
          id: true,
          email: true,
          fullName: true,
          role: true,
          specialization: true,
          licenseNumber: true,
          avgConsultMinutes: true,
          isActive: true,
        },
      });

      await writeAuditLog(tx, {
        clinicId,
        actorId: req.user!.sub,
        actorRole: req.user!.role,
        action: "STAFF_CREATED",
        resourceType: "USER",
        resourceId: created.id,
        ipAddress: req.ip,
        metadata: { role: created.role, email: created.email },
      });

      return created;
    });

    res.status(201).json({ staff: member });
  } catch (error) {
    next(error);
  }
});

adminRouter.get("/schedules", async (req: Request, res: Response, next) => {
  try {
    const clinicId = req.user!.clinicId!;
    const clinic = await prisma.clinic.findUnique({ where: { id: clinicId } });
    if (!clinic) throw new NotFoundError("CLINIC_NOT_FOUND");
    const todayStr = getClinicDateString(clinic.timezone);

    const schedules = await prisma.doctorSessionTemplate.findMany({
      where: { clinicId },
      orderBy: [{ doctor: { fullName: "asc" } }, { sessionType: "asc" }],
      include: {
        doctor: {
          select: { id: true, fullName: true, specialization: true, isActive: true },
        },
        slots: {
          where: { slotDate: new Date(`${todayStr}T00:00:00.000Z`) },
          select: { id: true, bookedCount: true, maxCapacity: true, status: true },
        },
      },
    });

    res.json({ schedules, todayDate: todayStr });
  } catch (error) {
    next(error);
  }
});

adminRouter.put("/schedules", async (req: Request, res: Response, next) => {
  try {
    const clinicId = req.user!.clinicId!;
    const input = upsertSessionScheduleSchema.parse(req.body);

    const result = await prisma.$transaction(async (tx) => {
      const clinic = await tx.clinic.findUnique({ where: { id: clinicId } });
      if (!clinic) throw new NotFoundError("CLINIC_NOT_FOUND");

      const doctor = await tx.user.findFirst({
        where: { id: input.doctorId, clinicId, role: "DOCTOR" },
      });
      if (!doctor) {
        throw new NotFoundError("DOCTOR_NOT_FOUND", "Doctor not found in this clinic");
      }

      const template = await tx.doctorSessionTemplate.upsert({
        where: {
          doctorId_sessionType: {
            doctorId: input.doctorId,
            sessionType: input.sessionType,
          },
        },
        update: {
          startTime: input.startTime,
          endTime: input.endTime,
          maxCapacity: input.maxCapacity,
          isActive: input.isActive,
        },
        create: {
          clinicId,
          doctorId: input.doctorId,
          sessionType: input.sessionType,
          startTime: input.startTime,
          endTime: input.endTime,
          maxCapacity: input.maxCapacity,
          isActive: input.isActive,
        },
      });

      const todayStr = getClinicDateString(clinic.timezone);
      const todayDate = new Date(`${todayStr}T00:00:00.000Z`);

      // Lock and safely sync today's and any future pre-materialized slots for this doctor/session
      const existingSlots = await tx.$queryRaw<
        Array<{ id: string; slot_date: Date; booked_count: number }>
      >`
        SELECT id, slot_date, booked_count
        FROM doctor_slots
        WHERE clinic_id = ${clinicId}::uuid
          AND doctor_id = ${input.doctorId}::uuid
          AND session_type = ${input.sessionType}::"SessionType"
          AND slot_date >= ${todayDate}::date
        FOR UPDATE
      `;

      for (const slot of existingSlots) {
        if (input.maxCapacity < slot.booked_count) {
          throw new ConflictError(
            "CAPACITY_BELOW_BOOKED",
            `Cannot lower capacity to ${input.maxCapacity} because ${slot.booked_count} appointments are already booked for ${formatSlotDateOnly(slot.slot_date)}`
          );
        }

        const dateStr = formatSlotDateOnly(slot.slot_date);
        const nextStatus = !input.isActive
          ? "BLOCKED"
          : slot.booked_count >= input.maxCapacity
            ? "FULL"
            : "AVAILABLE";

        await tx.doctorSlot.update({
          where: { id: slot.id },
          data: {
            templateId: template.id,
            startsAt: zonedDateTimeToUtc(dateStr, input.startTime, clinic.timezone),
            endsAt: zonedDateTimeToUtc(dateStr, input.endTime, clinic.timezone),
            maxCapacity: input.maxCapacity,
            status: nextStatus,
            version: { increment: 1 },
          },
        });
      }

      await writeAuditLog(tx, {
        clinicId,
        actorId: req.user!.sub,
        actorRole: req.user!.role,
        action: "SESSION_SCHEDULE_SAVED",
        resourceType: "DOCTOR_SESSION_TEMPLATE",
        resourceId: template.id,
        ipAddress: req.ip,
        metadata: {
          doctorId: input.doctorId,
          sessionType: input.sessionType,
          maxCapacity: input.maxCapacity,
          isActive: input.isActive,
        },
      });

      return template;
    });

    res.json({ schedule: result });
  } catch (error) {
    next(error);
  }
});

adminRouter.get("/audit-logs", async (req: Request, res: Response, next) => {
  try {
    const clinicId = req.user!.clinicId!;
    const logs = await prisma.auditLog.findMany({
      where: { clinicId },
      orderBy: { createdAt: "desc" },
      take: 100,
    });
    res.json({ logs });
  } catch (error) {
    next(error);
  }
});

adminRouter.get("/outbox", async (req: Request, res: Response, next) => {
  try {
    const clinicId = req.user!.clinicId!;
    const events = await prisma.outboxEvent.findMany({
      where: {
        status: { in: ["PENDING", "DEAD_LETTER"] },
        payload: { path: ["clinicId"], equals: clinicId },
      },
      orderBy: { createdAt: "desc" },
      take: 50,
    });
    res.json({ events });
  } catch (error) {
    next(error);
  }
});

adminRouter.post("/outbox/:id/retry", async (req: Request, res: Response, next) => {
  try {
    const clinicId = req.user!.clinicId!;
    const id = String(req.params.id);

    const event = await prisma.outboxEvent.findUnique({ where: { id } });
    if (!event) throw new NotFoundError("OUTBOX_EVENT_NOT_FOUND");
    const payloadClinicId = (event.payload as Record<string, unknown> | null)?.clinicId;
    if (payloadClinicId !== clinicId) {
      throw new NotFoundError("OUTBOX_EVENT_NOT_FOUND");
    }
    if (event.status !== "DEAD_LETTER") {
      throw new BadRequestError("EVENT_NOT_DEAD_LETTER", "Only DEAD_LETTER events can be retried");
    }

    const updated = await prisma.outboxEvent.update({
      where: { id },
      data: {
        status: "PENDING",
        attempts: 0,
        nextAttemptAt: new Date(),
        lastError: null,
      },
    });

    res.json({ event: updated });
  } catch (error) {
    next(error);
  }
});
