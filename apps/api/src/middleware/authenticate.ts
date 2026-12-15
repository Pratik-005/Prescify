import type { NextFunction, Request, Response } from "express";
import { verifyAccessToken, type StaffAccessTokenPayload } from "@priscify/shared/server";
import { UnauthorizedError } from "@priscify/shared";
import { config } from "../config";

export const ACCESS_COOKIE_NAME = "priscify_access";
export const REFRESH_COOKIE_NAME = "priscify_refresh";

declare global {
  namespace Express {
    interface Request {
      user?: StaffAccessTokenPayload;
      requestId?: string;
      idempotencyRecordId?: string;
    }
  }
}

export function authenticate(req: Request, _res: Response, next: NextFunction): void {
  const token = req.cookies?.[ACCESS_COOKIE_NAME] as string | undefined;
  if (!token) {
    next(new UnauthorizedError("MISSING_SESSION", "Authentication session cookie is required"));
    return;
  }
  req.user = verifyAccessToken(token, config.jwtAccessSecret);
  next();
}
