-- Migration: 011_deep_refactor_vizzotrade.sql
-- Purpose: Deep refactor baseline for buyer trust simplification + richer listing specs
-- Notes:
-- 1) Keeps the existing enum type for compatibility, but enforces a strict 3-state condition model.
-- 2) Adds JSONB additional specs with object validation for dynamic brand-specific fields.

BEGIN;

-- -----------------------------------------------------------------------------
-- 1) Additional specs (dynamic brand-specific fields)
-- -----------------------------------------------------------------------------
ALTER TABLE public.listings
  ADD COLUMN IF NOT EXISTS additional_specs JSONB NOT NULL DEFAULT '{}'::JSONB;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'check_listings_additional_specs_object'
      AND conrelid = 'public.listings'::regclass
  ) THEN
    ALTER TABLE public.listings
      ADD CONSTRAINT check_listings_additional_specs_object
      CHECK (jsonb_typeof(additional_specs) = 'object');
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_listings_additional_specs_gin
  ON public.listings USING GIN (additional_specs);

COMMENT ON COLUMN public.listings.additional_specs IS
  'Dynamic brand-specific device specifications (JSON object). Example: refresh_rate_hz, battery_health_percent, chipset.';

-- -----------------------------------------------------------------------------
-- 2) Condition model simplification (3 states only)
-- -----------------------------------------------------------------------------
-- Legacy rows are normalized into the new 3-state model:
--   NEW                -> NEW
--   USED_LIKE_NEW      -> USED_LIKE_NEW
--   USED_GOOD          -> USED_GOOD
--   USED_FAIR          -> USED_GOOD
--   REFURBISHED        -> USED_GOOD
UPDATE public.listings
SET condition = 'USED_GOOD'::public.phone_condition
WHERE condition IN ('USED_FAIR'::public.phone_condition, 'REFURBISHED'::public.phone_condition);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'check_listings_condition_three_states'
      AND conrelid = 'public.listings'::regclass
  ) THEN
    ALTER TABLE public.listings
      ADD CONSTRAINT check_listings_condition_three_states
      CHECK (
        condition IS NULL
        OR condition IN (
          'NEW'::public.phone_condition,
          'USED_LIKE_NEW'::public.phone_condition,
          'USED_GOOD'::public.phone_condition
        )
      );
  END IF;
END $$;

COMMENT ON CONSTRAINT check_listings_condition_three_states ON public.listings IS
  'Business-level condition model is restricted to NEW, USED_LIKE_NEW, USED_GOOD.';

COMMIT;
