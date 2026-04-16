-- ============================================================================
-- AMAN PLATFORM — PRODUCTION DATABASE SCHEMA
-- B2B SaaS Classifieds Platform for the Smartphone Market in Sudan
-- Target: Supabase PostgreSQL (v15+)
-- ============================================================================
-- DEPLOYMENT ORDER: This file is designed to be executed TOP-TO-BOTTOM in a
-- single transaction via the Supabase SQL Editor. Each section depends on
-- the previous one. DO NOT reorder sections.
-- ============================================================================

-- Enable required extensions
-- uuid-ossp: Needed for uuid_generate_v4() as a default PK generator.
-- moddatetime: Supabase-native extension for auto-updating timestamps (used as fallback).
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- ============================================================================
-- SECTION 1: ENUMS & TYPES
-- ============================================================================
-- WHY ENUMS? Raw text for structured data (brands, conditions, statuses) is a
-- guaranteed path to data pollution. A single typo in an INSERT would create
-- an unfindable ghost record. ENUMs enforce a closed set at the DB level,
-- making the schema the single source of truth for valid values.
-- ============================================================================

-- User roles: BUYER is the default for all new sign-ups.
-- MERCHANT is set after a user requests a seller account.
-- ADMIN is granted manually via a direct DB update or a superadmin action.
DO $$ BEGIN
  CREATE TYPE public.user_role AS ENUM ('ADMIN', 'MERCHANT', 'BUYER');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- Subscription tiers control feature gating (listing limits, analytics depth, promotions).
DO $$ BEGIN
  CREATE TYPE public.subscription_tier AS ENUM ('FREE', 'PRO', 'ELITE');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- Phone brands relevant to the Sudanese market.
-- OTHER is an escape hatch for rare brands, preventing data loss while
-- keeping the most common brands indexable and filterable.
DO $$ BEGIN
  CREATE TYPE public.phone_brand AS ENUM (
    'APPLE', 'SAMSUNG', 'XIAOMI', 'TECNO', 'INFINIX', 'HUAWEI', 'OPPO',
    'VIVO', 'REALME', 'ONEPLUS', 'GOOGLE', 'MOTOROLA', 'NOKIA', 'HONOR',
    'ITEL', 'OTHER'
  );
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- Physical condition of the phone. Each level maps to a clear Arabic label in the frontend.
DO $$ BEGIN
  CREATE TYPE public.phone_condition AS ENUM (
    'NEW', 'USED_LIKE_NEW', 'USED_GOOD', 'USED_FAIR', 'REFURBISHED'
  );
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- Storage capacity in a strict enum to prevent free-text like "128 GB" vs "128gb".
DO $$ BEGIN
  CREATE TYPE public.storage_capacity AS ENUM (
    '32GB', '64GB', '128GB', '256GB', '512GB', '1TB', 'OTHER'
  );
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- RAM capacity. The low-end '2GB' and '3GB' are included because budget
-- phones (Tecno, Itel) are extremely popular in Sudan.
DO $$ BEGIN
  CREATE TYPE public.ram_capacity AS ENUM (
    '2GB', '3GB', '4GB', '6GB', '8GB', '12GB', '16GB', '32'
  );
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- Listing lifecycle status.
-- ACTIVE: visible to buyers. SOLD: completed sale. HIDDEN: merchant-initiated hide.
-- BANNED: admin moderation action.
DO $$ BEGIN
  CREATE TYPE public.listing_status AS ENUM ('ACTIVE', 'SOLD', 'HIDDEN', 'BANNED', 'DRAFT', 'RESERVED');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- WHY an ENUM for lead actions instead of raw text?
-- Analytics queries (GROUP BY action_type) are dramatically faster with ENUMs
-- (integer comparison) vs text (string comparison). Also prevents typos like
-- 'whatsapp_click' vs 'WHATSAPP_CLICK' from splitting metrics.
DO $$ BEGIN
  CREATE TYPE public.lead_action_type AS ENUM (
    'VIEW', 'WHATSAPP_CLICK', 'CALL_CLICK', 'SHARE', 'FAVORITE'
  );
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;


-- ============================================================================
-- SECTION 2: CORE TABLES
-- ============================================================================

-- --------------------------------------------------------------------------
-- TABLE: profiles
-- --------------------------------------------------------------------------
-- WHY a separate profiles table instead of storing data in auth.users metadata?
-- 1. auth.users is owned by Supabase Auth and has limited RLS control.
-- 2. We need RLS policies that differentiate between public reads and owner updates.
-- 3. Foreign key relationships from listings/analytics require a public schema table.
-- 4. Subscription and verification data must be admin-controlled, not user-editable.
-- --------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.profiles (
  -- PK mirrors auth.users.id for a strict 1:1 relationship.
  id            UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,

  -- Role determines access level across the entire platform.
  role          public.user_role NOT NULL DEFAULT 'BUYER',

  -- Display name. Not unique — Sudan has many shared names.
  full_name     TEXT,

  -- Unique phone number. This is the PRIMARY contact method in Sudan.
  -- WHY UNIQUE? Prevents duplicate merchant accounts and enables phone-based lookup.
  phone_number  TEXT UNIQUE,

  -- WhatsApp number may differ from the primary phone number.
  whatsapp_number TEXT,

  -- Geographic location — stored as text to accommodate Arabic state/city names.
  -- These values must match the STATES_CITIES map in the frontend config.
  state         TEXT,
  city_locality TEXT,

  -- Merchant verification is an admin-only action (verified via RLS policy).
  -- A verified badge increases buyer trust and is a revenue source.
  is_verified_merchant BOOLEAN NOT NULL DEFAULT FALSE,

  -- Subscription management. FREE is the default; PRO/ELITE unlock features.
  subscription_tier       public.subscription_tier NOT NULL DEFAULT 'FREE',
  subscription_expires_at TIMESTAMPTZ,

  -- Avatar URL (Supabase Storage or external CDN)
  avatar_url TEXT,

  -- Audit timestamps
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Add table comment for documentation
COMMENT ON TABLE public.profiles IS 'User profiles extending auth.users. Contains role, location, and subscription data.';
COMMENT ON COLUMN public.profiles.phone_number IS 'Primary contact number, unique per user. Format: +249XXXXXXXXX';
COMMENT ON COLUMN public.profiles.is_verified_merchant IS 'Admin-only field. Grants a verified badge to the merchant storefront.';


-- --------------------------------------------------------------------------
-- TABLE: listings
-- --------------------------------------------------------------------------
-- WHY store location on listings instead of inheriting from profiles?
-- A merchant in Khartoum may sell phones in both Khartoum and Omdurman.
-- Denormalizing location here enables:
-- 1. Direct geo-filtering without JOINing profiles on every search query.
-- 2. Independent location per listing, supporting multi-city merchants.
-- 3. Composite index on (listing_state, listing_city, status) for fast geo+status queries.
-- --------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.listings (
  id            UUID PRIMARY KEY DEFAULT uuid_generate_v4(),

  -- FK to the selling merchant. CASCADE ensures listings are cleaned up
  -- when a merchant account is deleted (e.g., banned permanently).
  merchant_id   UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,

  -- Phone specifications — all ENUMs to prevent data pollution.
  brand         public.phone_brand NOT NULL,
  model         TEXT NOT NULL,                          -- e.g., "iPhone 13 Pro", "Galaxy S24 Ultra"
  ram           public.ram_capacity,                    -- Nullable: some listings may not specify RAM
  storage       public.storage_capacity,                -- Nullable: same reason
  -- Nullable for DRAFT inventory clones, constrained to 3 business states.
  condition     public.phone_condition,

  -- Pricing
  price         NUMERIC(12, 2) NOT NULL CHECK (price > 0 OR status = 'DRAFT'),  -- DRAFT can be zero
  currency      TEXT NOT NULL DEFAULT 'SDG',

  -- Free-text description for additional details (accessories, defects, negotiability).
  description   TEXT,

  -- Dynamic brand-specific specs (refresh rate, battery health, charging wattage, etc.).
  additional_specs JSONB NOT NULL DEFAULT '{}'::JSONB,

  -- Image URLs stored as a PostgreSQL text array.
  -- WHY an array instead of a separate images table?
  -- Phone listings rarely exceed 5-10 images. An array avoids a JOIN on every
  -- listing fetch and keeps the read path simple. If image metadata (order, alt-text)
  -- becomes important later, a separate table can be introduced.
  images        TEXT[] DEFAULT '{}',

  -- Listing lifecycle
  status        public.listing_status NOT NULL DEFAULT 'ACTIVE',

  -- Promotion system (revenue source). Promoted listings appear first in search results.
  is_promoted   BOOLEAN NOT NULL DEFAULT FALSE,
  promoted_until TIMESTAMPTZ,  -- NULL means not promoted or promotion expired.

  -- Per-listing geographic location (see WHY above).
  listing_state TEXT,
  listing_city  TEXT,

  -- Audit timestamps
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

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

COMMENT ON TABLE public.listings IS 'Phone listings posted by merchants. Each listing has its own location for multi-city support.';
COMMENT ON COLUMN public.listings.images IS 'Array of image URLs from Supabase Storage. Frontend enforces max 10 images.';
COMMENT ON COLUMN public.listings.promoted_until IS 'NULL = not promoted. Promotion is active if promoted_until > NOW().';


-- --------------------------------------------------------------------------
-- TABLE: leads_analytics
-- --------------------------------------------------------------------------
-- WHY this table? This is the B2B value proposition. Merchants pay for
-- subscriptions because they can see ROI: "Your listing got 50 WhatsApp clicks
-- this week." Without this data, there is no business case for paid tiers.
--
-- WHY ON DELETE SET NULL for listing_id?
-- If a merchant deletes a listing, the analytical data (clicks, views) must
-- survive for historical reporting. Setting listing_id to NULL preserves the
-- lead record while clearly indicating the listing no longer exists.
-- The merchant_id is kept to maintain ownership for reporting.
-- --------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.leads_analytics (
  id            UUID PRIMARY KEY DEFAULT uuid_generate_v4(),

  -- FK to the listing that generated this lead.
  -- SET NULL on delete: analytics data survives listing deletion.
  listing_id    UUID REFERENCES public.listings(id) ON DELETE SET NULL,

  -- FK to the merchant who owns the listing. This is denormalized here so
  -- that even if listing_id becomes NULL, we can still attribute the lead
  -- to the correct merchant for aggregate reporting.
  merchant_id   UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,

  -- The type of interaction (VIEW, WHATSAPP_CLICK, CALL_CLICK, etc.)
  action_type   public.lead_action_type NOT NULL,

  -- Visitor tracking. Can be an auth.users UUID (if logged in) or a
  -- fingerprint/session ID (if anonymous). Used for unique click counting.
  visitor_id    TEXT,

  -- IP-based approximate location for geographic analytics (optional).
  visitor_state TEXT,

  -- Timestamp of the interaction. Indexed for time-range queries.
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE public.leads_analytics IS 'Tracks buyer interactions with listings for merchant ROI reporting. Survives listing deletion.';
COMMENT ON COLUMN public.leads_analytics.visitor_id IS 'Auth user UUID or anonymous session fingerprint for unique click counting.';


-- ============================================================================
-- SECTION 3: AUTOMATION (FUNCTIONS & TRIGGERS)
-- ============================================================================

-- --------------------------------------------------------------------------
-- FUNCTION: handle_new_user()
-- --------------------------------------------------------------------------
-- WHY automate profile creation?
-- Without this trigger, every sign-up flow (OTP, password, Google OAuth) would
-- need client-side code to INSERT into profiles. This is fragile — if any flow
-- forgets the INSERT, the user has an auth account but no profile, causing
-- cascading errors across the app. A DB-level trigger guarantees consistency.
-- --------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER  -- Runs with the function owner's privileges (bypasses RLS)
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.profiles (id, full_name, avatar_url, role, created_at, updated_at)
  VALUES (
    NEW.id,
    -- Extract display name from metadata (Google OAuth provides 'full_name' or 'name')
    COALESCE(
      NEW.raw_user_meta_data ->> 'full_name',
      NEW.raw_user_meta_data ->> 'name',
      NEW.raw_user_meta_data ->> 'username',
      -- Fallback: use the email prefix as a temporary display name
      SPLIT_PART(NEW.email, '@', 1)
    ),
    -- Extract avatar from Google OAuth metadata
    NEW.raw_user_meta_data ->> 'avatar_url',
    'BUYER',  -- All new users start as BUYER. Role upgrade is a separate admin action.
    NOW(),
    NOW()
  );
  RETURN NEW;
END;
$$;

-- Attach the trigger to auth.users. DROP IF EXISTS prevents errors on re-runs.
DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_new_user();


-- --------------------------------------------------------------------------
-- FUNCTION: update_modified_column()
-- --------------------------------------------------------------------------
-- WHY a trigger instead of relying on the application layer?
-- Application code can forget to set updated_at. A trigger guarantees the
-- timestamp is always accurate, even for direct SQL updates by admins.
-- --------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.update_modified_column()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

-- Apply to profiles
DROP TRIGGER IF EXISTS set_profiles_updated_at ON public.profiles;
CREATE TRIGGER set_profiles_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.update_modified_column();

-- Apply to listings
DROP TRIGGER IF EXISTS set_listings_updated_at ON public.listings;
CREATE TRIGGER set_listings_updated_at
  BEFORE UPDATE ON public.listings
  FOR EACH ROW
  EXECUTE FUNCTION public.update_modified_column();


-- ============================================================================
-- SECTION 4: ROW LEVEL SECURITY (RLS) POLICIES
-- ============================================================================
-- PHILOSOPHY: Zero-trust. RLS is enabled on ALL tables. If no policy matches,
-- the default behavior is DENY. This means a missing policy causes a safe
-- failure (no data leaked) rather than an unsafe one (all data exposed).
-- ============================================================================

-- --------------------------------------------------------------------------
-- RLS: profiles
-- --------------------------------------------------------------------------
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

-- Force RLS even for table owners (prevents superuser bypass in app context)
ALTER TABLE public.profiles FORCE ROW LEVEL SECURITY;

-- DROP existing policies to make this script idempotent
DROP POLICY IF EXISTS "Public can read basic merchant info" ON public.profiles;
DROP POLICY IF EXISTS "Users can read their own full profile" ON public.profiles;
DROP POLICY IF EXISTS "Users can update their own non-sensitive fields" ON public.profiles;
DROP POLICY IF EXISTS "Admins can update any profile" ON public.profiles;
DROP POLICY IF EXISTS "Admins can read all profiles" ON public.profiles;

-- SELECT: Anyone (including anonymous) can read basic merchant profile info.
-- This enables the public storefront and listing detail pages.
CREATE POLICY "Public can read basic merchant info"
  ON public.profiles
  FOR SELECT
  USING (true);
  -- NOTE: Column-level restriction is NOT possible via RLS. The frontend
  -- should use a Supabase view or select only the needed columns.
  -- A restricted view can be created later if column-level security is needed.

-- SELECT: Authenticated users can always read their own full profile.
-- (This is already covered by the public read above, but kept explicit for clarity.)

-- UPDATE: Users can update their OWN profile, but NOT sensitive fields.
-- WHY restrict sensitive fields? A malicious user could set their own role to
-- ADMIN or their subscription_tier to ELITE. These fields must be admin-only.
CREATE POLICY "Users can update their own non-sensitive fields"
  ON public.profiles
  FOR UPDATE
  USING (auth.uid() = id)
  WITH CHECK (
    auth.uid() = id
    -- Sensitive fields must remain unchanged when a regular user updates.
    -- We compare NEW values against OLD values stored in the row.
    AND role = (SELECT role FROM public.profiles WHERE id = auth.uid())
    AND is_verified_merchant = (SELECT is_verified_merchant FROM public.profiles WHERE id = auth.uid())
    AND subscription_tier = (SELECT subscription_tier FROM public.profiles WHERE id = auth.uid())
    AND subscription_expires_at IS NOT DISTINCT FROM (SELECT subscription_expires_at FROM public.profiles WHERE id = auth.uid())
  );

-- UPDATE: Admins can update ANY profile (including sensitive fields).
-- This is how admins verify merchants, change roles, and manage subscriptions.
CREATE POLICY "Admins can update any profile"
  ON public.profiles
  FOR UPDATE
  USING (
    EXISTS (
      SELECT 1 FROM public.profiles
      WHERE id = auth.uid() AND role = 'ADMIN'
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.profiles
      WHERE id = auth.uid() AND role = 'ADMIN'
    )
  );


-- --------------------------------------------------------------------------
-- RLS: listings
-- --------------------------------------------------------------------------
ALTER TABLE public.listings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.listings FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public can read active listings" ON public.listings;
DROP POLICY IF EXISTS "Merchants can read their own listings in any status" ON public.listings;
DROP POLICY IF EXISTS "Admins can read all listings" ON public.listings;
DROP POLICY IF EXISTS "Merchants can insert their own listings" ON public.listings;
DROP POLICY IF EXISTS "Merchants can update their own listings" ON public.listings;
DROP POLICY IF EXISTS "Merchants can delete their own listings" ON public.listings;
DROP POLICY IF EXISTS "Admins can update any listing" ON public.listings;
DROP POLICY IF EXISTS "Admins can delete any listing" ON public.listings;

-- SELECT: Public (including anonymous) can ONLY see ACTIVE listings.
-- This is the primary query for the buyer-facing search/browse pages.
CREATE POLICY "Public can read active listings"
  ON public.listings
  FOR SELECT
  USING (status = 'ACTIVE');

-- SELECT: Merchants can see ALL of their own listings (including SOLD, HIDDEN, BANNED).
-- This powers the "My Listings" dashboard in the merchant panel.
CREATE POLICY "Merchants can read their own listings in any status"
  ON public.listings
  FOR SELECT
  USING (auth.uid() = merchant_id);

-- SELECT: Admins can see ALL listings across ALL merchants and statuses.
-- This powers the admin moderation dashboard.
CREATE POLICY "Admins can read all listings"
  ON public.listings
  FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM public.profiles
      WHERE id = auth.uid() AND role = 'ADMIN'
    )
  );

-- INSERT: Only merchants (and admins) can create listings.
-- The merchant_id MUST match the authenticated user — no impersonation.
CREATE POLICY "Merchants can insert their own listings"
  ON public.listings
  FOR INSERT
  WITH CHECK (
    auth.uid() = merchant_id
    AND EXISTS (
      SELECT 1 FROM public.profiles
      WHERE id = auth.uid() AND role IN ('MERCHANT', 'ADMIN')
    )
  );

-- UPDATE: Merchants can update ONLY their own listings.
CREATE POLICY "Merchants can update their own listings"
  ON public.listings
  FOR UPDATE
  USING (auth.uid() = merchant_id)
  WITH CHECK (auth.uid() = merchant_id);

-- UPDATE: Admins can update any listing (e.g., to ban a listing).
CREATE POLICY "Admins can update any listing"
  ON public.listings
  FOR UPDATE
  USING (
    EXISTS (
      SELECT 1 FROM public.profiles
      WHERE id = auth.uid() AND role = 'ADMIN'
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.profiles
      WHERE id = auth.uid() AND role = 'ADMIN'
    )
  );

-- DELETE: Merchants can delete their own listings.
CREATE POLICY "Merchants can delete their own listings"
  ON public.listings
  FOR DELETE
  USING (auth.uid() = merchant_id);

-- DELETE: Admins can delete any listing.
CREATE POLICY "Admins can delete any listing"
  ON public.listings
  FOR DELETE
  USING (
    EXISTS (
      SELECT 1 FROM public.profiles
      WHERE id = auth.uid() AND role = 'ADMIN'
    )
  );


-- --------------------------------------------------------------------------
-- RLS: leads_analytics
-- --------------------------------------------------------------------------
ALTER TABLE public.leads_analytics ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.leads_analytics FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Anyone can insert lead events" ON public.leads_analytics;
DROP POLICY IF EXISTS "Merchants can read their own analytics" ON public.leads_analytics;
DROP POLICY IF EXISTS "Admins can read all analytics" ON public.leads_analytics;

-- INSERT: Any authenticated or anonymous user can insert a lead event.
-- WHY allow anonymous inserts? Buyers browsing without an account should still
-- generate analytics data (views, clicks). This is the core B2B value.
-- The frontend sends a visitor_id (fingerprint or session) for de-duplication.
CREATE POLICY "Anyone can insert lead events"
  ON public.leads_analytics
  FOR INSERT
  WITH CHECK (true);

-- SELECT: Merchants can ONLY read analytics for their own merchant_id.
-- This powers the "My Analytics" dashboard showing ROI metrics.
CREATE POLICY "Merchants can read their own analytics"
  ON public.leads_analytics
  FOR SELECT
  USING (auth.uid() = merchant_id);

-- SELECT: Admins can read ALL analytics for platform-wide reporting.
CREATE POLICY "Admins can read all analytics"
  ON public.leads_analytics
  FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM public.profiles
      WHERE id = auth.uid() AND role = 'ADMIN'
    )
  );

-- NOTE: No UPDATE or DELETE policies on leads_analytics.
-- Lead events are immutable. Once recorded, they cannot be modified or deleted
-- by any user (including the merchant). This ensures data integrity for billing
-- and ROI calculations. Only a direct DB admin action can modify this data.


-- ============================================================================
-- SECTION 5: INDEXING (PERFORMANCE TUNING)
-- ============================================================================
-- PHILOSOPHY: Index every column that appears in a WHERE clause of a
-- user-facing query. The cost of maintaining indexes on writes is negligible
-- compared to the cost of full table scans on a table with 100K+ rows.
-- ============================================================================

-- --------------------------------------------------------------------------
-- Indexes: listings
-- --------------------------------------------------------------------------

-- Primary search filter: buyers search by brand.
CREATE INDEX IF NOT EXISTS idx_listings_brand
  ON public.listings (brand);

-- Status filter: the most common query is "WHERE status = 'ACTIVE'".
-- A partial index on ACTIVE-only rows would be even better for large tables.
CREATE INDEX IF NOT EXISTS idx_listings_status
  ON public.listings (status);

-- Price range queries: "WHERE price BETWEEN X AND Y ORDER BY price".
CREATE INDEX IF NOT EXISTS idx_listings_price
  ON public.listings (price);

-- FK index: JOINs between listings and profiles for merchant storefront pages.
CREATE INDEX IF NOT EXISTS idx_listings_merchant_id
  ON public.listings (merchant_id);

-- Geographic search: "WHERE listing_state = X AND listing_city = Y".
-- Composite index for the most common geo-filter pattern.
CREATE INDEX IF NOT EXISTS idx_listings_location
  ON public.listings (listing_state, listing_city);

-- Promotion sorting: promoted listings appear first in search results.
-- Partial index on promoted=true minimizes index size (most listings are NOT promoted).
CREATE INDEX IF NOT EXISTS idx_listings_promoted
  ON public.listings (is_promoted, promoted_until)
  WHERE is_promoted = TRUE;

-- Composite index for the most common buyer search query:
-- "ACTIVE listings of a specific brand in a specific state, ordered by price"
CREATE INDEX IF NOT EXISTS idx_listings_search_composite
  ON public.listings (status, brand, listing_state, price);

-- Condition filter
CREATE INDEX IF NOT EXISTS idx_listings_condition
  ON public.listings (condition);

-- Created at for "newest first" sorting
CREATE INDEX IF NOT EXISTS idx_listings_created_at
  ON public.listings (created_at DESC);

-- --------------------------------------------------------------------------
-- Indexes: profiles
-- --------------------------------------------------------------------------

-- Geographic search for merchant directories.
CREATE INDEX IF NOT EXISTS idx_profiles_state
  ON public.profiles (state);

CREATE INDEX IF NOT EXISTS idx_profiles_city
  ON public.profiles (city_locality);

-- Role-based lookups (e.g., admin dashboard listing all merchants).
CREATE INDEX IF NOT EXISTS idx_profiles_role
  ON public.profiles (role);

-- Subscription expiry for batch processing (e.g., cron job to downgrade expired subs).
CREATE INDEX IF NOT EXISTS idx_profiles_subscription_expires
  ON public.profiles (subscription_expires_at)
  WHERE subscription_expires_at IS NOT NULL;

-- --------------------------------------------------------------------------
-- Indexes: leads_analytics
-- --------------------------------------------------------------------------

-- FK index: aggregate analytics per listing.
CREATE INDEX IF NOT EXISTS idx_leads_listing_id
  ON public.leads_analytics (listing_id);

-- FK index: aggregate analytics per merchant (the primary dashboard query).
CREATE INDEX IF NOT EXISTS idx_leads_merchant_id
  ON public.leads_analytics (merchant_id);

-- Time-range queries: "analytics for this week/month".
CREATE INDEX IF NOT EXISTS idx_leads_created_at
  ON public.leads_analytics (created_at);

-- Composite index for the most common analytics query:
-- "Count of WHATSAPP_CLICKs for merchant X in the last 7 days"
CREATE INDEX IF NOT EXISTS idx_leads_merchant_action_time
  ON public.leads_analytics (merchant_id, action_type, created_at DESC);


-- ============================================================================
-- SCHEMA DEPLOYMENT COMPLETE
-- ============================================================================
-- Post-deployment checklist:
-- 1. Verify all tables exist in Table Editor
-- 2. Verify RLS is enabled (green shield icon) on all 3 tables
-- 3. Create a test user via Auth → Users to confirm the handle_new_user trigger
-- 4. Set up Supabase Storage buckets for listing images and avatars
-- 5. Configure Edge Functions or cron jobs for:
--    a. Promotion expiry (set is_promoted=false WHERE promoted_until < NOW())
--    b. Subscription expiry (downgrade tier WHERE subscription_expires_at < NOW())
-- ============================================================================
