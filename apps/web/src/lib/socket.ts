import { io, type Socket } from "socket.io-client";

export function createRealtimeSocket(patientToken?: string): Socket {
  const url = (process.env.NEXT_PUBLIC_REALTIME_URL ?? "").trim() || undefined;
  return io(url, {
    path: "/socket.io",
    withCredentials: true,
    transports: ["websocket", "polling"],
    ...(patientToken ? { auth: { token: patientToken } } : {}),
  });
}
