/** Browser build (testing only): no phone notifications. */
export const ready = async () => false;
export const showNow = async (_title: string) => {};
export const scheduleBillReminders = async (_bills: { id: string; due_date: string }[]) => {};
