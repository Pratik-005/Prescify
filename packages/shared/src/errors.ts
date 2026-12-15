export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly details?: unknown;

  constructor(statusCode: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = new.target.name;
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export class BadRequestError extends AppError {
  constructor(code = "BAD_REQUEST", message = "Invalid request", details?: unknown) {
    super(400, code, message, details);
  }
}

export class UnauthorizedError extends AppError {
  constructor(code = "UNAUTHORIZED", message = "Authentication required") {
    super(401, code, message);
  }
}

export class ForbiddenError extends AppError {
  constructor(code = "FORBIDDEN", message = "You do not have permission to perform this action") {
    super(403, code, message);
  }
}

export class NotFoundError extends AppError {
  constructor(code = "NOT_FOUND", message = "Resource not found") {
    super(404, code, message);
  }
}

export class ConflictError extends AppError {
  constructor(code = "CONFLICT", message = "Resource conflict", details?: unknown) {
    super(409, code, message, details);
  }
}

export class GoneError extends AppError {
  constructor(code = "GONE", message = "Resource is no longer available") {
    super(410, code, message);
  }
}

export class TooManyRequestsError extends AppError {
  public readonly retryAfterSeconds: number;

  constructor(retryAfterSeconds: number, message = "Too many requests. Please slow down.") {
    super(429, "RATE_LIMIT_EXCEEDED", message, { retryAfterSeconds });
    this.retryAfterSeconds = retryAfterSeconds;
  }
}
