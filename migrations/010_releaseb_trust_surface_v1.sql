-- Migration: 010_releaseb_trust_surface_v1.sql
-- Purpose: Release B - Public listing trust contract v1 for feed/detail surfaces
-- Idempotent: Safe to re-run

CREATE OR REPLACE FUNCTION public.get_listing_trust_contract_v1(
    p_listing_ids UUID[] DEFAULT NULL
)
RETURNS TABLE (
    listing_id UUID,
    seller_verification_level TEXT,
    listing_completeness_score INT,
    media_quality_score INT,
    freshness_band TEXT,
    trust_band TEXT,
    trust_score INT,
    trust_badges JSONB,
    trust_contract_version TEXT
)
SECURITY DEFINER
STABLE
SET search_path = public
LANGUAGE sql
AS $$
WITH listing_scope AS (
    SELECT
        l.id,
        l.merchant_id,
        l.brand,
        l.model,
        l.ram,
        l.storage,
        l.condition,
        l.description,
        l.images,
        l.listing_state,
        l.listing_city,
        l.created_at,
        l.status
    FROM public.listings l
    WHERE
        (p_listing_ids IS NOT NULL AND l.id = ANY(p_listing_ids))
        OR
        (p_listing_ids IS NULL AND l.status = 'ACTIVE')
),
verification_state AS (
    SELECT
        ls.id AS listing_id,
        COALESCE(
            (
                SELECT mv.status::TEXT
                FROM public.merchant_verifications mv
                WHERE mv.merchant_id = ls.merchant_id
                ORDER BY mv.updated_at DESC
                LIMIT 1
            ),
            CASE WHEN p.is_verified_merchant THEN 'VERIFIED' ELSE 'UNVERIFIED' END
        ) AS verification_status,
        p.is_verified_merchant,
        ms.warranty_policy,
        COALESCE(ms.accepted_payments, '{}'::TEXT[]) AS accepted_payments,
        COALESCE(array_length(ls.images, 1), 0) AS image_count,
        GREATEST(0, FLOOR(EXTRACT(EPOCH FROM (NOW() - ls.created_at)) / 86400))::INT AS age_days,
        ls.ram,
        ls.storage,
        ls.condition,
        ls.description,
        ls.listing_state,
        ls.listing_city
    FROM listing_scope ls
    LEFT JOIN public.profiles p ON p.id = ls.merchant_id
    LEFT JOIN public.merchant_settings ms ON ms.merchant_id = ls.merchant_id
),
scores AS (
    SELECT
        vs.listing_id,
        CASE
            WHEN vs.verification_status = 'VERIFIED' OR vs.is_verified_merchant THEN 'VERIFIED'
            WHEN vs.verification_status = 'PENDING' THEN 'PENDING'
            ELSE 'UNVERIFIED'
        END AS seller_verification_level,
        LEAST(
            100,
            20
            + CASE WHEN vs.description IS NOT NULL AND length(btrim(vs.description)) >= 30 THEN 15 ELSE 0 END
            + CASE WHEN vs.ram IS NOT NULL THEN 10 ELSE 0 END
            + CASE WHEN vs.storage IS NOT NULL THEN 10 ELSE 0 END
            + CASE WHEN vs.condition IS NOT NULL THEN 10 ELSE 0 END
            + CASE WHEN COALESCE(vs.listing_state, '') <> '' THEN 10 ELSE 0 END
            + CASE WHEN COALESCE(vs.listing_city, '') <> '' THEN 5 ELSE 0 END
            + CASE
                WHEN vs.image_count >= 5 THEN 20
                WHEN vs.image_count >= 3 THEN 15
                WHEN vs.image_count >= 1 THEN 8
                ELSE 0
              END
        )::INT AS listing_completeness_score,
        CASE
            WHEN vs.image_count >= 5 THEN 95
            WHEN vs.image_count >= 3 THEN 78
            WHEN vs.image_count >= 1 THEN 55
            ELSE 25
        END::INT AS media_quality_score,
        CASE
            WHEN vs.age_days <= 3 THEN 'FRESH'
            WHEN vs.age_days <= 14 THEN 'RECENT'
            WHEN vs.age_days <= 45 THEN 'AGING'
            ELSE 'STALE'
        END AS freshness_band,
        CASE
            WHEN vs.verification_status = 'VERIFIED' OR vs.is_verified_merchant THEN 100
            WHEN vs.verification_status = 'PENDING' THEN 60
            ELSE 35
        END::INT AS seller_score,
        CASE
            WHEN vs.age_days <= 3 THEN 100
            WHEN vs.age_days <= 14 THEN 78
            WHEN vs.age_days <= 45 THEN 55
            ELSE 35
        END::INT AS freshness_score,
        CASE
            WHEN COALESCE(vs.warranty_policy::TEXT, 'NO_WARRANTY') <> 'NO_WARRANTY' THEN 8
            ELSE 0
        END::INT AS warranty_bonus,
        LEAST(COALESCE(array_length(vs.accepted_payments, 1), 0) * 2, 6)::INT AS payments_bonus,
        vs.warranty_policy,
        vs.accepted_payments,
        vs.image_count
    FROM verification_state vs
),
final_scores AS (
    SELECT
        s.listing_id,
        s.seller_verification_level,
        s.listing_completeness_score,
        s.media_quality_score,
        s.freshness_band,
        LEAST(
            100,
            ROUND(
                (s.seller_score * 0.40)
                + (s.listing_completeness_score * 0.25)
                + (s.media_quality_score * 0.20)
                + (s.freshness_score * 0.15)
                + s.warranty_bonus
                + s.payments_bonus
            )
        )::INT AS trust_score,
        s.warranty_policy,
        s.accepted_payments,
        s.image_count
    FROM scores s
)
SELECT
    fs.listing_id,
    fs.seller_verification_level,
    fs.listing_completeness_score,
    fs.media_quality_score,
    fs.freshness_band,
    CASE
        WHEN fs.trust_score >= 80 THEN 'HIGH'
        WHEN fs.trust_score >= 60 THEN 'MEDIUM'
        ELSE 'NEUTRAL'
    END AS trust_band,
    fs.trust_score,
    (
        CASE
            WHEN fs.seller_verification_level = 'VERIFIED' THEN
                jsonb_build_array(jsonb_build_object('id', 'VERIFIED', 'label', 'تاجر موثّق', 'color', '#10B981'))
            WHEN fs.seller_verification_level = 'PENDING' THEN
                jsonb_build_array(jsonb_build_object('id', 'PENDING_REVIEW', 'label', 'توثيق قيد المراجعة', 'color', '#F59E0B'))
            ELSE '[]'::JSONB
        END
        || CASE
            WHEN fs.listing_completeness_score >= 80 THEN
                jsonb_build_array(jsonb_build_object('id', 'COMPLETE_LISTING', 'label', 'إعلان مكتمل', 'color', '#3B82F6'))
            ELSE '[]'::JSONB
        END
        || CASE
            WHEN fs.media_quality_score >= 78 THEN
                jsonb_build_array(jsonb_build_object('id', 'MEDIA_QUALITY', 'label', 'صور عالية الجودة', 'color', '#8B5CF6'))
            ELSE '[]'::JSONB
        END
        || CASE
            WHEN COALESCE(fs.warranty_policy::TEXT, 'NO_WARRANTY') <> 'NO_WARRANTY' THEN
                jsonb_build_array(jsonb_build_object('id', 'WARRANTY', 'label', 'ضمان فعّال', 'color', '#0EA5E9'))
            ELSE '[]'::JSONB
        END
        || CASE
            WHEN COALESCE(array_length(fs.accepted_payments, 1), 0) > 1 THEN
                jsonb_build_array(jsonb_build_object('id', 'PAYMENT_OPTIONS', 'label', 'خيارات دفع متعددة', 'color', '#7C3AED'))
            ELSE '[]'::JSONB
        END
    ) AS trust_badges,
    'trust_contract_v1'::TEXT AS trust_contract_version
FROM final_scores fs;
$$;

COMMENT ON FUNCTION public.get_listing_trust_contract_v1(UUID[]) IS
  'Release B listing trust read model. Public-safe contract for feed/detail trust surfaces.';

REVOKE ALL ON FUNCTION public.get_listing_trust_contract_v1(UUID[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_listing_trust_contract_v1(UUID[]) TO anon;
GRANT EXECUTE ON FUNCTION public.get_listing_trust_contract_v1(UUID[]) TO authenticated;

DO $$
BEGIN
    RAISE NOTICE 'Migration 010_releaseb_trust_surface_v1.sql completed';
END $$;
