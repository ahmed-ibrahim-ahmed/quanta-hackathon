-- ============================================================================
-- QUANTA — PHASE 4: SECURITY HARDENING & DATA CLEANUP
-- Run in Supabase SQL Editor.
-- This script includes PRE-MIGRATION CLEANUP to fix existing data violations.
-- ============================================================================

BEGIN;

-- ============================================================================
-- STEP 0: PRE-MIGRATION DATA CLEANUP (Fixes specific error 23514)
-- ============================================================================

-- 0.1 Clean invalid phone numbers (Set to NULL if format doesn't match +249...)
UPDATE public.profiles
SET phone_number = NULL
WHERE phone_number IS NOT NULL
  AND phone_number !~ '^\+249\d{9}$';

UPDATE public.profiles
SET whatsapp_number = NULL
WHERE whatsapp_number IS NOT NULL
  AND whatsapp_number !~ '^\+249\d{9}$';

-- 0.2 Clean invalid currencies (Default to SDG)
UPDATE public.listings
SET currency = 'SDG'
WHERE currency NOT IN ('SDG', 'USD', 'SAR', 'AED', 'EGP');

-- 0.3 Truncate excessive images (Keep first 10)
UPDATE public.listings
SET images = images[1:10]
WHERE array_length(images, 1) > 10;

-- 0.4 Truncate long descriptions (Keep first 2000 chars)
UPDATE public.listings
SET description = substring(description from 1 for 2000)
WHERE char_length(description) > 2000;

-- 0.5 Fix invalid prices (Cap at 999M, set <=0 to 1)
UPDATE public.listings
SET price = 999999999
WHERE price > 999999999;

UPDATE public.listings
SET price = 1
WHERE price <= 0;

-- ============================================================================
-- PATCH V-SEC-01: CREATE upgrade_to_merchant RPC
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

REVOKE ALL ON FUNCTION public.upgrade_to_merchant(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.upgrade_to_merchant(UUID) TO authenticated;

COMMENT ON FUNCTION public.upgrade_to_merchant IS
  'Self-service role upgrade from BUYER to MERCHANT. Requires auth.uid() = user_id.';


-- ============================================================================
-- PATCH V-SEC-02: IMAGES ARRAY LENGTH CONSTRAINT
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
  -- Advisory lock keyed on merchant_id prevents concurrent inserts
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
    ELSE 5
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
-- PATCH V-DB-04: DEACTIVATE EXCESS LISTINGS ON TIER DOWNGRADE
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
  IF OLD.subscription_tier = NEW.subscription_tier THEN
    RETURN NEW;
  END IF;

  max_allowed := CASE NEW.subscription_tier
    WHEN 'FREE'  THEN 5
    WHEN 'PRO'   THEN 50
    WHEN 'ELITE' THEN 500
    ELSE 5
  END;

  SELECT COUNT(*) - max_allowed INTO excess_count
  FROM public.listings
  WHERE merchant_id = NEW.id
    AND status = 'ACTIVE';

  IF excess_count > 0 THEN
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

CREATE OR REPLACE FUNCTION public.throttle_analytics_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  recent_count INTEGER;
BEGIN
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
-- PATCH V-SEC-04: PHONE NUMBER FORMAT CONSTRAINT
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

DO $$
BEGIN
  ALTER TABLE public.listings
    ADD CONSTRAINT check_price_range
    CHECK (price > 0 AND price <= 999999999);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

COMMIT;
