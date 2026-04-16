/**
 * Profile route — `/profile`
 * Auth-gated; noindex keeps private user data out of crawlers.
 */
import type { MetaFunction } from 'react-router';
import ProfilePage from '@/pages/ProfilePage';

export const meta: MetaFunction = () => [
    { title: 'حسابي — Vizzo' },
    { name: 'robots', content: 'noindex' },
];

export default function ProfileRoute() {
    return <ProfilePage />;
}
