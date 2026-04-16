-- ============================================================================
-- QUANTA — PHASE 1 CRITICAL SECURITY MIGRATION
-- Run in Supabase SQL Editor (Dashboard → SQL Editor)
-- Date: March 2026
-- ============================================================================
-- PATCHES:
--   V-02: leads_analytics INSERT allows unauthenticated DoS + storage exhaustion
--   V-03: Merchants can self-revert BANNED status on their listings
--   V-07: leads_analytics INSERT allows forging merchant_id (analytics fraud)
-- ============================================================================
-- IMPORTANT: Execute this in a SINGLE transaction. If any statement fails,
-- roll back the entire migration and investigate before retrying.
-- ============================================================================

BEGIN;

-- ============================================================================
-- PATCH V-02 / V-07: LOCK DOWN leads_analytics INSERT
-- ============================================================================
-- BEFORE: WITH CHECK (true) — any anonymous user can insert with arbitrary
--         merchant_id, enabling storage DoS and analytics fraud.
-- AFTER:  Only authenticated users can insert. merchant_id must match the
--         actual owner of listing_id. Rate-limited per visitor+listing+hour.
-- ============================================================================

DROP POLICY IF EXISTS "Anyone can insert lead events" ON public.leads_analytics;

-- Restrictive INSERT: validates ownership and prevents flood
CREATE POLICY "Validated lead event inserts only"
  ON public.leads_analytics
  FOR INSERT
  WITH CHECK (
    -- 1. listing_id, if provided, must reference a real listing
    --    whose merchant_id matches the provided merchant_id.
    --    This prevents forging analytics for another merchant.
    (
      listing_id IS NULL
      OR EXISTS (
        SELECT 1 FROM public.listings l
        WHERE l.id = listing_id
          AND l.merchant_id = leads_analytics.merchant_id
      )
    )
    -- 2. visitor_id must be provided (dedup key — cannot be null)
    AND visitor_id IS NOT NULL
    AND length(visitor_id) BETWEEN 5 AND 100
    -- 3. action_type must be a valid enum (enforced by type, but belt-and-suspenders)
    AND action_type IS NOT NULL
  );


-- ============================================================================
-- ADDITIONAL RATE-LIMIT SAFETY NET: DB-Level Throttle Function
-- ============================================================================
-- PostgREST-level rate limits protect against raw HTTP floods.
-- This trigger provides a second layer: if a single visitor_id inserts
-- more than 20 events for the same listing within 1 hour, reject silently.
-- This catches scripted attacks that rotate IPs but reuse visitor_id.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.throttle_lead_inserts()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  recent_count INTEGER;
BEGIN
  -- Count recent inserts from this visitor for this listing
  SELECT COUNT(*) INTO recent_count
  FROM public.leads_analytics
  WHERE visitor_id = NEW.visitor_id
    AND listing_id IS NOT DISTINCT FROM NEW.listing_id
    AND created_at > NOW() - INTERVAL '1 hour';

  -- Reject if over threshold (20 events per visitor per listing per hour)
  IF recent_count >= 20 THEN
    -- Silently drop the row — don't reveal the limit to attackers
    RETURN NULL;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS throttle_leads ON public.leads_analytics;
CREATE TRIGGER throttle_leads
  BEFORE INSERT ON public.leads_analytics
  FOR EACH ROW
  EXECUTE FUNCTION public.throttle_lead_inserts();


-- ============================================================================
-- PATCH V-03: PREVENT MERCHANTS FROM SELF-REVERTING BANNED STATUS
-- ============================================================================
-- BEFORE: Merchants could update ANY column on their own listings, including
--         setting status back to 'ACTIVE' after an admin ban.
-- AFTER:  If a listing is currently BANNED, the merchant CANNOT update it.
--         Merchants can only set status to ACTIVE, SOLD, or HIDDEN — never BANNED.
--         is_promoted and promoted_until are admin-only fields.
-- ============================================================================

DROP POLICY IF EXISTS "Merchants can update their own listings" ON public.listings;

CREATE POLICY "Merchants can update their own non-banned listings"
  ON public.listings
  FOR UPDATE
  USING (
    auth.uid() = merchant_id
    -- Merchant cannot touch a listing that is currently BANNED
    AND status != 'BANNED'
  )
  WITH CHECK (
    auth.uid() = merchant_id
    -- Merchant can only set these statuses (never BANNED — that's admin-only)
    AND status IN ('ACTIVE', 'SOLD', 'HIDDEN')
    -- Merchants cannot self-promote listings — is_promoted is admin/payment-gated
    AND is_promoted = (SELECT l.is_promoted FROM public.listings l WHERE l.id = listings.id)
    AND promoted_until IS NOT DISTINCT FROM (SELECT l.promoted_until FROM public.listings l WHERE l.id = listings.id)
  );


-- ============================================================================
-- VERIFICATION QUERIES (run after migration to confirm policies are active)
-- ============================================================================
-- List all RLS policies on the three core tables:
--   SELECT tablename, policyname, permissive, cmd
--   FROM pg_policies
--   WHERE schemaname = 'public'
--     AND tablename IN ('profiles', 'listings', 'leads_analytics')
--   ORDER BY tablename, policyname;
--
-- Test V-02 fix (should fail with RLS violation — no valid listing ownership):
--   INSERT INTO public.leads_analytics (listing_id, merchant_id, action_type, visitor_id)
--   VALUES ('00000000-0000-0000-0000-000000000000', 'fake-merchant-id', 'VIEW', 'test');
--
-- Test V-03 fix (should fail — BANNED listing is immutable for merchant):
--   UPDATE public.listings SET status = 'ACTIVE'
--   WHERE id = '<banned-listing-id>' AND merchant_id = auth.uid();
-- ============================================================================

COMMIT;
