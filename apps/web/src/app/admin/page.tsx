"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { SessionType } from "@priscify/shared";
import { StaffShell } from "@/components/StaffShell";
import { StatusBadge } from "@/components/StatusBadge";
import { ApiClientError, apiFetch } from "@/lib/api";

interface StaffMember {
  id: string;
  email: string;
  fullName: string;
  role: "ADMIN" | "RECEPTIONIST" | "DOCTOR";
  specialization: string | null;
  licenseNumber: string | null;
  avgConsultMinutes: number | null;
  isActive: boolean;
}

interface ScheduleItem {
  id: string;
  doctorId: string;
  sessionType: SessionType;
  startTime: string;
  endTime: string;
  maxCapacity: number;
  isActive: boolean;
  doctor: { id: string; fullName: string; specialization: string | null };
  slots: Array<{ id: string; bookedCount: number; maxCapacity: number; status: string }>;
}

interface ClinicData {
  id: string;
  name: string;
  defaultConsultMinutes: number;
  address: string | null;
  phone: string | null;
  timezone: string;
}

interface AuditLogRow {
  id: string;
  action: string;
  actorRole: string | null;
  resourceType: string;
  resourceId: string;
  ipAddress: string | null;
  createdAt: string;
}

interface OutboxRow {
  id: string;
  eventType: string;
  status: "PENDING" | "DEAD_LETTER";
  attempts: number;
  lastError: string | null;
  createdAt: string;
}

function AdminContent() {
  const [tab, setTab] = useState<"schedules" | "staff" | "governance">("schedules");
  const [clinic, setClinic] = useState<ClinicData | null>(null);
  const [staff, setStaff] = useState<StaffMember[]>([]);
  const [schedules, setSchedules] = useState<ScheduleItem[]>([]);
  const [todayDate, setTodayDate] = useState("");
  const [auditLogs, setAuditLogs] = useState<AuditLogRow[]>([]);
  const [outbox, setOutbox] = useState<OutboxRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Unified Doctor Time Slots (Configure Once)
  const [doctorId, setDoctorId] = useState("");
  const [sessionType, setSessionType] = useState<SessionType>("MORNING");
  const [startTime, setStartTime] = useState("09:00");
  const [endTime, setEndTime] = useState("13:00");
  const [maxCapacity, setMaxCapacity] = useState(20);
  const [isActive, setIsActive] = useState(true);

  // Staff Creation
  const [staffName, setStaffName] = useState("");
  const [staffEmail, setStaffEmail] = useState("");
  const [staffPassword, setStaffPassword] = useState("");
  const [staffRole, setStaffRole] = useState<"RECEPTIONIST" | "DOCTOR" | "ADMIN">("DOCTOR");
  const [specialization, setSpecialization] = useState("");
  const [licenseNumber, setLicenseNumber] = useState("");
  const [avgConsultMinutes, setAvgConsultMinutes] = useState("");

  // Clinic Default Minutes
  const [defaultMinutes, setDefaultMinutes] = useState(10);

  const loadAll = useCallback(async () => {
    try {
      const [cRes, sRes, schRes, aRes, oRes] = await Promise.all([
        apiFetch<{ clinic: ClinicData }>("/admin/clinic"),
        apiFetch<{ staff: StaffMember[] }>("/admin/staff"),
        apiFetch<{ schedules: ScheduleItem[]; todayDate: string }>("/admin/schedules"),
        apiFetch<{ logs: AuditLogRow[] }>("/admin/audit-logs"),
        apiFetch<{ events: OutboxRow[] }>("/admin/outbox"),
      ]);
      setClinic(cRes.clinic);
      setDefaultMinutes(cRes.clinic.defaultConsultMinutes);
      setStaff(sRes.staff);
      setSchedules(schRes.schedules);
      setTodayDate(schRes.todayDate);
      setAuditLogs(aRes.logs);
      setOutbox(oRes.events);

      const firstDoc = sRes.staff.find((m) => m.role === "DOCTOR");
      setDoctorId((prev) => prev || firstDoc?.id || "");
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to load clinic admin data");
    }
  }, []);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (active) void loadAll();
    });
    return () => {
      active = false;
    };
  }, [loadAll]);

  async function handleSaveSchedule(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setFeedback(null);
    try {
      await apiFetch("/admin/schedules", {
        method: "PUT",
        body: JSON.stringify({
          doctorId,
          sessionType,
          startTime,
          endTime,
          maxCapacity: Number(maxCapacity),
          isActive,
        }),
      });
      setFeedback(`Saved ${sessionType} slot configuration (applies to every day going forward).`);
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to save session slot");
    }
  }

  async function handleCreateStaff(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setFeedback(null);
    try {
      await apiFetch("/admin/staff", {
        method: "POST",
        body: JSON.stringify({
          fullName: staffName,
          email: staffEmail,
          password: staffPassword,
          role: staffRole,
          ...(staffRole === "DOCTOR"
            ? {
                specialization,
                licenseNumber: licenseNumber || undefined,
                avgConsultMinutes: avgConsultMinutes ? Number(avgConsultMinutes) : undefined,
              }
            : {}),
        }),
      });
      setFeedback(`Created ${staffRole} account for ${staffName}.`);
      setStaffName("");
      setStaffEmail("");
      setStaffPassword("");
      setSpecialization("");
      setLicenseNumber("");
      setAvgConsultMinutes("");
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to create staff member");
    }
  }

  async function handleUpdateClinicSettings(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await apiFetch("/admin/clinic", {
        method: "PATCH",
        body: JSON.stringify({ defaultConsultMinutes: Number(defaultMinutes) }),
      });
      setFeedback("Updated clinic wait-time defaults.");
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to update settings");
    }
  }

  async function handleRetryOutbox(id: string) {
    try {
      await apiFetch(`/admin/outbox/${id}/retry`, { method: "POST" });
      setFeedback("Dead-letter event queued for retry.");
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to requeue outbox event");
    }
  }

  const doctors = staff.filter((s) => s.role === "DOCTOR");
  const deadCount = outbox.filter((o) => o.status === "DEAD_LETTER").length;

  return (
    <div className="space-y-6">
      {/* KPIs */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-500">Clinic Doctors</div>
          <div className="mt-1 text-2xl font-semibold text-slate-900">{doctors.length}</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-500">Configured Sessions</div>
          <div className="mt-1 text-2xl font-semibold text-teal-700">{schedules.length}</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-500">Clinic Staff Total</div>
          <div className="mt-1 text-2xl font-semibold text-slate-900">{staff.length}</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-500">Dead-Letter Alerts</div>
          <div
            className={`mt-1 text-2xl font-semibold ${
              deadCount > 0 ? "text-rose-700" : "text-emerald-700"
            }`}
          >
            {deadCount}
          </div>
        </div>
      </div>

      {/* Navigation Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
        <div className="flex gap-2">
          {(
            [
              ["schedules", "Doctor Time Slots"],
              ["staff", "Staff Management"],
              ["governance", "Audit Logs & Outbox"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              className={`rounded-lg px-3.5 py-2 text-xs font-medium ${
                tab === key
                  ? "bg-teal-700 text-white"
                  : "bg-white text-slate-700 border border-slate-200 hover:bg-slate-50"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        {clinic ? (
          <form onSubmit={handleUpdateClinicSettings} className="flex items-center gap-2 text-xs">
            <span className="text-slate-600">Avg mins/patient:</span>
            <input
              type="number"
              min={3}
              max={90}
              value={defaultMinutes}
              onChange={(e) => setDefaultMinutes(Number(e.target.value))}
              className="w-16 rounded-md border border-slate-300 bg-white px-2 py-1 text-xs"
            />
            <button
              type="submit"
              className="rounded-md border border-slate-200 bg-white px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-50"
            >
              Save
            </button>
          </form>
        ) : null}
      </div>

      {error ? (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          {error}
        </div>
      ) : null}
      {feedback ? (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          {feedback}
        </div>
      ) : null}

      {tab === "schedules" ? (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          <section className="rounded-2xl border border-slate-200 bg-white p-6">
            <h2 className="text-base font-semibold text-slate-900">Configure Doctor Time Slots</h2>
            <p className="mt-1 text-xs text-slate-500">
              Set each doctor&apos;s Morning, Afternoon, or Evening capacity once. It applies automatically every day.
            </p>
            <form onSubmit={handleSaveSchedule} className="mt-4 space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700">Doctor</label>
                <select
                  required
                  value={doctorId}
                  onChange={(e) => setDoctorId(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  <option value="">Select Doctor</option>
                  {doctors.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.fullName} ({d.specialization ?? "General"})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Session</label>
                <select
                  value={sessionType}
                  onChange={(e) => {
                    const next = e.target.value as SessionType;
                    setSessionType(next);
                    if (next === "MORNING") {
                      setStartTime("09:00");
                      setEndTime("13:00");
                    } else if (next === "AFTERNOON") {
                      setStartTime("14:00");
                      setEndTime("16:30");
                    } else {
                      setStartTime("17:00");
                      setEndTime("21:00");
                    }
                  }}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  <option value="MORNING">MORNING</option>
                  <option value="AFTERNOON">AFTERNOON</option>
                  <option value="EVENING">EVENING</option>
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700">Start Time</label>
                  <input
                    type="time"
                    required
                    value={startTime}
                    onChange={(e) => setStartTime(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">End Time</label>
                  <input
                    type="time"
                    required
                    value={endTime}
                    onChange={(e) => setEndTime(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Max Appointments Capacity
                </label>
                <input
                  type="number"
                  required
                  min={1}
                  max={500}
                  value={maxCapacity}
                  onChange={(e) => setMaxCapacity(Number(e.target.value))}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <label className="flex items-center gap-2 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={isActive}
                  onChange={(e) => setIsActive(e.target.checked)}
                />
                Session active for bookings
              </label>

              <button
                type="submit"
                disabled={!doctorId}
                className="w-full rounded-lg bg-teal-700 px-4 py-2.5 text-sm font-medium text-white hover:bg-teal-800 disabled:opacity-50"
              >
                Save Session Schedule
              </button>
            </form>
          </section>

          <section className="rounded-2xl border border-slate-200 bg-white p-6 lg:col-span-2">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900">Active Doctor Schedules</h2>
              {todayDate ? (
                <span className="text-xs text-slate-500">Today: {todayDate}</span>
              ) : null}
            </div>
            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-xs text-slate-500">
                    <th className="pb-2 font-medium">Doctor</th>
                    <th className="pb-2 font-medium">Session</th>
                    <th className="pb-2 font-medium">Window</th>
                    <th className="pb-2 font-medium">Max Capacity</th>
                    <th className="pb-2 font-medium">Today Usage</th>
                    <th className="pb-2 text-right font-medium">Edit</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {schedules.map((sch) => {
                    const todaySlot = sch.slots[0];
                    return (
                      <tr key={sch.id}>
                        <td className="py-3">
                          <div className="font-medium text-slate-900">{sch.doctor.fullName}</div>
                          <div className="text-xs text-slate-500">{sch.doctor.specialization}</div>
                        </td>
                        <td className="py-3">
                          <StatusBadge
                            status={sch.isActive ? "ACTIVE" : "BLOCKED"}
                            label={sch.sessionType}
                          />
                        </td>
                        <td className="py-3 font-mono text-xs text-slate-700">
                          {sch.startTime} – {sch.endTime}
                        </td>
                        <td className="py-3 font-medium text-slate-800">{sch.maxCapacity}</td>
                        <td className="py-3 text-xs text-slate-600">
                          {todaySlot
                            ? `${todaySlot.bookedCount} / ${todaySlot.maxCapacity} (${todaySlot.status})`
                            : `0 / ${sch.maxCapacity} (ready)`}
                        </td>
                        <td className="py-3 text-right">
                          <button
                            type="button"
                            onClick={() => {
                              setDoctorId(sch.doctorId);
                              setSessionType(sch.sessionType);
                              setStartTime(sch.startTime);
                              setEndTime(sch.endTime);
                              setMaxCapacity(sch.maxCapacity);
                              setIsActive(sch.isActive);
                            }}
                            className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                          >
                            Load
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                  {schedules.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-6 text-center text-xs text-slate-500">
                        No schedules configured yet. Add a doctor first, then assign Morning/Evening capacity.
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      ) : null}

      {tab === "staff" ? (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          <section className="rounded-2xl border border-slate-200 bg-white p-6">
            <h2 className="text-base font-semibold text-slate-900">Create Staff Account</h2>
            <form onSubmit={handleCreateStaff} className="mt-4 space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700">Role</label>
                <select
                  value={staffRole}
                  onChange={(e) =>
                    setStaffRole(e.target.value as "RECEPTIONIST" | "DOCTOR" | "ADMIN")
                  }
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  <option value="DOCTOR">DOCTOR</option>
                  <option value="RECEPTIONIST">RECEPTIONIST</option>
                  <option value="ADMIN">ADMIN</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Full Name</label>
                <input
                  type="text"
                  required
                  value={staffName}
                  onChange={(e) => setStaffName(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Email</label>
                <input
                  type="email"
                  required
                  value={staffEmail}
                  onChange={(e) => setStaffEmail(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Initial Password
                </label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={staffPassword}
                  onChange={(e) => setStaffPassword(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              {staffRole === "DOCTOR" ? (
                <>
                  <div>
                    <label className="block text-xs font-medium text-slate-700">
                      Specialization
                    </label>
                    <input
                      type="text"
                      required
                      value={specialization}
                      onChange={(e) => setSpecialization(e.target.value)}
                      placeholder="General Medicine"
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-700">
                        License No.
                      </label>
                      <input
                        type="text"
                        value={licenseNumber}
                        onChange={(e) => setLicenseNumber(e.target.value)}
                        placeholder="KMC-12345"
                        className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700">
                        Avg Mins/Patient
                      </label>
                      <input
                        type="number"
                        min={3}
                        max={90}
                        value={avgConsultMinutes}
                        onChange={(e) => setAvgConsultMinutes(e.target.value)}
                        placeholder="10"
                        className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                      />
                    </div>
                  </div>
                </>
              ) : null}

              <button
                type="submit"
                className="w-full rounded-lg bg-teal-700 px-4 py-2.5 text-sm font-medium text-white hover:bg-teal-800"
              >
                Create Staff Account
              </button>
            </form>
          </section>

          <section className="rounded-2xl border border-slate-200 bg-white p-6 lg:col-span-2">
            <h2 className="text-base font-semibold text-slate-900">Clinic Directory</h2>
            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-xs text-slate-500">
                    <th className="pb-2 font-medium">Name</th>
                    <th className="pb-2 font-medium">Role</th>
                    <th className="pb-2 font-medium">Details</th>
                    <th className="pb-2 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {staff.map((m) => (
                    <tr key={m.id}>
                      <td className="py-3">
                        <div className="font-medium text-slate-900">{m.fullName}</div>
                        <div className="text-xs text-slate-500">{m.email}</div>
                      </td>
                      <td className="py-3 text-xs font-medium text-slate-700">{m.role}</td>
                      <td className="py-3 text-xs text-slate-600">
                        {m.role === "DOCTOR"
                          ? `${m.specialization ?? ""} ${m.licenseNumber ? `· ${m.licenseNumber}` : ""}`
                          : "Front-desk / Clinic operations"}
                      </td>
                      <td className="py-3">
                        <StatusBadge status={m.isActive ? "ACTIVE" : "SUSPENDED"} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      ) : null}

      {tab === "governance" ? (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <section className="rounded-2xl border border-slate-200 bg-white p-6">
            <h2 className="text-base font-semibold text-slate-900">Clinic Audit Trail</h2>
            <div className="mt-3 max-h-96 overflow-y-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="pb-2">Time</th>
                    <th className="pb-2">Action</th>
                    <th className="pb-2">Actor Role</th>
                    <th className="pb-2">IP</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {auditLogs.map((log) => (
                    <tr key={log.id}>
                      <td className="py-2 text-slate-500">
                        {new Date(log.createdAt).toLocaleTimeString()}
                      </td>
                      <td className="py-2 font-mono font-medium text-slate-800">{log.action}</td>
                      <td className="py-2 text-slate-600">{log.actorRole ?? "-"}</td>
                      <td className="py-2 font-mono text-slate-500">{log.ipAddress ?? "-"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="rounded-2xl border border-slate-200 bg-white p-6">
            <h2 className="text-base font-semibold text-slate-900">
              Pending & Dead-Letter Outbox Events
            </h2>
            <div className="mt-3 max-h-96 overflow-y-auto space-y-2">
              {outbox.map((ev) => (
                <div
                  key={ev.id}
                  className="flex items-start justify-between gap-3 rounded-xl border border-slate-200 p-3 text-xs"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-semibold text-slate-800">{ev.eventType}</span>
                      <StatusBadge status={ev.status} />
                    </div>
                    <div className="mt-1 text-slate-500">
                      Attempts: {ev.attempts} · {new Date(ev.createdAt).toLocaleString()}
                    </div>
                    {ev.lastError ? (
                      <div className="mt-1 text-rose-700">{ev.lastError}</div>
                    ) : null}
                  </div>
                  {ev.status === "DEAD_LETTER" ? (
                    <button
                      type="button"
                      onClick={() => void handleRetryOutbox(ev.id)}
                      className="rounded-lg border border-slate-200 px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-50"
                    >
                      Retry
                    </button>
                  ) : null}
                </div>
              ))}
              {outbox.length === 0 ? (
                <div className="py-6 text-center text-xs text-slate-500">
                  All outbox events published cleanly.
                </div>
              ) : null}
            </div>
          </section>
        </div>
      ) : null}
    </div>
  );
}

export default function AdminPage() {
  return (
    <StaffShell
      expectedRole="ADMIN"
      title="Clinic Admin Dashboard"
      subtitle="Staff onboarding, configure-once session capacities, and audit governance"
    >
      {() => <AdminContent />}
    </StaffShell>
  );
}
