import assert from "node:assert/strict";
import test from "node:test";
import {
  canDoctorTransitionQueue,
  formatDisplayToken,
  hasPermission,
  isSafeNextPath,
  PERMISSIONS,
} from "./index";
import {
  signAccessToken,
  signPatientQueueToken,
  signPrescriptionDownloadToken,
  verifyAccessToken,
  verifyPatientQueueToken,
  verifyPrescriptionDownloadToken,
} from "./server";

test("token signing, verification, tamper rejection, and scope checks", () => {
  const secret = "unit-test-secret-at-least-32-chars";
  const accessToken = signAccessToken(
    {
      sub: "user-1",
      role: "DOCTOR",
      clinicId: "clinic-1",
      email: "dr@clinic.com",
      fullName: "Dr. Sharma",
    },
    secret,
    60
  );
  const decodedAccess = verifyAccessToken(accessToken, secret);
  assert.equal(decodedAccess.role, "DOCTOR");
  assert.equal(decodedAccess.clinicId, "clinic-1");

  const queueToken = signPatientQueueToken(
    {
      sub: "entry-1",
      aid: "appt-1",
      sid: "slot-1",
      cid: "clinic-1",
      did: "doc-1",
      tv: 1,
    },
    secret,
    Math.floor(Date.now() / 1000) + 3600
  );
  const decodedQueue = verifyPatientQueueToken(queueToken, secret);
  assert.equal(decodedQueue.sub, "entry-1");
  assert.equal(decodedQueue.tv, 1);

  assert.throws(() => verifyPatientQueueToken(`${queueToken}tampered`, secret));
  assert.throws(() => verifyPrescriptionDownloadToken(queueToken, secret));

  const rxToken = signPrescriptionDownloadToken(
    { sub: "rx-1", cid: "clinic-1" },
    secret,
    30
  );
  const decodedRx = verifyPrescriptionDownloadToken(rxToken, secret);
  assert.equal(decodedRx.sub, "rx-1");
});

test("RBAC matrix, display tokens, safe next redirects, and queue transitions", () => {
  assert.equal(formatDisplayToken("MORNING", 7), "M-007");
  assert.equal(formatDisplayToken("EVENING", 12), "E-012");

  assert.equal(hasPermission("RECEPTIONIST", PERMISSIONS.APPOINTMENT_BOOK), true);
  assert.equal(hasPermission("RECEPTIONIST", PERMISSIONS.PRESCRIPTION_CREATE_OWN), false);
  assert.equal(hasPermission("DOCTOR", PERMISSIONS.QUEUE_TRANSITION_OWN), true);
  assert.equal(hasPermission("SUPER_ADMIN", PERMISSIONS.PRESCRIPTION_READ_OWN), false);
  assert.equal(hasPermission("ADMIN", PERMISSIONS.CLINIC_SLOTS_MANAGE), true);

  assert.equal(canDoctorTransitionQueue("WAITING", "COMPLETED"), true);
  assert.equal(canDoctorTransitionQueue("WAITING", "SKIPPED"), true);
  assert.equal(canDoctorTransitionQueue("SKIPPED", "WAITING"), true);
  assert.equal(canDoctorTransitionQueue("COMPLETED", "WAITING"), false);
  assert.equal(canDoctorTransitionQueue("CANCELLED", "COMPLETED"), false);

  assert.equal(isSafeNextPath("/doctor"), true);
  assert.equal(isSafeNextPath("/admin?tab=slots"), true);
  assert.equal(isSafeNextPath("//evil.com"), false);
  assert.equal(isSafeNextPath("https://evil.com"), false);
});
