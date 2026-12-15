import { z } from "zod";

export const emailSchema = z.string().trim().toLowerCase().email("Valid email address is required");

export const passwordSchema = z
  .string()
  .min(8, "Password must be at least 8 characters")
  .max(128, "Password is too long");

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, "Password is required"),
});

export const forgotPasswordSchema = z.object({
  email: emailSchema,
});

export const resetPasswordSchema = z.object({
  token: z.string().trim().min(16, "Invalid reset token"),
  newPassword: passwordSchema,
});

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, "Current password is required"),
  newPassword: passwordSchema,
});

export const createStaffSchema = z
  .object({
    fullName: z.string().trim().min(2).max(120),
    email: emailSchema,
    password: passwordSchema,
    role: z.enum(["ADMIN", "RECEPTIONIST", "DOCTOR"]),
    specialization: z.string().trim().min(2).max(120).optional(),
    licenseNumber: z.string().trim().min(2).max(80).optional(),
    avgConsultMinutes: z.number().int().min(3).max(90).optional(),
  })
  .superRefine((val, ctx) => {
    if (val.role === "DOCTOR" && !val.specialization) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["specialization"],
        message: "Specialization is required for Doctor accounts",
      });
    }
  });

export const updateClinicSettingsSchema = z.object({
  defaultConsultMinutes: z.number().int().min(3).max(90),
  address: z.string().trim().max(300).optional(),
  phone: z.string().trim().max(40).optional(),
});

export type LoginInput = z.infer<typeof loginSchema>;
export type ForgotPasswordInput = z.infer<typeof forgotPasswordSchema>;
export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>;
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;
export type CreateStaffInput = z.infer<typeof createStaffSchema>;
export type UpdateClinicSettingsInput = z.infer<typeof updateClinicSettingsSchema>;
