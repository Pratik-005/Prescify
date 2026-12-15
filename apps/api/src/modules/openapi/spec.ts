export const openApiSpec = {
  openapi: "3.0.3",
  info: {
    title: "Priscify Core Clinic API",
    version: "1.0.0",
    description:
      "Multi-clinic healthcare appointment capacity booking, real-time queue state machine, and async prescription API.",
  },
  servers: [{ url: "/api/v1", description: "NGINX API Gateway" }],
  paths: {
    "/health/live": {
      get: { summary: "Liveness probe", responses: { "200": { description: "Process alive" } } },
    },
    "/health/ready": {
      get: {
        summary: "Readiness probe (PostgreSQL & Redis)",
        responses: {
          "200": { description: "Dependencies healthy" },
          "503": { description: "Dependency unavailable" },
        },
      },
    },
    "/auth/login": {
      post: {
        summary: "Staff & Super Admin sign-in (sets HttpOnly cookies)",
        responses: {
          "200": { description: "Authenticated" },
          "401": { description: "Invalid credentials" },
          "429": { description: "Rate limited" },
        },
      },
    },
    "/auth/forgot-password": {
      post: {
        summary: "Request password reset / first-time Super Admin activation",
        responses: { "200": { description: "Generic confirmation" } },
      },
    },
    "/auth/reset-password": {
      post: {
        summary: "Set or reset password with single-use token",
        responses: { "200": { description: "Password updated" } },
      },
    },
    "/super-admin/clinics": {
      get: { summary: "List clinics (SUPER_ADMIN)" },
      post: { summary: "Create clinic + initial ADMIN atomically (SUPER_ADMIN)" },
    },
    "/admin/schedules": {
      get: { summary: "List recurring doctor session schedules (ADMIN)" },
      put: { summary: "Configure doctor Morning/Afternoon/Evening capacity once (ADMIN)" },
    },
    "/slots": {
      get: { summary: "Fetch auto-materialized doctor session slots for a date" },
    },
    "/appointments": {
      get: { summary: "List clinic appointments (RECEPTIONIST)" },
      post: {
        summary: "Book capacity slot with Idempotency-Key & SELECT ... FOR UPDATE",
        parameters: [
          {
            name: "Idempotency-Key",
            in: "header",
            required: true,
            schema: { type: "string" },
          },
        ],
        responses: {
          "201": { description: "Appointment booked + token & live link issued" },
          "409": { description: "Slot capacity full or idempotency conflict" },
        },
      },
    },
    "/appointments/{id}/cancel": {
      patch: { summary: "Cancel uncompleted appointment and release capacity (RECEPTIONIST)" },
    },
    "/doctor/queue": {
      get: { summary: "Fetch doctor's session-isolated queue (DOCTOR)" },
    },
    "/doctor/queue/{entryId}/transition": {
      patch: {
        summary: "Transition queue entry (WAITING <-> SKIPPED -> COMPLETED) with optimistic locking",
      },
    },
    "/prescriptions": {
      post: {
        summary: "Create immutable prescription, close appointment, and trigger PDF worker",
        parameters: [
          {
            name: "Idempotency-Key",
            in: "header",
            required: true,
            schema: { type: "string" },
          },
        ],
      },
    },
    "/prescriptions/download/{downloadToken}": {
      get: {
        summary: "Verify scoped download token, audit-log access, and redirect to 120s ImageKit URL",
      },
    },
    "/patient/queue/{token}": {
      get: {
        summary: "Public privacy-minimized patient live queue snapshot (expires on close/cancel)",
      },
    },
  },
};
