import { router } from "expo-router";
import React, { useState } from "react";
import { Pressable, View } from "react-native";

import type { AssistantReply, ConfirmResult, Language, Source } from "@/api/types";
import { formatDate, formatDT } from "@/lib/format";
import { Mute, Row, Txt } from "@/ui/components";
import { radius, useTheme } from "@/ui/theme";

import { ProposalCard } from "./ProposalCard";

export type Item = { key: string; role: "user" | "assistant"; text: string; language: Language; reply?: AssistantReply; pending?: boolean };

export const isRightToLeft = (language: Language) => language === "ar" || language === "aeb";

export function Suggestions({ options, onPick }: { options: string[]; onPick: (text: string) => void }) {
  const theme = useTheme();
  if (!options.length) return null;
  return (
    <Row wrap gap={8} style={{ marginBottom: 10 }}>
      {options.map((option) => (
        <Pressable key={option} onPress={() => onPick(option)} accessibilityRole="button"
          style={({ pressed }) => ({ borderWidth: 1, borderColor: theme.accent, backgroundColor: pressed ? theme.tint : theme.card, borderRadius: radius.pill, paddingHorizontal: 14, paddingVertical: 9 })}>
          <Txt size={13} weight="semi" color={theme.accent}>{option}</Txt>
        </Pressable>
      ))}
    </Row>
  );
}

function Sources({ sources }: { sources: Source[] }) {
  const theme = useTheme();
  const [open, setOpen] = useState(false);
  if (!sources.length) return null;
  return (
    <View style={{ marginBottom: 8 }}>
      <Pressable onPress={() => setOpen(!open)} accessibilityRole="button" hitSlop={8}>
        <Txt size={12.5} weight="semi" color={theme.accent}>{open ? "Masquer" : "Voir"} les {sources.length} opération{sources.length > 1 ? "s" : ""} à l’appui</Txt>
      </Pressable>
      {open && sources.map((s) => (
        <Pressable key={s.id} onPress={() => router.push(`/transaction/${s.id}`)} accessibilityRole="button" style={{ paddingVertical: 7, borderBottomWidth: 1, borderBottomColor: theme.border }}>
          <Row spread>
            <Mute>{formatDate(s.occurred_at)} · {s.title}</Mute>
            <Txt size={13} weight="semi">{s.direction === "in" ? "+" : "−"}{formatDT(s.amount_millimes)}</Txt>
          </Row>
        </Pressable>
      ))}
    </View>
  );
}

export const Message = React.memo(function Message({ item, last, onSuggest, onReport, onConfirmed, onCancelled }: {
  item: Item; last: boolean; onSuggest: (text: string) => void; onReport: (item: Item) => void;
  onConfirmed: (result: ConfirmResult, proposalId: string) => void; onCancelled: () => void;
}) {
  const theme = useTheme();
  const mine = item.role === "user";
  const reply = item.reply;
  return (
    <View>
      <View style={{ alignSelf: mine ? "flex-end" : "flex-start", maxWidth: "88%", backgroundColor: mine ? theme.primary : theme.card, borderWidth: mine ? 0 : 1, borderColor: theme.border, borderRadius: radius.item, paddingHorizontal: 14, paddingVertical: 10, marginBottom: 8, opacity: item.pending ? 0.6 : 1 }}>
        <Txt size={15} color={mine ? theme.onPrimary : theme.text} style={isRightToLeft(item.language) ? { textAlign: "right", writingDirection: "rtl" } : undefined}>{item.text}</Txt>
      </View>
      {reply && (
        <>
          <Sources sources={reply.sources} />
          {reply.proposal && <ProposalCard proposal={reply.proposal} onDone={(result) => onConfirmed(result, reply.proposal!.id)} onCancelled={onCancelled} />}
          {last && (
            <>
              <Suggestions options={reply.suggestions} onPick={onSuggest} />
              <Pressable onPress={() => onReport(item)} accessibilityRole="button" hitSlop={8} style={{ alignSelf: "flex-start", marginBottom: 8 }}>
                <Mute size={11}>{reply.degraded ? "Modèle indisponible · " : ""}Réponse fausse ? <Txt size={11} weight="semi" color={theme.accent}>Signaler</Txt></Mute>
              </Pressable>
            </>
          )}
        </>
      )}
    </View>
  );
});
