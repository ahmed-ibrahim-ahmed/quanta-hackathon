-- ============================================================================
-- QUANTA — Analytics Aggregation & Data Lifecycle
-- Run this ONCE in Supabase SQL Editor to set up automated data cleanup.
--
-- What this does:
--  1. Creates a `leads_analytics_daily` table that stores daily summaries
--     (tiny) instead of raw event rows (huge).
--  2. Creates a function `aggregate_and_purge_analytics()` that:
--     a. Aggregates raw events older than 2 days into the summary table.
--     b. Deletes those raw rows to free up space.
--  3. Schedules the function to run nightly via pg_cron (built into Supabase).
--
-- Result: leads_analytics never grows beyond ~2 days of raw data (~50K rows),
-- while the summary table gives merchants full historical analytics.
-- Database size stays well within the 500 MB free tier limit.
-- ============================================================================


-- ============================================================================
-- STEP 1: Summary table — daily aggregated analytics per listing+action
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.leads_analytics_daily (
    id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    merchant_id     UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    listing_id      UUID,  -- nullable: listing may have been deleted
    action_type     public.lead_action_type NOT NULL,
    event_date      DATE NOT NULL,
    unique_visitors INTEGER NOT NULL DEFAULT 0,  -- COUNT(DISTINCT visitor_id)
    total_events    INTEGER NOT NULL DEFAULT 0,  -- COUNT(*)

    -- One row per (merchant, listing, action, date) — no duplicates
    CONSTRAINT uq_daily_lead UNIQUE (merchant_id, listing_id, action_type, event_date)
);

COMMENT ON TABLE public.leads_analytics_daily IS
    'Daily-aggregated analytics. Replaces raw leads_analytics rows after 2 days. '
    'Total size: ~200 bytes × active_listings × 5 actions × 365 days ≈ trivial.';

-- Index for the merchant analytics dashboard query:
-- "Show me my analytics for the last 30 days"
CREATE INDEX IF NOT EXISTS idx_daily_merchant_date
    ON public.leads_analytics_daily (merchant_id, event_date DESC);

-- RLS on the summary table
ALTER TABLE public.leads_analytics_daily ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.leads_analytics_daily FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Merchants can read their own daily analytics" ON public.leads_analytics_daily;
CREATE POLICY "Merchants can read their own daily analytics"
    ON public.leads_analytics_daily
    FOR SELECT
    USING (auth.uid() = merchant_id);

DROP POLICY IF EXISTS "Admins can read all daily analytics" ON public.leads_analytics_daily;
CREATE POLICY "Admins can read all daily analytics"
    ON public.leads_analytics_daily
    FOR SELECT
    USING (
        EXISTS (
            SELECT 1 FROM public.profiles
            WHERE id = auth.uid() AND role = 'ADMIN'
        )
    );


-- ============================================================================
-- STEP 2: Aggregation function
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
    -- Aggregate raw rows older than 2 days into the daily summary
    INSERT INTO public.leads_analytics_daily
        (merchant_id, listing_id, action_type, event_date, unique_visitors, total_events)
    SELECT
        merchant_id,
        listing_id,
        action_type,
        created_at::DATE AS event_date,
        COUNT(DISTINCT visitor_id) AS unique_visitors,
        COUNT(*) AS total_events
    FROM public.leads_analytics
    WHERE created_at::DATE <= cutoff_date
    GROUP BY merchant_id, listing_id, action_type, created_at::DATE
    ON CONFLICT (merchant_id, listing_id, action_type, event_date)
    DO UPDATE SET
        -- Re-aggregate in case the job ran before all events for that day arrived
        unique_visitors = EXCLUDED.unique_visitors,
        total_events    = EXCLUDED.total_events;

    -- Delete the raw rows that have been aggregated
    DELETE FROM public.leads_analytics
    WHERE created_at::DATE <= cutoff_date;

    RAISE NOTICE 'Analytics aggregated and purged up to %', cutoff_date;
END;
$$;


-- ============================================================================
-- STEP 3: Schedule nightly via pg_cron (requires enabling the extension first)
--
-- HOW TO ENABLE pg_cron on Supabase Free Tier:
--   Supabase Dashboard → Database → Extensions → search "pg_cron" → Enable
--   Then come back here and run the block below.
--
-- If you prefer NOT to enable pg_cron, the GitHub Actions workflow
-- (.github/workflows/supabase-keepalive.yml) handles this automatically
-- as a free alternative — no action needed.
-- ============================================================================

DO $$
BEGIN
  -- Only schedule if pg_cron extension is available
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN

    -- Remove existing job to make this script re-runnable
    PERFORM cron.unschedule('quanta-analytics-cleanup')
    FROM cron.job
    WHERE jobname = 'quanta-analytics-cleanup';

    PERFORM cron.schedule(
      'quanta-analytics-cleanup',
      '0 2 * * *',   -- every day at 02:00 UTC
      $cmd$ SELECT public.aggregate_and_purge_analytics(); $cmd$
    );

    RAISE NOTICE 'pg_cron job scheduled successfully.';
  ELSE
    RAISE NOTICE 'pg_cron not enabled — skipping schedule. Use GitHub Actions cron instead (already in repo).';
  END IF;
END;
$$;


-- ============================================================================
-- VALIDATION: Run these lines one at a time to test
-- ============================================================================
-- SELECT public.aggregate_and_purge_analytics();
-- SELECT COUNT(*) FROM public.leads_analytics;         -- should be low (last 2 days only)
-- SELECT COUNT(*) FROM public.leads_analytics_daily;   -- grows over time
-- ============================================================================
