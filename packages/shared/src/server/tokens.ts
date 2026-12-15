import crypto from "node:crypto";
import jwt from "jsonwebtoken";
import { UnauthorizedError } from "../errors";
import type { UserRole } from "../rbac/permissions";

export interface StaffAccessTokenPayload {
  sub: string;
  role: UserRole;
  clinicId: string | null;
  email: string;
  fullName: string;
  scope: "staff:access";
}

export interface PatientQueueTokenPayload {
  sub: string; // queueEntryId
  aid: string; // appointmentId
  sid: string; // slotId
  cid: string; // clinicId
  did: string; // doctorId
  tv: number; // tokenVersion
  scope: "patient:queue";
}

export interface PrescriptionDownloadTokenPayload {
  sub: string; // prescriptionId
  cid: string; // clinicId
  scope: "prescription:download";
}

export function generateOpaqueToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString("hex");
}

export function sha256Hex(value: string): string {
  return crypto.createHash("sha256").update(value).digest("hex");
}

export function signAccessToken(
  payload: Omit<StaffAccessTokenPayload, "scope">,
  secret: string,
  expiresInSeconds = 15 * 60
): string {
  return jwt.sign({ ...payload, scope: "staff:access" }, secret, {
    algorithm: "HS256",
    expiresIn: expiresInSeconds,
  });
}

export function verifyAccessToken(token: string, secret: string): StaffAccessTokenPayload {
  try {
    const decoded = jwt.verify(token, secret, { algorithms: ["HS256"] });
    if (typeof decoded !== "object" || decoded === null || decoded.scope !== "staff:access") {
      throw new UnauthorizedError("INVALID_ACCESS_TOKEN", "Invalid authentication token");
    }
    return decoded as StaffAccessTokenPayload;
  } catch {
    throw new UnauthorizedError("INVALID_ACCESS_TOKEN", "Invalid or expired authentication token");
  }
}

export function signPatientQueueToken(
  payload: Omit<PatientQueueTokenPayload, "scope">,
  secret: string,
  expiresAtUnixSeconds: number
): string {
  const nowSec = Math.floor(Date.now() / 1000);
  const ttlSec = Math.max(60, expiresAtUnixSeconds - nowSec);
  return jwt.sign({ ...payload, scope: "patient:queue" }, secret, {
    algorithm: "HS256",
    expiresIn: ttlSec,
  });
}

export function verifyPatientQueueToken(token: string, secret: string): PatientQueueTokenPayload {
  try {
    const decoded = jwt.verify(token, secret, { algorithms: ["HS256"] });
    if (typeof decoded !== "object" || decoded === null || decoded.scope !== "patient:queue") {
      throw new UnauthorizedError("INVALID_PATIENT_TOKEN", "Invalid queue link token");
    }
    return decoded as PatientQueueTokenPayload;
  } catch {
    throw new UnauthorizedError("INVALID_PATIENT_TOKEN", "This queue link is invalid or expired");
  }
}

export function signPrescriptionDownloadToken(
  payload: Omit<PrescriptionDownloadTokenPayload, "scope">,
  secret: string,
  ttlDays = 30
): string {
  return jwt.sign({ ...payload, scope: "prescription:download" }, secret, {
    algorithm: "HS256",
    expiresIn: ttlDays * 24 * 60 * 60,
  });
}

export function verifyPrescriptionDownloadToken(
  token: string,
  secret: string
): PrescriptionDownloadTokenPayload {
  try {
    const decoded = jwt.verify(token, secret, { algorithms: ["HS256"] });
    if (
      typeof decoded !== "object" ||
      decoded === null ||
      decoded.scope !== "prescription:download"
    ) {
      throw new UnauthorizedError("INVALID_DOWNLOAD_TOKEN", "Invalid prescription download link");
    }
    return decoded as PrescriptionDownloadTokenPayload;
  } catch {
    throw new UnauthorizedError(
      "INVALID_DOWNLOAD_TOKEN",
      "This prescription download link is invalid or expired"
    );
  }
}
