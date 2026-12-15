"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { SESSION_LABELS, type MedicationItem, type SessionType } from "@priscify/shared";
import { StaffShell, type SessionUser } from "@/components/StaffShell";
import { StatusBadge } from "@/components/StatusBadge";
import { ApiClientError, apiFetch, newIdempotencyKey } from "@/lib/api";
import { createRealtimeSocket } from "@/lib/socket";

interface DoctorSlotItem {
  id: string;
  sessionType: SessionType;
  startsAt: string;
  endsAt: string;
  maxCapacity: number;
  bookedCount: number;
  status: string;
}

interface DoctorQueueEntry {
  id: string;
  tokenNumber: number;
  displayToken: string;
  status: "WAITING" | "SKIPPED";
  version: number;
  patient: {
    id: string;
    mrn: string;
    fullName: string;
    email: string;
    phone: string;
    gender: string | null;
    dateOfBirth: string | null;
  };
  appointment: {
    id: string;
    status: string;
    reason: string | null;
    createdAt: string;
  };
}

interface ClosedVisitItem {
  id: string;
  displayToken: string;
  completedAt: string | null;
  slot: { sessionType: SessionType; startsAt: string; endsAt: string };
  patient: { id: string; mrn: string; fullName: string; email: string };
  appointment: {
    id: string;
    reason: string | null;
    prescription: {
      id: string;
      diagnosis: string;
      pdfStatus: "PENDING" | "PROCESSING" | "READY" | "FAILED";
      createdAt: string;
    } | null;
  };
}

interface PastPrescriptionItem {
  id: string;
  diagnosis: string;
  clinicalNotes: string | null;
  medications: MedicationItem[];
  pdfStatus: string;
  createdAt: string;
  doctor: { id: string; fullName: string; specialization: string | null };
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

function emptyMed(): MedicationItem {
  return { name: "", dosage: "", frequency: "", duration: "", instructions: "" };
}

function DoctorContent({
  user,
  onInstance,
}: {
  user: SessionUser;
  onInstance: (id: string | null) => void;
}) {
  const [selectedDate, setSelectedDate] = useState(() => getTodayIsoInTz(user.clinicTimezone));
  const [slots, setSlots] = useState<DoctorSlotItem[]>([]);
  const [viewMode, setViewMode] = useState<"queue" | "closed">("queue");
  const [activeSlotId, setActiveSlotId] = useState("");
  const [queueEntries, setQueueEntries] = useState<DoctorQueueEntry[]>([]);
  const [summary, setSummary] = useState({ WAITING: 0, SKIPPED: 0, COMPLETED: 0, CANCELLED: 0 });
  const [closedHistory, setClosedHistory] = useState<ClosedVisitItem[]>([]);

  // Active Consultation & Prescription Form
  const [selectedEntry, setSelectedEntry] = useState<DoctorQueueEntry | null>(null);
  const [pastPrescriptions, setPastPrescriptions] = useState<PastPrescriptionItem[]>([]);
  const [showPastDrawer, setShowPastDrawer] = useState(false);

  const [diagnosis, setDiagnosis] = useState("");
  const [clinicalNotes, setClinicalNotes] = useState("");
  const [medications, setMedications] = useState<MedicationItem[]>([emptyMed()]);
  const [rxIdemKey, setRxIdemKey] = useState(() => newIdempotencyKey());
  const [submitting, setSubmitting] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const loadSlots = useCallback(async () => {
    const res = await apiFetch<{ slots: DoctorSlotItem[] }>(`/doctor/slots?date=${selectedDate}`);
    setSlots(res.slots);
    setActiveSlotId((prev) => {
      if (prev && res.slots.some((s) => s.id === prev)) return prev;
      return res.slots[0]?.id ?? "";
    });
  }, [selectedDate]);

  const loadQueue = useCallback(async () => {
    if (!activeSlotId) {
      setQueueEntries([]);
      return;
    }
    const res = await apiFetch<{
      entries: DoctorQueueEntry[];
      summary: { WAITING: number; SKIPPED: number; COMPLETED: number; CANCELLED: number };
    }>(`/doctor/queue?slotId=${activeSlotId}`);
    setQueueEntries(res.entries);
    setSummary(res.summary);
    setSelectedEntry((prev) => {
      if (!prev) return null;
      return res.entries.find((e) => e.id === prev.id) ?? null;
    });
  }, [activeSlotId]);

  const loadHistory = useCallback(async () => {
    const res = await apiFetch<{ history: ClosedVisitItem[] }>(
      `/doctor/history?date=${selectedDate}`
    );
    setClosedHistory(res.history);
  }, [selectedDate]);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (!active) return;
      void loadSlots().catch((err) => {
        if (active) {
          setError(err instanceof ApiClientError ? err.message : "Failed to load doctor sessions");
        }
      });
    });
    return () => {
      active = false;
    };
  }, [loadSlots]);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (!active) return;
      void loadQueue().catch(() => undefined);
      void loadHistory().catch(() => undefined);
    });
    return () => {
      active = false;
    };
  }, [loadQueue, loadHistory]);

  useEffect(() => {
    const socket = createRealtimeSocket();
    socket.on("realtime:connected", (payload: { instanceId?: string }) => {
      onInstance(payload.instanceId ?? null);
    });
    socket.on("queue:updated", () => {
      void loadQueue().catch(() => undefined);
      void loadHistory().catch(() => undefined);
    });
    socket.on("prescription:ready", () => {
      void loadHistory().catch(() => undefined);
    });
    socket.on("connect", () => {
      void loadQueue().catch(() => undefined);
      void loadHistory().catch(() => undefined);
    });
    socket.on("disconnect", () => {
      onInstance(null);
    });
    return () => {
      socket.disconnect();
      onInstance(null);
    };
  }, [loadQueue, loadHistory, onInstance]);

  async function selectPatientForConsult(entry: DoctorQueueEntry) {
    setSelectedEntry(entry);
    setDiagnosis("");
    setClinicalNotes("");
    setMedications([emptyMed()]);
    setRxIdemKey(newIdempotencyKey());
    setShowPastDrawer(false);
    setError(null);
    try {
      const res = await apiFetch<{ prescriptions: PastPrescriptionItem[] }>(
        `/doctor/patients/${entry.patient.id}/prescriptions`
      );
      setPastPrescriptions(res.prescriptions);
    } catch {
      setPastPrescriptions([]);
    }
  }

  async function handleTransition(
    entry: DoctorQueueEntry,
    targetStatus: "WAITING" | "SKIPPED" | "COMPLETED"
  ) {
    setError(null);
    setFeedback(null);
    try {
      await apiFetch(`/doctor/queue/${entry.id}/transition`, {
        method: "PATCH",
        body: JSON.stringify({ targetStatus, expectedVersion: entry.version }),
      });
      if (targetStatus === "COMPLETED" && selectedEntry?.id === entry.id) {
        setSelectedEntry(null);
      }
      setFeedback(
        targetStatus === "COMPLETED"
          ? `Closed appointment ${entry.displayToken}. Patient live link expired immediately.`
          : `Moved ${entry.displayToken} to ${targetStatus}.`
      );
      await Promise.all([loadQueue(), loadHistory()]);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to update queue state");
      await loadQueue();
    }
  }

  async function handleIssuePrescription(e: FormEvent) {
    e.preventDefault();
    if (!selectedEntry) return;
    setError(null);
    setFeedback(null);
    setSubmitting(true);

    try {
      await apiFetch("/prescriptions", {
        method: "POST",
        headers: { "Idempotency-Key": rxIdemKey },
        body: JSON.stringify({
          appointmentId: selectedEntry.appointment.id,
          expectedVersion: selectedEntry.version,
          diagnosis,
          clinicalNotes: clinicalNotes.trim() || undefined,
          medications: medications.map((m) => ({
            ...m,
            instructions: m.instructions?.trim() || undefined,
          })),
        }),
      });
      setFeedback(
        `Prescription issued and ${selectedEntry.displayToken} closed. PDF generation & patient email queued.`
      );
      setSelectedEntry(null);
      setDiagnosis("");
      setClinicalNotes("");
      setMedications([emptyMed()]);
      setRxIdemKey(newIdempotencyKey());
      await Promise.all([loadQueue(), loadHistory()]);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to issue prescription");
      await loadQueue();
    } finally {
      setSubmitting(false);
    }
  }

  async function openPrescriptionPdf(prescriptionId: string) {
    setError(null);
    try {
      const res = await apiFetch<{ url: string }>(`/prescriptions/${prescriptionId}/pdf-url`);
      window.open(res.url, "_blank", "noopener,noreferrer");
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "PDF is not ready yet");
    }
  }

  return (
    <div className="space-y-6">
      {/* Session Switcher & Closed Today Tab */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
        <div className="flex flex-wrap items-center gap-2">
          {slots.map((slot) => (
            <button
              key={slot.id}
              type="button"
              onClick={() => {
                setViewMode("queue");
                setActiveSlotId(slot.id);
              }}
              className={`rounded-lg px-3.5 py-2 text-xs font-medium ${
                viewMode === "queue" && activeSlotId === slot.id
                  ? "bg-teal-700 text-white"
                  : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
              }`}
            >
              {SESSION_LABELS[slot.sessionType]} ({slot.bookedCount}/{slot.maxCapacity})
            </button>
          ))}
          <button
            type="button"
            onClick={() => setViewMode("closed")}
            className={`rounded-lg px-3.5 py-2 text-xs font-medium ${
              viewMode === "closed"
                ? "bg-slate-900 text-white"
                : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
            }`}
          >
            Closed Today ({closedHistory.length})
          </button>
        </div>

        <input
          type="date"
          value={selectedDate}
          onChange={(e) => setSelectedDate(e.target.value)}
          className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
        />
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

      {viewMode === "queue" ? (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Strict FIFO Session Queue */}
          <section className="rounded-2xl border border-slate-200 bg-white p-5 lg:col-span-5">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900">Session Queue (FIFO)</h2>
              <div className="flex gap-2 text-xs text-slate-600">
                <span>Waiting: {summary.WAITING}</span>
                <span>· Skipped: {summary.SKIPPED}</span>
                <span>· Closed: {summary.COMPLETED}</span>
              </div>
            </div>

            <div className="mt-4 space-y-2.5">
              {queueEntries.map((entry) => {
                const isSelected = selectedEntry?.id === entry.id;
                return (
                  <div
                    key={entry.id}
                    className={`rounded-xl border p-3.5 transition ${
                      isSelected
                        ? "border-teal-600 bg-teal-50/70"
                        : "border-slate-200 bg-white"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-sm font-bold text-teal-800">
                            {entry.displayToken}
                          </span>
                          <span className="text-sm font-semibold text-slate-900">
                            {entry.patient.fullName}
                          </span>
                        </div>
                        <div className="mt-0.5 text-xs text-slate-500">
                          {entry.patient.mrn}
                          {entry.appointment.reason ? ` · ${entry.appointment.reason}` : ""}
                        </div>
                      </div>
                      <StatusBadge status={entry.status} />
                    </div>

                    <div className="mt-3 flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => void selectPatientForConsult(entry)}
                        className="rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-teal-800"
                      >
                        Prescribe & Close
                      </button>
                      {entry.status === "WAITING" ? (
                        <button
                          type="button"
                          onClick={() => void handleTransition(entry, "SKIPPED")}
                          className="rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-xs font-medium text-amber-800 hover:bg-amber-100"
                        >
                          Skip
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void handleTransition(entry, "WAITING")}
                          className="rounded-lg border border-sky-200 bg-sky-50 px-2.5 py-1.5 text-xs font-medium text-sky-800 hover:bg-sky-100"
                        >
                          Recall
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => void handleTransition(entry, "COMPLETED")}
                        className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                      >
                        Close (No Rx)
                      </button>
                    </div>
                  </div>
                );
              })}
              {queueEntries.length === 0 ? (
                <div className="py-10 text-center text-xs text-slate-500">
                  No waiting or skipped patients in this session.
                </div>
              ) : null}
            </div>
          </section>

          {/* Immutable Prescription Builder + Past Prescriptions */}
          <section className="rounded-2xl border border-slate-200 bg-white p-6 lg:col-span-7">
            {selectedEntry ? (
              <div>
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-sm font-bold text-teal-800">
                        {selectedEntry.displayToken}
                      </span>
                      <h2 className="text-base font-semibold text-slate-900">
                        {selectedEntry.patient.fullName}
                      </h2>
                    </div>
                    <p className="mt-0.5 text-xs text-slate-500">
                      {selectedEntry.patient.mrn} · Email: {selectedEntry.patient.email}
                      {selectedEntry.appointment.reason
                        ? ` · Reason: ${selectedEntry.appointment.reason}`
                        : ""}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowPastDrawer((v) => !v)}
                    className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    {showPastDrawer
                      ? "Hide Past Prescriptions"
                      : `Past Prescriptions (${pastPrescriptions.length})`}
                  </button>
                </div>

                {showPastDrawer ? (
                  <div className="mt-4 max-h-56 space-y-2 overflow-y-auto rounded-xl border border-slate-200 bg-slate-50 p-3">
                    {pastPrescriptions.map((rx) => (
                      <div key={rx.id} className="rounded-lg border border-slate-200 bg-white p-3 text-xs">
                        <div className="flex justify-between font-medium text-slate-900">
                          <span>{rx.diagnosis}</span>
                          <span className="text-slate-500">
                            {new Date(rx.createdAt).toLocaleDateString()} · {rx.doctor.fullName}
                          </span>
                        </div>
                        <ul className="mt-1.5 list-disc pl-4 text-slate-600">
                          {(rx.medications ?? []).map((m, idx) => (
                            <li key={idx}>
                              {m.name} ({m.dosage}) — {m.frequency}, {m.duration}
                            </li>
                          ))}
                        </ul>
                      </div>
                    ))}
                    {pastPrescriptions.length === 0 ? (
                      <div className="py-3 text-center text-xs text-slate-500">
                        No prior prescriptions recorded for this patient in this clinic.
                      </div>
                    ) : null}
                  </div>
                ) : null}

                <form onSubmit={handleIssuePrescription} className="mt-4 space-y-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700">
                      Diagnosis (required)
                    </label>
                    <input
                      type="text"
                      required
                      value={diagnosis}
                      onChange={(e) => setDiagnosis(e.target.value)}
                      placeholder="Acute viral pharyngitis"
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-medium text-slate-700">Medications</label>
                      <button
                        type="button"
                        onClick={() => setMedications((prev) => [...prev, emptyMed()])}
                        className="text-xs font-medium text-teal-700 hover:text-teal-800"
                      >
                        + Add Medicine
                      </button>
                    </div>
                    <div className="mt-2 space-y-2.5">
                      {medications.map((med, idx) => (
                        <div
                          key={idx}
                          className="rounded-xl border border-slate-200 bg-slate-50/60 p-3 space-y-2"
                        >
                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                            <input
                              type="text"
                              required
                              placeholder="Medicine name"
                              value={med.name}
                              onChange={(e) =>
                                setMedications((prev) =>
                                  prev.map((item, i) =>
                                    i === idx ? { ...item, name: e.target.value } : item
                                  )
                                )
                              }
                              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                            />
                            <input
                              type="text"
                              required
                              placeholder="Dosage (e.g. 500mg / 1 tab)"
                              value={med.dosage}
                              onChange={(e) =>
                                setMedications((prev) =>
                                  prev.map((item, i) =>
                                    i === idx ? { ...item, dosage: e.target.value } : item
                                  )
                                )
                              }
                              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                            />
                          </div>
                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                            <input
                              type="text"
                              required
                              placeholder="Frequency (e.g. 1-0-1)"
                              value={med.frequency}
                              onChange={(e) =>
                                setMedications((prev) =>
                                  prev.map((item, i) =>
                                    i === idx ? { ...item, frequency: e.target.value } : item
                                  )
                                )
                              }
                              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                            />
                            <input
                              type="text"
                              required
                              placeholder="Duration (e.g. 5 days)"
                              value={med.duration}
                              onChange={(e) =>
                                setMedications((prev) =>
                                  prev.map((item, i) =>
                                    i === idx ? { ...item, duration: e.target.value } : item
                                  )
                                )
                              }
                              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                            />
                            <div className="flex gap-1.5">
                              <input
                                type="text"
                                placeholder="Instructions"
                                value={med.instructions ?? ""}
                                onChange={(e) =>
                                  setMedications((prev) =>
                                    prev.map((item, i) =>
                                      i === idx ? { ...item, instructions: e.target.value } : item
                                    )
                                  )
                                }
                                className="flex-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                              />
                              {medications.length > 1 ? (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setMedications((prev) => prev.filter((_, i) => i !== idx))
                                  }
                                  className="rounded-lg border border-rose-200 px-2 text-xs text-rose-600"
                                >
                                  ×
                                </button>
                              ) : null}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700">
                      Clinical Notes & Follow-up (optional)
                    </label>
                    <textarea
                      rows={2}
                      value={clinicalNotes}
                      onChange={(e) => setClinicalNotes(e.target.value)}
                      placeholder="Rest, hydration, review if symptoms persist after 3 days..."
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                    />
                  </div>

                  <div className="flex items-center justify-between border-t border-slate-100 pt-4">
                    <span className="text-xs text-slate-500">
                      Finalizing is immutable, immediately expires the patient&apos;s live link, and queues PDF generation.
                    </span>
                    <button
                      type="submit"
                      disabled={submitting}
                      className="rounded-lg bg-teal-700 px-5 py-2.5 text-sm font-medium text-white hover:bg-teal-800 disabled:opacity-50"
                    >
                      {submitting ? "Closing..." : "Issue Prescription & Close"}
                    </button>
                  </div>
                </form>
              </div>
            ) : (
              <div className="flex h-72 items-center justify-center text-center text-sm text-slate-500">
                Select a waiting or skipped patient on the left to write a prescription or close their appointment.
              </div>
            )}
          </section>
        </div>
      ) : (
        <section className="rounded-2xl border border-slate-200 bg-white p-6">
          <h2 className="text-base font-semibold text-slate-900">
            Closed Consultations ({selectedDate})
          </h2>
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs text-slate-500">
                  <th className="pb-2 font-medium">Token</th>
                  <th className="pb-2 font-medium">Session</th>
                  <th className="pb-2 font-medium">Patient</th>
                  <th className="pb-2 font-medium">Diagnosis</th>
                  <th className="pb-2 font-medium">PDF Status</th>
                  <th className="pb-2 text-right font-medium">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {closedHistory.map((item) => {
                  const rx = item.appointment.prescription;
                  return (
                    <tr key={item.id}>
                      <td className="py-3 font-mono font-semibold text-slate-800">
                        {item.displayToken}
                      </td>
                      <td className="py-3 text-xs text-slate-600">{item.slot.sessionType}</td>
                      <td className="py-3">
                        <div className="font-medium text-slate-900">{item.patient.fullName}</div>
                        <div className="text-xs text-slate-500">{item.patient.mrn}</div>
                      </td>
                      <td className="py-3 text-xs text-slate-700">
                        {rx ? rx.diagnosis : "Closed without prescription"}
                      </td>
                      <td className="py-3">
                        {rx ? <StatusBadge status={rx.pdfStatus} /> : "-"}
                      </td>
                      <td className="py-3 text-right">
                        {rx && rx.pdfStatus === "READY" ? (
                          <button
                            type="button"
                            onClick={() => void openPrescriptionPdf(rx.id)}
                            className="rounded-lg border border-teal-200 bg-teal-50 px-3 py-1 text-xs font-medium text-teal-800 hover:bg-teal-100"
                          >
                            View PDF
                          </button>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
                {closedHistory.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-xs text-slate-500">
                      No consultations closed on {selectedDate} yet.
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}

export default function DoctorPage() {
  const [realtimeInstance, setRealtimeInstance] = useState<string | null>(null);
  return (
    <StaffShell
      expectedRole="DOCTOR"
      title="Doctor Consultation Dashboard"
      subtitle="Session-isolated live queues, history, and immutable prescription issuance"
      realtimeInstance={realtimeInstance}
    >
      {(user) => <DoctorContent user={user} onInstance={setRealtimeInstance} />}
    </StaffShell>
  );
}
