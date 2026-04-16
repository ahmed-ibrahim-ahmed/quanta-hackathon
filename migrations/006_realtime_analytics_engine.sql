-- Migration: 006_realtime_analytics_engine.sql
-- Purpose: Asynchronous Realtime Analytics Engine (O(1) Dashboard Queries)
-- Resolves: O(N) runtime merging of leads_analytics_daily + leads_analytics
-- Execution time: ~20 minutes (includes backfill and index creation)
-- Idempotent: Safe to re-run

-- ==============================================================================
-- PHASE 1: CREATE merchant_realtime_stats TABLE
-- ==============================================================================

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = 'merchant_realtime_stats') THEN
        CREATE TABLE public.merchant_realtime_stats (
            merchant_id UUID PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,

            -- Counter columns (atomically updated by triggers)
            total_views BIGINT NOT NULL DEFAULT 0,
            total_whatsapp_clicks BIGINT NOT NULL DEFAULT 0,
            total_calls BIGINT NOT NULL DEFAULT 0,
            total_shares BIGINT NOT NULL DEFAULT 0,
            total_favorites BIGINT NOT NULL DEFAULT 0,

            -- Per-listing counters (for top performers)
            -- Stored as JSONB for flexible querying
            -- Format: {"listing_uuid": {"views": N, "whatsapp": N, "calls": N, ...}}
            listing_stats JSONB NOT NULL DEFAULT '{}',

            -- Metadata
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

            -- Constraints
            CONSTRAINT chk_nonnegative_views CHECK (total_views >= 0),
            CONSTRAINT chk_nonnegative_whatsapp CHECK (total_whatsapp_clicks >= 0),
            CONSTRAINT chk_nonnegative_calls CHECK (total_calls >= 0),
            CONSTRAINT chk_nonnegative_shares CHECK (total_shares >= 0),
            CONSTRAINT chk_nonnegative_favorites CHECK (total_favorites >= 0)
        );

        -- Index for ordering by activity (admin dashboards, leaderboards)
        CREATE INDEX idx_realtime_stats_views ON public.merchant_realtime_stats(total_views DESC);
        CREATE INDEX idx_realtime_stats_updated ON public.merchant_realtime_stats(updated_at DESC);

        RAISE NOTICE 'Created merchant_realtime_stats table with indexes';
    ELSE
        RAISE NOTICE 'merchant_realtime_stats table already exists, skipping creation';
    END IF;
END $$;

-- ==============================================================================
-- PHASE 2: ROW LEVEL SECURITY (RLS) ON merchant_realtime_stats
-- ==============================================================================

ALTER TABLE public.merchant_realtime_stats ENABLE ROW LEVEL SECURITY;

-- Drop policies if they exist (idempotent)
DROP POLICY IF EXISTS "Merchants can read own stats" ON public.merchant_realtime_stats;
DROP POLICY IF EXISTS "Admins can read all stats" ON public.merchant_realtime_stats;

-- Policy 1: Merchants can read own stats
CREATE POLICY "Merchants can read own stats"
    ON public.merchant_realtime_stats
    FOR SELECT
    USING (auth.uid() = merchant_id);

-- Policy 2: Admins can read all stats (for analytics, leaderboards)
CREATE POLICY "Admins can read all stats"
    ON public.merchant_realtime_stats
    FOR SELECT
    USING (
        EXISTS (
            SELECT 1 FROM public.profiles
            WHERE id = auth.uid() AND role = 'ADMIN'
        )
    );

-- NOTE: No INSERT/UPDATE/DELETE policies - only triggers modify this table

DO $$
BEGIN
    RAISE NOTICE 'Applied RLS policies to merchant_realtime_stats';
END $$;

-- ==============================================================================
-- PHASE 3: TRIGGER FUNCTION FOR ATOMIC COUNTER UPDATES
-- ==============================================================================

CREATE OR REPLACE FUNCTION public.update_realtime_stats()
RETURNS TRIGGER
SECURITY DEFINER
SET search_path = public
LANGUAGE plpgsql
AS $$
DECLARE
    v_delta INT;
    v_merchant_id UUID;
    v_listing_id TEXT;
    v_action_col TEXT;
    v_current_stats JSONB;
    v_listing_counter BIGINT;
BEGIN
    -- Determine delta (+1 for INSERT, -1 for DELETE)
    IF TG_OP = 'INSERT' THEN
        v_delta := 1;
        v_listing_id := NEW.listing_id::TEXT;

        -- Map action_type to counter column
        CASE NEW.action_type
            WHEN 'VIEW' THEN v_action_col := 'views';
            WHEN 'WHATSAPP_CLICK' THEN v_action_col := 'whatsapp';
            WHEN 'CALL_CLICK' THEN v_action_col := 'calls';
            WHEN 'SHARE' THEN v_action_col := 'shares';
            WHEN 'FAVORITE' THEN v_action_col := 'favorites';
            ELSE v_action_col := NULL;
        END CASE;

    ELSIF TG_OP = 'DELETE' THEN
        v_delta := -1;
        v_listing_id := OLD.listing_id::TEXT;

        -- Map action_type to counter column
        CASE OLD.action_type
            WHEN 'VIEW' THEN v_action_col := 'views';
            WHEN 'WHATSAPP_CLICK' THEN v_action_col := 'whatsapp';
            WHEN 'CALL_CLICK' THEN v_action_col := 'calls';
            WHEN 'SHARE' THEN v_action_col := 'shares';
            WHEN 'FAVORITE' THEN v_action_col := 'favorites';
            ELSE v_action_col := NULL;
        END CASE;
    END IF;

    -- Skip if action_type is unrecognized
    IF v_action_col IS NULL THEN
        RETURN COALESCE(NEW, OLD);
    END IF;

    v_merchant_id := COALESCE(NEW.merchant_id, OLD.merchant_id);

    -- Safety guard: malformed source rows should not break writes
    IF v_merchant_id IS NULL THEN
        RETURN COALESCE(NEW, OLD);
    END IF;

    -- Upsert merchant_realtime_stats row
    -- Use advisory lock to prevent race conditions on concurrent updates
    PERFORM pg_advisory_xact_lock(hashtext('realtime_stats_' || v_merchant_id::TEXT));

    -- Ensure row exists, then update with non-negative guards.
    -- This prevents DELETE paths from violating CHECK constraints.
    INSERT INTO public.merchant_realtime_stats (merchant_id)
    VALUES (v_merchant_id)
    ON CONFLICT (merchant_id) DO NOTHING;

    UPDATE public.merchant_realtime_stats
    SET
        total_views = GREATEST(total_views + CASE WHEN v_action_col = 'views' THEN v_delta ELSE 0 END, 0),
        total_whatsapp_clicks = GREATEST(total_whatsapp_clicks + CASE WHEN v_action_col = 'whatsapp' THEN v_delta ELSE 0 END, 0),
        total_calls = GREATEST(total_calls + CASE WHEN v_action_col = 'calls' THEN v_delta ELSE 0 END, 0),
        total_shares = GREATEST(total_shares + CASE WHEN v_action_col = 'shares' THEN v_delta ELSE 0 END, 0),
        total_favorites = GREATEST(total_favorites + CASE WHEN v_action_col = 'favorites' THEN v_delta ELSE 0 END, 0),
        updated_at = NOW()
    WHERE merchant_id = v_merchant_id;

    -- Update per-listing counters (JSONB)
    -- Only if listing_id is not NULL
    IF v_listing_id IS NOT NULL THEN
        -- Fetch current listing_stats
        SELECT listing_stats INTO v_current_stats
        FROM public.merchant_realtime_stats
        WHERE merchant_id = v_merchant_id;

        -- Initialize listing object if not exists
        IF NOT (v_current_stats ? v_listing_id) THEN
            v_current_stats := jsonb_set(
                COALESCE(v_current_stats, '{}'),
                ARRAY[v_listing_id],
                '{"views": 0, "whatsapp": 0, "calls": 0, "shares": 0, "favorites": 0}'
            );
        END IF;

        -- Increment/decrement listing-specific counter
        v_listing_counter := COALESCE((v_current_stats -> v_listing_id ->> v_action_col)::INT, 0) + v_delta;

        -- Ensure counter doesn't go negative
        v_listing_counter := GREATEST(v_listing_counter, 0);

        -- Update JSONB
        v_current_stats := jsonb_set(
            v_current_stats,
            ARRAY[v_listing_id, v_action_col],
            to_jsonb(v_listing_counter)
        );

        -- Persist updated JSONB
        UPDATE public.merchant_realtime_stats
        SET listing_stats = v_current_stats,
            updated_at = NOW()
        WHERE merchant_id = v_merchant_id;
    END IF;

    RETURN COALESCE(NEW, OLD);
END;
$$;

DO $$
BEGIN
    RAISE NOTICE 'Created update_realtime_stats trigger function';
END $$;

-- ==============================================================================
-- PHASE 4: ATTACH TRIGGERS TO leads_analytics
-- ==============================================================================

-- Drop triggers if they exist (idempotent)
DROP TRIGGER IF EXISTS trg_leads_insert_realtime_stats ON public.leads_analytics;
DROP TRIGGER IF EXISTS trg_leads_delete_realtime_stats ON public.leads_analytics;

-- Trigger on INSERT: Increment counters
CREATE TRIGGER trg_leads_insert_realtime_stats
    AFTER INSERT ON public.leads_analytics
    FOR EACH ROW
    EXECUTE FUNCTION public.update_realtime_stats();

-- Trigger on DELETE: Decrement counters (e.g., during nightly purge)
CREATE TRIGGER trg_leads_delete_realtime_stats
    AFTER DELETE ON public.leads_analytics
    FOR EACH ROW
    EXECUTE FUNCTION public.update_realtime_stats();

DO $$
BEGIN
    RAISE NOTICE 'Attached triggers to leads_analytics table';
END $$;

-- ==============================================================================
-- PHASE 5: BACKFILL HISTORICAL DATA FROM leads_analytics + leads_analytics_daily
-- ==============================================================================

DO $$
DECLARE
    v_start_time TIMESTAMPTZ := NOW();
    v_merchants_count INT;
    v_raw_cutoff TIMESTAMPTZ;
BEGIN
    RAISE NOTICE 'Starting backfill of merchant_realtime_stats...';

    -- Compute dynamic cutoff to avoid overlap between aggregated and raw data.
    -- If daily table has max event_date = D, raw rows from D+1 onward are not aggregated yet.
    SELECT COALESCE(
        (
            SELECT (MAX(event_date) + INTERVAL '1 day')::TIMESTAMPTZ
            FROM public.leads_analytics_daily
        ),
        to_timestamp(0)
    )
    INTO v_raw_cutoff;

    -- Rebuild totals idempotently from canonical sources:
    -- daily aggregates + raw rows not yet included in daily table.
    WITH daily_totals AS (
        SELECT
            lad.merchant_id,
            COALESCE(SUM(CASE WHEN lad.action_type = 'VIEW' THEN lad.total_events ELSE 0 END), 0)::BIGINT AS total_views,
            COALESCE(SUM(CASE WHEN lad.action_type = 'WHATSAPP_CLICK' THEN lad.total_events ELSE 0 END), 0)::BIGINT AS total_whatsapp_clicks,
            COALESCE(SUM(CASE WHEN lad.action_type = 'CALL_CLICK' THEN lad.total_events ELSE 0 END), 0)::BIGINT AS total_calls,
            COALESCE(SUM(CASE WHEN lad.action_type = 'SHARE' THEN lad.total_events ELSE 0 END), 0)::BIGINT AS total_shares,
            COALESCE(SUM(CASE WHEN lad.action_type = 'FAVORITE' THEN lad.total_events ELSE 0 END), 0)::BIGINT AS total_favorites
        FROM public.leads_analytics_daily lad
        GROUP BY lad.merchant_id
    ),
    raw_totals AS (
        SELECT
            la.merchant_id,
            COUNT(*) FILTER (WHERE la.action_type = 'VIEW')::BIGINT AS total_views,
            COUNT(*) FILTER (WHERE la.action_type = 'WHATSAPP_CLICK')::BIGINT AS total_whatsapp_clicks,
            COUNT(*) FILTER (WHERE la.action_type = 'CALL_CLICK')::BIGINT AS total_calls,
            COUNT(*) FILTER (WHERE la.action_type = 'SHARE')::BIGINT AS total_shares,
            COUNT(*) FILTER (WHERE la.action_type = 'FAVORITE')::BIGINT AS total_favorites
        FROM public.leads_analytics la
        WHERE la.created_at >= v_raw_cutoff
        GROUP BY la.merchant_id
    ),
    merged_totals AS (
        SELECT
            COALESCE(d.merchant_id, r.merchant_id) AS merchant_id,
            COALESCE(d.total_views, 0) + COALESCE(r.total_views, 0) AS total_views,
            COALESCE(d.total_whatsapp_clicks, 0) + COALESCE(r.total_whatsapp_clicks, 0) AS total_whatsapp_clicks,
            COALESCE(d.total_calls, 0) + COALESCE(r.total_calls, 0) AS total_calls,
            COALESCE(d.total_shares, 0) + COALESCE(r.total_shares, 0) AS total_shares,
            COALESCE(d.total_favorites, 0) + COALESCE(r.total_favorites, 0) AS total_favorites
        FROM daily_totals d
        FULL OUTER JOIN raw_totals r ON r.merchant_id = d.merchant_id
    )
    INSERT INTO public.merchant_realtime_stats (
        merchant_id,
        total_views,
        total_whatsapp_clicks,
        total_calls,
        total_shares,
        total_favorites
    )
    SELECT
        merchant_id,
        total_views,
        total_whatsapp_clicks,
        total_calls,
        total_shares,
        total_favorites
    FROM merged_totals
    ON CONFLICT (merchant_id) DO UPDATE
    SET
        total_views = EXCLUDED.total_views,
        total_whatsapp_clicks = EXCLUDED.total_whatsapp_clicks,
        total_calls = EXCLUDED.total_calls,
        total_shares = EXCLUDED.total_shares,
        total_favorites = EXCLUDED.total_favorites,
        updated_at = NOW();

    GET DIAGNOSTICS v_merchants_count = ROW_COUNT;
    RAISE NOTICE 'Backfilled % merchant totals using idempotent merge', v_merchants_count;

    -- Step 3: Backfill per-listing stats from leads_analytics (recent data only)
    -- Note: This is expensive for large datasets, so we limit to last 30 days
    WITH listing_aggregates AS (
        SELECT
            la.merchant_id,
            la.listing_id::TEXT AS listing_id,
            jsonb_build_object(
                'views', COUNT(*) FILTER (WHERE la.action_type = 'VIEW'),
                'whatsapp', COUNT(*) FILTER (WHERE la.action_type = 'WHATSAPP_CLICK'),
                'calls', COUNT(*) FILTER (WHERE la.action_type = 'CALL_CLICK'),
                'shares', COUNT(*) FILTER (WHERE la.action_type = 'SHARE'),
                'favorites', COUNT(*) FILTER (WHERE la.action_type = 'FAVORITE')
            ) AS stats
        FROM public.leads_analytics la
        WHERE
            la.listing_id IS NOT NULL
            AND la.created_at >= CURRENT_DATE - INTERVAL '30 days'
        GROUP BY la.merchant_id, la.listing_id
    )
    UPDATE public.merchant_realtime_stats mrs
    SET
        listing_stats = (
            SELECT jsonb_object_agg(la.listing_id, la.stats)
            FROM listing_aggregates la
            WHERE la.merchant_id = mrs.merchant_id
        ),
        updated_at = NOW()
    WHERE EXISTS (
        SELECT 1 FROM listing_aggregates la WHERE la.merchant_id = mrs.merchant_id
    );

    RAISE NOTICE 'Backfilled per-listing stats for last 30 days';
    RAISE NOTICE 'Backfill completed in % seconds', EXTRACT(EPOCH FROM (NOW() - v_start_time))::INT;
END $$;

-- ==============================================================================
-- PHASE 6: CREATE RPC FOR O(1) STATS RETRIEVAL
-- ==============================================================================

CREATE OR REPLACE FUNCTION public.get_merchant_realtime_stats(p_merchant_id UUID)
RETURNS TABLE(
    merchant_id UUID,
    total_views BIGINT,
    total_whatsapp_clicks BIGINT,
    total_calls BIGINT,
    total_shares BIGINT,
    total_favorites BIGINT,
    listing_stats JSONB,
    updated_at TIMESTAMPTZ
)
SECURITY DEFINER
STABLE
SET search_path = public
LANGUAGE plpgsql
AS $$
BEGIN
    -- Authorization check
    IF auth.uid() != p_merchant_id THEN
        -- Allow admins to query any merchant
        IF NOT EXISTS (
            SELECT 1 FROM public.profiles
            WHERE id = auth.uid() AND role = 'ADMIN'
        ) THEN
            RAISE EXCEPTION 'Unauthorized: merchant_id does not match authenticated user';
        END IF;
    END IF;

    -- Return stats (O(1) primary key lookup)
    RETURN QUERY
    SELECT
        mrs.merchant_id,
        mrs.total_views,
        mrs.total_whatsapp_clicks,
        mrs.total_calls,
        mrs.total_shares,
        mrs.total_favorites,
        mrs.listing_stats,
        mrs.updated_at
    FROM public.merchant_realtime_stats mrs
    WHERE mrs.merchant_id = p_merchant_id;

    -- If no row exists, return zeros
    IF NOT FOUND THEN
        RETURN QUERY
        SELECT
            p_merchant_id,
            0::BIGINT,
            0::BIGINT,
            0::BIGINT,
            0::BIGINT,
            0::BIGINT,
            '{}'::JSONB,
            NOW();
    END IF;
END;
$$;

-- Grant execution to authenticated users
REVOKE ALL ON FUNCTION public.get_merchant_realtime_stats(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_merchant_realtime_stats(UUID) TO authenticated;

DO $$
BEGIN
    RAISE NOTICE 'Created get_merchant_realtime_stats RPC';
END $$;

-- ==============================================================================
-- PHASE 7: CREATE RPC FOR TOP PERFORMING LISTINGS (O(1) with JSONB query)
-- ==============================================================================

CREATE OR REPLACE FUNCTION public.get_top_performing_listings(
    p_merchant_id UUID,
    p_metric VARCHAR DEFAULT 'views',  -- 'views', 'whatsapp', 'calls', 'shares', 'favorites'
    p_limit INT DEFAULT 5
)
RETURNS TABLE(
    listing_id UUID,
    views BIGINT,
    whatsapp BIGINT,
    calls BIGINT,
    shares BIGINT,
    favorites BIGINT
)
SECURITY DEFINER
STABLE
SET search_path = public
LANGUAGE plpgsql
AS $$
DECLARE
    v_listing_stats JSONB;
BEGIN
    -- Authorization check
    IF auth.uid() != p_merchant_id THEN
        IF NOT EXISTS (
            SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role = 'ADMIN'
        ) THEN
            RAISE EXCEPTION 'Unauthorized: merchant_id does not match authenticated user';
        END IF;
    END IF;

    -- Validate metric parameter
    IF p_metric NOT IN ('views', 'whatsapp', 'calls', 'shares', 'favorites') THEN
        RAISE EXCEPTION 'Invalid metric. Allowed: views, whatsapp, calls, shares, favorites';
    END IF;

    IF p_limit < 1 OR p_limit > 100 THEN
        RAISE EXCEPTION 'Invalid limit. Allowed range: 1..100';
    END IF;

    -- Fetch listing_stats JSONB
    SELECT mrs.listing_stats INTO v_listing_stats
    FROM public.merchant_realtime_stats mrs
    WHERE mrs.merchant_id = p_merchant_id;

    -- If no stats exist, return empty
    IF v_listing_stats IS NULL THEN
        RETURN;
    END IF;

    -- Parse JSONB and sort by metric
    RETURN QUERY
    WITH parsed_stats AS (
        SELECT
            (kv.key)::UUID AS listing_id,
            COALESCE((kv.value->>'views')::BIGINT, 0) AS views,
            COALESCE((kv.value->>'whatsapp')::BIGINT, 0) AS whatsapp,
            COALESCE((kv.value->>'calls')::BIGINT, 0) AS calls,
            COALESCE((kv.value->>'shares')::BIGINT, 0) AS shares,
            COALESCE((kv.value->>'favorites')::BIGINT, 0) AS favorites
        FROM jsonb_each(v_listing_stats) AS kv(key, value)
        WHERE kv.key ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
    )
    SELECT
        ps.listing_id,
        ps.views,
        ps.whatsapp,
        ps.calls,
        ps.shares,
        ps.favorites
    FROM parsed_stats ps
    ORDER BY
        CASE p_metric
            WHEN 'views' THEN ps.views
            WHEN 'whatsapp' THEN ps.whatsapp
            WHEN 'calls' THEN ps.calls
            WHEN 'shares' THEN ps.shares
            WHEN 'favorites' THEN ps.favorites
        END DESC
    LIMIT p_limit;
END;
$$;

-- Grant execution to authenticated users
REVOKE ALL ON FUNCTION public.get_top_performing_listings(UUID, VARCHAR, INT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_top_performing_listings(UUID, VARCHAR, INT) TO authenticated;

DO $$
BEGIN
    RAISE NOTICE 'Created get_top_performing_listings RPC';
END $$;

-- ==============================================================================
-- VERIFICATION QUERIES (RUN AFTER MIGRATION)
-- ==============================================================================

-- Uncomment to run verification queries:

/*
-- 1. Count merchants with stats
SELECT COUNT(*) AS merchants_with_stats FROM public.merchant_realtime_stats;

-- 2. Top merchants by total views
SELECT
    p.full_name,
    mrs.total_views,
    mrs.total_whatsapp_clicks,
    mrs.total_calls
FROM public.merchant_realtime_stats mrs
JOIN public.profiles p ON p.id = mrs.merchant_id
ORDER BY mrs.total_views DESC
LIMIT 10;

-- 3. Verify counters match raw data (for one merchant)
WITH raw_counts AS (
    SELECT
        merchant_id,
        COUNT(*) FILTER (WHERE action_type = 'VIEW') AS raw_views,
        COUNT(*) FILTER (WHERE action_type = 'WHATSAPP_CLICK') AS raw_whatsapp
    FROM public.leads_analytics
    WHERE merchant_id = '00000000-0000-0000-0000-000000000000'  -- Replace with real UUID
    GROUP BY merchant_id
),
daily_counts AS (
    SELECT
        merchant_id,
        SUM(CASE WHEN action_type = 'VIEW' THEN total_events ELSE 0 END) AS daily_views,
        SUM(CASE WHEN action_type = 'WHATSAPP_CLICK' THEN total_events ELSE 0 END) AS daily_whatsapp
    FROM public.leads_analytics_daily
    WHERE merchant_id = '00000000-0000-0000-0000-000000000000'  -- Replace with real UUID
    GROUP BY merchant_id
)
SELECT
    mrs.total_views,
    COALESCE(rc.raw_views, 0) + COALESCE(dc.daily_views, 0) AS expected_views,
    mrs.total_whatsapp_clicks,
    COALESCE(rc.raw_whatsapp, 0) + COALESCE(dc.daily_whatsapp, 0) AS expected_whatsapp,
    mrs.total_views = (COALESCE(rc.raw_views, 0) + COALESCE(dc.daily_views, 0)) AS views_match,
    mrs.total_whatsapp_clicks = (COALESCE(rc.raw_whatsapp, 0) + COALESCE(dc.daily_whatsapp, 0)) AS whatsapp_match
FROM public.merchant_realtime_stats mrs
LEFT JOIN raw_counts rc ON rc.merchant_id = mrs.merchant_id
LEFT JOIN daily_counts dc ON dc.merchant_id = mrs.merchant_id
WHERE mrs.merchant_id = '00000000-0000-0000-0000-000000000000';  -- Replace with real UUID

-- 4. Test RPC calls
SELECT * FROM public.get_merchant_realtime_stats('00000000-0000-0000-0000-000000000000');  -- Replace
SELECT * FROM public.get_top_performing_listings('00000000-0000-0000-0000-000000000000', 'views', 5);  -- Replace
*/

-- ==============================================================================
-- ROLLBACK INSTRUCTIONS (IF NEEDED)
-- ==============================================================================

/*
-- ROLLBACK STEPS (execute in reverse order):

-- 1. Drop RPCs
DROP FUNCTION IF EXISTS public.get_top_performing_listings(UUID, VARCHAR, INT);
DROP FUNCTION IF EXISTS public.get_merchant_realtime_stats(UUID);

-- 2. Remove triggers
DROP TRIGGER IF EXISTS trg_leads_insert_realtime_stats ON public.leads_analytics;
DROP TRIGGER IF EXISTS trg_leads_delete_realtime_stats ON public.leads_analytics;

-- 3. Drop trigger function
DROP FUNCTION IF EXISTS public.update_realtime_stats();

-- 4. Drop table
DROP TABLE IF EXISTS public.merchant_realtime_stats CASCADE;

-- Note: This will PERMANENTLY delete all realtime stats. Backup first!
*/

-- ==============================================================================
-- END OF MIGRATION
-- ==============================================================================

DO $$
BEGIN
    RAISE NOTICE '========================================';
    RAISE NOTICE 'Migration 006_realtime_analytics_engine.sql COMPLETED';
    RAISE NOTICE 'Dashboard queries now execute in O(1) time';
    RAISE NOTICE 'Next steps:';
    RAISE NOTICE '1. Run verification queries (uncomment above)';
    RAISE NOTICE '2. Update frontend to use get_merchant_realtime_stats RPC';
    RAISE NOTICE '3. Remove adaptive aggregation logic from merchantStore.ts';
    RAISE NOTICE '4. Proceed to PHASE 2 (TanStack Query integration)';
    RAISE NOTICE '========================================';
END $$;
