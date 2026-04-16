import { create } from 'zustand';
import { supabase } from '@/lib/supabase';
import type { Listing, ListingStatus } from '@/types';
import { useToastStore } from './toastStore';
import { storeEvents, STORE_EVENTS } from './storeEvents';
import { handleStoreError, ERROR_MESSAGES } from './errorHandling';

const INVENTORY_PAGE_SIZE = 20;

let inventoryRequestNonce = 0;

/** Whitelist of fields a merchant is allowed to update via updateSingleField.
 *  Fields like is_promoted, merchant_id, status are excluded to prevent
 *  privilege escalation via browser console (P0-03). */
const ALLOWED_SINGLE_UPDATE_FIELDS: ReadonlySet<string> = new Set([
    'price', 'model', 'description', 'brand', 'ram', 'storage',
    'condition', 'currency', 'listing_state', 'listing_city',
    'images', 'warranty_policy', 'additional_specs',
]);

/**
 * Merchant Operations Store — decoupled from consumer browsing logic.
 * Handles inventory grid, bulk operations, and optimistic updates.
 * Spec reference: Part 6 (State Management Imperatives)
 */

interface MerchantOperationsFilters {
    status: ListingStatus | null;
    search: string;
}

type InventoryStatusCounts = Record<ListingStatus | 'ALL', number>;

interface FetchInventoryOptions {
    reset?: boolean;
}

function sanitizeSearch(input: string): string {
    return input.replace(/[%_\\(),]/g, '').trim().slice(0, 80);
}

function listingMatchesFilters(listing: Listing, filters: MerchantOperationsFilters): boolean {
    if (filters.status && listing.status !== filters.status) return false;
    if (filters.search) {
        const q = filters.search.toLowerCase();
        if (!listing.model.toLowerCase().includes(q)) return false;
    }
    return true;
}

interface MerchantOperationsState {
    inventory: Listing[];
    selectedIds: Set<string>;
    isProcessingBulk: boolean;
    inventoryLoading: boolean;
    inventoryLoadingMore: boolean;
    inventoryInitialized: boolean;
    inventoryHasMore: boolean;
    inventoryTotalCount: number;
    pageSize: number;
    statusCounts: InventoryStatusCounts;
    filters: MerchantOperationsFilters;

    // Fetch
    fetchInventory: (merchantId: string, options?: FetchInventoryOptions) => Promise<void>;
    loadMoreInventory: (merchantId: string) => Promise<void>;
    refreshInventory: (merchantId: string) => Promise<void>;
    fetchStatusCounts: (merchantId: string) => Promise<void>;
    invalidateInventory: () => void;

    // Filters
    setFilters: (filters: Partial<MerchantOperationsFilters>) => void;

    // Selection
    toggleSelection: (id: string) => void;
    selectAll: () => void;
    clearSelection: () => void;
    setSelectedIds: (ids: Set<string>) => void;

    // Mutations with optimistic updates
    executeBulkStatusChange: (merchantId: string, status: ListingStatus) => Promise<void>;
    executePriceAdjustment: (merchantId: string, percentage: number, listingIds?: string[]) => Promise<void>;
    duplicateListingToDraft: (merchantId: string, sourceId: string) => Promise<string>;
    updateSinglePrice: (merchantId: string, listingId: string, newPrice: number) => Promise<void>;
    updateSingleField: (merchantId: string, listingId: string, field: string, value: any) => Promise<void>;

    /** Reset store state (called on sign-out) */
    reset: () => void;
}

export const useMerchantOperationsStore = create<MerchantOperationsState>((set, get) => ({
    inventory: [],
    selectedIds: new Set<string>(),
    isProcessingBulk: false,
    inventoryLoading: false,
    inventoryLoadingMore: false,
    inventoryInitialized: false,
    inventoryHasMore: true,
    inventoryTotalCount: 0,
    pageSize: INVENTORY_PAGE_SIZE,
    statusCounts: {
        ALL: 0,
        ACTIVE: 0,
        SOLD: 0,
        HIDDEN: 0,
        BANNED: 0,
        DRAFT: 0,
        RESERVED: 0,
    },
    filters: { status: null, search: '' },

    fetchInventory: async (merchantId: string, options = {}) => {
        const reset = options.reset ?? false;
        const state = get();

        if (!reset) {
            if (state.inventoryLoadingMore || !state.inventoryHasMore) return;
            set({ inventoryLoadingMore: true });
        } else {
            set({ inventoryLoading: true });
        }

        const requestNonce = ++inventoryRequestNonce;

        try {
            const current = get();
            const offset = reset ? 0 : current.inventory.length;

            let query = supabase
                .from('listings')
                .select('*', { count: reset ? 'exact' : undefined })
                .eq('merchant_id', merchantId)
                .order('created_at', { ascending: false })
                .range(offset, offset + current.pageSize - 1);

            if (current.filters.status) {
                query = query.eq('status', current.filters.status);
            }

            const safeSearch = sanitizeSearch(current.filters.search);
            if (safeSearch) {
                query = query.or(`model.ilike.%${safeSearch}%,description.ilike.%${safeSearch}%`);
            }

            const { data, count, error } = await query;

            if (error) throw error;

            // Ignore stale responses from prior requests (search/filter race)
            if (requestNonce !== inventoryRequestNonce) return;

            const incoming = (data || []) as Listing[];
            const merged = reset
                ? incoming
                : [...current.inventory, ...incoming.filter(next => !current.inventory.some(prev => prev.id === next.id))];

            const totalCount = reset
                ? (count ?? incoming.length)
                : Math.max(current.inventoryTotalCount, merged.length);

            const hasMore = merged.length < totalCount && incoming.length === current.pageSize;

            set({
                inventory: merged,
                inventoryInitialized: true,
                inventoryTotalCount: totalCount,
                inventoryHasMore: hasMore,
            });

            if (reset) {
                get().fetchStatusCounts(merchantId);
            }
        } catch (err: any) {
            handleStoreError(err, {
                fallbackMessage: ERROR_MESSAGES.INVENTORY_FETCH_FAILED,
                context: 'fetchInventory'
            });
        } finally {
            if (requestNonce === inventoryRequestNonce) {
                set({ inventoryLoading: false, inventoryLoadingMore: false });
            }
        }
    },

    loadMoreInventory: async (merchantId: string) => {
        await get().fetchInventory(merchantId, { reset: false });
    },

    refreshInventory: async (merchantId: string) => {
        await get().fetchInventory(merchantId, { reset: true });
    },

    fetchStatusCounts: async (merchantId: string) => {
        try {
            const statuses: ListingStatus[] = ['ACTIVE', 'SOLD', 'HIDDEN', 'BANNED', 'DRAFT', 'RESERVED'];

            const countPromises = statuses.map(status =>
                supabase
                    .from('listings')
                    .select('id', { count: 'exact', head: true })
                    .eq('merchant_id', merchantId)
                    .eq('status', status)
            );

            const allPromise = supabase
                .from('listings')
                .select('id', { count: 'exact', head: true })
                .eq('merchant_id', merchantId);

            const [allRes, ...statusRes] = await Promise.all([allPromise, ...countPromises]);

            const nextCounts: InventoryStatusCounts = {
                ALL: allRes.count || 0,
                ACTIVE: statusRes[0]?.count || 0,
                SOLD: statusRes[1]?.count || 0,
                HIDDEN: statusRes[2]?.count || 0,
                BANNED: statusRes[3]?.count || 0,
                DRAFT: statusRes[4]?.count || 0,
                RESERVED: statusRes[5]?.count || 0,
            };

            set({ statusCounts: nextCounts });
        } catch (err) {
            console.error('[fetchStatusCounts] failed', err);
        }
    },

    invalidateInventory: () => set({
        inventoryInitialized: false,
        inventoryHasMore: true,
        inventoryTotalCount: 0,
        inventory: [],
    }),

    setFilters: (partial) => set(s => {
        const nextFilters = { ...s.filters, ...partial };
        const changed = nextFilters.search !== s.filters.search || nextFilters.status !== s.filters.status;

        if (!changed) return { filters: nextFilters };

        return {
            filters: nextFilters,
            inventoryInitialized: false,
            inventoryHasMore: true,
            inventoryTotalCount: 0,
            inventory: [],
            selectedIds: new Set<string>(),
        };
    }),

    toggleSelection: (id) => set(s => {
        const next = new Set(s.selectedIds);
        if (next.has(id)) next.delete(id); else next.add(id);
        return { selectedIds: next };
    }),

    selectAll: () => set(s => ({
        selectedIds: new Set(s.inventory.map(l => l.id)),
    })),

    clearSelection: () => set({ selectedIds: new Set<string>() }),

    setSelectedIds: (ids) => set({ selectedIds: ids }),

    // ── Bulk Status Change ─────────────────────────────────────────
    // Spec: Part 2.4  |  Uses RPC bulk_status_change
    executeBulkStatusChange: async (merchantId, status) => {
        const { selectedIds, inventory, statusCounts } = get();
        if (selectedIds.size === 0) return;

        const ids = Array.from(selectedIds);
        const snapshot = [...inventory];
        const statusSnapshot = { ...statusCounts };
        const selectionSnapshot = new Set(selectedIds); // P2-02: save selection for rollback

        // Optimistic update
        set({
            isProcessingBulk: true,
            inventory: inventory.map(l =>
                selectedIds.has(l.id) ? { ...l, status } : l
            ),
            selectedIds: new Set<string>(),
        });

        try {
            const { error } = await supabase.rpc('bulk_status_change', {
                p_merchant_id: merchantId,
                p_listing_ids: ids,
                p_new_status: status,
            });
            if (error) throw error;
            useToastStore.getState().show(`تم تحديث ${ids.length} إعلان`, 'success');
            get().fetchStatusCounts(merchantId);
            // Emit event instead of direct store call (decoupled architecture)
            storeEvents.emit(STORE_EVENTS.BULK_STATUS_CHANGED, { ids, status });
        } catch (err: any) {
            // Revert on failure — restore both inventory AND selection (P2-02)
            set({ inventory: snapshot, selectedIds: selectionSnapshot, statusCounts: statusSnapshot });
            handleStoreError(err, {
                fallbackMessage: ERROR_MESSAGES.STATUS_UPDATE_FAILED,
                context: 'executeBulkStatusChange'
            });
        } finally {
            set({ isProcessingBulk: false });
        }
    },

    // ── Bulk Price Adjustment ──────────────────────────────────────
    // Spec: Part 2.3  |  Uses RPC bulk_adjust_prices with ±20% guard
    executePriceAdjustment: async (merchantId, percentage, listingIds) => {
        const { selectedIds, inventory } = get();
        const ids = listingIds || Array.from(selectedIds);
        if (ids.length === 0) return;

        const snapshot = [...inventory];
        const factor = 1 + percentage / 100;

        // Optimistic update
        set({
            isProcessingBulk: true,
            inventory: inventory.map(l =>
                ids.includes(l.id)
                    ? { ...l, price: Math.round(l.price * factor * 100) / 100 }
                    : l
            ),
        });

        try {
            const { data, error } = await supabase.rpc('bulk_adjust_prices', {
                p_merchant_id: merchantId,
                p_listing_ids: ids,
                p_percentage_change: percentage,
            });
            if (error) throw error;
            useToastStore.getState().show(`تم تعديل أسعار ${data} إعلان`, 'success');
            // Emit event instead of direct store call (decoupled architecture)
            storeEvents.emit(STORE_EVENTS.BULK_PRICE_ADJUSTED, { ids, percentage });
        } catch (err: any) {
            set({ inventory: snapshot });
            handleStoreError(err, {
                fallbackMessage: ERROR_MESSAGES.PRICE_UPDATE_FAILED,
                context: 'executePriceAdjustment'
            });
        } finally {
            set({ isProcessingBulk: false });
        }
    },

    // ── Smart Duplication ──────────────────────────────────────────
    // Spec: Part 2.2  |  Strip images, condition, id, timestamps. Force DRAFT.
    duplicateListingToDraft: async (merchantId, sourceId) => {
        const { inventory, filters, statusCounts } = get();
        const source = inventory.find(l => l.id === sourceId);
        if (!source) throw new Error('Listing not found');

        const clone: Partial<Listing> = {
            merchant_id: merchantId,
            brand: source.brand,
            model: source.model,
            ram: source.ram,
            storage: source.storage,
            condition: null,      // CRUCIAL: strip condition
            price: source.price,
            currency: source.currency,
            description: source.description,
            additional_specs: source.additional_specs || {},
            images: [],           // CRUCIAL: strip images (prevent fraud)
            status: 'DRAFT' as ListingStatus,
            is_promoted: false,
            promoted_until: null,
            listing_state: source.listing_state,
            listing_city: source.listing_city,
        };

        try {
            const { data, error } = await supabase
                .from('listings')
                .insert(clone)
                .select('*')
                .single();

            if (error) throw error;
            const newListing = data as Listing;

            // Add to current page only if it matches active server filters.
            if (listingMatchesFilters(newListing, filters)) {
                set(s => ({ inventory: [newListing, ...s.inventory] }));
            }

            set({
                inventoryTotalCount: get().inventoryTotalCount + 1,
                statusCounts: {
                    ...statusCounts,
                    ALL: statusCounts.ALL + 1,
                    DRAFT: statusCounts.DRAFT + 1,
                },
            });
            useToastStore.getState().show('تم استنساخ الإعلان كمسودة', 'success');
            // Emit event for other stores to react
            storeEvents.emit(STORE_EVENTS.LISTING_CREATED, { listingId: newListing.id });
            return newListing.id;
        } catch (err: any) {
            handleStoreError(err, {
                fallbackMessage: ERROR_MESSAGES.LISTING_CLONE_FAILED,
                context: 'duplicateListingToDraft'
            });
            throw err;
        }
    },

    // ── Single Price Edit (Inline) ─────────────────────────────────
    // Spec: Part 2.1  |  Optimistic + background PATCH
    updateSinglePrice: async (merchantId, listingId, newPrice) => {
        const { inventory } = get();
        const snapshot = [...inventory];

        // Optimistic
        set({
            inventory: inventory.map(l =>
                l.id === listingId ? { ...l, price: newPrice } : l
            ),
        });

        try {
            const { error } = await supabase
                .from('listings')
                .update({ price: newPrice, updated_at: new Date().toISOString() })
                .eq('id', listingId)
                .eq('merchant_id', merchantId);

            if (error) throw error;
            // Emit event for analytics invalidation
            storeEvents.emit(STORE_EVENTS.INVENTORY_UPDATED, { listingId, field: 'price', value: newPrice });
        } catch (err: any) {
            set({ inventory: snapshot });
            handleStoreError(err, {
                fallbackMessage: ERROR_MESSAGES.PRICE_INLINE_UPDATE_FAILED,
                context: 'updateSinglePrice'
            });
        }
    },

    // ── Single Field Update ────────────────────────────────────────
    // P0-03: Whitelist validation prevents arbitrary field updates
    updateSingleField: async (merchantId, listingId, field, value) => {
        // P0-03: Reject fields not in the whitelist
        if (!ALLOWED_SINGLE_UPDATE_FIELDS.has(field)) {
            useToastStore.getState().show(`الحقل '${field}' غير مسموح بتعديله`, 'error');
            console.error(`[security] updateSingleField blocked disallowed field: '${field}'`);
            return;
        }

        const { inventory } = get();
        const snapshot = [...inventory];

        // Optimistic
        set({
            inventory: inventory.map(l =>
                l.id === listingId ? { ...l, [field]: value } : l
            ),
        });

        try {
            const { error } = await supabase
                .from('listings')
                .update({ [field]: value, updated_at: new Date().toISOString() })
                .eq('id', listingId)
                .eq('merchant_id', merchantId);

            if (error) throw error;
            // Emit event for analytics invalidation
            storeEvents.emit(STORE_EVENTS.INVENTORY_UPDATED, { listingId, field, value });
        } catch (err: any) {
            set({ inventory: snapshot });
            handleStoreError(err, {
                fallbackMessage: ERROR_MESSAGES.FIELD_UPDATE_FAILED,
                context: 'updateSingleField'
            });
        }
    },

    // Reset store state (sign-out cleanup)
    reset: () => set({
        inventory: [],
        selectedIds: new Set<string>(),
        isProcessingBulk: false,
        inventoryLoading: false,
        inventoryLoadingMore: false,
        inventoryInitialized: false,
        inventoryHasMore: true,
        inventoryTotalCount: 0,
        pageSize: INVENTORY_PAGE_SIZE,
        statusCounts: {
            ALL: 0,
            ACTIVE: 0,
            SOLD: 0,
            HIDDEN: 0,
            BANNED: 0,
            DRAFT: 0,
            RESERVED: 0,
        },
        filters: { status: null, search: '' },
    }),
}));
