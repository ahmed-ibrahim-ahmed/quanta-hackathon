/**
 * Auth callback route — `/auth/callback`
 * Handles the PKCE code exchange after Google OAuth redirect.
 * Marked noindex — this is a transient machine-readable endpoint.
 */
import type { MetaFunction } from 'react-router';
import AuthCallbackPage from '@/pages/AuthCallbackPage';

export const meta: MetaFunction = () => [
    { title: 'تسجيل الدخول — Vizzo' },
    { name: 'robots', content: 'noindex' },
];

export default function AuthCallbackRoute() {
    return <AuthCallbackPage />;
}
