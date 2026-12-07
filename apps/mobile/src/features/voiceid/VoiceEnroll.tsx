import { useQuery } from "@tanstack/react-query";
import * as Linking from "expo-linking";
import React, { useCallback, useEffect, useRef, useState } from "react";

import { api, ApiError, errorText } from "@/api/client";
import type { VoiceIdStatus } from "@/api/types";
import { useRecorder } from "@/features/assistant/useRecorder";
import { Banner, Button, Card, Mute, Query, Row, Txt } from "@/ui/components";

type Sentence = { index: number; text: string };
type Sample = { accepted: boolean; reason: string | null; message: string | null; filled: number[] };

/**
 * Voice enrolment: read a few sentences aloud. The recordings go to the CreDo server once (the phone's copy is
 * deleted as soon as it is read), the server keeps one encrypted description of the voice and no audio.
 * `password` is needed to replace a voice that is already enrolled.
 */
export function VoiceEnroll({ onDone, password, children }: { onDone: () => void; password?: string; children?: React.ReactNode }) {
  const status = useQuery({ queryKey: ["voiceid"], queryFn: () => api.get<VoiceIdStatus>("/voice/id") });
  const [session, setSession] = useState<{ id: string; sentences: Sentence[] } | null>(null);
  const [filled, setFilled] = useState<number[]>([]);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const current = session?.sentences.find((s) => !filled.includes(s.index)) ?? null;
  const latest = useRef({ session, current });
  latest.current = { session, current };

  const onAudio = useCallback(async (audio: string) => {
    const { session: s, current: c } = latest.current;
    if (!s || !c) return;
    setBusy(true);
    setFeedback(null);
    try {
      const r = await api.post<Sample>(`/voice/id/enrollments/${s.id}/samples`, { index: c.index, audio }, { timeoutMs: 60_000 });
      setFilled(r.filled);
      setFeedback(r.accepted ? { ok: true, text: "C’est noté." } : { ok: false, text: r.message ?? "Enregistrement refusé. Recommencez cette phrase." });
    } catch (e) {
      setFeedback({ ok: false, text: errorText(e) });
    } finally {
      setBusy(false);
    }
  }, []);
  const recorder = useRecorder(onAudio);

  // All sentences read: the server compares them with each other, keeps the voice description and erases the rest.
  useEffect(() => {
    if (!session || finishing || filled.length < session.sentences.length) return;
    setFinishing(true);
    api.post(`/voice/id/enrollments/${session.id}/complete`)
      .then(() => onDone())
      .catch((e) => {
        setFeedback({ ok: false, text: errorText(e) });
        if (e instanceof ApiError && e.status !== 0) { setSession(null); setFilled([]); }
      })
      .finally(() => setFinishing(false));
  }, [session, filled, finishing, onDone]);

  async function begin() {
    setFeedback(null);
    try {
      const s = await api.post<{ id: string; sentences: Sentence[] }>("/voice/id/enrollments", password ? { password } : {});
      setSession(s);
      setFilled([]);
    } catch (e) {
      setFeedback({ ok: false, text: errorText(e) });
    }
  }

  async function record() {
    setFeedback(null);
    try {
      if (recorder.recording) return await recorder.stop();
      let mic = await recorder.permission();
      if (mic === "ask") mic = await recorder.askPermission();
      if (mic !== "granted") return setBlocked(true);
      setBlocked(false);
      await recorder.start();
    } catch (e) {
      setFeedback({ ok: false, text: errorText(e) });
    }
  }

  return (
    <Query query={status}>
      {(s) => {
        if (!s.available) return (
          <>
            <Banner tone="warn">La reconnaissance de la voix n’est pas installée sur ce serveur (modèle manquant). Le micro de l’assistant reste désactivé ; vous pouvez écrire.</Banner>
            {children}
          </>
        );
        if (!s.consent) return (
          <Card>
            <Txt size={17} weight="bold">Pourquoi enregistrer votre voix ?</Txt>
            <Mute style={{ marginTop: 6 }}>
              L’assistant ne répond qu’à vous. Vous lisez quelques phrases ; le serveur en tire une empreinte chiffrée de votre voix (quelques centaines de nombres) et jette les enregistrements. Ensuite, chaque fois que vous parlez à CreDo, votre voix est comparée à cette empreinte avant que l’assistant ne comprenne ou ne fasse quoi que ce soit.
            </Mute>
            <Banner tone="warn">La voix ne vaut pas une preuve d’identité : un enregistrement ou une voix imitée peut tromper la comparaison. Elle s’ajoute à votre code et à la signature de votre téléphone, elle ne les remplace pas, et chaque paiement reste à confirmer.</Banner>
            <Button label="J’accepte, enregistrer ma voix" onPress={async () => { try { await api.post("/consents", { purpose: "speaker_profile" }); await status.refetch(); } catch (e) { setFeedback({ ok: false, text: errorText(e) }); } }} />
            {feedback && <Banner tone="err">{feedback.text}</Banner>}
          </Card>
        );
        if (!session) return (
          <Card>
            <Txt size={17} weight="bold">Lisez {s.sentences} phrases à voix haute</Txt>
            <Mute style={{ marginTop: 6 }}>Dans un endroit calme, seul(e), le téléphone à la main comme pour parler à CreDo. Le micro ne s’ouvre que quand vous appuyez. Votre téléphone vous demandera l’autorisation du micro.</Mute>
            {feedback && <Banner tone={feedback.ok ? "ok" : "err"}>{feedback.text}</Banner>}
            <Button label="Commencer" icon="mic" onPress={() => void begin()} />
          </Card>
        );
        return (
          <Card>
            <Row spread>
              <Txt size={13} weight="semi">Phrase {Math.min(filled.length + 1, session.sentences.length)} sur {session.sentences.length}</Txt>
              <Txt size={13} weight="semi">{"●".repeat(filled.length)}{"○".repeat(session.sentences.length - filled.length)}</Txt>
            </Row>
            <Txt size={20} weight="bold" style={{ marginVertical: 14, textAlign: "center" }}>{current?.text ?? "Merci, je vérifie…"}</Txt>
            {blocked && (
              <>
                <Banner tone="err">Le micro est refusé. Ouvrez les réglages du téléphone (CreDo ou Expo Go), activez « Micro », puis revenez ici.</Banner>
                <Button label="Ouvrir les réglages" icon="gear" variant="soft" onPress={() => void Linking.openSettings()} style={{ marginBottom: 8 }} />
              </>
            )}
            {feedback && <Banner tone={feedback.ok ? "ok" : "err"}>{feedback.text}</Banner>}
            {current && (
              <Button label={recorder.recording ? "Terminer cette phrase" : busy ? "Analyse…" : feedback && !feedback.ok ? "Réessayer cette phrase" : "Appuyer et lire la phrase"}
                icon="mic" loading={busy} disabled={busy || finishing} variant={recorder.recording ? "danger" : "primary"} onPress={() => void record()} />
            )}
          </Card>
        );
      }}
    </Query>
  );
}
