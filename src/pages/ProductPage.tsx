import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useParams, useNavigate, useLocation } from 'react-router';
import { ArrowRight, Heart, MessageCircle, Phone, MapPin, Clock, Shield, Cpu, HardDrive, Smartphone, Building2, BadgeCheck } from 'lucide-react';
import { useListingsStore } from '@/store/listingsStore';
import { useFavoritesStore } from '@/store/favoritesStore';
import { useAuthStore } from '@/store/authStore';
import { BRAND_DISPLAY, CONDITION_DISPLAY } from '@/types';
import type { Listing, Profile } from '@/types';
import { getAdditionalSpecLabel } from '@/features/listings/brandSpecs';
import { formatPrice, getTimeAgo, safeImageUrl, optimizedImageUrl } from '@/lib/utils';
import { trackLead } from '@/lib/analytics';
import './ProductPage.css';

interface ProductPageProps {
    /**
     * Pre-fetched listing injected by the SSR loader in `product.$id.tsx`.
     * When present the component skips the client-side Supabase call entirely,
     * eliminating the loading skeleton flash (CLS) and a redundant network round-trip.
     */
    initialListing?: Listing & { seller?: Profile };
}

interface ProductMediaBlockProps {
    images: string[];
    model: string;
    isFavorite: boolean;
    onBack: () => void;
    onToggleFavorite: () => void;
}

function ProductMediaBlock({
    images,
    model,
    isFavorite,
    onBack,
    onToggleFavorite,
}: ProductMediaBlockProps) {
    const [activeSlide, setActiveSlide] = useState(0);
    const trackRef = useRef<HTMLDivElement | null>(null);
    const rafRef = useRef<number | null>(null);

    const mediaItems = images.length > 0
        ? images.map((url) => optimizedImageUrl(url, 920, {
            fit: 'limit',
            format: 'webp',
            quality: 'auto:eco',
        }))
        : [safeImageUrl(null)];

    const handleTrackScroll = () => {
        if (rafRef.current !== null) return;

        rafRef.current = requestAnimationFrame(() => {
            const node = trackRef.current;
            if (!node) {
                rafRef.current = null;
                return;
            }

            const frameWidth = Math.max(node.clientWidth, 1);
            const nextIndex = Math.round(node.scrollLeft / frameWidth);
            const boundedIndex = Math.min(Math.max(nextIndex, 0), mediaItems.length - 1);

            setActiveSlide((current) => (current === boundedIndex ? current : boundedIndex));
            rafRef.current = null;
        });
    };

    useEffect(() => () => {
        if (rafRef.current !== null) {
            cancelAnimationFrame(rafRef.current);
        }
    }, []);

    return (
        <section className="relative isolate overflow-hidden border-b border-slate-200/70 bg-slate-100">
            <div
                ref={trackRef}
                onScroll={handleTrackScroll}
                className="flex snap-x snap-mandatory overflow-x-auto touch-pan-x [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden"
                aria-label="صور المنتج"
            >
                {mediaItems.map((img, index) => (
                    <figure key={index} className="relative min-w-full snap-start">
                        <div className="relative aspect-[4/3] w-full overflow-hidden bg-gradient-to-br from-slate-200 via-slate-50 to-slate-300 md:aspect-square">
                            <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_30%_20%,rgba(255,255,255,0.75),rgba(226,232,240,0.95))]" />
                            <img
                                src={img}
                                alt={`${model} - صورة ${index + 1}`}
                                width="920"
                                height="920"
                                className="relative z-10 h-full w-full object-contain p-3 md:p-4"
                            />
                        </div>
                    </figure>
                ))}
            </div>

            <button
                className="absolute top-4 end-4 inline-flex h-10 w-10 items-center justify-center rounded-full border border-slate-200 bg-white/90 text-slate-800 shadow-sm backdrop-blur"
                onClick={onBack}
                aria-label="الرجوع"
            >
                <ArrowRight size={22} />
            </button>

            <button
                className="absolute top-4 start-4 inline-flex h-10 w-10 items-center justify-center rounded-full border border-slate-200 bg-white/90 text-slate-800 shadow-sm backdrop-blur"
                onClick={onToggleFavorite}
                aria-label={isFavorite ? 'إزالة من المفضلة' : 'إضافة للمفضلة'}
            >
                <Heart size={20} fill={isFavorite ? 'var(--danger)' : 'none'} color={isFavorite ? 'var(--danger)' : 'currentColor'} />
            </button>

            {mediaItems.length > 1 && (
                <div className="flex items-center justify-center gap-1.5 border-t border-slate-200/70 bg-white/90 px-4 py-3 backdrop-blur-sm">
                    {mediaItems.map((_, index) => (
                        <span
                            key={index}
                            className={`h-1.5 rounded-full transition-all ${activeSlide === index ? 'w-5 bg-slate-900' : 'w-2 bg-slate-300'}`}
                            aria-hidden="true"
                        />
                    ))}
                </div>
            )}
        </section>
    );
}

interface ProductMetaBlockProps {
    title: string;
    price: string;
    conditionLabel: string;
    conditionColor: string;
}

function ProductMetaBlock({ title, price, conditionLabel, conditionColor }: ProductMetaBlockProps) {
    return (
        <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="flex items-start gap-3">
                <div className="min-w-0">
                    <h1 className="text-xl font-extrabold leading-tight text-slate-900 md:text-2xl">{title}</h1>
                    <p className="mt-3 text-[2rem] font-black leading-none tracking-tight text-slate-900 md:text-[2.5rem]">
                        {price}
                    </p>
                </div>
                <span
                    className="ms-auto inline-flex max-w-[52%] items-center justify-center rounded-full px-3 py-1 text-center text-xs font-bold leading-4 text-white shadow-sm"
                    style={{ backgroundColor: conditionColor }}
                >
                    {conditionLabel}
                </span>
            </div>
        </section>
    );
}

interface SellerTrustCardProps {
    seller?: Profile;
    fallbackCity: string | null;
}

function SellerTrustCard({ seller, fallbackCity }: SellerTrustCardProps) {
    const isVerified = !!seller?.is_verified_merchant;
    const sellerName = seller?.full_name || 'بائع';
    const sellerInitial = sellerName.charAt(0) || '?';
    const city = seller?.city_locality || fallbackCity || 'غير محدد';

    return (
        <section
            className={`mt-4 rounded-2xl border p-4 shadow-sm transition-all hover:shadow-md ${isVerified ? 'border-emerald-300 bg-emerald-50/60' : 'border-slate-200 bg-white'}`}
            aria-label="بطاقة البائع"
        >
            <div className="flex items-start gap-3">
                <div className="relative">
                    <div className={`inline-flex h-12 w-12 items-center justify-center rounded-full text-lg font-black ${isVerified ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 text-slate-700'}`}>
                        {sellerInitial}
                    </div>
                    {isVerified && (
                        <span className="absolute -bottom-1 -end-1 inline-flex h-5 w-5 items-center justify-center rounded-full bg-emerald-600 text-white ring-2 ring-white">
                            <BadgeCheck size={12} />
                        </span>
                    )}
                </div>

                <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                        <h2 className="max-w-full truncate text-base font-bold text-slate-900">{sellerName}</h2>
                        <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold ${isVerified ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 text-slate-600'}`}>
                            {isVerified ? <BadgeCheck size={12} /> : <Shield size={12} />}
                            {isVerified ? 'تاجر موثق' : 'تاجر غير موثق'}
                        </span>
                    </div>

                    <div className="mt-2 inline-flex items-center gap-1 rounded-full bg-white/85 px-2 py-1 text-xs font-medium text-slate-600 ring-1 ring-inset ring-slate-200">
                        <MapPin size={12} />
                        <span>{city}</span>
                    </div>
                </div>
            </div>
        </section>
    );
}

interface ProductSpecsGridProps {
    product: Listing;
    conditionLabel: string;
    conditionColor: string;
}

function ProductSpecsGrid({ product, conditionLabel, conditionColor }: ProductSpecsGridProps) {
    const additionalSpecs = Object.entries(product.additional_specs || {}).filter(([, value]) => {
        if (value === null || value === undefined) return false;
        if (typeof value === 'string') return value.trim().length > 0;
        return true;
    });

    const formatAdditionalSpecValue = (key: string, value: string | number | boolean) => {
        if (typeof value === 'boolean') return value ? 'نعم' : 'لا';
        if (typeof value === 'number') {
            if (key.endsWith('_percent')) return `${value}%`;
            if (key.endsWith('_mah')) return `${value} mAh`;
            if (key.endsWith('_hz')) return `${value} Hz`;
            if (key.endsWith('_watt')) return `${value} W`;
        }
        return String(value);
    };

    const items: Array<{ key: string; label: string; value: string; icon: ReactNode; valueColor?: string }> = [
        {
            key: 'ram',
            label: 'الرام',
            value: product.ram || 'غير محدد',
            icon: <Cpu size={14} className="text-blue-700" />,
        },
        {
            key: 'storage',
            label: 'التخزين',
            value: product.storage || 'غير محدد',
            icon: <HardDrive size={14} className="text-emerald-700" />,
        },
        {
            key: 'condition',
            label: 'الحالة',
            value: conditionLabel,
            valueColor: conditionColor,
            icon: <Smartphone size={14} className="text-amber-700" />,
        },
        {
            key: 'brand',
            label: 'العلامة',
            value: BRAND_DISPLAY[product.brand],
            icon: <Building2 size={14} className="text-indigo-700" />,
        },
        {
            key: 'city',
            label: 'المدينة',
            value: product.listing_city || 'غير محدد',
            icon: <MapPin size={14} className="text-slate-700" />,
        },
    ];

    return (
        <>
            <section className="mt-4 rounded-2xl border border-slate-200 bg-slate-50 p-3 shadow-sm">
                <h3 className="mb-2 text-sm font-bold text-slate-800">المواصفات الأساسية</h3>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                    {items.map((item) => (
                        <div key={item.key} className="rounded-xl border border-slate-200 bg-white px-2.5 py-2">
                            <div className="flex flex-row-reverse items-center justify-end gap-1.5 text-[11px] font-semibold text-slate-500">
                                <span className="inline-flex h-6 w-6 items-center justify-center rounded-lg bg-slate-100">
                                    {item.icon}
                                </span>
                                <span>{item.label}</span>
                            </div>
                            <p className="mt-1 break-words text-sm font-bold leading-tight text-slate-800" style={item.valueColor ? { color: item.valueColor } : undefined}>
                                {item.value}
                            </p>
                        </div>
                    ))}
                </div>
            </section>

            {additionalSpecs.length > 0 && (
                <section className="mt-4 rounded-2xl border border-slate-200 bg-white p-3 shadow-sm">
                    <h3 className="mb-2 text-sm font-bold text-slate-800">مواصفات إضافية</h3>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        {additionalSpecs.map(([key, value]) => (
                            <div key={key} className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2">
                                <p className="text-[11px] font-semibold text-slate-500">{getAdditionalSpecLabel(key, product.brand)}</p>
                                <p className="mt-1 break-words text-sm font-bold text-slate-800">
                                    {formatAdditionalSpecValue(key, value)}
                                </p>
                            </div>
                        ))}
                    </div>
                </section>
            )}
        </>
    );
}

interface ProductActionBarProps {
    status: Listing['status'];
    isFavorite: boolean;
    onWhatsApp: () => void;
    onCall: () => void;
    onToggleFavorite: () => void;
}

function ProductActionBar({ status, isFavorite, onWhatsApp, onCall, onToggleFavorite }: ProductActionBarProps) {
    if (status !== 'ACTIVE') {
        return (
            <div className="sticky bottom-0 z-50 border-t border-slate-200 bg-slate-100/95 px-4 pb-[calc(env(safe-area-inset-bottom,0px)+0.75rem)] pt-3 backdrop-blur">
                <div className="mx-auto max-w-3xl rounded-xl bg-white px-4 py-3 text-center text-sm font-semibold text-slate-500">
                    هذا الإعلان لم يعد متاحاً
                </div>
            </div>
        );
    }

    return (
        <div className="sticky bottom-0 z-50 border-t border-slate-200 bg-white/95 px-4 pb-[calc(env(safe-area-inset-bottom,0px)+0.75rem)] pt-3 backdrop-blur supports-[backdrop-filter]:bg-white/85">
            <div className="mx-auto flex w-full max-w-3xl items-center gap-2">
                <button
                    className="btn btn-whatsapp flex-1 px-3 py-3 text-sm transition-all duration-150 hover:brightness-95 active:scale-95"
                    onClick={onWhatsApp}
                >
                    <MessageCircle size={20} /> واتساب
                </button>

                <button
                    className="btn btn-primary flex-1 px-3 py-3 text-sm transition-all duration-150 hover:brightness-95 active:scale-95"
                    onClick={onCall}
                >
                    <Phone size={20} /> اتصال
                </button>

                <button
                    className={`inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border transition-all duration-150 active:scale-95 ${isFavorite ? 'border-rose-200 bg-rose-50 text-rose-600' : 'border-slate-200 bg-slate-100 text-slate-500 hover:bg-slate-200'}`}
                    onClick={onToggleFavorite}
                    aria-label={isFavorite ? 'إزالة من المفضلة' : 'إضافة للمفضلة'}
                >
                    <Heart size={20} fill={isFavorite ? 'currentColor' : 'none'} />
                </button>
            </div>
        </div>
    );
}

export default function ProductPage({ initialListing }: ProductPageProps) {
    const { id } = useParams<{ id: string }>();
    const navigate = useNavigate();
    const location = useLocation();
    const { currentListing, loading, fetchListing, setCurrentListing } = useListingsStore();
    const { isFavorite, toggleFavorite } = useFavoritesStore();
    const { requireAuth } = useAuthStore();

    useEffect(() => {
        if (initialListing) {
            // SSR data is available — seed the store and skip the network call.
            setCurrentListing(initialListing);
        } else if (id) {
            fetchListing(id);
        }
    }, [id, initialListing, fetchListing, setCurrentListing]);

    useEffect(() => {
        // product is derived below; track after it's available
        const product = initialListing ?? currentListing;
        if (product && id) {
            trackLead(id, product.merchant_id, 'VIEW');
        }
    }, [currentListing, initialListing, id]);

    // Prefer SSR-injected data (zero latency, no flash) over Zustand store.
    const displayListing = initialListing ?? currentListing;

    if ((loading && !displayListing) || !displayListing) {
        return (
            <div className="product-page">
                <div className="skeleton" style={{ width: '100%', height: '80vw', maxHeight: 500, borderRadius: 0 }} />
                <div style={{ padding: 16 }}>
                    <div className="skeleton" style={{ height: 32, width: '40%', marginBottom: 8 }} />
                    <div className="skeleton" style={{ height: 24, width: '60%', marginBottom: 16 }} />
                    <div className="skeleton" style={{ height: 80, width: '100%', marginBottom: 16 }} />
                    <div className="skeleton" style={{ height: 120, width: '100%' }} />
                </div>
            </div>
        );
    }

    const product = displayListing;
    const seller = product.seller;
    const condInfo = product.condition ? CONDITION_DISPLAY[product.condition] : undefined;
    const conditionLabel = condInfo?.label ?? 'غير محدد';
    const conditionColor = condInfo?.color ?? '#64748B';
    const fav = isFavorite(product.id);

    const handleBack = () => {
        const from = (location.state as { from?: string } | null)?.from;
        if (from && typeof from === 'string' && from.startsWith('/')) {
            navigate(from, { replace: true });
            return;
        }

        if (typeof window !== 'undefined' && window.history.length > 1) {
            navigate(-1);
            return;
        }

        navigate('/', { replace: true });
    };

    const handleWhatsAppConversion = async (listingId: string, merchantId: string) => {
        const phone = seller?.whatsapp_number || seller?.phone_number;
        if (!phone) {
            alert('البائع لم يضف رقم واتساب بعد');
            return;
        }
        const cleanPhone = phone.replace(/[^0-9]/g, '');
        if (!cleanPhone || cleanPhone.length < 9) {
            alert('رقم الواتساب غير صالح');
            return;
        }
        const msg = encodeURIComponent(
            `مرحباً، بخصوص إعلانك للهاتف ${BRAND_DISPLAY[product.brand]} ${product.model} بسعر ${formatPrice(product.price)} على منصة Vizzo.`
        );

        // TODO: [Analytics] Dispatch conversion event to Supabase/Zustand telemetry pipeline
        // Payload should include listingId and merchantId for merchant-level ROI attribution.
        await trackLead(listingId, merchantId, 'WHATSAPP_CLICK');

        window.open(`https://wa.me/${cleanPhone}?text=${msg}`, '_blank');
    };

    const handleCallConversion = async (listingId: string, merchantId: string) => {
        const phone = seller?.phone_number;
        if (!phone) {
            alert('البائع لم يضف رقم هاتف بعد');
            return;
        }

        // TODO: [Analytics] Dispatch conversion event to Supabase/Zustand telemetry pipeline
        // Payload should include listingId and merchantId for merchant-level ROI attribution.
        await trackLead(listingId, merchantId, 'CALL_CLICK');

        window.open(`tel:${phone}`);
    };

    return (
        <div className="product-page">
            <div className="product-scroll">
                <ProductMediaBlock
                    images={product.images || []}
                    model={`${BRAND_DISPLAY[product.brand]} ${product.model}`}
                    isFavorite={fav}
                    onBack={handleBack}
                    onToggleFavorite={() => toggleFavorite(product.id)}
                />

                {/* Content */}
                <div className="mx-auto w-full max-w-3xl ps-4 pe-4 pb-6 pt-4">
                    <ProductMetaBlock
                        title={`${BRAND_DISPLAY[product.brand]} ${product.model}`}
                        price={formatPrice(product.price)}
                        conditionLabel={conditionLabel}
                        conditionColor={conditionColor}
                    />

                    <SellerTrustCard seller={seller} fallbackCity={product.listing_city} />

                    <ProductSpecsGrid
                        product={product}
                        conditionLabel={conditionLabel}
                        conditionColor={conditionColor}
                    />

                    {/* Description */}
                    {product.description && (
                        <div className="desc-section">
                            <h3>ملاحظات البائع</h3>
                            <p>{product.description}</p>
                        </div>
                    )}

                    {/* Location */}
                    <div className="location-card">
                        <MapPin size={20} color="var(--primary)" />
                        <div>
                            <span className="loc-label">الموقع</span>
                            <span className="loc-value">{product.listing_city}، {product.listing_state}</span>
                        </div>
                    </div>

                    {/* Time */}
                    <div className="time-row">
                        <Clock size={16} color="var(--text-muted)" />
                        <span>نُشر {getTimeAgo(product.created_at)}</span>
                    </div>
                </div>
            </div>

            <ProductActionBar
                status={product.status}
                isFavorite={fav}
                onWhatsApp={() => requireAuth(() => { void handleWhatsAppConversion(product.id, product.merchant_id); })}
                onCall={() => requireAuth(() => { void handleCallConversion(product.id, product.merchant_id); })}
                onToggleFavorite={() => toggleFavorite(product.id)}
            />
        </div>
    );
}
