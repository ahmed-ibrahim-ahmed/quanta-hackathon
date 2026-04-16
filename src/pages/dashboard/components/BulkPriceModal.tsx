import { useState, useMemo } from 'react';
import { AlertTriangle, TrendingDown, X } from 'lucide-react';
import { formatPrice } from '@/lib/utils';
import type { Listing } from '@/types';

/**
 * Bulk Price Adjustment Modal — Pre-execution ledger with ±20% guard.
 * Spec reference: Part 2.3
 */
export default function BulkPriceModal({
    listings,
    onConfirm,
    onClose,
}: {
    listings: Listing[];
    onConfirm: (percentage: number) => void;
    onClose: () => void;
}) {
    const [percentage, setPercentage] = useState('');
    const [error, setError] = useState('');

    const parsedPercentage = parseFloat(percentage);
    const isValid = !isNaN(parsedPercentage) && parsedPercentage !== 0;
    const exceedsGuard = isValid && (parsedPercentage > 20 || parsedPercentage < -20);

    // Pre-execution ledger: sample of 3 items
    const previewItems = useMemo(() => {
        const sample = listings.slice(0, 3);
        return sample.map(l => ({
            id: l.id,
            model: l.model,
            oldPrice: l.price,
            newPrice: isValid
                ? Math.round(l.price * (1 + parsedPercentage / 100) * 100) / 100
                : l.price,
        }));
    }, [listings, parsedPercentage, isValid]);

    const handleConfirm = () => {
        if (!isValid) {
            setError('أدخل نسبة صالحة');
            return;
        }
        if (exceedsGuard) {
            setError('لا يمكن تعديل الأسعار بأكثر من ±20% في عملية واحدة');
            return;
        }
        onConfirm(parsedPercentage);
    };

    return (
        <div className="edit-modal-overlay" onClick={onClose}>
            <div className="edit-modal bulk-price-modal" onClick={e => e.stopPropagation()}>
                <div className="edit-modal-header">
                    <h2>تعديل الأسعار بالجملة</h2>
                    <button onClick={onClose}><X size={22} /></button>
                </div>

                <div className="edit-modal-body">
                    {/* Percentage Input */}
                    <label className="shop-field-label">نسبة التعديل (%)</label>
                    <div className="bulk-price-input-row">
                        <input
                            className="shop-field-input"
                            type="number"
                            value={percentage}
                            onChange={e => {
                                setPercentage(e.target.value);
                                setError('');
                            }}
                            placeholder="مثال: 5 للزيادة، -5 للتخفيض"
                            min={-20}
                            max={20}
                            step={0.5}
                            dir="ltr"
                            style={{ textAlign: 'left' }}
                        />
                    </div>

                    {/* Guard Warning */}
                    {exceedsGuard && (
                        <div className="bulk-price-warning">
                            <AlertTriangle size={16} />
                            الحد الأقصى ±20% لمنع الأخطاء الكارثية
                        </div>
                    )}

                    {error && (
                        <div className="bulk-price-warning">
                            <AlertTriangle size={16} />
                            {error}
                        </div>
                    )}

                    {/* Pre-execution Ledger */}
                    {isValid && !exceedsGuard && (
                        <div className="bulk-price-preview">
                            <div className="bulk-price-preview-title">
                                معاينة التعديل ({listings.length} إعلان)
                            </div>
                            {previewItems.map(item => (
                                <div key={item.id} className="bulk-price-preview-row">
                                    <span className="bulk-price-model">{item.model}</span>
                                    <div className="bulk-price-change">
                                        <span className="bulk-price-old">{formatPrice(item.oldPrice)}</span>
                                        <TrendingDown size={14} style={{
                                            transform: parsedPercentage > 0 ? 'rotate(180deg)' : 'none',
                                            color: parsedPercentage > 0 ? 'var(--danger)' : 'var(--success)',
                                        }} />
                                        <span className="bulk-price-new">{formatPrice(item.newPrice)}</span>
                                    </div>
                                </div>
                            ))}
                            {listings.length > 3 && (
                                <div className="bulk-price-more">
                                    ...و {listings.length - 3} إعلان آخر
                                </div>
                            )}
                        </div>
                    )}

                    {/* Affected Count */}
                    <div className="bulk-price-count">
                        سيتم تعديل <strong>{listings.length}</strong> إعلان
                    </div>
                </div>

                <div className="edit-modal-footer">
                    <button className="btn btn-secondary" onClick={onClose}>إلغاء</button>
                    <button
                        className="btn btn-primary"
                        disabled={!isValid || exceedsGuard}
                        onClick={handleConfirm}
                    >
                        تأكيد التعديل
                    </button>
                </div>
            </div>
        </div>
    );
}
