type MarketplaceEventName =
    | 'first_session_started'
    | 'geo_nudge_shown'
    | 'geo_nudge_accepted'
    | 'intent_mode_selected'
    | 'first_detail_opened'
    | 'trust_badge_seen'
    | 'trust_details_expanded'
    | 'contact_after_trust_view';

type EventPayload = Record<string, string | number | boolean | null | undefined>;

type EventEnvelope = {
    event: MarketplaceEventName;
    payload: EventPayload;
    ts: string;
    path: string;
};

const STORAGE_KEY = 'quanta_marketplace_events_v1';

export function trackMarketplaceEvent(
    event: MarketplaceEventName,
    payload: EventPayload = {},
): void {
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
        const next = [...existing, envelope].slice(-300);
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
        // Best-effort instrumentation only.
    }

    window.dispatchEvent(new CustomEvent('quanta:marketplace-event', { detail: envelope }));
}
