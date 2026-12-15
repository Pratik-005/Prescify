import type { NextFunction, Request, Response } from "express";
import {
  ForbiddenError,
  hasPermission,
  UnauthorizedError,
  type Permission,
  type UserRole,
} from "@priscify/shared";

export function requireRoles(...roles: UserRole[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      next(new UnauthorizedError());
      return;
    }
    if (!roles.includes(req.user.role)) {
      next(new ForbiddenError("ROLE_FORBIDDEN", "Your role cannot perform this action"));
      return;
    }
    if (req.user.role === "SUPER_ADMIN" && req.user.clinicId !== null) {
      next(new ForbiddenError("INVALID_TENANT_CONTEXT", "Invalid Super Admin tenant scope"));
      return;
    }
    if (req.user.role !== "SUPER_ADMIN" && !req.user.clinicId) {
      next(new ForbiddenError("INVALID_TENANT_CONTEXT", "Staff account is missing clinic scope"));
      return;
    }
    next();
  };
}

export function requirePermission(permission: Permission) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      next(new UnauthorizedError());
      return;
    }
    if (!hasPermission(req.user.role, permission)) {
      next(new ForbiddenError("PERMISSION_DENIED", `Missing permission: ${permission}`));
      return;
    }
    next();
  };
}
