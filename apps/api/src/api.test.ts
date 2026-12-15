import assert from "node:assert/strict";
import test from "node:test";
import { hashRequestPayload } from "./middleware/idempotency";
import { getClinicDateString, zonedDateTimeToUtc } from "./lib/timezone";

test("hashRequestPayload produces identical hashes regardless of object key order", () => {
  const hashA = hashRequestPayload({ slotId: "abc", patientId: "xyz", reason: "Fever" });
  const hashB = hashRequestPayload({ reason: "Fever", patientId: "xyz", slotId: "abc" });
  const hashC = hashRequestPayload({ slotId: "abc", patientId: "xyz", reason: "Cough" });

  assert.equal(hashA, hashB);
  assert.notEqual(hashA, hashC);
});

test("zonedDateTimeToUtc converts IST clinic times accurately to UTC", () => {
  // 2026-12-06 09:00 Asia/Kolkata (UTC+05:30) == 2026-12-06T03:30:00.000Z
  const morningUtc = zonedDateTimeToUtc("2026-12-06", "09:00", "Asia/Kolkata");
  assert.equal(morningUtc.toISOString(), "2026-12-06T03:30:00.000Z");

  const dateStr = getClinicDateString("Asia/Kolkata", new Date("2026-12-06T20:00:00.000Z"));
  assert.equal(dateStr, "2026-12-07");
});
