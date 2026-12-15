"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { SESSION_LABELS, type SessionType } from "@priscify/shared";
import { StaffShell, type SessionUser } from "@/components/StaffShell";
import { StatusBadge } from "@/components/StatusBadge";
import { ApiClientError, apiFetch, newIdempotencyKey } from "@/lib/api";
import { createRealtimeSocket } from "@/lib/socket";

interface PatientItem {
  id: string;
  mrn: string;
  fullName: string;
  email: string;
  phone: string;
  gender: "MALE" | "FEMALE" | "OTHER" | null;
}

interface DoctorSummary {
  id: string;
  fullName: string;
  specialization: string | null;
}

interface SlotItem {
  id: string;
  doctorId: string;
  slotDate: string;
  sessionType: SessionType;
  startsAt: string;
  endsAt: string;
  maxCapacity: number;
  bookedCount: number;
  nextTokenNumber: number;
  status: "AVAILABLE" | "FULL" | "BLOCKED";
  doctor: DoctorSummary;
}

interface AppointmentItem {
  id: string;
  status: "BOOKED" | "COMPLETED" | "CANCELLED";
  reason: string | null;
  createdAt: string;
  patient: { id: string; mrn: string; fullName: string; phone: string; email: string };
  doctor: { id: string; fullName: string; specialization: string | null };
  slot: { id: string; slotDate: string; sessionType: SessionType; startsAt: string; endsAt: string };
  queueEntry: {
    id: string;
    tokenNumber: number;
    displayToken: string;
    status: "WAITING" | "SKIPPED" | "COMPLETED" | "CANCELLED";
  } | null;
  prescription: { pdfStatus: "PENDING" | "PROCESSING" | "READY" | "FAILED" } | null;
  patientQueueUrl: string | null;
}

function getTodayIsoInTz(tz?: string | null): string {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: tz || "Asia/Kolkata",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

function ReceptionContent({
  user,
  onInstance,
}: {
  user: SessionUser;
  onInstance: (id: string | null) => void;
}) {
  const [selectedDate, setSelectedDate] = useState(() => getTodayIsoInTz(user.clinicTimezone));
  const [doctorFilter, setDoctorFilter] = useState("");
  const [doctors, setDoctors] = useState<DoctorSummary[]>([]);
  const [slots, setSlots] = useState<SlotItem[]>([]);
  const [appointments, setAppointments] = useState<AppointmentItem[]>([]);
  const [selectedSlotFilter, setSelectedSlotFilter] = useState("");

  // Patient Search & Selection
  const [searchQuery, setSearchQuery] = useState("");
  const [patients, setPatients] = useState<PatientItem[]>([]);
  const [selectedPatient, setSelectedPatient] = useState<PatientItem | null>(null);
  const [selectedSlotId, setSelectedSlotId] = useState("");
  const [reason, setReason] = useState("");
  const [bookingKey, setBookingKey] = useState(() => newIdempotencyKey());

  // New Patient Modal
  const [showNewPatient, setShowNewPatient] = useState(false);
  const [pName, setPName] = useState("");
  const [pEmail, setPEmail] = useState("");
  const [pPhone, setPPhone] = useState("");
  const [pGender, setPGender] = useState<"" | "MALE" | "FEMALE" | "OTHER">("");

  // Booking Receipt & Alerts
  const [bookingReceipt, setBookingReceipt] = useState<{
    displayToken: string;
    patientQueueUrl: string;
    patientName: string;
  } | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [booking, setBooking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadDoctors = useCallback(async () => {
    const res = await apiFetch<{ doctors: DoctorSummary[] }>("/doctors");
    setDoctors(res.doctors);
  }, []);

  const loadPatients = useCallback(async (q: string) => {
    const res = await apiFetch<{ patients: PatientItem[] }>(
      `/patients${q ? `?q=${encodeURIComponent(q)}` : ""}`
    );
    setPatients(res.patients);
  }, []);

  const loadSlotsAndAppointments = useCallback(async () => {
    const docQuery = doctorFilter ? `&doctorId=${encodeURIComponent(doctorFilter)}` : "";
    const [slotRes, apptRes] = await Promise.all([
      apiFetch<{ slots: SlotItem[] }>(`/slots?date=${selectedDate}${docQuery}`),
      apiFetch<{ appointments: AppointmentItem[] }>(
        `/appointments?date=${selectedDate}${
          selectedSlotFilter ? `&slotId=${encodeURIComponent(selectedSlotFilter)}` : ""
        }`
      ),
    ]);
    setSlots(slotRes.slots);
    setAppointments(apptRes.appointments);
  }, [doctorFilter, selectedDate, selectedSlotFilter]);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (active) void loadDoctors().catch(() => undefined);
    });
    return () => {
      active = false;
    };
  }, [loadDoctors]);

  useEffect(() => {
    const t = setTimeout(() => {
      void loadPatients(searchQuery).catch(() => undefined);
    }, 180);
    return () => clearTimeout(t);
  }, [searchQuery, loadPatients]);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (!active) return;
      void loadSlotsAndAppointments().catch((err) => {
        if (active) {
          setError(err instanceof ApiClientError ? err.message : "Failed to load clinic slots");
        }
      });
    });
    return () => {
      active = false;
    };
  }, [loadSlotsAndAppointments]);

  useEffect(() => {
    const socket = createRealtimeSocket();
    socket.on("realtime:connected", (payload: { instanceId?: string }) => {
      onInstance(payload.instanceId ?? null);
    });
    socket.on("queue:updated", () => {
      void loadSlotsAndAppointments().catch(() => undefined);
    });
    socket.on("connect", () => {
      void loadSlotsAndAppointments().catch(() => undefined);
    });
    socket.on("disconnect", () => {
      onInstance(null);
    });
    return () => {
      socket.disconnect();
      onInstance(null);
    };
  }, [loadSlotsAndAppointments, onInstance]);

  async function handleCreatePatient(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      const res = await apiFetch<{ patient: PatientItem }>("/patients", {
        method: "POST",
        body: JSON.stringify({
          fullName: pName,
          email: pEmail,
          phone: pPhone,
          ...(pGender ? { gender: pGender } : {}),
        }),
      });
      setSelectedPatient(res.patient);
      setShowNewPatient(false);
      setPName("");
      setPEmail("");
      setPPhone("");
      setPGender("");
      setBookingKey(newIdempotencyKey());
      await loadPatients(searchQuery);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to register patient");
    }
  }

  async function handleBookAppointment(e: FormEvent) {
    e.preventDefault();
    if (!selectedPatient || !selectedSlotId) return;
    setError(null);
    setBooking(true);
    try {
      const res = await apiFetch<{
        queueEntry: { displayToken: string };
        patientQueueUrl: string;
      }>("/appointments", {
        method: "POST",
        headers: { "Idempotency-Key": bookingKey },
        body: JSON.stringify({
          slotId: selectedSlotId,
          patientId: selectedPatient.id,
          reason: reason.trim() || undefined,
        }),
      });
      setBookingReceipt({
        displayToken: res.queueEntry.displayToken,
        patientQueueUrl: res.patientQueueUrl,
        patientName: selectedPatient.fullName,
      });
      setReason("");
      setBookingKey(newIdempotencyKey());
      await loadSlotsAndAppointments();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to book appointment");
    } finally {
      setBooking(false);
    }
  }

  async function handleCancelAppointment(id: string) {
    setError(null);
    try {
      await apiFetch(`/appointments/${id}/cancel`, { method: "PATCH" });
      await loadSlotsAndAppointments();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to cancel appointment");
    }
  }

  function copyUrl(relativeUrl: string, id: string) {
    const full = `${window.location.origin}${relativeUrl}`;
    void navigator.clipboard?.writeText(full);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1800);
  }

  const fmtTime = useMemo(
    () => (iso: string) =>
      new Intl.DateTimeFormat("en-IN", {
        timeZone: user.clinicTimezone || "Asia/Kolkata",
        hour: "2-digit",
        minute: "2-digit",
        hour12: true,
      }).format(new Date(iso)),
    [user.clinicTimezone]
  );

  return (
    <div className="space-y-6">
      {error ? (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          {error}
        </div>
      ) : null}

      {bookingReceipt ? (
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-emerald-200 bg-emerald-50 p-4">
          <div>
            <div className="text-xs font-semibold uppercase tracking-wide text-emerald-700">
              Appointment Confirmed
            </div>
            <div className="mt-1 text-sm text-slate-900">
              <span className="font-semibold">{bookingReceipt.patientName}</span> assigned Token{" "}
              <span className="font-mono text-base font-bold text-teal-800">
                {bookingReceipt.displayToken}
              </span>
            </div>
            <div className="mt-0.5 text-xs text-slate-600">
              Reminder email queued automatically; patient link expires immediately when Doctor closes the visit.
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => copyUrl(bookingReceipt.patientQueueUrl, "receipt")}
              className="rounded-lg bg-teal-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-teal-800"
            >
              {copiedId === "receipt" ? "Copied Link!" : "Copy Patient Queue Link"}
            </button>
            <a
              href={bookingReceipt.patientQueueUrl}
              target="_blank"
              rel="noreferrer"
              className="rounded-lg border border-teal-300 bg-white px-3.5 py-2 text-xs font-medium text-teal-800 hover:bg-teal-50"
            >
              Open Preview
            </a>
            <button
              type="button"
              onClick={() => setBookingReceipt(null)}
              className="rounded-lg px-2 py-2 text-xs text-slate-500 hover:text-slate-700"
            >
              Dismiss
            </button>
          </div>
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Patient Lookup & Selection */}
        <section className="rounded-2xl border border-slate-200 bg-white p-5 lg:col-span-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-900">1. Select Patient</h2>
            <button
              type="button"
              onClick={() => setShowNewPatient(true)}
              className="rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-teal-800"
            >
              + New Patient
            </button>
          </div>

          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search name, phone, email, or MRN..."
            className="mt-3 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-teal-600 focus:outline-none"
          />

          <div className="mt-3 max-h-80 space-y-2 overflow-y-auto">
            {patients.map((p) => {
              const selected = selectedPatient?.id === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    setSelectedPatient(p);
                    setBookingKey(newIdempotencyKey());
                  }}
                  className={`w-full rounded-xl border p-3 text-left transition ${
                    selected
                      ? "border-teal-600 bg-teal-50/70"
                      : "border-slate-200 bg-white hover:bg-slate-50"
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-medium text-slate-900">{p.fullName}</span>
                    <span className="font-mono text-[11px] text-slate-500">{p.mrn}</span>
                  </div>
                  <div className="mt-0.5 text-xs text-slate-500">
                    {p.email} · {p.phone}
                  </div>
                </button>
              );
            })}
            {patients.length === 0 ? (
              <div className="py-6 text-center text-xs text-slate-500">
                No matching patients found.
              </div>
            ) : null}
          </div>
        </section>

        {/* Session Slots & Idempotent Booking */}
        <section className="rounded-2xl border border-slate-200 bg-white p-5 lg:col-span-8">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-base font-semibold text-slate-900">
              2. Choose Doctor Session Slot
            </h2>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="date"
                value={selectedDate}
                onChange={(e) => {
                  setSelectedDate(e.target.value);
                  setSelectedSlotId("");
                  setSelectedSlotFilter("");
                  setBookingKey(newIdempotencyKey());
                }}
                className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
              />
              <select
                value={doctorFilter}
                onChange={(e) => setDoctorFilter(e.target.value)}
                className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
              >
                <option value="">All Doctors</option>
                {doctors.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.fullName}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
            {slots.map((slot) => {
              const selected = selectedSlotId === slot.id;
              const disabled = slot.status !== "AVAILABLE";
              const pct = Math.min(100, Math.round((slot.bookedCount / slot.maxCapacity) * 100));
              const remaining = Math.max(0, slot.maxCapacity - slot.bookedCount);

              return (
                <button
                  key={slot.id}
                  type="button"
                  disabled={disabled}
                  onClick={() => {
                    setSelectedSlotId(slot.id);
                    setBookingKey(newIdempotencyKey());
                  }}
                  className={`rounded-xl border p-4 text-left transition ${
                    selected
                      ? "border-teal-600 bg-teal-50/70 ring-1 ring-teal-600"
                      : disabled
                        ? "border-slate-200 bg-slate-50 opacity-65 cursor-not-allowed"
                        : "border-slate-200 bg-white hover:border-slate-300"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-sm font-semibold text-slate-900">
                        {slot.doctor.fullName}
                      </div>
                      <div className="text-xs text-slate-500">
                        {SESSION_LABELS[slot.sessionType]} · {fmtTime(slot.startsAt)} –{" "}
                        {fmtTime(slot.endsAt)}
                      </div>
                    </div>
                    <StatusBadge status={slot.status} />
                  </div>
                  <div className="mt-3">
                    <div className="flex justify-between text-xs text-slate-600">
                      <span>
                        {slot.bookedCount} / {slot.maxCapacity} booked
                      </span>
                      <span className="font-medium text-teal-800">{remaining} left</span>
                    </div>
                    <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
                      <div
                        className={`h-full rounded-full ${
                          slot.status === "FULL" ? "bg-amber-500" : "bg-teal-600"
                        }`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                </button>
              );
            })}
            {slots.length === 0 ? (
              <div className="col-span-full py-6 text-center text-xs text-slate-500">
                No active doctor session schedules found for this date. Ask Clinic Admin to configure Doctor Time Slots.
              </div>
            ) : null}
          </div>

          <form
            onSubmit={handleBookAppointment}
            className="mt-5 flex flex-col gap-3 border-t border-slate-100 pt-4 sm:flex-row sm:items-end"
          >
            <div className="flex-1">
              <label className="block text-xs font-medium text-slate-700">
                Visit Reason (optional)
              </label>
              <input
                type="text"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder={
                  selectedPatient
                    ? `Reason for ${selectedPatient.fullName}...`
                    : "Select a patient and session slot first..."
                }
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <button
              type="submit"
              disabled={!selectedPatient || !selectedSlotId || booking}
              className="rounded-lg bg-teal-700 px-5 py-2.5 text-sm font-medium text-white hover:bg-teal-800 disabled:opacity-50"
            >
              {booking ? "Booking..." : "Confirm Booking"}
            </button>
          </form>
        </section>
      </div>

      {/* Session Queue & Appointments Table */}
      <section className="rounded-2xl border border-slate-200 bg-white p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Booked Appointments & Session Queues ({selectedDate})
            </h2>
            <p className="text-xs text-slate-500">
              Only the assigned Doctor can close consultations; Reception can copy queue links or cancel open bookings.
            </p>
          </div>
          <select
            value={selectedSlotFilter}
            onChange={(e) => setSelectedSlotFilter(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
          >
            <option value="">All Sessions on {selectedDate}</option>
            {slots.map((s) => (
              <option key={s.id} value={s.id}>
                {s.doctor.fullName} — {s.sessionType} ({s.bookedCount}/{s.maxCapacity})
              </option>
            ))}
          </select>
        </div>

        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs text-slate-500">
                <th className="pb-2 font-medium">Token</th>
                <th className="pb-2 font-medium">Patient</th>
                <th className="pb-2 font-medium">Doctor / Session</th>
                <th className="pb-2 font-medium">Queue Status</th>
                <th className="pb-2 font-medium">Rx PDF Status</th>
                <th className="pb-2 text-right font-medium">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {appointments.map((appt) => (
                <tr key={appt.id}>
                  <td className="py-3 font-mono font-semibold text-teal-800">
                    {appt.queueEntry?.displayToken ?? "-"}
                  </td>
                  <td className="py-3">
                    <div className="font-medium text-slate-900">{appt.patient.fullName}</div>
                    <div className="text-xs text-slate-500">
                      {appt.patient.phone} · {appt.patient.email}
                    </div>
                  </td>
                  <td className="py-3 text-xs text-slate-700">
                    <div className="font-medium">{appt.doctor.fullName}</div>
                    <div className="text-slate-500">{appt.slot.sessionType}</div>
                  </td>
                  <td className="py-3">
                    <StatusBadge status={appt.queueEntry?.status ?? appt.status} />
                  </td>
                  <td className="py-3">
                    {appt.prescription ? (
                      <StatusBadge status={appt.prescription.pdfStatus} />
                    ) : (
                      <span className="text-xs text-slate-400">NONE</span>
                    )}
                  </td>
                  <td className="py-3 text-right space-x-2">
                    {appt.patientQueueUrl ? (
                      <button
                        type="button"
                        onClick={() => copyUrl(appt.patientQueueUrl!, appt.id)}
                        className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                      >
                        {copiedId === appt.id ? "Copied" : "Copy Link"}
                      </button>
                    ) : null}
                    {appt.status === "BOOKED" ? (
                      <button
                        type="button"
                        onClick={() => void handleCancelAppointment(appt.id)}
                        className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-xs font-medium text-rose-700 hover:bg-rose-100"
                      >
                        Cancel
                      </button>
                    ) : null}
                  </td>
                </tr>
              ))}
              {appointments.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-xs text-slate-500">
                    No appointments booked for this selection yet.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </section>

      {showNewPatient ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl">
            <h3 className="text-base font-semibold text-slate-900">Register New Patient</h3>
            <p className="mt-1 text-xs text-slate-500">
              Patient email must be unique within the clinic and is used for reminders and prescription PDFs.
            </p>
            <form onSubmit={handleCreatePatient} className="mt-4 space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700">Full Name</label>
                <input
                  type="text"
                  required
                  value={pName}
                  onChange={(e) => setPName(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Email (required & unique)
                </label>
                <input
                  type="email"
                  required
                  value={pEmail}
                  onChange={(e) => setPEmail(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700">Phone</label>
                  <input
                    type="text"
                    required
                    value={pPhone}
                    onChange={(e) => setPPhone(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">Gender</label>
                  <select
                    value={pGender}
                    onChange={(e) =>
                      setPGender(e.target.value as "" | "MALE" | "FEMALE" | "OTHER")
                    }
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    <option value="">Optional</option>
                    <option value="MALE">Male</option>
                    <option value="FEMALE">Female</option>
                    <option value="OTHER">Other</option>
                  </select>
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowNewPatient(false)}
                  className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-teal-700 px-4 py-1.5 text-xs font-medium text-white"
                >
                  Register Patient
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export default function ReceptionPage() {
  const [realtimeInstance, setRealtimeInstance] = useState<string | null>(null);
  return (
    <StaffShell
      expectedRole="RECEPTIONIST"
      title="Medical Receptionist Dashboard"
      subtitle="Capacity-locked session booking, front-desk token issuance, and clinic queues"
      realtimeInstance={realtimeInstance}
    >
      {(user) => <ReceptionContent user={user} onInstance={setRealtimeInstance} />}
    </StaffShell>
  );
}
