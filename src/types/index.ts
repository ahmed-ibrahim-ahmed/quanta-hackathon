/* ============================================
   Type definitions matching Supabase DB schema
   ============================================ */

// --- ENUMS matching schema.sql ---

export type PhoneBrand =
    | 'APPLE' | 'SAMSUNG' | 'XIAOMI' | 'TECNO' | 'INFINIX'
    | 'HUAWEI' | 'OPPO' | 'VIVO' | 'REALME' | 'ONEPLUS'
    | 'GOOGLE' | 'MOTOROLA' | 'NOKIA' | 'HONOR' | 'ITEL' | 'OTHER';

export type PhoneCondition =
    | 'NEW' | 'USED_LIKE_NEW' | 'USED_GOOD';

export type AdditionalSpecValue = string | number | boolean;
export type ListingAdditionalSpecs = Record<string, AdditionalSpecValue>;

export type StorageCapacity =
    | '32GB' | '64GB' | '128GB' | '256GB' | '512GB' | '1TB' | 'OTHER';

export type RamCapacity =
    | '2GB' | '3GB' | '4GB' | '6GB' | '8GB' | '12GB' | '16GB' | 'OTHER';

export type ListingStatus = 'ACTIVE' | 'SOLD' | 'HIDDEN' | 'BANNED' | 'DRAFT' | 'RESERVED';

export type UserRole = 'ADMIN' | 'MERCHANT' | 'BUYER';

export type LeadActionType = 'VIEW' | 'WHATSAPP_CLICK' | 'CALL_CLICK' | 'SHARE' | 'FAVORITE';

export type WarrantyPolicy = '24H_INSPECTION' | '3_DAY_RETURN' | 'AGENCY_WARRANTY' | 'NO_WARRANTY';

export type BillingTransactionType = 'SUBSCRIPTION_PRO' | 'SUBSCRIPTION_ELITE' | 'PROMOTION_BOOST';

export type BillingStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'PENDING_AUDIT';

export type LeadStatusTag = 'NEW' | 'NEGOTIATING' | 'DEAD' | 'CLOSED';

export type VerificationStatus = 'UNVERIFIED' | 'PENDING' | 'VERIFIED' | 'REJECTED';

export type OpportunityType =
    | 'LOW_CONVERSION'
    | 'LOW_VISIBILITY'
    | 'MISSING_MEDIA'
    | 'WARM_LEADS_PENDING';

export type OpportunityPriorityBand = 'HIGH' | 'MEDIUM' | 'LOW';

// --- Table interfaces ---

export interface Profile {
    id: string;
    role: UserRole;
    full_name: string | null;
    phone_number: string | null;
    whatsapp_number: string | null;
    state: string | null;
    city_locality: string | null;
    is_verified_merchant: boolean;
    subscription_tier: 'FREE' | 'PRO' | 'ELITE';
    subscription_expires_at?: string | null;
    avatar_url: string | null;
    created_at: string;
    updated_at: string;
}

export interface Listing {
    id: string;
    merchant_id: string;
    brand: PhoneBrand;
    model: string;
    ram: RamCapacity | null;
    storage: StorageCapacity | null;
    condition: PhoneCondition | null; // Nullable for DRAFT clones
    price: number;
    currency: string;
    description: string | null;
    additional_specs: ListingAdditionalSpecs;
    images: string[];
    status: ListingStatus;
    is_promoted: boolean;
    promoted_until: string | null;
    listing_state: string | null;
    listing_city: string | null;
    created_at: string;
    updated_at: string;
    sold_at?: string | null;  // P2-04: Set by trigger when status → SOLD
    // Joined fields (from profiles)
    seller?: Profile;
    // Release B trust read-model (server-scored contract)
    trust_snapshot?: ListingTrustSnapshot | null;
}

export interface LeadAnalytic {
    id: string;
    listing_id: string | null;
    merchant_id: string;
    action_type: LeadActionType;
    visitor_id: string | null;
    visitor_state: string | null;
    created_at: string;
}

export interface UserFavorite {
    id: string;
    user_id: string;
    listing_id: string;
    created_at: string;
}

export interface BillingLedgerEntry {
    id: string;
    merchant_id: string;
    transaction_type: BillingTransactionType;
    amount: number;
    bankak_transaction_id: string | null;
    receipt_image_url: string | null;
    status: BillingStatus;
    created_at: string;
    reviewed_at: string | null;
    reviewed_by: string | null;
}

export interface MerchantSettings {
    merchant_id: string;
    cover_image_url: string | null;
    business_hours: Record<string, any>;
    accepted_payments: string[];
    warranty_policy: WarrantyPolicy;
    kyc_document_url: string | null;
    kyc_status: 'NONE' | 'PENDING' | 'APPROVED' | 'REJECTED';
    created_at: string;
    updated_at: string;
}

export interface MerchantLeadNote {
    id: string;
    lead_id: string | null;  // P0-01: Nullable after ON DELETE SET NULL migration
    merchant_id: string;
    status_tag: LeadStatusTag;
    notes: string | null;
    created_at: string;
    updated_at: string;
}

export interface OpportunityQueueItem {
    opportunity_id: string;
    merchant_id: string;
    listing_id: string;
    listing_model: string;
    listing_brand: PhoneBrand;
    opportunity_type: OpportunityType;
    priority_score: number;
    priority_band: OpportunityPriorityBand;
    headline: string;
    reason: string;
    recommended_action: string;
    quick_action: 'PRICE_CUT_5' | 'NONE';
    target_url: string;
    current_price: number;
    suggested_price: number;
    views_30d: number;
    contacts_30d: number;
    favorites_30d: number;
    image_count: number;
    warm_leads_pending: number;
    conversion_rate: number;
    generated_at: string;
}

export interface VerificationTimelineEvent {
    event_id: string;
    event_type: 'SUBMITTED' | 'RESUBMITTED' | 'APPROVED' | 'REJECTED' | 'RESET';
    from_status: VerificationStatus | null;
    to_status: VerificationStatus;
    note: string | null;
    meta: Record<string, any>;
    actor_id: string | null;
    actor_name: string;
    created_at: string;
}

export interface MerchantTrustSnapshot {
    merchant_id: string;
    effective_tier: 'FREE' | 'PRO' | 'ELITE';
    verification_status: VerificationStatus;
    is_verified_merchant: boolean;
    submitted_at: string | null;
    reviewed_at: string | null;
    rejection_reason: string | null;
    kyc_document_url: string | null;
    warranty_policy: WarrantyPolicy;
    accepted_payments: string[];
    trust_score: number;
    trust_badges: Array<{ id: string; label: string; color: string }>;
    buyer_preview: {
        display_name: string;
        verified_badge: boolean;
        warranty_policy: WarrantyPolicy;
        accepted_payments_count: number;
        tier: 'FREE' | 'PRO' | 'ELITE';
        trust_score: number;
    };
}

export interface ListingTrustSnapshot {
    seller_verification_level: 'VERIFIED' | 'PENDING' | 'UNVERIFIED';
    listing_completeness_score: number;
    media_quality_score: number;
    freshness_band: 'FRESH' | 'RECENT' | 'AGING' | 'STALE';
    trust_band: 'HIGH' | 'MEDIUM' | 'NEUTRAL';
    trust_score: number;
    trust_badges: Array<{ id: string; label: string; color: string }>;
    trust_contract_version: 'trust_contract_v1';
}

export interface MerchantMissedValue {
    merchant_id: string;
    effective_tier: 'FREE' | 'PRO' | 'ELITE';
    window_days: number;
    active_listings: number;
    views_observed: number;
    contacts_observed: number;
    conversion_rate_pct: number;
    projected_extra_views: number;
    projected_extra_contacts: number;
    projected_extra_sales: number;
    estimated_missed_revenue_sdg: number;
    confidence_score: number;
    rationale: Record<string, any>;
    generated_at: string;
}

// --- Frontend filters ---

export interface ListingFilters {
    brand: string;
    ram: string;
    storage: string;
    condition: string;
    search: string;
    state: string;
    city: string;
}

// --- Display mappings ---

export const BRAND_DISPLAY: Record<PhoneBrand, string> = {
    APPLE: 'Apple', SAMSUNG: 'Samsung', XIAOMI: 'Xiaomi', TECNO: 'Tecno',
    INFINIX: 'Infinix', HUAWEI: 'Huawei', OPPO: 'OPPO', VIVO: 'Vivo',
    REALME: 'Realme', ONEPLUS: 'OnePlus', GOOGLE: 'Google', MOTOROLA: 'Motorola',
    NOKIA: 'Nokia', HONOR: 'Honor', ITEL: 'Itel', OTHER: 'أخرى',
};

export const CONDITION_DISPLAY: Record<PhoneCondition, { label: string; color: string }> = {
    NEW: { label: 'جديد كليا', color: '#10B981' },
    USED_LIKE_NEW: { label: 'شبه جديد مع كامل الملحقات', color: '#3B82F6' },
    USED_GOOD: { label: 'مستعمل', color: '#F59E0B' },
};

export const STATUS_DISPLAY: Record<ListingStatus, string> = {
    ACTIVE: 'نشط',
    SOLD: 'تم البيع',
    HIDDEN: 'مخفي',
    BANNED: 'محظور',
    DRAFT: 'مسودة',
    RESERVED: 'محجوز',
};

export const WARRANTY_DISPLAY: Record<WarrantyPolicy, { label: string; icon: string; color: string }> = {
    '24H_INSPECTION': { label: 'فحص 24 ساعة', icon: '🔍', color: '#3B82F6' },
    '3_DAY_RETURN': { label: 'إرجاع 3 أيام', icon: '↩️', color: '#10B981' },
    'AGENCY_WARRANTY': { label: 'ضمان وكالة', icon: '🛡️', color: '#8B5CF6' },
    'NO_WARRANTY': { label: 'بدون ضمان', icon: '⚠️', color: '#6B7280' },
};

export const LEAD_STATUS_DISPLAY: Record<LeadStatusTag, { label: string; color: string }> = {
    NEW: { label: 'جديد', color: '#3B82F6' },
    NEGOTIATING: { label: 'قيد التفاوض', color: '#F59E0B' },
    DEAD: { label: 'ميت', color: '#6B7280' },
    CLOSED: { label: 'مغلق', color: '#10B981' },
};

export const BILLING_STATUS_DISPLAY: Record<BillingStatus, { label: string; color: string }> = {
    PENDING: { label: 'قيد المراجعة', color: '#F59E0B' },
    APPROVED: { label: 'مقبول', color: '#10B981' },
    REJECTED: { label: 'مرفوض', color: '#EF4444' },
    PENDING_AUDIT: { label: 'قيد التدقيق', color: '#8B5CF6' },
};

// --- Config data ---

export const BRANDS: PhoneBrand[] = [
    'APPLE', 'SAMSUNG', 'XIAOMI', 'HUAWEI', 'OPPO', 'VIVO', 'REALME',
    'ONEPLUS', 'GOOGLE', 'MOTOROLA', 'NOKIA', 'INFINIX', 'TECNO', 'ITEL', 'HONOR',
];

export const RAM_OPTIONS: RamCapacity[] = ['2GB', '3GB', '4GB', '6GB', '8GB', '12GB', '16GB'];
export const STORAGE_OPTIONS: StorageCapacity[] = ['32GB', '64GB', '128GB', '256GB', '512GB', '1TB'];
export const CONDITIONS: PhoneCondition[] = ['NEW', 'USED_LIKE_NEW', 'USED_GOOD'];

export const STATES_CITIES: Record<string, string[]> = {
    'الخرطوم': ['الخرطوم', 'أم درمان', 'بحري', 'شرق النيل', 'جبل أولياء', 'كرري'],
    'الجزيرة': ['ود مدني', 'الحصاحيصا', 'المناقل', 'الكاملين'],
    'كسلا': ['كسلا', 'حلفا الجديدة', 'خشم القربة'],
    'البحر الأحمر': ['بورتسودان', 'سواكن', 'طوكر'],
    'نهر النيل': ['عطبرة', 'الدامر', 'شندي', 'بربر'],
    'الشمالية': ['دنقلا', 'مروي', 'كريمة'],
    'شمال كردفان': ['الأبيض', 'أم روابة', 'شيكان'],
    'جنوب كردفان': ['كادقلي', 'الدلنج', 'أبو جبيهة'],
    'شمال دارفور': ['الفاشر', 'كتم', 'الكومة'],
    'جنوب دارفور': ['نيالا', 'كاس', 'الضعين'],
    'غرب دارفور': ['الجنينة', 'زالنجي', 'مستيري'],
    'القضارف': ['القضارف', 'الفاو', 'قلع النحل'],
    'سنار': ['سنجة', 'الدندر', 'أبو حجار'],
    'النيل الأبيض': ['كوستي', 'ربك', 'الدويم'],
    'النيل الأزرق': ['الدمازين', 'الرصيرص', 'باو'],
};
