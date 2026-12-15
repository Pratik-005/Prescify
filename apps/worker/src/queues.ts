import { Queue } from "bullmq";
import { bullConnection } from "./lib/redis";

export const REMINDER_QUEUE_NAME = "appointment-reminders";
export const PRESCRIPTION_PDF_QUEUE_NAME = "prescription-pdf";
export const AUTH_EMAIL_QUEUE_NAME = "auth-emails";
export const DEAD_LETTER_QUEUE_NAME = "dead-letter";

export const defaultJobOptions = {
  attempts: 5,
  backoff: {
    type: "exponential" as const,
    delay: 2000,
  },
  removeOnComplete: { count: 1000, age: 24 * 3600 },
  removeOnFail: { count: 2000 },
};

export const reminderQueue = new Queue(REMINDER_QUEUE_NAME, {
  connection: bullConnection,
  defaultJobOptions,
});

export const prescriptionPdfQueue = new Queue(PRESCRIPTION_PDF_QUEUE_NAME, {
  connection: bullConnection,
  defaultJobOptions,
});

export const authEmailQueue = new Queue(AUTH_EMAIL_QUEUE_NAME, {
  connection: bullConnection,
  defaultJobOptions,
});

export const deadLetterQueue = new Queue(DEAD_LETTER_QUEUE_NAME, {
  connection: bullConnection,
});
