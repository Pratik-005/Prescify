import { z } from "zod";
import { emailSchema, passwordSchema } from "./auth.schema";

export const createClinicWithAdminSchema = z.object({
  clinic: z.object({
    name: z.string().trim().min(2).max(150),
    slug: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Slug must be lowercase alphanumeric with hyphens")
      .min(2)
      .max(80),
    timezone: z.string().trim().min(2).max(64).default("Asia/Kolkata"),
    address: z.string().trim().max(300).optional(),
    phone: z.string().trim().max(40).optional(),
    defaultConsultMinutes: z.number().int().min(3).max(90).default(10),
  }),
  admin: z.object({
    fullName: z.string().trim().min(2).max(120),
    email: emailSchema,
    password: passwordSchema,
  }),
});

export const updateClinicStatusSchema = z.object({
  status: z.enum(["ACTIVE", "SUSPENDED"]),
});

export const createClinicAdminSchema = z.object({
  fullName: z.string().trim().min(2).max(120),
  email: emailSchema,
  password: passwordSchema,
});

export type CreateClinicWithAdminInput = z.infer<typeof createClinicWithAdminSchema>;
export type UpdateClinicStatusInput = z.infer<typeof updateClinicStatusSchema>;
export type CreateClinicAdminInput = z.infer<typeof createClinicAdminSchema>;
