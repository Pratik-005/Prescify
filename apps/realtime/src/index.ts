import http from "node:http";
import { parse as parseCookie } from "cookie";
import Redis from "ioredis";
import { Server, type Socket } from "socket.io";
import { createAdapter } from "@socket.io/redis-adapter";
import { prisma } from "@priscify/db";
import type { UserRole } from "@priscify/shared";
import {
  checkSlidingWindowRateLimit,
  createLogger,
  verifyAccessToken,
  verifyPatientQueueToken,
} from "@priscify/shared/server";

const logger = createLogger("realtime");

const port = Number(process.env.REALTIME_PORT ?? 4001);
const instanceId = process.env.INSTANCE_ID ?? "realtime-local";
const redisUrl = process.env.REDIS_URL ?? "redis://localhost:6379";
const jwtAccessSecret = process.env.JWT_ACCESS_SECRET ?? "dev-access-secret-minimum-32-chars-01";
const patientTokenSecret =
  process.env.PATIENT_TOKEN_SECRET ?? "dev-patient-secret-minimum-32-chars-03";
const corsOrigins = (process.env.CORS_ORIGINS ?? "http://localhost,http://localhost:3000")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

interface StaffSocketData {
  kind: "STAFF";
  userId: string;
  role: UserRole;
  clinicId: string | null;
}

interface PatientSocketData {
  kind: "PATIENT";
  queueEntryId: string;
  slotId: string;
  clinicId: string;
}

type SocketData = StaffSocketData | PatientSocketData;

const pubClient = new Redis(redisUrl);
const subClient = pubClient.duplicate();
const rateLimitClient = new Redis(redisUrl);

const httpServer = http.createServer(async (req, res) => {
  if (req.url === "/health/live") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ status: "ok", instanceId }));
    return;
  }

  if (req.url === "/health/ready") {
    try {
      await Promise.all([rateLimitClient.ping(), prisma.$queryRaw`SELECT 1`]);
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ status: "ready", instanceId, postgres: "up", redis: "up" }));
    } catch (error) {
      logger.error({ err: error }, "Realtime readiness check failed");
      res.writeHead(503, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ status: "not_ready", instanceId }));
    }
    return;
  }

  res.writeHead(404);
  res.end();
});

const io = new Server(httpServer, {
  path: "/socket.io",
  cors: {
    origin: corsOrigins,
    credentials: true,
  },
});

io.adapter(createAdapter(pubClient, subClient));

io.use(async (socket: Socket, next) => {
  try {
    const forwarded = socket.handshake.headers["x-forwarded-for"];
    const clientIp =
      typeof forwarded === "string"
        ? forwarded.split(",")[0]?.trim() || socket.handshake.address
        : socket.handshake.address;

    const rl = await checkSlidingWindowRateLimit(rateLimitClient, {
      key: `rl:ws:${clientIp}`,
      windowMs: 60 * 1000,
      maxRequests: 60,
    }).catch(() => ({ allowed: true, retryAfterSeconds: 0 }));

    if (!rl.allowed) {
      next(new Error("RATE_LIMIT_EXCEEDED"));
      return;
    }

    const authToken = socket.handshake.auth?.token;
    if (typeof authToken === "string" && authToken.length > 0) {
      const payload = verifyPatientQueueToken(authToken, patientTokenSecret);
      const entry = await prisma.queueEntry.findUnique({
        where: { id: payload.sub },
        include: { appointment: { select: { status: true } } },
      });

      if (
        !entry ||
        entry.tokenVersion !== payload.tv ||
        entry.clinicId !== payload.cid ||
        entry.status === "COMPLETED" ||
        entry.status === "CANCELLED" ||
        entry.appointment.status !== "BOOKED"
      ) {
        next(new Error("QUEUE_LINK_EXPIRED"));
        return;
      }

      socket.data = {
        kind: "PATIENT",
        queueEntryId: entry.id,
        slotId: entry.slotId,
        clinicId: entry.clinicId,
      } satisfies PatientSocketData;

      next();
      return;
    }

    const rawCookies = socket.handshake.headers.cookie ?? "";
    const parsedCookies = parseCookie(rawCookies);
    const accessCookie = parsedCookies.priscify_access;
    if (!accessCookie) {
      next(new Error("UNAUTHORIZED"));
      return;
    }

    const staff = verifyAccessToken(accessCookie, jwtAccessSecret);
    socket.data = {
      kind: "STAFF",
      userId: staff.sub,
      role: staff.role,
      clinicId: staff.clinicId,
    } satisfies StaffSocketData;

    next();
  } catch (error) {
    logger.warn({ err: error }, "Socket authentication rejected");
    next(new Error("UNAUTHORIZED"));
  }
});

io.on("connection", (socket: Socket) => {
  const data = socket.data as SocketData;

  if (data.kind === "PATIENT") {
    void socket.join(`patient:queue:${data.queueEntryId}`);
    void socket.join(`slot:patients:${data.slotId}`);
  } else if (data.clinicId) {
    if (data.role === "RECEPTIONIST") {
      void socket.join(`clinic:${data.clinicId}:reception`);
    } else if (data.role === "DOCTOR") {
      void socket.join(`clinic:${data.clinicId}:doctor:${data.userId}`);
    }
  }

  socket.emit("realtime:connected", {
    instanceId,
    kind: data.kind,
  });

  socket.on("disconnect", () => {
    logger.debug({ socketId: socket.id, kind: data.kind }, "Client disconnected");
  });
});

httpServer.listen(port, () => {
  logger.info({ port, instanceId }, "Realtime WebSocket gateway listening");
});

async function shutdown(signal: string): Promise<void> {
  logger.info({ signal }, "Shutting down realtime gateway");
  await new Promise<void>((resolve) => io.close(() => resolve()));
  await Promise.allSettled([
    pubClient.quit(),
    subClient.quit(),
    rateLimitClient.quit(),
    prisma.$disconnect(),
  ]);
  process.exit(0);
}

process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
