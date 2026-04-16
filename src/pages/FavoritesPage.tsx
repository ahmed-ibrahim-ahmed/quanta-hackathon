import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router';
import { Heart, MapPin, Loader } from 'lucide-react';
import { useFavoritesStore } from '@/store/favoritesStore';
import { useListingsStore } from '@/store/listingsStore';
import { BRAND_DISPLAY, CONDITION_DISPLAY, type Listing } from '@/types';
import { formatPrice, getTimeAgo, getConditionShort, optimizedImageUrl } from '@/lib/utils';

export default function FavoritesPage() {
    const { favorites, toggleFavorite, cleanupMissing } = useFavoritesStore();
    const { fetchListingsByIds } = useListingsStore();
    const location = useLocation();
    const [favProducts, setFavProducts] = useState<Listing[]>([]);
    const [loading, setLoading] = useState(false);

    // Fetch favorite listings directly from DB by IDs — not filtered by state
    useEffect(() => {
        if (favorites.length === 0) {
            setFavProducts([]);
            return;
        }
        let cancelled = false;
        setLoading(true);
        fetchListingsByIds(favorites).then((data) => {
            if (!cancelled) {
                setFavProducts(data);
                setLoading(false);
                // Clean up favorites for listings that no longer exist (deleted/sold)
                if (data.length < favorites.length) {
                    cleanupMissing(data.map((l) => l.id));
                }
            }
        });
        return () => { cancelled = true; };
    }, [favorites, fetchListingsByIds, cleanupMissing]);

    return (
        <div className="page">
            <header className="page-header">
                <h1>المفضلة</h1>
                <p className="subtitle">{favProducts.length} إعلان محفوظ</p>
            </header>

            <div className="page-content">
                {loading ? (
                    <div className="empty-state">
                        <div className="icon-circle">
                            <Loader size={32} color="var(--primary)" style={{ animation: 'spin 1s linear infinite' }} />
                        </div>
                        <p>جاري تحميل المفضلة...</p>
                    </div>
                ) : favProducts.length === 0 ? (
                    <div className="empty-state">
                        <div className="icon-circle">
                            <Heart size={48} color="var(--text-muted)" />
                        </div>
                        <h3>لا توجد إعلانات محفوظة</h3>
                        <p>اضغط على أيقونة القلب في أي إعلان لحفظه هنا والرجوع إليه لاحقاً</p>
                    </div>
                ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                        {favProducts.map((product) => (
                            <Link to={`/product/${product.id}`} state={{ from: `${location.pathname}${location.search}` }} key={product.id} className="card" style={{
                                display: 'flex', alignItems: 'center', padding: 12, gap: 12, textDecoration: 'none', color: 'inherit'
                            }}>
                                <img
                                    src={optimizedImageUrl(product.images?.[0], 200)}
                                    alt={product.model}
                                    style={{ width: 80, height: 80, borderRadius: 'var(--radius-md)', objectFit: 'cover', background: 'var(--background-secondary)' }}
                                />
                                <div style={{ flex: 1, minWidth: 0 }}>
                                    <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--primary-light)', textTransform: 'uppercase' }}>
                                        {BRAND_DISPLAY[product.brand]}
                                    </span>
                                    <p style={{ fontSize: 15, fontWeight: 600, marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                        {product.model}
                                    </p>
                                    <p style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 2 }}>
                                        {product.ram} • {product.storage} • {getConditionShort(product.condition || 'USED_GOOD')}
                                    </p>
                                    <p style={{ fontSize: 16, fontWeight: 700, color: 'var(--primary)', marginTop: 4 }}>
                                        {formatPrice(product.price)}
                                    </p>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: 4, marginTop: 4, fontSize: 11, color: 'var(--text-muted)' }}>
                                        <MapPin size={12} />
                                        <span style={{ flex: 1 }}>{product.listing_city}</span>
                                        <span style={{ fontSize: 10 }}>{getTimeAgo(product.created_at)}</span>
                                    </div>
                                </div>
                                <button
                                    onClick={(e) => { e.preventDefault(); e.stopPropagation(); toggleFavorite(product.id); }}
                                    style={{
                                        width: 44, height: 44, borderRadius: '50%', background: 'var(--danger-08)',
                                        display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0
                                    }}
                                >
                                    <Heart size={22} fill="var(--danger)" color="var(--danger)" />
                                </button>
                            </Link>
                        ))}
                    </div>
                )}
            </div>
        </div>
    );
}
