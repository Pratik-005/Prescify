import http from "node:http";
import { prisma } from "@priscify/db";
import { createLogger } from "@priscify/shared/server";
import { bullConnection, emitterRedis } from "./lib/redis";
import { processOutboxBatch } from "./outbox/relay";
import { authEmailQueue, deadLetterQueue, prescriptionPdfQueue, reminderQueue } from "./queues";
import { createAuthEmailWorker } from "./workers/authEmail.worker";
import { createPrescriptionPdfWorker } from "./workers/prescriptionPdf.worker";
import { createReminderWorker } from "./workers/reminder.worker";

const logger = createLogger("worker");
const workerPort = Number(process.env.WORKER_PORT ?? 4002);

const reminderWorker = createReminderWorker();
const prescriptionWorker = createPrescriptionPdfWorker();
const authEmailWorker = createAuthEmailWorker();

let isShuttingDown = false;
let timer: NodeJS.Timeout | null = null;

async function pollLoop(): Promise<void> {
  if (isShuttingDown) return;
  let processed = 0;
  try {
    processed = await processOutboxBatch();
  } catch (error) {
    logger.error({ err: error }, "Outbox poll loop error");
  } finally {
    if (!isShuttingDown) {
      timer = setTimeout(() => void pollLoop(), processed >= 50 ? 100 : 1000);
    }
  }
}

const healthServer = http.createServer(async (req, res) => {
  if (req.url === "/health/live") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ status: "ok", service: "worker" }));
    return;
  }
  if (req.url === "/health/ready") {
    try {
      await Promise.all([emitterRedis.ping(), prisma.$queryRaw`SELECT 1`]);
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ status: "ready", postgres: "up", redis: "up" }));
    } catch (error) {
      logger.error({ err: error }, "Worker readiness check failed");
      res.writeHead(503, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ status: "not_ready" }));
    }
    return;
  }
  res.writeHead(404);
  res.end();
});

healthServer.listen(workerPort, () => {
  logger.info({ port: workerPort }, "Worker service started (Outbox relay + BullMQ consumers)");
  void pollLoop();
});

async function shutdown(signal: string): Promise<void> {
  logger.info({ signal }, "Shutting down worker service");
  isShuttingDown = true;
  if (timer) clearTimeout(timer);

  await Promise.allSettled([
    reminderWorker.close(),
    prescriptionWorker.close(),
    authEmailWorker.close(),
  ]);
  await Promise.allSettled([
    reminderQueue.close(),
    prescriptionPdfQueue.close(),
    authEmailQueue.close(),
    deadLetterQueue.close(),
  ]);
  await new Promise<void>((resolve) => healthServer.close(() => resolve()));
  await Promise.allSettled([bullConnection.quit(), emitterRedis.quit(), prisma.$disconnect()]);
  process.exit(0);
}

process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
