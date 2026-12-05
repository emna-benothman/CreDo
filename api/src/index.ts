import { appendFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { buildApp } from "./server.js";
import { MemoryRepo } from "./domain/memoryRepo.js";
import { DevPinDeviceAuth } from "./auth/token.js";
import { Orchestrator, anthropicLlm } from "./ai/orchestrator.js";
import { OpenAICompatibleStt, type SttProvider } from "./stt/provider.js";
import { ElevenLabsTts } from "./tts/provider.js";

const env = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().default(3000),
  SESSION_SECRET: z.string().min(32, "SESSION_SECRET: 32 caractères minimum"),
  DEV_CONFIRM_PIN: z.string().min(4, "DEV_CONFIRM_PIN: 4 caractères minimum").default("1234"),
  ANTHROPIC_API_KEY: z.string().min(1, "ANTHROPIC_API_KEY manquante"),
  ANTHROPIC_MODEL: z.string().default("claude-sonnet-5-5"),
  STT_PRIMARY_URL: z.string().url(), STT_PRIMARY_KEY: z.string().default(""), STT_PRIMARY_MODEL: z.string().default("whisper-1"),
  STT_SECONDARY_URL: z.string().default(""), STT_SECONDARY_KEY: z.string().default(""), STT_SECONDARY_MODEL: z.string().default(""),
  STT_TERTIARY_URL: z.string().default(""), STT_TERTIARY_KEY: z.string().default(""), STT_TERTIARY_MODEL: z.string().default(""),
  STT_MIN_CONFIDENCE: z.coerce.number().default(0.55),
  // Transcription en direct (affichage seulement). Vide = désactivée.
  STT_PARTIAL_URL: z.string().default(""), STT_PARTIAL_KEY: z.string().default(""), STT_PARTIAL_MODEL: z.string().default(""),
  STT_PARTIALS_PER_MIN: z.coerce.number().int().min(1).default(60),
  ELEVENLABS_API_KEY: z.string().default(""), ELEVENLABS_VOICE_ID: z.string().default(""),
  ELEVENLABS_MODEL: z.string().default("eleven_multilingual_v2"),
  MAX_VOICE_TRANSFER_MILLIMES: z.coerce.number().int().default(500_000),
  FEEDBACK_LOG_PATH: z.string().default(""),
}).parse(process.env);

if (env.NODE_ENV === "production")
  throw new Error("Production : branchez PgRepo (PostgreSQL) et un DeviceAuth WebAuthn avant de démarrer. Voir README.");

// ---- DONNÉES DE DÉMO (DEV UNIQUEMENT) ----
const repo = new MemoryRepo();
repo.devCredit("u_demo", 850_000);
repo.devSpend("u_demo", 12_500, "Café du coin", "restauration", Date.now() - 86_400_000);
repo.devSpend("u_demo", 45_000, "Supermarché", "courses", Date.now() - 3 * 86_400_000);
repo.devAddContact("u_demo", { id: "u_ahmed_b", displayName: "Ahmed Ben Salah" });
repo.devAddContact("u_demo", { id: "u_ahmed_t", displayName: "Ahmed Trabelsi" });
repo.devAddContact("u_demo", { id: "u_sarra", displayName: "Sarra" });
// Factures FICTIVES (source "dev") : aucune intégration STEG/SONEDE/opérateur n'existe encore.
const inDays = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString();
repo.devAddBill({ id: "bill_steg_1", userId: "u_demo", provider: "STEG", category: "electricite", reference: "DEMO-STEG-001", amountMillimes: 87_450, dueDate: inDays(6) });
repo.devAddBill({ id: "bill_sonede_1", userId: "u_demo", provider: "SONEDE", category: "eau", reference: "DEMO-SONEDE-001", amountMillimes: 32_100, dueDate: inDays(12) });
repo.devAddBill({ id: "bill_net_1", userId: "u_demo", provider: "Fournisseur Internet (démo)", category: "internet", reference: "DEMO-NET-001", amountMillimes: 45_000, dueDate: inDays(3) });
// Famille de démonstration
repo.devAddChild({ id: "c_yassine", parentId: "u_demo", displayName: "Yassine", relation: "son" });
repo.devAddChild({ id: "c_lina", parentId: "u_demo", displayName: "Lina", relation: "daughter",
  limits: { dailyMillimes: 10_000, weeklyMillimes: 40_000, monthlyMillimes: 120_000, perTransactionMillimes: null } });
repo.devCredit("c_yassine", 25_000);
repo.devCredit("c_lina", 30_000);
await repo.chargeChild("c_lina", "Librairie", "école", 6_500);
await repo.chargeChild("c_yassine", "Snack", "restauration", 4_000);

const stt: SttProvider[] = [new OpenAICompatibleStt("primary", env.STT_PRIMARY_URL, env.STT_PRIMARY_KEY, env.STT_PRIMARY_MODEL)];
if (env.STT_SECONDARY_URL && env.STT_SECONDARY_MODEL)
  stt.push(new OpenAICompatibleStt("secondary", env.STT_SECONDARY_URL, env.STT_SECONDARY_KEY, env.STT_SECONDARY_MODEL));
if (env.STT_TERTIARY_URL && env.STT_TERTIARY_MODEL)
  stt.push(new OpenAICompatibleStt("tertiary", env.STT_TERTIARY_URL, env.STT_TERTIARY_KEY, env.STT_TERTIARY_MODEL));

const app = await buildApp({
  repo, sessionSecret: env.SESSION_SECRET, deviceAuth: new DevPinDeviceAuth(env.DEV_CONFIRM_PIN),
  devLoginUsers: ["u_demo", "c_yassine"], // c_yassine = session ENFANT de démonstration
  webRoot: fileURLToPath(new URL("../../web/", import.meta.url)),
  ...(env.FEEDBACK_LOG_PATH ? { onFeedback: async (e) => { await appendFile(env.FEEDBACK_LOG_PATH, JSON.stringify(e) + "\n", "utf8"); } } : {}),
  voice: {
    stt,
    tts: env.ELEVENLABS_API_KEY && env.ELEVENLABS_VOICE_ID
      ? new ElevenLabsTts(env.ELEVENLABS_API_KEY, env.ELEVENLABS_VOICE_ID, env.ELEVENLABS_MODEL) : null,
    partialStt: env.STT_PARTIAL_URL && env.STT_PARTIAL_MODEL
      ? new OpenAICompatibleStt("partial", env.STT_PARTIAL_URL, env.STT_PARTIAL_KEY, env.STT_PARTIAL_MODEL) : null,
    maxPartialsPerMin: env.STT_PARTIALS_PER_MIN,
    orchestrator: new Orchestrator(anthropicLlm(env.ANTHROPIC_API_KEY, env.ANTHROPIC_MODEL), repo,
      { maxVoiceTransferMillimes: env.MAX_VOICE_TRANSFER_MILLIMES }),
    sttMinConfidence: env.STT_MIN_CONFIDENCE, maxAudioBytes: 32_000 * 30, maxUtterancesPerMin: 20,
  },
});
await app.listen({ port: env.PORT, host: "127.0.0.1" });
console.log(`CreDo voice (DEV) : http://127.0.0.1:${env.PORT}`);
