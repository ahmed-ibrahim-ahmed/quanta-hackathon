-- ============================================================================
-- QUANTA — PHASE 4: SECURITY HARDENING & MISSING RPC MIGRATION
-- Run in Supabase SQL Editor AFTER Phase 3 migration is confirmed working.
-- Date: March 2026
-- ============================================================================
-- PATCHES:
--   V-SEC-01: Create upgrade_to_merchant RPC function (P0 — listing creation broken)
--   V-SEC-02: Enforce images array length constraint (P1 — abuse vector)
--   V-SEC-03: Enforce currency CHECK constraint (P2 — data integrity)
--   V-DB-01:  Fix listing limit TOCTOU race with advisory lock (P2)
--   V-DB-04:  Deactivate excess listings on subscription downgrade (P2)
--   V-QUOTA-02: Tighten analytics throttle (P2 — unbounded table growth)
-- ============================================================================

BEGIN;

-- ============================================================================
-- PATCH V-SEC-01: CREATE upgrade_to_merchant RPC
-- ============================================================================
-- PROBLEM: authStore.ts calls supabase.rpc('upgrade_to_merchant') but the
--          function does not exist. The entire listing creation flow is broken
--          for new BUYER users.
-- SOLUTION: A SECURITY DEFINER function that safely upgrades BUYER → MERCHANT.
--           Only the user themselves can invoke it (user_id must match auth.uid()).
-- ============================================================================

CREATE OR REPLACE FUNCTION public.upgrade_to_merchant(user_id UUID)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- Guard: only the authenticated user can upgrade themselves
  IF auth.uid() IS NULL OR auth.uid() != user_id THEN
    RAISE EXCEPTION 'Unauthorized: you can only upgrade your own account'
      USING ERRCODE = '42501'; -- insufficient_privilege
  END IF;

  -- Only upgrade if currently a BUYER — idempotent for MERCHANT/ADMIN
  UPDATE public.profiles
  SET role = 'MERCHANT',
      updated_at = NOW()
  WHERE id = user_id
    AND role = 'BUYER';
END;
$$;

-- Grant execute to authenticated users (anon cannot upgrade)
REVOKE ALL ON FUNCTION public.upgrade_to_merchant(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.upgrade_to_merchant(UUID) TO authenticated;

COMMENT ON FUNCTION public.upgrade_to_merchant IS
  'Self-service role upgrade from BUYER to MERCHANT. Requires auth.uid() = user_id.';


-- ============================================================================
-- PATCH V-SEC-02: IMAGES ARRAY LENGTH CONSTRAINT
-- ============================================================================
-- PROBLEM: listings.images is TEXT[] with no length limit. A malicious API
--          caller can INSERT a listing with 10,000 image URLs.
-- SOLUTION: CHECK constraint limiting array to 10 elements max.
-- ============================================================================

DO $$
BEGIN
  ALTER TABLE public.listings
    ADD CONSTRAINT check_images_max_length
    CHECK (array_length(images, 1) IS NULL OR array_length(images, 1) <= 10);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;


-- ============================================================================
-- PATCH V-SEC-03: CURRENCY CHECK CONSTRAINT
-- ============================================================================
-- PROBLEM: currency is TEXT with no validation. A direct API call can insert
--          'USD', 'BTC', or any arbitrary string.
-- SOLUTION: CHECK constraint allowing only valid currencies.
-- ============================================================================

DO $$
BEGIN
  ALTER TABLE public.listings
    ADD CONSTRAINT check_currency_valid
    CHECK (currency IN ('SDG', 'USD', 'SAR', 'AED', 'EGP'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;


-- ============================================================================
-- PATCH V-DB-01: LISTING LIMIT TOCTOU FIX WITH ADVISORY LOCK
-- ============================================================================
-- PROBLEM: Two concurrent INSERTs can both pass the listing count check
--          because the SELECT COUNT(*) runs before either commits.
-- SOLUTION: Add an advisory lock keyed on merchant_id to serialize inserts.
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
  -- Advisory lock keyed on merchant_id prevents concurrent inserts from
  -- racing past the count check. The lock is released at transaction end.
  PERFORM pg_advisory_xact_lock(hashtext('listing_limit_' || NEW.merchant_id::text));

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

-- Re-create the trigger (idempotent)
DROP TRIGGER IF EXISTS enforce_listing_limit ON public.listings;
CREATE TRIGGER enforce_listing_limit
  BEFORE INSERT ON public.listings
  FOR EACH ROW
  EXECUTE FUNCTION public.check_listing_limit();


-- ============================================================================
-- PATCH V-DB-04: DEACTIVATE EXCESS LISTINGS ON TIER DOWNGRADE
-- ============================================================================
-- PROBLEM: A PRO merchant with 50 listings downgrades to FREE (limit: 5).
--          All 50 remain active. The limit trigger only fires on INSERT.
-- SOLUTION: AFTER UPDATE trigger on profiles that hides excess listings
--           when subscription_tier changes to a lower tier.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.enforce_listing_limit_on_downgrade()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  max_allowed INTEGER;
  excess_count INTEGER;
BEGIN
  -- Only fire when subscription_tier actually changed
  IF OLD.subscription_tier = NEW.subscription_tier THEN
    RETURN NEW;
  END IF;

  -- Only process downgrades (ELITE→PRO, ELITE→FREE, PRO→FREE)
  max_allowed := CASE NEW.subscription_tier
    WHEN 'FREE'  THEN 5
    WHEN 'PRO'   THEN 50
    WHEN 'ELITE' THEN 500
    ELSE 5
  END;

  -- Count active listings exceeding the new limit
  SELECT COUNT(*) - max_allowed INTO excess_count
  FROM public.listings
  WHERE merchant_id = NEW.id
    AND status = 'ACTIVE';

  IF excess_count > 0 THEN
    -- Hide the oldest excess listings (FIFO — newest survive)
    UPDATE public.listings
    SET status = 'HIDDEN',
        updated_at = NOW()
    WHERE id IN (
      SELECT id FROM public.listings
      WHERE merchant_id = NEW.id
        AND status = 'ACTIVE'
      ORDER BY created_at ASC
      LIMIT excess_count
    );
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS enforce_listing_limit_on_tier_change ON public.profiles;
CREATE TRIGGER enforce_listing_limit_on_tier_change
  AFTER UPDATE OF subscription_tier ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_listing_limit_on_downgrade();


-- ============================================================================
-- PATCH V-QUOTA-02: TIGHTEN ANALYTICS INSERT THROTTLE
-- ============================================================================
-- Add a tighter per-visitor throttle: max 5 events per visitor per listing
-- per 15 minutes (instead of 20/hour). This limits abuse surface.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.throttle_analytics_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  recent_count INTEGER;
BEGIN
  -- Skip throttle if no visitor_id (anonymous basic tracking)
  IF NEW.visitor_id IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT COUNT(*) INTO recent_count
  FROM public.leads_analytics
  WHERE visitor_id = NEW.visitor_id
    AND listing_id = NEW.listing_id
    AND action_type = NEW.action_type
    AND created_at > NOW() - INTERVAL '15 minutes';

  IF recent_count >= 5 THEN
    -- Silently drop the duplicate event (don't raise an error)
    RETURN NULL;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS throttle_analytics ON public.leads_analytics;
CREATE TRIGGER throttle_analytics
  BEFORE INSERT ON public.leads_analytics
  FOR EACH ROW
  EXECUTE FUNCTION public.throttle_analytics_insert();


-- ============================================================================
-- VERIFICATION QUERIES
-- ============================================================================

-- ============================================================================
-- PATCH V-SEC-04: PHONE NUMBER FORMAT CONSTRAINT
-- ============================================================================
-- PROBLEM: profiles.phone_number and whatsapp_number accept any string.
--          A malicious user can impersonate any phone number (social engineering).
-- SOLUTION: CHECK constraint enforcing +249XXXXXXXXX format or NULL.
-- ============================================================================

DO $$
BEGIN
  ALTER TABLE public.profiles
    ADD CONSTRAINT check_phone_format
    CHECK (phone_number IS NULL OR phone_number ~ '^\+249\d{9}$');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE public.profiles
    ADD CONSTRAINT check_whatsapp_format
    CHECK (whatsapp_number IS NULL OR whatsapp_number ~ '^\+249\d{9}$');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- ============================================================================
-- PATCH V-SEC-05: DESCRIPTION LENGTH CONSTRAINT
-- ============================================================================
-- PROBLEM: listings.description has no DB-level length limit. Client enforces
--          2000 chars but a direct API call can insert megabytes of text.
-- SOLUTION: CHECK constraint matching the client validation.
-- ============================================================================

DO $$
BEGIN
  ALTER TABLE public.listings
    ADD CONSTRAINT check_description_length
    CHECK (description IS NULL OR char_length(description) <= 2000);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- ============================================================================
-- PATCH V-SEC-06: MODEL NAME LENGTH CONSTRAINT
-- ============================================================================

DO $$
BEGIN
  ALTER TABLE public.listings
    ADD CONSTRAINT check_model_length
    CHECK (char_length(model) <= 200);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- ============================================================================
-- PATCH V-SEC-07: PRICE RANGE CONSTRAINT
-- ============================================================================
-- Prevent negative/zero prices and absurdly high values that could indicate
-- integer overflow attacks or data corruption.
-- ============================================================================

DO $$
BEGIN
  ALTER TABLE public.listings
    ADD CONSTRAINT check_price_range
    CHECK (price > 0 AND price <= 999999999);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- ============================================================================
-- VERIFICATION QUERIES
-- ============================================================================
-- Test V-SEC-01:
--   SELECT public.upgrade_to_merchant(auth.uid());
--   -- Should succeed for BUYER, no-op for MERCHANT/ADMIN
--
-- Test V-SEC-02:
--   INSERT INTO public.listings (merchant_id, brand, model, condition, price, images)
--   VALUES ('<uuid>', 'APPLE', 'Test', 'NEW', 100, ARRAY(SELECT generate_series(1,11)::text));
--   -- Should fail with CHECK constraint violation
--
-- Test V-SEC-03:
--   INSERT INTO public.listings (merchant_id, brand, model, condition, price, currency)
--   VALUES ('<uuid>', 'APPLE', 'Test', 'NEW', 100, 'BTC');
--   -- Should fail with CHECK constraint violation
-- ============================================================================

COMMIT;
