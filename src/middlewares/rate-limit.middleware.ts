import type { Request, Response } from "express";
import { ipKeyGenerator, rateLimit } from "express-rate-limit";
import type {
  AugmentedRequest,
  RateLimitRequestHandler,
} from "express-rate-limit";
import { RedisStore } from "rate-limit-redis";
import type { RedisReply } from "rate-limit-redis";
import { redisClient } from "clients/redis.client";
import {
  AUTH_ERROR_CODES,
  AUTH_MESSAGES,
} from "constants/messages/auth.constant";
import type { ResponseType } from "types/express.types";
import { jsonResponse } from "utils/responses.util";

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;

const getClientKey = (req: Request, res: Response): string => {
  const user = (res as ResponseType).locals.user;

  return user ? `user:${user.id}` : `ip:${ipKeyGenerator(req.ip ?? "unknown")}`;
};

const getRetryAfterSeconds = (req: Request, windowMs: number): number => {
  const resetTime = (req as AugmentedRequest).rateLimit?.resetTime;
  const waitMs = resetTime ? resetTime.getTime() - Date.now() : windowMs;

  return Math.max(1, Math.ceil(waitMs / 1000));
};

const createRateLimiter = ({
  name,
  limit,
  windowMs,
}: {
  name: string;
  limit: number;
  windowMs: number;
}): RateLimitRequestHandler =>
  rateLimit({
    limit,
    windowMs,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    passOnStoreError: true,
    keyGenerator: getClientKey,
    store: new RedisStore({
      prefix: `rate-limit:${name}:`,
      sendCommand: (command: string, ...args: string[]) =>
        redisClient.call(command, ...args) as Promise<RedisReply>,
    }),
    handler: (req, res, _next, options) => {
      res.status(options.statusCode).json(
        jsonResponse({
          success: false,
          message: AUTH_MESSAGES.RATE_LIMIT_EXCEEDED,
          errorCode: AUTH_ERROR_CODES.RATE_LIMITED,
          retryAfterSeconds: getRetryAfterSeconds(req, windowMs),
        }),
      );
    },
  });

export const signupRateLimiter = createRateLimiter({
  name: "signup",
  limit: 10,
  windowMs: HOUR_MS,
});

export const loginRateLimiter = createRateLimiter({
  name: "login",
  limit: 30,
  windowMs: 15 * MINUTE_MS,
});

export const reportRateLimiter = createRateLimiter({
  name: "report",
  limit: 10,
  windowMs: HOUR_MS,
});
