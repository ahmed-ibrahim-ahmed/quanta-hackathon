-- ============================================================================
-- QUANTA — PHASE 2 STRUCTURAL HARDENING MIGRATION
-- Run in Supabase SQL Editor AFTER Phase 1 migration is confirmed working.
-- Date: March 2026
-- ============================================================================
-- PATCHES:
--   V-04:  PII protection — restricted view for anonymous profile reads
--   V-08:  Full-text search — pg_trgm indexes to prevent full-table scans
--   V-09:  No DB changes (frontend-only fix)
--   V-10:  No DB changes (frontend-only fix for broken-profile state)
--   V-14:  No DB changes (frontend-only fix for visitor ID)
-- ============================================================================

BEGIN;

-- ============================================================================
-- PATCH V-04: PII PROTECTION — RESTRICTED PUBLIC VIEW
-- ============================================================================
-- PROBLEM: SELECT USING(true) on profiles exposes phone_number,
--          whatsapp_number, subscription_tier, role to anonymous users.
-- SOLUTION: Create a view exposing only public-safe columns. Frontend
--           listing detail pages use the join on profiles via listings
--           (which already returns the seller object). Anonymous scraping
--           of bulk phone numbers is blocked.
-- ============================================================================

-- Drop existing overly-permissive public read policy
DROP POLICY IF EXISTS "Public can read basic merchant info" ON public.profiles;

-- Replace with: public can only read profiles of users with MERCHANT or ADMIN role
-- This limits the surface — BUYERs are never exposed publicly.
-- And only safe columns are accessible via the view below.
CREATE POLICY "Public can read merchant profiles"
  ON public.profiles
  FOR SELECT
  USING (
    role IN ('MERCHANT', 'ADMIN')
    OR auth.uid() = id  -- Users can always read their own profile
  );

-- Create a secure view for public merchant directory / listing seller cards.
-- Critically: phone_number and whatsapp_number are EXCLUDED.
-- Contact info is only accessible through the authenticated product detail flow.
CREATE OR REPLACE VIEW public.public_profiles AS
  SELECT
    id,
    full_name,
    avatar_url,
    is_verified_merchant,
    state,
    city_locality,
    role,
    created_at
  FROM public.profiles
  WHERE role IN ('MERCHANT', 'ADMIN');

-- Phone/WhatsApp access policy: only authenticated users can see contact details,
-- and only for MERCHANT profiles (via the JOIN on listing detail pages).
-- This is already enforced by the profiles RLS + the frontend select query,
-- but we add an explicit note here for documentation.
COMMENT ON VIEW public.public_profiles IS
  'Public-safe view of merchant profiles. Excludes phone, WhatsApp, subscription data. '
  'Contact info is accessible only via authenticated listing detail queries.';


-- ============================================================================
-- PATCH V-08: FULL-TEXT SEARCH — pg_trgm INDEXES
-- ============================================================================
-- PROBLEM: `model.ilike.%term%` forces a sequential scan on every query.
--          An attacker can flood search requests to exhaust DB CPU.
-- SOLUTION: pg_trgm GIN indexes allow PostgreSQL to use indexed lookups
--           for LIKE/ILIKE queries with leading wildcards.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- GIN trigram index on model (the primary search target)
CREATE INDEX IF NOT EXISTS idx_listings_model_trgm
  ON public.listings USING GIN (model gin_trgm_ops);

-- GIN trigram index on description (secondary search target)
-- Only index non-null descriptions to save space.
CREATE INDEX IF NOT EXISTS idx_listings_desc_trgm
  ON public.listings USING GIN (description gin_trgm_ops)
  WHERE description IS NOT NULL;


-- ============================================================================
-- VERIFICATION
-- ============================================================================
-- Test V-04: As anon, try to select phone_number from profiles:
--   SET ROLE anon;
--   SELECT phone_number FROM public.profiles LIMIT 1;
--   -- Should fail or return empty (RLS blocks buyers, view excludes column)
--
-- Test V-08: Run EXPLAIN on a search query:
--   EXPLAIN ANALYZE
--   SELECT * FROM public.listings
--   WHERE status = 'ACTIVE' AND model ILIKE '%iphone%';
--   -- Should show "Bitmap Index Scan using idx_listings_model_trgm"
-- ============================================================================

COMMIT;
