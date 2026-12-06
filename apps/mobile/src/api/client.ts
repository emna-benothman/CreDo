import { storage } from "@/security/storage";

import { apiOrigin } from "./config";
import type { SessionPayload } from "./types";

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public field: string | null = null,
    public extra: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

const ACCESS = "credo.access";
const REFRESH = "credo.refresh";
let access: string | null = null;
let refresh: string | null = null;
let refreshing: Promise<boolean> | null = null;
let onSessionLost: () => void = () => {};

export const tokens = {
  async load() {
    access = await storage.get(ACCESS);
    refresh = await storage.get(REFRESH);
    return refresh !== null;
  },
  async save(session: SessionPayload) {
    access = session.access_token;
    refresh = session.refresh_token;
    await storage.set(ACCESS, access);
    await storage.set(REFRESH, refresh);
  },
  async clear() {
    access = refresh = null;
    await storage.remove(ACCESS);
    await storage.remove(REFRESH);
  },
  onLost(handler: () => void) {
    onSessionLost = handler;
  },
};

type Options = { body?: unknown; idempotencyKey?: string; auth?: boolean; timeoutMs?: number };

async function send(method: string, path: string, options: Options): Promise<Response> {
  const headers: Record<string, string> = { Accept: "application/json" };
  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  if (options.auth !== false && access) headers.Authorization = `Bearer ${access}`;
  if (options.idempotencyKey) headers["Idempotency-Key"] = options.idempotencyKey;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 20_000);
  try {
    return await fetch(`${apiOrigin()}/api/v1${path}`, {
      method,
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: controller.signal,
    });
  } catch {
    throw new ApiError(0, "network", "Serveur injoignable. Vérifiez le réseau et l’adresse du serveur.");
  } finally {
    clearTimeout(timer);
  }
}

/** Exchange the refresh token once, however many requests noticed the expiry. */
export function refreshSession(): Promise<boolean> {
  refreshing ??= (async () => {
    if (!refresh) return false;
    const response = await send("POST", "/auth/refresh", { body: { refresh_token: refresh }, auth: false });
    if (!response.ok) return false;
    await tokens.save((await response.json()) as SessionPayload);
    return true;
  })().finally(() => {
    refreshing = null;
  });
  return refreshing;
}

export async function request<T>(method: string, path: string, options: Options = {}): Promise<T> {
  let response = await send(method, path, options);
  if (response.status === 401 && options.auth !== false) {
    if (await refreshSession()) {
      response = await send(method, path, options);
    } else {
      await tokens.clear();
      onSessionLost();
    }
  }
  if (response.status === 204) return undefined as T;
  const raw = await response.text().catch(() => "");
  let data: any = null;
  try { data = raw ? JSON.parse(raw) : null; } catch { data = null; }
  if (response.ok && data === null) {
    // A 200 that is not our JSON: another server or a proxy answered. Say what, instead of crashing on null.
    const kind = response.headers.get("content-type") ?? "?";
    throw new ApiError(0, "bad_response", `Réponse inattendue de ${apiOrigin()} (${response.status}, ${kind}) : ${raw.replace(/\s+/g, " ").slice(0, 80) || "vide"}`);
  }
  if (!response.ok) {
    const { code, message, field, request_id, ...extra } = data?.error ?? {};
    throw new ApiError(response.status, code ?? "server_error", message ?? "Erreur du serveur.", field ?? null, extra);
  }
  return data as T;
}

export const api = {
  get: <T>(path: string) => request<T>("GET", path),
  post: <T>(path: string, body: unknown = {}, options: Options = {}) => request<T>("POST", path, { ...options, body }),
  put: <T>(path: string, body: unknown) => request<T>("PUT", path, { body }),
  patch: <T>(path: string, body: unknown) => request<T>("PATCH", path, { body }),
  delete: <T>(path: string, body: unknown = {}) => request<T>("DELETE", path, { body }),
};

export const errorText = (error: unknown) =>
  error instanceof ApiError ? error.message : error instanceof Error ? error.message : "Une erreur est survenue.";
