-- Create party type enum
CREATE TYPE transaction_party_type AS ENUM ('band', 'member', 'external');

-- Create concert_transactions table replacing concert_expenses + concert_incomes
CREATE TABLE public.concert_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  concert_id UUID NOT NULL REFERENCES public.concerts(id) ON DELETE CASCADE,
  payer TEXT NOT NULL,
  payer_type transaction_party_type NOT NULL,
  beneficiary TEXT NOT NULL,
  beneficiary_type transaction_party_type NOT NULL,
  amount NUMERIC NOT NULL DEFAULT 0 CHECK (amount >= 0),
  reimbursable BOOLEAN NOT NULL DEFAULT FALSE,
  description TEXT,
  source_table TEXT,
  source_id UUID,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  created_by UUID REFERENCES auth.users(id)
);

CREATE INDEX idx_concert_transactions_concert ON public.concert_transactions(concert_id);
CREATE UNIQUE INDEX concert_transactions_source_unique
  ON public.concert_transactions(concert_id, source_table, source_id)
  WHERE source_table IS NOT NULL AND source_id IS NOT NULL;

ALTER TABLE public.concert_transactions ENABLE ROW LEVEL SECURITY;

-- Add transaction_id FK to parking and captation
ALTER TABLE public.concert_parking ADD COLUMN transaction_id UUID REFERENCES public.concert_transactions(id) ON DELETE SET NULL;
ALTER TABLE public.concert_captation ADD COLUMN transaction_id UUID REFERENCES public.concert_transactions(id) ON DELETE SET NULL;

-- Migrate concert_incomes → concert_transactions (payer=external, beneficiary=band)
INSERT INTO public.concert_transactions (concert_id, payer, payer_type, beneficiary, beneficiary_type, amount, reimbursable, description, source_table, source_id, created_at, updated_at, created_by)
SELECT
  concert_id,
  COALESCE(NULLIF(TRIM(description), ''), category::TEXT),
  'external'::transaction_party_type,
  'band',
  'band'::transaction_party_type,
  COALESCE(amount, 0),
  FALSE,
  description,
  NULL,
  NULL,
  created_at,
  COALESCE(updated_at, created_at),
  created_by
FROM public.concert_incomes;

-- Migrate concert_expenses → concert_transactions (payer=band, beneficiary=external)
INSERT INTO public.concert_transactions (concert_id, payer, payer_type, beneficiary, beneficiary_type, amount, reimbursable, description, source_table, source_id, created_at, updated_at, created_by)
SELECT
  concert_id,
  'band',
  'band'::transaction_party_type,
  COALESCE(NULLIF(TRIM(description), ''), category::TEXT),
  'external'::transaction_party_type,
  COALESCE(amount, 0),
  FALSE,
  description,
  source_table,
  source_id,
  created_at,
  COALESCE(updated_at, created_at),
  created_by
FROM public.concert_expenses;

-- Update parking transaction_id from migrated transactions
UPDATE public.concert_parking cp
SET transaction_id = ct.id
FROM public.concert_transactions ct
WHERE ct.source_table = 'concert_parking'
  AND ct.source_id = cp.id;

-- Update captation transaction_id from migrated transactions
UPDATE public.concert_captation cc
SET transaction_id = ct.id
FROM public.concert_transactions ct
WHERE ct.source_table = 'concert_captation'
  AND ct.source_id = cc.id;

-- Drop old expense_id columns from parking and captation
ALTER TABLE public.concert_parking DROP COLUMN IF EXISTS expense_id;
ALTER TABLE public.concert_captation DROP COLUMN IF EXISTS expense_id;

-- Drop old tables (cascade handles remaining references)
DROP TABLE IF EXISTS public.concert_incomes;
DROP TABLE IF EXISTS public.concert_expenses;

-- Drop old enums (ignore if referenced elsewhere)
DROP TYPE IF EXISTS expense_category;
DROP TYPE IF EXISTS concert_income_category;

-- RLS policies for concert_transactions
DROP POLICY IF EXISTS "Active users can read concert_transactions" ON public.concert_transactions;
CREATE POLICY "Active users can read concert_transactions"
  ON public.concert_transactions
  FOR SELECT
  TO authenticated
  USING (public.is_active_user());

DROP POLICY IF EXISTS "Active users can insert concert_transactions" ON public.concert_transactions;
CREATE POLICY "Active users can insert concert_transactions"
  ON public.concert_transactions
  FOR INSERT
  TO authenticated
  WITH CHECK (public.is_active_user());

DROP POLICY IF EXISTS "Active users can update concert_transactions" ON public.concert_transactions;
CREATE POLICY "Active users can update concert_transactions"
  ON public.concert_transactions
  FOR UPDATE
  TO authenticated
  USING (public.is_active_user())
  WITH CHECK (public.is_active_user());

DROP POLICY IF EXISTS "Active users can delete concert_transactions" ON public.concert_transactions;
CREATE POLICY "Active users can delete concert_transactions"
  ON public.concert_transactions
  FOR DELETE
  TO authenticated
  USING (public.is_active_user());
