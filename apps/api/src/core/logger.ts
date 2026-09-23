import pino from "pino";
import { env } from "../config/env.js";

/** Journal structuré du processus. Jamais de secret, jamais de mot de passe. */
export const logger = pino({
  level: env.LOG_LEVEL,
  redact: {
    paths: [
      "req.headers.authorization",
      "req.headers.cookie",
      "*.password",
      "*.newPassword",
      "*.currentPassword",
      "*.token",
      "*.refreshToken",
      "*.secret",
    ],
    censor: "[masqué]",
  },
  ...(env.isDevelopment
    ? { transport: { target: "pino-pretty", options: { colorize: true, translateTime: "HH:MM:ss" } } }
    : {}),
});
