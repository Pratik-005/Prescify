import pino, { type Logger } from "pino";

const REDACT_PATHS = [
  "req.headers.cookie",
  "req.headers.authorization",
  "res.headers['set-cookie']",
  "password",
  "newPassword",
  "currentPassword",
  "passwordHash",
  "token",
  "refreshToken",
  "imagekitPrivateKey",
  "smtpPass",
];

export function createLogger(service: string): Logger {
  return pino({
    level: process.env.LOG_LEVEL ?? "info",
    base: {
      service,
      instanceId: process.env.INSTANCE_ID ?? service,
    },
    redact: {
      paths: REDACT_PATHS,
      censor: "[REDACTED]",
    },
    timestamp: pino.stdTimeFunctions.isoTime,
  });
}
