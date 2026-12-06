-- CreDo : schéma PostgreSQL de référence (ledger en partie double).
-- À brancher via une implémentation PgRepo qui respecte l'interface src/domain/repo.ts.
CREATE TABLE users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  display_name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_user_id UUID REFERENCES users(id),
  kind TEXT NOT NULL CHECK (kind IN ('user','system','merchant')),
  currency CHAR(3) NOT NULL DEFAULT 'TND'
);
CREATE TABLE transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  category TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Montants en MILLIMES (bigint). Une écriture n'est jamais modifiée ni supprimée.
CREATE TABLE ledger_entries (
  id BIGSERIAL PRIMARY KEY,
  transaction_id UUID NOT NULL REFERENCES transactions(id),
  account_id UUID NOT NULL REFERENCES accounts(id),
  amount_millimes BIGINT NOT NULL CHECK (amount_millimes <> 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ON ledger_entries (account_id);
-- Le solde se CALCULE : SELECT COALESCE(SUM(amount_millimes),0) FROM ledger_entries WHERE account_id = $1
-- Invariant (à vérifier par un job et en test) : SUM(amount_millimes) = 0 par transaction_id.
CREATE RULE ledger_no_update AS ON UPDATE TO ledger_entries DO INSTEAD NOTHING;
CREATE RULE ledger_no_delete AS ON DELETE TO ledger_entries DO INSTEAD NOTHING;

CREATE TABLE contacts (
  user_id UUID NOT NULL REFERENCES users(id),
  contact_user_id UUID NOT NULL REFERENCES users(id),
  display_name TEXT NOT NULL,
  PRIMARY KEY (user_id, contact_user_id)
);
CREATE TABLE pending_operations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id),
  type TEXT NOT NULL CHECK (type IN ('TRANSFER','BILL_PAYMENT','CHILD_ALLOWANCE','CHILD_LIMIT','CHILD_FREEZE')),
  -- Cible selon le type : utilisateur (TRANSFER), facture (BILL_PAYMENT), enfant (CHILD_*). Clé étrangère vérifiée par type.
  target_id UUID NOT NULL,
  target_label TEXT NOT NULL,
  amount_millimes BIGINT NOT NULL CHECK (amount_millimes >= 0),
  fee_millimes BIGINT NOT NULL DEFAULT 0,
  details JSONB,                                   -- CHILD_LIMIT : {period, limitMillimes} ; CHILD_FREEZE : {frozen}
  risk TEXT NOT NULL CHECK (risk IN ('low','medium','high')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','confirmed','cancelled','expired')),
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((type IN ('TRANSFER','BILL_PAYMENT','CHILD_ALLOWANCE')) = (amount_millimes > 0)),
  CHECK ((type IN ('CHILD_LIMIT','CHILD_FREEZE')) = (details IS NOT NULL))
);
CREATE TABLE idempotency_keys (
  user_id UUID NOT NULL, key TEXT NOT NULL, operation_id UUID NOT NULL, result JSONB NOT NULL,
  PRIMARY KEY (user_id, key)
);
-- confirmPending : BEGIN; SELECT ... FROM pending_operations WHERE id=$1 AND user_id=$2 FOR UPDATE;
--   verrouiller aussi le compte payeur (pg_advisory_xact_lock ou ligne de solde) AVANT de lire le solde ; COMMIT.
CREATE TABLE audit_log (
  id BIGSERIAL PRIMARY KEY, user_id UUID, action TEXT NOT NULL, details JSONB, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---- Factures (données d'un fournisseur AUTORISÉ ; source 'dev' = fictives, jamais présentées comme réelles) ----
CREATE TABLE bills (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id),
  provider TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('electricite','eau','internet','telephone','autre')),
  reference TEXT NOT NULL,
  amount_millimes BIGINT NOT NULL CHECK (amount_millimes > 0),
  due_date DATE NOT NULL,
  status TEXT NOT NULL DEFAULT 'unpaid' CHECK (status IN ('unpaid','paid')),
  paid_transaction_id UUID REFERENCES transactions(id),
  source TEXT NOT NULL,
  UNIQUE (provider, reference)
);

-- ---- Demandes de paiement QR (afficher un QR ne vaut jamais paiement reçu) ----
CREATE TABLE payment_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id),
  amount_millimes BIGINT NOT NULL CHECK (amount_millimes > 0),
  status TEXT NOT NULL DEFAULT 'awaiting_payment' CHECK (status IN ('awaiting_payment','paid','expired')),
  paid_transaction_id UUID REFERENCES transactions(id),
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---- Famille : profil enfant rattaché au compte VÉRIFIÉ du parent (modèle à valider avec le partenaire de paiement / BCT) ----
CREATE TABLE child_profiles (
  id UUID PRIMARY KEY REFERENCES users(id),        -- l'enfant a son propre compte de ledger (solde alloué)
  parent_user_id UUID NOT NULL REFERENCES users(id),
  display_name TEXT NOT NULL,
  relation TEXT NOT NULL CHECK (relation IN ('son','daughter')),
  frozen BOOLEAN NOT NULL DEFAULT false,
  daily_limit_millimes BIGINT CHECK (daily_limit_millimes > 0),
  weekly_limit_millimes BIGINT CHECK (weekly_limit_millimes > 0),
  monthly_limit_millimes BIGINT CHECK (monthly_limit_millimes > 0),
  per_transaction_limit_millimes BIGINT CHECK (per_transaction_limit_millimes > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ON child_profiles (parent_user_id);
-- Paiement enfant : BEGIN; SELECT ... FROM child_profiles WHERE id=$1 FOR UPDATE; vérifier gel, plafonds glissants
--   (24 h / 7 j / 30 j calculés sur ledger_entries), solde ; écrire ; COMMIT. Jamais côté client.
