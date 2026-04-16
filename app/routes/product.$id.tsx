/**
 * Product detail route — `/product/:id`
 *
 * SSR pipeline for this route:
 * 1. loader() runs on the Cloudflare Edge — fetches listing + seller from Supabase.
 * 2. meta() injects <title>, <meta description>, full Open Graph set, and Twitter cards.
 *    WhatsApp, X, and Facebook crawlers read these tags from the raw HTML response —
 *    no JavaScript execution required.
 * 3. The page component injects a JSON-LD `Product` + `Offer` schema block, which
 *    Google's rich-results parser reads to generate shopping cards in SERPs.
 * 4. The client hydrates and the ProductPage component seamlessly takes over with
 *    the pre-seeded Zustand store — zero redundant Supabase call, zero CLS.
 *
 * Condition → Schema.org ItemCondition mapping (Schema.org canonical URIs):
 *   NEW           → NewCondition
 *   USED_LIKE_NEW → LikeNewCondition
 *   USED_GOOD     → UsedCondition
 */
import type { LoaderFunctionArgs, MetaFunction } from 'react-router';
import { createServerSupabase } from '@/lib/supabase.server';
import { BRAND_DISPLAY } from '@/types';
import type { Listing, Profile } from '@/types';
import ProductPage from '@/pages/ProductPage';

// ─── Constants ────────────────────────────────────────────────────────────────

const BASE_URL = 'https://vizzotrade.com';

const CONDITION_SCHEMA: Record<string, string> = {
    NEW: 'https://schema.org/NewCondition',
    USED_LIKE_NEW: 'https://schema.org/LikeNewCondition',
    USED_GOOD: 'https://schema.org/UsedCondition',
};

interface CloudflareEnv {
    VITE_SUPABASE_URL?: string;
    VITE_SUPABASE_ANON_KEY?: string;
    [key: string]: string | undefined;
}

export type LoaderData = {
    listing: Listing & { seller?: Profile };
};

// ─── Loader ───────────────────────────────────────────────────────────────────

export async function loader({ params, context }: LoaderFunctionArgs): Promise<LoaderData> {
    const { id } = params as { id: string };

    // Validate UUID format server-side to prevent malformed Supabase queries.
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
        throw new Response('رابط الإعلان غير صالح', { status: 400 });
    }

    const env = (context as { cloudflare?: { env?: CloudflareEnv } })?.cloudflare?.env;
    const supabase = createServerSupabase(env);

    const { data, error } = await supabase
        .from('listings')
        .select(
            '*, seller:profiles!merchant_id(id, full_name, avatar_url, phone_number, whatsapp_number, is_verified_merchant, state, city_locality)',
        )
        .eq('id', id)
        .single();

    if (error || !data) {
        throw new Response('الإعلان غير موجود', { status: 404 });
    }

    // Normalise the seller join — Supabase returns it as an object or null.
    const { seller, ...listing } = data as any;
    return {
        listing: {
            ...listing,
            seller: seller ?? undefined,
        } as Listing & { seller?: Profile },
    };
}

// ─── Meta (OG / Twitter cards) ────────────────────────────────────────────────

export const meta: MetaFunction<typeof loader> = ({ data }) => {
    if (!data?.listing) {
        return [
            { title: 'Vizzo — سوق الهواتف السودان' },
            { name: 'description', content: 'منصة موثوقة لبيع وشراء الهواتف الذكية في السودان.' },
        ];
    }

    const { listing } = data;
    const brandName = BRAND_DISPLAY[listing.brand] ?? listing.brand;
    const title = `${brandName} ${listing.model} — ${listing.price.toLocaleString('ar-SD')} جنيه | Vizzo`;
    const description =
        listing.description?.slice(0, 160) ??
        `اشتري ${brandName} ${listing.model} بسعر ${listing.price} جنيه في ${listing.listing_state ?? 'السودان'} على منصة Vizzo.`;
    // Use the first Cloudinary image; fall back to app icon for consistent OG card size.
    const ogImage =
        (listing.images ?? []).find((u: string) => u.includes('cloudinary')) ??
        listing.images?.[0] ??
        `${BASE_URL}/vizzo-og.svg`;
    const canonical = `${BASE_URL}/product/${listing.id}`;

    return [
        { title },
        { name: 'description', content: description },
        // Open Graph — WhatsApp, Facebook, X (Twitter), LinkedIn all read these.
        { property: 'og:type', content: 'product' },
        { property: 'og:locale', content: 'ar_SD' },
        { property: 'og:site_name', content: 'Vizzo' },
        { property: 'og:title', content: title },
        { property: 'og:description', content: description },
        { property: 'og:image', content: ogImage },
        { property: 'og:image:width', content: '1200' },
        { property: 'og:image:height', content: '630' },
        { property: 'og:url', content: canonical },
        // Twitter / X card
        { name: 'twitter:card', content: 'summary_large_image' },
        { name: 'twitter:url', content: canonical },
        { name: 'twitter:title', content: title },
        { name: 'twitter:description', content: description },
        { name: 'twitter:image', content: ogImage },
        // Canonical URL
        { tagName: 'link', rel: 'canonical', href: canonical },
        // Product price meta (Facebook Catalog, Google Shopping)
        { property: 'product:price:amount', content: String(listing.price) },
        { property: 'product:price:currency', content: listing.currency ?? 'SDG' },
        {
            property: 'product:availability',
            content: listing.status === 'ACTIVE' ? 'in stock' : 'out of stock',
        },
    ];
};

// ─── Route component ──────────────────────────────────────────────────────────

export default function ProductRoute({ loaderData }: { loaderData: LoaderData }) {
    const { listing } = loaderData;

    // ── JSON-LD Schema.org Product + Offer ──────────────────────────────────
    // Google reads this to generate rich results (price, condition, availability)
    // in the SERP. The schema is injected inline so it's present in the raw HTML
    // before any client-side JavaScript runs.
    const brandName = BRAND_DISPLAY[listing.brand] ?? listing.brand;
    const jsonLd = {
        '@context': 'https://schema.org',
        '@type': 'Product',
        name: `${brandName} ${listing.model}`,
        image: listing.images ?? [],
        description:
            listing.description ??
            `${brandName} ${listing.model} للبيع في ${listing.listing_state ?? 'السودان'}`,
        brand: { '@type': 'Brand', name: brandName },
        sku: listing.id,
        offers: {
            '@type': 'Offer',
            url: `${BASE_URL}/product/${listing.id}`,
            price: listing.price,
            priceCurrency: listing.currency ?? 'SDG',
            itemCondition:
                (listing.condition ? CONDITION_SCHEMA[listing.condition] : undefined) ?? 'https://schema.org/UsedCondition',
            availability:
                listing.status === 'ACTIVE'
                    ? 'https://schema.org/InStock'
                    : 'https://schema.org/OutOfStock',
            seller: {
                '@type': 'Person',
                name: listing.seller?.full_name ?? 'بائع',
            },
            ...(listing.listing_state && {
                areaServed: {
                    '@type': 'AdministrativeArea',
                    name: listing.listing_state,
                    addressCountry: 'SD',
                },
            }),
        },
    };

    return (
        <>
            {/* Inline JSON-LD — rendered on the server, read by Googlebot before JS */}
            {/* Sanitize </script> sequences to prevent XSS breakout from user-controlled text */}
            <script
                type="application/ld+json"
                // eslint-disable-next-line react/no-danger
                dangerouslySetInnerHTML={{
                    __html: JSON.stringify(jsonLd).replace(/</g, '\u003c'),
                }}
            />
            {/*
             * ProductPage receives `initialListing` from SSR loaderData.
             * On first render (server + hydration) it skips the client-side
             * fetchListing() call — the data is already present, CLS = 0.
             */}
            <ProductPage initialListing={listing} />
        </>
    );
}
