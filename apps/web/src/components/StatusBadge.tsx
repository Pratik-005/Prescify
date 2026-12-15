"use client";

const STYLES: Record<string, string> = {
  ACTIVE: "bg-emerald-50 text-emerald-700 border-emerald-200",
  AVAILABLE: "bg-emerald-50 text-emerald-700 border-emerald-200",
  READY: "bg-emerald-50 text-emerald-700 border-emerald-200",
  COMPLETED: "bg-emerald-50 text-emerald-700 border-emerald-200",
  WAITING: "bg-sky-50 text-sky-700 border-sky-200",
  BOOKED: "bg-sky-50 text-sky-700 border-sky-200",
  PROCESSING: "bg-amber-50 text-amber-700 border-amber-200",
  PENDING: "bg-amber-50 text-amber-700 border-amber-200",
  SKIPPED: "bg-amber-50 text-amber-700 border-amber-200",
  FULL: "bg-amber-50 text-amber-700 border-amber-200",
  BLOCKED: "bg-rose-50 text-rose-700 border-rose-200",
  CANCELLED: "bg-rose-50 text-rose-700 border-rose-200",
  SUSPENDED: "bg-rose-50 text-rose-700 border-rose-200",
  FAILED: "bg-rose-50 text-rose-700 border-rose-200",
  DEAD_LETTER: "bg-rose-50 text-rose-700 border-rose-200",
};

export function StatusBadge({ status, label }: { status: string; label?: string }) {
  const cls = STYLES[status] ?? "bg-slate-100 text-slate-700 border-slate-200";
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium tracking-tight ${cls}`}
    >
      {label ?? status.replace(/_/g, " ")}
    </span>
  );
}
