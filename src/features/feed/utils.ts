import {
    BRANDS,
    CONDITIONS,
    RAM_OPTIONS,
    STATES_CITIES,
    STORAGE_OPTIONS,
    type ListingFilters,
} from '@/types';
import {
    DEFAULT_FEED_QUERY_STATE,
    DEFAULT_GEO_PREFERENCE,
    FEED_GEO_COOKIE_KEY,
    FEED_PREFERENCE_STORAGE_KEY,
    HOME_FEED_LIMIT,
    type FeedIntentMode,
    type FeedQueryState,
    type FeedRequestDTO,
    type FeedResponseMetadata,
    type FeedSortMode,
    type GeoPreferenceState,
    type GeoResolutionSource,
} from './contracts';

const FEED_INTENTS: FeedIntentMode[] = ['all', 'value', 'premium'];
const FEED_SORTS: FeedSortMode[] = ['promoted_latest', 'price_low_latest', 'price_high_latest'];

function isFeedIntent(value: string): value is FeedIntentMode {
    return FEED_INTENTS.includes(value as FeedIntentMode);
}

function isFeedSort(value: string): value is FeedSortMode {
    return FEED_SORTS.includes(value as FeedSortMode);
}

function normalizeString(value: string | null | undefined): string {
    return (value ?? '').trim();
}

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
    if (typeof value !== 'number' || Number.isNaN(value)) return fallback;
    return Math.min(max, Math.max(min, Math.floor(value)));
}

export function sanitizeSearchTerm(raw: string): string {
    return raw.replace(/[%_\\(),]/g, '').trim().slice(0, 100);
}

export function normalizeFeedQueryState(input: Partial<FeedQueryState>): FeedQueryState {
    const next: FeedQueryState = {
        ...DEFAULT_FEED_QUERY_STATE,
        ...input,
        search: sanitizeSearchTerm(normalizeString(input.search)),
        state: normalizeString(input.state),
        city: normalizeString(input.city),
    };

    if (!isFeedIntent(next.intent)) {
        next.intent = DEFAULT_FEED_QUERY_STATE.intent;
    }
    if (!isFeedSort(next.sort)) {
        next.sort = DEFAULT_FEED_QUERY_STATE.sort;
    }

    if (next.brand && !BRANDS.includes(next.brand)) {
        next.brand = '';
    }
    if (next.condition && !CONDITIONS.includes(next.condition)) {
        next.condition = '';
    }
    if (next.ram && !RAM_OPTIONS.includes(next.ram)) {
        next.ram = '';
    }
    if (next.storage && !STORAGE_OPTIONS.includes(next.storage)) {
        next.storage = '';
    }

    if (next.state && !(next.state in STATES_CITIES)) {
        next.state = '';
        next.city = '';
    }

    if (next.city) {
        if (!next.state) {
            next.city = '';
        } else {
            const validCities = STATES_CITIES[next.state] || [];
            if (!validCities.includes(next.city)) {
                next.city = '';
            }
        }
    }

    return next;
}

export function parseFeedQueryFromSearchParams(searchParams: URLSearchParams): FeedQueryState {
    const queryFromUrl: Partial<FeedQueryState> = {
        intent: normalizeString(searchParams.get('intent')) as FeedIntentMode,
        brand: normalizeString(searchParams.get('brand')) as FeedQueryState['brand'],
        condition: normalizeString(searchParams.get('condition')) as FeedQueryState['condition'],
        ram: normalizeString(searchParams.get('ram')) as FeedQueryState['ram'],
        storage: normalizeString(searchParams.get('storage')) as FeedQueryState['storage'],
        search: normalizeString(searchParams.get('q')),
        state: normalizeString(searchParams.get('state')),
        city: normalizeString(searchParams.get('city')),
        sort: normalizeString(searchParams.get('sort')) as FeedSortMode,
    };

    return normalizeFeedQueryState(queryFromUrl);
}

export function buildFeedSearchParams(query: FeedQueryState): URLSearchParams {
    const normalized = normalizeFeedQueryState(query);
    const params = new URLSearchParams();

    if (normalized.intent !== DEFAULT_FEED_QUERY_STATE.intent) {
        params.set('intent', normalized.intent);
    }
    if (normalized.brand) {
        params.set('brand', normalized.brand);
    }
    if (normalized.condition) {
        params.set('condition', normalized.condition);
    }
    if (normalized.ram) {
        params.set('ram', normalized.ram);
    }
    if (normalized.storage) {
        params.set('storage', normalized.storage);
    }
    if (normalized.search) {
        params.set('q', normalized.search);
    }
    if (normalized.state) {
        params.set('state', normalized.state);
    }
    if (normalized.city) {
        params.set('city', normalized.city);
    }
    if (normalized.sort !== DEFAULT_FEED_QUERY_STATE.sort) {
        params.set('sort', normalized.sort);
    }

    return params;
}

export function serializeFeedQuerySignature(query: FeedQueryState): string {
    const normalized = normalizeFeedQueryState(query);
    const normalizedSearch = encodeURIComponent(normalized.search.toLowerCase());

    return [
        `i=${normalized.intent}`,
        `b=${normalized.brand || '-'}`,
        `c=${normalized.condition || '-'}`,
        `r=${normalized.ram || '-'}`,
        `s=${normalized.storage || '-'}`,
        `st=${normalized.state || '-'}`,
        `ct=${normalized.city || '-'}`,
        `q=${normalizedSearch || '-'}`,
        `o=${normalized.sort}`,
    ].join('|');
}

export function resolveGeoContext(
    query: FeedQueryState,
    geoPreference: GeoPreferenceState,
): { state: string; city: string; source: GeoResolutionSource } {
    const normalizedQuery = normalizeFeedQueryState(query);

    if (normalizedQuery.state || normalizedQuery.city) {
        return {
            state: normalizedQuery.state,
            city: normalizedQuery.city,
            source: 'url',
        };
    }

    const preferredState = normalizeString(geoPreference.state);
    const preferredCity = normalizeString(geoPreference.city);
    const normalizedPreferred = normalizeFeedQueryState({ state: preferredState, city: preferredCity });

    if (normalizedPreferred.state || normalizedPreferred.city) {
        return {
            state: normalizedPreferred.state,
            city: normalizedPreferred.city,
            source: 'preference',
        };
    }

    return {
        state: '',
        city: '',
        source: 'default',
    };
}

export function getRankingMode(query: FeedQueryState): string {
    if (query.intent === 'value') return 'new_devices';
    if (query.intent === 'premium') return 'premium_promoted';

    if (query.sort === 'price_low_latest') return 'price_low_latest';
    if (query.sort === 'price_high_latest') return 'price_high_latest';
    return 'promoted_latest';
}

export function applyIntentPreset(
    currentQuery: FeedQueryState,
    intent: FeedIntentMode,
    geoPreference: GeoPreferenceState,
): FeedQueryState {
    const normalized = normalizeFeedQueryState(currentQuery);
    let next: FeedQueryState = {
        ...normalized,
        intent,
    };

    switch (intent) {
        case 'all':
            next.sort = 'promoted_latest';
            if (next.condition === 'NEW' || next.condition === 'USED_LIKE_NEW') {
                next.condition = '';
            }
            break;
        case 'value':
            next.sort = 'promoted_latest';
            next.condition = 'NEW';
            break;
        case 'premium':
            next.sort = 'promoted_latest';
            next.condition = 'USED_LIKE_NEW';
            break;
        default:
            break;
    }

    return normalizeFeedQueryState(next);
}

export function queryToListingFilters(query: FeedQueryState): ListingFilters {
    const normalized = normalizeFeedQueryState(query);
    return {
        brand: normalized.brand,
        ram: normalized.ram,
        storage: normalized.storage,
        condition: normalized.condition,
        search: normalized.search,
        state: normalized.state,
        city: normalized.city,
    };
}

export function listingFiltersToQueryPartial(filters: Partial<ListingFilters>): Partial<FeedQueryState> {
    return {
        brand: normalizeString(filters.brand) as FeedQueryState['brand'],
        ram: normalizeString(filters.ram) as FeedQueryState['ram'],
        storage: normalizeString(filters.storage) as FeedQueryState['storage'],
        condition: normalizeString(filters.condition) as FeedQueryState['condition'],
        search: normalizeString(filters.search),
        state: normalizeString(filters.state),
        city: normalizeString(filters.city),
    };
}

export function buildFeedRequestDTO(args: {
    query: FeedQueryState;
    geoPreference: GeoPreferenceState;
    limit?: number;
}): FeedRequestDTO {
    const normalizedQuery = normalizeFeedQueryState(args.query);
    const geoContext = resolveGeoContext(normalizedQuery, args.geoPreference);

    const effectiveQuery = normalizeFeedQueryState({
        ...normalizedQuery,
        state: geoContext.state,
        city: geoContext.city,
    });

    const rankingMode = getRankingMode(effectiveQuery);
    const signature = serializeFeedQuerySignature(effectiveQuery);

    return {
        query: effectiveQuery,
        limit: clampNumber(args.limit, 1, 200, HOME_FEED_LIMIT),
        geoResolutionSource: geoContext.source,
        rankingMode,
        signature,
    };
}

export function buildFeedResponseMetadata(request: FeedRequestDTO): FeedResponseMetadata {
    return {
        appliedFilters: {
            intent: request.query.intent,
            brand: request.query.brand || null,
            condition: request.query.condition || null,
            ram: request.query.ram || null,
            storage: request.query.storage || null,
            search: request.query.search || null,
            state: request.query.state || null,
            city: request.query.city || null,
            sort: request.query.sort,
        },
        geoResolutionSource: request.geoResolutionSource,
        rankingMode: request.rankingMode,
        signature: request.signature,
        trustContractVersion: 'trust_contract_v1',
    };
}

export interface PersistedMarketplacePreferences {
    geoPreference: GeoPreferenceState;
    defaultIntent: FeedIntentMode;
}

export function loadPersistedMarketplacePreferences(): PersistedMarketplacePreferences {
    if (typeof window === 'undefined') {
        return {
            geoPreference: DEFAULT_GEO_PREFERENCE,
            defaultIntent: DEFAULT_FEED_QUERY_STATE.intent,
        };
    }

    try {
        const raw = window.localStorage.getItem(FEED_PREFERENCE_STORAGE_KEY);
        if (!raw) {
            return {
                geoPreference: DEFAULT_GEO_PREFERENCE,
                defaultIntent: DEFAULT_FEED_QUERY_STATE.intent,
            };
        }

        const parsed = JSON.parse(raw) as Partial<PersistedMarketplacePreferences>;
        const mergedGeo: GeoPreferenceState = {
            ...DEFAULT_GEO_PREFERENCE,
            ...(parsed.geoPreference || {}),
            dismissedNudgeCount: clampNumber(
                parsed.geoPreference?.dismissedNudgeCount,
                0,
                10,
                DEFAULT_GEO_PREFERENCE.dismissedNudgeCount,
            ),
        };
        const defaultIntent = isFeedIntent(parsed.defaultIntent || '')
            ? (parsed.defaultIntent as FeedIntentMode)
            : DEFAULT_FEED_QUERY_STATE.intent;

        const normalizedGeo = normalizeFeedQueryState({
            state: mergedGeo.state,
            city: mergedGeo.city,
        });

        return {
            geoPreference: {
                ...mergedGeo,
                state: normalizedGeo.state,
                city: normalizedGeo.city,
            },
            defaultIntent,
        };
    } catch {
        return {
            geoPreference: DEFAULT_GEO_PREFERENCE,
            defaultIntent: DEFAULT_FEED_QUERY_STATE.intent,
        };
    }
}

export function persistMarketplacePreferences(preferences: PersistedMarketplacePreferences): void {
    if (typeof window === 'undefined') return;

    try {
        const normalizedGeo = normalizeFeedQueryState({
            state: preferences.geoPreference.state,
            city: preferences.geoPreference.city,
        });

        window.localStorage.setItem(
            FEED_PREFERENCE_STORAGE_KEY,
            JSON.stringify({
                geoPreference: {
                    ...DEFAULT_GEO_PREFERENCE,
                    ...preferences.geoPreference,
                    state: normalizedGeo.state,
                    city: normalizedGeo.city,
                },
                defaultIntent: preferences.defaultIntent,
            }),
        );
    } catch {
        // Best-effort persistence only.
    }
}

function parseCookieHeader(cookieHeader: string | null): Record<string, string> {
    if (!cookieHeader) return {};
    return cookieHeader
        .split(';')
        .map((part) => part.trim())
        .filter(Boolean)
        .reduce<Record<string, string>>((acc, part) => {
            const separator = part.indexOf('=');
            if (separator <= 0) return acc;
            const key = part.slice(0, separator).trim();
            const value = part.slice(separator + 1).trim();
            acc[key] = value;
            return acc;
        }, {});
}

export function readGeoPreferenceFromCookieHeader(cookieHeader: string | null): GeoPreferenceState {
    const cookies = parseCookieHeader(cookieHeader);
    const encoded = cookies[FEED_GEO_COOKIE_KEY];
    if (!encoded) return DEFAULT_GEO_PREFERENCE;

    try {
        const decoded = decodeURIComponent(encoded);
        const parsed = JSON.parse(decoded) as Partial<GeoPreferenceState>;
        const normalizedGeo = normalizeFeedQueryState({
            state: normalizeString(parsed.state),
            city: normalizeString(parsed.city),
        });

        return {
            ...DEFAULT_GEO_PREFERENCE,
            ...parsed,
            state: normalizedGeo.state,
            city: normalizedGeo.city,
            source: parsed.source || 'manual',
            dismissedNudgeCount: clampNumber(parsed.dismissedNudgeCount, 0, 10, 0),
        };
    } catch {
        return DEFAULT_GEO_PREFERENCE;
    }
}

export function serializeGeoPreferenceCookie(geoPreference: GeoPreferenceState): string {
    const normalizedGeo = normalizeFeedQueryState({
        state: geoPreference.state,
        city: geoPreference.city,
    });

    const value = encodeURIComponent(
        JSON.stringify({
            state: normalizedGeo.state,
            city: normalizedGeo.city,
            source: geoPreference.source,
            lastUpdatedAt: geoPreference.lastUpdatedAt,
            dismissedNudgeCount: clampNumber(geoPreference.dismissedNudgeCount, 0, 10, 0),
        }),
    );

    return `${FEED_GEO_COOKIE_KEY}=${value}; Path=/; Max-Age=15552000; SameSite=Lax`;
}

export function syncGeoPreferenceCookieOnClient(geoPreference: GeoPreferenceState): void {
    if (typeof document === 'undefined') return;
    document.cookie = serializeGeoPreferenceCookie(geoPreference);
}