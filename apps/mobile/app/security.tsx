import { useQuery } from "@tanstack/react-query";
import React, { useState } from "react";

import { api } from "@/api/client";
import { useAction, useRefreshAll } from "@/api/queries";
import type { DeviceRow, EnrollmentRow, SecurityEvent, SessionRow } from "@/api/types";
import { formatDateTime } from "@/lib/format";
import { stepUp } from "@/security/stepup";
import { useMe } from "@/session/SessionContext";
import { Badge, Banner, Button, Card, ErrorText, Field, ListItem, Mute, Query, Screen, SectionHeader, Txt } from "@/ui/components";
import { ConfirmSheet } from "@/ui/ConfirmSheet";

const EVENT: Record<string, string> = {
  "account.registered": "Compte créé", "auth.login": "Connexion", "auth.logout": "Déconnexion", "auth.password_failed": "Mot de passe refusé",
  "auth.pin_login": "Connexion par PIN", "auth.paired": "Téléphone associé", "auth.recovery_used": "Code de récupération utilisé",
  "device.approved": "Appareil validé", "device.rejected": "Appareil refusé", "device.revoked": "Appareil retiré",
  "device.enrollment_requested": "Demande d’accès", "stepup.failed": "Signature refusée", "session.revoked": "Session fermée",
  "consent.granted": "Consentement donné", "consent.withdrawn": "Consentement retiré", "face.enroll": "Enregistrement du visage", "voice.enrolled": "Voix enregistrée", "voice.reenrolled": "Voix remplacée", "voice.erased": "Voix effacée",
  "face.verify": "Vérification du visage", "face.requirement": "Réglage du visage",
  "auth.password_changed": "Mot de passe modifié", "session.revoked_others": "Autres sessions fermées", "feedback.added": "Retour envoyé",
};

function Enrollment({ item }: { item: EnrollmentRow }) {
  const refresh = useRefreshAll();
  const [code, setCode] = useState("");
  const [confirming, setConfirming] = useState(false);
  const reject = useAction(() => api.post(`/devices/enrollment-requests/${item.id}/reject`));
  return (
    <Card>
      <Txt weight="bold">{item.device} ({item.platform}) demande l’accès</Txt>
      <Banner tone="warn">N’acceptez que si cet appareil est devant vous. Quelqu’un qui connaît votre mot de passe peut envoyer cette demande.</Banner>
      <Field label="Code à 2 chiffres affiché sur cet appareil" value={code} onChangeText={setCode} keyboardType="number-pad" maxLength={2} />
      <Button label="Accepter" disabled={code.length !== 2} onPress={() => setConfirming(true)} style={{ marginBottom: 8 }} />
      <Button label="Refuser, ce n’est pas moi" variant="danger" loading={reject.isPending} onPress={() => reject.mutate()} />
      <ErrorText error={reject.error} />
      <ConfirmSheet visible={confirming} rows={[["Appareil", item.device], ["Code saisi", code]]} confirmLabel="Autoriser cet appareil" onClose={() => setConfirming(false)}
        onConfirm={async () => {
          const stepup = await stepUp("device.approve", { request_id: item.id });
          await api.post(`/devices/enrollment-requests/${item.id}/approve`, { match_code: code, stepup }).finally(() => void refresh());
          setConfirming(false);
        }} />
    </Card>
  );
}

function Password() {
  const refresh = useRefreshAll();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [done, setDone] = useState(false);
  return (
    <Card>
      <Txt size={17} weight="bold" style={{ marginBottom: 8 }}>Changer le mot de passe</Txt>
      <Field label="Mot de passe actuel" value={current} onChangeText={setCurrent} secureTextEntry autoCapitalize="none" />
      <Field label="Nouveau mot de passe (10 caractères ou plus)" value={next} onChangeText={setNext} secureTextEntry autoCapitalize="none" />
      {done && <Banner tone="ok">Mot de passe modifié. Toutes les autres sessions sont fermées.</Banner>}
      <Button label="Changer" variant="soft" disabled={!current || next.length < 10} onPress={() => { setDone(false); setConfirming(true); }} />
      <ConfirmSheet visible={confirming} title="Nouveau mot de passe" rows={[["Autres sessions", "fermées"]]} onClose={() => setConfirming(false)}
        onConfirm={async () => {
          await api.post("/auth/password", { current_password: current, new_password: next, stepup: await stepUp("password.change", {}) });
          setCurrent("");
          setNext("");
          setDone(true);
          setConfirming(false);
          void refresh();
        }} />
    </Card>
  );
}

export default function Security() {
  const me = useMe();
  const parent = me.role === "parent";
  const refresh = useRefreshAll();
  const devices = useQuery({ queryKey: ["devices"], queryFn: () => api.get<{ results: DeviceRow[] }>("/devices").then((r) => r.results) });
  const sessions = useQuery({ queryKey: ["sessions"], queryFn: () => api.get<{ results: SessionRow[] }>("/sessions").then((r) => r.results), refetchInterval: 5_000 });
  const enrollments = useQuery({ queryKey: ["enrollments"], queryFn: () => api.get<{ results: EnrollmentRow[] }>("/devices/enrollment-requests").then((r) => r.results), refetchInterval: 4_000 });
  const events = useQuery({ queryKey: ["events"], queryFn: () => api.get<{ results: SecurityEvent[] }>("/security/events").then((r) => r.results) });
  const close = useAction((id: string) => api.delete(`/sessions/${id}`));
  const closeOthers = useAction(() => api.post("/sessions/revoke-others"));
  const [revoking, setRevoking] = useState<DeviceRow | null>(null);
  const [regenerating, setRegenerating] = useState(false);
  const [codes, setCodes] = useState<string[]>([]);

  return (
    <Screen title="Sécurité" back onRefresh={() => void refresh()}>
      {me.cooldown_until && new Date(me.cooldown_until) > new Date() && (
        <Banner tone="warn">Appareil récupéré récemment : certaines actions sont bloquées jusqu’à {formatDateTime(me.cooldown_until)} (délai raccourci pour la démonstration).</Banner>
      )}
      <Banner>La clé de cet appareil est logicielle (gardée dans le trousseau). Ce n’est pas une clé matérielle Secure Enclave.</Banner>
      {parent && enrollments.data?.map((e) => <Enrollment key={e.id} item={e} />)}

      <SectionHeader title="Appareils reconnus" />
      <Query query={devices}>
        {(list) => <>{list.map((d) => (
          <ListItem key={d.id} icon="phone" title={`${d.name} · ${d.user}`} subtitle={`${d.platform} · clé ${d.key_tier === "software" ? "logicielle" : "matérielle (déclarée)"}`}
            right={d.current ? <Badge label="Celui-ci" tone="ok" /> : parent ? <Button label="Retirer" variant="danger" small onPress={() => setRevoking(d)} /> : undefined} />
        ))}</>}
      </Query>

      <SectionHeader title="Sessions ouvertes" />
      <ErrorText error={close.error ?? closeOthers.error} />
      <Button label="Fermer toutes mes autres sessions" variant="danger" small loading={closeOthers.isPending} onPress={() => closeOthers.mutate()} style={{ marginBottom: 10 }} />
      <Query query={sessions}>
        {(list) => <>{list.map((s) => (
          <ListItem key={s.id} icon="clock" title={`${s.user} · ${s.device}`} subtitle={`Active le ${formatDateTime(s.last_seen_at)}${s.trust === "quarantined" ? " · APPAREIL NON RECONNU" : ""}`}
            right={s.current ? <Badge label="Actuelle" tone="ok" /> : <Button label="Fermer" variant="outline" small onPress={() => close.mutate(s.id)} />} />
        ))}</>}
      </Query>

      {parent && (
        <Card>
          <Txt size={17} weight="bold">Codes de récupération</Txt>
          <Mute style={{ marginBottom: 8 }}>En créer de nouveaux annule les anciens.</Mute>
          {codes.map((c) => <Txt key={c} weight="bold" center>{c}</Txt>)}
          <Button label="Créer 8 nouveaux codes" variant="soft" onPress={() => setRegenerating(true)} />
        </Card>
      )}

      {parent && <Password />}

      <SectionHeader title="Journal de sécurité" />
      <Query query={events}>
        {(list) => <Card>{list.slice(0, 15).map((e) => (
          <Mute key={e.id}>{formatDateTime(e.at)} · {EVENT[e.action] ?? (e.action.startsWith("stepup.") ? "Action confirmée" : e.action)}{e.outcome !== "ok" ? " (refusé)" : ""}</Mute>
        ))}</Card>}
      </Query>

      <ConfirmSheet visible={!!revoking} title="Retirer un appareil" rows={[["Appareil", revoking?.name ?? ""], ["Utilisateur", revoking?.user ?? ""]]} confirmLabel="Retirer et fermer ses sessions" onClose={() => setRevoking(null)}
        onConfirm={async () => {
          await api.post(`/devices/${revoking!.id}/revoke`, { stepup: await stepUp("device.revoke", { device_id: revoking!.id }) });
          setRevoking(null);
          void refresh();
        }} />
      <ConfirmSheet visible={regenerating} title="Nouveaux codes" rows={[["Anciens codes", "annulés"]]} onClose={() => setRegenerating(false)}
        onConfirm={async () => {
          const result = await api.post<{ recovery_codes: string[] }>("/recovery-codes", { stepup: await stepUp("recovery.regenerate", {}) });
          setCodes(result.recovery_codes);
          setRegenerating(false);
        }} />
    </Screen>
  );
}
