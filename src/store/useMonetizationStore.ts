import { create } from 'zustand';
import { supabase } from '@/lib/supabase';
import { uploadVerificationDocumentToCloudinary } from '@/lib/cloudinary';
import { useToastStore } from './toastStore';
import type {
    BillingLedgerEntry,
    BillingStatus,
    BillingTransactionType,
    MerchantMissedValue,
    MerchantTrustSnapshot,
    VerificationTimelineEvent,
} from '@/types';

interface PurchaseInput {
    transactionType: BillingTransactionType;
    amount: number;
    bankakTransactionId: string;
    receiptImageUrl?: string | null;
    isVerifiedMerchant?: boolean;
}

interface MonetizationState {
    merchantId: string | null;
    windowDays: number;

    billingEntries: BillingLedgerEntry[];
    trustSnapshot: MerchantTrustSnapshot | null;
    verificationTimeline: VerificationTimelineEvent[];
    missedValue: MerchantMissedValue | null;

    loading: boolean;
    billingLoading: boolean;
    trustLoading: boolean;
    missedValueLoading: boolean;
    verificationSubmitting: boolean;
    purchaseSubmitting: boolean;
    error: string | null;

    bootstrap: (merchantId: string, windowDays?: number) => Promise<void>;
    refreshBilling: (merchantId: string) => Promise<void>;
    refreshTrustSnapshot: (merchantId: string) => Promise<void>;
    refreshVerificationTimeline: (merchantId: string) => Promise<void>;
    refreshMissedValue: (merchantId: string, windowDays?: number) => Promise<void>;

    submitVerificationFromUrl: (
        merchantId: string,
        documentUrl: string,
        cloudinaryFolder?: string | null,
        payload?: Record<string, any>,
    ) => Promise<boolean>;
    submitVerificationFromFile: (
        merchantId: string,
        file: File,
        payload?: Record<string, any>,
    ) => Promise<boolean>;

    submitPurchase: (merchantId: string, input: PurchaseInput) => Promise<boolean>;

    clear: () => void;
}

function normalizeError(err: any, fallback: string): string {
    const msg = err?.message || err?.error_description || err?.details;
    return typeof msg === 'string' && msg.trim().length > 0 ? msg : fallback;
}

function extractCloudinaryFolder(url: string): string | null {
    const marker = '/merchant-verifications/';
    const idx = url.indexOf(marker);
    if (idx === -1) return null;

    const tail = url.slice(idx + 1); // remove first '/'
    const segments = tail.split('/').filter(Boolean);
    if (segments.length < 2) return null;

    // Remove trailing file name
    const folderSegments = segments.slice(0, -1);
    return folderSegments.join('/');
}

const INITIAL_STATE = {
    merchantId: null,
    windowDays: 30,

    billingEntries: [] as BillingLedgerEntry[],
    trustSnapshot: null as MerchantTrustSnapshot | null,
    verificationTimeline: [] as VerificationTimelineEvent[],
    missedValue: null as MerchantMissedValue | null,

    loading: false,
    billingLoading: false,
    trustLoading: false,
    missedValueLoading: false,
    verificationSubmitting: false,
    purchaseSubmitting: false,
    error: null as string | null,
};

export const useMonetizationStore = create<MonetizationState>((set, get) => ({
    ...INITIAL_STATE,

    bootstrap: async (merchantId, windowDays = 30) => {
        if (!merchantId) return;

        const current = get();
        if (current.merchantId && current.merchantId !== merchantId) {
            get().clear();
        }

        set({ loading: true, merchantId, windowDays, error: null });

        await Promise.all([
            get().refreshBilling(merchantId),
            get().refreshTrustSnapshot(merchantId),
            get().refreshVerificationTimeline(merchantId),
            get().refreshMissedValue(merchantId, windowDays),
        ]);

        set({ loading: false });
    },

    refreshBilling: async (merchantId) => {
        set({ billingLoading: true, error: null });
        try {
            const { data, error } = await supabase
                .from('billing_ledger')
                .select('*')
                .eq('merchant_id', merchantId)
                .order('created_at', { ascending: false });

            if (error) throw error;
            set({ billingEntries: (data || []) as BillingLedgerEntry[] });
        } catch (err: any) {
            set({ error: normalizeError(err, 'فشل تحميل سجل المدفوعات') });
        } finally {
            set({ billingLoading: false });
        }
    },

    refreshTrustSnapshot: async (merchantId) => {
        set({ trustLoading: true, error: null });
        try {
            const { data, error } = await supabase.rpc('get_merchant_trust_snapshot', {
                p_merchant_id: merchantId,
            });

            if (error) throw error;
            const row = Array.isArray(data) ? data[0] : null;
            set({ trustSnapshot: (row || null) as MerchantTrustSnapshot | null });
        } catch (err: any) {
            set({ error: normalizeError(err, 'فشل تحميل حالة التوثيق') });
        } finally {
            set({ trustLoading: false });
        }
    },

    refreshVerificationTimeline: async (merchantId) => {
        try {
            const { data, error } = await supabase.rpc('get_merchant_verification_timeline', {
                p_merchant_id: merchantId,
                p_limit: 20,
            });

            if (error) throw error;
            set({ verificationTimeline: (data || []) as VerificationTimelineEvent[] });
        } catch (err: any) {
            set({ error: normalizeError(err, 'فشل تحميل سجل التوثيق') });
        }
    },

    refreshMissedValue: async (merchantId, windowDays = get().windowDays) => {
        set({ missedValueLoading: true, error: null, windowDays });
        try {
            const { data, error } = await supabase.rpc('calculate_merchant_missed_value', {
                p_merchant_id: merchantId,
                p_window_days: windowDays,
            });

            if (error) throw error;
            const row = Array.isArray(data) ? data[0] : null;
            set({ missedValue: (row || null) as MerchantMissedValue | null });
        } catch (err: any) {
            set({ error: normalizeError(err, 'فشل تحميل تحليل القيمة المفقودة') });
        } finally {
            set({ missedValueLoading: false });
        }
    },

    submitVerificationFromUrl: async (merchantId, documentUrl, cloudinaryFolder, payload = {}) => {
        const showToast = useToastStore.getState().show;

        if (!documentUrl.trim()) {
            showToast('رابط مستند التوثيق مطلوب', 'error');
            return false;
        }

        set({ verificationSubmitting: true, error: null });
        try {
            const { error } = await supabase.rpc('submit_merchant_verification', {
                p_merchant_id: merchantId,
                p_document_url: documentUrl.trim(),
                p_cloudinary_folder: cloudinaryFolder || null,
                p_submission_payload: payload,
            });

            if (error) throw error;

            showToast('تم إرسال طلب التوثيق بنجاح', 'success');

            await Promise.all([
                get().refreshTrustSnapshot(merchantId),
                get().refreshVerificationTimeline(merchantId),
            ]);

            return true;
        } catch (err: any) {
            const msg = normalizeError(err, 'فشل إرسال طلب التوثيق');
            set({ error: msg });
            showToast(msg, 'error');
            return false;
        } finally {
            set({ verificationSubmitting: false });
        }
    },

    submitVerificationFromFile: async (merchantId, file, payload = {}) => {
        const showToast = useToastStore.getState().show;

        set({ verificationSubmitting: true, error: null });
        try {
            const documentUrl = await uploadVerificationDocumentToCloudinary(file);
            const folder = extractCloudinaryFolder(documentUrl);

            const ok = await get().submitVerificationFromUrl(
                merchantId,
                documentUrl,
                folder,
                payload,
            );

            return ok;
        } catch (err: any) {
            const msg = normalizeError(err, 'فشل رفع مستند التوثيق');
            set({ error: msg });
            showToast(msg, 'error');
            return false;
        } finally {
            set({ verificationSubmitting: false });
        }
    },

    submitPurchase: async (merchantId, input) => {
        const showToast = useToastStore.getState().show;

        set({ purchaseSubmitting: true, error: null });
        try {
            const { data, error } = await supabase
                .from('billing_ledger')
                .insert({
                    merchant_id: merchantId,
                    transaction_type: input.transactionType,
                    amount: input.amount,
                    bankak_transaction_id: input.bankakTransactionId.trim(),
                    receipt_image_url: input.receiptImageUrl?.trim() || null,
                    status: (input.isVerifiedMerchant ? 'PENDING_AUDIT' : 'PENDING') as BillingStatus,
                })
                .select('*')
                .single();

            if (error) throw error;

            set(s => ({
                billingEntries: data ? [data as BillingLedgerEntry, ...s.billingEntries] : s.billingEntries,
            }));

            showToast('تم إرسال طلب الدفع بنجاح', 'success');

            await Promise.all([
                get().refreshBilling(merchantId),
                get().refreshTrustSnapshot(merchantId),
            ]);

            return true;
        } catch (err: any) {
            const msg = normalizeError(err, 'فشل في إرسال طلب الدفع');
            set({ error: msg });
            showToast(msg, 'error');
            return false;
        } finally {
            set({ purchaseSubmitting: false });
        }
    },

    clear: () => set({ ...INITIAL_STATE }),
}));
