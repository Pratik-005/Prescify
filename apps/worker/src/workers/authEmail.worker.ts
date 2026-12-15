import { Worker, type Job } from "bullmq";
import { createLogger } from "@priscify/shared/server";
import { sendSmtpEmail } from "../lib/mailer";
import { bullConnection } from "../lib/redis";
import { AUTH_EMAIL_QUEUE_NAME, deadLetterQueue } from "../queues";

const logger = createLogger("auth-email-worker");

interface AuthEmailPayload {
  userId: string;
  email: string;
  fullName: string;
  role: string;
  resetUrl: string;
  expiresInMinutes: number;
}

export function createAuthEmailWorker(): Worker<AuthEmailPayload> {
  const worker = new Worker<AuthEmailPayload>(
    AUTH_EMAIL_QUEUE_NAME,
    async (job: Job<AuthEmailPayload>) => {
      const data = job.data;

      await sendSmtpEmail({
        to: data.email,
        subject: "Priscify — Password Setup / Reset Link",
        text: [
          `Hello ${data.fullName},`,
          ``,
          `Use this single-use link to set or reset your Priscify password (${data.role}):`,
          `${data.resetUrl}`,
          ``,
          `This link expires in ${data.expiresInMinutes} minutes. If you did not request this, you can safely ignore this email.`,
        ].join("\n"),
        html: `
          <div style="font-family:sans-serif;max-width:560px;margin:0 auto;color:#0f172a;">
            <h2 style="color:#0f766e;">Priscify Account Security</h2>
            <p>Hello <strong>${data.fullName}</strong>,</p>
            <p>Click the button below to set or reset your password for <strong>${data.email}</strong>:</p>
            <p>
              <a href="${data.resetUrl}" style="display:inline-block;padding:10px 18px;background:#0f766e;color:#ffffff;text-decoration:none;border-radius:6px;font-weight:600;">
                Set / Reset Password
              </a>
            </p>
            <p style="font-size:12px;color:#64748b;">This single-use link expires in ${data.expiresInMinutes} minutes.</p>
          </div>
        `,
      });

      logger.info({ userId: data.userId, role: data.role }, "Password reset email delivered");
    },
    { connection: bullConnection, concurrency: 3 }
  );

  worker.on("failed", async (job, err) => {
    logger.error({ jobId: job?.id, attemptsMade: job?.attemptsMade, err }, "Auth email job failed");
    if (job && job.attemptsMade >= (job.opts.attempts ?? 5)) {
      await deadLetterQueue
        .add("dead-auth-email", {
          sourceQueue: AUTH_EMAIL_QUEUE_NAME,
          originalJobId: job.id,
          userId: job.data.userId,
          email: job.data.email,
          error: err.message,
          failedAt: new Date().toISOString(),
        })
        .catch(() => undefined);
    }
  });

  return worker;
}
