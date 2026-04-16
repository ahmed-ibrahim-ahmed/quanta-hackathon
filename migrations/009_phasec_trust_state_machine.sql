-- Migration: 009_phasec_trust_state_machine.sql
-- Purpose: Phase C (Part 2) - Trust state machine + verification timeline RPCs
-- Idempotent: Safe to re-run

-- ==============================================================================
-- PHASE 3: TRUST MODULE STATE MACHINE (UNVERIFIED -> PENDING -> VERIFIED/REJECTED)
-- ==============================================================================

DO $$
BEGIN
    CREATE TYPE public.verification_status AS ENUM ('UNVERIFIED', 'PENDING', 'VERIFIED', 'REJECTED');
EXCEPTION WHEN duplicate_object THEN
    NULL;
END $$;

CREATE TABLE IF NOT EXISTS public.merchant_verifications (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    merchant_id UUID NOT NULL UNIQUE REFERENCES public.profiles(id) ON DELETE CASCADE,
    status public.verification_status NOT NULL DEFAULT 'UNVERIFIED',

    document_url TEXT,
    cloudinary_folder TEXT,
    submission_payload JSONB NOT NULL DEFAULT '{}'::JSONB,

    submitted_at TIMESTAMPTZ,
    reviewed_at TIMESTAMPTZ,
    reviewed_by UUID REFERENCES public.profiles(id),
    rejection_reason TEXT,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT chk_merchant_verifications_doc_url
        CHECK (
            document_url IS NULL
            OR document_url ~ '^https://res\\.cloudinary\\.com/.+'
        ),
    CONSTRAINT chk_merchant_verifications_folder
        CHECK (
            cloudinary_folder IS NULL
            OR cloudinary_folder ~ '^merchant-verifications/[A-Za-z0-9_\-/]+$'
        )
);

CREATE INDEX IF NOT EXISTS idx_merchant_verifications_status
    ON public.merchant_verifications(status, updated_at DESC);

CREATE TABLE IF NOT EXISTS public.merchant_verification_events (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    verification_id UUID NOT NULL REFERENCES public.merchant_verifications(id) ON DELETE CASCADE,
    merchant_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,

    event_type TEXT NOT NULL CHECK (event_type IN ('SUBMITTED', 'RESUBMITTED', 'APPROVED', 'REJECTED', 'RESET')),
    from_status public.verification_status,
    to_status public.verification_status NOT NULL,

    actor_id UUID REFERENCES public.profiles(id),
    note TEXT,
    meta JSONB NOT NULL DEFAULT '{}'::JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_verification_events_merchant_time
    ON public.merchant_verification_events (merchant_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_verification_events_verification
    ON public.merchant_verification_events (verification_id, created_at DESC);

CREATE OR REPLACE FUNCTION public.set_merchant_verifications_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_merchant_verifications_updated_at ON public.merchant_verifications;
CREATE TRIGGER trg_merchant_verifications_updated_at
    BEFORE UPDATE ON public.merchant_verifications
    FOR EACH ROW
    EXECUTE FUNCTION public.set_merchant_verifications_updated_at();

-- Keep existing merchant_settings.kyc_status aligned for backward compatibility.
INSERT INTO public.merchant_verifications (merchant_id, status, submitted_at, reviewed_at)
SELECT
    ms.merchant_id,
    CASE ms.kyc_status
        WHEN 'PENDING' THEN 'PENDING'::public.verification_status
        WHEN 'APPROVED' THEN 'VERIFIED'::public.verification_status
        WHEN 'REJECTED' THEN 'REJECTED'::public.verification_status
        ELSE 'UNVERIFIED'::public.verification_status
    END,
    CASE WHEN ms.kyc_status = 'PENDING' THEN ms.updated_at ELSE NULL END,
    CASE WHEN ms.kyc_status IN ('APPROVED', 'REJECTED') THEN ms.updated_at ELSE NULL END
FROM public.merchant_settings ms
ON CONFLICT (merchant_id) DO NOTHING;

-- ==============================================================================
-- RLS
-- ==============================================================================

ALTER TABLE public.merchant_verifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.merchant_verification_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Merchants can read own verification" ON public.merchant_verifications;
CREATE POLICY "Merchants can read own verification"
    ON public.merchant_verifications
    FOR SELECT
    USING (auth.uid() = merchant_id);

DROP POLICY IF EXISTS "Admins can read all verification" ON public.merchant_verifications;
CREATE POLICY "Admins can read all verification"
    ON public.merchant_verifications
    FOR SELECT
    USING (
        EXISTS (
            SELECT 1
            FROM public.profiles
            WHERE id = auth.uid() AND role = 'ADMIN'
        )
    );

DROP POLICY IF EXISTS "Merchants can read own verification events" ON public.merchant_verification_events;
CREATE POLICY "Merchants can read own verification events"
    ON public.merchant_verification_events
    FOR SELECT
    USING (auth.uid() = merchant_id);

DROP POLICY IF EXISTS "Admins can read all verification events" ON public.merchant_verification_events;
CREATE POLICY "Admins can read all verification events"
    ON public.merchant_verification_events
    FOR SELECT
    USING (
        EXISTS (
            SELECT 1
            FROM public.profiles
            WHERE id = auth.uid() AND role = 'ADMIN'
        )
    );

-- ==============================================================================
-- RPCs
-- ==============================================================================

CREATE OR REPLACE FUNCTION public.assert_merchant_or_admin_access(p_merchant_id UUID)
RETURNS VOID
SECURITY DEFINER
STABLE
SET search_path = public
LANGUAGE plpgsql
AS $$
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Unauthorized: authentication required' USING ERRCODE = '42501';
    END IF;

    IF p_merchant_id IS NULL THEN
        RAISE EXCEPTION 'merchant_id is required';
    END IF;

    IF auth.uid() = p_merchant_id THEN
        RETURN;
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM public.profiles
        WHERE id = auth.uid() AND role = 'ADMIN'
    ) THEN
        RAISE EXCEPTION 'Unauthorized: merchant_id does not match authenticated user' USING ERRCODE = '42501';
    END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.submit_merchant_verification(
    p_merchant_id UUID,
    p_document_url TEXT,
    p_cloudinary_folder TEXT DEFAULT NULL,
    p_submission_payload JSONB DEFAULT '{}'::JSONB
)
RETURNS TABLE (
    verification_id UUID,
    status public.verification_status,
    submitted_at TIMESTAMPTZ,
    rejection_reason TEXT
)
SECURITY DEFINER
SET search_path = public
LANGUAGE plpgsql
AS $$
DECLARE
    v_existing_id UUID;
    v_prev_status public.verification_status := 'UNVERIFIED';
    v_event_type TEXT := 'SUBMITTED';
    v_role public.user_role;
BEGIN
    PERFORM public.assert_merchant_or_admin_access(p_merchant_id);

    SELECT role INTO v_role FROM public.profiles WHERE id = p_merchant_id;
    IF v_role IS DISTINCT FROM 'MERCHANT' AND v_role IS DISTINCT FROM 'ADMIN' THEN
        RAISE EXCEPTION 'Only merchants can submit verification';
    END IF;

    IF p_document_url IS NULL OR btrim(p_document_url) = '' THEN
        RAISE EXCEPTION 'Verification document URL is required';
    END IF;

    IF p_document_url !~ '^https://res\\.cloudinary\\.com/.+/merchant-verifications/.+' THEN
        RAISE EXCEPTION 'Invalid verification document URL. Must be a Cloudinary merchant-verifications path';
    END IF;

    IF p_cloudinary_folder IS NOT NULL
       AND p_cloudinary_folder !~ '^merchant-verifications/[A-Za-z0-9_\-/]+$'
    THEN
        RAISE EXCEPTION 'Invalid cloudinary folder for verification assets';
    END IF;

    SELECT id, status
    INTO v_existing_id, v_prev_status
    FROM public.merchant_verifications
    WHERE merchant_id = p_merchant_id
    FOR UPDATE;

    IF FOUND AND v_prev_status = 'VERIFIED' THEN
        RAISE EXCEPTION 'Merchant is already verified';
    END IF;

    IF FOUND AND v_prev_status = 'REJECTED' THEN
        v_event_type := 'RESUBMITTED';
    END IF;

    INSERT INTO public.merchant_verifications (
        merchant_id,
        status,
        document_url,
        cloudinary_folder,
        submission_payload,
        submitted_at,
        reviewed_at,
        reviewed_by,
        rejection_reason
    )
    VALUES (
        p_merchant_id,
        'PENDING',
        p_document_url,
        p_cloudinary_folder,
        COALESCE(p_submission_payload, '{}'::JSONB),
        NOW(),
        NULL,
        NULL,
        NULL
    )
    ON CONFLICT (merchant_id) DO UPDATE
    SET
        status = 'PENDING',
        document_url = EXCLUDED.document_url,
        cloudinary_folder = EXCLUDED.cloudinary_folder,
        submission_payload = EXCLUDED.submission_payload,
        submitted_at = NOW(),
        reviewed_at = NULL,
        reviewed_by = NULL,
        rejection_reason = NULL,
        updated_at = NOW()
    RETURNING id INTO verification_id;

    INSERT INTO public.merchant_verification_events (
        verification_id,
        merchant_id,
        event_type,
        from_status,
        to_status,
        actor_id,
        note,
        meta
    )
    VALUES (
        verification_id,
        p_merchant_id,
        v_event_type,
        v_prev_status,
        'PENDING',
        auth.uid(),
        NULL,
        jsonb_build_object('cloudinary_folder', p_cloudinary_folder)
    );

    -- Keep compatibility with existing storefront logic.
    INSERT INTO public.merchant_settings (
        merchant_id,
        kyc_document_url,
        kyc_status
    )
    VALUES (
        p_merchant_id,
        p_document_url,
        'PENDING'
    )
    ON CONFLICT (merchant_id) DO UPDATE
    SET
        kyc_document_url = EXCLUDED.kyc_document_url,
        kyc_status = 'PENDING',
        updated_at = NOW();

    UPDATE public.profiles
    SET
        is_verified_merchant = FALSE,
        updated_at = NOW()
    WHERE id = p_merchant_id;

    status := 'PENDING';
    submitted_at := NOW();
    rejection_reason := NULL;

    RETURN NEXT;
END;
$$;

CREATE OR REPLACE FUNCTION public.review_merchant_verification(
    p_merchant_id UUID,
    p_approve BOOLEAN,
    p_reason TEXT DEFAULT NULL,
    p_meta JSONB DEFAULT '{}'::JSONB
)
RETURNS TABLE (
    verification_id UUID,
    status public.verification_status,
    reviewed_at TIMESTAMPTZ,
    reviewed_by UUID,
    rejection_reason TEXT
)
SECURITY DEFINER
SET search_path = public
LANGUAGE plpgsql
AS $$
DECLARE
    v_current_id UUID;
    v_current_status public.verification_status;
    v_new_status public.verification_status;
    v_admin_id UUID := auth.uid();
    v_document_url TEXT;
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Unauthorized: authentication required' USING ERRCODE = '42501';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM public.profiles
        WHERE id = auth.uid() AND role = 'ADMIN'
    ) THEN
        RAISE EXCEPTION 'Unauthorized: admin role required' USING ERRCODE = '42501';
    END IF;

    SELECT id, status, document_url
    INTO v_current_id, v_current_status, v_document_url
    FROM public.merchant_verifications
    WHERE merchant_id = p_merchant_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Verification record not found';
    END IF;

    IF v_current_status <> 'PENDING' THEN
        RAISE EXCEPTION 'Only pending verifications can be reviewed. Current status: %', v_current_status;
    END IF;

    IF p_approve IS DISTINCT FROM TRUE AND (p_reason IS NULL OR length(btrim(p_reason)) < 5) THEN
        RAISE EXCEPTION 'Rejection reason is required (minimum 5 characters)';
    END IF;

    v_new_status := CASE WHEN p_approve THEN 'VERIFIED'::public.verification_status ELSE 'REJECTED'::public.verification_status END;

    UPDATE public.merchant_verifications
    SET
        status = v_new_status,
        reviewed_at = NOW(),
        reviewed_by = v_admin_id,
        rejection_reason = CASE WHEN p_approve THEN NULL ELSE btrim(p_reason) END,
        updated_at = NOW()
    WHERE id = v_current_id;

    INSERT INTO public.merchant_verification_events (
        verification_id,
        merchant_id,
        event_type,
        from_status,
        to_status,
        actor_id,
        note,
        meta
    )
    VALUES (
        v_current_id,
        p_merchant_id,
        CASE WHEN p_approve THEN 'APPROVED' ELSE 'REJECTED' END,
        v_current_status,
        v_new_status,
        v_admin_id,
        CASE WHEN p_approve THEN NULL ELSE btrim(p_reason) END,
        COALESCE(p_meta, '{}'::JSONB)
    );

    UPDATE public.profiles
    SET
        is_verified_merchant = p_approve,
        updated_at = NOW()
    WHERE id = p_merchant_id;

    INSERT INTO public.merchant_settings (
        merchant_id,
        kyc_document_url,
        kyc_status
    )
    VALUES (
        p_merchant_id,
        v_document_url,
        CASE WHEN p_approve THEN 'APPROVED' ELSE 'REJECTED' END
    )
    ON CONFLICT (merchant_id) DO UPDATE
    SET
        kyc_document_url = COALESCE(EXCLUDED.kyc_document_url, public.merchant_settings.kyc_document_url),
        kyc_status = EXCLUDED.kyc_status,
        updated_at = NOW();

    verification_id := v_current_id;
    status := v_new_status;
    reviewed_at := NOW();
    reviewed_by := v_admin_id;
    rejection_reason := CASE WHEN p_approve THEN NULL ELSE btrim(p_reason) END;

    RETURN NEXT;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_merchant_verification_timeline(
    p_merchant_id UUID,
    p_limit INT DEFAULT 20
)
RETURNS TABLE (
    event_id UUID,
    event_type TEXT,
    from_status public.verification_status,
    to_status public.verification_status,
    note TEXT,
    meta JSONB,
    actor_id UUID,
    actor_name TEXT,
    created_at TIMESTAMPTZ
)
SECURITY DEFINER
STABLE
SET search_path = public
LANGUAGE plpgsql
AS $$
BEGIN
    PERFORM public.assert_merchant_or_admin_access(p_merchant_id);

    IF p_limit < 1 OR p_limit > 100 THEN
        RAISE EXCEPTION 'Invalid limit. Allowed range: 1..100';
    END IF;

    RETURN QUERY
    SELECT
        e.id,
        e.event_type,
        e.from_status,
        e.to_status,
        e.note,
        e.meta,
        e.actor_id,
        COALESCE(p.full_name, 'System') AS actor_name,
        e.created_at
    FROM public.merchant_verification_events e
    LEFT JOIN public.profiles p ON p.id = e.actor_id
    WHERE e.merchant_id = p_merchant_id
    ORDER BY e.created_at DESC
    LIMIT p_limit;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_merchant_trust_snapshot(
    p_merchant_id UUID
)
RETURNS TABLE (
    merchant_id UUID,
    effective_tier public.subscription_tier,
    verification_status public.verification_status,
    is_verified_merchant BOOLEAN,
    submitted_at TIMESTAMPTZ,
    reviewed_at TIMESTAMPTZ,
    rejection_reason TEXT,
    kyc_document_url TEXT,
    warranty_policy public.warranty_policy,
    accepted_payments TEXT[],
    trust_score INT,
    trust_badges JSONB,
    buyer_preview JSONB
)
SECURITY DEFINER
STABLE
SET search_path = public
LANGUAGE plpgsql
AS $$
DECLARE
    v_effective_tier public.subscription_tier;
    v_verification_status public.verification_status := 'UNVERIFIED';
    v_is_verified BOOLEAN := FALSE;
    v_submitted_at TIMESTAMPTZ;
    v_reviewed_at TIMESTAMPTZ;
    v_rejection_reason TEXT;
    v_kyc_document_url TEXT;
    v_warranty public.warranty_policy := 'NO_WARRANTY';
    v_payments TEXT[] := '{}'::TEXT[];
    v_score INT := 35;
    v_badges JSONB := '[]'::JSONB;
    v_full_name TEXT;
BEGIN
    PERFORM public.assert_merchant_or_admin_access(p_merchant_id);

    SELECT
        p.full_name,
        p.is_verified_merchant,
        public.get_effective_tier(p_merchant_id)
    INTO
        v_full_name,
        v_is_verified,
        v_effective_tier
    FROM public.profiles p
    WHERE p.id = p_merchant_id;

    SELECT
        mv.status,
        mv.submitted_at,
        mv.reviewed_at,
        mv.rejection_reason,
        mv.document_url
    INTO
        v_verification_status,
        v_submitted_at,
        v_reviewed_at,
        v_rejection_reason,
        v_kyc_document_url
    FROM public.merchant_verifications mv
    WHERE mv.merchant_id = p_merchant_id;

    IF NOT FOUND THEN
        v_verification_status := 'UNVERIFIED';
    END IF;

    SELECT
        COALESCE(ms.warranty_policy, 'NO_WARRANTY'::public.warranty_policy),
        COALESCE(ms.accepted_payments, '{}'::TEXT[]),
        ms.kyc_document_url
    INTO
        v_warranty,
        v_payments,
        v_kyc_document_url
    FROM public.merchant_settings ms
    WHERE ms.merchant_id = p_merchant_id;

    IF v_is_verified THEN
        v_score := v_score + 35;
        v_badges := v_badges || jsonb_build_array(jsonb_build_object(
            'id', 'VERIFIED_MERCHANT',
            'label', 'تاجر موثّق',
            'color', '#10B981'
        ));
    END IF;

    IF v_warranty <> 'NO_WARRANTY' THEN
        v_score := v_score + 15;
        v_badges := v_badges || jsonb_build_array(jsonb_build_object(
            'id', 'WARRANTY',
            'label', 'ضمان فعّال',
            'color', '#3B82F6'
        ));
    END IF;

    IF COALESCE(array_length(v_payments, 1), 0) > 0 THEN
        v_score := v_score + LEAST(COALESCE(array_length(v_payments, 1), 0) * 5, 15);
        v_badges := v_badges || jsonb_build_array(jsonb_build_object(
            'id', 'PAYMENT_OPTIONS',
            'label', 'خيارات دفع متعددة',
            'color', '#8B5CF6'
        ));
    END IF;

    IF v_verification_status = 'PENDING' THEN
        v_score := v_score + 5;
    END IF;

    merchant_id := p_merchant_id;
    effective_tier := v_effective_tier;
    verification_status := v_verification_status;
    is_verified_merchant := v_is_verified;
    submitted_at := v_submitted_at;
    reviewed_at := v_reviewed_at;
    rejection_reason := v_rejection_reason;
    kyc_document_url := v_kyc_document_url;
    warranty_policy := v_warranty;
    accepted_payments := v_payments;
    trust_score := LEAST(v_score, 100);
    trust_badges := v_badges;
    buyer_preview := jsonb_build_object(
        'display_name', COALESCE(v_full_name, 'متجر Quanta'),
        'verified_badge', v_is_verified,
        'warranty_policy', v_warranty,
        'accepted_payments_count', COALESCE(array_length(v_payments, 1), 0),
        'tier', v_effective_tier,
        'trust_score', LEAST(v_score, 100)
    );

    RETURN NEXT;
END;
$$;

-- ==============================================================================
-- Grants
-- ==============================================================================

REVOKE ALL ON FUNCTION public.assert_merchant_or_admin_access(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.submit_merchant_verification(UUID, TEXT, TEXT, JSONB) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.review_merchant_verification(UUID, BOOLEAN, TEXT, JSONB) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_merchant_verification_timeline(UUID, INT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_merchant_trust_snapshot(UUID) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.submit_merchant_verification(UUID, TEXT, TEXT, JSONB) TO authenticated;
GRANT EXECUTE ON FUNCTION public.review_merchant_verification(UUID, BOOLEAN, TEXT, JSONB) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_merchant_verification_timeline(UUID, INT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_merchant_trust_snapshot(UUID) TO authenticated;

DO $$
BEGIN
    RAISE NOTICE 'Migration 009_phasec_trust_state_machine.sql completed';
END $$;
