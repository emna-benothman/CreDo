/** La bulle d'aide de la visite : posée par-dessus l'application, elle suit la personne d'écran en écran. */
import { router, usePathname } from "expo-router";
import React, { useEffect, useRef, useState } from "react";
import { Pressable, ScrollView, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Badge, Banner, Button, Mute, Row, Sheet, Txt } from "@/ui/components";
import { Icon } from "@/ui/Icon";
import { brand, radius, useTheme } from "@/ui/theme";

import { clock, JURY_SECONDS, JURY_STEPS, UI, type Ask } from "./content";
import { juryRemaining, stepTasksDone, stepTasksTotal } from "./state";
import { useTour } from "./TourContext";

/** Écrans qui montrent la barre d'onglets : la bulle se pose au-dessus. */
const TABS = ["/home", "/family", "/pay", "/activity", "/assistant", "/profile"];
const shadow = { shadowColor: "#000", shadowOpacity: 0.22, shadowRadius: 14, shadowOffset: { width: 0, height: 4 }, elevation: 10 } as const;

export function TourOverlay() {
  const tour = useTour();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const pathname = usePathname();
  const { state, step, juryStep } = tour;
  const [exitOpen, setExitOpen] = useState(false);
  const [skipOpen, setSkipOpen] = useState(false);
  const arrived = useRef(false);

  // L'étape change : on attend que son écran soit à l'écran avant de surveiller les départs.
  const stepId = step?.id ?? juryStep?.id ?? null;
  useEffect(() => { arrived.current = false; }, [stepId]);

  useEffect(() => {
    if (!step) return;
    if (pathname === step.route) arrived.current = true;
    // Une tâche « ouvrir cet écran » est réussie dès que l'écran est ouvert, puis la bulle se range.
    if (step.task?.kind === "visit" && pathname === step.task.path && !state.tasks.includes(step.id)) tour.completeTask(step.id);
    if (arrived.current && pathname !== step.route && state.expanded) tour.expand(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname, step?.id]);

  // The sheets stay mounted and are shown through `visible`, so that their modals close cleanly when the tour ends.
  const running = tour.active && !state.done;

  const onTabs = TABS.includes(pathname);
  const bottom = onTabs ? 92 + Math.max(insets.bottom, 10) : insets.bottom + 12;
  const total = tour.steps.length;
  const maxHeight = Math.max(260, height * 0.6);

  function leave() {
    setExitOpen(false);
    tour.exit();
  }

  return (
    <>
      {running && <View pointerEvents="box-none" style={{ position: "absolute", left: 12, right: 12, bottom, alignItems: "center" }}>
        <View pointerEvents="box-none" style={{ width: "100%", maxWidth: 520, alignItems: "flex-end" }}>
          {juryStep ? (
            state.expanded ? <JuryPanel onExit={() => setExitOpen(true)} maxHeight={maxHeight} /> : <JuryPill />
          ) : step ? (
            state.expanded ? (
              <View style={{ width: "100%", backgroundColor: theme.card, borderRadius: radius.card, borderWidth: 1, borderColor: theme.border, padding: 16, maxHeight, ...shadow }}>
                <GuidedCard onExit={() => setExitOpen(true)} onSkip={() => setSkipOpen(true)} />
              </View>
            ) : (
              <Pressable onPress={() => tour.expand(true)} accessibilityRole="button" accessibilityLabel={UI.show}
                style={{ flexDirection: "row", alignItems: "center", gap: 10, backgroundColor: brand.navy, borderRadius: radius.pill, paddingVertical: 10, paddingLeft: 16, paddingRight: 8, borderWidth: 2, borderColor: brand.teal, ...shadow }}>
                {state.tasks.includes(step.id) && <Icon name="check" size={18} color={brand.teal} />}
                <Txt size={13} weight="bold" color={brand.white}>{UI.progress(state.index + 1, total)}</Txt>
                <Pressable onPress={() => tour.next()} accessibilityRole="button" accessibilityLabel={UI.next} hitSlop={8}
                  style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: brand.teal, alignItems: "center", justifyContent: "center" }}>
                  <Icon name="chev" size={18} color={brand.navy} />
                </Pressable>
              </Pressable>
            )
          ) : null}
        </View>
      </View>}

      <Sheet visible={exitOpen} title={UI.exitTitle} onClose={() => setExitOpen(false)}>
        <Mute style={{ marginBottom: 14 }}>{juryStep ? "La présentation s’arrête ici. Vous pourrez la relancer depuis « Découvrir CreDo »." : UI.exitBody}</Mute>
        <Button label={UI.exitConfirm} onPress={leave} style={{ marginBottom: 8 }} />
        <Button label={UI.exitStay} variant="outline" onPress={() => setExitOpen(false)} />
      </Sheet>
      <Sheet visible={skipOpen} title={UI.skipTitle} onClose={() => setSkipOpen(false)}>
        <Mute style={{ marginBottom: 14 }}>{UI.skipBody(tour.chapters.find((c) => c.id === step?.chapter)?.title ?? "")}</Mute>
        <Button label={UI.skipConfirm} onPress={() => { setSkipOpen(false); tour.skipChapter(); }} style={{ marginBottom: 8 }} />
        <Button label={UI.skipStay} variant="outline" onPress={() => setSkipOpen(false)} />
      </Sheet>
      <Recap visible={state.done} />
    </>
  );
}

function GuidedCard({ onExit, onSkip }: { onExit: () => void; onSkip: () => void }) {
  const tour = useTour();
  const theme = useTheme();
  const { state, step } = tour;
  if (!step) return null;
  const total = tour.steps.length;
  const last = state.index === total - 1;
  const chapterNo = tour.chapters.findIndex((c) => c.id === step.chapter) + 1;
  const done = state.tasks.includes(step.id);

  return (
    <>
      <Row spread style={{ marginBottom: 8 }}>
        <View style={{ flex: 1 }}>
          <Txt size={12} weight="bold" color={theme.accent}>{UI.progress(state.index + 1, total)}</Txt>
          <Mute size={11.5}>{UI.chapterLabel(chapterNo, tour.chapters.length)} · {tour.chapters[chapterNo - 1]?.title}</Mute>
        </View>
        <Row gap={8}>
          <IconButton name="chev" rotate label={UI.minimize} onPress={() => tour.expand(false)} />
          <IconButton name="x" label={UI.exit} onPress={onExit} />
        </Row>
      </Row>
      <View style={{ height: 6, borderRadius: 6, backgroundColor: theme.soft, overflow: "hidden", marginBottom: 12 }}>
        <View style={{ height: 6, width: `${((state.index + 1) / total) * 100}%`, backgroundColor: theme.accent }} />
      </View>

      <ScrollView style={{ flexGrow: 0 }} keyboardShouldPersistTaps="handled">
        <Txt size={19} weight="heavy" style={{ marginBottom: 6, letterSpacing: -0.4 }}>{step.title}</Txt>
        <Txt color={theme.mute} style={{ marginBottom: 12 }}>{step.body}</Txt>
        {step.tip && (
          <View style={{ backgroundColor: theme.tint, borderRadius: 16, padding: 12, marginBottom: 12 }}>
            <Txt size={12} weight="bold" color={theme.accent}>{UI.tipTitle}</Txt>
            <Txt size={13} color={theme.text}>{step.tip}</Txt>
          </View>
        )}
        {step.task && (
          <View style={{ borderWidth: 1, borderColor: done ? theme.ok : theme.border, borderRadius: 16, padding: 12, marginBottom: 12, gap: 8 }}>
            <Row spread>
              <Txt size={13} weight="bold">{UI.taskTitle}</Txt>
              <Badge label={done ? UI.taskDoneBadge : UI.taskTodoBadge} tone={done ? "ok" : "info"} />
            </Row>
            <Txt size={13.5}>{step.task.label}</Txt>
            {done && <Banner tone="ok">{`${UI.stepSuccess} ${step.task.success}`}</Banner>}
            {!done && step.task.kind === "manual" && <Button small variant="soft" icon="check" label={UI.taskManualButton} onPress={() => tour.completeTask(step.id)} />}
          </View>
        )}
        {step.asks && <Asks asks={step.asks} onPick={(a) => { tour.ask(a.text); tour.expand(false); }} />}
        {tour.askFailed && step.asks && <Banner tone="err">{UI.askError}</Banner>}
        {tour.navError && (
          <View style={{ marginBottom: 8 }}>
            <Banner tone="err">{`${UI.errorTitle}. ${UI.errorBody}`}</Banner>
            <Button small variant="soft" label={UI.errorRetry} onPress={() => tour.retry()} />
          </View>
        )}
      </ScrollView>

      <Row gap={10} style={{ marginTop: 6 }}>
        <Button label={UI.previous} variant="outline" icon="back" disabled={state.index === 0} style={{ flex: 1 }} onPress={() => tour.prev()} />
        <Button label={last ? UI.finish : UI.next} style={{ flex: 1.3 }} onPress={() => tour.next()} />
      </Row>
      {!last && (
        <Pressable onPress={onSkip} accessibilityRole="button" accessibilityLabel={UI.skipChapter} hitSlop={8} style={{ alignSelf: "center", paddingTop: 10 }}>
          <Txt size={13} weight="semi" color={theme.mute} style={{ textDecorationLine: "underline" }}>{UI.skipChapter}</Txt>
        </Pressable>
      )}
    </>
  );
}

/** Les phrases d'exemple pour l'assistant, en français puis en derja. */
function Asks({ asks, onPick }: { asks: Ask[]; onPick: (ask: Ask) => void }) {
  const theme = useTheme();
  return (
    <View style={{ marginBottom: 12 }}>
      <Txt size={13} weight="bold">{UI.askTitle}</Txt>
      <Mute style={{ marginBottom: 6 }}>{UI.askHint}</Mute>
      <View style={{ gap: 8 }}>
        {asks.map((a) => (
          <Pressable key={a.text} onPress={() => onPick(a)} accessibilityRole="button" accessibilityLabel={`${a.lang === "fr" ? UI.askFrench : UI.askDerja} : ${a.text}`}
            style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 10, borderWidth: 1, borderColor: pressed ? theme.accent : theme.border, backgroundColor: theme.soft, borderRadius: 16, paddingVertical: 10, paddingHorizontal: 12 })}>
            <Badge label={a.lang === "fr" ? UI.askFrench : UI.askDerja} tone={a.lang === "fr" ? "info" : "warn"} />
            <Txt weight="semi" style={{ flex: 1 }}>{a.text}</Txt>
            <Icon name="send" size={17} color={theme.accent} />
          </Pressable>
        ))}
      </View>
    </View>
  );
}

function IconButton({ name, label, onPress, rotate }: { name: "chev" | "x"; label: string; onPress: () => void; rotate?: boolean }) {
  const theme = useTheme();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} hitSlop={6}
      style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: theme.soft, alignItems: "center", justifyContent: "center", transform: [{ rotate: rotate ? "90deg" : "0deg" }] }}>
      <Icon name={name} size={18} />
    </Pressable>
  );
}

function JuryPill() {
  const tour = useTour();
  const { state } = tour;
  const left = juryRemaining(state, JURY_STEPS);
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8, backgroundColor: brand.navy, borderRadius: radius.pill, paddingVertical: 8, paddingLeft: 16, paddingRight: 8, borderWidth: 2, borderColor: brand.saffron, ...shadow }}>
      <Pressable onPress={() => tour.expand(true)} accessibilityRole="button" accessibilityLabel={UI.juryBackToStep} style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Txt size={15} weight="heavy" color={brand.saffron}>{clock(left)}</Txt>
        <Txt size={12} weight="semi" color={brand.white}>{UI.juryStepOf(state.index + 1, JURY_STEPS.length)}</Txt>
      </Pressable>
      <Pressable onPress={() => tour.pause(!state.paused)} accessibilityRole="button" accessibilityLabel={state.paused ? UI.juryResume : UI.juryPause} hitSlop={6}
        style={{ paddingHorizontal: 12, height: 34, borderRadius: 17, backgroundColor: state.paused ? brand.saffron : "rgba(255,255,255,0.16)", alignItems: "center", justifyContent: "center" }}>
        <Txt size={12} weight="bold" color={state.paused ? brand.navy : brand.white}>{state.paused ? UI.juryResume : UI.juryPause}</Txt>
      </Pressable>
    </View>
  );
}

function JuryPanel({ onExit, maxHeight }: { onExit: () => void; maxHeight: number }) {
  const tour = useTour();
  const theme = useTheme();
  const { state, juryStep } = tour;
  if (!juryStep) return null;
  const left = juryRemaining(state, JURY_STEPS);
  const last = state.index === JURY_STEPS.length - 1;
  return (
    <View style={{ width: "100%", backgroundColor: theme.card, borderRadius: radius.card, borderWidth: 1, borderColor: theme.border, padding: 16, maxHeight, ...shadow }}>
      <Row spread style={{ marginBottom: 8 }}>
        <View style={{ flex: 1 }}>
          <Txt size={12} weight="bold" color={theme.accent}>{UI.juryLabel}</Txt>
          <Mute size={11.5}>{UI.juryStepOf(state.index + 1, JURY_STEPS.length)} · {UI.juryRemaining(clock(left))}</Mute>
        </View>
        <Row gap={8}>
          <IconButton name="chev" rotate label={UI.minimize} onPress={() => tour.expand(false)} />
          <IconButton name="x" label={UI.exit} onPress={onExit} />
        </Row>
      </Row>
      <View style={{ height: 6, borderRadius: 6, backgroundColor: theme.soft, overflow: "hidden", marginBottom: 12 }}>
        <View style={{ height: 6, width: `${Math.min(100, ((JURY_SECONDS - left) / JURY_SECONDS) * 100)}%`, backgroundColor: brand.saffron }} />
      </View>
      <ScrollView style={{ flexGrow: 0 }}>
        <Txt size={19} weight="heavy" style={{ marginBottom: 6, letterSpacing: -0.4 }}>{juryStep.title}</Txt>
        <Txt size={12} weight="bold" color={theme.accent}>{UI.jurySay}</Txt>
        <Txt style={{ marginBottom: 10 }}>{juryStep.say}</Txt>
        {juryStep.ask && <Banner tone="info">{`${juryStep.ask.lang === "fr" ? UI.askFrench : UI.askDerja} : « ${juryStep.ask.text} »`}</Banner>}
        {tour.askFailed && <Banner tone="err">{UI.askError}</Banner>}
        {tour.navError && (
          <View style={{ marginBottom: 8 }}>
            <Banner tone="err">{`${UI.errorTitle}. ${UI.errorBody}`}</Banner>
            <Button small variant="soft" label={UI.errorRetry} onPress={() => tour.retry()} />
          </View>
        )}
        <Mute style={{ marginBottom: 8 }}>{UI.juryAuto}</Mute>
      </ScrollView>
      <Row gap={8}>
        <Button label={UI.previous} variant="outline" small disabled={state.index === 0} style={{ flex: 1.4 }} onPress={() => tour.prev()} />
        <Button label={state.paused ? UI.juryResume : UI.juryPause} variant="soft" small style={{ flex: 1 }} onPress={() => tour.pause(!state.paused)} />
        <Button label={last ? UI.finish : UI.next} small style={{ flex: 1 }} onPress={() => tour.next()} />
      </Row>
    </View>
  );
}

/** Le récapitulatif de fin, pour la visite guidée comme pour la présentation jury. */
function Recap({ visible }: { visible: boolean }) {
  const tour = useTour();
  const theme = useTheme();
  const { state } = tour;
  const jury = state.mode === "jury";
  const done = stepTasksDone(state, tour.steps);
  const total = stepTasksTotal(tour.steps);

  function close() {
    tour.exit();
    router.navigate("/home" as never);
  }

  return (
    <Sheet visible={visible} title={jury ? UI.recapJuryTitle : UI.recapTitle} onClose={close}>
      <Mute style={{ marginBottom: 12 }}>{jury ? UI.recapJuryIntro : UI.recapIntro}</Mute>
      {jury ? (
        <View style={{ gap: 8, marginBottom: 14 }}>
          {UI.recapStrengths.map((line) => (
            <Row key={line} top gap={10}>
              <Icon name="check" size={18} color={theme.ok} />
              <Txt style={{ flex: 1 }}>{line}</Txt>
            </Row>
          ))}
        </View>
      ) : (
        <>
          <Banner tone={done === total ? "ok" : "info"}>{UI.recapTasks(done, total)}</Banner>
          <Txt size={15} weight="bold" style={{ marginBottom: 8 }}>{UI.recapChaptersTitle}</Txt>
          <View style={{ gap: 8, marginBottom: 14 }}>
            {tour.chapters.map((c) => {
              const skipped = state.passed.includes(c.id);
              return (
                <Row key={c.id} gap={10}>
                  <Icon name={skipped ? "chev" : "check"} size={18} color={skipped ? theme.mute : theme.ok} />
                  <Txt style={{ flex: 1 }}>{c.title}</Txt>
                  <Badge label={skipped ? UI.recapPassed : UI.chapterDone} tone={skipped ? "warn" : "ok"} />
                </Row>
              );
            })}
          </View>
        </>
      )}
      <Button label={UI.recapClose} onPress={close} style={{ marginBottom: 8 }} />
      <Button label={UI.recapRestart} variant="outline" onPress={() => tour.start(jury ? "jury" : "guided", true)} />
    </Sheet>
  );
}
