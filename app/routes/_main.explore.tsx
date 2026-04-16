/**
 * Explore route — `/explore`
 * SSR-prefetches the listing feed for the initial crawlable HTML.
 */
import type { LoaderFunctionArgs, MetaFunction } from 'react-router';
import { createServerSupabase } from '@/lib/supabase.server';
import ExplorePage from '@/pages/ExplorePage';
import type { Listing } from '@/types';
import {
    DEFAULT_FEED_QUERY_STATE,
    DEFAULT_GEO_PREFERENCE,
    HOME_FEED_LIMIT,
} from '@/features/feed/contracts';
import { buildFeedRequestDTO } from '@/features/feed/utils';
import { fetchFeedEnvelope } from '@/features/feed/repository';

interface CloudflareEnv {
    VITE_SUPABASE_URL?: string;
    VITE_SUPABASE_ANON_KEY?: string;
    [key: string]: string | undefined;
}

export async function loader({ context }: LoaderFunctionArgs) {
    const requestDto = buildFeedRequestDTO({
        query: DEFAULT_FEED_QUERY_STATE,
        geoPreference: DEFAULT_GEO_PREFERENCE,
        limit: HOME_FEED_LIMIT,
    });

    try {
        const env = (context as { cloudflare?: { env?: CloudflareEnv } })?.cloudflare?.env;
        const supabase = createServerSupabase(env);
        const feed = await fetchFeedEnvelope(supabase, requestDto);
        return { listings: feed.items as Listing[] };
    } catch (err) {
        // If Supabase credentials are misconfigured or the DB is unreachable,
        // return an empty feed instead of throwing — the page renders normally
        // and the client-side store fetches the data after hydration.
        console.error('[explore loader] Failed to fetch listings:', err);
        return { listings: [] as Listing[] };
    }
}

export const meta: MetaFunction = () => [
    { title: 'استكشاف الهواتف — Vizzo' },
    {
        name: 'description',
        content: 'استكشف جميع إعلانات الهواتف الذكية المتاحة للبيع في السودان.',
    },
    { tagName: 'link', rel: 'canonical', href: 'https://vizzotrade.com/explore' },
    { property: 'og:title', content: 'استكشاف الهواتف — Vizzo' },
    { property: 'og:description', content: 'استكشف جميع إعلانات الهواتف الذكية المتاحة للبيع في السودان.' },
    { property: 'og:locale', content: 'ar_SD' },
    { property: 'og:site_name', content: 'Vizzo' },
    { property: 'og:url', content: 'https://vizzotrade.com/explore' },
    { property: 'og:image', content: 'https://vizzotrade.com/vizzo-og.svg' },
    { property: 'og:image:width', content: '1200' },
    { property: 'og:image:height', content: '630' },
    { name: 'twitter:card', content: 'summary_large_image' },
    { name: 'twitter:title', content: 'استكشاف الهواتف — Vizzo' },
    { name: 'twitter:description', content: 'استكشف جميع إعلانات الهواتف الذكية المتاحة للبيع في السودان.' },
    { name: 'twitter:image', content: 'https://vizzotrade.com/vizzo-og.svg' },
];

export default function ExploreRoute({ loaderData }: { loaderData: { listings: Listing[] } }) {
    return <ExplorePage initialListings={loaderData.listings} />;
}
