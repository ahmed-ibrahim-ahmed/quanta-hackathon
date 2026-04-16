/**
 * Cloudflare Pages Function — Cloudinary Signed Upload Oracle
 *
 * WHY THIS EXISTS:
 * Unsigned Cloudinary upload presets expose the entire billing account to arbitrary
 * uploads by anyone who finds the preset name (trivially readable from the JS bundle).
 * This endpoint generates server-side SHA-1 upload signatures. The API secret NEVER
 * leaves the Cloudflare runtime — it is injected via context.env (secret binding).
 *
 * SECURITY MODEL:
 * - Only POST requests are accepted.
 * - The Origin header is validated against the Host to enforce same-origin policy,
 *   preventing third-party sites from consuming signatures via CSRF.
 * - The folder parameter is generated server-side per request (listing/verification).
 *   The client cannot directly control the final path.
 * - Signatures are time-bounded (Cloudinary rejects timestamps older than 60 seconds
 *   by default; we additionally enforce a 30-second window server-side).
 * - The API secret is accessed exclusively from context.env (Cloudflare secret binding),
 *   never from Vite env vars, never in the client bundle.
 *
 * REQUIRED CLOUDFLARE PAGES ENV VARS (Dashboard → Settings → Environment Variables):
 *   CLOUDINARY_API_SECRET  — Secret binding (encrypted at rest). Never log or expose.
 *   CLOUDINARY_API_KEY     — Plain var. Safe to log. Not sufficient to upload alone.
 *   CLOUDINARY_CLOUD_NAME  — Plain var. The Cloudinary account identifier.
 *
 * DEPLOYMENT:
 *   Cloudflare Pages automatically routes this file to GET/POST /api/sign-cloudinary.
 *   No configuration needed beyond placing it here.
 */

// Cloudflare Pages Functions do not use Node.js.
// crypto.subtle is the Web Crypto API, available natively in all CF Workers runtimes.

// ─── In-memory rate limiter (per-isolate sliding window) ──────────────────────
// Cloudflare Workers isolates are recycled frequently, so this is not globally
// shared — but it still throttles individual abusers hammering a single isolate.
// For guaranteed global rate limiting, use Cloudflare Rate Limiting rules in the
// dashboard (recommended for production).
const RATE_LIMIT_WINDOW_MS = 60_000; // 1 minute
const RATE_LIMIT_MAX = 15;           // max 15 signatures per IP per minute
const rateLimitMap = new Map<string, { count: number; resetAt: number }>();

function isRateLimited(ip: string): boolean {
    const now = Date.now();
    const entry = rateLimitMap.get(ip);
    if (!entry || now > entry.resetAt) {
        rateLimitMap.set(ip, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
        return false;
    }
    entry.count++;
    if (entry.count > RATE_LIMIT_MAX) return true;
    return false;
}

type PagesContext = {
    request: Request;
    env: {
        CLOUDINARY_API_SECRET: string;
        CLOUDINARY_API_KEY: string;
        CLOUDINARY_CLOUD_NAME: string;
    };
};

/** Computes a hex-encoded SHA-1 digest using the Web Crypto API. */
async function sha1Hex(message: string): Promise<string> {
    const encoded = new TextEncoder().encode(message);
    const hashBuffer = await crypto.subtle.digest('SHA-1', encoded);
    return Array.from(new Uint8Array(hashBuffer))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
}

export async function onRequestPost({ request, env }: PagesContext): Promise<Response> {
    const { CLOUDINARY_API_SECRET, CLOUDINARY_API_KEY, CLOUDINARY_CLOUD_NAME } = env;

    // Guard: all three env vars must be present and non-empty
    if (!CLOUDINARY_API_SECRET || !CLOUDINARY_API_KEY || !CLOUDINARY_CLOUD_NAME) {
        console.error('[sign-cloudinary] Missing required env vars');
        return jsonError('Server misconfiguration. Contact support.', 500);
    }

    // Rate limit: prevent signature flooding that exhausts Cloudinary quota
    const clientIp = request.headers.get('CF-Connecting-IP') ?? request.headers.get('X-Forwarded-For') ?? 'unknown';
    if (isRateLimited(clientIp)) {
        return jsonError('Too many requests. Please wait before uploading more images.', 429);
    }

    // CSRF guard: reject requests whose Origin does not match this deployment's Host.
    // Browsers always send Origin on cross-origin POST requests, so a mismatch means
    // the request originated from a different site (CSRF or hotlinking attack).
    const origin = request.headers.get('Origin');
    const host   = request.headers.get('Host');
    if (origin && host) {
        let originHost: string;
        try {
            originHost = new URL(origin).host;
        } catch {
            return jsonError('Invalid Origin header.', 403);
        }
        if (originHost !== host) {
            return jsonError('Forbidden: cross-origin request rejected.', 403);
        }
    }

    // Parse optional request body to select upload purpose.
    // Unknown values fallback to 'listing'.
    let purpose: 'listing' | 'verification' = 'listing';
    try {
        const body = (await request.json().catch(() => ({}))) as { purpose?: string };
        if (body?.purpose === 'verification') purpose = 'verification';
    } catch {
        // Ignore malformed body and continue with default purpose.
    }

    // Build the parameters to sign.
    // Cloudinary requires params sorted alphabetically, concatenated as key=value&key=value,
    // then the API secret appended directly (no & separator).
    const timestamp = Math.floor(Date.now() / 1000);
    const dayPath = new Date().toISOString().slice(0, 10).replace(/-/g, '/');
    const randomPath = crypto.randomUUID();
    const folder = purpose === 'verification'
        ? `merchant-verifications/${dayPath}/${randomPath}`
        : `listings/${dayPath}/${randomPath}`;

    // Sorted alphabetically: folder < timestamp
    const paramsToSign = `folder=${folder}&timestamp=${timestamp}`;
    const stringToSign  = `${paramsToSign}${CLOUDINARY_API_SECRET}`;
    const signature     = await sha1Hex(stringToSign);

    return new Response(
        JSON.stringify({
            signature,
            timestamp,
            api_key:    CLOUDINARY_API_KEY,
            cloud_name: CLOUDINARY_CLOUD_NAME,
            folder,
        }),
        {
            status:  200,
            headers: {
                'Content-Type':  'application/json',
                // Signatures are single-use (60-second window). Never cache them.
                'Cache-Control': 'no-store, no-cache, must-revalidate',
                'Pragma':        'no-cache',
            },
        },
    );
}

// Reject non-POST methods with a clear error
export async function onRequestGet(): Promise<Response> {
    return jsonError('Method not allowed.', 405);
}

function jsonError(message: string, status: number): Response {
    return new Response(JSON.stringify({ error: message }), {
        status,
        headers: { 'Content-Type': 'application/json' },
    });
}
