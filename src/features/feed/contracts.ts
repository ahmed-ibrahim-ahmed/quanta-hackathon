import type {
    Listing,
    PhoneBrand,
    PhoneCondition,
    RamCapacity,
    StorageCapacity,
} from '@/types';

export type FeedIntentMode = 'all' | 'value' | 'premium';

export type FeedSortMode =
    | 'promoted_latest'
    | 'price_low_latest'
    | 'price_high_latest';

export type GeoPreferenceSource = 'manual' | 'nudge' | 'profile' | 'unknown';

export type GeoResolutionSource = 'url' | 'preference' | 'default';

export interface FeedQueryState {
    intent: FeedIntentMode;
    brand: PhoneBrand | '';
    ram: RamCapacity | '';
    storage: StorageCapacity | '';
    condition: PhoneCondition | '';
    search: string;
    state: string;
    city: string;
    sort: FeedSortMode;
}

export interface GeoPreferenceState {
    state: string;
    city: string;
    source: GeoPreferenceSource;
    lastUpdatedAt: string | null;
    dismissedNudgeCount: number;
}

export interface FeedRequestDTO {
    query: FeedQueryState;
    limit: number;
    geoResolutionSource: GeoResolutionSource;
    rankingMode: string;
    signature: string;
}

export interface FeedAppliedFilters {
    intent: FeedIntentMode;
    brand: PhoneBrand | null;
    ram: RamCapacity | null;
    storage: StorageCapacity | null;
    condition: PhoneCondition | null;
    search: string | null;
    state: string | null;
    city: string | null;
    sort: FeedSortMode;
}

export interface FeedResponseMetadata {
    appliedFilters: FeedAppliedFilters;
    geoResolutionSource: GeoResolutionSource;
    rankingMode: string;
    signature: string;
    trustContractVersion: 'trust_contract_v1';
}

export interface FeedResponseEnvelope {
    items: Listing[];
    metadata: FeedResponseMetadata;
    request: FeedRequestDTO;
}

export interface FeedLoaderPayload {
    feed: FeedResponseEnvelope;
}

export const FEED_GEO_COOKIE_KEY = 'quanta_geo_preference_v1';
export const FEED_PREFERENCE_STORAGE_KEY = 'quanta_marketplace_preferences_v1';
export const FEED_CACHE_TTL_MS = 90_000;
export const HOME_FEED_LIMIT = 100;
export const MAX_GEO_NUDGE_DISMISSALS = 3;

export const DEFAULT_FEED_QUERY_STATE: FeedQueryState = {
    intent: 'all',
    brand: '',
    ram: '',
    storage: '',
    condition: '',
    search: '',
    state: '',
    city: '',
    sort: 'promoted_latest',
};

export const DEFAULT_GEO_PREFERENCE: GeoPreferenceState = {
    state: '',
    city: '',
    source: 'unknown',
    lastUpdatedAt: null,
    dismissedNudgeCount: 0,
};

export const FEED_INTENT_OPTIONS: Array<{
    id: FeedIntentMode;
    label: string;
    description: string;
}> = [
    {
        id: 'all',
        label: 'كل الإعلانات',
        description: 'أحدث العروض المروجة والنشطة',
    },
    {
        id: 'value',
        label: 'اجهزة جديدة',
        description: 'عرض الأجهزة الجديدة أولاً',
    },
    {
        id: 'premium',
        label: 'اجهزة مستعملة عالية الجودة',
        description: 'أفضل الأجهزة المستعملة بحالة شبه جديدة',
    },
];