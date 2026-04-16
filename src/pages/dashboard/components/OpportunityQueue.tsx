import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { RefreshCw, WifiOff, Sparkles } from 'lucide-react';
import { useOpportunityQueueStore } from '@/store/opportunityQueueStore';
import { trackDashboardEvent } from '@/lib/productAnalytics';
import type { OpportunityQueueItem } from '@/types';
import InsightCard from './InsightCard';

interface OpportunityQueueProps {
    merchantId: string;
    title?: string;
    subtitle?: string;
    limit?: number;
    className?: string;
}

export default function OpportunityQueue({
    merchantId,
    title = 'قائمة الفرص',
    subtitle = 'إجراءات مرتبة حسب التأثير المتوقع على النتائج',
    limit = 3,
    className = '',
}: OpportunityQueueProps) {
    const {
        opportunities,
        loading,
        syncing,
        online,
        error,
        pendingById,
        setOnlineStatus,
        fetchOpportunityQueue,
        dismissOpportunity,
        applyQuickPriceCut,
    } = useOpportunityQueueStore();

    const [stuck, setStuck] = useState(false);

    useEffect(() => {
        fetchOpportunityQueue(merchantId, limit);
    }, [merchantId, limit, fetchOpportunityQueue]);

    useEffect(() => {
        const onOnline = () => setOnlineStatus(true);
        const onOffline = () => setOnlineStatus(false);

        window.addEventListener('online', onOnline);
        window.addEventListener('offline', onOffline);

        return () => {
            window.removeEventListener('online', onOnline);
            window.removeEventListener('offline', onOffline);
        };
    }, [setOnlineStatus]);

    useEffect(() => {
        if (!loading) {
            setStuck(false);
            return;
        }

        const timer = window.setTimeout(() => setStuck(true), 8000);
        return () => window.clearTimeout(timer);
    }, [loading]);

    const visibleItems = useMemo(() => opportunities.slice(0, limit), [opportunities, limit]);

    const handleDismiss = async (item: OpportunityQueueItem) => {
        trackDashboardEvent('insight_clicked', {
            source: 'opportunity_queue_dismiss',
            opportunity_id: item.opportunity_id,
            merchant_id: merchantId,
        });
        await dismissOpportunity(merchantId, item);
    };

    const handleApply = async (item: OpportunityQueueItem) => {
        trackDashboardEvent('recommendation_applied', {
            source: 'opportunity_queue_quick_action',
            opportunity_id: item.opportunity_id,
            listing_id: item.listing_id,
            merchant_id: merchantId,
        });
        await applyQuickPriceCut(merchantId, item, 5);
    };

    return (
        <section className={`opportunity-queue ${className}`.trim()}>
            <div className="opportunity-queue-head">
                <div>
                    <h3><Sparkles size={17} /> {title}</h3>
                    <p>{subtitle}</p>
                </div>
                <button
                    className="opportunity-refresh-btn"
                    onClick={() => fetchOpportunityQueue(merchantId, limit)}
                    disabled={loading || syncing}
                    title="تحديث"
                >
                    <RefreshCw size={14} className={loading ? 'spin' : ''} />
                    تحديث
                </button>
            </div>

            {!online && (
                <div className="opportunity-inline-warning">
                    <WifiOff size={14} />
                    <span>وضع عدم الاتصال: سنحاول التحديث تلقائياً عند عودة الإنترنت.</span>
                </div>
            )}

            {error && (
                <div className="opportunity-inline-error-msg">
                    <span>{error}</span>
                    <button onClick={() => fetchOpportunityQueue(merchantId, limit)}>إعادة المحاولة</button>
                </div>
            )}

            {loading && visibleItems.length === 0 && (
                <div className="opportunity-skeleton-list">
                    {[1, 2, 3].slice(0, limit).map(i => (
                        <div key={i} className="skeleton opportunity-skeleton" />
                    ))}
                </div>
            )}

            {stuck && loading && (
                <div className="opportunity-inline-warning">
                    <span>التحميل يستغرق وقتاً أطول من المتوقع. يمكنك المتابعة ثم إعادة المحاولة.</span>
                </div>
            )}

            {!loading && visibleItems.length === 0 && !error && (
                <div className="opportunity-empty">
                    <h4>لا توجد فرص عاجلة حالياً</h4>
                    <p>الأداء مستقر. راقب التحليلات وراجع المخزون بانتظام للحفاظ على النمو.</p>
                    <Link to="/dashboard?tab=intelligence" className="opportunity-link-btn">
                        افتح التحليلات
                    </Link>
                </div>
            )}

            {visibleItems.length > 0 && (
                <div className="opportunity-list">
                    {visibleItems.map(item => (
                        <InsightCard
                            key={item.opportunity_id}
                            item={item}
                            pending={!!pendingById[item.opportunity_id]}
                            onDismiss={handleDismiss}
                            onApplyQuickAction={handleApply}
                        />
                    ))}
                </div>
            )}
        </section>
    );
}
