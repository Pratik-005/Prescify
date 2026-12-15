"use client";

import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import { ROLE_HOME_PATH, type UserRole } from "@priscify/shared";
import { ApiClientError, apiFetch } from "@/lib/api";

export interface SessionUser {
  id: string;
  email: string;
  fullName: string;
  role: UserRole;
  clinicId: string | null;
  clinicName: string | null;
  clinicTimezone: string | null;
  specialization?: string | null;
}

interface StaffShellProps {
  expectedRole: UserRole;
  title: string;
  subtitle?: string;
  realtimeInstance?: string | null;
  children: (user: SessionUser) => ReactNode;
}

export function StaffShell({
  expectedRole,
  title,
  subtitle,
  realtimeInstance,
  children,
}: StaffShellProps) {
  const router = useRouter();
  const pathname = usePathname();
  const [user, setUser] = useState<SessionUser | null>(null);
  const [loading, setLoading] = useState(true);

  const [showPwdModal, setShowPwdModal] = useState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [pwdFeedback, setPwdFeedback] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    apiFetch<{ user: SessionUser }>("/auth/me")
      .then((data) => {
        if (!active) return;
        if (data.user.role !== expectedRole) {
          router.replace(ROLE_HOME_PATH[data.user.role]);
          return;
        }
        setUser(data.user);
        setLoading(false);
      })
      .catch(() => {
        if (!active) return;
        const nextQuery = pathname ? `?next=${encodeURIComponent(pathname)}` : "";
        router.replace(`/${nextQuery}`);
      });

    return () => {
      active = false;
    };
  }, [expectedRole, pathname, router]);

  async function handleLogout() {
    await apiFetch("/auth/logout", { method: "POST", skipAutoRefresh: true }).catch(() => undefined);
    router.replace("/");
  }

  async function handleChangePassword(e: FormEvent) {
    e.preventDefault();
    setPwdFeedback(null);
    try {
      await apiFetch("/auth/change-password", {
        method: "POST",
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      setCurrentPassword("");
      setNewPassword("");
      setPwdFeedback("Password updated successfully.");
      setTimeout(() => {
        setShowPwdModal(false);
        setPwdFeedback(null);
      }, 1200);
    } catch (err) {
      setPwdFeedback(err instanceof ApiClientError ? err.message : "Failed to update password");
    }
  }

  if (loading || !user) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50">
        <div className="rounded-xl border border-slate-200 bg-white px-6 py-4 text-sm text-slate-600 shadow-xs">
          Verifying clinical session...
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col bg-slate-50">
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-teal-700 font-mono text-sm font-bold text-white">
              P
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-base font-semibold text-slate-900">{title}</h1>
                <span className="rounded-md bg-teal-50 px-2 py-0.5 text-xs font-medium text-teal-800 border border-teal-200">
                  {user.clinicName ?? "Platform Tenancy Control"}
                </span>
                {realtimeInstance ? (
                  <span className="hidden sm:inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700 border border-emerald-200">
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                    Live · {realtimeInstance}
                  </span>
                ) : null}
              </div>
              {subtitle ? <p className="text-xs text-slate-500">{subtitle}</p> : null}
            </div>
          </div>

          <div className="flex items-center gap-3">
            <div className="text-right">
              <div className="text-sm font-medium text-slate-800">{user.fullName}</div>
              <div className="text-xs text-slate-500">
                {user.role.replace("_", " ")} · {user.email}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setShowPwdModal(true)}
              className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Password
            </button>
            <button
              type="button"
              onClick={handleLogout}
              className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
            >
              Sign out
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6">{children(user)}</main>

      {showPwdModal ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl">
            <h2 className="text-base font-semibold text-slate-900">Change Password</h2>
            <p className="mt-1 text-xs text-slate-500">
              Updating your password revokes other active sessions.
            </p>
            <form onSubmit={handleChangePassword} className="mt-4 space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700">Current Password</label>
                <input
                  type="password"
                  required
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-teal-600 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  New Password (min 8 chars)
                </label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-teal-600 focus:outline-none"
                />
              </div>
              {pwdFeedback ? (
                <p className="text-xs font-medium text-teal-700">{pwdFeedback}</p>
              ) : null}
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowPwdModal(false)}
                  className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-teal-700 px-4 py-1.5 text-xs font-medium text-white hover:bg-teal-800"
                >
                  Update Password
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  );
}
