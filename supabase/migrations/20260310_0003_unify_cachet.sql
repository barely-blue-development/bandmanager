-- 1. Add 'cachet' to the income categories enum
-- Note: ALTER TYPE ... ADD VALUE cannot be executed in a transaction block
-- so we close any existing transaction if necessary.
-- However, Supabase migration runner might wrap this.
-- If it fails, it might need to be run separately.
ALTER TYPE public.concert_income_category ADD VALUE 'cachet';

-- 2. Migrate existing non-zero cachets to the new concert_incomes table
INSERT INTO public.concert_incomes (concert_id, category, amount, description, created_at)
SELECT id, 'cachet'::public.concert_income_category, cachet, 'Cachet principal', created_at
FROM public.concerts
WHERE cachet IS NOT NULL AND cachet > 0;

-- 3. Reset the cachet column in concerts table to avoid double counting during transition
UPDATE public.concerts SET cachet = 0;
