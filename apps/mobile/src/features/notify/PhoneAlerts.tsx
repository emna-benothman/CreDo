import { useEffect, useRef, useState } from "react";

import { useNotifications, useUpcomingBills } from "@/api/queries";
import { notificationText } from "@/features/wallet/labels";

import { ready, scheduleBillReminders, showNow } from "./phone";

/** Turns new inbox entries into phone alerts, and schedules bill reminders on the phone. */
export function PhoneAlerts() {
  const inbox = useNotifications().data?.results;
  const bills = useUpcomingBills().data;
  const seen = useRef<Set<string> | null>(null);
  const [allowed, setAllowed] = useState(false);

  useEffect(() => { void ready().then(setAllowed); }, []);

  useEffect(() => {
    if (!inbox) return;
    // What is already there when the app opens is not announced again.
    if (seen.current === null) {
      seen.current = new Set(inbox.map((n) => n.id));
      return;
    }
    const fresh = inbox.filter((n) => !n.read && !seen.current!.has(n.id));
    fresh.forEach((n) => seen.current!.add(n.id));
    if (allowed) fresh.slice(0, 3).forEach((n) => void showNow(notificationText(n).title));
  }, [inbox, allowed]);

  const planned = JSON.stringify(bills?.map((b) => ({ id: b.id, due_date: b.due_date })) ?? null);
  useEffect(() => {
    if (allowed && planned !== "null") void scheduleBillReminders(JSON.parse(planned));
  }, [allowed, planned]);

  return null;
}
