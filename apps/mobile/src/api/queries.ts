import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { api } from "./client";
import type {
  Account, Alerts, AllowanceInfo, Approval, AssistantStatus, AvatarCatalog, Biller, Budget, Family, Goal, NotificationItem,
  Report, Spending, Tip, Transaction, UpcomingBill,
} from "./types";

/** Approvals and notifications are polled: there is no push in this prototype. */
const LIVE = 5_000;

export const useAccounts = () =>
  useQuery({ queryKey: ["accounts"], queryFn: () => api.get<{ results: Account[] }>("/accounts").then((r) => r.results), refetchInterval: LIVE });

export const useFamily = () => useQuery({ queryKey: ["family"], queryFn: () => api.get<Family>("/family"), refetchInterval: LIVE });

export const useTransactions = (params: string) =>
  useQuery({
    queryKey: ["transactions", params],
    queryFn: () => api.get<{ results: Transaction[]; next_offset: number | null }>(`/transactions?${params}`),
    refetchInterval: LIVE,
  });

export const useSpending = (subject: string, period = "last_7_days") =>
  useQuery({ queryKey: ["spending", subject, period], queryFn: () => api.get<Spending>(`/insights/spending?subject=${subject}&period=${period}`) });

export const useApprovals = () =>
  useQuery({ queryKey: ["approvals"], queryFn: () => api.get<{ results: Approval[] }>("/approvals").then((r) => r.results), refetchInterval: LIVE });

export const useNotifications = () =>
  useQuery({ queryKey: ["notifications"], queryFn: () => api.get<{ unread: number; results: NotificationItem[] }>("/notifications"), refetchInterval: LIVE });

export const useBillers = () => useQuery({ queryKey: ["billers"], queryFn: () => api.get<{ results: Biller[] }>("/billers").then((r) => r.results), staleTime: 600_000 });

export const useCatalog = () => useQuery({ queryKey: ["catalog"], queryFn: () => api.get<AvatarCatalog>("/avatar/catalog"), staleTime: 600_000 });

export const useAllowance = (teenId: string) =>
  useQuery({ queryKey: ["allowance", teenId], queryFn: () => api.get<AllowanceInfo>(`/family/children/${teenId}/allowance`) });

export const useGoals = (owner: string) =>
  useQuery({ queryKey: ["goals", owner], queryFn: () => api.get<{ own: boolean; results: Goal[] }>(`/savings/goals?owner=${owner}`) });

export const useUpcomingBills = () =>
  useQuery({ queryKey: ["upcoming"], queryFn: () => api.get<{ results: UpcomingBill[] }>("/upcoming-bills").then((r) => r.results), refetchInterval: LIVE * 3 });

export const useReport = (subject: string, month: string) =>
  useQuery({ queryKey: ["report", subject, month], queryFn: () => api.get<Report>(`/insights/report?subject=${subject}&month=${month}`) });

export const useAlerts = (subject: string) =>
  useQuery({ queryKey: ["alerts", subject], queryFn: () => api.get<Alerts>(`/insights/alerts?subject=${subject}`) });

export const useTips = (subject: string) =>
  useQuery({ queryKey: ["tips", subject], queryFn: () => api.get<{ results: Tip[] }>(`/insights/tips?subject=${subject}&language=fr`).then((r) => r.results) });

export const useBudgets = (owner: string) =>
  useQuery({ queryKey: ["budgets", owner], queryFn: () => api.get<{ results: Budget[] }>(`/budgets?owner=${owner}`).then((r) => r.results) });

export const useAssistantStatus = () =>
  useQuery({ queryKey: ["assistant-status"], queryFn: () => api.get<AssistantStatus>("/assistant/status"), staleTime: 30_000 });

/** After money, rules or people change, everything on screen may be stale. */
export function useRefreshAll() {
  const client = useQueryClient();
  return () => client.invalidateQueries();
}

/** A button press that calls the server, then refreshes. */
export function useAction<T = void>(run: (input: T) => Promise<unknown>) {
  const refresh = useRefreshAll();
  return useMutation({ mutationFn: run, onSettled: () => void refresh() });
}
