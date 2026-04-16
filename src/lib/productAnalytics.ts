import { supabase } from './supabase';

type DashboardEventName =
    | 'dashboard_opened'
    | 'dashboard_tab_viewed'
    | 'insight_clicked'
    | 'recommendation_applied';

type EventPayload = Record<string, string | number | boolean | null | undefined>;

const STORAGE_KEY = 'quanta_product_events_v1';

type EventEnvelope = {
    event: DashboardEventName;
    payload: EventPayload;
    ts: string;
    path: string;
};

export function trackDashboardEvent(event: DashboardEventName, payload: EventPayload = {}): void {
    if (typeof window === 'undefined') return;

    const envelope: EventEnvelope = {
        event,
        payload,
        ts: new Date().toISOString(),
        path: window.location.pathname + window.location.search,
    };

    try {
        const existingRaw = window.localStorage.getItem(STORAGE_KEY);
        const existing = existingRaw ? JSON.parse(existingRaw) : [];
        const next = [...existing, envelope].slice(-200);
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
        // Best-effort instrumentation only.
    }

    window.dispatchEvent(new CustomEvent('quanta:product-event', { detail: envelope }));
}

function readQueuedEvents(): EventEnvelope[] {
    if (typeof window === 'undefined') return [];
    try {
        const raw = window.localStorage.getItem(STORAGE_KEY);
        if (!raw) return [];
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
}

export async function flushDashboardEvents(merchantId: string): Promise<number> {
    if (typeof window === 'undefined') return 0;

    const queued = readQueuedEvents();
    if (queued.length === 0) return 0;

    try {
        const { data, error } = await supabase.rpc('ingest_dashboard_events', {
            p_merchant_id: merchantId,
            p_events: queued,
        });

        if (error) throw error;

        window.localStorage.removeItem(STORAGE_KEY);
        return typeof data === 'number' ? data : queued.length;
    } catch (err) {
        console.warn('[productAnalytics] flush failed, will retry later', err);
        return 0;
    }
}
