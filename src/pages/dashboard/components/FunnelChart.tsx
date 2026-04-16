/**
 * Funnel Chart — Diagnostic micro-funnel visualization.
 * Shows Views → High-Intent (Favorites) → Conversion (WhatsApp/Call)
 * with drop-off percentages between each stage.
 * Spec reference: Part 3.1
 */
export default function FunnelChart({
    views,
    favorites,
    clicks,
}: {
    views: number;
    favorites: number;
    clicks: number;
}) {
    const stages = [
        { label: 'مشاهدات', value: views, color: 'var(--primary)' },
        { label: 'نية عالية', value: favorites, color: '#F59E0B' },
        { label: 'تحويل', value: clicks, color: '#10B981' },
    ];

    const maxValue = Math.max(views, 1);

    const getDropOff = (from: number, to: number) => {
        if (from === 0) return 0;
        return Math.round(((from - to) / from) * 100);
    };

    return (
        <div className="funnel-chart">
            <div className="funnel-stages">
                {stages.map((stage, i) => {
                    const widthPercent = Math.max((stage.value / maxValue) * 100, 8);
                    return (
                        <div key={stage.label} className="funnel-stage-wrapper">
                            <div className="funnel-stage">
                                <div
                                    className="funnel-bar"
                                    style={{
                                        width: `${widthPercent}%`,
                                        background: stage.color,
                                    }}
                                >
                                    <span className="funnel-bar-value">
                                        {stage.value.toLocaleString('ar-SA')}
                                    </span>
                                </div>
                                <span className="funnel-stage-label">{stage.label}</span>
                            </div>
                            {i < stages.length - 1 && (
                                <div className="funnel-dropoff">
                                    <span className="funnel-dropoff-arrow">▼</span>
                                    <span className="funnel-dropoff-value">
                                        −{getDropOff(stages[i].value, stages[i + 1].value)}%
                                    </span>
                                </div>
                            )}
                        </div>
                    );
                })}
            </div>
        </div>
    );
}
