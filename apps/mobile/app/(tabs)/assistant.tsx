import { router, useFocusEffect } from "expo-router";
import * as Linking from "expo-linking";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FlatList, Keyboard, KeyboardAvoidingView, Platform, Pressable, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { api, ApiError, errorText } from "@/api/client";
import { useAssistantStatus, useFamily, useRefreshAll } from "@/api/queries";
import type { AssistantReply, ConfirmResult, HistoryRow, Language, Proposal } from "@/api/types";
import { Composer, ComposerHandle } from "@/features/assistant/Composer";
import { FeedbackSheet, FeedbackTarget } from "@/features/assistant/FeedbackSheet";
import { isRightToLeft, Item, Message, Suggestions } from "@/features/assistant/Message";
import { useAvatarSpeech } from "@/features/assistant/useAvatarSpeech";
import { useRecorder } from "@/features/assistant/useRecorder";
import { useVoiceService } from "@/features/assistant/useVoiceService";
import { ERROR_TEXT, SCREEN_ROUTES, type ServerMessage } from "@/features/assistant/voiceProtocol";
import { isVoiceError, voiceErrorText } from "@/features/voiceid/messages";
import { AvatarStage } from "@/features/avatar/AvatarStage";
import type { StageEvent, StageHandle } from "@/features/avatar/stageTypes";
import { useSnapshot } from "@/features/avatar/useSnapshot";
import { useOptionalTour } from "@/features/tour/TourContext";
import { useMe, useSession } from "@/session/SessionContext";
import { Banner, Button, DemoBanner, Mute, Sheet, Toggle, Txt } from "@/ui/components";
import { brand, radius, useTheme } from "@/ui/theme";

const EXAMPLES: Record<Language, string[]> = {
  fr: ["Quel est mon solde ?", "Combien j’ai dépensé ce mois ?", "Quelles factures à payer ?", "Donne-moi un conseil"],
  aeb: ["قداش عندي؟", "قداش صرفت هالشهر؟", "شنوة الفواتير؟", "كيفاش نوفر؟"],
  ar: ["كم رصيدي؟", "كم صرفت هذا الشهر؟", "ما هي الفواتير؟", "انصحني"],
  en: ["What is my balance?", "How much did I spend this month?", "What bills are coming up?", "Give me a tip"],
};
const NO_WAIT_MS = 45_000;
/** A reply of the voice service, shaped like a backend reply so that the same message components show it. */
const voiceReply = (key: string, text: string, proposal: Proposal | null): AssistantReply =>
  ({ message_id: key, tool: "voice", engine: "llm", degraded: false, language: "aeb", text, sources: [], proposal, suggestions: [] });
type Turn = { proposal?: Proposal; spoken?: string; ttsFailed?: boolean; gotAudio?: boolean; itemKey?: string };
const Stage = React.memo(AvatarStage);

function useKeyboardOpen() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const show = Keyboard.addListener(Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow", () => setOpen(true));
    const hide = Keyboard.addListener(Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide", () => setOpen(false));
    return () => { show.remove(); hide.remove(); };
  }, []);
  return open;
}

export default function Assistant() {
  const me = useMe();
  const theme = useTheme();
  const { reload } = useSession();
  const refresh = useRefreshAll();
  const status = useAssistantStatus();
  const family = useFamily();
  const typing = useKeyboardOpen();
  const stage = useRef<StageHandle>(null);
  const tour = useOptionalTour();
  const tourRef = useRef(tour);
  tourRef.current = tour;
  const list = useRef<React.ComponentRef<typeof FlatList<Item>>>(null);
  const composer = useRef<ComposerHandle>(null);
  // The assistant answers in Tunisian Derja; examples and the simplified typed mode follow the account language.
  const language = (me.language ?? "fr") as Language;
  const [items, setItems] = useState<Item[]>([]);
  const [busy, setBusy] = useState<"thinking" | "transcribing" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [speakAnswers, setSpeakAnswers] = useState(true);
  const [settings, setSettings] = useState(false);
  const [askVoiceConsent, setAskVoiceConsent] = useState(false);
  // The microphone question: "ask" explains, then shows the system's question; "blocked" sends to Settings.
  const [micSheet, setMicSheet] = useState<"ask" | "blocked" | null>(null);
  const [askOnlineConsent, setAskOnlineConsent] = useState(false);
  const [simplified, setSimplified] = useState(false);
  const [feedback, setFeedback] = useState<FeedbackTarget | null>(null);
  const voice = useAvatarSpeech(stage);
  const turns = useRef(new Map<number, Turn>());
  const awaiting = useRef<string | null>(null); // the placeholder of a recording being transcribed
  const fromService = useRef(new Set<string>()); // proposals prepared by the voice service
  const watchdog = useRef<ReturnType<typeof setTimeout> | null>(null);
  const speakRef = useRef(true);
  const done = useCallback(() => { void reload(); void refresh(); }, [reload, refresh]);
  const snapshot = useSnapshot(stage, me.avatar, done);

  const turn = (n: number): Turn => { let t = turns.current.get(n); if (!t) turns.current.set(n, (t = {})); return t; };
  const settle = useCallback(() => {
    if (watchdog.current) clearTimeout(watchdog.current);
    watchdog.current = null;
    setBusy(null);
  }, []);
  const waitForService = useCallback((kind: "thinking" | "transcribing") => {
    setBusy(kind);
    if (watchdog.current) clearTimeout(watchdog.current);
    watchdog.current = setTimeout(() => { setBusy(null); setError("Le service vocal ne répond pas. Réessayez ou écrivez."); }, NO_WAIT_MS);
  }, []);

  const addAssistant = useCallback((n: number, text: string, spoken: string) => {
    const t = turn(n);
    const key = `a${n}-${items.length}-${Date.now()}`;
    t.itemKey = key; t.spoken = spoken;
    if (t.proposal) fromService.current.add(t.proposal.id);
    setItems((now) => [...now, { key, role: "assistant", text, language: "aeb", reply: voiceReply(key, text, t.proposal ?? null) }]);
    // No server audio for this turn: the phone's own voice reads it.
    if (speakRef.current && (t.ttsFailed || (!t.gotAudio && !voice.usable()))) voice.speakWithSystemVoice(spoken);
  }, [items.length, voice]);

  const onServer = useCallback((m: ServerMessage) => {
    switch (m.type) {
      case "state":
        if (m.state === "IDLE") settle();
        break;
      case "transcript":
        if (awaiting.current) {
          const key = awaiting.current;
          awaiting.current = null;
          setItems((now) => now.map((i) => (i.key === key ? { ...i, text: m.text, pending: false } : i)));
          setBusy("thinking");
        }
        break;
      case "audio":
        turn(m.turn).gotAudio = true;
        if (speakRef.current && !voice.enqueue(m.data)) turn(m.turn).gotAudio = false;
        break;
      case "wake_missing":
        // Spoken commands start with « Credo »: without it nothing was done, and the user is told why.
        setError(`Commencez par dire « Credo », puis votre demande. J’ai entendu : « ${m.text} ».`);
        break;
      case "tts_failed": {
        const t = turn(m.turn);
        t.ttsFailed = true;
        if (t.itemKey && t.spoken && speakRef.current) voice.speakWithSystemVoice(t.spoken);
        break;
      }
      case "assistant_text":
        addAssistant(m.turn, m.text, m.spoken);
        break;
      case "ui_action":
        if (m.action.type === "confirmation" && m.action.operation.proposal) {
          const proposal = m.action.operation.proposal;
          const t = turn(m.turn);
          t.proposal = proposal;
          fromService.current.add(proposal.id);
          if (t.itemKey) setItems((now) => now.map((i) => (i.key === t.itemKey && i.reply ? { ...i, reply: { ...i.reply, proposal } } : i)));
        } else if (m.action.type === "navigate") {
          const route = SCREEN_ROUTES[m.action.screen];
          if (route) router.push(route as never);
        } else if (m.action.type === "cancelled") {
          setItems((now) => now.map((i) => (i.reply?.proposal ? { ...i, reply: { ...i.reply, proposal: null } } : i)));
        }
        break;
      case "error":
        settle();
        if (awaiting.current) { const key = awaiting.current; awaiting.current = null; setItems((now) => now.filter((i) => i.key !== key)); }
        // A voice that is not the owner's, or no voice enrolled yet: nothing was understood or done on the server.
        setError(voiceErrorText(m.code, me.language) ?? ERROR_TEXT[m.code] ?? "Le service vocal a signalé une erreur. Réessayez.");
        if (m.code === "voice_enrollment_required") router.push("/voice-id" as never);
        break;
      default:
        break;
    }
  }, [addAssistant, settle, voice, me.language]);
  const service = useVoiceService(onServer);

  /** Why the voice service could not be used, in words; the typed simplified mode takes over. */
  const serviceDown = useCallback((e: unknown) => {
    if (e instanceof ApiError && e.code === "consent_required") { setAskOnlineConsent(true); return "consent"; }
    return "down";
  }, []);

  const onAudio = useCallback(async (audio: string, mime: string) => {
    setError(null);
    const key = `m${Date.now()}`;
    awaiting.current = key;
    setItems((now) => [...now, { key, role: "user", text: "🎤 …", language: "aeb", pending: true }]);
    waitForService("transcribing");
    try {
      await service.sendAudio(audio, mime);
    } catch (e) {
      awaiting.current = null;
      setItems((now) => now.filter((i) => i.key !== key));
      settle();
      if (serviceDown(e) === "down") setError("Le service vocal n’est pas joignable. Vous pouvez écrire votre demande.");
    }
  }, [service, settle, waitForService, serviceDown]);
  const recorder = useRecorder(onAudio);

  useEffect(() => {
    void api.get<{ results: HistoryRow[] }>("/assistant/history")
      .then((r) => setItems((now) => (now.length ? now : r.results.slice(-16).map((m) => ({ key: m.id, role: m.role, text: m.text, language: m.language })))))
      .catch(() => {});
  }, []);

  // The face shows what is really happening: never "listening" while it speaks.
  const mood = recorder.recording ? "listening" : busy ? "thinking" : "idle";
  useEffect(() => {
    if (voice.phase === "idle") stage.current?.post({ type: "state", state: mood });
  }, [mood, voice.phase]);

  // The 3D view only works while this screen is shown: elsewhere it is silent and paused.
  // Read through a ref: this effect must run only when the screen gains or loses focus, never on a re-render
  // (a re-run would close the connection to the voice service in the middle of a turn).
  const leaving = useRef({ voice, service, recorder });
  leaving.current = { voice, service, recorder };
  useFocusEffect(useCallback(() => {
    stage.current?.post({ type: "resume" });
    return () => {
      const { voice: v, service: s, recorder: r } = leaving.current;
      v.stop(); s.interrupt(); s.close();
      void r.stop(false).catch(() => {});
      stage.current?.post({ type: "pause" });
    };
  }, []));

  const onStageEvent = useCallback((event: StageEvent) => { voice.onStageEvent(event); snapshot.onEvent(event); }, [voice.onStageEvent, snapshot.onEvent]);

  async function send(message: string) {
    const clean = message.trim();
    if (!clean || busy) return;
    stopSpeaking();
    setError(null);
    const mine = `u${Date.now()}`;
    setItems((now) => [...now, { key: mine, role: "user", text: clean, language, pending: true }]);
    waitForService("thinking");
    try {
      await service.sendText(clean);
      setItems((now) => now.map((i) => (i.key === mine ? { ...i, pending: false } : i)));
      setSimplified(false);
      tourRef.current?.noteAsked(); // the guided tour counts a question really sent as a task done
    } catch (e) {
      // The voice service is off or unreachable: the typed message goes to the simplified assistant of the backend.
      if (serviceDown(e) === "consent") { setItems((now) => now.filter((i) => i.key !== mine)); settle(); composer.current?.setText(clean); return; }
      await sendToBackend(clean, mine);
    }
  }

  async function sendToBackend(clean: string, mine: string) {
    try {
      const reply = await api.post<AssistantReply>("/assistant/messages", { text: clean, language }, { timeoutMs: 60_000 });
      setSimplified(true);
      setItems((now) => [...now.map((i) => (i.key === mine ? { ...i, pending: false } : i)),
        { key: reply.message_id, role: "assistant", text: reply.text, language: reply.language, reply }]);
      tourRef.current?.noteAsked();
    } catch (e) {
      setItems((now) => now.filter((i) => i.key !== mine));
      setError(errorText(e));
      composer.current?.setText(clean);
      tourRef.current?.noteAskFailed();
    } finally {
      settle();
    }
  }

  function stopSpeaking() {
    voice.stop();
    service.interrupt();
  }

  async function microphone() {
    setError(null);
    try {
      if (recorder.recording) return await recorder.stop();
      // A greyed-out microphone that does nothing looks broken: say why.
      if (status.data?.voice_service === false) return setError("Le service vocal n’est pas démarré sur ce serveur : lancez scripts/serve.py (clé Gemini dans api/.env). Vous pouvez écrire votre demande.");
      // The assistant only answers its owner's voice: no voice enrolled yet, no microphone (the server enforces it too).
      if (!me.voice_enrolled) { setError(voiceErrorText("voice_enrollment_required", me.language) ?? null); return router.push("/voice-id" as never); }
      stopSpeaking(); // speaking to the avatar interrupts it
      Keyboard.dismiss();
      const consents = await api.get<{ results: { purpose: string; granted: boolean }[] }>("/consents");
      if (!consents.results.find((c) => c.purpose === "voice_processing")?.granted) return setAskVoiceConsent(true);
      // The phone's microphone question is always put to the user before the first recording, never skipped or hidden.
      const mic = await recorder.permission();
      if (mic !== "granted") return setMicSheet(mic);
      await recorder.start();
    } catch (e) {
      setError(errorText(e));
    }
  }

  // Stable callbacks, so that messages and the input line are not redrawn on every change.
  const latest = useRef({ send, microphone, speakAnswers, language });
  latest.current = { send, microphone, speakAnswers, language };
  speakRef.current = speakAnswers;
  const onSend = useCallback((text: string) => void latest.current.send(text), []);
  // « Découvrir CreDo » can hand the assistant an example question: it is sent as soon as this screen is shown.
  const pendingAsk = tour?.pendingAsk?.id;
  useEffect(() => {
    if (pendingAsk === undefined) return;
    const question = tourRef.current?.takeAsk();
    if (question) void latest.current.send(question);
  }, [pendingAsk]);
  const onMic = useCallback(() => void latest.current.microphone(), []);
  const onReport = useCallback((item: Item) => setFeedback({ kind: "answer", ...(item.reply?.tool === "voice" ? {} : { messageId: item.reply?.message_id }), language: item.language }), []);
  const onConfirmed = useCallback((result: ConfirmResult, proposalId: string) => {
    void refresh();
    // Only a real, finished operation is announced (never one waiting for a parent's approval).
    if (latest.current.speakAnswers && result.status !== "needs_approval" && fromService.current.has(proposalId))
      void service.announceConfirmed(proposalId).catch(() => {});
  }, [refresh, service.announceConfirmed]);
  const lastKey = items.at(-1)?.key;
  const renderItem = useCallback(({ item }: { item: Item }) => (
    <Message item={item} last={item.key === lastKey} onSuggest={onSend} onReport={onReport} onConfirmed={onConfirmed} onCancelled={stopSpeaking} />
  ), [lastKey, onSend, onReport, onConfirmed]);

  const examples = useMemo(() => {
    const teen = me.role === "parent" ? family.data?.members.find((m) => m.role === "teen")?.display_name : undefined;
    return teen ? [...EXAMPLES[language].slice(0, 3), language === "fr" ? `Envoie 10 dinars à ${teen}` : language === "en" ? `Send 10 dinars to ${teen}` : language === "ar" ? `أرسل 10 دنانير إلى ${teen}` : `ابعث 10 دنانير لـ ${teen}`] : EXAMPLES[language];
  }, [family.data, language, me.role]);

  const voiceServiceOn = status.data?.voice_service !== false;
  const engine = status.data?.assistant;
  const state = recorder.recording ? "Je vous écoute" : busy === "transcribing" ? "Je transcris…" : busy ? "Je réfléchis…" : voice.phase === "preparing" ? "Je prépare ma voix…" : voice.phase === "speaking" ? "Je parle" : "Prêt";

  return (
    <SafeAreaView edges={["top", "left", "right"]} style={{ flex: 1, backgroundColor: theme.bg }}>
      <DemoBanner />
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <View style={{ flex: 1, width: "100%", maxWidth: 520, alignSelf: "center", paddingHorizontal: 12 }}>
          <View style={{ marginTop: 6 }}>
            <Stage ref={stage} appearance={me.avatar!} height={typing ? 110 : 200} onEvent={onStageEvent} />
            <View pointerEvents="none" style={{ position: "absolute", left: 10, top: 10, backgroundColor: "rgba(7,24,43,0.75)", borderRadius: radius.pill, paddingHorizontal: 12, paddingVertical: 4 }}>
              <Txt size={12} weight="semi" color={brand.white}>{state}</Txt>
            </View>
            <Pressable onPress={() => setSettings(true)} accessibilityRole="button" accessibilityLabel="Réglages de l’assistant" hitSlop={6}
              style={{ position: "absolute", right: 10, top: 10, backgroundColor: "rgba(7,24,43,0.75)", borderRadius: radius.pill, paddingHorizontal: 12, paddingVertical: 6 }}>
              <Txt size={12} weight="bold" color={brand.white}>{speakAnswers ? "Voix" : "Texte"} ▾</Txt>
            </Pressable>
            <View style={{ position: "absolute", right: 10, bottom: 10 }}>
              {voice.phase !== "idle"
                && <Button label="Silence" icon="x" variant="light" small onPress={stopSpeaking} />}
            </View>
          </View>
          {simplified && <Mute size={12} style={{ marginTop: 4 }}>Service vocal indisponible : mode simplifié (texte seulement).</Mute>}
          {voice.note && /Touchez|pas disponible|n’a pas pu|Voix du téléphone/.test(voice.note) && <Mute size={12} style={{ marginTop: 4 }}>{voice.note}</Mute>}

          <FlatList ref={list} data={items} keyExtractor={(item) => item.key} renderItem={renderItem} style={{ flex: 1, marginTop: 8 }}
            keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
            onContentSizeChange={() => list.current?.scrollToEnd({ animated: false })} onLayout={() => list.current?.scrollToEnd({ animated: false })}
            ListEmptyComponent={(
              <View>
                <Txt size={17} weight="bold">Bonjour {me.display_name}</Txt>
                <Mute style={{ marginBottom: 10 }}>Touchez un exemple, écrivez ou parlez : à la voix, commencez toujours par « Credo » (par exemple « Credo, 9addech 3andi flous ? »). Rien ne bouge sans votre confirmation.</Mute>
                <Suggestions options={examples} onPick={onSend} />
                {engine && !engine.available && <Mute size={11.5}>Mode simplifié : je comprends des demandes précises sur votre argent, pas une conversation libre.</Mute>}
              </View>
            )}
            ListFooterComponent={busy === "thinking" ? <Mute style={{ marginBottom: 8 }}>CreDo réfléchit…</Mute> : undefined} />

          {error && <Banner tone="err">{error}</Banner>}
          <Composer ref={composer} onSend={onSend} onMic={onMic} recording={recorder.recording} busy={!!busy}
            voiceAvailable={voiceServiceOn} checking={false} rightToLeft={isRightToLeft(language)} />
        </View>
      </KeyboardAvoidingView>

      <Sheet visible={settings} title="Réglages de l’assistant" onClose={() => setSettings(false)}>
        <Toggle label="Lire les réponses à voix haute" value={speakAnswers} onChange={(on) => { if (!on) stopSpeaking(); setSpeakAnswers(on); }} />
        {!voiceServiceOn && <Mute>Le service vocal n’est pas configuré sur ce serveur : vous pouvez seulement écrire (mode simplifié).</Mute>}
        <Mute style={{ marginVertical: 8 }}>
          CreDo vous répond en derja tunisienne, à l’écran en lettres latines (arabizi) et à la voix. Les lèvres sont calculées depuis le son par un modèle entraîné sur l’anglais : elles restent approximatives.
        </Mute>
        {engine?.consent_needed && (
          <>
            <Mute style={{ marginBottom: 6 }}>Le serveur propose un modèle de langue en ligne pour mieux comprendre. Vos messages écrits ou transcrits lui seraient envoyés, jamais vos soldes.</Mute>
            <Button label="J’active l’assistant en ligne" variant="soft" onPress={() => void api.post("/consents", { purpose: "assistant_cloud" }).then(done).catch((e) => setError(errorText(e)))} style={{ marginBottom: 8 }} />
          </>
        )}
        <Button label="Effacer la conversation" variant="outline" onPress={() => void api.delete("/assistant/history").then(() => { stopSpeaking(); setItems([]); setSettings(false); }).catch((e) => setError(errorText(e)))} />
      </Sheet>
      <Sheet visible={micSheet === "ask"} title="Autoriser le micro" onClose={() => setMicSheet(null)}>
        <Mute style={{ marginBottom: 12 }}>CreDo a besoin du micro pour entendre votre demande. Il n’enregistre que lorsque vous appuyez sur le bouton micro, et seulement le temps de votre phrase. Dites « Credo » en premier, puis votre demande. Votre téléphone va vous demander la permission : choisissez « Autoriser ».</Mute>
        <Button label="Autoriser le micro" icon="mic" onPress={() => void recorder.askPermission().then(async (state) => {
          if (state === "granted") { setMicSheet(null); await recorder.start(); } else setMicSheet(state === "blocked" ? "blocked" : "ask");
        }).catch((e) => { setMicSheet(null); setError(errorText(e)); })} style={{ marginBottom: 8 }} />
        <Button label="Je préfère écrire" variant="outline" onPress={() => setMicSheet(null)} />
      </Sheet>
      <Sheet visible={micSheet === "blocked"} title="Le micro est bloqué" onClose={() => setMicSheet(null)}>
        <Mute style={{ marginBottom: 12 }}>Vous avez refusé l’accès au micro : le téléphone ne pose plus la question. Ouvrez les réglages de CreDo (ou d’Expo Go), activez « Micro », puis revenez ici et appuyez de nouveau sur le micro.</Mute>
        <Button label="Ouvrir les réglages" icon="gear" onPress={() => { void Linking.openSettings(); setMicSheet(null); }} style={{ marginBottom: 8 }} />
        <Button label="Je préfère écrire" variant="outline" onPress={() => setMicSheet(null)} />
      </Sheet>
      <Sheet visible={askVoiceConsent} title="Parler à CreDo" onClose={() => setAskVoiceConsent(false)}>
        <Mute style={{ marginBottom: 12 }}>L’enregistrement est envoyé au serveur CreDo, transcrit puis effacé. Il n’est ni conservé ni utilisé pour entraîner un modèle. Si le serveur est configuré avec un service externe, ce service le reçoit aussi. Vous pouvez retirer cet accord à tout moment.</Mute>
        <Button label="J’accepte" onPress={() => void api.post("/consents", { purpose: "voice_processing" }).then(async () => {
          setAskVoiceConsent(false);
          // Straight on to the microphone question, so that one tap on the microphone never ends in a silent dead end.
          const mic = await recorder.permission();
          if (mic === "granted") await recorder.start(); else setMicSheet(mic);
        }).catch((e) => setError(errorText(e)))} style={{ marginBottom: 8 }} />
        <Button label="Je préfère écrire" variant="outline" onPress={() => setAskVoiceConsent(false)} />
      </Sheet>
      <Sheet visible={askOnlineConsent} title="L’assistant en ligne" onClose={() => setAskOnlineConsent(false)}>
        <Mute style={{ marginBottom: 12 }}>Pour comprendre ce que vous dites, CreDo envoie vos messages (écrits ou transcrits) à un modèle de langage en ligne. Il ne reçoit jamais vos soldes : ils sont lus par le serveur CreDo. Rien ne bouge sans votre confirmation. Vous pouvez retirer cet accord à tout moment.</Mute>
        <Button label="J’accepte" onPress={() => void api.post("/consents", { purpose: "assistant_cloud" }).then(() => { setAskOnlineConsent(false); done(); }).catch((e) => setError(errorText(e)))} style={{ marginBottom: 8 }} />
        <Button label="Je préfère le mode simplifié" variant="outline" onPress={() => setAskOnlineConsent(false)} />
      </Sheet>
      <FeedbackSheet target={feedback} onClose={() => setFeedback(null)} />
    </SafeAreaView>
  );
}
