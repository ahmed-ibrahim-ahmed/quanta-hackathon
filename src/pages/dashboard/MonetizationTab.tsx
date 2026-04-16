import { useState, useEffect } from 'react';
import {
    CreditCard, Upload, Clock, CheckCircle, XCircle,
    Zap, Crown, X, TrendingUp, Shield, Lock, Unlock,
} from 'lucide-react';
import { getEffectiveTier } from '@/lib/subscription';
import { useAuthStore } from '@/store/authStore';
import { useMonetizationStore } from '@/store/useMonetizationStore';
import {
    BILLING_STATUS_DISPLAY,
    type BillingTransactionType, type BillingStatus,
} from '@/types';

const PACKAGES: { type: BillingTransactionType; label: string; description: string; amount: number; icon: typeof Crown }[] = [
    {
        type: 'SUBSCRIPTION_PRO',
        label: 'Vizzo PRO',
        description: 'تحليلات متقدمة، إعدادات المتجر، شارة التوثيق',
        amount: 5000,
        icon: Crown,
    },
    {
        type: 'SUBSCRIPTION_ELITE',
        label: 'Vizzo ELITE',
        description: 'كل مميزات PRO + أولوية الدعم + ترويج مجاني',
        amount: 15000,
        icon: Crown,
    },
    {
        type: 'PROMOTION_BOOST',
        label: 'ترويج 7 أيام',
        description: 'ظهور إعلانك في أعلى نتائج البحث لمدة 7 أيام',
        amount: 2000,
        icon: Zap,
    },
];

/**
 * Monetization Tab — Billing ledger, boost packages, receipt upload.
 * Spec reference: Part 4 (Module 3)
 */
export default function MonetizationTab({ merchantId }: { merchantId: string }) {
    const user = useAuthStore(s => s.user);
    const {
        loading,
        billingLoading,
        missedValueLoading,
        purchaseSubmitting,
        billingEntries,
        trustSnapshot,
        missedValue,
        error,
        bootstrap,
        refreshMissedValue,
        submitPurchase,
    } = useMonetizationStore();

    const effectiveTier = trustSnapshot?.effective_tier || getEffectiveTier(user);
    const [showPurchase, setShowPurchase] = useState<BillingTransactionType | null>(null);
    const [bankakId, setBankakId] = useState('');
    const [receiptUrl, setReceiptUrl] = useState('');
    const [valueWindow, setValueWindow] = useState<14 | 30 | 60>(30);

    useEffect(() => {
        bootstrap(merchantId, valueWindow);
    }, [merchantId, valueWindow, bootstrap]);

    const tierRank = (tier: 'FREE' | 'PRO' | 'ELITE') => ({ FREE: 0, PRO: 1, ELITE: 2 }[tier]);

    const featureNarrative = [
        {
            id: 'feature-pro-analytics',
            title: 'تحليلات تحويل متقدمة',
            requiredTier: 'PRO' as const,
            context: missedValue
                ? `يمكنك معالجة هبوط تحويل يساوي ${missedValue.projected_extra_contacts.toLocaleString('ar-SA')} تواصل إضافي محتمل.`
                : 'تحصل على تشخيص التحويل وفرص النمو تلقائياً.',
        },
        {
            id: 'feature-trust-badge',
            title: 'إبراز شارة الثقة في الواجهة',
            requiredTier: 'PRO' as const,
            context: trustSnapshot?.verification_status === 'VERIFIED'
                ? 'متجرك مؤهل لإبراز شارة التاجر الموثق على بطاقات المنتجات.'
                : 'يوصى باستكمال التوثيق لتحسين معدل الثقة.',
        },
        {
            id: 'feature-elite-priority',
            title: 'أولوية الظهور والدعم',
            requiredTier: 'ELITE' as const,
            context: missedValue
                ? `تقدير تأثير الظهور الإضافي: ${missedValue.projected_extra_views.toLocaleString('ar-SA')} مشاهدة خلال نافذة التحليل.`
                : 'تزيد فرص ظهور الإعلانات عالية الجودة في نتائج الاستكشاف.',
        },
    ];

    const handlePurchase = async () => {
        if (!showPurchase || !bankakId.trim()) {
            return;
        }

        const pkg = PACKAGES.find(p => p.type === showPurchase);
        if (!pkg) return;

        const ok = await submitPurchase(merchantId, {
            transactionType: showPurchase,
            amount: pkg.amount,
            bankakTransactionId: bankakId,
            receiptImageUrl: receiptUrl,
            isVerifiedMerchant: !!user?.is_verified_merchant,
        });

        if (ok) {
            setShowPurchase(null);
            setBankakId('');
            setReceiptUrl('');
        }
    };

    const formatDate = (dateStr: string) => {
        return new Date(dateStr).toLocaleDateString('ar-SA', {
            year: 'numeric', month: 'short', day: 'numeric',
        });
    };

    const StatusIcon = ({ status }: { status: BillingStatus }) => {
        switch (status) {
            case 'APPROVED': return <CheckCircle size={14} color="#10B981" />;
            case 'REJECTED': return <XCircle size={14} color="#EF4444" />;
            case 'PENDING_AUDIT': return <Clock size={14} color="#8B5CF6" />;
            default: return <Clock size={14} color="#F59E0B" />;
        }
    };

    if (loading && !trustSnapshot && billingEntries.length === 0) {
        return (
            <div className="dashboard-skeleton">
                <div className="skeleton skeleton-list" />
            </div>
        );
    }

    return (
        <>
            {error && (
                <div className="dashboard-inline-error" style={{ marginBottom: 12 }}>
                    <XCircle size={18} />
                    <div>
                        <h4>تعذر تحديث بيانات الاشتراكات</h4>
                        <p>{error}</p>
                    </div>
                </div>
            )}

            {/* Current Tier */}
            <div className="monetization-tier-card">
                <div className="monetization-tier-info">
                    <Crown size={24} color={
                        effectiveTier === 'ELITE' ? '#F59E0B' :
                        effectiveTier === 'PRO' ? 'var(--primary)' :
                        'var(--text-muted)'
                    } />
                    <div>
                        <div className="monetization-tier-name">
                            Vizzo {effectiveTier}
                        </div>
                        <div className="monetization-tier-desc">
                            {effectiveTier === 'FREE'
                                ? 'ترقية لفتح التحليلات المتقدمة وأدوات المتجر'
                                : 'اشتراكك نشط'}
                        </div>
                    </div>
                </div>
                {user?.is_verified_merchant && (
                    <span className="monetization-verified-badge">
                        ✓ تاجر موثّق — تفعيل فوري
                    </span>
                )}
            </div>

            {/* Value Narrative */}
            <h3 className="dashboard-section-title" style={{ marginTop: 16 }}>
                <TrendingUp size={18} /> قصة القيمة المتوقعة
            </h3>
            <div className="monetization-value-card">
                <div className="monetization-value-head">
                    <div>
                        <strong>تحليل العائد خلال نافذة {valueWindow} يوم</strong>
                        <span>
                            {missedValue
                                ? `ثقة النموذج ${(missedValue.confidence_score * 100).toFixed(0)}%`
                                : 'جاري حساب القيمة المفقودة'}
                        </span>
                    </div>
                    <div className="monetization-window-switch">
                        {[14, 30, 60].map(days => (
                            <button
                                key={days}
                                className={valueWindow === days ? 'active' : ''}
                                onClick={() => {
                                    const next = days as 14 | 30 | 60;
                                    setValueWindow(next);
                                    refreshMissedValue(merchantId, next);
                                }}
                            >
                                {days} يوم
                            </button>
                        ))}
                    </div>
                </div>

                {missedValueLoading ? (
                    <div className="skeleton" style={{ height: 100, borderRadius: 12 }} />
                ) : missedValue ? (
                    <div className="monetization-value-grid">
                        <div className="monetization-value-item">
                            <span>إيراد تقديري مفقود</span>
                            <strong>{Math.round(missedValue.estimated_missed_revenue_sdg).toLocaleString('ar-SA')} ج.س</strong>
                        </div>
                        <div className="monetization-value-item">
                            <span>مشاهدات إضافية متوقعة</span>
                            <strong>{missedValue.projected_extra_views.toLocaleString('ar-SA')}</strong>
                        </div>
                        <div className="monetization-value-item">
                            <span>تواصل إضافي محتمل</span>
                            <strong>{missedValue.projected_extra_contacts.toLocaleString('ar-SA')}</strong>
                        </div>
                        <div className="monetization-value-item">
                            <span>مبيعات محتملة إضافية</span>
                            <strong>{missedValue.projected_extra_sales.toLocaleString('ar-SA')}</strong>
                        </div>
                    </div>
                ) : (
                    <p className="monetization-value-empty">لا تتوفر بيانات كافية لاحتساب قيمة مفقودة حالياً.</p>
                )}
            </div>

            {/* Locked feature context */}
            <div className="monetization-feature-context">
                {featureNarrative.map(feature => {
                    const unlocked = tierRank(effectiveTier) >= tierRank(feature.requiredTier);
                    return (
                        <div key={feature.id} className={`monetization-feature-row ${unlocked ? 'unlocked' : 'locked'}`}>
                            <div className="monetization-feature-icon">
                                {unlocked ? <Unlock size={14} /> : <Lock size={14} />}
                            </div>
                            <div className="monetization-feature-copy">
                                <strong>{feature.title}</strong>
                                <span>{feature.context}</span>
                            </div>
                            <div className="monetization-feature-tier">{feature.requiredTier}</div>
                        </div>
                    );
                })}
            </div>

            {/* Packages */}
            <h3 className="dashboard-section-title" style={{ marginTop: 16 }}>
                <CreditCard size={18} /> الباقات المتاحة
            </h3>
            <div className="monetization-packages">
                {PACKAGES.map(pkg => {
                    const Icon = pkg.icon;
                    const isSubscription = pkg.type === 'SUBSCRIPTION_PRO' || pkg.type === 'SUBSCRIPTION_ELITE';
                    const targetTier = pkg.type === 'SUBSCRIPTION_ELITE' ? 'ELITE' : 'PRO';
                    const alreadyCovered = isSubscription && tierRank(effectiveTier) >= tierRank(targetTier);
                    return (
                        <div key={pkg.type} className="monetization-package-card">
                            <div className="monetization-pkg-header">
                                <Icon size={20} color="var(--primary)" />
                                <span className="monetization-pkg-name">{pkg.label}</span>
                            </div>
                            <p className="monetization-pkg-desc">{pkg.description}</p>
                            <div className="monetization-pkg-footer">
                                <span className="monetization-pkg-price">
                                    {pkg.amount.toLocaleString('ar-SA')} ج.س
                                </span>
                                <button
                                    className="btn btn-primary btn-sm"
                                    disabled={alreadyCovered}
                                    onClick={() => setShowPurchase(pkg.type)}
                                >
                                    {alreadyCovered ? 'مفعّلة حالياً' : 'شراء'}
                                </button>
                            </div>
                        </div>
                    );
                })}
            </div>

            {/* Billing History */}
            <h3 className="dashboard-section-title" style={{ marginTop: 24 }}>
                <Clock size={18} /> سجل المدفوعات
            </h3>
            {billingLoading ? (
                <div className="billing-history">
                    <div className="billing-entry">جاري تحميل السجل...</div>
                </div>
            ) : billingEntries.length === 0 ? (
                <div className="dashboard-empty" style={{ padding: 24 }}>
                    <p>لا توجد عمليات دفع سابقة</p>
                </div>
            ) : (
                <div className="billing-history">
                    {billingEntries.map(entry => {
                        const statusInfo = BILLING_STATUS_DISPLAY[entry.status];
                        return (
                            <div key={entry.id} className="billing-entry">
                                <StatusIcon status={entry.status} />
                                <div className="billing-entry-info">
                                    <div className="billing-entry-type">
                                        {PACKAGES.find(p => p.type === entry.transaction_type)?.label || entry.transaction_type}
                                    </div>
                                    <div className="billing-entry-date">
                                        {formatDate(entry.created_at)}
                                    </div>
                                </div>
                                <div className="billing-entry-amount">
                                    {entry.amount.toLocaleString('ar-SA')} ج.س
                                </div>
                                <span
                                    className="billing-status-badge"
                                    style={{ color: statusInfo?.color }}
                                >
                                    {statusInfo?.label}
                                </span>
                            </div>
                        );
                    })}
                </div>
            )}

            {/* Purchase Modal */}
            {showPurchase && (
                <div className="edit-modal-overlay" onClick={() => setShowPurchase(null)}>
                    <div className="edit-modal" onClick={e => e.stopPropagation()}>
                        <div className="edit-modal-header">
                            <h2>إتمام الدفع</h2>
                            <button onClick={() => setShowPurchase(null)}><X size={22} /></button>
                        </div>
                        <div className="edit-modal-body">
                            <div className="purchase-pkg-summary">
                                <strong>{PACKAGES.find(p => p.type === showPurchase)?.label}</strong>
                                <span>{PACKAGES.find(p => p.type === showPurchase)?.amount.toLocaleString('ar-SA')} ج.س</span>
                            </div>

                            <div className="purchase-instructions">
                                <p>1. حوّل المبلغ عبر Bankak</p>
                                <p>2. أدخل رقم العملية أدناه</p>
                                <p>3. (اختياري) ارفع صورة الإيصال</p>
                                {user?.is_verified_merchant && (
                                    <p className="purchase-optimistic">
                                        ✓ كحساب موثّق، سيتم التفعيل فوراً
                                    </p>
                                )}
                                {trustSnapshot?.verification_status === 'PENDING' && (
                                    <p className="purchase-optimistic" style={{ color: '#F59E0B' }}>
                                        <Shield size={14} style={{ marginInlineEnd: 4 }} />
                                        طلب التوثيق قيد المراجعة حالياً
                                    </p>
                                )}
                            </div>

                            <label className="shop-field-label">رقم عملية Bankak</label>
                            <input
                                className="shop-field-input"
                                value={bankakId}
                                onChange={e => setBankakId(e.target.value)}
                                placeholder="أدخل رقم العملية"
                                dir="ltr"
                                style={{ textAlign: 'left' }}
                            />

                            <label className="shop-field-label" style={{ marginTop: 12 }}>
                                رابط صورة الإيصال (اختياري)
                            </label>
                            <input
                                className="shop-field-input"
                                value={receiptUrl}
                                onChange={e => setReceiptUrl(e.target.value)}
                                placeholder="https://..."
                                dir="ltr"
                                style={{ textAlign: 'left' }}
                            />
                        </div>
                        <div className="edit-modal-footer">
                            <button className="btn btn-secondary" onClick={() => setShowPurchase(null)}>
                                إلغاء
                            </button>
                            <button
                                className="btn btn-primary"
                                disabled={purchaseSubmitting || !bankakId.trim()}
                                onClick={handlePurchase}
                            >
                                <Upload size={16} />
                                {purchaseSubmitting ? 'جاري الإرسال...' : 'تأكيد الدفع'}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </>
    );
}
