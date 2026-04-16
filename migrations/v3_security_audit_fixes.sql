-- ============================================================================
-- QUANTA v3.0 — SECURITY AUDIT REMEDIATION MIGRATION
-- Run in Supabase SQL Editor AFTER v2_merchant_dashboard.sql is confirmed.
-- Date: March 2026
-- ============================================================================
-- This migration addresses findings from the comprehensive security audit.
--
-- ⚠️  IMPORTANT: Execute this in TWO STEPS just like v2.
--     STEP 1: Run everything between "BEGIN STEP 1" and "END STEP 1".
--     STEP 2: Run everything between "BEGIN STEP 2" and "END STEP 2".
--
-- STEP 1 adds columns.
-- STEP 2 creates policies, triggers, functions, and constraint changes.
-- ============================================================================


-- ============================================================================
-- STEP 1 — STRUCTURAL CHANGES (new columns)
-- ============================================================================

-- P2-04: Add sold_at column to track the actual sale timestamp
-- (updated_at is unreliable because any edit bumps it)
ALTER TABLE public.listings ADD COLUMN IF NOT EXISTS sold_at TIMESTAMPTZ;

COMMENT ON COLUMN public.listings.sold_at IS
  'Set by trigger when status transitions to SOLD. Used for validated sales count.';

-- P0-01: Make lead_id nullable on merchant_lead_notes so it can survive purge
ALTER TABLE public.merchant_lead_notes ALTER COLUMN lead_id DROP NOT NULL;

-- ============================================================================
-- END STEP 1 — COMMIT, THEN RUN STEP 2
-- ============================================================================




-- ============================================================================
-- STEP 2 — POLICIES, TRIGGERS, FUNCTIONS, CONSTRAINTS
-- ============================================================================

BEGIN;

-- ============================================================================
-- FIX P0-01: merchant_lead_notes CASCADE → SET NULL
-- ============================================================================
-- PROBLEM: The nightly cron purges leads_analytics rows, which cascades
--          and silently deletes all merchant CRM annotations (lead notes).
-- FIX: Change ON DELETE CASCADE to ON DELETE SET NULL so notes survive.
-- ============================================================================

-- Drop the existing FK constraint and recreate with SET NULL
ALTER TABLE public.merchant_lead_notes
  DROP CONSTRAINT IF EXISTS merchant_lead_notes_lead_id_fkey;

ALTER TABLE public.merchant_lead_notes
  ADD CONSTRAINT merchant_lead_notes_lead_id_fkey
  FOREIGN KEY (lead_id) REFERENCES public.leads_analytics(id)
  ON DELETE SET NULL;

-- Also drop and recreate the UNIQUE constraint to handle nullable lead_id
-- (PostgreSQL UNIQUE allows multiple NULLs by default, so this is safe)
ALTER TABLE public.merchant_lead_notes
  DROP CONSTRAINT IF EXISTS merchant_lead_notes_lead_id_merchant_id_key;

ALTER TABLE public.merchant_lead_notes
  ADD CONSTRAINT merchant_lead_notes_lead_merchant_key
  UNIQUE (lead_id, merchant_id);


-- ============================================================================
-- FIX P0-02: Restrict merchant_settings SELECT — protect KYC documents
-- ============================================================================
-- PROBLEM: USING(true) exposes kyc_document_url to everyone.
-- FIX: Public can read business-facing columns via a view.
--      Direct table SELECT restricted to owner + admin only.
-- ============================================================================

-- Drop the overly permissive public read policy
DROP POLICY IF EXISTS "Public can read merchant settings" ON public.merchant_settings;

-- Owners can read all their own settings (including KYC)
CREATE POLICY "Merchants can read own settings"
  ON public.merchant_settings FOR SELECT
  USING (auth.uid() = merchant_id);

-- Admins can read all settings
CREATE POLICY "Admins can read all settings"
  ON public.merchant_settings FOR SELECT
  USING (
    EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role = 'ADMIN')
  );

-- Create a public-safe VIEW for storefront display (excludes KYC)
CREATE OR REPLACE VIEW public.public_merchant_settings AS
  SELECT
    merchant_id,
    cover_image_url,
    business_hours,
    accepted_payments,
    warranty_policy,
    created_at,
    updated_at
  FROM public.merchant_settings;

COMMENT ON VIEW public.public_merchant_settings IS
  'Public-safe view of merchant settings. Excludes kyc_document_url and kyc_status.';


-- ============================================================================
-- FIX P1-01: Listings UPDATE policy — allow DRAFT and RESERVED
-- ============================================================================
-- PROBLEM: Phase 1 migration restricted status to (ACTIVE, SOLD, HIDDEN).
--          v2 added DRAFT and RESERVED but didn't update the UPDATE policy.
--          Merchants cannot publish DRAFTs or manage RESERVED listings.
-- FIX: Recreate the policy with the full set of merchant-allowed statuses.
-- ============================================================================

DROP POLICY IF EXISTS "Merchants can update their own non-banned listings" ON public.listings;

CREATE POLICY "Merchants can update their own non-banned listings"
  ON public.listings
  FOR UPDATE
  USING (
    auth.uid() = merchant_id
    AND status != 'BANNED'
  )
  WITH CHECK (
    auth.uid() = merchant_id
    -- Merchants can set any status EXCEPT banned (admin-only)
    AND status IN ('ACTIVE', 'SOLD', 'HIDDEN', 'DRAFT', 'RESERVED')
    -- Merchants cannot self-promote — is_promoted is admin/payment-gated
    AND is_promoted = (SELECT l.is_promoted FROM public.listings l WHERE l.id = listings.id)
    AND promoted_until IS NOT DISTINCT FROM (SELECT l.promoted_until FROM public.listings l WHERE l.id = listings.id)
  );


-- ============================================================================
-- FIX P1-04: Billing amount validation — minimum amounts per transaction type
-- ============================================================================
-- PROBLEM: No server-side validation that amount matches the package price.
--          A merchant can submit ELITE subscription at 1 SDG.
-- FIX: BEFORE INSERT trigger that validates minimum amounts.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.validate_billing_amount()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  min_amount NUMERIC;
BEGIN
  -- Define minimum amounts per transaction type
  min_amount := CASE NEW.transaction_type
    WHEN 'SUBSCRIPTION_PRO'   THEN 5000
    WHEN 'SUBSCRIPTION_ELITE' THEN 15000
    WHEN 'PROMOTION_BOOST'    THEN 2000
    ELSE 0
  END;

  IF NEW.amount < min_amount THEN
    RAISE EXCEPTION 'المبلغ (%) أقل من الحد الأدنى المطلوب (%) لنوع العملية (%)',
      NEW.amount, min_amount, NEW.transaction_type
      USING ERRCODE = 'P0001';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS validate_billing ON public.billing_ledger;
CREATE TRIGGER validate_billing
  BEFORE INSERT ON public.billing_ledger
  FOR EACH ROW
  EXECUTE FUNCTION public.validate_billing_amount();


-- ============================================================================
-- FIX P2-04: sold_at trigger — sets timestamp when status → SOLD
-- ============================================================================
-- PROBLEM: get_validated_sales_count uses updated_at which is unreliable.
-- FIX: A dedicated sold_at column set by trigger on status transition.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.set_sold_at_timestamp()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  -- Set sold_at when status transitions TO 'SOLD'
  IF NEW.status = 'SOLD' AND (OLD.status IS NULL OR OLD.status != 'SOLD') THEN
    NEW.sold_at = NOW();
  END IF;
  -- Clear sold_at if status transitions AWAY from SOLD (re-listing)
  IF NEW.status != 'SOLD' AND OLD.status = 'SOLD' THEN
    NEW.sold_at = NULL;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS set_sold_at ON public.listings;
CREATE TRIGGER set_sold_at
  BEFORE UPDATE OF status ON public.listings
  FOR EACH ROW
  EXECUTE FUNCTION public.set_sold_at_timestamp();

-- Backfill sold_at for existing SOLD listings (use updated_at as best approximation)
UPDATE public.listings
SET sold_at = updated_at
WHERE status = 'SOLD' AND sold_at IS NULL;


-- Update the validated sales count function to use sold_at
CREATE OR REPLACE FUNCTION public.get_validated_sales_count(p_merchant_id UUID)
RETURNS INTEGER
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  validated_count INTEGER;
BEGIN
  SELECT COUNT(*)::INTEGER INTO validated_count
  FROM public.listings l
  WHERE l.merchant_id = p_merchant_id
    AND l.status = 'SOLD'
    AND l.sold_at IS NOT NULL
    -- Must have been listed for at least 24 hours before being sold
    AND (l.sold_at - l.created_at) >= INTERVAL '24 hours'
    -- Must have at least 1 lead event from a unique visitor
    AND EXISTS (
      SELECT 1
      FROM public.leads_analytics la
      WHERE la.listing_id = l.id
        AND la.visitor_id IS NOT NULL
      GROUP BY la.visitor_id
      HAVING COUNT(*) >= 1
    );

  RETURN validated_count;
END;
$$;


-- ============================================================================
-- FIX P2-06: Auto-upgrade subscription on billing approval
-- ============================================================================
-- PROBLEM: When admin approves a billing entry, subscription_tier is NOT
--          automatically updated. Merchants pay but don't get their tier.
-- FIX: AFTER UPDATE trigger on billing_ledger that upgrades the profile.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.apply_billing_approval()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- Only fire when status transitions to APPROVED
  IF NEW.status = 'APPROVED' AND OLD.status != 'APPROVED' THEN
    -- Handle subscription upgrades
    IF NEW.transaction_type IN ('SUBSCRIPTION_PRO', 'SUBSCRIPTION_ELITE') THEN
      UPDATE public.profiles
      SET
        subscription_tier = CASE NEW.transaction_type
          WHEN 'SUBSCRIPTION_PRO'   THEN 'PRO'::public.subscription_tier
          WHEN 'SUBSCRIPTION_ELITE' THEN 'ELITE'::public.subscription_tier
        END,
        subscription_expires_at = NOW() + INTERVAL '30 days',
        updated_at = NOW()
      WHERE id = NEW.merchant_id;
    END IF;

    -- Handle promotion boosts
    IF NEW.transaction_type = 'PROMOTION_BOOST' THEN
      -- Promote all the merchant's active listings for 7 days
      -- (In production, this might target specific listings via a separate field)
      UPDATE public.listings
      SET
        is_promoted = TRUE,
        promoted_until = NOW() + INTERVAL '7 days',
        updated_at = NOW()
      WHERE merchant_id = NEW.merchant_id
        AND status = 'ACTIVE'
        AND (promoted_until IS NULL OR promoted_until < NOW());
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_billing_approved ON public.billing_ledger;
CREATE TRIGGER on_billing_approved
  AFTER UPDATE OF status ON public.billing_ledger
  FOR EACH ROW
  EXECUTE FUNCTION public.apply_billing_approval();


-- ============================================================================
-- FIX P1-03: Subscription expiry function for GitHub Actions cron
-- ============================================================================
-- PROBLEM: No automated enforcement of subscription_expires_at.
--          Merchants get perpetual PRO/ELITE after one payment.
-- FIX: An RPC function that downgrades expired subscriptions.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.expire_subscriptions()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  affected_count INTEGER;
BEGIN
  UPDATE public.profiles
  SET
    subscription_tier = 'FREE'::public.subscription_tier,
    subscription_expires_at = NULL,
    updated_at = NOW()
  WHERE subscription_tier != 'FREE'
    AND subscription_expires_at IS NOT NULL
    AND subscription_expires_at < NOW();

  GET DIAGNOSTICS affected_count = ROW_COUNT;

  -- The enforce_listing_limit_on_downgrade trigger will automatically
  -- hide excess listings for downgraded merchants.

  RAISE NOTICE 'Expired % subscription(s)', affected_count;
  RETURN affected_count;
END;
$$;

-- Only the service role key (GitHub Actions) should call this
REVOKE ALL ON FUNCTION public.expire_subscriptions() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.expire_subscriptions() TO service_role;

COMMENT ON FUNCTION public.expire_subscriptions IS
  'Downgrades expired PRO/ELITE subscriptions to FREE. Called nightly by GitHub Actions.';


-- ============================================================================
-- FIX P2-06 (supplementary): Promotion expiry function
-- ============================================================================
-- Also handle promoted_until expiry while we're at it

CREATE OR REPLACE FUNCTION public.expire_promotions()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  affected_count INTEGER;
BEGIN
  UPDATE public.listings
  SET
    is_promoted = FALSE,
    promoted_until = NULL,
    updated_at = NOW()
  WHERE is_promoted = TRUE
    AND promoted_until IS NOT NULL
    AND promoted_until < NOW();

  GET DIAGNOSTICS affected_count = ROW_COUNT;
  RAISE NOTICE 'Expired % promotion(s)', affected_count;
  RETURN affected_count;
END;
$$;

REVOKE ALL ON FUNCTION public.expire_promotions() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.expire_promotions() TO service_role;


-- ============================================================================
-- VERIFICATION QUERIES
-- ============================================================================
-- Test P0-01 (lead_id is now nullable, FK is SET NULL):
--   SELECT conname, confdeltype FROM pg_constraint
--   WHERE conname = 'merchant_lead_notes_lead_id_fkey';
--   -- confdeltype should be 'n' (SET NULL)
--
-- Test P0-02 (KYC not publicly readable):
--   SET ROLE anon;
--   SELECT kyc_document_url FROM public.merchant_settings LIMIT 1;
--   -- Should fail with RLS violation
--   SELECT warranty_policy FROM public.public_merchant_settings LIMIT 1;
--   -- Should succeed (public view)
--
-- Test P1-01 (DRAFT→ACTIVE allowed):
--   -- Merchant with a DRAFT listing should be able to UPDATE status to ACTIVE
--
-- Test P1-04 (billing amount validation):
--   INSERT INTO public.billing_ledger (merchant_id, transaction_type, amount)
--   VALUES ('<uuid>', 'SUBSCRIPTION_ELITE', 1);
--   -- Should fail: amount 1 < minimum 15000
--
-- Test P2-04 (sold_at trigger):
--   UPDATE public.listings SET status = 'SOLD' WHERE id = '<test-listing>';
--   SELECT sold_at FROM public.listings WHERE id = '<test-listing>';
--   -- sold_at should be set to NOW()
--
-- Test P2-06 (auto-upgrade):
--   UPDATE public.billing_ledger SET status = 'APPROVED'
--   WHERE id = '<test-billing-entry>';
--   SELECT subscription_tier FROM public.profiles
--   WHERE id = '<merchant-id>';
--   -- Should be PRO or ELITE
-- ============================================================================

COMMIT;
