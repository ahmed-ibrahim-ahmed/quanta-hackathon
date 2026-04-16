-- Migration: 008_phasec_monetization_trust_enforcement.sql
-- Purpose: Phase C (Monetization & Trust) foundation - DB-tier enforcement + value narrative RPC
-- Idempotent: Safe to re-run

-- ==============================================================================
-- PHASE 1: CENTRALIZED EFFECTIVE TIER ARCHITECTURE
-- ==============================================================================

CREATE OR REPLACE FUNCTION public.subscription_tier_rank(p_tier public.subscription_tier)
RETURNS INTEGER
LANGUAGE sql
IMMUTABLE
AS $$
    SELECT CASE p_tier
        WHEN 'FREE' THEN 0
        WHEN 'PRO' THEN 1
        WHEN 'ELITE' THEN 2
        ELSE 0
    END;
$$;

CREATE OR REPLACE FUNCTION public.get_effective_tier(
    p_merchant_id UUID DEFAULT auth.uid()
)
RETURNS public.subscription_tier
SECURITY DEFINER
STABLE
SET search_path = public
LANGUAGE plpgsql
AS $$
DECLARE
    v_role public.user_role;
    v_profile_tier public.subscription_tier;
    v_profile_expires TIMESTAMPTZ;
    v_profile_effective public.subscription_tier := 'FREE';
    v_billing_tier public.subscription_tier;
    v_billing_at TIMESTAMPTZ;
BEGIN
    IF p_merchant_id IS NULL THEN
        RETURN 'FREE';
    END IF;

    SELECT p.role, p.subscription_tier, p.subscription_expires_at
    INTO v_role, v_profile_tier, v_profile_expires
    FROM public.profiles p
    WHERE p.id = p_merchant_id;

    IF NOT FOUND THEN
        RETURN 'FREE';
    END IF;

    -- Admins always have full platform access for support/audit operations.
    IF v_role = 'ADMIN' THEN
        RETURN 'ELITE';
    END IF;

    -- Non-merchant accounts are always treated as FREE for merchant features.
    IF v_role IS DISTINCT FROM 'MERCHANT' THEN
        RETURN 'FREE';
    END IF;

    IF v_profile_tier <> 'FREE'
       AND (v_profile_expires IS NULL OR v_profile_expires >= NOW()) THEN
        v_profile_effective := v_profile_tier;
    END IF;

    -- Billing ledger fallback for cases where profile tier is stale.
    SELECT
        CASE bl.transaction_type
            WHEN 'SUBSCRIPTION_ELITE' THEN 'ELITE'::public.subscription_tier
            ELSE 'PRO'::public.subscription_tier
        END,
        COALESCE(bl.reviewed_at, bl.created_at)
    INTO v_billing_tier, v_billing_at
    FROM public.billing_ledger bl
    WHERE bl.merchant_id = p_merchant_id
      AND bl.status = 'APPROVED'
      AND bl.transaction_type IN ('SUBSCRIPTION_PRO', 'SUBSCRIPTION_ELITE')
    ORDER BY COALESCE(bl.reviewed_at, bl.created_at) DESC
    LIMIT 1;

    IF FOUND
       AND v_billing_at IS NOT NULL
       AND v_billing_at + INTERVAL '30 days' >= NOW()
       AND public.subscription_tier_rank(v_billing_tier) > public.subscription_tier_rank(v_profile_effective)
    THEN
        RETURN v_billing_tier;
    END IF;

    RETURN v_profile_effective;
END;
$$;

CREATE OR REPLACE FUNCTION public.assert_minimum_tier_access(
    p_merchant_id UUID,
    p_required_tier public.subscription_tier
)
RETURNS VOID
SECURITY DEFINER
STABLE
SET search_path = public
LANGUAGE plpgsql
AS $$
DECLARE
    v_caller_role public.user_role;
    v_effective_tier public.subscription_tier;
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Unauthorized: authentication required' USING ERRCODE = '42501';
    END IF;

    IF p_merchant_id IS NULL THEN
        RAISE EXCEPTION 'merchant_id is required';
    END IF;

    IF p_required_tier IS NULL THEN
        RAISE EXCEPTION 'required tier is required';
    END IF;

    SELECT role INTO v_caller_role
    FROM public.profiles
    WHERE id = auth.uid();

    -- Admins can inspect any merchant for support and moderation flows.
    IF auth.uid() <> p_merchant_id THEN
        IF v_caller_role IS DISTINCT FROM 'ADMIN' THEN
            RAISE EXCEPTION 'Unauthorized: merchant_id does not match authenticated user' USING ERRCODE = '42501';
        END IF;
        RETURN;
    END IF;

    v_effective_tier := public.get_effective_tier(p_merchant_id);

    IF public.subscription_tier_rank(v_effective_tier) < public.subscription_tier_rank(p_required_tier) THEN
        RAISE EXCEPTION 'Tier upgrade required. Required: %, current: %', p_required_tier, v_effective_tier
            USING ERRCODE = 'P0001';
    END IF;
END;
$$;

COMMENT ON FUNCTION public.get_effective_tier(UUID) IS
  'Centralized effective-tier resolver using profile role/tier/expiry with billing fallback.';

COMMENT ON FUNCTION public.assert_minimum_tier_access(UUID, public.subscription_tier) IS
  'Hard tier gate for premium RPCs. Blocks insufficient-tier access at database level.';

-- Listing limits must use effective tier (not raw profile tier) to avoid stale-state bypass.
CREATE OR REPLACE FUNCTION public.check_listing_limit()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    current_count INTEGER;
    max_allowed INTEGER;
    effective_tier public.subscription_tier;
BEGIN
    SELECT COUNT(*) INTO current_count
    FROM public.listings
    WHERE merchant_id = NEW.merchant_id
      AND status != 'BANNED';

    effective_tier := public.get_effective_tier(NEW.merchant_id);

    max_allowed := CASE effective_tier
        WHEN 'FREE' THEN 5
        WHEN 'PRO' THEN 50
        WHEN 'ELITE' THEN 500
        ELSE 5
    END;

    IF current_count >= max_allowed THEN
        RAISE EXCEPTION
            'تم الوصول للحد الأقصى من الإعلانات (%) لباقتك الحالية (%). قم بترقية اشتراكك لإضافة المزيد.',
            max_allowed, effective_tier
            USING ERRCODE = 'P0001';
    END IF;

    RETURN NEW;
END;
$$;

-- Optional defense-in-depth: direct reads of realtime stats also require PRO+.
DROP POLICY IF EXISTS "Merchants can read own stats" ON public.merchant_realtime_stats;
CREATE POLICY "Merchants can read own stats"
    ON public.merchant_realtime_stats
    FOR SELECT
    USING (
        auth.uid() = merchant_id
        AND public.subscription_tier_rank(public.get_effective_tier(auth.uid()))
            >= public.subscription_tier_rank('PRO'::public.subscription_tier)
    );

-- Premium action logs are PRO+ only (telemetry events remain writable by all tiers).
DROP POLICY IF EXISTS "Merchants can insert own opportunity actions" ON public.merchant_opportunity_actions;
CREATE POLICY "Merchants can insert own opportunity actions"
    ON public.merchant_opportunity_actions
    FOR INSERT
    WITH CHECK (
        auth.uid() = merchant_id
        AND public.subscription_tier_rank(public.get_effective_tier(auth.uid()))
            >= public.subscription_tier_rank('PRO'::public.subscription_tier)
    );

DROP POLICY IF EXISTS "Merchants can read own opportunity actions" ON public.merchant_opportunity_actions;
CREATE POLICY "Merchants can read own opportunity actions"
    ON public.merchant_opportunity_actions
    FOR SELECT
    USING (
        auth.uid() = merchant_id
        AND public.subscription_tier_rank(public.get_effective_tier(auth.uid()))
            >= public.subscription_tier_rank('PRO'::public.subscription_tier)
    );

-- ==============================================================================
-- PHASE 1B: HARD GATING ON PREMIUM RPC CHOKE POINTS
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
    PERFORM public.assert_minimum_tier_access(p_merchant_id, 'PRO'::public.subscription_tier);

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

CREATE OR REPLACE FUNCTION public.get_top_performing_listings(
    p_merchant_id UUID,
    p_metric VARCHAR DEFAULT 'views',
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
    PERFORM public.assert_minimum_tier_access(p_merchant_id, 'PRO'::public.subscription_tier);

    IF p_metric NOT IN ('views', 'whatsapp', 'calls', 'shares', 'favorites') THEN
        RAISE EXCEPTION 'Invalid metric. Allowed: views, whatsapp, calls, shares, favorites';
    END IF;

    IF p_limit < 1 OR p_limit > 100 THEN
        RAISE EXCEPTION 'Invalid limit. Allowed range: 1..100';
    END IF;

    SELECT mrs.listing_stats INTO v_listing_stats
    FROM public.merchant_realtime_stats mrs
    WHERE mrs.merchant_id = p_merchant_id;

    IF v_listing_stats IS NULL THEN
        RETURN;
    END IF;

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

CREATE OR REPLACE FUNCTION public.get_merchant_opportunity_queue(
    p_merchant_id UUID,
    p_limit INT DEFAULT 10
)
RETURNS TABLE (
    opportunity_id TEXT,
    merchant_id UUID,
    listing_id UUID,
    listing_model TEXT,
    listing_brand public.phone_brand,
    opportunity_type TEXT,
    priority_score NUMERIC,
    priority_band TEXT,
    headline TEXT,
    reason TEXT,
    recommended_action TEXT,
    quick_action TEXT,
    target_url TEXT,
    current_price NUMERIC,
    suggested_price NUMERIC,
    views_30d BIGINT,
    contacts_30d BIGINT,
    favorites_30d BIGINT,
    image_count INT,
    warm_leads_pending INT,
    conversion_rate NUMERIC,
    generated_at TIMESTAMPTZ
)
SECURITY DEFINER
STABLE
SET search_path = public
LANGUAGE plpgsql
AS $$
DECLARE
    v_raw_cutoff TIMESTAMPTZ;
BEGIN
    PERFORM public.assert_minimum_tier_access(p_merchant_id, 'PRO'::public.subscription_tier);

    IF p_limit < 1 OR p_limit > 50 THEN
        RAISE EXCEPTION 'Invalid limit. Allowed range: 1..50';
    END IF;

    SELECT COALESCE(
        (
            SELECT (MAX(lad.event_date) + INTERVAL '1 day')::TIMESTAMPTZ
            FROM public.leads_analytics_daily lad
            WHERE lad.merchant_id = p_merchant_id
        ),
        to_timestamp(0)
    )
    INTO v_raw_cutoff;

    RETURN QUERY
    WITH listing_base AS (
        SELECT
            l.id AS listing_id,
            l.merchant_id,
            l.model,
            l.brand,
            l.status,
            l.price,
            COALESCE(array_length(l.images, 1), 0) AS image_count,
            GREATEST(1, EXTRACT(EPOCH FROM (NOW() - l.created_at))::INT / 86400) AS age_days
        FROM public.listings l
        WHERE l.merchant_id = p_merchant_id
          AND l.status IN ('ACTIVE', 'RESERVED')
    ),
    daily_metrics AS (
        SELECT
            lad.listing_id,
            COALESCE(SUM(CASE WHEN lad.action_type = 'VIEW' THEN lad.total_events ELSE 0 END), 0)::BIGINT AS views_30d,
            COALESCE(SUM(CASE WHEN lad.action_type = 'WHATSAPP_CLICK' THEN lad.total_events ELSE 0 END), 0)::BIGINT
            + COALESCE(SUM(CASE WHEN lad.action_type = 'CALL_CLICK' THEN lad.total_events ELSE 0 END), 0)::BIGINT AS contacts_30d
        FROM public.leads_analytics_daily lad
        WHERE lad.merchant_id = p_merchant_id
          AND lad.event_date >= CURRENT_DATE - INTERVAL '30 days'
          AND lad.listing_id IS NOT NULL
        GROUP BY lad.listing_id
    ),
    raw_metrics AS (
        SELECT
            la.listing_id,
            COUNT(*) FILTER (WHERE la.action_type = 'VIEW')::BIGINT AS views_30d,
            (
                COUNT(*) FILTER (WHERE la.action_type = 'WHATSAPP_CLICK')
                + COUNT(*) FILTER (WHERE la.action_type = 'CALL_CLICK')
            )::BIGINT AS contacts_30d
        FROM public.leads_analytics la
        WHERE la.merchant_id = p_merchant_id
          AND la.listing_id IS NOT NULL
          AND la.created_at >= GREATEST(v_raw_cutoff, NOW() - INTERVAL '30 days')
        GROUP BY la.listing_id
    ),
    favorites_metrics AS (
        SELECT
            uf.listing_id,
            COUNT(DISTINCT uf.user_id)::BIGINT AS favorites_30d
        FROM public.user_favorites uf
        INNER JOIN public.listings l ON l.id = uf.listing_id
        WHERE l.merchant_id = p_merchant_id
          AND uf.created_at >= NOW() - INTERVAL '30 days'
        GROUP BY uf.listing_id
    ),
    warm_lead_metrics AS (
        SELECT
            la.listing_id,
            COUNT(*)::INT AS warm_leads_pending
        FROM public.merchant_lead_notes mln
        INNER JOIN public.leads_analytics la ON la.id = mln.lead_id
        WHERE mln.merchant_id = p_merchant_id
          AND mln.status_tag IN ('NEW', 'NEGOTIATING')
          AND mln.updated_at <= NOW() - INTERVAL '24 hours'
          AND la.listing_id IS NOT NULL
        GROUP BY la.listing_id
    ),
    enriched AS (
        SELECT
            lb.listing_id,
            lb.merchant_id,
            lb.model,
            lb.brand,
            lb.status,
            lb.price,
            lb.image_count,
            lb.age_days,
            COALESCE(dm.views_30d, 0) + COALESCE(rm.views_30d, 0) AS views_30d,
            COALESCE(dm.contacts_30d, 0) + COALESCE(rm.contacts_30d, 0) AS contacts_30d,
            COALESCE(fm.favorites_30d, 0) AS favorites_30d,
            COALESCE(wm.warm_leads_pending, 0) AS warm_leads_pending
        FROM listing_base lb
        LEFT JOIN daily_metrics dm ON dm.listing_id = lb.listing_id
        LEFT JOIN raw_metrics rm ON rm.listing_id = lb.listing_id
        LEFT JOIN favorites_metrics fm ON fm.listing_id = lb.listing_id
        LEFT JOIN warm_lead_metrics wm ON wm.listing_id = lb.listing_id
    ),
    candidates AS (
        SELECT
            'LOW_CONVERSION:' || e.listing_id::TEXT AS opportunity_id,
            e.merchant_id,
            e.listing_id,
            e.model,
            e.brand,
            'LOW_CONVERSION'::TEXT AS opportunity_type,
            (
                58
                + LEAST(22, e.views_30d::NUMERIC / 18)
                + LEAST(12, e.favorites_30d::NUMERIC / 4)
                + LEAST(8, GREATEST(1.5 - ((e.contacts_30d::NUMERIC / NULLIF(e.views_30d::NUMERIC, 0)) * 100), 0) * 4)
            ) AS priority_score,
            'تحويل منخفض رغم الزيارات'::TEXT AS headline,
            ('حقق الإعلان ' || e.views_30d || ' مشاهدة خلال 30 يوم لكن التواصل الفعلي منخفض.')::TEXT AS reason,
            'خفّض السعر بنسبة 5% أو حسّن الصورة الأولى لرفع التحويل.'::TEXT AS recommended_action,
            'PRICE_CUT_5'::TEXT AS quick_action,
            ('/product/' || e.listing_id::TEXT)::TEXT AS target_url,
            e.price AS current_price,
            ROUND((e.price * 0.95)::NUMERIC, 2) AS suggested_price,
            e.views_30d,
            e.contacts_30d,
            e.favorites_30d,
            e.image_count,
            e.warm_leads_pending,
            ROUND(COALESCE((e.contacts_30d::NUMERIC / NULLIF(e.views_30d::NUMERIC, 0)) * 100, 0), 2) AS conversion_rate
        FROM enriched e
        WHERE e.views_30d >= 30
          AND COALESCE((e.contacts_30d::NUMERIC / NULLIF(e.views_30d::NUMERIC, 0)) * 100, 0) < 1.5

        UNION ALL

        SELECT
            'LOW_VISIBILITY:' || e.listing_id::TEXT AS opportunity_id,
            e.merchant_id,
            e.listing_id,
            e.model,
            e.brand,
            'LOW_VISIBILITY'::TEXT AS opportunity_type,
            (
                44
                + LEAST(24, e.age_days::NUMERIC / 2)
                + LEAST(18, GREATEST(14 - e.views_30d, 0)::NUMERIC * 1.2)
                + CASE WHEN e.image_count < 3 THEN 6 ELSE 0 END
            ) AS priority_score,
            'ظهور منخفض لإعلان قديم'::TEXT AS headline,
            ('الإعلان عمره ' || e.age_days || ' يوم وحقق فقط ' || e.views_30d || ' مشاهدة.')::TEXT AS reason,
            'حسّن العنوان والصورة الأولى أو أعد نشر الإعلان بتفاصيل أقوى.'::TEXT AS recommended_action,
            'NONE'::TEXT AS quick_action,
            '/dashboard?tab=inventory'::TEXT AS target_url,
            e.price AS current_price,
            e.price AS suggested_price,
            e.views_30d,
            e.contacts_30d,
            e.favorites_30d,
            e.image_count,
            e.warm_leads_pending,
            ROUND(COALESCE((e.contacts_30d::NUMERIC / NULLIF(e.views_30d::NUMERIC, 0)) * 100, 0), 2) AS conversion_rate
        FROM enriched e
        WHERE e.age_days >= 10
          AND e.views_30d < 14

        UNION ALL

        SELECT
            'MISSING_MEDIA:' || e.listing_id::TEXT AS opportunity_id,
            e.merchant_id,
            e.listing_id,
            e.model,
            e.brand,
            'MISSING_MEDIA'::TEXT AS opportunity_type,
            (
                40
                + ((3 - e.image_count)::NUMERIC * 12)
                + LEAST(16, e.views_30d::NUMERIC / 25)
                + LEAST(10, e.favorites_30d::NUMERIC / 3)
            ) AS priority_score,
            'الصور غير كافية لرفع الثقة'::TEXT AS headline,
            ('الإعلان يحتوي على ' || e.image_count || ' صورة فقط، وهذا يخفض احتمالية التواصل.')::TEXT AS reason,
            'أضف 4-6 صور واضحة (أمام/خلف/شاشة/حواف) لزيادة الثقة.'::TEXT AS recommended_action,
            'NONE'::TEXT AS quick_action,
            ('/product/' || e.listing_id::TEXT)::TEXT AS target_url,
            e.price AS current_price,
            e.price AS suggested_price,
            e.views_30d,
            e.contacts_30d,
            e.favorites_30d,
            e.image_count,
            e.warm_leads_pending,
            ROUND(COALESCE((e.contacts_30d::NUMERIC / NULLIF(e.views_30d::NUMERIC, 0)) * 100, 0), 2) AS conversion_rate
        FROM enriched e
        WHERE e.image_count < 3

        UNION ALL

        SELECT
            'WARM_LEADS_PENDING:' || e.listing_id::TEXT AS opportunity_id,
            e.merchant_id,
            e.listing_id,
            e.model,
            e.brand,
            'WARM_LEADS_PENDING'::TEXT AS opportunity_type,
            (
                54
                + LEAST(30, e.warm_leads_pending::NUMERIC * 7)
                + LEAST(12, e.favorites_30d::NUMERIC / 2)
                + LEAST(8, e.views_30d::NUMERIC / 35)
            ) AS priority_score,
            'عملاء مهتمون بحاجة متابعة'::TEXT AS headline,
            (e.warm_leads_pending || ' عميل في وضع متابعة (NEW/NEGOTIATING) بدون تحديث حديث.')::TEXT AS reason,
            'افتح تبويب العملاء ونفّذ متابعة سريعة اليوم.'::TEXT AS recommended_action,
            'NONE'::TEXT AS quick_action,
            '/dashboard?tab=leads'::TEXT AS target_url,
            e.price AS current_price,
            e.price AS suggested_price,
            e.views_30d,
            e.contacts_30d,
            e.favorites_30d,
            e.image_count,
            e.warm_leads_pending,
            ROUND(COALESCE((e.contacts_30d::NUMERIC / NULLIF(e.views_30d::NUMERIC, 0)) * 100, 0), 2) AS conversion_rate
        FROM enriched e
        WHERE e.warm_leads_pending >= 2
    ),
    filtered AS (
        SELECT c.*
        FROM candidates c
        LEFT JOIN LATERAL (
            SELECT moa.action_type
            FROM public.merchant_opportunity_actions moa
            WHERE moa.merchant_id = p_merchant_id
              AND moa.opportunity_id = c.opportunity_id
              AND moa.created_at >= NOW() - INTERVAL '21 days'
            ORDER BY moa.created_at DESC
            LIMIT 1
        ) act ON TRUE
        WHERE COALESCE(act.action_type, '') NOT IN ('DISMISSED', 'COMPLETED')
    )
    SELECT
        f.opportunity_id,
        f.merchant_id,
        f.listing_id,
        f.model,
        f.brand,
        f.opportunity_type,
        ROUND(f.priority_score, 2) AS priority_score,
        CASE
            WHEN f.priority_score >= 80 THEN 'HIGH'
            WHEN f.priority_score >= 60 THEN 'MEDIUM'
            ELSE 'LOW'
        END AS priority_band,
        f.headline,
        f.reason,
        f.recommended_action,
        f.quick_action,
        f.target_url,
        f.current_price,
        f.suggested_price,
        f.views_30d,
        f.contacts_30d,
        f.favorites_30d,
        f.image_count,
        f.warm_leads_pending,
        f.conversion_rate,
        NOW() AS generated_at
    FROM filtered f
    ORDER BY f.priority_score DESC, f.views_30d DESC
    LIMIT p_limit;
END;
$$;

CREATE OR REPLACE FUNCTION public.record_opportunity_action(
    p_merchant_id UUID,
    p_opportunity_id TEXT,
    p_listing_id UUID,
    p_opportunity_type TEXT,
    p_action_type TEXT,
    p_payload JSONB DEFAULT '{}'
)
RETURNS UUID
SECURITY DEFINER
SET search_path = public
LANGUAGE plpgsql
AS $$
DECLARE
    v_action_id UUID;
BEGIN
    PERFORM public.assert_minimum_tier_access(p_merchant_id, 'PRO'::public.subscription_tier);

    IF p_opportunity_type NOT IN ('LOW_CONVERSION', 'LOW_VISIBILITY', 'MISSING_MEDIA', 'WARM_LEADS_PENDING') THEN
        RAISE EXCEPTION 'Invalid opportunity type';
    END IF;

    IF p_action_type NOT IN ('VIEWED', 'DISMISSED', 'COMPLETED', 'PRICE_UPDATED', 'STATUS_UPDATED') THEN
        RAISE EXCEPTION 'Invalid action type';
    END IF;

    INSERT INTO public.merchant_opportunity_actions (
        merchant_id,
        opportunity_id,
        listing_id,
        opportunity_type,
        action_type,
        action_payload
    )
    VALUES (
        p_merchant_id,
        p_opportunity_id,
        p_listing_id,
        p_opportunity_type,
        p_action_type,
        COALESCE(p_payload, '{}'::JSONB)
    )
    RETURNING id INTO v_action_id;

    RETURN v_action_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.apply_opportunity_price_update(
    p_merchant_id UUID,
    p_listing_id UUID,
    p_new_price NUMERIC,
    p_opportunity_id TEXT,
    p_opportunity_type TEXT DEFAULT 'LOW_CONVERSION'
)
RETURNS TABLE (
    listing_id UUID,
    new_price NUMERIC,
    updated_at TIMESTAMPTZ
)
SECURITY DEFINER
SET search_path = public
LANGUAGE plpgsql
AS $$
DECLARE
    v_old_price NUMERIC;
BEGIN
    PERFORM public.assert_minimum_tier_access(p_merchant_id, 'PRO'::public.subscription_tier);

    IF p_new_price IS NULL OR p_new_price <= 0 THEN
        RAISE EXCEPTION 'Invalid price. Price must be greater than zero';
    END IF;

    SELECT l.price INTO v_old_price
    FROM public.listings l
    WHERE l.id = p_listing_id
      AND l.merchant_id = p_merchant_id;

    IF v_old_price IS NULL THEN
        RAISE EXCEPTION 'Listing not found or unauthorized';
    END IF;

    RETURN QUERY
    UPDATE public.listings l
    SET
        price = p_new_price,
        updated_at = NOW()
    WHERE l.id = p_listing_id
      AND l.merchant_id = p_merchant_id
      AND l.status IN ('ACTIVE', 'RESERVED', 'HIDDEN', 'DRAFT')
    RETURNING l.id, l.price, l.updated_at;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Listing cannot be updated in current status';
    END IF;

    PERFORM public.record_opportunity_action(
        p_merchant_id,
        p_opportunity_id,
        p_listing_id,
        p_opportunity_type,
        'PRICE_UPDATED',
        jsonb_build_object(
            'old_price', v_old_price,
            'new_price', p_new_price,
            'change_percent', ROUND(((p_new_price - v_old_price) / NULLIF(v_old_price, 0)) * 100, 2)
        )
    );
END;
$$;

-- ==============================================================================
-- PHASE 2: VALUE NARRATIVE ENGINE RPC
-- ==============================================================================

CREATE OR REPLACE FUNCTION public.calculate_merchant_missed_value(
    p_merchant_id UUID,
    p_window_days INT DEFAULT 30
)
RETURNS TABLE (
    merchant_id UUID,
    effective_tier public.subscription_tier,
    window_days INT,
    active_listings INT,
    views_observed BIGINT,
    contacts_observed BIGINT,
    conversion_rate_pct NUMERIC,
    projected_extra_views BIGINT,
    projected_extra_contacts BIGINT,
    projected_extra_sales NUMERIC,
    estimated_missed_revenue_sdg NUMERIC,
    confidence_score NUMERIC,
    rationale JSONB,
    generated_at TIMESTAMPTZ
)
SECURITY DEFINER
STABLE
SET search_path = public
LANGUAGE plpgsql
AS $$
DECLARE
    v_window INT := GREATEST(7, LEAST(COALESCE(p_window_days, 30), 90));
    v_effective public.subscription_tier;
    v_raw_cutoff TIMESTAMPTZ;
    v_views BIGINT := 0;
    v_contacts BIGINT := 0;
    v_active_listings INT := 0;
    v_avg_price NUMERIC := 0;
    v_sold_count INT := 0;
    v_insight_clicks INT := 0;
    v_reco_applied INT := 0;
    v_dismissed_actions INT := 0;
    v_adoption_gap NUMERIC := 0.75;
    v_conversion_uplift_pp NUMERIC := 0;
    v_extra_views NUMERIC := 0;
    v_extra_contacts NUMERIC := 0;
    v_close_rate NUMERIC := 0.12;
    v_extra_sales NUMERIC := 0;
    v_missed_revenue NUMERIC := 0;
    v_confidence NUMERIC := 0.35;
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Unauthorized: authentication required' USING ERRCODE = '42501';
    END IF;

    IF auth.uid() != p_merchant_id THEN
        IF NOT EXISTS (
            SELECT 1
            FROM public.profiles
            WHERE id = auth.uid() AND role = 'ADMIN'
        ) THEN
            RAISE EXCEPTION 'Unauthorized: merchant_id does not match authenticated user' USING ERRCODE = '42501';
        END IF;
    END IF;

    v_effective := public.get_effective_tier(p_merchant_id);

    SELECT COALESCE(
        (
            SELECT (MAX(lad.event_date) + INTERVAL '1 day')::TIMESTAMPTZ
            FROM public.leads_analytics_daily lad
            WHERE lad.merchant_id = p_merchant_id
        ),
        to_timestamp(0)
    )
    INTO v_raw_cutoff;

    SELECT
        COUNT(*)::INT,
        COALESCE(AVG(l.price), 0)::NUMERIC
    INTO v_active_listings, v_avg_price
    FROM public.listings l
    WHERE l.merchant_id = p_merchant_id
      AND l.status IN ('ACTIVE', 'RESERVED');

    WITH daily_totals AS (
        SELECT
            COALESCE(SUM(CASE WHEN lad.action_type = 'VIEW' THEN lad.total_events ELSE 0 END), 0)::BIGINT AS views,
            COALESCE(SUM(CASE WHEN lad.action_type = 'WHATSAPP_CLICK' THEN lad.total_events ELSE 0 END), 0)::BIGINT
                + COALESCE(SUM(CASE WHEN lad.action_type = 'CALL_CLICK' THEN lad.total_events ELSE 0 END), 0)::BIGINT AS contacts
        FROM public.leads_analytics_daily lad
        WHERE lad.merchant_id = p_merchant_id
          AND lad.event_date >= CURRENT_DATE - make_interval(days => v_window)
    ),
    raw_totals AS (
        SELECT
            COUNT(*) FILTER (WHERE la.action_type = 'VIEW')::BIGINT AS views,
            (
                COUNT(*) FILTER (WHERE la.action_type = 'WHATSAPP_CLICK')
                + COUNT(*) FILTER (WHERE la.action_type = 'CALL_CLICK')
            )::BIGINT AS contacts
        FROM public.leads_analytics la
        WHERE la.merchant_id = p_merchant_id
          AND la.created_at >= GREATEST(v_raw_cutoff, NOW() - make_interval(days => v_window))
    )
    SELECT
        COALESCE(d.views, 0) + COALESCE(r.views, 0),
        COALESCE(d.contacts, 0) + COALESCE(r.contacts, 0)
    INTO v_views, v_contacts
    FROM daily_totals d
    CROSS JOIN raw_totals r;

    SELECT
        COUNT(*) FILTER (WHERE mpe.event_name = 'insight_clicked')::INT,
        COUNT(*) FILTER (WHERE mpe.event_name = 'recommendation_applied')::INT
    INTO v_insight_clicks, v_reco_applied
    FROM public.merchant_product_events mpe
    WHERE mpe.merchant_id = p_merchant_id
      AND mpe.created_at >= NOW() - make_interval(days => v_window);

    SELECT COUNT(*)::INT
    INTO v_dismissed_actions
    FROM public.merchant_opportunity_actions moa
    WHERE moa.merchant_id = p_merchant_id
      AND moa.action_type = 'DISMISSED'
      AND moa.created_at >= NOW() - make_interval(days => v_window);

    SELECT COUNT(*)::INT
    INTO v_sold_count
    FROM public.listings l
    WHERE l.merchant_id = p_merchant_id
      AND l.status = 'SOLD'
            AND l.updated_at >= NOW() - make_interval(days => v_window);

    IF v_insight_clicks > 0 THEN
        v_adoption_gap := GREATEST(0, 1 - (v_reco_applied::NUMERIC / v_insight_clicks::NUMERIC));
    END IF;

    IF v_effective = 'FREE' THEN
        -- Extra visibility from homepage promotion + ranking uplift.
        v_extra_views := (v_views::NUMERIC * 0.22) + (v_active_listings::NUMERIC * 9);

        -- Conversion uplift from diagnostics usage and unresolved opportunity pressure.
        v_conversion_uplift_pp := LEAST(
            2.8,
            0.4 + (v_adoption_gap * 1.1) + LEAST(v_dismissed_actions, 12) * 0.03
        );

        v_extra_contacts :=
            -- Contacts gained from additional promoted impressions at baseline CVR.
            (v_extra_views * COALESCE(v_contacts::NUMERIC / NULLIF(v_views::NUMERIC, 0), 0.012))
            -- Contacts gained from better decision quality on existing traffic.
            + (v_views::NUMERIC * (v_conversion_uplift_pp / 100.0));

        IF v_contacts > 0 THEN
            v_close_rate := LEAST(0.25, GREATEST(0.05, v_sold_count::NUMERIC / v_contacts::NUMERIC));
        END IF;

        v_extra_sales := GREATEST(v_extra_contacts, 0) * v_close_rate;
        v_missed_revenue := v_extra_sales * GREATEST(v_avg_price, 1);
    ELSE
        v_extra_views := 0;
        v_extra_contacts := 0;
        v_extra_sales := 0;
        v_missed_revenue := 0;
        v_conversion_uplift_pp := 0;
    END IF;

    -- Confidence from sample size + engagement signal quality.
    v_confidence := LEAST(
        0.98,
        0.30
        + LEAST(0.30, v_views::NUMERIC / 5000.0)
        + LEAST(0.20, (v_insight_clicks + v_reco_applied)::NUMERIC / 120.0)
        + LEAST(0.18, v_active_listings::NUMERIC / 40.0)
    );

    RETURN QUERY
    SELECT
        p_merchant_id,
        v_effective,
        v_window,
        v_active_listings,
        v_views,
        v_contacts,
        ROUND(COALESCE((v_contacts::NUMERIC / NULLIF(v_views::NUMERIC, 0)) * 100, 0), 2),
        GREATEST(ROUND(v_extra_views), 0)::BIGINT,
        GREATEST(ROUND(v_extra_contacts), 0)::BIGINT,
        ROUND(v_extra_sales, 2),
        ROUND(v_missed_revenue, 2),
        ROUND(v_confidence, 3),
        jsonb_build_object(
            'baseline', jsonb_build_object(
                'views', v_views,
                'contacts', v_contacts,
                'conversion_rate_pct', ROUND(COALESCE((v_contacts::NUMERIC / NULLIF(v_views::NUMERIC, 0)) * 100, 0), 2),
                'active_listings', v_active_listings,
                'avg_price_sdg', ROUND(v_avg_price, 2)
            ),
            'telemetry_signals', jsonb_build_object(
                'insight_clicked', v_insight_clicks,
                'recommendation_applied', v_reco_applied,
                'dismissed_opportunities', v_dismissed_actions,
                'adoption_gap', ROUND(v_adoption_gap, 3)
            ),
            'assumptions', jsonb_build_object(
                'visibility_uplift_ratio', 0.22,
                'conversion_uplift_pp', ROUND(v_conversion_uplift_pp, 3),
                'contact_to_sale_rate', ROUND(v_close_rate, 3)
            )
        ),
        NOW();
END;
$$;

COMMENT ON FUNCTION public.calculate_merchant_missed_value(UUID, INT) IS
  'PLG value narrative: projects missed value from staying below PRO using analytics + Phase B telemetry.';

-- ==============================================================================
-- PHASE 1/2 GRANTS
-- ==============================================================================

REVOKE ALL ON FUNCTION public.subscription_tier_rank(public.subscription_tier) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_effective_tier(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.assert_minimum_tier_access(UUID, public.subscription_tier) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.calculate_merchant_missed_value(UUID, INT) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.get_effective_tier(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.calculate_merchant_missed_value(UUID, INT) TO authenticated;

DO $$
BEGIN
    RAISE NOTICE 'Migration 008_phasec_monetization_trust_enforcement.sql completed (Phase 1 + Phase 2)';
END $$;
