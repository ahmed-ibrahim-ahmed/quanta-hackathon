-- ============================================================================
-- QUANTA — PHASE 3 BUSINESS LOGIC CONTROLS MIGRATION
-- Run in Supabase SQL Editor AFTER Phase 2 migration is confirmed working.
-- Date: March 2026
-- ============================================================================
-- PATCHES:
--   L-02:  Enforce listing limits per subscription tier
--   L-03:  Fix analytics aggregation double-run data loss
--   V-15:  Add text field length constraints (model, description)
-- ============================================================================

BEGIN;

-- ============================================================================
-- PATCH L-02: LISTING LIMITS BY SUBSCRIPTION TIER
-- ============================================================================
-- PROBLEM: No enforcement of listing caps. A FREE-tier merchant can post
--          unlimited listings, removing all incentive to upgrade.
-- SOLUTION: BEFORE INSERT trigger that checks current listing count
--           against the tier limit. Rejects with a clear error if exceeded.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.check_listing_limit()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  current_count INTEGER;
  max_allowed   INTEGER;
  tier          public.subscription_tier;
BEGIN
  -- Get current non-banned listing count for this merchant
  SELECT COUNT(*) INTO current_count
  FROM public.listings
  WHERE merchant_id = NEW.merchant_id
    AND status != 'BANNED';

  -- Get the merchant's subscription tier
  SELECT subscription_tier INTO tier
  FROM public.profiles
  WHERE id = NEW.merchant_id;

  -- Define limits per tier
  max_allowed := CASE tier
    WHEN 'FREE'  THEN 5
    WHEN 'PRO'   THEN 50
    WHEN 'ELITE' THEN 500
    ELSE 5  -- default to FREE limit if somehow null
  END;

  IF current_count >= max_allowed THEN
    RAISE EXCEPTION 'تم الوصول للحد الأقصى من الإعلانات (%) لباقتك الحالية (%). قم بترقية اشتراكك لإضافة المزيد.',
      max_allowed, tier
      USING ERRCODE = 'P0001';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS enforce_listing_limit ON public.listings;
CREATE TRIGGER enforce_listing_limit
  BEFORE INSERT ON public.listings
  FOR EACH ROW
  EXECUTE FUNCTION public.check_listing_limit();


-- ============================================================================
-- PATCH L-03: FIX ANALYTICS AGGREGATION — PREVENT DATA LOSS ON DOUBLE-RUN
-- ============================================================================
-- PROBLEM: If the cron job runs twice, the second run overwrites the daily
--          summary with only the new (post-purge) rows, losing aggregated data.
-- SOLUTION:
--   1. Use GREATEST() to never decrease counts in ON CONFLICT.
--   2. Use an advisory lock to prevent concurrent runs.
--   3. Wrap aggregate + delete in a single operation using the same WHERE
--      snapshot (CTE) to prevent losing rows inserted between steps.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.aggregate_and_purge_analytics()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    cutoff_date DATE := CURRENT_DATE - INTERVAL '2 days';
BEGIN
    -- Advisory lock: prevent concurrent runs from overlapping
    PERFORM pg_advisory_xact_lock(hashtext('analytics_aggregation'));

    -- Use a CTE to snapshot the rows being aggregated, then delete only those.
    -- This prevents losing rows inserted between the aggregate and delete steps.
    WITH rows_to_aggregate AS (
      SELECT id, merchant_id, listing_id, action_type,
             created_at::DATE AS event_date, visitor_id
      FROM public.leads_analytics
      WHERE created_at::DATE <= cutoff_date
    ),
    aggregated AS (
      INSERT INTO public.leads_analytics_daily
          (merchant_id, listing_id, action_type, event_date, unique_visitors, total_events)
      SELECT
          merchant_id,
          listing_id,
          action_type,
          event_date,
          COUNT(DISTINCT visitor_id) AS unique_visitors,
          COUNT(*) AS total_events
      FROM rows_to_aggregate
      GROUP BY merchant_id, listing_id, action_type, event_date
      ON CONFLICT (merchant_id, listing_id, action_type, event_date)
      DO UPDATE SET
          -- GREATEST ensures we never accidentally decrease counts on re-run
          unique_visitors = GREATEST(leads_analytics_daily.unique_visitors, EXCLUDED.unique_visitors),
          total_events    = GREATEST(leads_analytics_daily.total_events, EXCLUDED.total_events)
      RETURNING 1
    )
    -- Delete ONLY the rows we just aggregated (by their snapshot IDs)
    DELETE FROM public.leads_analytics
    WHERE id IN (SELECT id FROM rows_to_aggregate);

    RAISE NOTICE 'Analytics aggregated and purged up to %', cutoff_date;
END;
$$;


-- ============================================================================
-- PATCH V-15: TEXT FIELD LENGTH CONSTRAINTS
-- ============================================================================
-- PROBLEM: model and description have no max length. A malicious merchant
--          can POST a 100MB description to bloat the DB.
-- SOLUTION: DB-level CHECK constraints.
-- ============================================================================

-- model: max 200 chars (e.g., "iPhone 15 Pro Max 256GB Space Black" = 36 chars)
DO $$
BEGIN
  ALTER TABLE public.listings
    ADD CONSTRAINT check_model_max_length
    CHECK (length(model) <= 200);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- description: max 2000 chars (generous for a phone listing)
DO $$
BEGIN
  ALTER TABLE public.listings
    ADD CONSTRAINT check_description_max_length
    CHECK (description IS NULL OR length(description) <= 2000);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- full_name on profiles: max 100 chars
DO $$
BEGIN
  ALTER TABLE public.profiles
    ADD CONSTRAINT check_fullname_max_length
    CHECK (full_name IS NULL OR length(full_name) <= 100);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- visitor_id on leads_analytics: max 100 chars (enforced in RLS too, belt-and-suspenders)
DO $$
BEGIN
  ALTER TABLE public.leads_analytics
    ADD CONSTRAINT check_visitor_id_max_length
    CHECK (visitor_id IS NULL OR length(visitor_id) <= 100);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;


-- ============================================================================
-- VERIFICATION
-- ============================================================================
-- Test L-02 (ensure a FREE merchant with 5 listings is blocked):
--   INSERT INTO public.listings (merchant_id, brand, model, condition, price)
--   VALUES ('<free-merchant-uuid>', 'APPLE', 'Test', 'NEW', 100);
--   -- Should fail with: "تم الوصول للحد الأقصى من الإعلانات (5)..."
--
-- Test V-15:
--   INSERT INTO public.listings (merchant_id, brand, model, condition, price)
--   VALUES ('<uuid>', 'APPLE', repeat('x', 201), 'NEW', 100);
--   -- Should fail with CHECK constraint violation
-- ============================================================================

COMMIT;
