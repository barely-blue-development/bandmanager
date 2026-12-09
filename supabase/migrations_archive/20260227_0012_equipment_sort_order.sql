-- Ajoute sort_order à la table equipment pour permettre le réordonnancement
ALTER TABLE public.equipment ADD COLUMN IF NOT EXISTS sort_order integer;

-- Initialise l'ordre selon created_at desc (ordre actuel de l'UI)
WITH ranked AS (
  SELECT id,
         ROW_NUMBER() OVER (
           PARTITION BY owner_type,
                        COALESCE(owner_id, '')
           ORDER BY created_at DESC
         ) - 1 AS rn
  FROM public.equipment
)
UPDATE public.equipment e
SET sort_order = r.rn
FROM ranked r
WHERE e.id = r.id;

-- Index pour un tri rapide
CREATE INDEX IF NOT EXISTS idx_equipment_sort_order ON public.equipment(sort_order);
