import { Emitter } from "@socket.io/redis-emitter";
import { prisma, type OutboxEvent } from "@priscify/db";
import { createLogger } from "@priscify/shared/server";
import { emitterRedis } from "../lib/redis";
import { authEmailQueue, prescriptionPdfQueue, reminderQueue } from "../queues";

const logger = createLogger("outbox-relay");
const ioEmitter = new Emitter(emitterRedis);

const MAX_OUTBOX_ATTEMPTS = 5;

function getLeadMinutesList(): number[] {
  const raw = process.env.REMINDER_LEAD_MINUTES ?? "1440,60";
  return raw
    .split(",")
    .map((v) => Number(v.trim()))
    .filter((n) => Number.isFinite(n) && n > 0);
}

async function dispatchEvent(event: OutboxEvent): Promise<{ scrubPayload?: boolean }> {
  const payload = (event.payload ?? {}) as Record<string, unknown>;

  switch (event.eventType) {
    case "QUEUE_UPDATED": {
      const clinicId = String(payload.clinicId ?? "");
      const doctorId = String(payload.doctorId ?? "");
      const slotId = String(payload.slotId ?? "");
      const entryIds = Array.isArray(payload.entryIds)
        ? payload.entryIds.map((id) => String(id))
        : [];

      if (entryIds.length > 0) {
        await emitterRedis
          .del(...entryIds.map((id) => `patient:queue:${id}`))
          .catch(() => undefined);
      }

      if (clinicId) {
        ioEmitter.to(`clinic:${clinicId}:reception`).emit("queue:updated", { slotId });
      }
      if (clinicId && doctorId) {
        ioEmitter.to(`clinic:${clinicId}:doctor:${doctorId}`).emit("queue:updated", { slotId });
      }
      if (slotId) {
        ioEmitter.to(`slot:patients:${slotId}`).emit("queue:updated", { slotId });
      }
      return {};
    }

    case "CONSULTATION_COMPLETED": {
      const queueEntryId = String(payload.queueEntryId ?? "");
      const reason = String(payload.reason ?? "COMPLETED");
      if (queueEntryId) {
        await emitterRedis.del(`patient:queue:${queueEntryId}`).catch(() => undefined);
        ioEmitter.to(`patient:queue:${queueEntryId}`).emit("queue:expired", {
          reason,
          message:
            reason === "CANCELLED"
              ? "This appointment has been cancelled. Please contact the clinic reception desk."
              : "Consultation completed. Your prescription PDF is being generated and will be emailed to you.",
        });
      }
      return {};
    }

    case "APPOINTMENT_BOOKED": {
      const appointmentId = String(payload.appointmentId ?? "");
      const startsAtIso = String(payload.startsAt ?? "");
      const startsAtMs = Date.parse(startsAtIso);
      if (!appointmentId || Number.isNaN(startsAtMs)) {
        return {};
      }

      const nowMs = Date.now();
      const leads = getLeadMinutesList();
      const nearbyDelayMs = Number(process.env.REMINDER_NEARBY_DELAY_MS ?? 5000);
      let scheduledAny = false;

      for (const leadMin of leads) {
        const targetMs = startsAtMs - leadMin * 60 * 1000;
        const delayMs = targetMs - nowMs;
        if (delayMs > 0) {
          scheduledAny = true;
          await reminderQueue.add(
            "send-reminder",
            { ...payload, reminderType: `LEAD_${leadMin}M` },
            { jobId: `reminder-${appointmentId}-LEAD_${leadMin}M`, delay: delayMs }
          );
        }
      }

      // If booked within the shortest lead window before session starts, send an immediate confirmation reminder
      if (!scheduledAny && startsAtMs + 12 * 3600 * 1000 > nowMs) {
        await reminderQueue.add(
          "send-reminder",
          { ...payload, reminderType: "IMMEDIATE_BOOKING_REMINDER" },
          {
            jobId: `reminder-${appointmentId}-IMMEDIATE_BOOKING_REMINDER`,
            delay: Math.max(0, nearbyDelayMs),
          }
        );
      }
      return {};
    }

    case "PRESCRIPTION_CREATED": {
      const prescriptionId = String(payload.prescriptionId ?? "");
      if (prescriptionId) {
        await prescriptionPdfQueue.add(
          "generate-prescription-pdf",
          payload,
          { jobId: `prescription-${prescriptionId}` }
        );
      }
      return {};
    }

    case "PASSWORD_RESET_REQUESTED": {
      await authEmailQueue.add(
        "send-password-reset-email",
        payload,
        { jobId: `auth-reset-${event.id}`, priority: 1 }
      );
      return { scrubPayload: true };
    }

    default: {
      throw new Error(`Unknown outbox event type: ${String(event.eventType)}`);
    }
  }
}

export async function processOutboxBatch(): Promise<number> {
  const claimed = await prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<OutboxEvent[]>`
      SELECT
        id,
        aggregate_type AS "aggregateType",
        aggregate_id AS "aggregateId",
        event_type AS "eventType",
        payload,
        correlation_id AS "correlationId",
        status,
        attempts,
        next_attempt_at AS "nextAttemptAt",
        published_at AS "publishedAt",
        last_error AS "lastError",
        created_at AS "createdAt"
      FROM outbox_events
      WHERE status = 'PENDING' AND next_attempt_at <= NOW()
      ORDER BY created_at ASC
      LIMIT 50
      FOR UPDATE SKIP LOCKED
    `;
    return rows;
  });

  if (claimed.length === 0) return 0;

  for (const event of claimed) {
    try {
      const result = await dispatchEvent(event);
      await prisma.outboxEvent.update({
        where: { id: event.id },
        data: {
          status: "PUBLISHED",
          publishedAt: new Date(),
          lastError: null,
          ...(result.scrubPayload
            ? {
                payload: {
                  scrubbed: true,
                  userId: (event.payload as Record<string, unknown>)?.userId ?? null,
                },
              }
            : {}),
        },
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown dispatch error";
      const nextAttempts = event.attempts + 1;
      const isDead = nextAttempts >= MAX_OUTBOX_ATTEMPTS;
      const backoffMs = Math.min(60_000, 2000 * 2 ** (nextAttempts - 1));

      await prisma.outboxEvent.update({
        where: { id: event.id },
        data: {
          status: isDead ? "DEAD_LETTER" : "PENDING",
          attempts: nextAttempts,
          nextAttemptAt: new Date(Date.now() + backoffMs),
          lastError: message.slice(0, 1000),
        },
      });
      logger.error({ err: error, eventId: event.id, nextAttempts, isDead }, "Outbox dispatch failed");
    }
  }

  return claimed.length;
}
