/**
 * Server-side Supabase client factory.
 *
 * Used exclusively in React Router 7 `loader` / `action` functions running
 * on the Cloudflare Edge. Key differences from the browser client:
 *  - No session persistence (auth operates per-request, anonymous reads only)
 *  - No autoRefreshToken (no long-lived connections on the Edge)
 *  - Env vars sourced from Cloudflare context, with fallback to Vite's
 *    build-time env (useful for local `vite dev` without wrangler).
 *
 * SECURITY: This client uses the public `anon` key which is subject to your
 * Supabase Row Level Security policies. Public listing data is readable;
 * write operations remain gated by RLS + user JWT.
 */
import { createClient } from '@supabase/supabase-js';

type Env = Record<string, string | undefined>;

export function createServerSupabase(env?: Env) {
    const url =
        env?.VITE_SUPABASE_URL ??
        env?.SUPABASE_URL ??
        // Vite replaces import.meta.env.VITE_* at build time — safe for public keys.
        (import.meta.env?.VITE_SUPABASE_URL as string | undefined) ??
        '';

    const key =
        env?.VITE_SUPABASE_ANON_KEY ??
        env?.SUPABASE_ANON_KEY ??
        (import.meta.env?.VITE_SUPABASE_ANON_KEY as string | undefined) ??
        '';

    if (!url || !key) {
        throw new Error(
            '[supabase.server] Missing VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY. ' +
            'Set them in .dev.vars for local development or in Cloudflare Pages dashboard for production.',
        );
    }

    return createClient(url, key, {
        auth: {
            persistSession: false,
            autoRefreshToken: false,
            detectSessionInUrl: false,
        },
    });
}
