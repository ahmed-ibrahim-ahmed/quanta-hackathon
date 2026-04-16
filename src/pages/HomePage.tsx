import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import {
    Heart,
    MapPin,
    Navigation,
    Search,
    SlidersHorizontal,
    Smartphone,
    Star,
    X,
} from 'lucide-react';
import { useListingsStore } from '@/store/listingsStore';
import { useFavoritesStore } from '@/store/favoritesStore';
import {
    BRANDS,
    BRAND_DISPLAY,
    CONDITION_DISPLAY,
    CONDITIONS,
    RAM_OPTIONS,
    STATES_CITIES,
    STORAGE_OPTIONS,
    type Listing,
    type ListingFilters,
    type PhoneBrand,
} from '@/types';
import {
    FEED_INTENT_OPTIONS,
    MAX_GEO_NUDGE_DISMISSALS,
    type FeedIntentMode,
    type FeedQueryState,
    type FeedResponseEnvelope,
} from '@/features/feed/contracts';
import {
    buildFeedSearchParams,
    listingFiltersToQueryPartial,
    normalizeFeedQueryState,
    parseFeedQueryFromSearchParams,
    serializeFeedQuerySignature,
} from '@/features/feed/utils';
import { trackMarketplaceEvent } from '@/lib/marketplaceAnalytics';
import { formatPrice, getConditionShort, getTimeAgo, optimizedImageUrl } from '@/lib/utils';
import './HomePage.css';

interface HomePageProps {
    initialFeed?: FeedResponseEnvelope;
    initialListings?: Listing[];
}

type FilterKey = 'brand' | 'condition' | 'ram' | 'storage' | 'state' | 'city' | 'search';

export default function HomePage({ initialFeed, initialListings }: HomePageProps) {
    const {
        listings,
        loading,
        queryState,
        resultMeta,
        geoPreference,
        hydratedSignature,
        applyIntentMode,
        replaceQueryState,
        setGeoPreference,
        incrementGeoNudgeDismissals,
        fetchListings,
        setListings,
        hydrateFeed,
    } = useListingsStore();
    const { toggleFavorite, isFavorite } = useFavoritesStore();

    const location = useLocation();
    const navigate = useNavigate();

    const [showFilters, setShowFilters] = useState(false);
    const [showGeoNudge, setShowGeoNudge] = useState(false);
    const [searchText, setSearchText] = useState(queryState.search);

    const searchTimerRef = useRef<number | null>(null);
    const geoNudgeTimerRef = useRef<number | null>(null);
    const didBootstrapRef = useRef(false);
    const suppressLocationSyncRef = useRef(false);
    const queryStateRef = useRef(queryState);

    const currentSignature = useMemo(
        () => serializeFeedQuerySignature(queryState),
        [queryState],
    );

    useEffect(() => {
        queryStateRef.current = queryState;
    }, [queryState]);

    useEffect(() => {
        setSearchText(queryState.search);
    }, [queryState.search]);

    useEffect(() => {
        if (didBootstrapRef.current) return;

        const urlQuery = parseFeedQueryFromSearchParams(new URLSearchParams(location.search));

        if (initialFeed) {
            const normalizedLoaderQuery = normalizeFeedQueryState(initialFeed.request.query);
            hydrateFeed(initialFeed);

            const params = buildFeedSearchParams(normalizedLoaderQuery);
            const targetSearch = params.toString();
            const currentSearch = location.search.startsWith('?')
                ? location.search.slice(1)
                : location.search;

            if (targetSearch !== currentSearch) {
                suppressLocationSyncRef.current = true;
                navigate(
                    {
                        pathname: location.pathname,
                        search: targetSearch ? `?${targetSearch}` : '',
                    },
                    { replace: true },
                );
            }
        } else if (initialListings && initialListings.length > 0) {
            replaceQueryState(urlQuery);
            setListings(initialListings, {
                queryState: urlQuery,
                hydrated: true,
            });
        } else {
            replaceQueryState(urlQuery);
            fetchListings({ queryState: urlQuery, force: true });
        }

        didBootstrapRef.current = true;
    }, [
        fetchListings,
        hydrateFeed,
        initialFeed,
        initialListings,
        location.pathname,
        location.search,
        navigate,
        replaceQueryState,
        setListings,
    ]);

    useEffect(() => {
        if (!didBootstrapRef.current) return;

        if (suppressLocationSyncRef.current) {
            suppressLocationSyncRef.current = false;
            return;
        }

        const urlQuery = parseFeedQueryFromSearchParams(new URLSearchParams(location.search));
        const urlSignature = serializeFeedQuerySignature(urlQuery);

        if (urlSignature === currentSignature) return;

        replaceQueryState(urlQuery);

        if (hydratedSignature && hydratedSignature === urlSignature) {
            return;
        }

        fetchListings({ queryState: urlQuery });
    }, [
        currentSignature,
        fetchListings,
        hydratedSignature,
        location.search,
        replaceQueryState,
    ]);

    useEffect(() => {
        if (!didBootstrapRef.current || typeof window === 'undefined') return;
        const firstSessionKey = 'quanta_first_session_started_v1';
        if (window.sessionStorage.getItem(firstSessionKey)) return;

        window.sessionStorage.setItem(firstSessionKey, '1');
        trackMarketplaceEvent('first_session_started', {
            path: location.pathname,
        });
    }, [location.pathname]);

    useEffect(() => {
        if (!didBootstrapRef.current || typeof window === 'undefined') return;
        if (queryState.state || queryState.city) return;
        if (geoPreference.state || geoPreference.city) return;
        if (geoPreference.dismissedNudgeCount >= MAX_GEO_NUDGE_DISMISSALS) return;

        const sessionKey = 'quanta_geo_nudge_shown_v1';
        if (window.sessionStorage.getItem(sessionKey)) return;

        geoNudgeTimerRef.current = window.setTimeout(() => {
            setShowGeoNudge(true);
            window.sessionStorage.setItem(sessionKey, '1');
            trackMarketplaceEvent('geo_nudge_shown', {
                dismissed_count: geoPreference.dismissedNudgeCount,
            });
        }, 1100);

        return () => {
            if (geoNudgeTimerRef.current) {
                window.clearTimeout(geoNudgeTimerRef.current);
                geoNudgeTimerRef.current = null;
            }
        };
    }, [
        geoPreference.city,
        geoPreference.dismissedNudgeCount,
        geoPreference.state,
        queryState.city,
        queryState.state,
    ]);

    const syncUrlFromQuery = useCallback((nextQuery: FeedQueryState, replaceHistory = false) => {
        const params = buildFeedSearchParams(nextQuery);
        const nextSearch = params.toString();
        const currentSearch = location.search.startsWith('?')
            ? location.search.slice(1)
            : location.search;

        if (nextSearch === currentSearch) return;

        suppressLocationSyncRef.current = true;
        navigate(
            {
                pathname: location.pathname,
                search: nextSearch ? `?${nextSearch}` : '',
            },
            { replace: replaceHistory },
        );
    }, [location.pathname, location.search, navigate]);

    const commitQuery = useCallback((nextQuery: FeedQueryState, replaceHistory = false) => {
        const normalized = normalizeFeedQueryState(nextQuery);
        replaceQueryState(normalized);
        syncUrlFromQuery(normalized, replaceHistory);
        fetchListings({ queryState: normalized });
    }, [fetchListings, replaceQueryState, syncUrlFromQuery]);

    const handleSearch = useCallback((text: string) => {
        setSearchText(text);

        if (searchTimerRef.current) {
            window.clearTimeout(searchTimerRef.current);
        }

        searchTimerRef.current = window.setTimeout(() => {
            const nextQuery = normalizeFeedQueryState({
                ...queryStateRef.current,
                search: text,
            });
            commitQuery(nextQuery);
        }, 350);
    }, [commitQuery]);

    useEffect(() => {
        return () => {
            if (searchTimerRef.current) {
                window.clearTimeout(searchTimerRef.current);
            }
        };
    }, []);

    const handleIntentSelect = (intent: FeedIntentMode) => {
        applyIntentMode(intent);
        const nextQuery = useListingsStore.getState().queryState;
        syncUrlFromQuery(nextQuery);
        fetchListings({ queryState: nextQuery });

        trackMarketplaceEvent('intent_mode_selected', {
            intent,
            has_geo_context: Boolean(nextQuery.state || nextQuery.city),
        });
    };

    const handleApplyFilters = (partialFilters: Partial<ListingFilters>) => {
        const nextQuery = normalizeFeedQueryState({
            ...queryState,
            ...listingFiltersToQueryPartial(partialFilters),
        });
        commitQuery(nextQuery);
        setShowFilters(false);
    };

    const clearFilter = (key: FilterKey) => {
        const nextQuery = {
            ...queryState,
            [key]: '',
        } as FeedQueryState;

        if (key === 'state') {
            nextQuery.city = '';
        }
        if (key === 'search') {
            setSearchText('');
        }

        commitQuery(nextQuery);
    };

    const clearAllFilters = () => {
        setSearchText('');
        const resetQuery = normalizeFeedQueryState({
            ...queryState,
            brand: '',
            ram: '',
            storage: '',
            condition: '',
            search: '',
            state: '',
            city: '',
        });
        commitQuery(resetQuery);
    };

    const handleGeoNudgeApply = (state: string, city: string) => {
        setGeoPreference({
            state,
            city,
            source: 'nudge',
            lastUpdatedAt: new Date().toISOString(),
        });

        const nextQuery = normalizeFeedQueryState({
            ...queryStateRef.current,
            state,
            city,
        });
        commitQuery(nextQuery);
        setShowGeoNudge(false);

        trackMarketplaceEvent('geo_nudge_accepted', {
            state,
            city: city || null,
        });
    };

    const handleGeoNudgeDismiss = () => {
        incrementGeoNudgeDismissals();
        setShowGeoNudge(false);
    };

    const handleFirstDetailOpen = (listingId: string) => {
        if (typeof window === 'undefined') return;
        const key = 'quanta_first_detail_opened_v1';
        if (window.sessionStorage.getItem(key)) return;

        window.sessionStorage.setItem(key, listingId);
        trackMarketplaceEvent('first_detail_opened', {
            listing_id: listingId,
            intent: queryState.intent,
            geo_context: queryState.city || queryState.state || 'none',
        });
    };

    const activeFilters = [
        queryState.brand && { key: 'brand' as FilterKey, label: BRAND_DISPLAY[queryState.brand as PhoneBrand] || queryState.brand },
        queryState.condition && { key: 'condition' as FilterKey, label: CONDITION_DISPLAY[queryState.condition]?.label || queryState.condition },
        queryState.ram && { key: 'ram' as FilterKey, label: queryState.ram },
        queryState.storage && { key: 'storage' as FilterKey, label: queryState.storage },
        queryState.state && { key: 'state' as FilterKey, label: queryState.state },
        queryState.city && { key: 'city' as FilterKey, label: queryState.city },
    ].filter(Boolean) as Array<{ key: FilterKey; label: string }>;

    const quickBrands: PhoneBrand[] = ['APPLE', 'SAMSUNG', 'XIAOMI', 'HUAWEI', 'INFINIX', 'TECNO'];
    const selectedIntent = FEED_INTENT_OPTIONS.find((option) => option.id === queryState.intent);

    return (
        <div className="page">
            <header className="home-header">
                <div className="header-top">
                    <div>
                        <h1 className="app-title">Vizzo</h1>
                        <p className="location-text">
                            <MapPin size={13} /> {queryState.state || 'كل الولايات'}
                        </p>
                    </div>
                    <div className="header-badge">
                        <Smartphone size={20} />
                    </div>
                </div>

                <div className="intent-rail-section">
                    <div className="intent-section-header">
                        <h2>ابدأ حسب نيتك</h2>
                        <span>اختيار سريع للتصفح</span>
                    </div>
                    <div className="intent-rail">
                        {FEED_INTENT_OPTIONS.map((intent) => (
                            <button
                                key={intent.id}
                                className={`intent-card ${queryState.intent === intent.id ? 'active' : ''}`}
                                onClick={() => handleIntentSelect(intent.id)}
                            >
                                <strong>{intent.label}</strong>
                                <span>{intent.description}</span>
                            </button>
                        ))}
                    </div>
                </div>

                <div className="search-row">
                    <div className="search-input">
                        <Search size={20} color="var(--text-muted)" />
                        <input
                            type="text"
                            placeholder="ابحث عن هاتف..."
                            value={searchText}
                            onChange={(e) => handleSearch(e.target.value)}
                        />
                    </div>
                    <button
                        className={`filter-btn ${activeFilters.length > 0 ? 'active' : ''}`}
                        onClick={() => setShowFilters(true)}
                    >
                        <SlidersHorizontal size={20} />
                        {activeFilters.length > 0 && <span className="filter-count">{activeFilters.length}</span>}
                    </button>
                </div>

                <div className="quick-filters">
                    {quickBrands.map((brand) => (
                        <button
                            key={brand}
                            className={`chip ${queryState.brand === brand ? 'active' : ''}`}
                            onClick={() => {
                                const nextQuery = normalizeFeedQueryState({
                                    ...queryState,
                                    brand: queryState.brand === brand ? '' : brand,
                                });
                                commitQuery(nextQuery);
                            }}
                        >
                            {BRAND_DISPLAY[brand]}
                        </button>
                    ))}
                </div>
            </header>

            <div className="active-context-bar">
                <div className="context-main">
                    <span className="context-title">السياق النشط</span>
                    <p>
                        {selectedIntent?.label || 'كل الإعلانات'}
                        {' • '}
                        {resultMeta?.geoResolutionSource === 'url' && 'من الرابط'}
                        {resultMeta?.geoResolutionSource === 'preference' && 'من تفضيلك'}
                        {(!resultMeta || resultMeta.geoResolutionSource === 'default') && 'افتراضي'}
                    </p>
                </div>

                {activeFilters.length > 0 && (
                    <div className="active-filters">
                        {activeFilters.map((af) => (
                            <button key={af.key} className="filter-tag" onClick={() => clearFilter(af.key)}>
                                <span>{af.label}</span>
                                <X size={14} />
                            </button>
                        ))}
                        <button className="clear-all" onClick={clearAllFilters}>
                            مسح الكل
                        </button>
                    </div>
                )}
            </div>

            <div className="results-bar">
                <span>{listings.length} إعلان متاح</span>
                {(queryState.state || queryState.city) && (
                    <span className="results-context">
                        <Navigation size={12} />
                        {queryState.city || queryState.state}
                    </span>
                )}
            </div>

            <div className="page-content">
                {loading ? (
                    <div className="product-grid">
                        {Array.from({ length: 6 }).map((_, i) => (
                            <div key={i} className="card product-card">
                                <div className="skeleton" style={{ width: '100%', aspectRatio: '1', borderRadius: 0 }} />
                                <div style={{ padding: 10 }}>
                                    <div className="skeleton" style={{ height: 12, width: '40%', marginBottom: 6 }} />
                                    <div className="skeleton" style={{ height: 14, width: '70%', marginBottom: 6 }} />
                                    <div className="skeleton" style={{ height: 18, width: '50%' }} />
                                </div>
                            </div>
                        ))}
                    </div>
                ) : listings.length === 0 ? (
                    <div className="empty-state">
                        <div className="icon-circle">
                            <Smartphone size={48} color="var(--text-muted)" />
                        </div>
                        <h3>لا توجد إعلانات متاحة</h3>
                        <p>جرّب تغيير الفلاتر أو البحث بكلمات مختلفة</p>
                    </div>
                ) : (
                    <div className="product-grid">
                        {listings.map((product) => (
                            <ProductCard
                                key={product.id}
                                product={product}
                                isFav={isFavorite(product.id)}
                                onToggleFav={() => toggleFavorite(product.id)}
                                onOpen={() => handleFirstDetailOpen(product.id)}
                                originPath={`${location.pathname}${location.search}`}
                            />
                        ))}
                    </div>
                )}
            </div>

            {showFilters && (
                <FilterModal
                    queryState={queryState}
                    onApply={handleApplyFilters}
                    onClose={() => setShowFilters(false)}
                />
            )}

            {showGeoNudge && (
                <GeoNudgeModal
                    onClose={handleGeoNudgeDismiss}
                    onApply={handleGeoNudgeApply}
                />
            )}
        </div>
    );
}

function ProductCard({
    product,
    isFav,
    onToggleFav,
    onOpen,
    originPath,
}: {
    product: Listing;
    isFav: boolean;
    onToggleFav: () => void;
    onOpen: () => void;
    originPath: string;
}) {
    const condInfo = product.condition ? CONDITION_DISPLAY[product.condition] : undefined;
    const isVerifiedMerchant = !!product.seller?.is_verified_merchant;

    return (
        <div className="card product-card">
            <Link
                to={`/product/${product.id}`}
                state={{ from: originPath }}
                className="product-link"
                onClick={onOpen}
            >
                <div className="img-container">
                    <img
                        src={optimizedImageUrl(product.images?.[0], 400)}
                        alt={`${BRAND_DISPLAY[product.brand]} ${product.model}`}
                        loading="lazy"
                        width="400"
                        height="400"
                    />
                    <span className="badge condition-badge" style={{ background: condInfo?.color }}>
                        {getConditionShort(product.condition || 'USED_GOOD')}
                    </span>
                    {product.is_promoted && (
                        <span className="badge promo-badge">
                            <Star size={10} /> مُروَّج
                        </span>
                    )}
                </div>
                <div className="card-body">
                    <span className="brand-label">{BRAND_DISPLAY[product.brand]}</span>
                    <p className="model-name">{product.model}</p>
                    <div className="specs-row">
                        <span>{product.ram}</span>
                        <span className="dot" />
                        <span>{product.storage}</span>
                    </div>
                    <p className="price">{formatPrice(product.price)}</p>
                    <div style={{ marginTop: 6 }}>
                        <span
                            style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                borderRadius: 999,
                                padding: '4px 10px',
                                fontSize: 11,
                                fontWeight: 700,
                                color: isVerifiedMerchant ? '#16A34A' : '#64748B',
                                background: isVerifiedMerchant ? '#DCFCE7' : '#F1F5F9',
                            }}
                        >
                            {isVerifiedMerchant ? 'تاجر موثق' : 'تاجر غير موثق'}
                        </span>
                    </div>
                    <div className="meta-row">
                        <MapPin size={11} />
                        <span className="city">{product.listing_city}</span>
                        <span className="time">{getTimeAgo(product.created_at)}</span>
                    </div>
                </div>
            </Link>
            <button
                className="fav-overlay"
                aria-label={isFav ? 'إزالة من المفضلة' : 'إضافة للمفضلة'}
                onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    onToggleFav();
                }}
            >
                <Heart
                    size={16}
                    fill={isFav ? 'var(--danger)' : 'none'}
                    color={isFav ? 'var(--danger)' : 'white'}
                />
            </button>
        </div>
    );
}

function FilterModal({
    queryState,
    onApply,
    onClose,
}: {
    queryState: FeedQueryState;
    onApply: (f: Partial<ListingFilters>) => void;
    onClose: () => void;
}) {
    const [local, setLocal] = useState<Partial<ListingFilters>>({
        brand: queryState.brand,
        ram: queryState.ram,
        storage: queryState.storage,
        condition: queryState.condition,
        state: queryState.state,
        city: queryState.city,
    });

    useEffect(() => {
        setLocal({
            brand: queryState.brand,
            ram: queryState.ram,
            storage: queryState.storage,
            condition: queryState.condition,
            state: queryState.state,
            city: queryState.city,
        });
    }, [queryState]);

    const apply = () => onApply(local);
    const reset = () => {
        const cleared: Partial<ListingFilters> = {
            brand: '',
            ram: '',
            storage: '',
            condition: '',
            state: '',
            city: '',
        };
        setLocal(cleared);
        onApply(cleared);
    };

    return (
        <div className="modal-overlay" onClick={onClose}>
            <div className="modal-content" onClick={(e) => e.stopPropagation()}>
                <div className="modal-header">
                    <button onClick={onClose}><X size={24} /></button>
                    <h2 className="modal-title">تصفية النتائج</h2>
                    <button onClick={reset} className="btn-danger-text">إعادة تعيين</button>
                </div>

                <div style={{ padding: '8px 0 24px' }}>
                    <h4 className="filter-section-title">الولاية</h4>
                    <div className="filter-options">
                        {Object.keys(STATES_CITIES).map((candidateState) => (
                            <button
                                key={candidateState}
                                className={`chip ${local.state === candidateState ? 'active' : ''}`}
                                onClick={() =>
                                    setLocal({
                                        ...local,
                                        state: local.state === candidateState ? '' : candidateState,
                                        city: '',
                                    })
                                }
                            >
                                {candidateState}
                            </button>
                        ))}
                    </div>

                    {local.state && STATES_CITIES[local.state] && (
                        <>
                            <h4 className="filter-section-title">المدينة</h4>
                            <div className="filter-options">
                                {STATES_CITIES[local.state].map((candidateCity) => (
                                    <button
                                        key={candidateCity}
                                        className={`chip ${local.city === candidateCity ? 'active' : ''}`}
                                        onClick={() =>
                                            setLocal({
                                                ...local,
                                                city: local.city === candidateCity ? '' : candidateCity,
                                            })
                                        }
                                    >
                                        {candidateCity}
                                    </button>
                                ))}
                            </div>
                        </>
                    )}

                    <h4 className="filter-section-title">الشركة المصنعة</h4>
                    <div className="filter-options">
                        {BRANDS.map((brand) => (
                            <button
                                key={brand}
                                className={`chip ${local.brand === brand ? 'active' : ''}`}
                                onClick={() =>
                                    setLocal({
                                        ...local,
                                        brand: local.brand === brand ? '' : brand,
                                    })
                                }
                            >
                                {BRAND_DISPLAY[brand]}
                            </button>
                        ))}
                    </div>

                    <h4 className="filter-section-title">حالة الجهاز</h4>
                    <div className="filter-options">
                        {CONDITIONS.map((condition) => (
                            <button
                                key={condition}
                                className={`chip ${local.condition === condition ? 'active' : ''}`}
                                onClick={() =>
                                    setLocal({
                                        ...local,
                                        condition: local.condition === condition ? '' : condition,
                                    })
                                }
                            >
                                {CONDITION_DISPLAY[condition].label}
                            </button>
                        ))}
                    </div>

                    <h4 className="filter-section-title">الرام</h4>
                    <div className="filter-options">
                        {RAM_OPTIONS.map((ram) => (
                            <button
                                key={ram}
                                className={`chip ${local.ram === ram ? 'active' : ''}`}
                                onClick={() =>
                                    setLocal({
                                        ...local,
                                        ram: local.ram === ram ? '' : ram,
                                    })
                                }
                            >
                                {ram}
                            </button>
                        ))}
                    </div>

                    <h4 className="filter-section-title">سعة التخزين</h4>
                    <div className="filter-options">
                        {STORAGE_OPTIONS.map((storage) => (
                            <button
                                key={storage}
                                className={`chip ${local.storage === storage ? 'active' : ''}`}
                                onClick={() =>
                                    setLocal({
                                        ...local,
                                        storage: local.storage === storage ? '' : storage,
                                    })
                                }
                            >
                                {storage}
                            </button>
                        ))}
                    </div>
                </div>

                <button className="btn btn-primary" style={{ width: '100%', marginBottom: 16 }} onClick={apply}>
                    تطبيق الفلاتر
                </button>
            </div>
        </div>
    );
}

function GeoNudgeModal({
    onClose,
    onApply,
}: {
    onClose: () => void;
    onApply: (state: string, city: string) => void;
}) {
    const [state, setState] = useState('');
    const [city, setCity] = useState('');

    return (
        <div className="modal-overlay" onClick={onClose}>
            <div className="modal-content geo-nudge-modal" onClick={(e) => e.stopPropagation()}>
                <div className="geo-nudge-header">
                    <div>
                        <h3>خصص السوق حسب موقعك</h3>
                        <p>اختيار الولاية يساعدنا في إظهار العروض الأقرب خلال أول دقيقة.</p>
                    </div>
                    <button className="geo-nudge-close" onClick={onClose} aria-label="إغلاق">
                        <X size={20} />
                    </button>
                </div>

                <div className="geo-nudge-body">
                    <h4 className="filter-section-title">الولاية</h4>
                    <div className="filter-options">
                        {Object.keys(STATES_CITIES).map((candidateState) => (
                            <button
                                key={candidateState}
                                className={`chip ${state === candidateState ? 'active' : ''}`}
                                onClick={() => {
                                    setState((prev) => (prev === candidateState ? '' : candidateState));
                                    setCity('');
                                }}
                            >
                                {candidateState}
                            </button>
                        ))}
                    </div>

                    {state && (
                        <>
                            <h4 className="filter-section-title">المدينة (اختياري)</h4>
                            <div className="filter-options">
                                {(STATES_CITIES[state] || []).map((candidateCity) => (
                                    <button
                                        key={candidateCity}
                                        className={`chip ${city === candidateCity ? 'active' : ''}`}
                                        onClick={() =>
                                            setCity((prev) => (prev === candidateCity ? '' : candidateCity))
                                        }
                                    >
                                        {candidateCity}
                                    </button>
                                ))}
                            </div>
                        </>
                    )}
                </div>

                <div className="geo-nudge-actions">
                    <button className="btn btn-outline" onClick={onClose}>لاحقاً</button>
                    <button
                        className="btn btn-primary"
                        disabled={!state}
                        onClick={() => onApply(state, city)}
                    >
                        حفظ وتخصيص النتائج
                    </button>
                </div>
            </div>
        </div>
    );
}
