-- ============================================================================
-- QUANTA MERCHANT DASHBOARD v2.0 — DATABASE MIGRATION
-- Run this in Supabase SQL Editor (Dashboard > SQL Editor)
-- Date: March 2026
-- ============================================================================
-- This migration implements:
--   1. ENUM expansions (listing_status, warranty, billing)
--   2. Constraint relaxation for DRAFT listings
--   3. New tables: user_favorites, billing_ledger, merchant_settings, merchant_lead_notes
--   4. RLS policies for all new tables
--   5. RPCs: bulk_adjust_prices, bulk_status_change, get_validated_sales_count,
--            toggle_favorite, get_listing_favorites_count
--   6. Required indexes
-- ============================================================================
-- ⚠️  IMPORTANT: This file MUST be executed in two separate steps in Supabase
--     SQL Editor because PostgreSQL does not allow using newly added ENUM values
--     in the same transaction they were created in (error code 55P04).
--
--     STEP 1: Run everything between "BEGIN STEP 1" and "END STEP 1" first.
--     STEP 2: Run everything between "BEGIN STEP 2" and "END STEP 2" second.
-- ============================================================================


-- ============================================================================
-- ██████╗ ███████╗ ██████╗ ██╗███╗   ██╗    ███████╗████████╗███████╗██████╗
-- ██╔══██╗██╔════╝██╔════╝ ██║████╗  ██║    ██╔════╝╚══██╔══╝██╔════╝██╔══██╗
-- ██████╔╝█████╗  ██║  ███╗██║██╔██╗ ██║    ███████╗   ██║   █████╗  ██████╔╝
-- ██╔══██╗██╔══╝  ██║   ██║██║██║╚██╗██║    ╚════██║   ██║   ██╔══╝  ██╔═══╝
-- ██████╔╝███████╗╚██████╔╝██║██║ ╚████║    ███████║   ██║   ███████╗██║
-- STEP 1 — ENUM ADDITIONS ONLY (commit this first, then run STEP 2)
-- ============================================================================

-- 1.1 Add DRAFT and RESERVED to listing_status (additive — existing rows safe)
ALTER TYPE public.listing_status ADD VALUE IF NOT EXISTS 'DRAFT';
ALTER TYPE public.listing_status ADD VALUE IF NOT EXISTS 'RESERVED';

-- 1.2 Warranty policy ENUM (Part 5.1)
DO $$ BEGIN
  CREATE TYPE public.warranty_policy AS ENUM (
    '24H_INSPECTION', '3_DAY_RETURN', 'AGENCY_WARRANTY', 'NO_WARRANTY'
  );
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- 1.3 Billing transaction type ENUM (Part 4)
DO $$ BEGIN
  CREATE TYPE public.billing_transaction_type AS ENUM (
    'SUBSCRIPTION_PRO', 'SUBSCRIPTION_ELITE', 'PROMOTION_BOOST'
  );
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- 1.4 Billing status ENUM (Part 4)
DO $$ BEGIN
  CREATE TYPE public.billing_status AS ENUM (
    'PENDING', 'APPROVED', 'REJECTED', 'PENDING_AUDIT'
  );
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- ============================================================================
-- ██████╗ ███████╗ ██████╗ ██╗███╗   ██╗    ███████╗████████╗███████╗██████╗
-- STEP 1 COMPLETE — STOP HERE, COMMIT, THEN RUN STEP 2 BELOW
-- ============================================================================




-- ============================================================================
-- ██████╗ ███████╗ ██████╗ ██╗███╗   ██╗    ████████╗██╗    ██╗ ██████╗
-- ██╔══██╗██╔════╝██╔════╝ ██║████╗  ██║       ██║   ██║    ██║██╔═══██╗
-- ██████╔╝█████╗  ██║  ███╗██║██╔██╗ ██║       ██║   ██║ █╗ ██║██║   ██║
-- ██╔══██╗██╔══╝  ██║   ██║██║██║╚██╗██║       ██║   ██║███╗██║██║   ██║
-- ██████╔╝███████╗╚██████╔╝██║██║ ╚████║       ██║   ╚███╔███╔╝╚██████╔╝
-- STEP 2 — ALL DDL, CONSTRAINTS, TABLES, RLS, RPCS, INDEXES
-- (Run ONLY after Step 1 was committed successfully)
-- ============================================================================


-- ============================================================================
-- SECTION 2: CONSTRAINT RELAXATION FOR DRAFT LISTINGS
-- ============================================================================

-- 2.1 Price constraint: allow price = 0 when status = 'DRAFT'
ALTER TABLE public.listings DROP CONSTRAINT IF EXISTS listings_price_check;
ALTER TABLE public.listings ADD CONSTRAINT listings_price_check
  CHECK (price > 0 OR status = 'DRAFT');

-- 2.2 Images constraint: allow empty images array when status = 'DRAFT'
ALTER TABLE public.listings DROP CONSTRAINT IF EXISTS check_images_max_length;
ALTER TABLE public.listings ADD CONSTRAINT check_images_max_length
  CHECK (
    status = 'DRAFT'
    OR (array_length(images, 1) IS NULL OR array_length(images, 1) <= 10)
  );

-- 2.3 Make condition nullable (for DRAFT cloning where condition is stripped)
ALTER TABLE public.listings ALTER COLUMN condition DROP NOT NULL;

-- 2.4 Update read policy to also show RESERVED to the public (social proof preserved)
DROP POLICY IF EXISTS "Public can read active listings" ON public.listings;
CREATE POLICY "Public can read active and reserved listings"
  ON public.listings
  FOR SELECT
  USING (status IN ('ACTIVE', 'RESERVED'));


-- ============================================================================
-- SECTION 3: NEW TABLES
-- ============================================================================

-- 3.1 user_favorites — Server-side favorites (Part 1.3)
CREATE TABLE IF NOT EXISTS public.user_favorites (
  id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id     UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  listing_id  UUID NOT NULL REFERENCES public.listings(id) ON DELETE CASCADE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  UNIQUE(user_id, listing_id)
);

COMMENT ON TABLE public.user_favorites IS 'Server-side favorites replacing localStorage. Enables merchant analytics on high-intent users.';

-- 3.2 billing_ledger — Monetization (Part 1.4)
CREATE TABLE IF NOT EXISTS public.billing_ledger (
  id                      UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  merchant_id             UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  transaction_type        public.billing_transaction_type NOT NULL,
  amount                  NUMERIC(12, 2) NOT NULL CHECK (amount > 0),
  bankak_transaction_id   TEXT UNIQUE,
  receipt_image_url       TEXT,
  status                  public.billing_status NOT NULL DEFAULT 'PENDING',
  created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reviewed_at             TIMESTAMPTZ,
  reviewed_by             UUID REFERENCES public.profiles(id)
);

COMMENT ON TABLE public.billing_ledger IS 'Asynchronous billing via Bankak transfers. Manual admin verification with optimistic fulfillment for verified merchants.';

-- 3.3 merchant_settings — Storefront extension (Part 5.1)
CREATE TABLE IF NOT EXISTS public.merchant_settings (
  merchant_id       UUID PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  cover_image_url   TEXT,
  business_hours    JSONB DEFAULT '{}',
  accepted_payments TEXT[] DEFAULT '{}',
  warranty_policy   public.warranty_policy DEFAULT 'NO_WARRANTY',
  kyc_document_url  TEXT,
  kyc_status        TEXT DEFAULT 'NONE' CHECK (kyc_status IN ('NONE', 'PENDING', 'APPROVED', 'REJECTED')),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE public.merchant_settings IS '1-to-1 storefront settings. Cover image, business hours, payment methods, warranty policy, KYC status.';

-- Auto-update timestamp trigger for merchant_settings
DROP TRIGGER IF EXISTS set_merchant_settings_updated_at ON public.merchant_settings;
CREATE TRIGGER set_merchant_settings_updated_at
  BEFORE UPDATE ON public.merchant_settings
  FOR EACH ROW
  EXECUTE FUNCTION public.update_modified_column();

-- 3.4 merchant_lead_notes — Micro-CRM (Part 3.4)
CREATE TABLE IF NOT EXISTS public.merchant_lead_notes (
  id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  lead_id     UUID NOT NULL REFERENCES public.leads_analytics(id) ON DELETE CASCADE,
  merchant_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  status_tag  TEXT NOT NULL DEFAULT 'NEW' CHECK (status_tag IN ('NEW', 'NEGOTIATING', 'DEAD', 'CLOSED')),
  notes       TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  UNIQUE(lead_id, merchant_id)
);

COMMENT ON TABLE public.merchant_lead_notes IS 'Merchant-applied status tags to lead events for CRM-style tracking of actual ROI.';

-- Auto-update timestamp trigger for merchant_lead_notes
DROP TRIGGER IF EXISTS set_merchant_lead_notes_updated_at ON public.merchant_lead_notes;
CREATE TRIGGER set_merchant_lead_notes_updated_at
  BEFORE UPDATE ON public.merchant_lead_notes
  FOR EACH ROW
  EXECUTE FUNCTION public.update_modified_column();


-- ============================================================================
-- SECTION 4: RLS POLICIES
-- ============================================================================

-- --------------------------------------------------------------------------
-- RLS: user_favorites
-- --------------------------------------------------------------------------
ALTER TABLE public.user_favorites ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_favorites FORCE ROW LEVEL SECURITY;

-- Users can insert their own favorites
DROP POLICY IF EXISTS "Users can insert own favorites" ON public.user_favorites;
CREATE POLICY "Users can insert own favorites"
  ON public.user_favorites FOR INSERT
  WITH CHECK (auth.uid() = user_id);

-- Users can read their own favorites
DROP POLICY IF EXISTS "Users can read own favorites" ON public.user_favorites;
CREATE POLICY "Users can read own favorites"
  ON public.user_favorites FOR SELECT
  USING (auth.uid() = user_id);

-- Users can delete their own favorites
DROP POLICY IF EXISTS "Users can delete own favorites" ON public.user_favorites;
CREATE POLICY "Users can delete own favorites"
  ON public.user_favorites FOR DELETE
  USING (auth.uid() = user_id);

-- Merchants can see who favorited their listings
DROP POLICY IF EXISTS "Merchants can read favorites on their listings" ON public.user_favorites;
CREATE POLICY "Merchants can read favorites on their listings"
  ON public.user_favorites FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM public.listings
      WHERE listings.id = user_favorites.listing_id
        AND listings.merchant_id = auth.uid()
    )
  );

-- --------------------------------------------------------------------------
-- RLS: billing_ledger
-- --------------------------------------------------------------------------
ALTER TABLE public.billing_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.billing_ledger FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Merchants can insert billing entries" ON public.billing_ledger;
CREATE POLICY "Merchants can insert billing entries"
  ON public.billing_ledger FOR INSERT
  WITH CHECK (auth.uid() = merchant_id);

DROP POLICY IF EXISTS "Merchants can read own billing" ON public.billing_ledger;
CREATE POLICY "Merchants can read own billing"
  ON public.billing_ledger FOR SELECT
  USING (auth.uid() = merchant_id);

DROP POLICY IF EXISTS "Admins can read all billing" ON public.billing_ledger;
CREATE POLICY "Admins can read all billing"
  ON public.billing_ledger FOR SELECT
  USING (
    EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role = 'ADMIN')
  );

DROP POLICY IF EXISTS "Admins can update billing status" ON public.billing_ledger;
CREATE POLICY "Admins can update billing status"
  ON public.billing_ledger FOR UPDATE
  USING (
    EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role = 'ADMIN')
  )
  WITH CHECK (
    EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role = 'ADMIN')
  );

-- --------------------------------------------------------------------------
-- RLS: merchant_settings
-- --------------------------------------------------------------------------
ALTER TABLE public.merchant_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.merchant_settings FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public can read merchant settings" ON public.merchant_settings;
CREATE POLICY "Public can read merchant settings"
  ON public.merchant_settings FOR SELECT
  USING (true);

DROP POLICY IF EXISTS "Merchants can insert own settings" ON public.merchant_settings;
CREATE POLICY "Merchants can insert own settings"
  ON public.merchant_settings FOR INSERT
  WITH CHECK (auth.uid() = merchant_id);

DROP POLICY IF EXISTS "Merchants can update own settings" ON public.merchant_settings;
CREATE POLICY "Merchants can update own settings"
  ON public.merchant_settings FOR UPDATE
  USING (auth.uid() = merchant_id)
  WITH CHECK (auth.uid() = merchant_id);

-- --------------------------------------------------------------------------
-- RLS: merchant_lead_notes
-- --------------------------------------------------------------------------
ALTER TABLE public.merchant_lead_notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.merchant_lead_notes FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Merchants can insert own lead notes" ON public.merchant_lead_notes;
CREATE POLICY "Merchants can insert own lead notes"
  ON public.merchant_lead_notes FOR INSERT
  WITH CHECK (auth.uid() = merchant_id);

DROP POLICY IF EXISTS "Merchants can read own lead notes" ON public.merchant_lead_notes;
CREATE POLICY "Merchants can read own lead notes"
  ON public.merchant_lead_notes FOR SELECT
  USING (auth.uid() = merchant_id);

DROP POLICY IF EXISTS "Merchants can update own lead notes" ON public.merchant_lead_notes;
CREATE POLICY "Merchants can update own lead notes"
  ON public.merchant_lead_notes FOR UPDATE
  USING (auth.uid() = merchant_id)
  WITH CHECK (auth.uid() = merchant_id);

DROP POLICY IF EXISTS "Merchants can delete own lead notes" ON public.merchant_lead_notes;
CREATE POLICY "Merchants can delete own lead notes"
  ON public.merchant_lead_notes FOR DELETE
  USING (auth.uid() = merchant_id);


-- ============================================================================
-- SECTION 5: RPC FUNCTIONS
-- ============================================================================

-- 5.1 Bulk price adjustment with ±20% guard (Part 2.3)
CREATE OR REPLACE FUNCTION public.bulk_adjust_prices(
  p_merchant_id UUID,
  p_listing_ids UUID[],
  p_percentage_change NUMERIC
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  affected_count INTEGER;
BEGIN
  -- Auth check: caller must be the merchant
  IF auth.uid() != p_merchant_id THEN
    RAISE EXCEPTION 'Unauthorized: can only adjust your own listings';
  END IF;

  -- Guard: reject percentage exceeding ±20%
  IF p_percentage_change > 20 OR p_percentage_change < -20 THEN
    RAISE EXCEPTION 'Price adjustment exceeds ±20%% limit. Received: %', p_percentage_change;
  END IF;

  -- Guard: percentage cannot be zero
  IF p_percentage_change = 0 THEN
    RAISE EXCEPTION 'Price adjustment cannot be zero';
  END IF;

  -- Execute the bulk update (DRAFT listings excluded: price=0 constraint)
  UPDATE public.listings
  SET
    price = ROUND(price * (1 + p_percentage_change / 100.0), 2),
    updated_at = NOW()
  WHERE
    merchant_id = p_merchant_id
    AND id = ANY(p_listing_ids)
    AND status IN ('ACTIVE', 'RESERVED'); -- Only adjust active/reserved listings

  GET DIAGNOSTICS affected_count = ROW_COUNT;
  RETURN affected_count;
END;
$$;


-- 5.2 Bulk status change (Part 2.4)
CREATE OR REPLACE FUNCTION public.bulk_status_change(
  p_merchant_id UUID,
  p_listing_ids UUID[],
  p_new_status public.listing_status
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  affected_count INTEGER;
BEGIN
  -- Auth check
  IF auth.uid() != p_merchant_id THEN
    RAISE EXCEPTION 'Unauthorized: can only change your own listings';
  END IF;

  -- Guard: cannot set to BANNED (admin-only) or DRAFT via bulk
  IF p_new_status::TEXT IN ('BANNED', 'DRAFT') THEN
    RAISE EXCEPTION 'Cannot bulk-set status to %', p_new_status;
  END IF;

  UPDATE public.listings
  SET status = p_new_status, updated_at = NOW()
  WHERE merchant_id = p_merchant_id
    AND id = ANY(p_listing_ids);

  GET DIAGNOSTICS affected_count = ROW_COUNT;
  RETURN affected_count;
END;
$$;


-- 5.3 Validated sales count — anti-gamification (Part 5.2)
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
    -- Must have been listed for at least 24 hours before being marked SOLD
    AND (l.updated_at - l.created_at) >= INTERVAL '24 hours'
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


-- 5.4 Toggle favorite — server-side (Part 1.3)
CREATE OR REPLACE FUNCTION public.toggle_favorite(p_user_id UUID, p_listing_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  already_exists BOOLEAN;
BEGIN
  -- Auth check
  IF auth.uid() != p_user_id THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  -- Check if favorite already exists
  SELECT EXISTS(
    SELECT 1 FROM public.user_favorites
    WHERE user_id = p_user_id AND listing_id = p_listing_id
  ) INTO already_exists;

  IF already_exists THEN
    -- Remove favorite
    DELETE FROM public.user_favorites
    WHERE user_id = p_user_id AND listing_id = p_listing_id;
    RETURN FALSE; -- no longer favorited
  ELSE
    -- Add favorite
    INSERT INTO public.user_favorites (user_id, listing_id)
    VALUES (p_user_id, p_listing_id);
    RETURN TRUE; -- now favorited
  END IF;
END;
$$;


-- 5.5 Get favorites count for a listing (Part 3.3)
CREATE OR REPLACE FUNCTION public.get_listing_favorites_count(p_listing_id UUID)
RETURNS INTEGER
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  fav_count INTEGER;
BEGIN
  SELECT COUNT(DISTINCT user_id)::INTEGER INTO fav_count
  FROM public.user_favorites
  WHERE listing_id = p_listing_id;

  RETURN fav_count;
END;
$$;


-- ============================================================================
-- SECTION 6: INDEXES
-- ============================================================================

CREATE INDEX IF NOT EXISTS idx_user_favorites_user
  ON public.user_favorites (user_id);

CREATE INDEX IF NOT EXISTS idx_user_favorites_listing
  ON public.user_favorites (listing_id);

CREATE INDEX IF NOT EXISTS idx_billing_ledger_merchant
  ON public.billing_ledger (merchant_id);

CREATE INDEX IF NOT EXISTS idx_billing_ledger_status
  ON public.billing_ledger (status);

CREATE INDEX IF NOT EXISTS idx_merchant_lead_notes_merchant
  ON public.merchant_lead_notes (merchant_id);

CREATE INDEX IF NOT EXISTS idx_merchant_lead_notes_lead
  ON public.merchant_lead_notes (lead_id);


-- ============================================================================
-- SECTION 7: AUTO-CREATE merchant_settings FOR EXISTING MERCHANTS
-- ============================================================================
INSERT INTO public.merchant_settings (merchant_id)
SELECT id FROM public.profiles WHERE role IN ('MERCHANT', 'ADMIN')
ON CONFLICT (merchant_id) DO NOTHING;

-- Trigger to auto-create merchant_settings for new merchants
CREATE OR REPLACE FUNCTION public.handle_merchant_settings_init()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.role IN ('MERCHANT', 'ADMIN') THEN
    INSERT INTO public.merchant_settings (merchant_id)
    VALUES (NEW.id)
    ON CONFLICT (merchant_id) DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_merchant_role_set ON public.profiles;
CREATE TRIGGER on_merchant_role_set
  AFTER INSERT OR UPDATE OF role ON public.profiles
  FOR EACH ROW
  WHEN (NEW.role IN ('MERCHANT', 'ADMIN'))
  EXECUTE FUNCTION public.handle_merchant_settings_init();


-- ============================================================================
-- DONE. Summary:
-- ============================================================================
-- ✅ listing_status ENUM: added DRAFT, RESERVED
-- ✅ warranty_policy ENUM: 24H_INSPECTION, 3_DAY_RETURN, AGENCY_WARRANTY, NO_WARRANTY
-- ✅ billing_transaction_type ENUM: SUBSCRIPTION_PRO, SUBSCRIPTION_ELITE, PROMOTION_BOOST
-- ✅ billing_status ENUM: PENDING, APPROVED, REJECTED, PENDING_AUDIT
-- ✅ Constraint relaxation: price=0, empty images, nullable condition for DRAFT
-- ✅ user_favorites table + RLS
-- ✅ billing_ledger table + RLS
-- ✅ merchant_settings table + RLS + auto-init trigger
-- ✅ merchant_lead_notes table + RLS
-- ✅ RPCs: bulk_adjust_prices (±20% guard), bulk_status_change, get_validated_sales_count,
--          toggle_favorite, get_listing_favorites_count
-- ✅ All indexes created
-- ============================================================================
