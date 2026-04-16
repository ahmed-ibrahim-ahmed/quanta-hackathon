/**
 * Sell route — `/sell`
 * Auth-gated on the client; server renders the page in an unauthenticated
 * state — the SellPage component handles the auth-required redirect itself.
 */
import type { MetaFunction } from 'react-router';
import SellPage from '@/pages/SellPage';

export const meta: MetaFunction = () => [
    { title: 'بيع هاتفك — Vizzo' },
    { name: 'description', content: 'أضف إعلانك وبيع هاتفك بسرعة على منصة Vizzo.' },
    { name: 'robots', content: 'noindex' },
];

export default function SellRoute() {
    return <SellPage />;
}
