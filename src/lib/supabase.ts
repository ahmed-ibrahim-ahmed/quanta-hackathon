import { createClient } from '@supabase/supabase-js';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL ?? '';
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY ?? '';

if (!supabaseUrl || !supabaseAnonKey) {
    // Log clearly — a missing URL/key is a deployment misconfiguration, not a
    // runtime fault. Throwing at module-initialisation level would prevent the
    // entire app bundle from loading and produce an uncatchable white-screen
    // error. Instead we log the problem and let individual Supabase calls fail
    // gracefully (network error / 401) so error boundaries and empty states can
    // handle it cleanly.
    //
    // For local dev: add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to .env.local
    // For Cloudflare Pages: set them as Build environment variables in the CF Pages
    // dashboard (Settings → Environment variables → Build).
    console.error(
        '[supabase] VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY are not set. ' +
        'Individual data-fetch calls will fail until the variables are provided.',
    );
}

// createClient requires non-empty strings for its URL argument; use placeholder
// values so the module loads in misconfigured environments.  All subsequent
// network calls will fail (connection refused / invalid host) but the app shell
// will render and error boundaries / empty states will take over gracefully.
export const supabase = createClient(
    supabaseUrl || 'https://placeholder.supabase.co',
    supabaseAnonKey || 'placeholder-anon-key',
    {
        auth: {
            autoRefreshToken: true,
            persistSession: true,
            detectSessionInUrl: true,
            flowType: 'pkce',
        },
    },
);
