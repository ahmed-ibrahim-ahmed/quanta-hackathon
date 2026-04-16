import { useState } from 'react';
import '../../Dashboard.css';

interface MiniBarChartProps {
    data: {
        date: string;
        views: number;
        whatsapp_clicks: number;
        call_clicks: number;
    }[];
    title?: string;
}

/**
 * MiniBarChart Component
 *
 * Displays a simple bar chart for daily analytics with hover tooltips.
 * Used in the Overview tab to show activity trends.
 */
export default function MiniBarChart({ data, title }: MiniBarChartProps) {
    const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);
    const maxValue = Math.max(...data.map(d => d.views), 1);

    return (
        <div className="chart-container" style={title ? {} : { padding: 0, boxShadow: 'none', marginBottom: 0 }}>
            {title && <div className="chart-title" style={{ marginBottom: 12 }}>{title}</div>}

            <div className="bar-chart">
                {data.map((d, i) => {
                    const heightPercent = maxValue > 0 ? (d.views / maxValue) * 100 : 0;
                    return (
                        <div
                            key={d.date}
                            className="bar-chart-bar views"
                            style={{ height: `${Math.max(heightPercent, 3)}%` }}
                            onMouseEnter={() => setHoveredIndex(i)}
                            onMouseLeave={() => setHoveredIndex(null)}
                        >
                            {hoveredIndex === i && (
                                <div className="bar-tooltip">
                                    {new Date(d.date).toLocaleDateString('ar-SA', { day: 'numeric', month: 'short' })}
                                    <br />
                                    👁 {d.views} • 💬 {d.whatsapp_clicks} • 📞 {d.call_clicks}
                                </div>
                            )}
                        </div>
                    );
                })}
            </div>
        </div>
    );
}
