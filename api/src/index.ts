import { appendFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { buildApp } from "./server.js";
import { MemoryRepo } from "./domain/memoryRepo.js";
import { DjangoRepo } from "./domain/djangoRepo.js";
import type { Repo } from "./domain/repo.js";
import { DevPinDeviceAuth, type DeviceAuth } from "./auth/token.js";
import { Orchestrator } from "./ai/orchestrator.js";
import { resolveLlm, DEFAULT_GEMINI_MODEL, DEFAULT_ANTHROPIC_MODEL } from "./ai/provider.js";
import { DjangoSpeakerGate, NoSpeakerService, type SpeakerGate } from "./voice/speaker.js";
import { OpenAICompatibleStt, type SttProvider } from "./stt/provider.js";
import { GeminiStt, FallbackStt, DEFAULT_GEMINI_STT_MODEL } from "./stt/gemini.js";
import { AzureTts, DEFAULT_GEMINI_TTS_MODELS, ElevenLabsTts, FallbackTts, GeminiTts, OpenAICompatibleTts, type TtsProvider } from "./tts/provider.js";

const env = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().default(3000),
  // 127.0.0.1 en démo seule ; 0.0.0.0 pour qu'un téléphone du réseau local joigne le service (jeton obligatoire).
  HOST: z.string().default("127.0.0.1"),
  // Vide = démo autonome (données en mémoire). Renseigné = le grand livre est celui du backend CreDo (Django).
  CREDO_BACKEND_URL: z.string().default(""),
  // Secret partagé avec le backend (server/.env) : signe les jetons de session ET authentifie ce service auprès de lui.
  VOICE_SERVICE_SECRET: z.string().default(""),
  SESSION_SECRET: z.string().default(""),
  DEV_CONFIRM_PIN: z.string().min(4, "DEV_CONFIRM_PIN: 4 caractères minimum").default("1234"),
  // Fournisseur du LLM. Vide = Gemini si GEMINI_API_KEY est présente, sinon Anthropic.
  LLM_PROVIDER: z.enum(["gemini", "anthropic", ""]).default(""),
  GEMINI_API_KEY: z.string().default(""),
  GEMINI_MODEL: z.string().default(DEFAULT_GEMINI_MODEL),
  ANTHROPIC_API_KEY: z.string().default(""),
  ANTHROPIC_MODEL: z.string().default(DEFAULT_ANTHROPIC_MODEL),
  STT_PRIMARY_URL: z.string().url(), STT_PRIMARY_KEY: z.string().default(""), STT_PRIMARY_MODEL: z.string().default("whisper-1"),
  STT_SECONDARY_URL: z.string().default(""), STT_SECONDARY_KEY: z.string().default(""), STT_SECONDARY_MODEL: z.string().default(""),
  STT_TERTIARY_URL: z.string().default(""), STT_TERTIARY_KEY: z.string().default(""), STT_TERTIARY_MODEL: z.string().default(""),
  // auto : Gemini écoute (dialecte tunisien, format du téléphone) quand GEMINI_API_KEY est présente, avec Whisper en secours ;
  // whisper : seulement le serveur STT ci-dessous.
  STT_ENGINE: z.enum(["auto", "whisper"]).default("auto"),
  GEMINI_STT_MODEL: z.string().default(DEFAULT_GEMINI_STT_MODEL),
  STT_MIN_CONFIDENCE: z.coerce.number().default(0.55),
  // Transcription en direct (affichage seulement). Vide = désactivée.
  STT_PARTIAL_URL: z.string().default(""), STT_PARTIAL_KEY: z.string().default(""), STT_PARTIAL_MODEL: z.string().default(""),
  STT_PARTIALS_PER_MIN: z.coerce.number().int().min(1).default(60),
  ELEVENLABS_API_KEY: z.string().default(""), ELEVENLABS_VOICE_ID: z.string().default(""),
  ELEVENLABS_MODEL: z.string().default("eleven_multilingual_v2"),
  // Voix, dans l'ordre d'essai (liste séparée par des virgules) : local, elevenlabs, gemini ; "browser" = voix du navigateur seule.
  // Vide : Gemini (accent tunisien), puis la voix tunisienne Azure (si clé) quand le quota Gemini est épuisé ;
  // sans voix serveur, la voix tunisienne du navigateur (Edge).
  TTS_PROVIDER: z.string().default("").refine((v) => v.split(",").map((x) => x.trim()).filter(Boolean)
    .every((x) => ["local", "gemini", "azure", "elevenlabs", "browser"].includes(x)), "TTS_PROVIDER : local | gemini | azure | elevenlabs | browser"),
  AZURE_SPEECH_KEY: z.string().default(""), AZURE_SPEECH_REGION: z.string().default(""),
  AZURE_TTS_VOICE: z.string().default("ar-TN-HediNeural"),
  LOCAL_TTS_URL: z.string().default(""), LOCAL_TTS_MODEL: z.string().default("facebook/mms-tts-ara"), LOCAL_TTS_KEY: z.string().default(""),
  // Liste séparée par des virgules : essayés dans l'ordre, un modèle à court de quota est sauté.
  GEMINI_TTS_MODEL: z.string().default(DEFAULT_GEMINI_TTS_MODELS.join(",")),
  GEMINI_TTS_VOICE: z.string().default("Puck"),
  // Consigne de style lue par le modèle de voix : vide (recommandé), car elle est prononcée à voix haute.
  GEMINI_TTS_STYLE: z.string().default(""),
  // Mot déclencheur des commandes parlées : « on » (premier mot = Credo) ou « off » (tout enregistrement est une commande).
  WAKE_WORD: z.enum(["on", "off"]).default("on"),
  // Voix : une requête par phrase (démarre plus tôt, consomme plus) ou une par réponse. auto = par phrase sauf avec Gemini (quota gratuit).
  TTS_STREAM: z.enum(["auto", "on", "off"]).default("auto"),
  // Vérification de la voix (qui parle) avant toute transcription ou IA. « on » toujours en mode backend ;
  // « off » n'est accepté qu'en démo autonome (sans comptes, donc sans empreinte vocale).
  SPEAKER_CHECK: z.enum(["on", "off"]).default("on"),
  MAX_VOICE_TRANSFER_MILLIMES: z.coerce.number().int().default(500_000),
  FEEDBACK_LOG_PATH: z.string().default(""),
}).superRefine((e, ctx) => {
  const secret = e.CREDO_BACKEND_URL ? e.VOICE_SERVICE_SECRET : e.SESSION_SECRET;
  if (secret.length < 32)
    ctx.addIssue({ code: "custom", message: e.CREDO_BACKEND_URL ? "VOICE_SERVICE_SECRET : 32 caractères minimum (le même que dans server/.env)" : "SESSION_SECRET : 32 caractères minimum" });
}).parse(process.env);
const backendMode = env.CREDO_BACKEND_URL !== "";
const sessionSecret = backendMode ? env.VOICE_SERVICE_SECRET : env.SESSION_SECRET;

const resolved = resolveLlm(env);
if (!resolved) throw new Error("Aucune clé LLM : renseignez GEMINI_API_KEY (ou ANTHROPIC_API_KEY) dans api/.env");
const { llm, provider: llmProvider, model: llmModel } = resolved;

if (env.NODE_ENV === "production" && !backendMode)
  throw new Error("Production : renseignez CREDO_BACKEND_URL (données du backend) ou branchez PgRepo + WebAuthn. Voir README.");

// La voix de l'utilisateur est vérifiée par le backend (qui détient l'empreinte chiffrée) avant toute transcription.
// Pas de backend : rien à comparer, donc tout enregistrement est refusé, sauf SPEAKER_CHECK=off explicite (démo seulement).
if (env.SPEAKER_CHECK === "off" && (backendMode || env.NODE_ENV === "production"))
  throw new Error("SPEAKER_CHECK=off est interdit avec un backend ou en production : la voix doit être vérifiée.");
const speaker: SpeakerGate | null = backendMode
  ? new DjangoSpeakerGate(env.CREDO_BACKEND_URL, env.VOICE_SERVICE_SECRET)
  : env.SPEAKER_CHECK === "off" ? null : new NoSpeakerService();
if (speaker === null) console.warn("ATTENTION : SPEAKER_CHECK=off, la voix n'est PAS vérifiée (démo autonome).");

/** Mode backend : ce service ne confirme rien. La confirmation se fait dans l'application, sur le backend. */
const noDeviceAuth: DeviceAuth = { verify: async () => false };

// ---- DONNÉES DE DÉMO (DEV UNIQUEMENT, mode autonome) ----
const repo: Repo = backendMode ? new DjangoRepo(env.CREDO_BACKEND_URL, env.VOICE_SERVICE_SECRET) : new MemoryRepo();
if (repo instanceof MemoryRepo) {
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
}

const ttsOrder = env.TTS_PROVIDER
  ? env.TTS_PROVIDER.split(",").map((x) => x.trim()).filter(Boolean)
  // La voix tunisienne d'Azure (vrai accent de Tunisie) passe avant Gemini quand sa clé est présente.
  : env.AZURE_SPEECH_KEY && env.AZURE_SPEECH_REGION ? ["azure", "gemini"] : ["gemini", "azure"];
const ttsChain: { label: string; p: TtsProvider }[] = [];
for (const name of ttsOrder.includes("browser") ? [] : ttsOrder) {
  if (name === "elevenlabs" && env.ELEVENLABS_API_KEY && env.ELEVENLABS_VOICE_ID)
    ttsChain.push({ label: "elevenlabs", p: new ElevenLabsTts(env.ELEVENLABS_API_KEY, env.ELEVENLABS_VOICE_ID, env.ELEVENLABS_MODEL) });
  if (name === "local" && env.LOCAL_TTS_URL)
    ttsChain.push({ label: `local / ${env.LOCAL_TTS_MODEL}`, p: new OpenAICompatibleTts(env.LOCAL_TTS_URL, env.LOCAL_TTS_MODEL, "default", env.LOCAL_TTS_KEY) });
  if (name === "azure" && env.AZURE_SPEECH_KEY && env.AZURE_SPEECH_REGION)
    ttsChain.push({ label: `azure / ${env.AZURE_TTS_VOICE}`, p: new AzureTts(env.AZURE_SPEECH_KEY, env.AZURE_SPEECH_REGION, env.AZURE_TTS_VOICE) });
  if (name === "gemini" && env.GEMINI_API_KEY)
    ttsChain.push({ label: "gemini", p: new GeminiTts(env.GEMINI_API_KEY, env.GEMINI_TTS_MODEL, env.GEMINI_TTS_VOICE, env.GEMINI_TTS_STYLE) });
}
const tts: TtsProvider | null = ttsChain.length === 0 ? null : ttsChain.length === 1 ? ttsChain[0]!.p : new FallbackTts(ttsChain.map((x) => x.p));
const ttsLabel = ttsChain.length ? ttsChain.map((x) => x.label).join(" -> ") : "navigateur";
const stt: SttProvider[] = [new OpenAICompatibleStt("primary", env.STT_PRIMARY_URL, env.STT_PRIMARY_KEY, env.STT_PRIMARY_MODEL)];
if (env.STT_SECONDARY_URL && env.STT_SECONDARY_MODEL)
  stt.push(new OpenAICompatibleStt("secondary", env.STT_SECONDARY_URL, env.STT_SECONDARY_KEY, env.STT_SECONDARY_MODEL));
if (env.STT_TERTIARY_URL && env.STT_TERTIARY_MODEL)
  stt.push(new OpenAICompatibleStt("tertiary", env.STT_TERTIARY_URL, env.STT_TERTIARY_KEY, env.STT_TERTIARY_MODEL));

if (env.GEMINI_API_KEY && env.STT_ENGINE === "auto")
  stt.splice(0, stt.length, new FallbackStt([new GeminiStt(env.GEMINI_API_KEY, env.GEMINI_STT_MODEL), ...stt]));

const app = await buildApp({
  repo, sessionSecret, deviceAuth: backendMode ? noDeviceAuth : new DevPinDeviceAuth(env.DEV_CONFIRM_PIN),
  ...(backendMode ? {} : {
    devLoginUsers: ["u_demo", "c_yassine"], // c_yassine = session ENFANT de démonstration
    webRoot: fileURLToPath(new URL("../../web/", import.meta.url)),
  }),
  ...(backendMode ? { internalSpeech: { secret: env.VOICE_SERVICE_SECRET, tts } } : {}),
  ...(env.FEEDBACK_LOG_PATH ? { onFeedback: async (e) => { await appendFile(env.FEEDBACK_LOG_PATH, JSON.stringify(e) + "\n", "utf8"); } } : {}),
  voice: {
    speaker,
    stt,
    tts,
    partialStt: env.STT_PARTIAL_URL && env.STT_PARTIAL_MODEL
      ? new OpenAICompatibleStt("partial", env.STT_PARTIAL_URL, env.STT_PARTIAL_KEY, env.STT_PARTIAL_MODEL) : null,
    maxPartialsPerMin: env.STT_PARTIALS_PER_MIN,
    wake: env.WAKE_WORD === "on",
    streamTts: env.TTS_STREAM === "on" || (env.TTS_STREAM === "auto" && !ttsChain.some((x) => x.label === "gemini")),
    orchestrator: new Orchestrator(llm, repo,
      { maxVoiceTransferMillimes: env.MAX_VOICE_TRANSFER_MILLIMES }),
    sttMinConfidence: env.STT_MIN_CONFIDENCE, maxAudioBytes: 32_000 * 30, maxUtterancesPerMin: 20,
  },
});
await app.listen({ port: env.PORT, host: env.HOST });
console.log(`CreDo voice (${backendMode ? `backend ${env.CREDO_BACKEND_URL}` : "DEV autonome"}) : http://${env.HOST}:${env.PORT}  (LLM : ${llmProvider} / ${llmModel} ; écoute : ${stt[0]!.name} ; voix : ${ttsLabel})`);
