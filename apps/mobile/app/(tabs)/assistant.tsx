import { useFocusEffect } from "expo-router";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FlatList, Keyboard, KeyboardAvoidingView, Platform, Pressable, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { api, ApiError, errorText } from "@/api/client";
import { useAssistantStatus, useFamily, useRefreshAll } from "@/api/queries";
import type { AssistantReply, ConfirmResult, HistoryRow, Language, Transcription } from "@/api/types";
import { Composer, ComposerHandle } from "@/features/assistant/Composer";
import { FeedbackSheet, FeedbackTarget } from "@/features/assistant/FeedbackSheet";
import { isRightToLeft, Item, Message, Suggestions } from "@/features/assistant/Message";
import { useAvatarVoice } from "@/features/assistant/useAvatarVoice";
import { useRecorder } from "@/features/assistant/useRecorder";
import { AvatarStage } from "@/features/avatar/AvatarStage";
import type { StageEvent, StageHandle } from "@/features/avatar/stageTypes";
import { useSnapshot } from "@/features/avatar/useSnapshot";
import { useMe, useSession } from "@/session/SessionContext";
import { Banner, Button, Chips, DemoBanner, Mute, Row, Sheet, Toggle, Txt } from "@/ui/components";
import { brand, radius, useTheme } from "@/ui/theme";

const LANGUAGES: { value: Language; label: string; short: string }[] = [
  { value: "fr", label: "Français", short: "FR" }, { value: "aeb", label: "Derja (bêta)", short: "Derja" },
  { value: "ar", label: "العربية", short: "AR" }, { value: "en", label: "English", short: "EN" },
];
const EXAMPLES: Record<Language, string[]> = {
  fr: ["Quel est mon solde ?", "Combien j’ai dépensé ce mois ?", "Quelles factures à payer ?", "Donne-moi un conseil"],
  aeb: ["قداش عندي؟", "قداش صرفت هالشهر؟", "شنوة الفواتير؟", "كيفاش نوفر؟"],
  ar: ["كم رصيدي؟", "كم صرفت هذا الشهر؟", "ما هي الفواتير؟", "انصحني"],
  en: ["What is my balance?", "How much did I spend this month?", "What bills are coming up?", "Give me a tip"],
};
const BAND: Record<Transcription["band"], string> = {
  high: "Relisez la transcription, corrigez si besoin, puis envoyez.",
  review: "Vérifiez la transcription, surtout les montants et les noms, puis envoyez.",
  reject: "Je ne suis pas sûr d’avoir compris. Corrigez ou réécrivez.",
};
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
  const list = useRef<React.ComponentRef<typeof FlatList<Item>>>(null);
  const composer = useRef<ComposerHandle>(null);
  const [language, setLanguage] = useState<Language>(me.language ?? "fr");
  const [items, setItems] = useState<Item[]>([]);
  const [heard, setHeard] = useState<Transcription | null>(null);
  const [busy, setBusy] = useState<"thinking" | "transcribing" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [speakAnswers, setSpeakAnswers] = useState(true);
  const [settings, setSettings] = useState(false);
  const [askVoiceConsent, setAskVoiceConsent] = useState(false);
  const [feedback, setFeedback] = useState<FeedbackTarget | null>(null);
  const voice = useAvatarVoice(stage);
  const done = useCallback(() => { void reload(); void refresh(); }, [reload, refresh]);
  const snapshot = useSnapshot(stage, me.avatar, done);

  const onAudio = useCallback(async (audio: string) => {
    setBusy("transcribing");
    setError(null);
    try {
      const result = await api.post<Transcription>("/voice/transcriptions", { audio, language }, { timeoutMs: 90_000 });
      setHeard(result);
      composer.current?.setText(result.text);
      if (!result.text) setError("Je n’ai rien entendu. Réessayez ou écrivez.");
    } catch (e) {
      if (e instanceof ApiError && e.code === "consent_required") setAskVoiceConsent(true);
      else setError(errorText(e));
    } finally {
      setBusy(null);
    }
  }, [language]);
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
  useFocusEffect(useCallback(() => {
    stage.current?.post({ type: "resume" });
    return () => { voice.stop(); void recorder.stop(false).catch(() => {}); stage.current?.post({ type: "pause" }); };
  }, [voice.stop, recorder.stop]));

  const onStageEvent = useCallback((event: StageEvent) => { voice.onStageEvent(event); snapshot.onEvent(event); }, [voice.onStageEvent, snapshot.onEvent]);

  async function send(message: string) {
    const clean = message.trim();
    if (!clean || busy) return;
    voice.stop();
    setError(null);
    const dictated = heard;
    setHeard(null);
    setBusy("thinking");
    const mine = `u${Date.now()}`;
    setItems((now) => [...now, { key: mine, role: "user", text: clean, language, pending: true }]);
    try {
      const reply = await api.post<AssistantReply>("/assistant/messages",
        { text: clean, language, source: dictated ? "voice" : "text", transcription_id: dictated?.id ?? null }, { timeoutMs: 60_000 });
      setItems((now) => [...now.map((i) => (i.key === mine ? { ...i, pending: false } : i)),
        { key: reply.message_id, role: "assistant", text: reply.text, language: reply.language, reply }]);
      if (speakAnswers) void voice.speak({ language: reply.language, messageId: reply.message_id });
    } catch (e) {
      setItems((now) => now.filter((i) => i.key !== mine));
      setError(errorText(e));
      composer.current?.setText(clean);
      setHeard(dictated);
    } finally {
      setBusy(null);
    }
  }

  async function microphone() {
    setError(null);
    try {
      if (recorder.recording) return await recorder.stop();
      voice.stop(); // speaking to the avatar interrupts it
      Keyboard.dismiss();
      const consents = await api.get<{ results: { purpose: string; granted: boolean }[] }>("/consents");
      if (!consents.results.find((c) => c.purpose === "voice_processing")?.granted) return setAskVoiceConsent(true);
      setHeard(null);
      await recorder.start();
    } catch (e) {
      setError(errorText(e));
    }
  }

  // Stable callbacks, so that messages and the input line are not redrawn on every change.
  const latest = useRef({ send, microphone, speakAnswers, language });
  latest.current = { send, microphone, speakAnswers, language };
  const onSend = useCallback((text: string) => void latest.current.send(text), []);
  const onMic = useCallback(() => void latest.current.microphone(), []);
  const onReport = useCallback((item: Item) => setFeedback({ kind: "answer", messageId: item.reply?.message_id, language: item.language }), []);
  const onConfirmed = useCallback((result: ConfirmResult) => {
    void refresh();
    if (latest.current.speakAnswers) void voice.speak({ language: latest.current.language, messageId: result.message.message_id });
  }, [refresh, voice.speak]);
  const lastKey = items.at(-1)?.key;
  const renderItem = useCallback(({ item }: { item: Item }) => (
    <Message item={item} last={item.key === lastKey} onSuggest={onSend} onReport={onReport} onConfirmed={onConfirmed} onCancelled={voice.stop} />
  ), [lastKey, onSend, onReport, onConfirmed, voice.stop]);

  const examples = useMemo(() => {
    const teen = me.role === "parent" ? family.data?.members.find((m) => m.role === "teen")?.display_name : undefined;
    return teen ? [...EXAMPLES[language].slice(0, 3), language === "fr" ? `Envoie 10 dinars à ${teen}` : language === "en" ? `Send 10 dinars to ${teen}` : language === "ar" ? `أرسل 10 دنانير إلى ${teen}` : `ابعث 10 دنانير لـ ${teen}`] : EXAMPLES[language];
  }, [family.data, language, me.role]);

  const recognition = status.data?.voice[language]?.recognition;
  const engine = status.data?.assistant;
  const state = recorder.recording ? "Je vous écoute" : busy === "transcribing" ? "Je transcris…" : busy ? "Je réfléchis…" : voice.phase === "preparing" ? "Je prépare ma voix…" : voice.phase === "speaking" ? "Je parle" : "Prêt";
  const spoken = [...items].reverse().find((i) => i.reply);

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
              <Txt size={12} weight="bold" color={brand.white}>{LANGUAGES.find((l) => l.value === language)!.short} · {speakAnswers ? "voix" : "texte"} ▾</Txt>
            </Pressable>
            <View style={{ position: "absolute", right: 10, bottom: 10 }}>
              {voice.phase !== "idle"
                ? <Button label="Silence" icon="x" variant="light" small onPress={voice.stop} />
                : spoken && !typing && <Button label="Réécouter" variant="glass" small onPress={() => void voice.speak({ language: spoken.language, messageId: spoken.reply!.message_id })} />}
            </View>
          </View>
          {voice.note && /Touchez|pas disponible|n’a pas pu/.test(voice.note) && <Mute size={12} style={{ marginTop: 4 }}>{voice.note}</Mute>}

          <FlatList ref={list} data={items} keyExtractor={(item) => item.key} renderItem={renderItem} style={{ flex: 1, marginTop: 8 }}
            keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
            onContentSizeChange={() => list.current?.scrollToEnd({ animated: false })} onLayout={() => list.current?.scrollToEnd({ animated: false })}
            ListEmptyComponent={(
              <View>
                <Txt size={17} weight="bold">Bonjour {me.display_name}</Txt>
                <Mute style={{ marginBottom: 10 }}>Touchez un exemple, écrivez ou parlez. Rien ne bouge sans votre confirmation.</Mute>
                <Suggestions options={examples} onPick={onSend} />
                {engine && !engine.available && <Mute size={11.5}>Mode simplifié : je comprends des demandes précises sur votre argent, pas une conversation libre.</Mute>}
              </View>
            )}
            ListFooterComponent={busy === "thinking" ? <Mute style={{ marginBottom: 8 }}>CreDo réfléchit…</Mute> : undefined} />

          {heard && (
            <Row spread style={{ backgroundColor: heard.band === "high" ? theme.tint : theme.warnBg, borderRadius: 14, paddingHorizontal: 12, paddingVertical: 8 }}>
              <Txt size={12} weight="semi" color={heard.band === "high" ? theme.accent : theme.warn} style={{ flex: 1 }}>
                {BAND[heard.band]}{heard.warnings.includes("ambiguous_amount") ? " Montant ambigu." : ""}
              </Txt>
              <Pressable onPress={() => setFeedback({ kind: "transcription", said: heard.text, language })} accessibilityRole="button" hitSlop={8}>
                <Txt size={11.5} weight="bold" color={theme.accent}>Signaler</Txt>
              </Pressable>
              <Pressable onPress={() => { setHeard(null); composer.current?.setText(""); }} accessibilityRole="button" accessibilityLabel="Effacer la transcription" hitSlop={8}>
                <Txt size={14} weight="bold" color={theme.mute}>✕</Txt>
              </Pressable>
            </Row>
          )}
          {error && <Banner tone="err">{error}</Banner>}
          <Composer ref={composer} onSend={onSend} onMic={onMic} recording={recorder.recording} busy={!!busy}
            voiceAvailable={recognition !== null} checking={!!heard} rightToLeft={isRightToLeft(language)} />
        </View>
      </KeyboardAvoidingView>

      <Sheet visible={settings} title="Réglages de l’assistant" onClose={() => setSettings(false)}>
        <Txt size={13} weight="semi">Langue de la voix et des réponses</Txt>
        <Chips value={language} onChange={(v) => { voice.stop(); setLanguage(v); setHeard(null); setSettings(false); }} options={LANGUAGES.map(({ value, label }) => ({ value, label }))} />
        <Toggle label="Lire les réponses à voix haute" value={speakAnswers} onChange={(on) => { if (!on) voice.stop(); setSpeakAnswers(on); }} />
        {recognition === null && <Mute>La reconnaissance vocale n’est pas disponible sur le serveur pour cette langue.</Mute>}
        <Mute style={{ marginVertical: 8 }}>
          Les lèvres sont calculées depuis le son par un modèle entraîné sur l’anglais : elles restent approximatives.
          {language === "aeb" ? " La derja est lue par une voix arabe standard." : ""}
        </Mute>
        {engine?.consent_needed && (
          <>
            <Mute style={{ marginBottom: 6 }}>Le serveur propose un modèle de langue en ligne pour mieux comprendre. Vos messages écrits ou transcrits lui seraient envoyés, jamais vos soldes.</Mute>
            <Button label="J’active l’assistant en ligne" variant="soft" onPress={() => void api.post("/consents", { purpose: "assistant_cloud" }).then(done).catch((e) => setError(errorText(e)))} style={{ marginBottom: 8 }} />
          </>
        )}
        <Button label="Effacer la conversation" variant="outline" onPress={() => void api.delete("/assistant/history").then(() => { voice.stop(); setItems([]); setSettings(false); }).catch((e) => setError(errorText(e)))} />
      </Sheet>
      <Sheet visible={askVoiceConsent} title="Parler à CreDo" onClose={() => setAskVoiceConsent(false)}>
        <Mute style={{ marginBottom: 12 }}>L’enregistrement est envoyé au serveur CreDo, transcrit puis effacé. Il n’est ni conservé ni utilisé pour entraîner un modèle. Si le serveur est configuré avec un service externe, ce service le reçoit aussi. Vous pouvez retirer cet accord à tout moment.</Mute>
        <Button label="J’accepte" onPress={() => void api.post("/consents", { purpose: "voice_processing" }).then(() => setAskVoiceConsent(false)).catch((e) => setError(errorText(e)))} style={{ marginBottom: 8 }} />
        <Button label="Je préfère écrire" variant="outline" onPress={() => setAskVoiceConsent(false)} />
      </Sheet>
      <FeedbackSheet target={feedback} onClose={() => setFeedback(null)} />
    </SafeAreaView>
  );
}
