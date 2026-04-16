/**
 * Pathless layout route — wraps Home, Explore, Sell, Favorites, Profile.
 * Renders the bottom tab-bar navigation without adding a URL segment.
 * Product page and auth callback intentionally bypass this layout.
 */
import Layout from '@/components/Layout';

export default function MainLayout() {
    return <Layout />;
}
