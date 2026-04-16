/**
 * Dashboard route — `/dashboard`
 *
 * Renders inside the main layout with bottom navigation.
 * Auth-gated on the client side (DashboardPage redirects if not a merchant).
 * No SSR loader needed — dashboard data is user-specific and fetched client-side.
 */
import DashboardPage from '@/pages/DashboardPage';

export default function DashboardRoute() {
    return <DashboardPage />;
}
