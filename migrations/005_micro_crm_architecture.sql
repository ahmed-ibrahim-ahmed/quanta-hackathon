-- Migration: 005_micro_crm_architecture.sql
-- Purpose: Entity-Centric Micro-CRM Architecture
-- Resolves: Ephemeral lead_id causing orphaned merchant_lead_notes
-- Execution time: ~30 minutes (includes backfill for existing data)
-- Idempotent: Safe to re-run

-- ==============================================================================
-- PHASE 1: CREATE merchant_customers TABLE (Persistent Customer Identity)
-- ==============================================================================

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = 'merchant_customers') THEN
        CREATE TABLE public.merchant_customers (
            id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
            merchant_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
            phone_number VARCHAR(20) NOT NULL,  -- Format: +249XXXXXXXXX (Sudanese)
            alias VARCHAR(100),                  -- Merchant-defined customer name
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

            -- Composite unique constraint: One customer per phone per merchant
            CONSTRAINT uq_merchant_phone UNIQUE (merchant_id, phone_number),

            -- Validation: Phone must match Sudanese format
            CONSTRAINT chk_phone_format CHECK (phone_number ~ '^\+249\d{9}$')
        );

        -- Index for merchant-scoped queries (primary access pattern)
        CREATE INDEX idx_customers_merchant ON public.merchant_customers(merchant_id, created_at DESC);

        -- Index for phone lookup (deduplication checks)
        CREATE INDEX idx_customers_phone ON public.merchant_customers(phone_number);

        RAISE NOTICE 'Created merchant_customers table with indexes';
    ELSE
        RAISE NOTICE 'merchant_customers table already exists, skipping creation';
    END IF;
END $$;

-- ==============================================================================
-- PHASE 2: ROW LEVEL SECURITY (RLS) ON merchant_customers
-- ==============================================================================

ALTER TABLE public.merchant_customers ENABLE ROW LEVEL SECURITY;

-- Drop policies if they exist (idempotent)
DROP POLICY IF EXISTS "Merchants can insert own customers" ON public.merchant_customers;
DROP POLICY IF EXISTS "Merchants can read own customers" ON public.merchant_customers;
DROP POLICY IF EXISTS "Merchants can update own customers" ON public.merchant_customers;
DROP POLICY IF EXISTS "Merchants can delete own customers" ON public.merchant_customers;
DROP POLICY IF EXISTS "Admins can read all customers" ON public.merchant_customers;

-- Policy 1: Merchants can insert own customers
CREATE POLICY "Merchants can insert own customers"
    ON public.merchant_customers
    FOR INSERT
    WITH CHECK (auth.uid() = merchant_id);

-- Policy 2: Merchants can read own customers
CREATE POLICY "Merchants can read own customers"
    ON public.merchant_customers
    FOR SELECT
    USING (auth.uid() = merchant_id);

-- Policy 3: Merchants can update own customers
CREATE POLICY "Merchants can update own customers"
    ON public.merchant_customers
    FOR UPDATE
    USING (auth.uid() = merchant_id)
    WITH CHECK (auth.uid() = merchant_id);

-- Policy 4: Merchants can delete own customers
CREATE POLICY "Merchants can delete own customers"
    ON public.merchant_customers
    FOR DELETE
    USING (auth.uid() = merchant_id);

-- Policy 5: Admins can read all customers (for support/moderation)
CREATE POLICY "Admins can read all customers"
    ON public.merchant_customers
    FOR SELECT
    USING (
        EXISTS (
            SELECT 1 FROM public.profiles
            WHERE id = auth.uid() AND role = 'ADMIN'
        )
    );

DO $$
BEGIN
    RAISE NOTICE 'Applied RLS policies to merchant_customers';
END $$;

-- ==============================================================================
-- PHASE 3: TRIGGER FOR updated_at AUTO-UPDATE
-- ==============================================================================

CREATE OR REPLACE FUNCTION public.set_merchant_customers_updated_at()
RETURNS TRIGGER
SECURITY DEFINER
SET search_path = public
LANGUAGE plpgsql
AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_merchant_customers_updated_at ON public.merchant_customers;

CREATE TRIGGER trg_merchant_customers_updated_at
    BEFORE UPDATE ON public.merchant_customers
    FOR EACH ROW
    EXECUTE FUNCTION public.set_merchant_customers_updated_at();

DO $$
BEGIN
    RAISE NOTICE 'Created updated_at trigger for merchant_customers';
END $$;

-- ==============================================================================
-- PHASE 4: ALTER merchant_lead_notes TO ADD customer_id FK
-- ==============================================================================

DO $$
BEGIN
    -- Add customer_id column if it doesn't exist
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public'
        AND table_name = 'merchant_lead_notes'
        AND column_name = 'customer_id'
    ) THEN
        ALTER TABLE public.merchant_lead_notes
            ADD COLUMN customer_id UUID REFERENCES public.merchant_customers(id) ON DELETE CASCADE;

        -- Index for customer-scoped queries
        CREATE INDEX idx_lead_notes_customer ON public.merchant_lead_notes(customer_id);

        RAISE NOTICE 'Added customer_id column to merchant_lead_notes';
    ELSE
        RAISE NOTICE 'customer_id column already exists in merchant_lead_notes';
    END IF;

    -- Make lead_id nullable (legacy field for historical reference)
    ALTER TABLE public.merchant_lead_notes
        ALTER COLUMN lead_id DROP NOT NULL;

    RAISE NOTICE 'Made lead_id nullable in merchant_lead_notes';
END $$;

-- ==============================================================================
-- PHASE 5: BACKFILL merchant_customers FROM leads_analytics
-- ==============================================================================

-- Extract unique phone numbers from leads_analytics.visitor_id
-- Strategy: visitor_id format is typically phone-based or session-based
-- We extract valid Sudanese phone numbers (+249XXXXXXXXX)

DO $$
DECLARE
    inserted_count INTEGER := 0;
    skipped_count INTEGER := 0;
BEGIN
    -- Insert unique merchant-phone pairs from leads_analytics
    WITH valid_phones AS (
        SELECT DISTINCT
            la.merchant_id,
            la.visitor_id AS phone_number
        FROM public.leads_analytics la
        WHERE
            -- Filter for valid Sudanese phone format
            la.visitor_id ~ '^\+249\d{9}$'
            -- Only for merchants that exist
            AND EXISTS (
                SELECT 1 FROM public.profiles p
                WHERE p.id = la.merchant_id AND p.role IN ('MERCHANT', 'ADMIN')
            )
    ),
    inserted AS (
        INSERT INTO public.merchant_customers (merchant_id, phone_number, alias)
        SELECT
            vp.merchant_id,
            vp.phone_number,
            NULL  -- No alias available from analytics data
        FROM valid_phones vp
        ON CONFLICT (merchant_id, phone_number) DO NOTHING
        RETURNING id
    )
    SELECT COUNT(*) INTO inserted_count FROM inserted;

    -- Also extract from leads_analytics_daily if visitor data is stored there
    WITH valid_phones_daily AS (
        SELECT DISTINCT
            lad.merchant_id,
            -- Note: leads_analytics_daily may not have visitor_id
            -- This is a safeguard if future schema adds it
            NULL::VARCHAR AS phone_number
        FROM public.leads_analytics_daily lad
        WHERE FALSE  -- Disable this block as daily analytics don't have phone data
    )
    SELECT 0 INTO skipped_count;

    RAISE NOTICE 'Backfilled % unique customers from leads_analytics', inserted_count;
END $$;

-- ==============================================================================
-- PHASE 6: LINK EXISTING merchant_lead_notes TO merchant_customers
-- ==============================================================================

-- Link notes to customers by matching phone number via lead_id → leads_analytics → visitor_id

DO $$
DECLARE
    linked_count INTEGER := 0;
BEGIN
    WITH note_customer_mapping AS (
        SELECT DISTINCT
            mln.id AS note_id,
            mc.id AS customer_id
        FROM public.merchant_lead_notes mln
        INNER JOIN public.leads_analytics la ON la.id = mln.lead_id
        INNER JOIN public.merchant_customers mc ON
            mc.merchant_id = mln.merchant_id
            AND mc.phone_number = la.visitor_id
        WHERE
            mln.customer_id IS NULL  -- Only update notes without customer link
            AND la.visitor_id ~ '^\+249\d{9}$'  -- Valid phone format
    ),
    updated AS (
        UPDATE public.merchant_lead_notes mln
        SET customer_id = ncm.customer_id
        FROM note_customer_mapping ncm
        WHERE mln.id = ncm.note_id
        RETURNING mln.id
    )
    SELECT COUNT(*) INTO linked_count FROM updated;

    RAISE NOTICE 'Linked % existing notes to customers', linked_count;

    -- Report orphaned notes (lead_id references deleted analytics)
    SELECT COUNT(*) INTO linked_count
    FROM public.merchant_lead_notes
    WHERE lead_id IS NULL AND customer_id IS NULL;

    IF linked_count > 0 THEN
        RAISE NOTICE 'Found % orphaned notes (no lead_id, no customer_id) - manual review recommended', linked_count;
    END IF;
END $$;

-- ==============================================================================
-- PHASE 7: CREATE RPC FOR UPSERTING CUSTOMERS (APPLICATION USAGE)
-- ==============================================================================

CREATE OR REPLACE FUNCTION public.upsert_merchant_customer(
    p_merchant_id UUID,
    p_phone_number VARCHAR,
    p_alias VARCHAR DEFAULT NULL
)
RETURNS UUID
SECURITY DEFINER
SET search_path = public
LANGUAGE plpgsql
AS $$
DECLARE
    v_customer_id UUID;
BEGIN
    -- Authorization check
    IF auth.uid() != p_merchant_id THEN
        RAISE EXCEPTION 'Unauthorized: merchant_id does not match authenticated user';
    END IF;

    -- Validate phone format
    IF p_phone_number !~ '^\+249\d{9}$' THEN
        RAISE EXCEPTION 'Invalid phone number format. Expected: +249XXXXXXXXX';
    END IF;

    -- Upsert customer
    INSERT INTO public.merchant_customers (merchant_id, phone_number, alias)
    VALUES (p_merchant_id, p_phone_number, p_alias)
    ON CONFLICT (merchant_id, phone_number)
    DO UPDATE SET
        alias = COALESCE(EXCLUDED.alias, merchant_customers.alias),
        updated_at = NOW()
    RETURNING id INTO v_customer_id;

    RETURN v_customer_id;
END;
$$;

-- Grant execution to authenticated users (merchants)
REVOKE ALL ON FUNCTION public.upsert_merchant_customer(UUID, VARCHAR, VARCHAR) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.upsert_merchant_customer(UUID, VARCHAR, VARCHAR) TO authenticated;

DO $$
BEGIN
    RAISE NOTICE 'Created upsert_merchant_customer RPC';
END $$;

-- ==============================================================================
-- PHASE 8: CREATE RPC FOR CREATING NOTES WITH CUSTOMER (APPLICATION USAGE)
-- ==============================================================================

CREATE OR REPLACE FUNCTION public.create_lead_note_with_customer(
    p_merchant_id UUID,
    p_phone_number VARCHAR,
    p_customer_alias VARCHAR DEFAULT NULL,
    p_status_tag VARCHAR DEFAULT 'NEW',
    p_notes TEXT DEFAULT NULL
)
RETURNS UUID
SECURITY DEFINER
SET search_path = public
LANGUAGE plpgsql
AS $$
DECLARE
    v_customer_id UUID;
    v_note_id UUID;
BEGIN
    -- Authorization check
    IF auth.uid() != p_merchant_id THEN
        RAISE EXCEPTION 'Unauthorized: merchant_id does not match authenticated user';
    END IF;

    -- Validate status_tag
    IF p_status_tag NOT IN ('NEW', 'NEGOTIATING', 'DEAD', 'CLOSED') THEN
        RAISE EXCEPTION 'Invalid status_tag. Allowed: NEW, NEGOTIATING, DEAD, CLOSED';
    END IF;

    -- Upsert customer
    v_customer_id := public.upsert_merchant_customer(
        p_merchant_id,
        p_phone_number,
        p_customer_alias
    );

    -- Create note linked to customer
    INSERT INTO public.merchant_lead_notes (
        merchant_id,
        customer_id,
        status_tag,
        notes,
        lead_id  -- Leave NULL (legacy field)
    )
    VALUES (
        p_merchant_id,
        v_customer_id,
        p_status_tag,
        p_notes,
        NULL
    )
    RETURNING id INTO v_note_id;

    RETURN v_note_id;
END;
$$;

-- Grant execution to authenticated users
REVOKE ALL ON FUNCTION public.create_lead_note_with_customer(UUID, VARCHAR, VARCHAR, VARCHAR, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_lead_note_with_customer(UUID, VARCHAR, VARCHAR, VARCHAR, TEXT) TO authenticated;

DO $$
BEGIN
    RAISE NOTICE 'Created create_lead_note_with_customer RPC';
END $$;

-- ==============================================================================
-- PHASE 9: UPDATE RLS POLICIES ON merchant_lead_notes (OPTIONAL)
-- ==============================================================================

-- The existing RLS policies already check auth.uid() = merchant_id
-- No changes needed, but verify they exist

DO $$
BEGIN
    -- Verify critical policies exist
    IF NOT EXISTS (
        SELECT 1 FROM pg_policies
        WHERE schemaname = 'public'
        AND tablename = 'merchant_lead_notes'
        AND policyname = 'Merchants can insert own lead notes'
    ) THEN
        RAISE WARNING 'Missing RLS policy: "Merchants can insert own lead notes" - check previous migrations';
    END IF;

    RAISE NOTICE 'Verified merchant_lead_notes RLS policies';
END $$;

-- ==============================================================================
-- VERIFICATION QUERIES (RUN AFTER MIGRATION)
-- ==============================================================================

-- Uncomment to run verification queries:

/*
-- 1. Count total customers created
SELECT COUNT(*) AS total_customers FROM public.merchant_customers;

-- 2. Count customers per merchant
SELECT
    p.full_name,
    COUNT(mc.id) AS customer_count
FROM public.profiles p
LEFT JOIN public.merchant_customers mc ON mc.merchant_id = p.id
WHERE p.role IN ('MERCHANT', 'ADMIN')
GROUP BY p.id, p.full_name
ORDER BY customer_count DESC
LIMIT 20;

-- 3. Count notes linked to customers vs orphaned
SELECT
    COUNT(CASE WHEN customer_id IS NOT NULL THEN 1 END) AS linked_notes,
    COUNT(CASE WHEN customer_id IS NULL AND lead_id IS NOT NULL THEN 1 END) AS legacy_notes,
    COUNT(CASE WHEN customer_id IS NULL AND lead_id IS NULL THEN 1 END) AS orphaned_notes
FROM public.merchant_lead_notes;

-- 4. Sample customer data
SELECT
    mc.id,
    mc.merchant_id,
    mc.phone_number,
    mc.alias,
    COUNT(mln.id) AS note_count
FROM public.merchant_customers mc
LEFT JOIN public.merchant_lead_notes mln ON mln.customer_id = mc.id
GROUP BY mc.id
ORDER BY mc.created_at DESC
LIMIT 10;
*/

-- ==============================================================================
-- ROLLBACK INSTRUCTIONS (IF NEEDED)
-- ==============================================================================

/*
-- ROLLBACK STEPS (execute in reverse order):

-- 1. Remove new RPCs
DROP FUNCTION IF EXISTS public.create_lead_note_with_customer(UUID, VARCHAR, VARCHAR, VARCHAR, TEXT);
DROP FUNCTION IF EXISTS public.upsert_merchant_customer(UUID, VARCHAR, VARCHAR);

-- 2. Remove customer_id from merchant_lead_notes
ALTER TABLE public.merchant_lead_notes DROP COLUMN IF EXISTS customer_id;

-- 3. Make lead_id NOT NULL again (only if no NULL values exist)
-- ALTER TABLE public.merchant_lead_notes ALTER COLUMN lead_id SET NOT NULL;

-- 4. Drop merchant_customers table (CASCADE removes FK constraints)
DROP TABLE IF EXISTS public.merchant_customers CASCADE;

-- Note: This will PERMANENTLY delete all customer data. Backup first!
*/

-- ==============================================================================
-- END OF MIGRATION
-- ==============================================================================

DO $$
BEGIN
    RAISE NOTICE '========================================';
    RAISE NOTICE 'Migration 005_micro_crm_architecture.sql COMPLETED';
    RAISE NOTICE 'Next steps:';
    RAISE NOTICE '1. Run verification queries (uncomment above)';
    RAISE NOTICE '2. Update frontend to use new customer-based API';
    RAISE NOTICE '3. Execute migration 006_realtime_analytics_engine.sql';
    RAISE NOTICE '========================================';
END $$;
