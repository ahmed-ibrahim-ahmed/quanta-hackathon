/**
 * Favorites route — `/favorites`
 * Favorites are stored in localStorage — no server loader needed.
 * noindex keeps this personal page out of search engine results.
 */
import type { MetaFunction } from 'react-router';
import FavoritesPage from '@/pages/FavoritesPage';

export const meta: MetaFunction = () => [
    { title: 'المفضلة — Vizzo' },
    { name: 'robots', content: 'noindex' },
];

export default function FavoritesRoute() {
    return <FavoritesPage />;
}
