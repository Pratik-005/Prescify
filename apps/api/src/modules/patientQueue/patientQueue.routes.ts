import { Router, type Request, type Response } from "express";
import { prisma } from "@priscify/db";
import { GoneError, type PatientQueueSnapshot } from "@priscify/shared";
import { verifyPatientQueueToken } from "@priscify/shared/server";
import { config } from "../../config";
import { redis } from "../../lib/redis";
import { formatSlotDateOnly, getClinicDateString } from "../../lib/timezone";
import { rateLimit } from "../../middleware/rateLimit";

export const patientQueueRouter = Router();

const patientQueueRateLimit = rateLimit({
  prefix: "patient:queue",
  windowMs: 60 * 1000,
  maxRequests: 60,
});

patientQueueRouter.get("/:token", patientQueueRateLimit, async (req: Request, res: Response, next) => {
  try {
    const rawToken = String(req.params.token);
    const payload = verifyPatientQueueToken(rawToken, config.patientTokenSecret);

    const cacheKey = `patient:queue:${payload.sub}`;
    const cached = await redis.get(cacheKey).catch(() => null);
    if (cached) {
      const parsed = JSON.parse(cached) as PatientQueueSnapshot & { tv: number };
      if (parsed.tv === payload.tv) {
        const { tv: _tv, ...snapshot } = parsed;
        res.json({ queue: snapshot });
        return;
      }
    }

    const entry = await prisma.queueEntry.findUnique({
      where: { id: payload.sub },
      include: {
        clinic: { select: { name: true, timezone: true, defaultConsultMinutes: true } },
        doctor: { select: { fullName: true, avgConsultMinutes: true } },
        slot: { select: { id: true, sessionType: true, slotDate: true, startsAt: true, endsAt: true } },
        appointment: { select: { status: true } },
      },
    });

    if (!entry || entry.tokenVersion !== payload.tv || entry.clinicId !== payload.cid) {
      throw new GoneError("QUEUE_LINK_EXPIRED", "This live queue link is no longer active");
    }

    if (entry.status === "COMPLETED" || entry.appointment.status === "COMPLETED") {
      throw new GoneError(
        "CONSULTATION_COMPLETED",
        "Consultation completed. This live queue link has expired and your prescription PDF will be emailed to you."
      );
    }

    if (entry.status === "CANCELLED" || entry.appointment.status === "CANCELLED") {
      throw new GoneError(
        "APPOINTMENT_CANCELLED",
        "This appointment has been cancelled. Please contact the clinic reception desk."
      );
    }

    const patientsAhead = await prisma.queueEntry.count({
      where: {
        slotId: entry.slotId,
        status: "WAITING",
        tokenNumber: { lt: entry.tokenNumber },
      },
    });

    const consultMinutes = entry.doctor.avgConsultMinutes ?? entry.clinic.defaultConsultMinutes;
    const slotDateStr = formatSlotDateOnly(entry.slot.slotDate);
    const clinicToday = getClinicDateString(entry.clinic.timezone);

    const fmtTime = (date: Date) =>
      new Intl.DateTimeFormat("en-IN", {
        timeZone: entry.clinic.timezone,
        hour: "2-digit",
        minute: "2-digit",
        hour12: true,
      }).format(date);

    const snapshot: PatientQueueSnapshot = {
      displayToken: entry.displayToken,
      sessionType: entry.slot.sessionType,
      slotDate: slotDateStr,
      slotWindow: `${fmtTime(entry.slot.startsAt)} – ${fmtTime(entry.slot.endsAt)}`,
      isScheduledForFuture: slotDateStr > clinicToday,
      patientsAhead,
      estimatedWaitMinutes: patientsAhead * consultMinutes,
      status: entry.status,
      doctorName: entry.doctor.fullName,
      clinicName: entry.clinic.name,
    };

    await redis
      .set(cacheKey, JSON.stringify({ ...snapshot, tv: entry.tokenVersion }), "EX", 10)
      .catch(() => undefined);

    res.json({ queue: snapshot });
  } catch (error) {
    next(error);
  }
});
