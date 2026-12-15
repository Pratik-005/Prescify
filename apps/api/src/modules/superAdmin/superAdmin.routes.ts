import bcrypt from "bcryptjs";
import { Router, type Request, type Response } from "express";
import { prisma } from "@priscify/db";
import {
  createClinicAdminSchema,
  createClinicWithAdminSchema,
  NotFoundError,
  updateClinicStatusSchema,
} from "@priscify/shared";
import { writeAuditLog } from "../../lib/audit";
import { authenticate } from "../../middleware/authenticate";
import { requireRoles } from "../../middleware/authorize";

export const superAdminRouter = Router();
superAdminRouter.use(authenticate, requireRoles("SUPER_ADMIN"));

superAdminRouter.get("/clinics", async (_req: Request, res: Response, next) => {
  try {
    const clinics = await prisma.clinic.findMany({
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        name: true,
        slug: true,
        timezone: true,
        address: true,
        phone: true,
        defaultConsultMinutes: true,
        status: true,
        createdAt: true,
        _count: {
          select: {
            users: true,
            appointments: true,
            doctorSlots: true,
          },
        },
        users: {
          where: { role: "ADMIN" },
          select: { id: true, fullName: true, email: true, isActive: true },
        },
      },
    });
    res.json({ clinics });
  } catch (error) {
    next(error);
  }
});

superAdminRouter.post("/clinics", async (req: Request, res: Response, next) => {
  try {
    const input = createClinicWithAdminSchema.parse(req.body);
    const passwordHash = await bcrypt.hash(input.admin.password, 12);

    const result = await prisma.$transaction(async (tx) => {
      const clinic = await tx.clinic.create({
        data: {
          name: input.clinic.name,
          slug: input.clinic.slug,
          timezone: input.clinic.timezone,
          address: input.clinic.address,
          phone: input.clinic.phone,
          defaultConsultMinutes: input.clinic.defaultConsultMinutes,
          status: "ACTIVE",
        },
      });

      const adminUser = await tx.user.create({
        data: {
          clinicId: clinic.id,
          email: input.admin.email,
          passwordHash,
          fullName: input.admin.fullName,
          role: "ADMIN",
          isActive: true,
        },
        select: {
          id: true,
          email: true,
          fullName: true,
          role: true,
          clinicId: true,
        },
      });

      await writeAuditLog(tx, {
        clinicId: clinic.id,
        actorId: req.user!.sub,
        actorRole: req.user!.role,
        action: "CLINIC_CREATED",
        resourceType: "CLINIC",
        resourceId: clinic.id,
        ipAddress: req.ip,
        userAgent: req.get("user-agent"),
        metadata: { slug: clinic.slug },
      });

      await writeAuditLog(tx, {
        clinicId: clinic.id,
        actorId: req.user!.sub,
        actorRole: req.user!.role,
        action: "ADMIN_ONBOARDED",
        resourceType: "USER",
        resourceId: adminUser.id,
        ipAddress: req.ip,
        userAgent: req.get("user-agent"),
        metadata: { email: adminUser.email },
      });

      return { clinic, admin: adminUser };
    });

    res.status(201).json(result);
  } catch (error) {
    next(error);
  }
});

superAdminRouter.patch("/clinics/:clinicId/status", async (req: Request, res: Response, next) => {
  try {
    const clinicId = String(req.params.clinicId);
    const input = updateClinicStatusSchema.parse(req.body);

    const clinic = await prisma.$transaction(async (tx) => {
      const existing = await tx.clinic.findUnique({ where: { id: clinicId } });
      if (!existing) {
        throw new NotFoundError("CLINIC_NOT_FOUND", "Clinic not found");
      }

      const updated = await tx.clinic.update({
        where: { id: clinicId },
        data: { status: input.status },
      });

      if (input.status === "SUSPENDED") {
        await tx.refreshToken.updateMany({
          where: { user: { clinicId }, revokedAt: null },
          data: { revokedAt: new Date() },
        });
      }

      await writeAuditLog(tx, {
        clinicId,
        actorId: req.user!.sub,
        actorRole: req.user!.role,
        action: input.status === "SUSPENDED" ? "CLINIC_SUSPENDED" : "CLINIC_REACTIVATED",
        resourceType: "CLINIC",
        resourceId: clinicId,
        ipAddress: req.ip,
        userAgent: req.get("user-agent"),
      });

      return updated;
    });

    res.json({ clinic });
  } catch (error) {
    next(error);
  }
});

superAdminRouter.post("/clinics/:clinicId/admins", async (req: Request, res: Response, next) => {
  try {
    const clinicId = String(req.params.clinicId);
    const input = createClinicAdminSchema.parse(req.body);
    const passwordHash = await bcrypt.hash(input.password, 12);

    const admin = await prisma.$transaction(async (tx) => {
      const clinic = await tx.clinic.findUnique({ where: { id: clinicId } });
      if (!clinic) {
        throw new NotFoundError("CLINIC_NOT_FOUND", "Clinic not found");
      }

      const created = await tx.user.create({
        data: {
          clinicId,
          email: input.email,
          passwordHash,
          fullName: input.fullName,
          role: "ADMIN",
          isActive: true,
        },
        select: {
          id: true,
          clinicId: true,
          email: true,
          fullName: true,
          role: true,
          isActive: true,
        },
      });

      await writeAuditLog(tx, {
        clinicId,
        actorId: req.user!.sub,
        actorRole: req.user!.role,
        action: "ADMIN_ONBOARDED",
        resourceType: "USER",
        resourceId: created.id,
        ipAddress: req.ip,
        userAgent: req.get("user-agent"),
      });

      return created;
    });

    res.status(201).json({ admin });
  } catch (error) {
    next(error);
  }
});

superAdminRouter.get("/audit-logs", async (_req: Request, res: Response, next) => {
  try {
    const logs = await prisma.auditLog.findMany({
      where: {
        action: {
          in: [
            "SUPER_ADMIN_PROVISIONED",
            "CLINIC_CREATED",
            "CLINIC_SUSPENDED",
            "CLINIC_REACTIVATED",
            "ADMIN_ONBOARDED",
            "AUTH_REFRESH_REUSE_DETECTED",
            "PASSWORD_RESET_COMPLETED",
          ],
        },
      },
      orderBy: { createdAt: "desc" },
      take: 100,
      include: {
        clinic: { select: { name: true, slug: true } },
      },
    });

    res.json({ logs });
  } catch (error) {
    next(error);
  }
});
