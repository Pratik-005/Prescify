"use client";

import { useCallback, useEffect, useState } from "react";
import { SESSION_LABELS, type PatientQueueSnapshot } from "@priscify/shared";
import { ApiClientError, apiFetch } from "@/lib/api";
import { createRealtimeSocket } from "@/lib/socket";

export function PatientQueueClient({ token }: { token: string }) {
  const [snapshot, setSnapshot] = useState<PatientQueueSnapshot | null>(null);
  const [expiredMessage, setExpiredMessage] = useState<string | null>(null);
  const [expiredReason, setExpiredReason] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [connectedNode, setConnectedNode] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const fetchSnapshot = useCallback(async () => {
    try {
      const res = await apiFetch<{ queue: PatientQueueSnapshot }>(
        `/patient/queue/${encodeURIComponent(token)}`,
        { skipAutoRefresh: true }
      );
      setSnapshot(res.queue);
      setExpiredMessage(null);
      setError(null);
    } catch (err) {
      if (err instanceof ApiClientError && (err.status === 410 || err.status === 401)) {
        setSnapshot(null);
        setExpiredReason(err.code);
        setExpiredMessage(err.message);
      } else {
        setError(err instanceof ApiClientError ? err.message : "Unable to load live queue");
      }
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (active) void fetchSnapshot();
    });
    return () => {
      active = false;
    };
  }, [fetchSnapshot]);

  useEffect(() => {
    const socket = createRealtimeSocket(token);

    socket.on("realtime:connected", (payload: { instanceId?: string }) => {
      setConnectedNode(payload.instanceId ?? "live");
    });

    socket.on("queue:updated", () => {
      void fetchSnapshot();
    });

    socket.on("queue:expired", (payload: { reason?: string; message?: string }) => {
      setSnapshot(null);
      setExpiredReason(payload.reason ?? "COMPLETED");
      setExpiredMessage(
        payload.message ??
          "Consultation completed. Your prescription PDF has been emailed to your registered address."
      );
      socket.disconnect();
    });

    socket.on("connect", () => {
      void fetchSnapshot();
    });

    socket.on("connect_error", (err) => {
      if (err.message === "QUEUE_LINK_EXPIRED") {
        setSnapshot(null);
        setExpiredReason("EXPIRED");
        setExpiredMessage("This live queue link has expired.");
        socket.disconnect();
      }
      setConnectedNode(null);
    });

    socket.on("disconnect", () => {
      setConnectedNode(null);
    });

    return () => {
      socket.disconnect();
    };
  }, [fetchSnapshot, token]);

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 px-4">
        <div className="rounded-2xl border border-slate-200 bg-white px-6 py-5 text-sm text-slate-600 shadow-xs">
          Loading your live queue status...
        </div>
      </div>
    );
  }

  if (expiredMessage) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 px-4">
        <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-slate-100 text-slate-700 font-semibold">
            {expiredReason === "APPOINTMENT_CANCELLED" ? "×" : "✓"}
          </div>
          <h1 className="mt-4 text-lg font-semibold text-slate-900">
            {expiredReason === "APPOINTMENT_CANCELLED"
              ? "Appointment Cancelled"
              : "Consultation Closed — Link Expired"}
          </h1>
          <p className="mt-2 text-sm text-slate-600 leading-relaxed">{expiredMessage}</p>
          <p className="mt-4 text-xs text-slate-400">
            For patient privacy, queue tracking links automatically close once the appointment finishes.
          </p>
        </div>
      </div>
    );
  }

  if (error || !snapshot) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 px-4">
        <div className="w-full max-w-md rounded-2xl border border-rose-200 bg-white p-8 text-center shadow-sm">
          <h1 className="text-base font-semibold text-rose-700">Queue Unavailable</h1>
          <p className="mt-2 text-sm text-slate-600">{error ?? "Unable to load queue details."}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-slate-50 px-4 py-8">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="flex items-start justify-between gap-2 border-b border-slate-100 pb-4">
          <div>
            <div className="text-xs font-semibold uppercase tracking-wide text-teal-700">
              {snapshot.clinicName}
            </div>
            <h1 className="mt-0.5 text-lg font-semibold text-slate-900">{snapshot.doctorName}</h1>
            <div className="text-xs text-slate-500">
              {SESSION_LABELS[snapshot.sessionType]} · {snapshot.slotDate} ({snapshot.slotWindow})
            </div>
          </div>
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
              connectedNode
                ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                : "border-slate-200 bg-slate-100 text-slate-600"
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                connectedNode ? "bg-emerald-500" : "bg-slate-400"
              }`}
            />
            {connectedNode ? `Live (${connectedNode})` : "Syncing"}
          </span>
        </div>

        {/* Patient's Own Fixed Token */}
        <div className="mt-5 rounded-xl bg-teal-50/80 border border-teal-200 p-5 text-center">
          <div className="text-xs font-medium uppercase tracking-wider text-teal-800">
            Your Queue Token
          </div>
          <div className="mt-1 font-mono text-4xl font-bold tracking-tight text-teal-900">
            {snapshot.displayToken}
          </div>
          <div className="mt-2 inline-flex rounded-full bg-white px-3 py-0.5 text-xs font-medium text-slate-700 border border-teal-200">
            Status: {snapshot.status === "SKIPPED" ? "Skipped — Please check with reception" : "Waiting"}
          </div>
        </div>

        {snapshot.isScheduledForFuture ? (
          <div className="mt-4 rounded-xl border border-sky-200 bg-sky-50 p-4 text-center text-xs text-sky-900">
            Your visit is scheduled for <strong>{snapshot.slotDate}</strong>. Live queue wait metrics become active on your appointment day.
          </div>
        ) : (
          <div className="mt-4 grid grid-cols-2 gap-3">
            <div className="rounded-xl border border-slate-200 p-4 text-center">
              <div className="text-xs text-slate-500">Patients Ahead</div>
              <div className="mt-1 font-mono text-2xl font-bold text-slate-900">
                {snapshot.patientsAhead}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 p-4 text-center">
              <div className="text-xs text-slate-500">Estimated Wait</div>
              <div className="mt-1 font-mono text-2xl font-bold text-slate-900">
                {snapshot.estimatedWaitMinutes === 0 ? "Next" : `~${snapshot.estimatedWaitMinutes}m`}
              </div>
            </div>
          </div>
        )}

        <p className="mt-5 text-center text-[11px] text-slate-400 leading-relaxed">
          Estimated wait times are approximate. This private page updates automatically and expires immediately once the doctor closes your appointment.
        </p>
      </div>
    </div>
  );
}
