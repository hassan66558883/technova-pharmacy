import { Injectable, type CallHandler, type ExecutionContext, type NestInterceptor } from "@nestjs/common";
import type { Response } from "express";
import { map, type Observable } from "rxjs";

/**
 * L'enveloppe de succès, construite à un seul endroit.
 *
 * Un contrôleur renvoie la donnée nue ; l'intercepteur l'emballe. Une liste
 * paginée se renvoie sous la forme `paginated(rows, {page,pageSize,total})` et
 * ressort avec son `meta`. Un fichier ou une réponse déjà envoyée passe tel quel.
 */

export const PAGINATED = Symbol("paginated");
export const RAW = Symbol("raw");

export interface Paginated<T> {
  [PAGINATED]: true;
  data: T[];
  meta: { page: number; pageSize: number; total: number };
}

export function paginated<T>(data: T[], meta: { page: number; pageSize: number; total: number }): Paginated<T> {
  return { [PAGINATED]: true, data, meta };
}

export interface RawResponse<T> {
  [RAW]: true;
  value: T;
}

/** Une réponse à ne pas emballer (flux, fichier). */
export function raw<T>(value: T): RawResponse<T> {
  return { [RAW]: true, value };
}

/** Un message d'accompagnement optionnel. */
export function withMessage<T>(data: T, message: string): { data: T; message: string; __message: true } {
  return { data, message, __message: true };
}

function serialize(value: unknown): unknown {
  return JSON.parse(JSON.stringify(value, (_k, v) => (typeof v === "bigint" ? v.toString() : v)));
}

@Injectable()
export class TransformInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const res = context.switchToHttp().getResponse<Response>();
    return next.handle().pipe(
      map((value) => {
        if (res.headersSent) return value;
        if (value && typeof value === "object" && RAW in value) return (value as { value: unknown }).value;
        if (value && typeof value === "object" && PAGINATED in value) {
          const p = value as Paginated<unknown>;
          return {
            success: true,
            data: serialize(p.data),
            meta: { ...p.meta, totalPages: Math.max(1, Math.ceil(p.meta.total / p.meta.pageSize)) },
          };
        }
        if (value && typeof value === "object" && "__message" in value) {
          const m = value as { data: unknown; message: string };
          return { success: true, data: serialize(m.data ?? null), message: m.message };
        }
        return { success: true, data: value === undefined ? null : serialize(value) };
      }),
    );
  }
}
