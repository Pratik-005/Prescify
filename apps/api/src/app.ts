import crypto from "node:crypto";
import cookieParser from "cookie-parser";
import cors from "cors";
import express, { type Request, type Response } from "express";
import helmet from "helmet";
import pinoHttp from "pino-http";
import swaggerUi from "swagger-ui-express";
import { prisma } from "@priscify/db";
import { createLogger } from "@priscify/shared/server";
import { config } from "./config";
import { redis } from "./lib/redis";
import { errorHandler } from "./middleware/errorHandler";
import { adminRouter } from "./modules/admin/admin.routes";
import { appointmentsRouter } from "./modules/appointments/appointments.routes";
import { authRouter } from "./modules/auth/auth.routes";
import { openApiSpec } from "./modules/openapi/spec";
import { patientQueueRouter } from "./modules/patientQueue/patientQueue.routes";
import { patientsRouter } from "./modules/patients/patients.routes";
import { prescriptionsRouter } from "./modules/prescriptions/prescriptions.routes";
import { queueRouter } from "./modules/queue/queue.routes";
import { superAdminRouter } from "./modules/superAdmin/superAdmin.routes";

export const apiLogger = createLogger("core-api");

export function createApp() {
  const app = express();
  app.set("trust proxy", 1);

  app.use(helmet());
  app.use(
    cors({
      origin: config.corsOrigins,
      credentials: true,
    })
  );
  app.use(express.json({ limit: "1mb" }));
  app.use(cookieParser());

  app.use((req, res, next) => {
    const requestId = req.header("x-request-id") || crypto.randomUUID();
    req.requestId = requestId;
    res.setHeader("x-request-id", requestId);
    next();
  });

  app.use(
    pinoHttp({
      logger: apiLogger,
      genReqId: (req) => req.requestId || crypto.randomUUID(),
    })
  );

  // Health Probes
  app.get("/api/v1/health/live", (_req: Request, res: Response) => {
    res.json({ status: "ok", service: "core-api" });
  });

  app.get("/api/v1/health/ready", async (_req: Request, res: Response) => {
    try {
      await Promise.all([prisma.$queryRaw`SELECT 1`, redis.ping()]);
      res.json({ status: "ready", postgres: "up", redis: "up" });
    } catch (error) {
      apiLogger.error({ err: error }, "API readiness check failed");
      res.status(503).json({ status: "not_ready" });
    }
  });

  // OpenAPI Docs
  app.use("/api/v1/docs", swaggerUi.serve, swaggerUi.setup(openApiSpec));

  // Domain Modules
  app.use("/api/v1/auth", authRouter);
  app.use("/api/v1/super-admin", superAdminRouter);
  app.use("/api/v1/admin", adminRouter);
  app.use("/api/v1/patients", patientsRouter);
  app.use("/api/v1", appointmentsRouter);
  app.use("/api/v1", queueRouter);
  app.use("/api/v1/prescriptions", prescriptionsRouter);
  app.use("/api/v1/patient/queue", patientQueueRouter);

  app.use((req, res) => {
    res.status(404).json({
      error: {
        code: "NOT_FOUND",
        message: `Route ${req.method} ${req.path} not found`,
        requestId: req.requestId ?? "unknown",
      },
    });
  });

  app.use(errorHandler);
  return app;
}
