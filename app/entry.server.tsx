/**
 * Server-side render entry for Cloudflare Edge.
 *
 * Streams React to the client using ReadableStream (Web Streams API),
 * which is the only async I/O available in the Cloudflare Workers runtime.
 * For bot User-Agents (Googlebot, WhatsApp crawler, etc.) we await
 * `stream.allReady` so the full HTML is delivered in a single response —
 * a requirement for crawlers that don't execute JavaScript.
 */
import type { AppLoadContext, EntryContext } from 'react-router';
import { ServerRouter } from 'react-router';
import { renderToReadableStream } from 'react-dom/server';
import { isbot } from 'isbot';

export default async function handleRequest(
    request: Request,
    responseStatusCode: number,
    responseHeaders: Headers,
    routerContext: EntryContext,
    _loadContext: AppLoadContext,
): Promise<Response> {
    let status = responseStatusCode;

    const stream = await renderToReadableStream(
        <ServerRouter context={routerContext} url={request.url} />,
        {
            signal: request.signal,
            onError(error: unknown) {
                console.error('[entry.server] render error:', error);
                status = 500;
            },
        },
    );

    // Bots need the full document — await complete render before sending.
    if (isbot(request.headers.get('user-agent') ?? '')) {
        await stream.allReady;
    }

    responseHeaders.set('Content-Type', 'text/html; charset=utf-8');
    // Aggressive no-store for authenticated/dynamic pages; individual routes
    // can override this via headers() export or loader response headers.
    responseHeaders.set('Cache-Control', 'public, max-age=0, s-maxage=60, stale-while-revalidate=30');

    // Security headers — applied to ALL SSR-rendered responses.
    // public/_headers only covers static assets served by CF Pages.
    responseHeaders.set('X-Frame-Options', 'DENY');
    responseHeaders.set('X-Content-Type-Options', 'nosniff');
    responseHeaders.set('Referrer-Policy', 'strict-origin-when-cross-origin');
    responseHeaders.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    responseHeaders.set(
        'Content-Security-Policy',
        [
            "default-src 'self'",
            "script-src 'self' 'unsafe-inline'",
            "img-src 'self' https://res.cloudinary.com https://lh3.googleusercontent.com data: blob:",
            "connect-src 'self' https://*.supabase.co https://api.cloudinary.com",
            "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
            "font-src 'self' https://fonts.gstatic.com",
            "frame-src 'none'",
            "base-uri 'self'",
            "form-action 'self'",
        ].join('; '),
    );

    return new Response(stream, {
        status,
        headers: responseHeaders,
    });
}
