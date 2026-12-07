/** Mirrors docs/API_SPEC.md. Change both together. */

export type Role = "parent" | "teen";

export type Appearance = {
  base: string;
  skin: string;
  hair: string;
  eyes: string;
  outfit: string;
  glasses: string;
  saved?: boolean;
  /** A still of the saved avatar (JPEG data URL), shown in lists. */
  snapshot?: string | null;
};

export type Me = {
  id: string;
  role: Role;
  display_name: string;
  trust: "full" | "quarantined";
  device_id: string;
  login?: string | null;
  language?: "fr" | "aeb" | "en";
  governorate?: string;
  age?: number | null;
  family?: { id: string; name: string } | null;
  avatar?: Appearance;
  face_required_for_sensitive?: boolean;
  /** The voice the assistant answers to has been enrolled (see features/voiceid). */
  voice_enrolled?: boolean;
  /** Answers to the sign-up questions (null for accounts made before them). */
  onboarding?: Questionnaire | null;
  /** What to suggest after sign-up, in order, from those answers. */
  next_steps?: ("recovery_codes" | "avatar" | "face" | "add_child")[];
  cooldown_until?: string | null;
};

export type Questionnaire = {
  goals: ("pocket_money" | "pay_shops" | "send_family" | "budget" | "bills")[];
  household: "alone" | "one_child" | "two_children" | "three_plus";
  language: "fr" | "aeb" | "en";
  region: string;
  protection: "standard" | "strong";
  assistant: "voice" | "text" | "both";
  avatar: "selfie" | "manual";
};

export type SessionPayload = {
  access_token: string;
  refresh_token: string;
  trust: "full" | "quarantined";
  device_id: string;
  user: Me;
  recovery_codes?: string[];
};

export type Account = { id: string; owner_id: string; owner: string; role: Role; own: boolean; balance_millimes: number };

export type Rules = {
  teen_id: string;
  per_payment_max_millimes: number;
  daily_max_millimes: number;
  spending_frozen: boolean;
  blocked_categories: string[];
  spent_today_millimes: number;
  remaining_today_millimes: number;
  version: number;
};

export type Member = {
  id: string;
  role: Role;
  display_name: string;
  age: number | null;
  avatar: Appearance;
  balance_millimes?: number;
  rules?: Rules;
  paired?: boolean;
};

export type Family = { id: string; name: string; members: Member[] };

export type TransactionStatus = "completed" | "processing" | "failed" | "reversed";

export type Transaction = {
  id: string;
  reference: string;
  type: "topup" | "allowance" | "transfer" | "payment" | "bill" | "money_request" | "reversal" | "savings_in" | "savings_out";
  direction: "in" | "out";
  amount_millimes: number;
  title: string;
  category: string;
  memo: string;
  status: TransactionStatus;
  occurred_at: string;
};

export type TransactionDetail = Transaction & {
  from: string;
  to: string;
  account_owner: string;
  balance_after_millimes: number;
  recorded_category: string;
};

export type PaymentResult =
  | { status: "paid"; transaction: TransactionDetail; balance_after_millimes: number }
  | { status: "needs_approval"; approval_id: string; reasons: string[] };

export type Approval = {
  id: string;
  teen_id: string;
  teen: string;
  kind: "payment" | "transfer" | "bill" | "money_request";
  amount_millimes: number;
  label: string;
  note: string;
  reasons: string[];
  status: "pending" | "executed" | "rejected" | "cancelled" | "expired";
  created_at: string;
};

export type Biller = {
  id: number;
  code: string;
  name: string;
  kind: "bill" | "topup";
  icon: string;
  reference_label: string;
  reference_regex: string;
};

export type QrState = "waiting" | "scanned" | "paid" | "expired";
export type QrIssued = { qr_id: string; code: string; amount_millimes: number | null; note: string; expires_at: string; state: QrState };

export type QrTarget = {
  qr_id: string;
  kind: "merchant" | "receive" | "request";
  to: string;
  category: string | null;
  amount_millimes: number | null;
  note: string;
  in_family: boolean;
  /** The scanner owns the code and must pay before this moment, after which it is dead. */
  pay_before?: string | null;
};

export type Spending = {
  total_millimes: number;
  count: number;
  by_category: { category: string; total_millimes: number }[];
  by_day: { date: string; total_millimes: number }[];
};

export type NotificationItem = { id: string; kind: string; ref_type: string; ref_id: string; params: Record<string, any>; read: boolean; at: string };

export type DeviceRow = { id: string; name: string; platform: string; key_tier: string; user: string; user_id: string; current: boolean; last_seen_at: string | null };
export type SessionRow = { id: string; user: string; device: string; platform: string; trust: string; last_seen_at: string; current: boolean };
export type EnrollmentRow = { id: string; device: string; platform: string; created_at: string };
export type SecurityEvent = { id: string; action: string; outcome: string; at: string };

/** Where the owner's voice enrolment stands (GET /voice/id). The server never sends the voice description itself. */
export type VoiceIdStatus = { available: boolean; consent: boolean; enrolled: boolean; enrolled_at: string | null; sentences: number; note: string };

export type FaceStatus = { available: boolean; consent: boolean; enrolled: boolean; enrolled_at: string | null; required_for_sensitive: boolean };
export type FaceSessionInfo = { id: string; purpose: "enroll" | "verify"; steps: { name: string; instruction: string }[] };
export type FaceFrameResult = { passed: boolean; reason: string | null; session_status: "open" | "failed"; done?: boolean };

// --- assistant and voice ----------------------------------------------------------

export type Language = "fr" | "en" | "ar" | "aeb";

export type Proposal = {
  id: string;
  kind: "transfer" | "bill" | "payment_request" | "money_request" | "allowance_schedule" | "limits" | "freeze";
  rows: [string, string][];
  confirm_text: string;
  amount_millimes: number | null;
  warnings: ("needs_approval" | "outside_family" | "large_amount" | "dictated")[];
  requires_retype: boolean;
  editable_amount: boolean;
  stepup: { action: string; params: Record<string, unknown> } | null;
  expires_at: string;
};

export type Source = { id: string; title: string; amount_millimes: number; direction: "in" | "out"; occurred_at: string };

export type AssistantReply = {
  message_id: string;
  tool: string;
  engine: "rules" | "llm";
  degraded: boolean;
  language: Language;
  text: string;
  sources: Source[];
  proposal: Proposal | null;
  suggestions: string[];
};

export type ConfirmResult = {
  status: "paid" | "done" | "needs_approval";
  message: { message_id: string; text: string };
  qr?: { code: string; amount_millimes: number; expires_at: string };
};

export type AssistantStatus = {
  assistant: { provider: string | null; available: boolean; consent_needed: boolean };
  /** The CreDo voice service (api/) is configured on this server. */
  voice_service: boolean;
};

export type HistoryRow = { id: string; role: "user" | "assistant"; text: string; language: Language; at: string };

// --- savings, allowances, bills and analytics ----------------------------------------

export type Schedule = { amount_millimes: number; frequency: "daily" | "weekly" | "monthly"; next_date: string };

export type AllowanceInfo = {
  schedule: Schedule | null;
  history: {
    received: { transaction_id: string; amount_millimes: number; type: string; occurred_at: string }[];
    failed: { due_date: string; amount_millimes: number }[];
  };
};

export type Goal = {
  id: string;
  name: string;
  target_millimes: number;
  saved_millimes: number;
  remaining_millimes: number;
  percent: number;
  target_date: string | null;
  weekly_needed_millimes: number | null;
};

export type Budget = { category: string; limit_millimes: number; spent_millimes: number; remaining_millimes: number; percent: number };

export type UpcomingBill = { id: string; biller_id: number; biller: string; reference: string; amount_millimes: number; due_date: string; monthly: boolean; overdue: boolean };

type Totals = {
  income_millimes: number;
  expense_millimes: number;
  family_sent_millimes: number;
  saved_millimes: number;
  net_millimes: number;
  count: number;
  by_category: { category: string; total_millimes: number }[];
  top_recipients: { name: string; total_millimes: number }[];
};

export type Report = Totals & {
  month: string;
  partial: boolean;
  no_data: boolean;
  data_since: string | null;
  previous: Totals | null;
  previous_complete: boolean;
  trends: { month: string; income_millimes: number; expense_millimes: number; partial: boolean }[];
};

export type Alerts = {
  unusual: { kind: string; transaction_id: string; title: string; amount_millimes: number; typical_millimes: number | null; occurred_at: string }[];
  recurring: { title: string; typical_millimes: number; months: number; last_date: string }[];
};

export type Tip = { kind: string; title: string; text: string };

export type AvatarSuggestion = {
  face_found: boolean;
  usable?: boolean;
  reason?: string;
  appearance?: Appearance;
  detected?: Record<string, { value: string }>;
  unreadable?: string[];
  not_detected?: string[];
  note?: string;
};

export type AvatarCatalog = {
  bases: { id: string; label: string }[];
  /** swatch: the colour as it will look on the avatar; color is only the multiplier. */
  skin: { id: string; color: string; swatch?: string }[];
  hair: { id: string; color: string; swatch?: string }[];
  eyes: { id: string; color: string }[];
  outfit: { id: string; color: string }[];
  glasses: string[];
  default: Appearance;
};
