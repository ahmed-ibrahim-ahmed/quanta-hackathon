import { useState, useEffect } from 'react';
import { Link, useLocation } from 'react-router';
import {
    Eye, MessageCircle, Phone as PhoneIcon, TrendingUp, TrendingDown, Minus,
    Plus, Star, ShoppingBag, Award, Package,
} from 'lucide-react';
import { useMerchantStore } from '@/store/merchantStore';
import { BRAND_DISPLAY, type PhoneBrand } from '@/types';
import { formatPrice, optimizedImageUrl } from '@/lib/utils';
import MiniBarChart from './components/MiniBarChart';
import OpportunityQueue from './components/OpportunityQueue';
import DashboardSectionErrorBoundary from './components/DashboardSectionErrorBoundary';
import '../Dashboard.css';

interface OverviewTabProps {
    merchantId: string;
}

export default function OverviewTab({ merchantId }: OverviewTabProps) {
    const location = useLocation();
    const {
        stats,
        listingPerformance,
        statsInitialized,
        performanceInitialized,
        fetchMerchantStats,
        fetchListingPerformance,
        fetchDailyAnalytics,
        dailyAnalytics
    } = useMerchantStore();
    const [bootstrapping, setBootstrapping] = useState(true);

    const shouldBootstrap = !statsInitialized || !performanceInitialized || dailyAnalytics.length === 0;

    useEffect(() => {
        let cancelled = false;

        if (!shouldBootstrap) {
            setBootstrapping(false);
            return;
        }

        setBootstrapping(true);
        Promise.all([
            fetchMerchantStats(merchantId),
            fetchListingPerformance(merchantId),
            fetchDailyAnalytics(merchantId, 7),
        ]).finally(() => {
            if (!cancelled) setBootstrapping(false);
        });

        return () => {
            cancelled = true;
        };
    }, [
        merchantId,
        shouldBootstrap,
        fetchMerchantStats,
        fetchListingPerformance,
        fetchDailyAnalytics,
    ]);

    if (bootstrapping && !stats) {
        return (
            <div className="dashboard-skeleton">
                <div className="skeleton-kpi-grid">
                    {[1, 2, 3, 4].map(i => <div key={i} className="skeleton skeleton-kpi" />)}
                </div>
                <div className="skeleton skeleton-chart" />
                <div className="skeleton skeleton-list" />
            </div>
        );
    }

    if (!stats) return null;

    const topPerformers = listingPerformance.slice(0, 5);

    const ChangeIndicator = ({ value }: { value: number }) => {
        if (value > 0) return (
            <span className="kpi-change up"><TrendingUp size={12} /> +{value}%</span>
        );
        if (value < 0) return (
            <span className="kpi-change down"><TrendingDown size={12} /> {value}%</span>
        );
        return <span className="kpi-change neutral"><Minus size={12} /> 0%</span>;
    };

    return (
        <>
            {/* KPI Cards */}
            <div className="kpi-grid">
                <div className="kpi-card views">
                    <div className="kpi-icon"><Eye size={20} /></div>
                    <div className="kpi-value">{stats.total_views.toLocaleString('ar-SA')}</div>
                    <div className="kpi-label">مشاهدة</div>
                    <ChangeIndicator value={stats.views_change} />
                </div>
                <div className="kpi-card whatsapp">
                    <div className="kpi-icon"><MessageCircle size={20} /></div>
                    <div className="kpi-value">{stats.total_whatsapp.toLocaleString('ar-SA')}</div>
                    <div className="kpi-label">واتساب</div>
                    <ChangeIndicator value={stats.whatsapp_change} />
                </div>
                <div className="kpi-card calls">
                    <div className="kpi-icon"><PhoneIcon size={20} /></div>
                    <div className="kpi-value">{stats.total_calls.toLocaleString('ar-SA')}</div>
                    <div className="kpi-label">مكالمات</div>
                    <ChangeIndicator value={stats.calls_change} />
                </div>
                <div className="kpi-card conversion">
                    <div className="kpi-icon"><TrendingUp size={20} /></div>
                    <div className="kpi-value">{stats.conversion_rate}%</div>
                    <div className="kpi-label">معدل التحويل</div>
                </div>
            </div>

            <DashboardSectionErrorBoundary title="تعذر تحميل مركز الفرص">
                <OpportunityQueue
                    merchantId={merchantId}
                    title="مركز الفرص الذكي"
                    subtitle="توصيات عملية مرتبة حسب العائد المتوقع"
                    limit={3}
                />
            </DashboardSectionErrorBoundary>

            {/* Summary Cards */}
            <div className="summary-grid">
                <div className="summary-card">
                    <div className="summary-icon" style={{ background: 'rgba(16, 185, 129, 0.1)' }}>
                        <ShoppingBag size={22} color="var(--success)" />
                    </div>
                    <div className="summary-info">
                        <div className="summary-value">{stats.total_active}</div>
                        <div className="summary-label">إعلان نشط</div>
                    </div>
                </div>
                <div className="summary-card">
                    <div className="summary-icon" style={{ background: 'var(--background-secondary)' }}>
                        <Award size={22} color="var(--text-muted)" />
                    </div>
                    <div className="summary-info">
                        <div className="summary-value">{stats.total_sold}</div>
                        <div className="summary-label">تم بيعه</div>
                    </div>
                </div>
            </div>

            {/* Mini Chart — Last 7 days */}
            {dailyAnalytics.length > 0 && (
                <MiniBarChart data={dailyAnalytics} title="النشاط — آخر 7 أيام" />
            )}

            {/* Top Performers */}
            {topPerformers.length > 0 && (
                <div className="top-performers">
                    <div className="top-performers-header">
                        <Star size={16} color="var(--accent)" />
                        الإعلانات الأكثر أداءً
                    </div>
                    {topPerformers.map((item, index) => (
                        <Link
                            to={`/product/${item.listing_id}`}
                            state={{ from: `${location.pathname}${location.search}` }}
                            key={item.listing_id}
                            className="top-performer-item"
                        >
                            <div className={`top-performer-rank ${index === 0 ? 'gold' : index === 1 ? 'silver' : index === 2 ? 'bronze' : ''}`}>
                                {index + 1}
                            </div>
                            <img
                                src={optimizedImageUrl(item.images?.[0], 200)}
                                alt={item.model}
                                className="top-performer-img"
                            />
                            <div className="top-performer-info">
                                <div className="top-performer-name">
                                    {BRAND_DISPLAY[item.brand as PhoneBrand]} {item.model}
                                </div>
                                <div className="top-performer-stats">
                                    <span className="top-performer-stat">
                                        <Eye size={12} /> {item.views}
                                    </span>
                                    <span className="top-performer-stat">
                                        <MessageCircle size={12} /> {item.whatsapp_clicks}
                                    </span>
                                    <span className="top-performer-stat">
                                        <PhoneIcon size={12} /> {item.call_clicks}
                                    </span>
                                </div>
                            </div>
                            <span style={{ fontSize: 14, fontWeight: 700, color: 'var(--primary)' }}>
                                {formatPrice(item.price)}
                            </span>
                        </Link>
                    ))}
                </div>
            )}

            {topPerformers.length === 0 && (
                <div className="dashboard-empty">
                    <div className="dashboard-empty-icon">
                        <Package size={36} color="var(--primary)" />
                    </div>
                    <h3>لا توجد إعلانات بعد</h3>
                    <p>أضف إعلانك الأول لبدء تتبع أداء مبيعاتك</p>
                    <Link to="/sell" className="btn btn-primary" style={{ marginTop: 16 }}>
                        <Plus size={18} /> إضافة إعلان
                    </Link>
                </div>
            )}
        </>
    );
}
