-- Migration: 007_phaseb_opportunity_queue_engine.sql
-- Purpose: Phase B+ Opportunity Queue analytical engine (server-side ranking + action logging)
-- Idempotent: Safe to re-run

-- ==============================================================================
-- PHASE 1: OPPORTUNITY ACTION LOG TABLE
-- ==============================================================================

CREATE TABLE IF NOT EXISTS public.merchant_opportunity_actions (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    merchant_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    opportunity_id TEXT NOT NULL,
    listing_id UUID REFERENCES public.listings(id) ON DELETE SET NULL,
    opportunity_type TEXT NOT NULL CHECK (opportunity_type IN (
        'LOW_CONVERSION',
        'LOW_VISIBILITY',
        'MISSING_MEDIA',
        'WARM_LEADS_PENDING'
    )),
    action_type TEXT NOT NULL CHECK (action_type IN (
        'VIEWED',
        'DISMISSED',
        'COMPLETED',
        'PRICE_UPDATED',
        'STATUS_UPDATED'
    )),
    action_payload JSONB NOT NULL DEFAULT '{}',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_opportunity_actions_merchant_time
    ON public.merchant_opportunity_actions (merchant_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_opportunity_actions_lookup
    ON public.merchant_opportunity_actions (merchant_id, opportunity_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_opportunity_actions_listing
    ON public.merchant_opportunity_actions (listing_id);

-- Product telemetry (merchant-scoped analytics of dashboard interactions)
CREATE TABLE IF NOT EXISTS public.merchant_product_events (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    merchant_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    event_name TEXT NOT NULL,
    event_payload JSONB NOT NULL DEFAULT '{}',
    page_path TEXT,
    client_ts TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_product_events_merchant_time
    ON public.merchant_product_events (merchant_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_product_events_name
    ON public.merchant_product_events (event_name);

-- ==============================================================================
-- PHASE 2: RLS POLICIES FOR ACTION LOG
-- ==============================================================================

ALTER TABLE public.merchant_opportunity_actions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.merchant_opportunity_actions FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Merchants can insert own opportunity actions" ON public.merchant_opportunity_actions;
CREATE POLICY "Merchants can insert own opportunity actions"
    ON public.merchant_opportunity_actions
    FOR INSERT
    WITH CHECK (auth.uid() = merchant_id);

DROP POLICY IF EXISTS "Merchants can read own opportunity actions" ON public.merchant_opportunity_actions;
CREATE POLICY "Merchants can read own opportunity actions"
    ON public.merchant_opportunity_actions
    FOR SELECT
    USING (auth.uid() = merchant_id);

DROP POLICY IF EXISTS "Admins can read all opportunity actions" ON public.merchant_opportunity_actions;
CREATE POLICY "Admins can read all opportunity actions"
    ON public.merchant_opportunity_actions
    FOR SELECT
    USING (
        EXISTS (
            SELECT 1
            FROM public.profiles
            WHERE id = auth.uid() AND role = 'ADMIN'
        )
    );

ALTER TABLE public.merchant_product_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.merchant_product_events FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Merchants can insert own product events" ON public.merchant_product_events;
CREATE POLICY "Merchants can insert own product events"
    ON public.merchant_product_events
    FOR INSERT
    WITH CHECK (auth.uid() = merchant_id);

DROP POLICY IF EXISTS "Merchants can read own product events" ON public.merchant_product_events;
CREATE POLICY "Merchants can read own product events"
    ON public.merchant_product_events
    FOR SELECT
    USING (auth.uid() = merchant_id);

DROP POLICY IF EXISTS "Admins can read all product events" ON public.merchant_product_events;
CREATE POLICY "Admins can read all product events"
    ON public.merchant_product_events
    FOR SELECT
    USING (
        EXISTS (
            SELECT 1
            FROM public.profiles
            WHERE id = auth.uid() AND role = 'ADMIN'
        )
    );

-- ==============================================================================
-- PHASE 3: RPC TO COMPUTE OPPORTUNITY QUEUE (SERVER-SIDE RANKING)
-- ==============================================================================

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
    -- Authorization: merchant can query own queue; admins can query any merchant
    IF auth.uid() != p_merchant_id THEN
        IF NOT EXISTS (
            SELECT 1
            FROM public.profiles
            WHERE id = auth.uid() AND role = 'ADMIN'
        ) THEN
            RAISE EXCEPTION 'Unauthorized: merchant_id does not match authenticated user';
        END IF;
    END IF;

    IF p_limit < 1 OR p_limit > 50 THEN
        RAISE EXCEPTION 'Invalid limit. Allowed range: 1..50';
    END IF;

    -- Adaptive cutoff to avoid counting rows already aggregated in daily table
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
        -- Opportunity 1: High views but weak conversion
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
            (
                'حقق الإعلان ' || e.views_30d || ' مشاهدة خلال 30 يوم لكن التواصل الفعلي منخفض.'
            )::TEXT AS reason,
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

        -- Opportunity 2: Listing visibility is weak for old listing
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
            (
                'الإعلان عمره ' || e.age_days || ' يوم وحقق فقط ' || e.views_30d || ' مشاهدة.'
            )::TEXT AS reason,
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

        -- Opportunity 3: Weak media depth (few images)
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
            (
                'الإعلان يحتوي على ' || e.image_count || ' صورة فقط، وهذا يخفض احتمالية التواصل.'
            )::TEXT AS reason,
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

        -- Opportunity 4: Warm leads need follow-up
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
            (
                e.warm_leads_pending || ' عميل في وضع متابعة (NEW/NEGOTIATING) بدون تحديث حديث.'
            )::TEXT AS reason,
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

-- ==============================================================================
-- PHASE 4: RPC TO RECORD OPPORTUNITY ACTIONS
-- ==============================================================================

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
    IF auth.uid() != p_merchant_id THEN
        IF NOT EXISTS (
            SELECT 1
            FROM public.profiles
            WHERE id = auth.uid() AND role = 'ADMIN'
        ) THEN
            RAISE EXCEPTION 'Unauthorized: merchant_id does not match authenticated user';
        END IF;
    END IF;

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

-- ==============================================================================
-- PHASE 5: RPC FOR PRICE ACTION WITH AUDIT LOG
-- ==============================================================================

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
    IF auth.uid() != p_merchant_id THEN
        IF NOT EXISTS (
            SELECT 1
            FROM public.profiles
            WHERE id = auth.uid() AND role = 'ADMIN'
        ) THEN
            RAISE EXCEPTION 'Unauthorized: merchant_id does not match authenticated user';
        END IF;
    END IF;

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
-- PHASE 6: BATCH INGESTION RPC FOR PRODUCT EVENTS
-- ==============================================================================

CREATE OR REPLACE FUNCTION public.ingest_dashboard_events(
    p_merchant_id UUID,
    p_events JSONB
)
RETURNS INTEGER
SECURITY DEFINER
SET search_path = public
LANGUAGE plpgsql
AS $$
DECLARE
    v_event JSONB;
    v_inserted INT := 0;
BEGIN
    IF auth.uid() != p_merchant_id THEN
        RAISE EXCEPTION 'Unauthorized: merchant_id does not match authenticated user';
    END IF;

    IF p_events IS NULL OR jsonb_typeof(p_events) <> 'array' THEN
        RETURN 0;
    END IF;

    FOR v_event IN
        SELECT value
        FROM jsonb_array_elements(p_events)
        LIMIT 200
    LOOP
        INSERT INTO public.merchant_product_events (
            merchant_id,
            event_name,
            event_payload,
            page_path,
            client_ts
        )
        VALUES (
            p_merchant_id,
            COALESCE(v_event->>'event', 'unknown_event'),
            COALESCE(v_event->'payload', '{}'::JSONB),
            v_event->>'path',
            NULLIF(v_event->>'ts', '')::TIMESTAMPTZ
        );

        v_inserted := v_inserted + 1;
    END LOOP;

    RETURN v_inserted;
END;
$$;

-- ==============================================================================
-- PHASE 7: GRANTS
-- ==============================================================================

REVOKE ALL ON FUNCTION public.get_merchant_opportunity_queue(UUID, INT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.record_opportunity_action(UUID, TEXT, UUID, TEXT, TEXT, JSONB) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.apply_opportunity_price_update(UUID, UUID, NUMERIC, TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ingest_dashboard_events(UUID, JSONB) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.get_merchant_opportunity_queue(UUID, INT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.record_opportunity_action(UUID, TEXT, UUID, TEXT, TEXT, JSONB) TO authenticated;
GRANT EXECUTE ON FUNCTION public.apply_opportunity_price_update(UUID, UUID, NUMERIC, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.ingest_dashboard_events(UUID, JSONB) TO authenticated;

-- ==============================================================================
-- END
-- ==============================================================================
