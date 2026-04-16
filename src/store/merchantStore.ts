import { create } from 'zustand';
import { supabase } from '@/lib/supabase';
import type { Listing } from '@/types';
import { storeEvents, STORE_EVENTS } from './storeEvents';

// Helper: count action totals from raw leads_analytics rows
type ActionCounts = { views: number; whatsapp: number; calls: number };

function countRawRows(data: { action_type: string }[]): ActionCounts {
    return (data || []).reduce<ActionCounts>((acc, row) => {
        if (row.action_type === 'VIEW') acc.views++;
        else if (row.action_type === 'WHATSAPP_CLICK') acc.whatsapp++;
        else if (row.action_type === 'CALL_CLICK') acc.calls++;
        return acc;
    }, { views: 0, whatsapp: 0, calls: 0 });
}

// Helper: sum action totals from pre-aggregated leads_analytics_daily rows
function countDailyRows(data: { action_type: string; total_events: number }[]): ActionCounts {
    return (data || []).reduce<ActionCounts>((acc, row) => {
        if (row.action_type === 'VIEW') acc.views += row.total_events;
        else if (row.action_type === 'WHATSAPP_CLICK') acc.whatsapp += row.total_events;
        else if (row.action_type === 'CALL_CLICK') acc.calls += row.total_events;
        return acc;
    }, { views: 0, whatsapp: 0, calls: 0 });
}

export interface DailyAnalytics {
    date: string;
    views: number;
    whatsapp_clicks: number;
    call_clicks: number;
}

export interface ListingPerformance {
    listing_id: string;
    model: string;
    brand: string;
    images: string[];
    price: number;
    status: string;
    views: number;
    whatsapp_clicks: number;
    call_clicks: number;
    conversion_rate: number;
    created_at: string;
}

export interface MerchantStats {
    total_views: number;
    total_whatsapp: number;
    total_calls: number;
    total_active: number;
    total_sold: number;
    conversion_rate: number;
    views_change: number;
    whatsapp_change: number;
    calls_change: number;
}

interface MerchantState {
    stats: MerchantStats | null;
    dailyAnalytics: DailyAnalytics[];
    listingPerformance: ListingPerformance[];
    myListings: Listing[];
    loading: boolean;
    analyticsLoading: boolean;
    statsInitialized: boolean;
    performanceInitialized: boolean;
    error: string | null;

    fetchMerchantStats: (merchantId: string) => Promise<void>;
    fetchDailyAnalytics: (merchantId: string, days?: number) => Promise<void>;
    fetchListingPerformance: (merchantId: string) => Promise<void>;
    fetchMyListings: (merchantId: string) => Promise<void>;
    updateListing: (id: string, merchantId: string, data: Partial<Listing>) => Promise<string | null>;
    updateListingStatus: (id: string, status: string) => Promise<void>;
    deleteListing: (id: string) => Promise<void>;
    clearMerchantData: () => void;
    /** Reset only the cache flags so the next dashboard open re-fetches fresh data. */
    invalidateCache: () => void;
}

export const useMerchantStore = create<MerchantState>((set, get) => {
    // Subscribe to inventory update events to auto-invalidate cache
    storeEvents.on(STORE_EVENTS.INVENTORY_UPDATED, () => {
        get().invalidateCache();
    });

    storeEvents.on(STORE_EVENTS.BULK_STATUS_CHANGED, () => {
        get().invalidateCache();
    });

    storeEvents.on(STORE_EVENTS.BULK_PRICE_ADJUSTED, () => {
        get().invalidateCache();
    });

    storeEvents.on(STORE_EVENTS.LISTING_CREATED, () => {
        get().invalidateCache();
    });

    storeEvents.on(STORE_EVENTS.USER_SIGNED_OUT, () => {
        get().clearMerchantData();
    });

    return {
        stats: null,
        dailyAnalytics: [],
        listingPerformance: [],
        myListings: [],
        loading: false,
        analyticsLoading: false,
        statsInitialized: false,
        performanceInitialized: false,
        error: null,

        clearMerchantData: () => {
        set({
            stats: null,
            dailyAnalytics: [],
            listingPerformance: [],
            myListings: [],
            loading: false,
            analyticsLoading: false,
            statsInitialized: false,
            performanceInitialized: false,
            error: null,
        });
    },

    invalidateCache: () => {
        // P1-02: Also clear stale stats so re-fetch returns fresh data
        set({
            statsInitialized: false,
            performanceInitialized: false,
            stats: null,
            dailyAnalytics: [],
        });
    },

    fetchMerchantStats: async (merchantId: string) => {
        if (get().statsInitialized) return; // Use cached data — avoids re-fetch on tab switch
        // P1-05: Set flag BEFORE async work to prevent duplicate parallel fetches
        set({ statsInitialized: true });
        try {
            // Listing counts
            const { data: listings } = await supabase
                .from('listings')
                .select('id, status')
                .eq('merchant_id', merchantId);

            const totalActive = listings?.filter(l => l.status === 'ACTIVE').length || 0;
            const totalSold = listings?.filter(l => l.status === 'SOLD').length || 0;

            const thirtyDaysAgo = new Date();
            thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
            const sixtyDaysAgo = new Date();
            sixtyDaysAgo.setDate(sixtyDaysAgo.getDate() - 60);
            const thirtyDaysAgoStr = thirtyDaysAgo.toISOString().split('T')[0];
            const sixtyDaysAgoStr = sixtyDaysAgo.toISOString().split('T')[0];

            // P2-01: Adaptive aggregation cutoff — query the daily table for the
            // latest aggregated date, then fetch raw rows starting from there.
            // This prevents a data visibility gap when the cron hasn't run.
            const { data: maxDateRow } = await supabase
                .from('leads_analytics_daily')
                .select('event_date')
                .eq('merchant_id', merchantId)
                .order('event_date', { ascending: false })
                .limit(1)
                .single();

            let aggregationCutoffStr: string;
            if (maxDateRow?.event_date) {
                // Raw rows from (maxDate+1) onward have NOT been aggregated yet
                const maxDate = new Date(maxDateRow.event_date);
                maxDate.setDate(maxDate.getDate() + 1);
                aggregationCutoffStr = maxDate.toISOString();
            } else {
                // No aggregated data exists — fetch ALL raw rows
                aggregationCutoffStr = sixtyDaysAgo.toISOString();
            }

            // Current period: aggregate table (all dates) + raw table (not yet aggregated)
            const [
                { data: dailyCurrent },
                { data: rawCurrent },
            ] = await Promise.all([
                supabase
                    .from('leads_analytics_daily')
                    .select('action_type, total_events')
                    .eq('merchant_id', merchantId)
                    .gte('event_date', thirtyDaysAgoStr),
                supabase
                    .from('leads_analytics')
                    .select('action_type')
                    .eq('merchant_id', merchantId)
                    .gte('created_at', aggregationCutoffStr),
            ]);

            // Previous period (31–60 days ago): same approach
            const [
                { data: dailyPrev },
                { data: rawPrev },
            ] = await Promise.all([
                supabase
                    .from('leads_analytics_daily')
                    .select('action_type, total_events')
                    .eq('merchant_id', merchantId)
                    .gte('event_date', sixtyDaysAgoStr)
                    .lt('event_date', thirtyDaysAgoStr),
                supabase
                    .from('leads_analytics')
                    .select('action_type')
                    .eq('merchant_id', merchantId)
                    .gte('created_at', sixtyDaysAgo.toISOString())
                    .lt('created_at', aggregationCutoffStr),
            ]);

            const curr = countDailyRows(dailyCurrent || []);
            const currRaw = countRawRows(rawCurrent || []);
            const prev = countDailyRows(dailyPrev || []);
            const prevRaw = countRawRows(rawPrev || []);

            const totalViews = curr.views + currRaw.views;
            const totalWhatsapp = curr.whatsapp + currRaw.whatsapp;
            const totalCalls = curr.calls + currRaw.calls;
            const prevViews = prev.views + prevRaw.views;
            const prevWhatsapp = prev.whatsapp + prevRaw.whatsapp;
            const prevCalls = prev.calls + prevRaw.calls;

            const calcChange = (current: number, previous: number) => {
                if (previous === 0) return current > 0 ? 100 : 0;
                return Math.round(((current - previous) / previous) * 100);
            };

            const totalInteractions = totalWhatsapp + totalCalls;
            const conversionRate = totalViews > 0 ? (totalInteractions / totalViews) * 100 : 0;

            set({
                stats: {
                    total_views: totalViews,
                    total_whatsapp: totalWhatsapp,
                    total_calls: totalCalls,
                    total_active: totalActive,
                    total_sold: totalSold,
                    conversion_rate: Math.round(conversionRate * 10) / 10,
                    views_change: calcChange(totalViews, prevViews),
                    whatsapp_change: calcChange(totalWhatsapp, prevWhatsapp),
                    calls_change: calcChange(totalCalls, prevCalls),
                },
            });
        } catch (err: any) {
            console.error('fetchMerchantStats error:', err);
            // P1-05: Reset flag on failure so a retry is possible
            set({ statsInitialized: false, error: 'فشل تحميل الإحصائيات' });
        }
    },

    fetchDailyAnalytics: async (merchantId: string, days = 30) => {
        set({ analyticsLoading: true });
        try {
            const startDate = new Date();
            startDate.setDate(startDate.getDate() - days);
            const startDateStr = startDate.toISOString().split('T')[0];

            // P2-01: Adaptive aggregation cutoff — use the latest aggregated
            // date to determine where raw data starts, same as fetchMerchantStats.
            const { data: maxDateRow } = await supabase
                .from('leads_analytics_daily')
                .select('event_date')
                .eq('merchant_id', merchantId)
                .order('event_date', { ascending: false })
                .limit(1)
                .single();

            let aggregationCutoffStr: string;
            if (maxDateRow?.event_date) {
                const maxDate = new Date(maxDateRow.event_date);
                maxDate.setDate(maxDate.getDate() + 1);
                aggregationCutoffStr = maxDate.toISOString();
            } else {
                aggregationCutoffStr = startDate.toISOString();
            }

            const [
                { data: dailyData },
                { data: rawData, error: rawErr },
            ] = await Promise.all([
                supabase
                    .from('leads_analytics_daily')
                    .select('action_type, event_date, total_events')
                    .eq('merchant_id', merchantId)
                    .gte('event_date', startDateStr)
                    .order('event_date', { ascending: true }),
                supabase
                    .from('leads_analytics')
                    .select('action_type, created_at')
                    .eq('merchant_id', merchantId)
                    .gte('created_at', aggregationCutoffStr)
                    .order('created_at', { ascending: true })
                    .limit(5000),
            ]);

            if (rawErr) throw rawErr;

            // Initialize all dates in the requested range
            const dailyMap: Record<string, DailyAnalytics> = {};
            for (let i = 0; i < days; i++) {
                const d = new Date();
                d.setDate(d.getDate() - (days - 1 - i));
                const key = d.toISOString().split('T')[0];
                dailyMap[key] = { date: key, views: 0, whatsapp_clicks: 0, call_clicks: 0 };
            }

            // Merge aggregated data (older rows that the cron has already processed)
            (dailyData || []).forEach(row => {
                const key = row.event_date;
                if (!dailyMap[key]) return;
                if (row.action_type === 'VIEW') dailyMap[key].views += row.total_events;
                else if (row.action_type === 'WHATSAPP_CLICK') dailyMap[key].whatsapp_clicks += row.total_events;
                else if (row.action_type === 'CALL_CLICK') dailyMap[key].call_clicks += row.total_events;
            });

            // Merge raw data (recent rows not yet aggregated)
            (rawData || []).forEach(row => {
                const dateKey = new Date(row.created_at).toISOString().split('T')[0];
                if (!dailyMap[dateKey]) return;
                if (row.action_type === 'VIEW') dailyMap[dateKey].views++;
                else if (row.action_type === 'WHATSAPP_CLICK') dailyMap[dateKey].whatsapp_clicks++;
                else if (row.action_type === 'CALL_CLICK') dailyMap[dateKey].call_clicks++;
            });

            set({ dailyAnalytics: Object.values(dailyMap).sort((a, b) => a.date.localeCompare(b.date)) });
        } catch (err: any) {
            console.error('fetchDailyAnalytics error:', err);
            set({ error: 'فشل تحميل بيانات التحليلات' });
        } finally {
            set({ analyticsLoading: false });
        }
    },

    fetchListingPerformance: async (merchantId: string) => {
        if (get().performanceInitialized) return; // Use cached data
        // P1-05: Set flag before async work to prevent duplicate fetches
        set({ performanceInitialized: true });
        try {
            const { data: listings } = await supabase
                .from('listings')
                .select('id, model, brand, images, price, status, created_at')
                .eq('merchant_id', merchantId)
                .order('created_at', { ascending: false });

            if (!listings?.length) {
                set({ listingPerformance: [], performanceInitialized: true });
                return;
            }

            const listingIds = listings.map(l => l.id);

            // P2-01: Adaptive aggregation cutoff — same as fetchMerchantStats
            const { data: maxDateRow2 } = await supabase
                .from('leads_analytics_daily')
                .select('event_date')
                .eq('merchant_id', merchantId)
                .order('event_date', { ascending: false })
                .limit(1)
                .single();

            let perfCutoffStr: string;
            if (maxDateRow2?.event_date) {
                const maxDate = new Date(maxDateRow2.event_date);
                maxDate.setDate(maxDate.getDate() + 1);
                perfCutoffStr = maxDate.toISOString();
            } else {
                perfCutoffStr = new Date(0).toISOString(); // Fetch all raw
            }

            // Fetch from both tables: aggregated (historical) + raw (recent, not yet aggregated)
            const [
                { data: dailyData },
                { data: rawData },
            ] = await Promise.all([
                supabase
                    .from('leads_analytics_daily')
                    .select('listing_id, action_type, total_events')
                    .in('listing_id', listingIds),
                supabase
                    .from('leads_analytics')
                    .select('listing_id, action_type')
                    .in('listing_id', listingIds)
                    .gte('created_at', perfCutoffStr)
                    .limit(5000),
            ]);

            // Aggregate per listing
            const analyticsMap: Record<string, { views: number; whatsapp: number; calls: number }> = {};

            (dailyData || []).forEach(a => {
                if (!a.listing_id) return;
                if (!analyticsMap[a.listing_id]) analyticsMap[a.listing_id] = { views: 0, whatsapp: 0, calls: 0 };
                if (a.action_type === 'VIEW') analyticsMap[a.listing_id].views += a.total_events;
                else if (a.action_type === 'WHATSAPP_CLICK') analyticsMap[a.listing_id].whatsapp += a.total_events;
                else if (a.action_type === 'CALL_CLICK') analyticsMap[a.listing_id].calls += a.total_events;
            });

            (rawData || []).forEach(a => {
                if (!a.listing_id) return;
                if (!analyticsMap[a.listing_id]) analyticsMap[a.listing_id] = { views: 0, whatsapp: 0, calls: 0 };
                if (a.action_type === 'VIEW') analyticsMap[a.listing_id].views++;
                else if (a.action_type === 'WHATSAPP_CLICK') analyticsMap[a.listing_id].whatsapp++;
                else if (a.action_type === 'CALL_CLICK') analyticsMap[a.listing_id].calls++;
            });

            const performance: ListingPerformance[] = listings.map(l => {
                const stats = analyticsMap[l.id] || { views: 0, whatsapp: 0, calls: 0 };
                const totalInteractions = stats.whatsapp + stats.calls;
                const convRate = stats.views > 0 ? (totalInteractions / stats.views) * 100 : 0;
                return {
                    listing_id: l.id,
                    model: l.model,
                    brand: l.brand,
                    images: l.images,
                    price: l.price,
                    status: l.status,
                    views: stats.views,
                    whatsapp_clicks: stats.whatsapp,
                    call_clicks: stats.calls,
                    conversion_rate: Math.round(convRate * 10) / 10,
                    created_at: l.created_at,
                };
            });

            performance.sort((a, b) => b.views - a.views);
            set({ listingPerformance: performance, performanceInitialized: true });
        } catch (err: any) {
            console.error('fetchListingPerformance error:', err);
            // P1-05: Reset flag on failure so a retry is possible
            set({ performanceInitialized: false, error: 'فشل تحميل أداء الإعلانات' });
        }
    },

    fetchMyListings: async (merchantId: string) => {
        set({ loading: true });
        try {
            const { data, error } = await supabase
                .from('listings')
                .select('*')
                .eq('merchant_id', merchantId)
                .order('created_at', { ascending: false });

            if (error) throw error;
            set({ myListings: (data || []) as Listing[] });
        } catch (err: any) {
            console.error('fetchMyListings error:', err);
            set({ error: err.message });
        } finally {
            set({ loading: false });
        }
    },

    updateListing: async (id: string, merchantId: string, data: Partial<Listing>) => {
        try {
            // Optimistic locking: include the known updated_at timestamp so the UPDATE
            // matches 0 rows if another tab/session modified this listing since we loaded it.
            const knownListing = get().myListings.find(l => l.id === id);
            let query = supabase
                .from('listings')
                .update({ ...data, updated_at: new Date().toISOString() })
                .eq('id', id)
                .eq('merchant_id', merchantId);

            if (knownListing?.updated_at) {
                query = query.eq('updated_at', knownListing.updated_at);
            }

            const { data: updatedRows, error } = await query.select('id');
            const count = updatedRows?.length ?? 0;

            if (error) return error.message;
            if (count === 0 && knownListing?.updated_at) {
                return 'تم تعديل هذا الإعلان من مكان آخر. أعد تحميل الصفحة وحاول مرة أخرى';
            }

            set(s => ({
                myListings: s.myListings.map(l =>
                    l.id === id ? { ...l, ...data } : l
                ),
                listingPerformance: s.listingPerformance.map(p =>
                    p.listing_id === id
                        ? { ...p, ...(data.price !== undefined && { price: data.price }), ...(data.status !== undefined && { status: data.status }) }
                        : p
                ),
            }));

            return null;
        } catch (err: any) {
            return err.message;
        }
    },

    updateListingStatus: async (id: string, status: string) => {
        const { error } = await supabase.from('listings').update({ status }).eq('id', id);
        if (error) {
            console.error('updateListingStatus error:', error);
            return;
        }
        set(s => ({
            myListings: s.myListings.map(l =>
                l.id === id ? { ...l, status: status as any } : l
            ),
        }));
    },

    deleteListing: async (id: string) => {
        const { error } = await supabase.from('listings').delete().eq('id', id);
        if (error) {
            console.error('deleteListing error:', error);
            return;
        }
        set(s => ({
            myListings: s.myListings.filter(l => l.id !== id),
            listingPerformance: s.listingPerformance.filter(p => p.listing_id !== id),
        }));
    },
    };
});
