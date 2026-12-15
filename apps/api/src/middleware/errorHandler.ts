import type { NextFunction, Request, Response } from "express";
import { ZodError } from "zod";
import { Prisma } from "@priscify/db";
import { AppError } from "@priscify/shared";

export function errorHandler(
  err: unknown,
  req: Request,
  res: Response,
  _next: NextFunction
): void {
  const requestId = req.requestId ?? "unknown";

  if (err instanceof ZodError) {
    res.status(400).json({
      error: {
        code: "VALIDATION_ERROR",
        message: "Request validation failed",
        details: err.flatten(),
        requestId,
      },
    });
    return;
  }

  if (err instanceof AppError) {
    res.status(err.statusCode).json({
      error: {
        code: err.code,
        message: err.message,
        details: err.details,
        requestId,
      },
    });
    return;
  }

  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === "P2002") {
      res.status(409).json({
        error: {
          code: "UNIQUE_CONSTRAINT_VIOLATION",
          message: "A record with this unique value already exists",
          requestId,
        },
      });
      return;
    }
    if (err.code === "P2025") {
      res.status(409).json({
        error: {
          code: "OPTIMISTIC_LOCK_CONFLICT",
          message: "Record was modified concurrently or no longer exists. Please refresh.",
          requestId,
        },
      });
      return;
    }
  }

  req.log?.error({ err, requestId }, "Unhandled API error");
  res.status(500).json({
    error: {
      code: "INTERNAL_SERVER_ERROR",
      message: "An unexpected internal error occurred",
      requestId,
    },
  });
}
