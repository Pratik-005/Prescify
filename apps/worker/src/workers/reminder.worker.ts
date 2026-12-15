import { Worker, type Job } from "bullmq";
import { prisma } from "@priscify/db";
import { createLogger } from "@priscify/shared/server";
import { sendSmtpEmail } from "../lib/mailer";
import { bullConnection } from "../lib/redis";
import { deadLetterQueue, REMINDER_QUEUE_NAME } from "../queues";

const logger = createLogger("reminder-worker");

interface ReminderJobPayload {
  clinicId: string;
  clinicName: string;
  clinicTimezone: string;
  appointmentId: string;
  doctorName: string;
  patientName: string;
  patientEmail: string;
  sessionType: string;
  slotDate: string;
  startsAt: string;
  endsAt: string;
  displayToken: string;
  patientQueueUrl: string;
  reminderType: string;
}

export function createReminderWorker(): Worker<ReminderJobPayload> {
  const worker = new Worker<ReminderJobPayload>(
    REMINDER_QUEUE_NAME,
    async (job: Job<ReminderJobPayload>) => {
      const data = job.data;

      const appointment = await prisma.appointment.findUnique({
        where: { id: data.appointmentId },
        select: { id: true, status: true, clinicId: true },
      });

      if (!appointment || appointment.status !== "BOOKED") {
        logger.info(
          { appointmentId: data.appointmentId, status: appointment?.status ?? "MISSING" },
          "Skipping reminder for non-booked appointment"
        );
        return;
      }

      const alreadySent = await prisma.reminderLog.findUnique({
        where: {
          appointmentId_reminderType: {
            appointmentId: data.appointmentId,
            reminderType: data.reminderType,
          },
        },
      });
      if (alreadySent) {
        logger.info(
          { appointmentId: data.appointmentId, reminderType: data.reminderType },
          "Reminder already sent; skipping duplicate"
        );
        return;
      }

      const fmtTime = (iso: string) =>
        new Intl.DateTimeFormat("en-IN", {
          timeZone: data.clinicTimezone || "Asia/Kolkata",
          hour: "2-digit",
          minute: "2-digit",
          hour12: true,
        }).format(new Date(iso));

      const windowText = `${fmtTime(data.startsAt)} – ${fmtTime(data.endsAt)}`;

      await sendSmtpEmail({
        to: data.patientEmail,
        subject: `[${data.clinicName}] Appointment Reminder — Token ${data.displayToken}`,
        text: [
          `Hello ${data.patientName},`,
          ``,
          `This is a reminder for your upcoming appointment at ${data.clinicName}.`,
          `Doctor: ${data.doctorName}`,
          `Date: ${data.slotDate}`,
          `Session: ${data.sessionType} (${windowText})`,
          `Your Queue Token: ${data.displayToken}`,
          ``,
          `Track your live queue position here:`,
          `${data.patientQueueUrl}`,
          ``,
          `Note: This private link expires automatically once your consultation is closed.`,
        ].join("\n"),
        html: `
          <div style="font-family:sans-serif;max-width:560px;margin:0 auto;color:#0f172a;">
            <h2 style="color:#0f766e;">${data.clinicName} — Appointment Reminder</h2>
            <p>Hello <strong>${data.patientName}</strong>,</p>
            <p>Your appointment is confirmed with <strong>${data.doctorName}</strong>.</p>
            <ul>
              <li><strong>Date:</strong> ${data.slotDate}</li>
              <li><strong>Session:</strong> ${data.sessionType} (${windowText})</li>
              <li><strong>Your Queue Token:</strong> <code>${data.displayToken}</code></li>
            </ul>
            <p>
              <a href="${data.patientQueueUrl}" style="display:inline-block;padding:10px 18px;background:#0f766e;color:#ffffff;text-decoration:none;border-radius:6px;font-weight:600;">
                View Live Queue Position
              </a>
            </p>
            <p style="font-size:12px;color:#64748b;">For your privacy, this live link expires immediately when your consultation closes.</p>
          </div>
        `,
      });

      await prisma.$transaction(async (tx) => {
        await tx.reminderLog.create({
          data: {
            appointmentId: data.appointmentId,
            reminderType: data.reminderType,
          },
        });
        await tx.auditLog.create({
          data: {
            clinicId: data.clinicId,
            actorRole: "SYSTEM_WORKER",
            action: "APPOINTMENT_REMINDER_SENT",
            resourceType: "APPOINTMENT",
            resourceId: data.appointmentId,
            metadata: { reminderType: data.reminderType },
          },
        });
      });

      logger.info(
        { appointmentId: data.appointmentId, reminderType: data.reminderType },
        "Appointment reminder sent"
      );
    },
    { connection: bullConnection, concurrency: 5 }
  );

  worker.on("failed", async (job, err) => {
    logger.error({ jobId: job?.id, attemptsMade: job?.attemptsMade, err }, "Reminder job failed");
    if (job && job.attemptsMade >= (job.opts.attempts ?? 5)) {
      await deadLetterQueue
        .add("dead-reminder", {
          sourceQueue: REMINDER_QUEUE_NAME,
          originalJobId: job.id,
          payload: job.data,
          error: err.message,
          failedAt: new Date().toISOString(),
        })
        .catch(() => undefined);
    }
  });

  return worker;
}
