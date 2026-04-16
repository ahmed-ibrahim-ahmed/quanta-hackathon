import type { Listing } from '@/types';
import type { FeedRequestDTO, FeedResponseEnvelope } from './contracts';
import { buildFeedResponseMetadata } from './utils';

type SupabaseClientLike = {
    from: (table: string) => any;
};

type FeedQueryOptions = {
    signal?: AbortSignal;
};

function applySort(query: any, request: FeedRequestDTO): any {
    if (request.query.sort === 'price_low_latest') {
        return query
            .order('price', { ascending: true })
            .order('created_at', { ascending: false });
    }

    if (request.query.sort === 'price_high_latest') {
        return query
            .order('price', { ascending: false })
            .order('created_at', { ascending: false });
    }

    return query
        .order('is_promoted', { ascending: false })
        .order('created_at', { ascending: false });
}

export async function fetchFeedEnvelope(
    supabase: SupabaseClientLike,
    request: FeedRequestDTO,
    options: FeedQueryOptions = {},
): Promise<FeedResponseEnvelope> {
    let query = supabase
        .from('listings')
        .select('*, seller:profiles!merchant_id(id, full_name, is_verified_merchant, state, city_locality)')
        .eq('status', 'ACTIVE');

    query = applySort(query, request);

    if (request.query.state) {
        query = query.eq('listing_state', request.query.state);
    }
    if (request.query.city) {
        query = query.eq('listing_city', request.query.city);
    }
    if (request.query.brand) {
        query = query.eq('brand', request.query.brand);
    }
    if (request.query.ram) {
        query = query.eq('ram', request.query.ram);
    }
    if (request.query.storage) {
        query = query.eq('storage', request.query.storage);
    }
    if (request.query.condition) {
        query = query.eq('condition', request.query.condition);
    }

    if (request.query.search) {
        query = query.or(`model.ilike.%${request.query.search}%,description.ilike.%${request.query.search}%`);
    }

    query = query.limit(request.limit);

    if (options.signal && typeof query.abortSignal === 'function') {
        query = query.abortSignal(options.signal);
    }

    const { data, error } = await query;
    if (error) throw error;

    const items = (data ?? []) as Listing[];

    return {
        items,
        metadata: buildFeedResponseMetadata(request),
        request,
    };
}