import { createHash, timingSafeEqual } from "node:crypto";
import Fastify from "fastify";
import rateLimit from "@fastify/rate-limit";
import websocket from "@fastify/websocket";
import fastifyStatic from "@fastify/static";
import { z } from "zod";
import type { Repo } from "./domain/repo.js";
import { signToken, verifyToken, type DeviceAuth } from "./auth/token.js";
import { attachVoiceSession, type VoiceDeps } from "./voice/session.js";
import type { TtsProvider } from "./tts/provider.js";

export interface FeedbackEntry {
  at: string;
  speakerAnon: string;
  transcript: string;
  correctedTranscript?: string;
  confidence: number | null;
  reason: "low_confidence" | "user_correction" | "disagreement";
}

export interface AppDeps {
  repo: Repo;
  sessionSecret: string;
  deviceAuth: DeviceAuth;
  voice?: Omit<VoiceDeps, "authenticate">;
  devLoginUsers?: string[];   // non vide => active POST /dev/login (jamais en production)
  webRoot?: string;
  /**
   * Voix à la demande du backend CreDo (ex. l'accueil du parent à la connexion) : POST /internal/speak {text}.
   * Réservé au backend, qui prouve son identité par le secret partagé ; le téléphone n'y a jamais accès, et le texte
   * vient du backend (jamais d'un client). Les clés des voix restent dans ce service.
   */
  internalSpeech?: { secret: string; tts: TtsProvider | null };
  onFeedback?: (entry: FeedbackEntry) => Promise<void>;
}

export async function buildApp(deps: AppDeps) {
  const app = Fastify({ logger: false, bodyLimit: 64 * 1024 });
  await app.register(rateLimit, { max: 120, timeWindow: "1 minute" });

  app.setErrorHandler((err: any, _req, reply) => {
    const status = typeof err?.statusCode === "number" && err.statusCode >= 400 && err.statusCode < 500 ? err.statusCode : 500;
    if (status >= 500) {
      console.error("http internal error:", err?.message ?? err);
      return reply.code(status).send({ error: "internal_error" });
    }
    return reply.code(status).send({ error: status === 429 ? "rate_limited" : "bad_request" });
  });

  app.addHook("onSend", async (_req, reply) => {
    reply.header("X-Content-Type-Options", "nosniff");
    reply.header("Referrer-Policy", "no-referrer");
    reply.header("Cache-Control", "no-store");
  });

  const userFrom = (auth: unknown): string | null => {
    const m = /^Bearer (.+)$/.exec(String(auth ?? ""));
    return m ? verifyToken(m[1]!, deps.sessionSecret) : null;
  };

  app.get("/health", async () => ({ ok: true }));

  if (deps.devLoginUsers?.length) {
    if (process.env.NODE_ENV === "production") throw new Error("/dev/login interdit en production");
    const allowed = new Set(deps.devLoginUsers);
    app.post("/dev/login", async (req, reply) => {
      const b = z.object({ userId: z.string() }).safeParse(req.body);
      if (!b.success || !allowed.has(b.data.userId)) return reply.code(400).send({ error: "bad_request" });
      return { token: signToken(b.data.userId, deps.sessionSecret, 3600) };
    });
  }

  const idemSchema = z.string().min(8).max(100);

  // Seul point d'exécution financière. L'IA n'a aucun moyen de l'appeler.
  app.post<{ Params: { id: string } }>("/operations/:id/confirm", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } },
    async (req, reply) => {
      const userId = userFrom(req.headers.authorization);
      if (!userId) return reply.code(401).send({ error: "unauthorized" });
      if (!(await deps.deviceAuth.verify(userId, req.headers))) return reply.code(403).send({ error: "device_auth_failed" });
      const key = idemSchema.safeParse(req.headers["idempotency-key"]);
      if (!key.success) return reply.code(400).send({ error: "idempotency_key_required" });
      const r = await deps.repo.confirmPending(userId, req.params.id, key.data);
      if (!r.ok) return reply.code(r.reason === "not_found" ? 404 : 409).send({ error: r.reason });
      return { status: "executed", txId: r.txId, newBalanceMillimes: r.newBalanceMillimes };
    });

  // Suivi d'une demande de paiement QR (propriétaire uniquement). Seul le statut serveur fait foi.
  app.get<{ Params: { id: string } }>("/payment-requests/:id", async (req, reply) => {
    const userId = userFrom(req.headers.authorization);
    if (!userId) return reply.code(401).send({ error: "unauthorized" });
    const r = await deps.repo.getPaymentRequest?.(req.params.id);
    if (!r || r.userId !== userId) return reply.code(404).send({ error: "not_found" });
    return { id: r.id, status: r.status, amountMillimes: r.amountMillimes, expiresAt: r.expiresAt };
  });

  app.post("/operations/cancel", async (req, reply) => {
    const userId = userFrom(req.headers.authorization);
    if (!userId) return reply.code(401).send({ error: "unauthorized" });
    return { cancelled: await deps.repo.cancelPending(userId) };
  });

  // P7 : journalisation opt-in (avec consentement explicite) des cas à faible confiance ou corrigés
  const feedbackSchema = z.object({
    consent: z.literal(true),
    transcript: z.string().trim().min(1).max(300),
    correctedTranscript: z.string().trim().min(1).max(300).optional(),
    confidence: z.number().min(0).max(1).nullable().default(null),
    reason: z.enum(["low_confidence", "user_correction", "disagreement"]).default("user_correction"),
  });
  app.post("/voice/feedback", async (req, reply) => {
    const userId = userFrom(req.headers.authorization);
    if (!userId) return reply.code(401).send({ error: "unauthorized" });
    const parsed = feedbackSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "consent_or_payload_invalid" });
    const clean = (s: string) => s.replace(/[\u0000-\u001F\u007F]+/g, " ").trim();
    const speakerAnon = "spk_" + createHash("sha256").update(deps.sessionSecret + ":" + userId).digest("hex").slice(0, 12);
    const entry: FeedbackEntry = {
      at: new Date().toISOString(),
      speakerAnon,
      transcript: clean(parsed.data.transcript),
      ...(parsed.data.correctedTranscript ? { correctedTranscript: clean(parsed.data.correctedTranscript) } : {}),
      confidence: parsed.data.confidence,
      reason: parsed.data.reason,
    };
    if (deps.onFeedback) await deps.onFeedback(entry);
    return { saved: true };
  });

  if (deps.internalSpeech) {
    const { secret, tts } = deps.internalSpeech;
    const same = (given: unknown) => {
      const a = Buffer.from(String(given ?? "")), b = Buffer.from(secret);
      return a.length === b.length && timingSafeEqual(a, b);
    };
    app.post("/internal/speak", { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (req, reply) => {
      if (secret.length < 32 || !same(req.headers["x-voice-secret"])) return reply.code(403).send({ error: "forbidden" });
      const body = z.object({ text: z.string().trim().min(1).max(900) }).safeParse(req.body);
      if (!body.success) return reply.code(400).send({ error: "bad_request" });
      if (!tts) return reply.code(503).send({ error: "tts_unavailable" });
      try {
        const audio = await tts.synthesize(body.data.text);
        return reply.header("content-type", audio.mime).send(audio.data);
      } catch (e) {
        console.warn("tts (internal):", (e as Error)?.message ?? e);
        return reply.code(502).send({ error: "tts_failed" });
      }
    });
  }

  if (deps.voice) {
    await app.register(websocket, { options: { maxPayload: 1024 * 1024 } });
    const voice: VoiceDeps = { ...deps.voice, authenticate: (t) => verifyToken(t, deps.sessionSecret) };
    app.get("/voice", { websocket: true }, (socket) => attachVoiceSession(socket, voice));
  }
  if (deps.webRoot) await app.register(fastifyStatic, { root: deps.webRoot });
  return app;
}
