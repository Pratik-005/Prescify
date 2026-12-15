import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import { Router, type Request, type Response } from "express";
import { Prisma, prisma } from "@priscify/db";
import {
  BadRequestError,
  changePasswordSchema,
  ForbiddenError,
  forgotPasswordSchema,
  loginSchema,
  resetPasswordSchema,
  UnauthorizedError,
  type UserRole,
} from "@priscify/shared";
import {
  generateOpaqueToken,
  sha256Hex,
  signAccessToken,
} from "@priscify/shared/server";
import { config } from "../../config";
import { writeAuditLog } from "../../lib/audit";
import { ACCESS_COOKIE_NAME, authenticate, REFRESH_COOKIE_NAME } from "../../middleware/authenticate";
import { rateLimit } from "../../middleware/rateLimit";

const ACCESS_TTL_MS = 15 * 60 * 1000;
const REFRESH_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const RESET_TTL_MS = 15 * 60 * 1000;

function setAuthCookies(res: Response, accessToken: string, refreshToken: string): void {
  res.cookie(ACCESS_COOKIE_NAME, accessToken, {
    httpOnly: true,
    sameSite: "lax",
    secure: config.cookieSecure,
    path: "/",
    maxAge: ACCESS_TTL_MS,
  });
  res.cookie(REFRESH_COOKIE_NAME, refreshToken, {
    httpOnly: true,
    sameSite: "lax",
    secure: config.cookieSecure,
    path: "/api/v1/auth",
    maxAge: REFRESH_TTL_MS,
  });
}

function clearAuthCookies(res: Response): void {
  res.clearCookie(ACCESS_COOKIE_NAME, { path: "/" });
  res.clearCookie(REFRESH_COOKIE_NAME, { path: "/api/v1/auth" });
}

export const authRouter = Router();

const loginRateLimit = rateLimit({
  prefix: "auth:login",
  windowMs: 15 * 60 * 1000,
  maxRequests: 10,
  keyBuilder: (req) => {
    const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "none";
    return `${req.ip || "unknown"}:${email}`;
  },
});

const forgotRateLimit = rateLimit({
  prefix: "auth:forgot",
  windowMs: 15 * 60 * 1000,
  maxRequests: 3,
  keyBuilder: (req) => {
    const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "none";
    return `${req.ip || "unknown"}:${email}`;
  },
});

authRouter.post("/login", loginRateLimit, async (req: Request, res: Response, next) => {
  try {
    const input = loginSchema.parse(req.body);
    const user = await prisma.user.findUnique({
      where: { email: input.email },
      include: { clinic: { select: { id: true, name: true, status: true } } },
    });

    if (!user || !user.passwordHash || !user.isActive) {
      throw new UnauthorizedError("INVALID_CREDENTIALS", "Invalid email or password");
    }

    if (user.role !== "SUPER_ADMIN" && user.clinic?.status !== "ACTIVE") {
      throw new ForbiddenError("CLINIC_SUSPENDED", "This clinic account is currently suspended");
    }

    const passwordValid = await bcrypt.compare(input.password, user.passwordHash);
    if (!passwordValid) {
      await writeAuditLog(prisma, {
        clinicId: user.clinicId,
        actorId: user.id,
        actorRole: user.role,
        action: "AUTH_LOGIN_FAILED",
        resourceType: "USER",
        resourceId: user.id,
        ipAddress: req.ip,
        userAgent: req.get("user-agent"),
      });
      throw new UnauthorizedError("INVALID_CREDENTIALS", "Invalid email or password");
    }

    const rawRefresh = generateOpaqueToken(32);
    const refreshHash = sha256Hex(rawRefresh);
    const familyId = crypto.randomUUID();

    await prisma.$transaction(async (tx) => {
      await tx.refreshToken.create({
        data: {
          userId: user.id,
          tokenHash: refreshHash,
          familyId,
          expiresAt: new Date(Date.now() + REFRESH_TTL_MS),
        },
      });

      await writeAuditLog(tx, {
        clinicId: user.clinicId,
        actorId: user.id,
        actorRole: user.role,
        action: "AUTH_LOGIN_SUCCESS",
        resourceType: "USER",
        resourceId: user.id,
        ipAddress: req.ip,
        userAgent: req.get("user-agent"),
      });
    });

    const accessToken = signAccessToken(
      {
        sub: user.id,
        role: user.role as UserRole,
        clinicId: user.clinicId,
        email: user.email,
        fullName: user.fullName,
      },
      config.jwtAccessSecret,
      15 * 60
    );

    setAuthCookies(res, accessToken, rawRefresh);
    res.json({
      user: {
        id: user.id,
        email: user.email,
        fullName: user.fullName,
        role: user.role,
        clinicId: user.clinicId,
        clinicName: user.clinic?.name ?? null,
      },
    });
  } catch (error) {
    next(error);
  }
});

authRouter.post("/forgot-password", forgotRateLimit, async (req: Request, res: Response, next) => {
  try {
    const input = forgotPasswordSchema.parse(req.body);
    const genericMessage = {
      message: "If an eligible account exists, a password reset link has been sent to that email.",
    };

    const rawToken = generateOpaqueToken(32);
    const tokenHash = sha256Hex(rawToken);

    await prisma.$transaction(
      async (tx) => {
        let user = await tx.user.findUnique({
          where: { email: input.email },
          include: { clinic: { select: { status: true } } },
        });

        // Lazy SUPER_ADMIN activation ONLY when email matches .env SUPER_ADMIN_EMAIL and 0 SUPER_ADMINs exist
        if (!user && config.superAdminEmail && input.email === config.superAdminEmail) {
          const existingSuperAdminCount = await tx.user.count({
            where: { role: "SUPER_ADMIN" },
          });

          if (existingSuperAdminCount === 0) {
            user = await tx.user.create({
              data: {
                clinicId: null,
                email: config.superAdminEmail,
                passwordHash: null,
                fullName: config.superAdminName,
                role: "SUPER_ADMIN",
                isActive: true,
              },
              include: { clinic: { select: { status: true } } },
            });

            await writeAuditLog(tx, {
              clinicId: null,
              actorId: user.id,
              actorRole: "SUPER_ADMIN",
              action: "SUPER_ADMIN_PROVISIONED",
              resourceType: "USER",
              resourceId: user.id,
              ipAddress: req.ip,
              userAgent: req.get("user-agent"),
            });
          }
        }

        if (!user || !user.isActive) {
          return;
        }
        if (user.role !== "SUPER_ADMIN" && user.clinic?.status !== "ACTIVE") {
          return;
        }

        await tx.passwordResetToken.updateMany({
          where: { userId: user.id, usedAt: null },
          data: { usedAt: new Date() },
        });

        await tx.passwordResetToken.create({
          data: {
            userId: user.id,
            tokenHash,
            expiresAt: new Date(Date.now() + RESET_TTL_MS),
          },
        });

        await tx.outboxEvent.create({
          data: {
            aggregateType: "USER",
            aggregateId: user.id,
            eventType: "PASSWORD_RESET_REQUESTED",
            correlationId: req.requestId,
            payload: {
              userId: user.id,
              email: user.email,
              fullName: user.fullName,
              role: user.role,
              resetUrl: `${config.appPublicUrl}/reset-password?token=${rawToken}`,
              expiresInMinutes: 15,
            },
          },
        });

        await writeAuditLog(tx, {
          clinicId: user.clinicId,
          actorId: user.id,
          actorRole: user.role,
          action: "PASSWORD_RESET_REQUESTED",
          resourceType: "USER",
          resourceId: user.id,
          ipAddress: req.ip,
          userAgent: req.get("user-agent"),
        });
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }
    );

    res.json(genericMessage);
  } catch (error) {
    next(error);
  }
});

authRouter.post("/reset-password", async (req: Request, res: Response, next) => {
  try {
    const input = resetPasswordSchema.parse(req.body);
    const tokenHash = sha256Hex(input.token);
    const newPasswordHash = await bcrypt.hash(input.newPassword, 12);

    await prisma.$transaction(async (tx) => {
      const resetRecord = await tx.passwordResetToken.findUnique({
        where: { tokenHash },
        include: { user: true },
      });

      if (
        !resetRecord ||
        resetRecord.usedAt !== null ||
        resetRecord.expiresAt.getTime() < Date.now() ||
        !resetRecord.user.isActive
      ) {
        throw new BadRequestError(
          "INVALID_OR_EXPIRED_RESET_TOKEN",
          "This password reset link is invalid or has expired"
        );
      }

      const updated = await tx.passwordResetToken.updateMany({
        where: { id: resetRecord.id, usedAt: null },
        data: { usedAt: new Date() },
      });
      if (updated.count === 0) {
        throw new BadRequestError(
          "RESET_TOKEN_ALREADY_USED",
          "This password reset link has already been used"
        );
      }

      await tx.user.update({
        where: { id: resetRecord.userId },
        data: { passwordHash: newPasswordHash },
      });

      await tx.refreshToken.updateMany({
        where: { userId: resetRecord.userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });

      await writeAuditLog(tx, {
        clinicId: resetRecord.user.clinicId,
        actorId: resetRecord.userId,
        actorRole: resetRecord.user.role,
        action: "PASSWORD_RESET_COMPLETED",
        resourceType: "USER",
        resourceId: resetRecord.userId,
        ipAddress: req.ip,
        userAgent: req.get("user-agent"),
      });
    });

    clearAuthCookies(res);
    res.json({ message: "Password updated successfully. Please sign in." });
  } catch (error) {
    next(error);
  }
});

authRouter.post("/refresh", async (req: Request, res: Response, next) => {
  try {
    const rawRefresh = req.cookies?.[REFRESH_COOKIE_NAME] as string | undefined;
    if (!rawRefresh) {
      throw new UnauthorizedError("MISSING_REFRESH_TOKEN", "Refresh session not found");
    }

    const tokenHash = sha256Hex(rawRefresh);
    const existing = await prisma.refreshToken.findUnique({
      where: { tokenHash },
      include: {
        user: {
          include: { clinic: { select: { id: true, name: true, status: true } } },
        },
      },
    });

    if (!existing) {
      clearAuthCookies(res);
      throw new UnauthorizedError("INVALID_REFRESH_TOKEN", "Session expired. Please sign in again.");
    }

    // Reuse detection: if a rotated/revoked token is presented again, revoke the whole family
    if (existing.revokedAt !== null) {
      await prisma.$transaction(async (tx) => {
        await tx.refreshToken.updateMany({
          where: { familyId: existing.familyId, revokedAt: null },
          data: { revokedAt: new Date() },
        });
        await writeAuditLog(tx, {
          clinicId: existing.user.clinicId,
          actorId: existing.userId,
          actorRole: existing.user.role,
          action: "AUTH_REFRESH_REUSE_DETECTED",
          resourceType: "REFRESH_TOKEN",
          resourceId: existing.id,
          ipAddress: req.ip,
          userAgent: req.get("user-agent"),
        });
      });
      clearAuthCookies(res);
      throw new UnauthorizedError("REFRESH_TOKEN_REUSED", "Session compromised. Please sign in again.");
    }

    if (
      existing.expiresAt.getTime() < Date.now() ||
      !existing.user.isActive ||
      (existing.user.role !== "SUPER_ADMIN" && existing.user.clinic?.status !== "ACTIVE")
    ) {
      clearAuthCookies(res);
      throw new UnauthorizedError("SESSION_EXPIRED", "Session expired. Please sign in again.");
    }

    const nextRawRefresh = generateOpaqueToken(32);
    const nextRefreshHash = sha256Hex(nextRawRefresh);
    const nextTokenId = crypto.randomUUID();

    await prisma.$transaction(async (tx) => {
      const revoked = await tx.refreshToken.updateMany({
        where: { id: existing.id, revokedAt: null },
        data: { revokedAt: new Date(), replacedByTokenId: nextTokenId },
      });
      if (revoked.count === 0) {
        throw new UnauthorizedError("REFRESH_CONFLICT", "Session refreshed concurrently");
      }

      await tx.refreshToken.create({
        data: {
          id: nextTokenId,
          userId: existing.userId,
          tokenHash: nextRefreshHash,
          familyId: existing.familyId,
          expiresAt: new Date(Date.now() + REFRESH_TTL_MS),
        },
      });
    });

    const accessToken = signAccessToken(
      {
        sub: existing.user.id,
        role: existing.user.role as UserRole,
        clinicId: existing.user.clinicId,
        email: existing.user.email,
        fullName: existing.user.fullName,
      },
      config.jwtAccessSecret,
      15 * 60
    );

    setAuthCookies(res, accessToken, nextRawRefresh);
    res.json({
      user: {
        id: existing.user.id,
        email: existing.user.email,
        fullName: existing.user.fullName,
        role: existing.user.role,
        clinicId: existing.user.clinicId,
        clinicName: existing.user.clinic?.name ?? null,
      },
    });
  } catch (error) {
    next(error);
  }
});

authRouter.post("/logout", async (req: Request, res: Response, next) => {
  try {
    const rawRefresh = req.cookies?.[REFRESH_COOKIE_NAME] as string | undefined;
    if (rawRefresh) {
      await prisma.refreshToken.updateMany({
        where: { tokenHash: sha256Hex(rawRefresh), revokedAt: null },
        data: { revokedAt: new Date() },
      });
    }
    clearAuthCookies(res);
    res.json({ message: "Signed out" });
  } catch (error) {
    next(error);
  }
});

authRouter.post("/change-password", authenticate, async (req: Request, res: Response, next) => {
  try {
    const input = changePasswordSchema.parse(req.body);
    const user = await prisma.user.findUnique({ where: { id: req.user!.sub } });
    if (!user || !user.passwordHash) {
      throw new UnauthorizedError();
    }

    const ok = await bcrypt.compare(input.currentPassword, user.passwordHash);
    if (!ok) {
      throw new UnauthorizedError("INVALID_CURRENT_PASSWORD", "Current password is incorrect");
    }

    const newPasswordHash = await bcrypt.hash(input.newPassword, 12);
    await prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: user.id },
        data: { passwordHash: newPasswordHash },
      });
      await tx.refreshToken.updateMany({
        where: { userId: user.id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await writeAuditLog(tx, {
        clinicId: user.clinicId,
        actorId: user.id,
        actorRole: user.role,
        action: "PASSWORD_CHANGED",
        resourceType: "USER",
        resourceId: user.id,
        ipAddress: req.ip,
        userAgent: req.get("user-agent"),
      });
    });

    res.json({ message: "Password updated successfully" });
  } catch (error) {
    next(error);
  }
});

authRouter.get("/me", authenticate, async (req: Request, res: Response, next) => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.user!.sub },
      select: {
        id: true,
        email: true,
        fullName: true,
        role: true,
        clinicId: true,
        specialization: true,
        licenseNumber: true,
        isActive: true,
        clinic: {
          select: {
            id: true,
            name: true,
            slug: true,
            timezone: true,
            status: true,
            defaultConsultMinutes: true,
          },
        },
      },
    });

    if (!user || !user.isActive) {
      throw new UnauthorizedError("SESSION_INVALID", "User account is inactive");
    }

    res.json({
      user: {
        id: user.id,
        email: user.email,
        fullName: user.fullName,
        role: user.role,
        clinicId: user.clinicId,
        clinicName: user.clinic?.name ?? null,
        clinicTimezone: user.clinic?.timezone ?? null,
        specialization: user.specialization,
      },
    });
  } catch (error) {
    next(error);
  }
});
