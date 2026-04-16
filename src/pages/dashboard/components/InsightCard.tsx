import { Link } from 'react-router';
import { ArrowUpRight, Sparkles, Zap, X } from 'lucide-react';
import type { OpportunityQueueItem } from '@/types';

interface InsightCardProps {
    item: OpportunityQueueItem;
    pending?: boolean;
    onDismiss: (item: OpportunityQueueItem) => void;
    onApplyQuickAction: (item: OpportunityQueueItem) => void;
}

export default function InsightCard({
    item,
    pending = false,
    onDismiss,
    onApplyQuickAction,
}: InsightCardProps) {
    return (
        <article className={`opportunity-card ${item.priority_band?.toLowerCase() || 'low'}`}>
            <div className="opportunity-card-head">
                <div className="opportunity-priority-badge">{item.priority_band}</div>
                <button
                    className="opportunity-dismiss-btn"
                    onClick={() => onDismiss(item)}
                    disabled={pending}
                    title="إخفاء هذه التوصية"
                >
                    <X size={14} />
                </button>
            </div>

            <h4 className="opportunity-title">
                <Sparkles size={15} />
                {item.headline}
            </h4>

            <p className="opportunity-reason">{item.reason}</p>
            <p className="opportunity-action">{item.recommended_action}</p>

            <div className="opportunity-metrics">
                <span>👁 {item.views_30d}</span>
                <span>📞 {item.contacts_30d}</span>
                <span>❤️ {item.favorites_30d}</span>
                <span>🖼 {item.image_count}</span>
            </div>

            <div className="opportunity-card-actions">
                {item.quick_action === 'PRICE_CUT_5' && (
                    <button
                        className="btn btn-secondary btn-sm"
                        onClick={() => onApplyQuickAction(item)}
                        disabled={pending}
                    >
                        <Zap size={13} />
                        {pending ? 'جاري التطبيق...' : 'خفض السعر 5%'}
                    </button>
                )}

                <Link to={item.target_url} className="opportunity-link-btn">
                    فتح الإجراء
                    <ArrowUpRight size={14} />
                </Link>
            </div>
        </article>
    );
}
