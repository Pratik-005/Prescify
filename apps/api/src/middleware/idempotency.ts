import crypto from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { Prisma, prisma } from "@priscify/db";
import { BadRequestError, ConflictError } from "@priscify/shared";

function canonicalStringify(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalStringify(item)).join(",")}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) =>
    a.localeCompare(b)
  );
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalStringify(v)}`).join(",")}}`;
}

export function hashRequestPayload(body: unknown): string {
  return crypto.createHash("sha256").update(canonicalStringify(body ?? {})).digest("hex");
}

export function requireIdempotency(req: Request, res: Response, next: NextFunction): void {
  const key = req.header("Idempotency-Key")?.trim();
  if (!key || key.length < 8 || key.length > 128) {
    next(
      new BadRequestError(
        "MISSING_IDEMPOTENCY_KEY",
        "A valid Idempotency-Key header (8-128 chars) is required for this operation"
      )
    );
    return;
  }

  const actorId = req.user?.sub ?? "anonymous";
  const path = `${req.baseUrl}${req.path}`;
  const method = req.method.toUpperCase();
  const requestHash = hashRequestPayload(req.body);
  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);

  void (async () => {
    try {
      const created = await prisma.idempotencyRecord.create({
        data: {
          clinicId: req.user?.clinicId ?? null,
          actorId,
          method,
          path,
          idempotencyKey: key,
          requestHash,
          status: "IN_PROGRESS",
          expiresAt,
        },
      });
      req.idempotencyRecordId = created.id;

      // Clean up IN_PROGRESS lock if request finishes without committing COMPLETED
      res.on("finish", () => {
        if (res.statusCode >= 400 && req.idempotencyRecordId) {
          void prisma.idempotencyRecord
            .deleteMany({
              where: { id: req.idempotencyRecordId, status: "IN_PROGRESS" },
            })
            .catch(() => undefined);
        }
      });

      next();
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        const existing = await prisma.idempotencyRecord.findUnique({
          where: {
            actorId_method_path_idempotencyKey: {
              actorId,
              method,
              path,
              idempotencyKey: key,
            },
          },
        });

        if (!existing) {
          next(new ConflictError("IDEMPOTENCY_CONFLICT", "Duplicate idempotency key conflict"));
          return;
        }
        if (existing.requestHash !== requestHash) {
          next(
            new ConflictError(
              "IDEMPOTENCY_PAYLOAD_MISMATCH",
              "Idempotency-Key was already used with a different request payload"
            )
          );
          return;
        }
        if (existing.status === "IN_PROGRESS") {
          next(
            new ConflictError(
              "IDEMPOTENCY_IN_PROGRESS",
              "A request with this Idempotency-Key is currently being processed"
            )
          );
          return;
        }

        res.setHeader("X-Idempotent-Replay", "true");
        res.status(existing.statusCode ?? 200).json(existing.responseBody ?? {});
        return;
      }

      next(error);
    }
  })();
}
