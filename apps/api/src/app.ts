import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import cookieParser from "cookie-parser";
import helmet from "helmet";
import { pinoHttp } from "pino-http";
import type { Request } from "express";
import { AppModule } from "./app.module.js";
import { env } from "./config/env.js";
import { authLimiter, generalLimiter, requestId, scopeMiddleware } from "./core/http/middleware.js";
import { logger } from "./core/logger.js";

export const API_PREFIX = "api/v1";

/**
 * Construit l'application. Partagé entre le point d'entrée et les tests, pour
 * que la suite d'intégration exerce exactement la pile de production.
 */
export async function createApp(): Promise<NestExpressApplication> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    logger: env.isTest ? false : ["error", "warn", "log"],
    bodyParser: true,
    rawBody: false,
  });

  // Nginx termine TLS sur le même hôte : un seul saut de proxy.
  app.set("trust proxy", 1);
  app.disable("x-powered-by");
  app.setGlobalPrefix(API_PREFIX);

  app.use(requestId);
  app.use(scopeMiddleware);
  app.use(helmet({ contentSecurityPolicy: false, crossOriginResourcePolicy: { policy: "same-site" } }));
  app.enableCors({ origin: [...env.corsOrigins], credentials: true, methods: ["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"] });
  app.use(cookieParser());

  if (!env.isTest) {
    app.use(
      pinoHttp({
        logger,
        genReqId: (req) => (req as Request).requestId,
        autoLogging: { ignore: (req) => req.url?.endsWith("/health") ?? false },
      }),
    );
  }

  app.use(generalLimiter);
  app.use(`/${API_PREFIX}/auth/login`, authLimiter);
  app.use(`/${API_PREFIX}/auth/mfa/verify`, authLimiter);
  app.use(`/${API_PREFIX}/auth/forgot-password`, authLimiter);
  app.use(`/${API_PREFIX}/auth/reset-password`, authLimiter);
  app.use(`/${API_PREFIX}/platform/auth/login`, authLimiter);
  app.use(`/${API_PREFIX}/platform/auth/mfa/verify`, authLimiter);
  app.use(`/${API_PREFIX}/onboarding/signup`, authLimiter);

  app.enableShutdownHooks();
  return app;
}
