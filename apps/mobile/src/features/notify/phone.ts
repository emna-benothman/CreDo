/**
 * Local notifications only: they need no server account and no payment. Lock-screen text
 * never carries amounts or names. Nothing is delivered from the server while the app is
 * closed; only reminders scheduled in advance on the phone appear then.
 */
type Library = typeof import("expo-notifications");

let library: Library | null | undefined;
function load(): Library | null {
  if (library !== undefined) return library;
  try {
    library = require("expo-notifications") as Library;
    library.setNotificationHandler({
      handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false }),
    });
  } catch {
    library = null;
  }
  return library;
}

export async function ready(): Promise<boolean> {
  const notifications = load();
  if (!notifications) return false;
  try {
    const current = await notifications.getPermissionsAsync();
    return current.granted || (await notifications.requestPermissionsAsync()).granted;
  } catch {
    return false;
  }
}

export async function showNow(title: string): Promise<void> {
  await load()?.scheduleNotificationAsync({ content: { title: `CreDo : ${title}`, body: "Ouvrez l’application pour le détail." }, trigger: null }).catch(() => {});
}

/** Replace the scheduled bill reminders: 9:00 on the day before each due date. */
export async function scheduleBillReminders(bills: { id: string; due_date: string }[]): Promise<void> {
  const notifications = load();
  if (!notifications) return;
  try {
    for (const planned of await notifications.getAllScheduledNotificationsAsync()) {
      if (planned.identifier.startsWith("bill-")) await notifications.cancelScheduledNotificationAsync(planned.identifier);
    }
    for (const bill of bills) {
      const date = new Date(`${bill.due_date}T09:00:00`);
      date.setDate(date.getDate() - 1);
      if (date.getTime() <= Date.now()) continue;
      await notifications.scheduleNotificationAsync({
        identifier: `bill-${bill.id}`,
        content: { title: "CreDo : une facture arrive à échéance", body: "Ouvrez l’application pour le détail." },
        trigger: { type: notifications.SchedulableTriggerInputTypes.DATE, date },
      });
    }
  } catch { /* the in-app inbox remains */ }
}
