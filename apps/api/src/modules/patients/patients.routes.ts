import crypto from "node:crypto";
import { Router, type Request, type Response } from "express";
import { prisma } from "@priscify/db";
import { createPatientSchema, NotFoundError } from "@priscify/shared";
import { writeAuditLog } from "../../lib/audit";
import { authenticate } from "../../middleware/authenticate";
import { requireRoles } from "../../middleware/authorize";

export const patientsRouter = Router();

patientsRouter.get(
  "/",
  authenticate,
  requireRoles("RECEPTIONIST", "DOCTOR"),
  async (req: Request, res: Response, next) => {
    try {
      const clinicId = req.user!.clinicId!;
      const q = typeof req.query.q === "string" ? req.query.q.trim() : "";

      const patients = await prisma.patient.findMany({
        where: {
          clinicId,
          ...(q
            ? {
                OR: [
                  { fullName: { contains: q, mode: "insensitive" } },
                  { email: { contains: q, mode: "insensitive" } },
                  { phone: { contains: q, mode: "insensitive" } },
                  { mrn: { contains: q, mode: "insensitive" } },
                ],
              }
            : {}),
        },
        orderBy: { createdAt: "desc" },
        take: 30,
      });

      res.json({ patients });
    } catch (error) {
      next(error);
    }
  }
);

patientsRouter.post(
  "/",
  authenticate,
  requireRoles("RECEPTIONIST"),
  async (req: Request, res: Response, next) => {
    try {
      const clinicId = req.user!.clinicId!;
      const input = createPatientSchema.parse(req.body);

      const patient = await prisma.$transaction(async (tx) => {
        const clinic = await tx.clinic.findUnique({
          where: { id: clinicId },
          select: { slug: true },
        });
        if (!clinic) throw new NotFoundError("CLINIC_NOT_FOUND");

        const prefix = clinic.slug.slice(0, 3).toUpperCase();
        const suffix = crypto.randomBytes(3).toString("hex").toUpperCase();
        const mrn = `MRN-${prefix}-${suffix}`;

        const created = await tx.patient.create({
          data: {
            clinicId,
            mrn,
            fullName: input.fullName,
            email: input.email,
            phone: input.phone,
            dateOfBirth: input.dateOfBirth ? new Date(`${input.dateOfBirth}T00:00:00.000Z`) : null,
            gender: input.gender ?? null,
          },
        });

        await writeAuditLog(tx, {
          clinicId,
          actorId: req.user!.sub,
          actorRole: req.user!.role,
          action: "PATIENT_CREATED",
          resourceType: "PATIENT",
          resourceId: created.id,
          ipAddress: req.ip,
          metadata: { mrn: created.mrn },
        });

        return created;
      });

      res.status(201).json({ patient });
    } catch (error) {
      next(error);
    }
  }
);
