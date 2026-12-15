import { z } from "zod";
import { emailSchema } from "./auth.schema";

export const SESSION_TYPES = ["MORNING", "AFTERNOON", "EVENING"] as const;
export type SessionType = (typeof SESSION_TYPES)[number];

export const SESSION_LABELS: Record<SessionType, string> = {
  MORNING: "Morning Session",
  AFTERNOON: "Afternoon Session",
  EVENING: "Evening Session",
};

export const SESSION_TOKEN_PREFIX: Record<SessionType, string> = {
  MORNING: "M",
  AFTERNOON: "A",
  EVENING: "E",
};

export function formatDisplayToken(sessionType: SessionType, tokenNumber: number): string {
  const prefix = SESSION_TOKEN_PREFIX[sessionType];
  return `${prefix}-${String(tokenNumber).padStart(3, "0")}`;
}

const hhmmRegex = /^([01]\d|2[0-3]):[0-5]\d$/;

export const upsertSessionScheduleSchema = z
  .object({
    doctorId: z.string().uuid(),
    sessionType: z.enum(SESSION_TYPES),
    startTime: z.string().regex(hhmmRegex, "Start time must be HH:mm (24h)"),
    endTime: z.string().regex(hhmmRegex, "End time must be HH:mm (24h)"),
    maxCapacity: z.number().int().min(1).max(500),
    isActive: z.boolean().default(true),
  })
  .superRefine((val, ctx) => {
    if (val.endTime <= val.startTime) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["endTime"],
        message: "End time must be later than start time",
      });
    }
  });

export const createPatientSchema = z.object({
  fullName: z.string().trim().min(2).max(120),
  email: emailSchema,
  phone: z.string().trim().min(6).max(30),
  dateOfBirth: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  gender: z.enum(["MALE", "FEMALE", "OTHER"]).optional(),
});

export const createAppointmentSchema = z.object({
  slotId: z.string().uuid(),
  patientId: z.string().uuid(),
  reason: z.string().trim().max(300).optional(),
});

export type UpsertSessionScheduleInput = z.infer<typeof upsertSessionScheduleSchema>;
export type CreatePatientInput = z.infer<typeof createPatientSchema>;
export type CreateAppointmentInput = z.infer<typeof createAppointmentSchema>;
