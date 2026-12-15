import { z } from "zod";
import type { SessionType } from "./appointment.schema";

export const QUEUE_STATUSES = ["WAITING", "SKIPPED", "COMPLETED", "CANCELLED"] as const;
export type QueueStatus = (typeof QUEUE_STATUSES)[number];

export const DOCTOR_QUEUE_TRANSITIONS: Record<"WAITING" | "SKIPPED", ReadonlyArray<"WAITING" | "SKIPPED" | "COMPLETED">> = {
  WAITING: ["SKIPPED", "COMPLETED"],
  SKIPPED: ["WAITING", "COMPLETED"],
};

export function canDoctorTransitionQueue(
  currentStatus: QueueStatus,
  targetStatus: "WAITING" | "SKIPPED" | "COMPLETED"
): boolean {
  if (currentStatus !== "WAITING" && currentStatus !== "SKIPPED") {
    return false;
  }
  return DOCTOR_QUEUE_TRANSITIONS[currentStatus].includes(targetStatus);
}

export const queueTransitionSchema = z.object({
  targetStatus: z.enum(["WAITING", "SKIPPED", "COMPLETED"]),
  expectedVersion: z.number().int().min(0),
});

export interface PatientQueueSnapshot {
  displayToken: string;
  sessionType: SessionType;
  slotDate: string;
  slotWindow: string;
  isScheduledForFuture: boolean;
  patientsAhead: number;
  estimatedWaitMinutes: number;
  status: "WAITING" | "SKIPPED";
  doctorName: string;
  clinicName: string;
  servedByInstance?: string;
}

export type QueueTransitionInput = z.infer<typeof queueTransitionSchema>;
