import { z } from "zod";

export const medicationItemSchema = z.object({
  name: z.string().trim().min(1, "Medicine name is required").max(150),
  dosage: z.string().trim().min(1, "Dosage is required").max(80),
  frequency: z.string().trim().min(1, "Frequency is required").max(100),
  duration: z.string().trim().min(1, "Duration is required").max(80),
  instructions: z.string().trim().max(250).optional(),
});

export const createPrescriptionSchema = z.object({
  appointmentId: z.string().uuid(),
  expectedVersion: z.number().int().min(0),
  diagnosis: z.string().trim().min(2, "Diagnosis is required").max(500),
  clinicalNotes: z.string().trim().max(2000).optional(),
  medications: z.array(medicationItemSchema).min(1, "Add at least one medication"),
});

export type MedicationItem = z.infer<typeof medicationItemSchema>;
export type CreatePrescriptionInput = z.infer<typeof createPrescriptionSchema>;
