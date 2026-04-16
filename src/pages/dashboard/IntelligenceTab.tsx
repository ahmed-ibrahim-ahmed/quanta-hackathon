import { useState, useEffect, useMemo } from 'react';
import {
    Eye, MessageCircle, Phone as PhoneIcon, Heart,
    AlertTriangle, Bell,
} from 'lucide-react';
import { useMerchantStore } from '@/store/merchantStore';
import { useAuthStore } from '@/store/authStore';
import { supabase } from '@/lib/supabase';
import { hasAdvancedMerchantAccess } from '@/lib/subscription';
import { BRAND_DISPLAY, type PhoneBrand } from '@/types';
import { formatPrice, optimizedImageUrl } from '@/lib/utils';
import FunnelChart from './components/FunnelChart';
import FeatureGate from './components/FeatureGate';
import OpportunityQueue from './components/OpportunityQueue';
import DashboardSectionErrorBoundary from './components/DashboardSectionErrorBoundary';

/**
 * Intelligence Tab — Conversion analytics, funnel, velocity benchmarking, retargeting.
 * Spec reference: Part 3 (Module 2 — Conversion Intelligence)
 */
export default function IntelligenceTab({ merchantId }: { merchantId: string }) {
    const user = useAuthStore(s => s.user);
    const {
        stats,
        listingPerformance,
        statsInitialized,
        performanceInitialized,
        fetchMerchantStats,
        fetchListingPerformance,
    } = useMerchantStore();
    const [bootstrapping, setBootstrapping] = useState(true);
    const [favoriteCounts, setFavoriteCounts] = useState<Record<string, number>>({});
    const [totalFavorites, setTotalFavorites] = useState(0);

    const isLocked = !hasAdvancedMerchantAccess(user);
    const shouldBootstrap = !statsInitialized || !performanceInitialized;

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
        ]).finally(() => {
            if (!cancelled) setBootstrapping(false);
        });

        return () => {
            cancelled = true;
        };
    }, [merchantId, shouldBootstrap, fetchMerchantStats, fetchListingPerformance]);

    // Fetch favorite counts per listing
    useEffect(() => {
        if (bootstrapping || listingPerformance.length === 0) return;

        const fetchFavCounts = async () => {
            const listingIds = listingPerformance.map(l => l.listing_id);

            const { data } = await supabase
                .from('user_favorites')
                .select('listing_id')
                .in('listing_id', listingIds)
                .limit(1000); // P2-07: Prevent unbounded results for popular listings

            if (data) {
                const counts: Record<string, number> = {};
                data.forEach(f => {
                    counts[f.listing_id] = (counts[f.listing_id] || 0) + 1;
                });
                setFavoriteCounts(counts);
                setTotalFavorites(Object.values(counts).reduce((s, c) => s + c, 0));
            }
        };

        fetchFavCounts();
    }, [bootstrapping, listingPerformance]);

    // Account-level averages for velocity benchmarking
    const accountAvg = useMemo(() => {
        if (listingPerformance.length === 0) return { views: 0, clicks: 0 };
        const totalViews = listingPerformance.reduce((s, l) => s + l.views, 0);
        const totalClicks = listingPerformance.reduce((s, l) => s + l.whatsapp_clicks + l.call_clicks, 0);
        return {
            views: Math.round(totalViews / listingPerformance.length),
            clicks: Math.round(totalClicks / listingPerformance.length),
        };
    }, [listingPerformance]);

    // Compute per-listing velocity
    const listingsWithVelocity = useMemo(() => {
        return listingPerformance.map(l => {
            const daysSinceCreation = Math.max(
                1,
                Math.floor((Date.now() - new Date(l.created_at).getTime()) / (1000 * 60 * 60 * 24))
            );
            const dailyViews = l.views / daysSinceCreation;
            const avgDailyViews = accountAvg.views > 0
                ? accountAvg.views / Math.max(1, daysSinceCreation)
                : 0;
            const velocityDiff = avgDailyViews > 0
                ? Math.round(((dailyViews - avgDailyViews) / avgDailyViews) * 100)
                : 0;

            const clicks = l.whatsapp_clicks + l.call_clicks;
            const convRate = l.views > 0 ? (clicks / l.views) * 100 : 0;
            const favCount = favoriteCounts[l.listing_id] || 0;

            return {
                ...l,
                dailyViews: Math.round(dailyViews * 10) / 10,
                velocityDiff,
                convRate: Math.round(convRate * 10) / 10,
                favCount,
                lowConversion: l.views > 10 && convRate < 1,
            };
        }).sort((a, b) => b.views - a.views);
    }, [listingPerformance, accountAvg, favoriteCounts]);

    if (bootstrapping && !stats) {
        return (
            <div className="dashboard-skeleton">
                <div className="skeleton skeleton-chart" style={{ height: 200 }} />
                <div className="skeleton skeleton-list" />
            </div>
        );
    }

    if (!stats) return null;

    const totalClicks = stats.total_whatsapp + stats.total_calls;

    return (
        <FeatureGate isLocked={isLocked} feature="التحليلات المتقدمة">
            {/* Micro-Funnel */}
            <div className="intel-section">
                <h3 className="dashboard-section-title">
                    <Eye size={18} /> القمع التشخيصي
                </h3>
                <FunnelChart
                    views={stats.total_views}
                    favorites={totalFavorites}
                    clicks={totalClicks}
                />
            </div>

            <DashboardSectionErrorBoundary title="تعذر تحميل قائمة الفرص">
                <OpportunityQueue
                    merchantId={merchantId}
                    title="قائمة الفرص الموصى بها"
                    subtitle="أولوية تنفيذية مبنية على التحويل، التفاعل، وجودة البيانات"
                    limit={4}
                    className="intel-section"
                />
            </DashboardSectionErrorBoundary>

            {/* Per-Listing Performance Table */}
            <div className="intel-section">
                <h3 className="dashboard-section-title">
                    <AlertTriangle size={18} /> أداء الإعلانات مع التشخيص
                </h3>

                {listingsWithVelocity.length === 0 ? (
                    <div className="dashboard-empty">
                        <p>لا توجد بيانات أداء بعد</p>
                    </div>
                ) : (
                    <div className="intel-listing-table">
                        {listingsWithVelocity.map(item => (
                            <div
                                key={item.listing_id}
                                className={`intel-listing-row ${item.lowConversion ? 'flagged' : ''}`}
                            >
                                <img
                                    src={optimizedImageUrl(item.images?.[0], 100)}
                                    alt={item.model}
                                    className="intel-listing-img"
                                    loading="lazy"
                                />
                                <div className="intel-listing-info">
                                    <div className="intel-listing-name">
                                        {BRAND_DISPLAY[item.brand as PhoneBrand]} {item.model}
                                    </div>
                                    <div className="intel-listing-price">
                                        {formatPrice(item.price)}
                                    </div>
                                </div>

                                {/* Metrics */}
                                <div className="intel-metrics">
                                    <div className="intel-metric">
                                        <Eye size={12} />
                                        <span>{item.views}</span>
                                    </div>
                                    <div className="intel-metric">
                                        <Heart size={12} />
                                        <span>{item.favCount}</span>
                                    </div>
                                    <div className="intel-metric">
                                        <MessageCircle size={12} />
                                        <span>{item.whatsapp_clicks}</span>
                                    </div>
                                    <div className="intel-metric">
                                        <PhoneIcon size={12} />
                                        <span>{item.call_clicks}</span>
                                    </div>
                                </div>

                                {/* Velocity & Conversion */}
                                <div className="intel-diagnostics">
                                    {/* Velocity benchmark */}
                                    <div className={`intel-velocity ${item.velocityDiff >= 0 ? 'positive' : 'negative'}`}>
                                        {item.velocityDiff > 0 ? '+' : ''}{item.velocityDiff}%
                                        <span className="intel-velocity-label">مقارنة بمتوسطك</span>
                                    </div>

                                    {/* Conversion rate */}
                                    <div className="intel-conv-rate">
                                        {item.convRate}%
                                        <span className="intel-conv-label">تحويل</span>
                                    </div>

                                    {/* Low conversion warning */}
                                    {item.lowConversion && (
                                        <div className="intel-warning">
                                            <AlertTriangle size={12} />
                                            <span>تحويل منخفض: راجع التسعير أو الصور</span>
                                        </div>
                                    )}

                                    {/* Retargeting CTA */}
                                    {item.favCount > 5 && item.status === 'ACTIVE' && (
                                        <button
                                            className="intel-retarget-btn"
                                            title={`${item.favCount} مستخدم حفظوا هذا الإعلان`}
                                        >
                                            <Bell size={12} />
                                            تنبيه تخفيض 5%
                                        </button>
                                    )}
                                </div>
                            </div>
                        ))}
                    </div>
                )}
            </div>
        </FeatureGate>
    );
}
