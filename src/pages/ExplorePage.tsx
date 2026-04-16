import { useEffect, useMemo } from 'react';
import { Link, useLocation } from 'react-router';
import { MapPinned, Smartphone, Store, BadgeCheck } from 'lucide-react';
import { useListingsStore } from '@/store/listingsStore';
import { BRAND_DISPLAY, CONDITION_DISPLAY } from '@/types';
import type { Listing } from '@/types';
import { formatPrice, optimizedImageUrl } from '@/lib/utils';
import './ExplorePage.css';

export default function ExplorePage({ initialListings }: { initialListings?: Listing[] }) {
    const { listings, fetchListings, setListings } = useListingsStore();
    const location = useLocation();

    useEffect(() => {
        if (initialListings && initialListings.length > 0) {
            setListings(initialListings);
        } else {
            fetchListings();
        }
    }, [fetchListings, initialListings, setListings]);

    const cityCounts = useMemo(() => {
        const counts: Record<string, number> = {};
        listings.forEach((p) => { if (p.listing_city) counts[p.listing_city] = (counts[p.listing_city] || 0) + 1; });
        return counts;
    }, [listings]);

    const uniqueSellers = useMemo(() => new Set(listings.map((p) => p.merchant_id)).size, [listings]);

    return (
        <div className="page">
            <header className="page-header">
                <h1>استكشاف</h1>
                <p className="subtitle">{Object.keys(cityCounts).length} مدن نشطة — {listings.length} إعلان</p>
            </header>

            <div className="page-content">
                {/* Stats */}
                <div className="explore-stats">
                    <div className="card stat-card">
                        <Smartphone size={28} color="var(--primary)" />
                        <span className="stat-value">{listings.length}</span>
                        <span className="stat-label">إعلان نشط</span>
                    </div>
                    <div className="card stat-card">
                        <Store size={28} color="var(--secondary)" />
                        <span className="stat-value">{uniqueSellers}</span>
                        <span className="stat-label">بائع نشط</span>
                    </div>
                    <div className="card stat-card">
                        <MapPinned size={28} color="var(--accent)" />
                        <span className="stat-value">{Object.keys(cityCounts).length}</span>
                        <span className="stat-label">مدينة</span>
                    </div>
                </div>

                {/* City sections */}
                {Object.entries(cityCounts).map(([city, count]) => (
                    <div key={city} className="city-section">
                        <div className="city-header">
                            <div className="city-info">
                                <MapPinned size={20} color="var(--primary)" />
                                <span className="city-name">{city}</span>
                            </div>
                            <span className="city-count">{count} إعلان</span>
                        </div>
                        <div className="city-scroll">
                            {listings.filter((p) => p.listing_city === city).slice(0, 5).map((product) => (
                                <Link
                                    to={`/product/${product.id}`}
                                    state={{ from: `${location.pathname}${location.search}` }}
                                    key={product.id}
                                    className="card mini-card"
                                >
                                    <img
                                        src={optimizedImageUrl(product.images?.[0], 200)}
                                        alt={product.model}
                                        loading="lazy"
                                        width="200"
                                        height="200"
                                    />
                                    <div className="mini-body">
                                        <p className="mini-model">{BRAND_DISPLAY[product.brand]} {product.model}</p>
                                        <div className="mini-specs">
                                            <span
                                                className="mini-dot"
                                                style={{ background: product.condition ? CONDITION_DISPLAY[product.condition]?.color : 'var(--text-muted)' }}
                                            />
                                            <span>{product.ram} • {product.storage}</span>
                                        </div>
                                        <div className="mini-bottom">
                                            <span className="mini-price">{formatPrice(product.price)}</span>
                                        </div>
                                    </div>
                                </Link>
                            ))}
                        </div>
                    </div>
                ))}
            </div>
        </div>
    );
}
