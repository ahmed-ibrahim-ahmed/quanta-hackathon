import { create } from 'zustand';
import { supabase } from '@/lib/supabase';
import type { Profile } from '@/types';
import { useMerchantStore } from './merchantStore';
import { useMerchantOperationsStore } from './useMerchantOperationsStore';
import { useOpportunityQueueStore } from './opportunityQueueStore';
import { useMonetizationStore } from './useMonetizationStore';
import { storeEvents, STORE_EVENTS } from './storeEvents';
import { useListingsStore } from './listingsStore';

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> {
    return Promise.race([
        promise,
        new Promise<T>((_, reject) => {
            setTimeout(() => reject(new Error(message)), timeoutMs);
        }),
    ]);
}

interface AuthState {
    user: Profile | null;
    supabaseUserId: string | null;
    loading: boolean;
    initialized: boolean;
    showAuthModal: boolean;
    pendingAction: (() => void) | null;
    profileError: 'account_broken' | null;
    /** Unsubscribe handle from supabase.auth.onAuthStateChange */
    _authCleanup: (() => void) | null;

    initialize: () => Promise<void>;
    signInWithGoogle: () => Promise<string | null>;
    signOut: () => Promise<void>;
    requireAuth: (action: () => void) => void;
    closeAuthModal: () => void;
    executePendingAction: () => void;
    fetchProfile: (userId: string) => Promise<void>;
    updateProfile: (updates: Partial<Profile>) => Promise<string | null>;
    ensureMerchantRole: () => Promise<boolean>;
}

export const useAuthStore = create<AuthState>((set, get) => ({
    user: null,
    supabaseUserId: null,
    loading: false,
    initialized: false,
    showAuthModal: false,
    pendingAction: null,
    profileError: null,
    _authCleanup: null,

    initialize: async () => {
        // Guard against double-initialization (React StrictMode, etc.).
        // Unsubscribe any existing listener before creating a new one.
        const existing = get()._authCleanup;
        if (existing) existing();

        try {
            const { data: { session } } = await supabase.auth.getSession();
            if (session?.user) {
                set({ supabaseUserId: session.user.id });
                await get().fetchProfile(session.user.id);
            }
        } catch (err) {
            console.error('Auth init error:', err);
        } finally {
            set({ initialized: true });
        }

        // Listen for auth changes — store the subscription so we can clean up
        const { data: { subscription } } = supabase.auth.onAuthStateChange(async (event, session) => {
            if (event === 'SIGNED_IN' && session?.user) {
                set({ supabaseUserId: session.user.id });
                await get().fetchProfile(session.user.id);
                get().executePendingAction();
            } else if (event === 'SIGNED_OUT') {
                useMerchantStore.getState().clearMerchantData();
                useMerchantOperationsStore.getState().reset(); // P1-02
                useOpportunityQueueStore.getState().clear();
                useMonetizationStore.getState().clear();
                set({ user: null, supabaseUserId: null, profileError: null });
                // Emit sign-out event for other stores
                storeEvents.emit(STORE_EVENTS.USER_SIGNED_OUT);
            }
        });

        set({ _authCleanup: () => subscription.unsubscribe() });
    },

    fetchProfile: async (userId: string) => {
        // Retry with exponential backoff — the DB trigger that creates
        // the profile may not have completed by the time we query.
        let retries = 0;
        const maxRetries = 6;
        while (retries < maxRetries) {
            const { data, error } = await supabase
                .from('profiles')
                .select('*')
                .eq('id', userId)
                .single();

            if (data) {
                const profile = data as Profile;
                set({ user: profile });

                const { geoPreference, setGeoPreference } = useListingsStore.getState();
                const profileState = profile.state || '';
                const profileCity = profile.city_locality || '';

                if (profileState || profileCity) {
                    setGeoPreference({
                        state: profileState,
                        city: profileCity,
                        source: 'profile',
                        lastUpdatedAt: new Date().toISOString(),
                    });
                    return;
                }

                // Guest -> account sync (only when profile location is empty).
                // We intentionally do not overwrite existing account location.
                if (geoPreference.state || geoPreference.city) {
                    const syncPayload = {
                        state: geoPreference.state || null,
                        city_locality: geoPreference.city || null,
                    };

                    const { error: syncError } = await supabase
                        .from('profiles')
                        .update(syncPayload)
                        .eq('id', userId);

                    if (!syncError) {
                        set((s) => ({
                            user: s.user ? { ...s.user, ...syncPayload } : s.user,
                        }));
                        setGeoPreference({
                            state: geoPreference.state,
                            city: geoPreference.city,
                            source: 'profile',
                            lastUpdatedAt: new Date().toISOString(),
                        });
                    }
                }

                return;
            }

            // If the error is "not found" style, retry; otherwise break
            if (error && !error.message.includes('rows') && retries > 1) {
                console.error('fetchProfile error:', error);
                break;
            }

            retries++;
            // Exponential backoff: 200ms, 400ms, 800ms, 1600ms, 3200ms, 6400ms
            await new Promise(r => setTimeout(r, 200 * Math.pow(2, retries - 1)));
        }
        console.error('Profile not found after retries for user:', userId);
        // Surface an explicit error state so the UI can show a recovery message
        // instead of trapping the user in a silent broken state.
        set({ profileError: 'account_broken' });
    },

    signInWithGoogle: async () => {
        set({ loading: true });
        const { error } = await supabase.auth.signInWithOAuth({
            provider: 'google',
            options: {
                redirectTo: `${window.location.origin}/auth/callback`,
            },
        });
        set({ loading: false });
        if (error) return error.message;
        return null;
    },

    signOut: async () => {
        await supabase.auth.signOut();
        useMerchantStore.getState().clearMerchantData();
        useMerchantOperationsStore.getState().reset(); // P1-02
        useOpportunityQueueStore.getState().clear();
        useMonetizationStore.getState().clear();
        set({ user: null, supabaseUserId: null, profileError: null });
    },

    requireAuth: (action) => {
        const { user } = get();
        if (user) {
            action();
        } else {
            // Store the pending action. Note: this closure will be stale if the
            // user is redirected to OAuth (page unmounts). The executePendingAction
            // handler re-reads current store state via get() so callers should
            // ensure their closure accesses store state lazily, not via captured vars.
            set({ showAuthModal: true, pendingAction: action });
        }
    },

    closeAuthModal: () => {
        set({ showAuthModal: false, pendingAction: null });
    },

    executePendingAction: () => {
        const { pendingAction } = get();
        if (pendingAction) {
            // Delay execution to allow React to complete the auth state update
            // and re-render before the action runs. Clear the pending action
            // BEFORE executing to prevent double-execution if onAuthStateChange
            // fires again.
            const action = pendingAction;
            set({ pendingAction: null });
            setTimeout(() => {
                try {
                    action();
                } catch (err) {
                    console.error('[auth] Pending action failed (possibly stale closure):', err);
                }
            }, 300);
        }
    },

    ensureMerchantRole: async () => {
        const { user, supabaseUserId } = get();
        if (!user || !supabaseUserId) return false;
        if (user.role === 'MERCHANT' || user.role === 'ADMIN') return true;

        // Auto-upgrade BUYER to MERCHANT when they want to sell
        const { error } = await supabase.rpc('upgrade_to_merchant', { user_id: supabaseUserId });
        if (error) {
            console.error('Role upgrade error:', error);
            return false;
        }
        // Refresh profile to get updated role
        await get().fetchProfile(supabaseUserId);
        return get().user?.role === 'MERCHANT' || get().user?.role === 'ADMIN';
    },

    updateProfile: async (updates) => {
        const { supabaseUserId } = get();
        if (!supabaseUserId) return 'غير مسجل الدخول';
        const result = await withTimeout(
            Promise.resolve(
                supabase
                    .from('profiles')
                    .update(updates)
                    .eq('id', supabaseUserId)
            ),
            15000,
            'انتهت مهلة حفظ البيانات. تحقق من اتصال Supabase ثم حاول مرة أخرى'
        );
        const error = (result as any)?.error;
        if (error) {
            console.error('updateProfile error:', error);
            return error.message;
        }
        set((s) => ({
            user: s.user ? { ...s.user, ...updates } : null,
        }));

        if (updates.state !== undefined || updates.city_locality !== undefined) {
            useListingsStore.getState().setGeoPreference({
                state: updates.state || '',
                city: updates.city_locality || '',
                source: 'profile',
                lastUpdatedAt: new Date().toISOString(),
            });
        }
        return null;
    },
}));
