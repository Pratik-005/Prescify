import { ForbiddenError } from "../errors";

export const USER_ROLES = ["SUPER_ADMIN", "ADMIN", "RECEPTIONIST", "DOCTOR"] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const ROLE_HOME_PATH: Record<UserRole, string> = {
  SUPER_ADMIN: "/super-admin",
  ADMIN: "/admin",
  RECEPTIONIST: "/reception",
  DOCTOR: "/doctor",
};

export const PERMISSIONS = {
  PLATFORM_CLINICS_MANAGE: "platform:clinics:manage",
  PLATFORM_AUDIT_READ: "platform:audit:read",
  CLINIC_SETTINGS_MANAGE: "clinic:settings:manage",
  CLINIC_STAFF_MANAGE: "clinic:staff:manage",
  CLINIC_SLOTS_MANAGE: "clinic:slots:manage",
  CLINIC_AUDIT_READ: "clinic:audit:read",
  CLINIC_OUTBOX_MANAGE: "clinic:outbox:manage",
  PATIENT_WRITE: "patient:write",
  PATIENT_READ: "patient:read",
  APPOINTMENT_BOOK: "appointment:book",
  APPOINTMENT_CANCEL: "appointment:cancel",
  APPOINTMENT_READ_CLINIC: "appointment:read:clinic",
  QUEUE_READ_CLINIC: "queue:read:clinic",
  QUEUE_READ_OWN: "queue:read:own",
  QUEUE_TRANSITION_OWN: "queue:transition:own",
  PRESCRIPTION_CREATE_OWN: "prescription:create:own",
  PRESCRIPTION_READ_OWN: "prescription:read:own",
} as const;

export type Permission = (typeof PERMISSIONS)[keyof typeof PERMISSIONS];

export const ROLE_PERMISSIONS: Record<UserRole, ReadonlySet<Permission>> = {
  SUPER_ADMIN: new Set<Permission>([
    PERMISSIONS.PLATFORM_CLINICS_MANAGE,
    PERMISSIONS.PLATFORM_AUDIT_READ,
  ]),
  ADMIN: new Set<Permission>([
    PERMISSIONS.CLINIC_SETTINGS_MANAGE,
    PERMISSIONS.CLINIC_STAFF_MANAGE,
    PERMISSIONS.CLINIC_SLOTS_MANAGE,
    PERMISSIONS.CLINIC_AUDIT_READ,
    PERMISSIONS.CLINIC_OUTBOX_MANAGE,
  ]),
  RECEPTIONIST: new Set<Permission>([
    PERMISSIONS.PATIENT_WRITE,
    PERMISSIONS.PATIENT_READ,
    PERMISSIONS.APPOINTMENT_BOOK,
    PERMISSIONS.APPOINTMENT_CANCEL,
    PERMISSIONS.APPOINTMENT_READ_CLINIC,
    PERMISSIONS.QUEUE_READ_CLINIC,
  ]),
  DOCTOR: new Set<Permission>([
    PERMISSIONS.PATIENT_READ,
    PERMISSIONS.QUEUE_READ_OWN,
    PERMISSIONS.QUEUE_TRANSITION_OWN,
    PERMISSIONS.PRESCRIPTION_CREATE_OWN,
    PERMISSIONS.PRESCRIPTION_READ_OWN,
  ]),
};

export function hasPermission(role: UserRole, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role].has(permission);
}

export function assertSameClinic(actorClinicId: string | null, targetClinicId: string): void {
  if (!actorClinicId || actorClinicId !== targetClinicId) {
    throw new ForbiddenError("TENANT_ACCESS_DENIED", "Cross-clinic access is forbidden");
  }
}

export function assertDoctorOwnership(actorUserId: string, targetDoctorId: string): void {
  if (actorUserId !== targetDoctorId) {
    throw new ForbiddenError(
      "DOCTOR_OWNERSHIP_REQUIRED",
      "You can only access consultations and queues assigned to you"
    );
  }
}

export function isSafeNextPath(nextPath: string | null | undefined): nextPath is string {
  if (!nextPath) return false;
  if (!nextPath.startsWith("/")) return false;
  if (nextPath.startsWith("//") || nextPath.startsWith("/\\")) return false;
  return /^\/(super-admin|admin|reception|doctor)(\/.*|\?.*)?$/.test(nextPath);
}
