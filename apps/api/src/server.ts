import { prisma } from "@priscify/db";
import { apiLogger, createApp } from "./app";
import { config } from "./config";
import { redis } from "./lib/redis";

const app = createApp();

const server = app.listen(config.port, () => {
  apiLogger.info({ port: config.port, env: config.nodeEnv }, "Core Clinic API listening");
});

async function shutdown(signal: string): Promise<void> {
  apiLogger.info({ signal }, "Graceful shutdown started");
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await Promise.allSettled([redis.quit(), prisma.$disconnect()]);
  apiLogger.info("Core Clinic API shutdown complete");
  process.exit(0);
}

process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
