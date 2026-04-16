import { create } from 'zustand';
import { supabase } from '@/lib/supabase';

const STORAGE_KEY = 'quanta_favorites';

interface FavoritesState {
    favorites: string[];
    serverFavorites: string[];
    isAuthenticated: boolean;
    loading: boolean;

    setAuthenticated: (auth: boolean) => void;
    toggleFavorite: (id: string, userId?: string | null) => void;
    isFavorite: (id: string) => boolean;
    fetchServerFavorites: (userId: string) => Promise<void>;
    cleanupMissing: (existingIds: string[]) => void;
}

function loadLocalFavorites(): string[] {
    if (typeof window === 'undefined') return [];
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (!raw) {
            const old = localStorage.getItem('aman_favorites');
            if (old) {
                localStorage.setItem(STORAGE_KEY, old);
                localStorage.removeItem('aman_favorites');
                return JSON.parse(old);
            }
            return [];
        }
        return JSON.parse(raw);
    } catch {
        return [];
    }
}

function saveLocalFavorites(favs: string[]) {
    if (typeof window === 'undefined') return;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(favs));
}

export const useFavoritesStore = create<FavoritesState>((set, get) => ({
    favorites: loadLocalFavorites(),
    serverFavorites: [],
    isAuthenticated: false,
    loading: false,

    setAuthenticated: (auth) => set({ isAuthenticated: auth }),

    toggleFavorite: (id, userId) => {
        const { isAuthenticated, favorites } = get();
        const isCurrent = favorites.includes(id);
        const updated = isCurrent
            ? favorites.filter(f => f !== id)
            : [...favorites, id];

        // Always update local state immediately
        set({ favorites: updated });

        if (isAuthenticated && userId) {
            // Server-side toggle via RPC
            supabase.rpc('toggle_favorite', {
                p_user_id: userId,
                p_listing_id: id,
            }).then(({ error }) => {
                if (error) {
                    console.error('Server favorite toggle error:', error);
                    // Revert on error
                    set({ favorites: get().favorites.includes(id)
                        ? get().favorites.filter(f => f !== id)
                        : [...get().favorites, id],
                    });
                }
            });
        }

        // Keep localStorage in sync (fallback for anonymous)
        saveLocalFavorites(updated);
    },

    isFavorite: (id) => get().favorites.includes(id),

    fetchServerFavorites: async (userId) => {
        set({ loading: true });
        try {
            const { data, error } = await supabase
                .from('user_favorites')
                .select('listing_id')
                .eq('user_id', userId);

            if (error) throw error;
            const serverIds = (data || []).map(f => f.listing_id);
            set({
                favorites: serverIds,
                serverFavorites: serverIds,
            });
            saveLocalFavorites(serverIds);
        } catch (err) {
            console.error('fetchServerFavorites error:', err);
            // Fall back to localStorage
        } finally {
            set({ loading: false });
        }
    },

    cleanupMissing: (existingIds) => {
        const current = get().favorites;
        const cleaned = current.filter(id => existingIds.includes(id));
        if (cleaned.length !== current.length) {
            saveLocalFavorites(cleaned);
            set({ favorites: cleaned });
        }
    },
}));
