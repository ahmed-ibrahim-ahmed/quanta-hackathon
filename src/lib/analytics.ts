import { supabase } from './supabase';
import type { LeadActionType } from '@/types';
import { getVisitorId } from './utils';

/**
 * Session-scoped deduplication set.
 * Key format: "{visitorId}:{listingId}:{actionType}"
 *
 * VIEW events: fire once per listing per session.
 * WHATSAPP_CLICK / CALL_CLICK: fire once per listing per session.
 * FAVORITE: now tracked server-side in leads_analytics AND user_favorites.
 */
const DEDUP_KEY = 'quanta_tracked_leads';

function getTrackedSet(): Set<string> {
    try {
        const raw = sessionStorage.getItem(DEDUP_KEY);
        return new Set(raw ? JSON.parse(raw) : []);
    } catch {
        return new Set();
    }
}

function markTracked(key: string): void {
    try {
        const set = getTrackedSet();
        set.add(key);
        const capped = Array.from(set).slice(-500);
        sessionStorage.setItem(DEDUP_KEY, JSON.stringify(capped));
    } catch {
        // sessionStorage full or unavailable
    }
}

export async function trackLead(
    listingId: string,
    merchantId: string,
    actionType: LeadActionType,
): Promise<void> {
    // FAVORITE is now tracked server-side in leads_analytics
    // (the actual user_favorites toggle is handled by favoritesStore)
    const visitorId = getVisitorId();
    const dedupKey = `${visitorId}:${listingId}:${actionType}`;

    if (getTrackedSet().has(dedupKey)) return;

    // P3-03: Skip tracking if the current user is the merchant who owns the listing.
    // This prevents merchants from inflating their own analytics by viewing their listings.
    try {
        const { data: { user } } = await supabase.auth.getUser();
        if (user && user.id === merchantId) return;
    } catch {
        // If auth check fails, proceed with tracking (better to track than miss)
    }

    try {
        const { error } = await supabase.from('leads_analytics').insert({
            listing_id: listingId,
            merchant_id: merchantId,
            action_type: actionType,
            visitor_id: visitorId,
        });
        if (!error) markTracked(dedupKey);
    } catch (err) {
        console.warn('Failed to track lead:', err);
    }
}
