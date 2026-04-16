import { type RouteConfig, index, layout, route } from '@react-router/dev/routes';

export default [
    layout('routes/_main.tsx', [
        index('routes/_main._index.tsx'),
        route('explore', 'routes/_main.explore.tsx'),
        route('favorites', 'routes/_main.favorites.tsx'),
        route('profile', 'routes/_main.profile.tsx'),
        route('sell', 'routes/_main.sell.tsx'),
        route('dashboard', 'routes/_main.dashboard.tsx'),
    ]),
    route('auth/callback', 'routes/auth.callback.tsx'),
    route('product/:id', 'routes/product.$id.tsx'),
    route('sitemap.xml', 'routes/sitemap[.]xml.tsx'),
] satisfies RouteConfig;