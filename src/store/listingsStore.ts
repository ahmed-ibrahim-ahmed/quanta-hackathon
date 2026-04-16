import { create } from 'zustand';
import { supabase } from '@/lib/supabase';
import type { Listing, ListingFilters, Profile } from '@/types';
import {
    DEFAULT_FEED_QUERY_STATE,
    DEFAULT_GEO_PREFERENCE,
    FEED_CACHE_TTL_MS,
    HOME_FEED_LIMIT,
    type FeedIntentMode,
    type FeedQueryState,
    type FeedResponseEnvelope,
    type FeedResponseMetadata,
    type GeoPreferenceState,
} from '@/features/feed/contracts';
import {
    applyIntentPreset,
    buildFeedRequestDTO,
    listingFiltersToQueryPartial,
    loadPersistedMarketplacePreferences,
    normalizeFeedQueryState,
    persistMarketplacePreferences,
    queryToListingFilters,
    serializeFeedQuerySignature,
    syncGeoPreferenceCookieOnClient,
} from '@/features/feed/utils';
import { fetchFeedEnvelope } from '@/features/feed/repository';
import { queryClient } from '@/lib/queryClient';

function withTimeout<T>(promise: PromiseLike<T>, timeoutMs: number, message: string): Promise<T> {
    return Promise.race([
        promise,
        new Promise<T>((_, reject) => {
            setTimeout(() => reject(new Error(message)), timeoutMs);
        }),
    ]);
}

// AbortController for cancelling in-flight fetchListings calls.
// When a user types rapidly in the search box, each keystroke triggers
// fetchListings(). Without cancellation, stale responses can overwrite
// fresh results (race condition).
let fetchListingsController: AbortController | null = null;
let fetchListingsToken = 0;

interface FeedCacheEntry {
    items: Listing[];
    metadata: FeedResponseMetadata;
    cachedAt: number;
}

const feedSessionCache = new Map<string, FeedCacheEntry>();

const getFeedQueryKey = (signature: string) => ['feed', signature] as const;
const getListingQueryKey = (id: string) => ['listing', id] as const;
const getListingsByIdsQueryKey = (ids: string[]) => ['listingsByIds', [...ids].sort().join(',')] as const;

const persistedPreferences = loadPersistedMarketplacePreferences();
const initialQueryState = applyIntentPreset(
    DEFAULT_FEED_QUERY_STATE,
    persistedPreferences.defaultIntent,
    persistedPreferences.geoPreference,
);

interface ListingsState {
    listings: Listing[];
    currentListing: (Listing & { seller?: Profile }) | null;
    loading: boolean;
    error: string | null;
    queryState: FeedQueryState;
    resultMeta: FeedResponseMetadata | null;
    lastFetchedAt: number | null;
    lastSignature: string | null;
    hydratedSignature: string | null;
    geoPreference: GeoPreferenceState;
    defaultIntent: FeedIntentMode;
    filters: ListingFilters;
    userState: string;

    setFilters: (filters: Partial<ListingFilters>) => void;
    setQueryState: (query: Partial<FeedQueryState>) => void;
    replaceQueryState: (query: FeedQueryState) => void;
    applyIntentMode: (intent: FeedIntentMode) => void;
    setGeoPreference: (geo: Partial<GeoPreferenceState>) => void;
    incrementGeoNudgeDismissals: () => void;
    setUserState: (state: string) => void;
    /** Seed the store with SSR-prefetched listings; skips the network call on first render. */
    setListings: (
        listings: Listing[],
        options?: {
            queryState?: FeedQueryState;
            metadata?: FeedResponseMetadata;
            hydrated?: boolean;
        },
    ) => void;
    hydrateFeed: (feed: FeedResponseEnvelope) => void;
    /** Seed the store with an SSR-prefetched single listing; skips the network call on first render. */
    setCurrentListing: (listing: Listing & { seller?: Profile }) => void;
    fetchListings: (options?: {
        force?: boolean;
        queryState?: Partial<FeedQueryState>;
        limit?: number;
    }) => Promise<void>;
    fetchListing: (id: string) => Promise<void>;
    fetchListingsByIds: (ids: string[]) => Promise<Listing[]>;
    createListing: (data: Partial<Listing>) => Promise<string | null>;
    updateListingStatus: (id: string, status: string) => Promise<void>;
    deleteListing: (id: string) => Promise<void>;
    fetchMyListings: (merchantId: string) => Promise<Listing[]>;
}

const defaultFilters: ListingFilters = {
    brand: '',
    ram: '',
    storage: '',
    condition: '',
    search: '',
    state: '',
    city: '',
};

export const useListingsStore = create<ListingsState>((set, get) => ({
    listings: [],
    currentListing: null,
    loading: false,
    error: null,
    queryState: initialQueryState,
    resultMeta: null,
    lastFetchedAt: null,
    lastSignature: null,
    hydratedSignature: null,
    geoPreference: persistedPreferences.geoPreference,
    defaultIntent: persistedPreferences.defaultIntent,
    filters: queryToListingFilters(initialQueryState),
    userState: '',

    setFilters: (partial) => {
        set((s) => {
            const nextFilters = { ...s.filters, ...partial };
            const nextQuery = normalizeFeedQueryState({
                ...s.queryState,
                ...listingFiltersToQueryPartial(nextFilters),
            });

            return {
                filters: queryToListingFilters(nextQuery),
                queryState: nextQuery,
            };
        });
    },

    setQueryState: (partial) => {
        set((s) => {
            const nextQuery = normalizeFeedQueryState({
                ...s.queryState,
                ...partial,
            });
            return {
                queryState: nextQuery,
                filters: queryToListingFilters(nextQuery),
            };
        });
    },

    replaceQueryState: (query) => {
        const nextQuery = normalizeFeedQueryState(query);
        set({
            queryState: nextQuery,
            filters: queryToListingFilters(nextQuery),
        });
    },

    applyIntentMode: (intent) => {
        set((s) => {
            const nextQuery = applyIntentPreset(s.queryState, intent, s.geoPreference);
            persistMarketplacePreferences({
                geoPreference: s.geoPreference,
                defaultIntent: intent,
            });
            return {
                defaultIntent: intent,
                queryState: nextQuery,
                filters: queryToListingFilters(nextQuery),
            };
        });
    },

    setGeoPreference: (partial) => {
        set((s) => {
            const nextGeo: GeoPreferenceState = {
                ...s.geoPreference,
                ...partial,
                lastUpdatedAt:
                    partial.lastUpdatedAt ??
                    (partial.state !== undefined || partial.city !== undefined
                        ? new Date().toISOString()
                        : s.geoPreference.lastUpdatedAt),
                dismissedNudgeCount: Math.max(
                    0,
                    Math.min(
                        10,
                        partial.dismissedNudgeCount ?? s.geoPreference.dismissedNudgeCount,
                    ),
                ),
            };

            const normalizedGeo = normalizeFeedQueryState({
                state: nextGeo.state,
                city: nextGeo.city,
            });
            nextGeo.state = normalizedGeo.state;
            nextGeo.city = normalizedGeo.city;

            const nextQuery = s.queryState;

            persistMarketplacePreferences({
                geoPreference: nextGeo,
                defaultIntent: s.defaultIntent,
            });
            syncGeoPreferenceCookieOnClient(nextGeo);

            return {
                geoPreference: nextGeo,
                queryState: nextQuery,
                filters: queryToListingFilters(nextQuery),
            };
        });
    },

    incrementGeoNudgeDismissals: () => {
        set((s) => {
            const nextGeo: GeoPreferenceState = {
                ...s.geoPreference,
                dismissedNudgeCount: Math.min(10, s.geoPreference.dismissedNudgeCount + 1),
            };

            persistMarketplacePreferences({
                geoPreference: nextGeo,
                defaultIntent: s.defaultIntent,
            });
            syncGeoPreferenceCookieOnClient(nextGeo);

            return { geoPreference: nextGeo };
        });
    },

    setUserState: (state) => set({ userState: state }),

    setListings: (listings, options) => {
        if (!options) {
            set({ listings, loading: false, error: null });
            return;
        }

        const nextQuery = options.queryState
            ? normalizeFeedQueryState(options.queryState)
            : get().queryState;
        const signature = options.metadata?.signature || serializeFeedQuerySignature(nextQuery);
        const metadata: FeedResponseMetadata = options.metadata || {
            appliedFilters: {
                intent: nextQuery.intent,
                brand: nextQuery.brand || null,
                condition: nextQuery.condition || null,
                ram: nextQuery.ram || null,
                storage: nextQuery.storage || null,
                search: nextQuery.search || null,
                state: nextQuery.state || null,
                city: nextQuery.city || null,
                sort: nextQuery.sort,
            },
            geoResolutionSource: 'default',
            rankingMode: 'promoted_latest',
            signature,
            trustContractVersion: 'trust_contract_v1',
        };

        const fetchedAt = Date.now();
        feedSessionCache.set(signature, {
            items: listings,
            metadata,
            cachedAt: fetchedAt,
        });
        queryClient.setQueryData(getFeedQueryKey(signature), {
            items: listings,
            metadata,
            request: {
                query: nextQuery,
                limit: HOME_FEED_LIMIT,
                geoResolutionSource: metadata.geoResolutionSource,
                rankingMode: metadata.rankingMode,
                signature,
            },
        });

        set({
            listings,
            loading: false,
            error: null,
            queryState: nextQuery,
            filters: queryToListingFilters(nextQuery),
            resultMeta: metadata,
            lastFetchedAt: fetchedAt,
            lastSignature: signature,
            hydratedSignature: options.hydrated ? signature : get().hydratedSignature,
        });
    },

    hydrateFeed: (feed) => {
        const normalizedQuery = normalizeFeedQueryState(feed.request.query);
        const signature = feed.metadata.signature || serializeFeedQuerySignature(normalizedQuery);
        const metadata: FeedResponseMetadata = {
            ...feed.metadata,
            signature,
        };
        const hydratedAt = Date.now();

        feedSessionCache.set(signature, {
            items: feed.items,
            metadata,
            cachedAt: hydratedAt,
        });
        queryClient.setQueryData(getFeedQueryKey(signature), feed);

        set({
            listings: feed.items,
            loading: false,
            error: null,
            queryState: normalizedQuery,
            filters: queryToListingFilters(normalizedQuery),
            resultMeta: metadata,
            lastFetchedAt: hydratedAt,
            lastSignature: signature,
            hydratedSignature: signature,
        });
    },

    setCurrentListing: (listing) => set({ currentListing: listing, loading: false, error: null }),

    fetchListings: async (options = {}) => {
        const currentState = get();
        const nextQuery = normalizeFeedQueryState({
            ...currentState.queryState,
            ...(options.queryState || {}),
        });
        const request = buildFeedRequestDTO({
            query: nextQuery,
            geoPreference: currentState.geoPreference,
            limit: options.limit ?? HOME_FEED_LIMIT,
        });

        const signature = request.signature;
        // Cancel any in-flight request to prevent stale responses from
        // overwriting results when the user types rapidly in search.
        if (fetchListingsController) {
            fetchListingsController.abort();
        }
        fetchListingsController = new AbortController();
        const { signal } = fetchListingsController;
        const token = ++fetchListingsToken;

        set({
            queryState: request.query,
            filters: queryToListingFilters(request.query),
            loading: true,
            error: null,
            lastSignature: signature,
        });

        try {
            const feed = await queryClient.fetchQuery({
                queryKey: getFeedQueryKey(signature),
                queryFn: () => fetchFeedEnvelope(supabase, request, { signal }),
                staleTime: options.force ? 0 : FEED_CACHE_TTL_MS,
            });
            if (token !== fetchListingsToken) return;

            const fetchedAt = Date.now();
            feedSessionCache.set(signature, {
                items: feed.items,
                metadata: feed.metadata,
                cachedAt: fetchedAt,
            });

            set({
                listings: feed.items,
                resultMeta: feed.metadata,
                error: null,
                lastFetchedAt: fetchedAt,
            });
        } catch (err: any) {
            // Ignore AbortError — this means a newer request superseded this one
            if (err?.name === 'AbortError') return;
            if (token !== fetchListingsToken) return;
            console.error('fetchListings error:', err);
            set({ error: err.message || 'فشل في تحميل الإعلانات' });
        } finally {
            if (token === fetchListingsToken) {
                set({ loading: false });
            }
            if (fetchListingsController?.signal === signal) {
                fetchListingsController = null;
            }
        }
    },

    fetchListing: async (id) => {
        set({ loading: true, error: null, currentListing: null });
        try {
            // Validate UUID format to prevent bad queries
            if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
                throw new Error('رابط الإعلان غير صالح');
            }

            const listing = await queryClient.fetchQuery({
                queryKey: getListingQueryKey(id),
                queryFn: async () => {
                    const { data, error } = await supabase
                        .from('listings')
                        .select('*, seller:profiles!merchant_id(id, full_name, avatar_url, phone_number, whatsapp_number, is_verified_merchant, state, city_locality)')
                        .eq('id', id)
                        .single();

                    if (error) throw error;
                    if (!data) throw new Error('الإعلان غير موجود');

                    const { seller, ...rawListing } = data as any;
                    return {
                        ...rawListing,
                        seller: seller || undefined,
                    } as Listing & { seller?: Profile };
                },
                staleTime: FEED_CACHE_TTL_MS,
            });

            set({ currentListing: listing });
        } catch (err: any) {
            console.error('fetchListing error:', err);
            set({ error: err.message || 'فشل في تحميل الإعلان' });
        } finally {
            set({ loading: false });
        }
    },

    fetchListingsByIds: async (ids) => {
        if (!ids.length) return [];
        try {
            const data = await queryClient.fetchQuery({
                queryKey: getListingsByIdsQueryKey(ids),
                queryFn: async () => {
                    const { data: rows, error } = await supabase
                        .from('listings')
                        .select('*')
                        .in('id', ids)
                        .eq('status', 'ACTIVE')
                        .order('created_at', { ascending: false });

                    if (error) throw error;
                    return (rows || []) as Listing[];
                },
                staleTime: FEED_CACHE_TTL_MS,
            });

            return data;
        } catch (error) {
            console.error('fetchListingsByIds error:', error);
            return [];
        }
    },

    createListing: async (data) => {
        try {
            // Ensure required fields are present
            if (!data.brand || !data.model || !data.condition || !data.price) {
                return 'يرجى ملء جميع الحقول المطلوبة';
            }
            if (!data.merchant_id) {
                return 'يرجى تسجيل الدخول أولاً';
            }
            if (!data.images || (data.images as string[]).length === 0) {
                return 'يرجى إضافة صورة واحدة على الأقل';
            }

            const payload: Partial<Listing> = {
                additional_specs: {},
                ...data,
            };

            const { error } = await withTimeout(
                supabase.from('listings').insert(payload),
                15000,
                'انتهت مهلة نشر الإعلان. تحقق من الاتصال أو إعدادات Supabase ثم حاول مرة أخرى'
            );
            if (error) {
                console.error('createListing error:', error);
                // Translate common Supabase errors to Arabic
                if (error.message.includes('row-level security')) {
                    return 'ليس لديك صلاحية لإضافة إعلان. يرجى التواصل مع الدعم.';
                }
                if (error.message.includes('check_listing_limit') || error.message.includes('تم الوصول للحد الأقصى')) {
                    return 'تم الوصول للحد الأقصى من الإعلانات لباقتك الحالية. قم بترقية اشتراكك لإضافة المزيد.';
                }
                if (error.message.includes('violates check constraint')) {
                    return 'قيمة غير صالحة في أحد الحقول. يرجى التحقق من البيانات.';
                }
                if (error.message.includes('invalid input value for enum')) {
                    return 'قيمة غير صالحة في أحد الحقول. يرجى التحقق من البيانات.';
                }
                return error.message;
            }
            await queryClient.invalidateQueries({ queryKey: ['feed'] });
            return null;
        } catch (err: any) {
            console.error('createListing exception:', err);
            return err.message || 'حدث خطأ غير متوقع';
        }
    },

    updateListingStatus: async (id, status) => {
        const { error } = await supabase.from('listings').update({ status }).eq('id', id);
        if (error) {
            console.error('updateListingStatus error:', error);
            throw new Error(error.message || 'فشل في تحديث حالة الإعلان');
        }
        await queryClient.invalidateQueries({ queryKey: ['feed'] });
        await queryClient.invalidateQueries({ queryKey: getListingQueryKey(id) });
    },

    deleteListing: async (id) => {
        const { error } = await supabase.from('listings').delete().eq('id', id);
        if (error) {
            console.error('deleteListing error:', error);
            throw new Error(error.message || 'فشل في حذف الإعلان');
        }
        await queryClient.invalidateQueries({ queryKey: ['feed'] });
        queryClient.removeQueries({ queryKey: getListingQueryKey(id) });
    },

    fetchMyListings: async (merchantId) => {
        const { data, error } = await supabase
            .from('listings')
            .select('*')
            .eq('merchant_id', merchantId)
            .order('created_at', { ascending: false });
        if (error) {
            console.error('fetchMyListings error:', error);
        }
        return (data || []) as Listing[];
    },
}));
