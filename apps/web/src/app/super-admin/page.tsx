"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { StaffShell } from "@/components/StaffShell";
import { StatusBadge } from "@/components/StatusBadge";
import { ApiClientError, apiFetch } from "@/lib/api";

interface ClinicItem {
  id: string;
  name: string;
  slug: string;
  timezone: string;
  address: string | null;
  phone: string | null;
  defaultConsultMinutes: number;
  status: "ACTIVE" | "SUSPENDED";
  createdAt: string;
  _count: { users: number; appointments: number; doctorSlots: number };
  users: Array<{ id: string; fullName: string; email: string; isActive: boolean }>;
}

interface PlatformAuditItem {
  id: string;
  action: string;
  resourceType: string;
  resourceId: string;
  ipAddress: string | null;
  createdAt: string;
  clinic: { name: string; slug: string } | null;
}

function SuperAdminContent() {
  const [clinics, setClinics] = useState<ClinicItem[]>([]);
  const [logs, setLogs] = useState<PlatformAuditItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  // New Clinic + Initial Admin Form
  const [clinicName, setClinicName] = useState("");
  const [clinicSlug, setClinicSlug] = useState("");
  const [timezone, setTimezone] = useState("Asia/Kolkata");
  const [address, setAddress] = useState("");
  const [phone, setPhone] = useState("");
  const [defaultConsultMinutes, setDefaultConsultMinutes] = useState(10);
  const [adminName, setAdminName] = useState("");
  const [adminEmail, setAdminEmail] = useState("");
  const [adminPassword, setAdminPassword] = useState("");
  const [creating, setCreating] = useState(false);

  // Add Extra Admin Modal
  const [addAdminClinic, setAddAdminClinic] = useState<ClinicItem | null>(null);
  const [extraAdminName, setExtraAdminName] = useState("");
  const [extraAdminEmail, setExtraAdminEmail] = useState("");
  const [extraAdminPassword, setExtraAdminPassword] = useState("");

  const loadData = useCallback(async () => {
    try {
      const [cRes, lRes] = await Promise.all([
        apiFetch<{ clinics: ClinicItem[] }>("/super-admin/clinics"),
        apiFetch<{ logs: PlatformAuditItem[] }>("/super-admin/audit-logs"),
      ]);
      setClinics(cRes.clinics);
      setLogs(lRes.logs);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to load platform data");
    }
  }, []);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (active) void loadData();
    });
    return () => {
      active = false;
    };
  }, [loadData]);

  function handleNameChange(value: string) {
    setClinicName(value);
    const auto = value
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "");
    setClinicSlug(auto);
  }

  async function handleCreateClinic(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setFeedback(null);
    setCreating(true);
    try {
      await apiFetch("/super-admin/clinics", {
        method: "POST",
        body: JSON.stringify({
          clinic: {
            name: clinicName,
            slug: clinicSlug,
            timezone,
            address: address || undefined,
            phone: phone || undefined,
            defaultConsultMinutes: Number(defaultConsultMinutes),
          },
          admin: {
            fullName: adminName,
            email: adminEmail,
            password: adminPassword,
          },
        }),
      });
      setFeedback(`Onboarded "${clinicName}" and initial Admin (${adminEmail}).`);
      setClinicName("");
      setClinicSlug("");
      setAddress("");
      setPhone("");
      setAdminName("");
      setAdminEmail("");
      setAdminPassword("");
      await loadData();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to create clinic");
    } finally {
      setCreating(false);
    }
  }

  async function toggleClinicStatus(clinic: ClinicItem) {
    const nextStatus = clinic.status === "ACTIVE" ? "SUSPENDED" : "ACTIVE";
    try {
      await apiFetch(`/super-admin/clinics/${clinic.id}/status`, {
        method: "PATCH",
        body: JSON.stringify({ status: nextStatus }),
      });
      await loadData();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to update clinic status");
    }
  }

  async function handleAddExtraAdmin(e: FormEvent) {
    e.preventDefault();
    if (!addAdminClinic) return;
    setError(null);
    try {
      await apiFetch(`/super-admin/clinics/${addAdminClinic.id}/admins`, {
        method: "POST",
        body: JSON.stringify({
          fullName: extraAdminName,
          email: extraAdminEmail,
          password: extraAdminPassword,
        }),
      });
      setFeedback(`Added Admin ${extraAdminEmail} to ${addAdminClinic.name}.`);
      setAddAdminClinic(null);
      setExtraAdminName("");
      setExtraAdminEmail("");
      setExtraAdminPassword("");
      await loadData();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to add clinic admin");
    }
  }

  const activeCount = clinics.filter((c) => c.status === "ACTIVE").length;
  const totalStaff = clinics.reduce((sum, c) => sum + c._count.users, 0);
  const totalAppointments = clinics.reduce((sum, c) => sum + c._count.appointments, 0);

  return (
    <div className="space-y-6">
      {/* KPI Strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-500">Total Clinics</div>
          <div className="mt-1 text-2xl font-semibold text-slate-900">{clinics.length}</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-500">Active Clinics</div>
          <div className="mt-1 text-2xl font-semibold text-emerald-700">{activeCount}</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-500">Clinic Staff Accounts</div>
          <div className="mt-1 text-2xl font-semibold text-slate-900">{totalStaff}</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-500">Platform Appointments</div>
          <div className="mt-1 text-2xl font-semibold text-slate-900">{totalAppointments}</div>
        </div>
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

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        {/* Onboard Clinic + Initial Admin */}
        <section className="rounded-2xl border border-slate-200 bg-white p-6">
          <h2 className="text-base font-semibold text-slate-900">Onboard Clinic & Initial Admin</h2>
          <p className="mt-1 text-xs text-slate-500">
            Creates the clinic tenant and its first Admin atomically. Patient clinical data remains strictly isolated from platform operators.
          </p>

          <form onSubmit={handleCreateClinic} className="mt-4 space-y-3">
            <div>
              <label className="block text-xs font-medium text-slate-700">Clinic Name</label>
              <input
                type="text"
                required
                value={clinicName}
                onChange={(e) => handleNameChange(e.target.value)}
                placeholder="Sunrise Health Clinic"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700">Slug</label>
                <input
                  type="text"
                  required
                  value={clinicSlug}
                  onChange={(e) => setClinicSlug(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Timezone</label>
                <input
                  type="text"
                  required
                  value={timezone}
                  onChange={(e) => setTimezone(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700">Phone</label>
                <input
                  type="text"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+91-80-4112-9000"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Default Min/Visit</label>
                <input
                  type="number"
                  min={3}
                  max={90}
                  value={defaultConsultMinutes}
                  onChange={(e) => setDefaultConsultMinutes(Number(e.target.value))}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700">Address</label>
              <input
                type="text"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
              />
            </div>

            <div className="border-t border-slate-100 pt-3">
              <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                Initial Clinic Admin
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700">Admin Full Name</label>
              <input
                type="text"
                required
                value={adminName}
                onChange={(e) => setAdminName(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700">Admin Email</label>
              <input
                type="email"
                required
                value={adminEmail}
                onChange={(e) => setAdminEmail(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700">
                Initial Password (min 8 chars)
              </label>
              <input
                type="password"
                required
                minLength={8}
                value={adminPassword}
                onChange={(e) => setAdminPassword(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>

            <button
              type="submit"
              disabled={creating}
              className="w-full rounded-lg bg-teal-700 px-4 py-2.5 text-sm font-medium text-white hover:bg-teal-800 disabled:opacity-60"
            >
              {creating ? "Onboarding..." : "Create Clinic & Admin"}
            </button>
          </form>
        </section>

        {/* Clinics Directory & Audit Logs */}
        <div className="space-y-6 lg:col-span-2">
          <section className="rounded-2xl border border-slate-200 bg-white p-6">
            <h2 className="text-base font-semibold text-slate-900">Registered Clinics</h2>
            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-xs text-slate-500">
                    <th className="pb-2 font-medium">Clinic</th>
                    <th className="pb-2 font-medium">Status</th>
                    <th className="pb-2 font-medium">Admins</th>
                    <th className="pb-2 font-medium">Counts</th>
                    <th className="pb-2 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {clinics.map((clinic) => (
                    <tr key={clinic.id}>
                      <td className="py-3">
                        <div className="font-medium text-slate-900">{clinic.name}</div>
                        <div className="font-mono text-xs text-slate-500">
                          {clinic.slug} · {clinic.timezone}
                        </div>
                      </td>
                      <td className="py-3">
                        <StatusBadge status={clinic.status} />
                      </td>
                      <td className="py-3 text-xs text-slate-600">
                        {clinic.users.map((u) => (
                          <div key={u.id}>{u.email}</div>
                        ))}
                      </td>
                      <td className="py-3 text-xs text-slate-600">
                        {clinic._count.users} staff · {clinic._count.appointments} appts
                      </td>
                      <td className="py-3 text-right space-x-2">
                        <button
                          type="button"
                          onClick={() => setAddAdminClinic(clinic)}
                          className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                        >
                          + Admin
                        </button>
                        <button
                          type="button"
                          onClick={() => void toggleClinicStatus(clinic)}
                          className={`rounded-lg px-2.5 py-1 text-xs font-medium ${
                            clinic.status === "ACTIVE"
                              ? "border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100"
                              : "border border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                          }`}
                        >
                          {clinic.status === "ACTIVE" ? "Suspend" : "Reactivate"}
                        </button>
                      </td>
                    </tr>
                  ))}
                  {clinics.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-6 text-center text-xs text-slate-500">
                        No clinics registered yet.
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          </section>

          <section className="rounded-2xl border border-slate-200 bg-white p-6">
            <h2 className="text-base font-semibold text-slate-900">Platform Tenancy & Security Audit</h2>
            <div className="mt-3 max-h-72 overflow-y-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="pb-2 font-medium">Time</th>
                    <th className="pb-2 font-medium">Action</th>
                    <th className="pb-2 font-medium">Clinic</th>
                    <th className="pb-2 font-medium">IP</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {logs.map((log) => (
                    <tr key={log.id}>
                      <td className="py-2 text-slate-500">
                        {new Date(log.createdAt).toLocaleString()}
                      </td>
                      <td className="py-2 font-mono font-medium text-slate-800">{log.action}</td>
                      <td className="py-2 text-slate-600">{log.clinic?.name ?? "Platform"}</td>
                      <td className="py-2 font-mono text-slate-500">{log.ipAddress ?? "-"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      </div>

      {addAdminClinic ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl">
            <h3 className="text-base font-semibold text-slate-900">
              Add Clinic Admin — {addAdminClinic.name}
            </h3>
            <form onSubmit={handleAddExtraAdmin} className="mt-4 space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700">Full Name</label>
                <input
                  type="text"
                  required
                  value={extraAdminName}
                  onChange={(e) => setExtraAdminName(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Email</label>
                <input
                  type="email"
                  required
                  value={extraAdminEmail}
                  onChange={(e) => setExtraAdminEmail(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Password</label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={extraAdminPassword}
                  onChange={(e) => setExtraAdminPassword(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setAddAdminClinic(null)}
                  className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-teal-700 px-4 py-1.5 text-xs font-medium text-white"
                >
                  Create Admin
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export default function SuperAdminPage() {
  return (
    <StaffShell
      expectedRole="SUPER_ADMIN"
      title="Super Admin Console"
      subtitle="Multi-tenant clinic provisioning and platform governance"
    >
      {() => <SuperAdminContent />}
    </StaffShell>
  );
}
