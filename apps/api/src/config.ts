function requiredEnv(name: string, fallback?: string): string {
  const value = process.env[name] ?? fallback;
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

export const config = {
  nodeEnv: process.env.NODE_ENV ?? "development",
  port: Number(process.env.API_PORT ?? 4000),
  appPublicUrl: (process.env.APP_PUBLIC_URL ?? "http://localhost").replace(/\/+$/, ""),
  corsOrigins: (process.env.CORS_ORIGINS ?? "http://localhost,http://localhost:3000")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean),
  cookieSecure: process.env.COOKIE_SECURE === "true",
  redisUrl: requiredEnv("REDIS_URL", "redis://localhost:6379"),
  jwtAccessSecret: requiredEnv("JWT_ACCESS_SECRET", "dev-access-secret-minimum-32-chars-01"),
  jwtRefreshSecret: requiredEnv("JWT_REFRESH_SECRET", "dev-refresh-secret-minimum-32-chars-02"),
  patientTokenSecret: requiredEnv("PATIENT_TOKEN_SECRET", "dev-patient-secret-minimum-32-chars-03"),
  prescriptionDownloadSecret: requiredEnv(
    "PRESCRIPTION_DOWNLOAD_SECRET",
    "dev-rx-download-secret-minimum-32-chars"
  ),
  superAdminEmail: (process.env.SUPER_ADMIN_EMAIL ?? "").trim().toLowerCase(),
  superAdminName: (process.env.SUPER_ADMIN_NAME ?? "Platform Super Admin").trim(),
  prescriptionDownloadTtlDays: Number(process.env.PRESCRIPTION_DOWNLOAD_TTL_DAYS ?? 30),
  imagekitPublicKey: process.env.IMAGEKIT_PUBLIC_KEY ?? "",
  imagekitPrivateKey: process.env.IMAGEKIT_PRIVATE_KEY ?? "",
  imagekitUrlEndpoint: (process.env.IMAGEKIT_URL_ENDPOINT ?? "").replace(/\/+$/, ""),
};
