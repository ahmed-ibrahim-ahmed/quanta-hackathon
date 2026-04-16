/**
 * Dynamic XML Sitemap resource route — `/sitemap.xml`
 *
 * - Queries all ACTIVE listings from Supabase on the Cloudflare Edge.
 * - Returns a valid `application/xml` response using the Sitemap Protocol 0.9.
 * - Cached for 1 hour (s-maxage=3600) on Cloudflare's CDN to amortise the
 *   Supabase query cost across Google's crawl budget.
 * - Google Search Console can be pointed at https://vizzotrade.com/sitemap.xml
 *   with no additional infrastructure.
 *
 * `[.]` in the filename is React Router's escape syntax for a literal dot,
 * mapping `sitemap[.]xml.tsx` → the URL `/sitemap.xml`.
 */
import type { LoaderFunctionArgs } from 'react-router';
import { createServerSupabase } from '@/lib/supabase.server';

const BASE_URL = 'https://vizzotrade.com';
const MAX_LISTINGS = 5000; // Google Sitemap spec: max 50,000 URLs per file

interface CloudflareEnv {
    VITE_SUPABASE_URL?: string;
    VITE_SUPABASE_ANON_KEY?: string;
    [key: string]: string | undefined;
}

export async function loader({ context }: LoaderFunctionArgs): Promise<Response> {
    const env = (context as { cloudflare?: { env?: CloudflareEnv } })?.cloudflare?.env;
    const supabase = createServerSupabase(env);

    const { data: listings } = await supabase
        .from('listings')
        .select('id, updated_at')
        .eq('status', 'ACTIVE')
        .order('updated_at', { ascending: false })
        .limit(MAX_LISTINGS);

    // Static routes included for completeness
    const staticUrls = [
        { loc: `${BASE_URL}/`, changefreq: 'daily', priority: '1.0', lastmod: today() },
        { loc: `${BASE_URL}/explore`, changefreq: 'daily', priority: '0.9', lastmod: today() },
    ];

    const staticXml = staticUrls
        .map(
            (u) =>
                `  <url>\n    <loc>${u.loc}</loc>\n    <lastmod>${u.lastmod}</lastmod>\n    <changefreq>${u.changefreq}</changefreq>\n    <priority>${u.priority}</priority>\n  </url>`,
        )
        .join('\n');

    const listingXml = (listings ?? [])
        .map((l) => {
            const lastmod = (l.updated_at as string).split('T')[0];
            return `  <url>\n    <loc>${BASE_URL}/product/${l.id}</loc>\n    <lastmod>${lastmod}</lastmod>\n    <changefreq>weekly</changefreq>\n    <priority>0.8</priority>\n  </url>`;
        })
        .join('\n');

    const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${staticXml}\n${listingXml}\n</urlset>`;

    return new Response(xml, {
        status: 200,
        headers: {
            'Content-Type': 'application/xml; charset=utf-8',
            // Cache 1 hour on edge, serve stale for up to 24 h while revalidating
            'Cache-Control': 'public, max-age=0, s-maxage=3600, stale-while-revalidate=86400',
        },
    });
}

function today(): string {
    return new Date().toISOString().split('T')[0];
}
