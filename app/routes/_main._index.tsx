/**
 * Home route — `/`
 *
 * The loader runs on the Cloudflare Edge *before* any HTML is sent.
 * Googlebot and OG crawlers receive a fully-rendered listing feed on the
 * very first HTTP response — no second-wave JS execution needed.
 *
 * The HomePage component receives a feed envelope (`request + metadata + items`)
 * to seed the Zustand store and preserve SSR/client query parity on hydration.
 */
import type { LoaderFunctionArgs, MetaFunction } from 'react-router';
import { createServerSupabase } from '@/lib/supabase.server';
import HomePage from '@/pages/HomePage';
import {
    DEFAULT_GEO_PREFERENCE,
    HOME_FEED_LIMIT,
    type FeedLoaderPayload,
} from '@/features/feed/contracts';
import {
    buildFeedRequestDTO,
    buildFeedResponseMetadata,
    parseFeedQueryFromSearchParams,
    readGeoPreferenceFromCookieHeader,
} from '@/features/feed/utils';
import { fetchFeedEnvelope } from '@/features/feed/repository';

interface CloudflareEnv {
    VITE_SUPABASE_URL?: string;
    VITE_SUPABASE_ANON_KEY?: string;
    [key: string]: string | undefined;
}

export async function loader({ request, context }: LoaderFunctionArgs): Promise<FeedLoaderPayload> {
    const requestUrl = new URL(request.url);
    const queryFromUrl = parseFeedQueryFromSearchParams(requestUrl.searchParams);
    const geoPreference = readGeoPreferenceFromCookieHeader(request.headers.get('cookie'));
    const requestDto = buildFeedRequestDTO({
        query: queryFromUrl,
        geoPreference: geoPreference || DEFAULT_GEO_PREFERENCE,
        limit: HOME_FEED_LIMIT,
    });

    try {
        const env = (context as { cloudflare?: { env?: CloudflareEnv } })?.cloudflare?.env;
        const supabase = createServerSupabase(env);
        const feed = await fetchFeedEnvelope(supabase, requestDto);
        return { feed };
    } catch (err) {
        // If Supabase credentials are misconfigured or the DB is unreachable,
        // return an empty feed instead of throwing — the page renders normally
        // and the client-side store can retry once the user interacts.
        console.error('[home loader] Failed to fetch listings:', err);
        return {
            feed: {
                items: [],
                request: requestDto,
                metadata: buildFeedResponseMetadata(requestDto),
            },
        };
    }
}

export const meta: MetaFunction = () => [
    { title: 'Vizzo — سوق الهواتف السودان' },
    {
        name: 'description',
        content:
            'Vizzo — منصة موثوقة لبيع وشراء الهواتف الذكية في السودان. تصفح الإعلانات وتواصل مباشرة مع البائعين.',
    },
    { tagName: 'link', rel: 'canonical', href: 'https://vizzotrade.com/' },
    { property: 'og:title', content: 'Vizzo — سوق الهواتف السودان' },
    {
        property: 'og:description',
        content: 'منصة موثوقة لبيع وشراء الهواتف الذكية في السودان.',
    },
    { property: 'og:type', content: 'website' },
    { property: 'og:locale', content: 'ar_SD' },
    { property: 'og:site_name', content: 'Vizzo' },
    { property: 'og:url', content: 'https://vizzotrade.com/' },
    { property: 'og:image', content: 'https://vizzotrade.com/vizzo-og.svg' },
    { property: 'og:image:width', content: '1200' },
    { property: 'og:image:height', content: '630' },
    { name: 'twitter:card', content: 'summary_large_image' },
    { name: 'twitter:title', content: 'Vizzo — سوق الهواتف السودان' },
    { name: 'twitter:description', content: 'منصة موثوقة لبيع وشراء الهواتف الذكية في السودان.' },
    { name: 'twitter:image', content: 'https://vizzotrade.com/vizzo-og.svg' },
];

export default function HomeRoute({ loaderData }: { loaderData: FeedLoaderPayload }) {
    return <HomePage initialFeed={loaderData.feed} />;
}
