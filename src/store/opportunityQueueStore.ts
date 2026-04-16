import { create } from 'zustand';
import { supabase } from '@/lib/supabase';
import { useToastStore } from './toastStore';
import { useMerchantOperationsStore } from './useMerchantOperationsStore';
import { useMerchantStore } from './merchantStore';
import { storeEvents, STORE_EVENTS } from './storeEvents';
import type { OpportunityQueueItem } from '@/types';

const DEFAULT_OFFLINE_ERROR = 'أنت غير متصل بالإنترنت حالياً. سيتم التحديث تلقائياً عند عودة الاتصال.';

interface OpportunityQueueState {
    opportunities: OpportunityQueueItem[];
    loading: boolean;
    syncing: boolean;
    online: boolean;
    error: string | null;
    lastFetchedAt: string | null;
    pendingById: Record<string, boolean>;

    setOnlineStatus: (online: boolean) => void;
    fetchOpportunityQueue: (merchantId: string, limit?: number) => Promise<void>;
    dismissOpportunity: (merchantId: string, opportunity: OpportunityQueueItem) => Promise<void>;
    applyQuickPriceCut: (merchantId: string, opportunity: OpportunityQueueItem, percentage?: number) => Promise<void>;
    clear: () => void;
}

function roundPrice(value: number): number {
    return Math.round(value * 100) / 100;
}

export const useOpportunityQueueStore = create<OpportunityQueueState>((set, get) => ({
    opportunities: [],
    loading: false,
    syncing: false,
    online: typeof navigator !== 'undefined' ? navigator.onLine : true,
    error: null,
    lastFetchedAt: null,
    pendingById: {},

    setOnlineStatus: (online) => {
        set({ online, error: online ? null : DEFAULT_OFFLINE_ERROR });
    },

    fetchOpportunityQueue: async (merchantId: string, limit = 10) => {
        if (!get().online) {
            set({ error: DEFAULT_OFFLINE_ERROR });
            return;
        }

        set({ loading: true, error: null });
        try {
            const { data, error } = await supabase.rpc('get_merchant_opportunity_queue', {
                p_merchant_id: merchantId,
                p_limit: limit,
            });

            if (error) throw error;

            set({
                opportunities: (data || []) as OpportunityQueueItem[],
                lastFetchedAt: new Date().toISOString(),
            });
        } catch (err: any) {
            console.error('fetchOpportunityQueue error:', err);
            set({ error: err?.message || 'فشل تحميل قائمة الفرص' });
        } finally {
            set({ loading: false });
        }
    },

    dismissOpportunity: async (merchantId, opportunity) => {
        const showToast = useToastStore.getState().show;
        const snapshot = get().opportunities;

        set(s => ({
            opportunities: s.opportunities.filter(o => o.opportunity_id !== opportunity.opportunity_id),
            pendingById: { ...s.pendingById, [opportunity.opportunity_id]: true },
        }));

        try {
            const { error } = await supabase.rpc('record_opportunity_action', {
                p_merchant_id: merchantId,
                p_opportunity_id: opportunity.opportunity_id,
                p_listing_id: opportunity.listing_id,
                p_opportunity_type: opportunity.opportunity_type,
                p_action_type: 'DISMISSED',
                p_payload: { source: 'opportunity_queue' },
            });

            if (error) throw error;
        } catch (err: any) {
            console.error('dismissOpportunity error:', err);
            set({ opportunities: snapshot });
            showToast(err?.message || 'تعذر حفظ الإجراء، تمت استعادة البيانات', 'error');
        } finally {
            set(s => ({
                pendingById: { ...s.pendingById, [opportunity.opportunity_id]: false },
            }));
        }
    },

    applyQuickPriceCut: async (merchantId, opportunity, percentage = 5) => {
        const showToast = useToastStore.getState().show;

        if (!opportunity.listing_id || !opportunity.current_price || opportunity.current_price <= 0) {
            showToast('لا يمكن تنفيذ تعديل السعر لهذا الإعلان', 'error');
            return;
        }

        const safePct = Math.max(1, Math.min(20, percentage));
        const nextPrice = roundPrice(Number(opportunity.current_price) * (1 - safePct / 100));

        const snapshotOpportunities = get().opportunities;
        const snapshotInventory = useMerchantOperationsStore.getState().inventory;
        const snapshotPerformance = useMerchantStore.getState().listingPerformance;

        // Optimistic UI update across queue + inventory + performance
        set(s => ({
            opportunities: s.opportunities.filter(o => o.opportunity_id !== opportunity.opportunity_id),
            pendingById: { ...s.pendingById, [opportunity.opportunity_id]: true },
            syncing: true,
        }));

        useMerchantOperationsStore.setState(state => ({
            inventory: state.inventory.map(item =>
                item.id === opportunity.listing_id ? { ...item, price: nextPrice } : item
            ),
        }));

        useMerchantStore.setState(state => ({
            listingPerformance: state.listingPerformance.map(item =>
                item.listing_id === opportunity.listing_id ? { ...item, price: nextPrice } : item
            ),
        }));

        try {
            const { error } = await supabase.rpc('apply_opportunity_price_update', {
                p_merchant_id: merchantId,
                p_listing_id: opportunity.listing_id,
                p_new_price: nextPrice,
                p_opportunity_id: opportunity.opportunity_id,
                p_opportunity_type: opportunity.opportunity_type,
            });

            if (error) throw error;

            storeEvents.emit(STORE_EVENTS.INVENTORY_UPDATED, {
                listingId: opportunity.listing_id,
                field: 'price',
                value: nextPrice,
                source: 'opportunity_queue',
            });

            // Silent background refresh to keep queue ordering fresh
            get().fetchOpportunityQueue(merchantId, 10);
            showToast('تم تطبيق التوصية وتحديث السعر بنجاح', 'success');
        } catch (err: any) {
            console.error('applyQuickPriceCut error:', err);

            // Rollback everything if sync fails
            set({ opportunities: snapshotOpportunities });
            useMerchantOperationsStore.setState({ inventory: snapshotInventory });
            useMerchantStore.setState({ listingPerformance: snapshotPerformance });

            showToast(err?.message || 'فشل تحديث السعر. تم التراجع عن التعديل', 'error');
        } finally {
            set(s => ({
                syncing: false,
                pendingById: { ...s.pendingById, [opportunity.opportunity_id]: false },
            }));
        }
    },

    clear: () => set({
        opportunities: [],
        loading: false,
        syncing: false,
        error: null,
        lastFetchedAt: null,
        pendingById: {},
    }),
}));
