import { useState, useEffect } from 'react';
import {
    Store, MapPin, Phone as PhoneIcon, Award, Shield, Clock,
    Save, ChevronDown, Upload, CheckCircle, CreditCard, FileText,
} from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { hasAdvancedMerchantAccess } from '@/lib/subscription';
import { useAuthStore } from '@/store/authStore';
import { useToastStore } from '@/store/toastStore';
import { useMonetizationStore } from '@/store/useMonetizationStore';
import {
    WARRANTY_DISPLAY, STATES_CITIES,
    type MerchantSettings, type WarrantyPolicy,
} from '@/types';
import { isValidSudanesePhone, normalizePhone } from '@/lib/utils';
import FeatureGate from './components/FeatureGate';

/**
 * Storefront Tab — Extended profile, warranty, KYC, validated sold count.
 * Spec reference: Part 5 (Module 4 — Trust Engineering)
 */
export default function StorefrontTab({ merchantId }: { merchantId: string }) {
    const { user, updateProfile } = useAuthStore();
    const toast = useToastStore(s => s.show);
    const {
        trustSnapshot,
        verificationTimeline,
        trustLoading,
        verificationSubmitting,
        refreshTrustSnapshot,
        refreshVerificationTimeline,
        submitVerificationFromFile,
        submitVerificationFromUrl,
    } = useMonetizationStore();

    const isLocked = !hasAdvancedMerchantAccess(user);

    // Profile fields
    const [shopName, setShopName] = useState(user?.full_name || '');
    const [phoneNumber, setPhoneNumber] = useState(user?.phone_number || '+249');
    const [whatsappNumber, setWhatsappNumber] = useState(user?.whatsapp_number || '+249');
    const [state, setState] = useState(user?.state || 'الخرطوم');
    const [city, setCity] = useState(user?.city_locality || '');
    const [saving, setSaving] = useState(false);
    const [stateDropdown, setStateDropdown] = useState(false);
    const [cityDropdown, setCityDropdown] = useState(false);

    // Merchant settings
    const [settings, setSettings] = useState<MerchantSettings | null>(null);
    const [warrantyPolicy, setWarrantyPolicy] = useState<WarrantyPolicy>('NO_WARRANTY');
    const [acceptedPayments, setAcceptedPayments] = useState<string[]>([]);
    const [warrantyDropdown, setWarrantyDropdown] = useState(false);
    const [settingsLoading, setSettingsLoading] = useState(true);
    const [hasPublishedListings, setHasPublishedListings] = useState(false);

    // KYC
    const [kycDocUrl, setKycDocUrl] = useState('');
    const [kycFile, setKycFile] = useState<File | null>(null);

    // Validated sold count
    const [validatedSold, setValidatedSold] = useState<number | null>(null);

    // Sync profile
    useEffect(() => {
        if (user) {
            setShopName(user.full_name || '');
            setPhoneNumber(user.phone_number || '+249');
            setWhatsappNumber(user.whatsapp_number || '+249');
            setState(user.state || 'الخرطوم');
            setCity(user.city_locality || '');
        }
    }, [user]);

    // Fetch merchant settings + validated sold count
    useEffect(() => {
        const fetchSettings = async () => {
            setSettingsLoading(true);
            try {
                const [
                    { data: settingsData },
                    { data: soldCount },
                    { count: listingCount },
                ] = await Promise.all([
                    supabase
                        .from('merchant_settings')
                        .select('*')
                        .eq('merchant_id', merchantId)
                        .single(),
                    supabase.rpc('get_validated_sales_count', { p_merchant_id: merchantId }),
                    supabase
                        .from('listings')
                        .select('id', { count: 'exact', head: true })
                        .eq('merchant_id', merchantId)
                        .in('status', ['ACTIVE', 'SOLD', 'HIDDEN', 'RESERVED', 'DRAFT']),
                ]);

                if (settingsData) {
                    const s = settingsData as MerchantSettings;
                    setSettings(s);
                    setWarrantyPolicy(s.warranty_policy);
                    setAcceptedPayments(s.accepted_payments || []);
                    setKycDocUrl(s.kyc_document_url || '');
                }

                if (typeof soldCount === 'number') {
                    setValidatedSold(soldCount);
                }

                setHasPublishedListings((listingCount || 0) > 0);
            } catch (err) {
                console.error('Fetch settings error:', err);
            } finally {
                setSettingsLoading(false);
            }
        };

        fetchSettings();
        refreshTrustSnapshot(merchantId);
        refreshVerificationTimeline(merchantId);
    }, [merchantId, refreshTrustSnapshot, refreshVerificationTimeline]);

    const handleSaveProfile = async () => {
        if (hasPublishedListings) {
            if (phoneNumber && phoneNumber !== '+249' && !isValidSudanesePhone(phoneNumber)) {
                toast('رقم الهاتف غير صحيح', 'error');
                return;
            }
            if (whatsappNumber && whatsappNumber !== '+249' && !isValidSudanesePhone(whatsappNumber)) {
                toast('رقم الواتساب غير صحيح', 'error');
                return;
            }
        }

        setSaving(true);
        const normalizedPhone = phoneNumber && phoneNumber !== '+249' ? normalizePhone(phoneNumber) : null;
        const normalizedWhatsapp = whatsappNumber && whatsappNumber !== '+249' ? normalizePhone(whatsappNumber) : null;

        const profilePayload = hasPublishedListings
            ? {
                full_name: shopName.trim() || null,
                phone_number: normalizedPhone,
                whatsapp_number: normalizedWhatsapp,
                state,
                city_locality: city,
            }
            : {
                full_name: shopName.trim() || null,
            };

        const err = await updateProfile(profilePayload);

        if (err) toast(err, 'error');
        else toast('تم حفظ الملف الشخصي', 'success');
        setSaving(false);
    };

    const handleSaveSettings = async () => {
        setSaving(true);
        try {
            const { error } = await supabase
                .from('merchant_settings')
                .upsert({
                    merchant_id: merchantId,
                    warranty_policy: warrantyPolicy,
                    accepted_payments: acceptedPayments,
                    kyc_document_url: kycDocUrl.trim() || null,
                });

            if (error) throw error;
            toast('تم حفظ إعدادات المتجر', 'success');
        } catch (err: any) {
            toast(err?.message || 'فشل في حفظ الإعدادات', 'error');
        }
        setSaving(false);
    };

    const handleKycSubmit = async () => {
        if (!kycFile && !kycDocUrl.trim()) {
            toast('ارفع ملف مستند أو أدخل رابط Cloudinary', 'error');
            return;
        }

        let ok = false;
        if (kycFile) {
            ok = await submitVerificationFromFile(merchantId, kycFile, {
                source: 'storefront_tab',
            });
        } else {
            ok = await submitVerificationFromUrl(merchantId, kycDocUrl.trim(), null, {
                source: 'storefront_tab',
            });
        }

        if (ok) {
            setKycFile(null);
            await Promise.all([
                refreshTrustSnapshot(merchantId),
                refreshVerificationTimeline(merchantId),
            ]);
        }
    };

    const PAYMENT_OPTIONS = ['كاش', 'Bankak', 'تحويل بنكي', 'فوري'];

    return (
        <FeatureGate isLocked={isLocked} feature="إعدادات المتجر المتقدمة">
            {/* Validated Sold Badge */}
            {validatedSold !== null && (
                <div className="storefront-sold-badge">
                    <Shield size={20} color="var(--primary)" />
                    <div>
                        <div className="storefront-sold-value">{validatedSold}</div>
                        <div className="storefront-sold-label">مبيعات موثّقة</div>
                    </div>
                </div>
            )}

            {/* Profile Info */}
            <div className="shop-section">
                <h3 className="shop-section-title">
                    <Store size={18} color="var(--primary)" />
                    معلومات المتجر
                </h3>

                <div className="shop-field">
                    <label className="shop-field-label">اسم التاجر / المتجر</label>
                    <input
                        className="shop-field-input"
                        value={shopName}
                        onChange={e => setShopName(e.target.value)}
                        placeholder="اسم المتجر"
                    />
                </div>

                {user?.is_verified_merchant && (
                    <div className="storefront-verified-badge">
                        <Award size={16} />
                        تاجر موثّق — شارة التوثيق تظهر في إعلاناتك
                    </div>
                )}
            </div>

            {/* Contact */}
            {!hasPublishedListings && (
                <div className="shop-section">
                    <p style={{ fontSize: 13, color: 'var(--text-muted)' }}>
                        بعد رفع أول إعلان ستظهر إعدادات التواصل والموقع هنا ضمن لوحة التاجر.
                    </p>
                </div>
            )}

            {hasPublishedListings && (
                <div className="shop-section">
                    <h3 className="shop-section-title">
                        <PhoneIcon size={18} color="var(--secondary)" />
                        معلومات التواصل
                    </h3>
                    <div className="shop-field">
                        <label className="shop-field-label">رقم الهاتف</label>
                        <input
                            className="shop-field-input"
                            value={phoneNumber}
                            onChange={e => {
                                let val = e.target.value;
                                if (!val.startsWith('+249')) val = '+249';
                                setPhoneNumber(val);
                            }}
                            dir="ltr" style={{ textAlign: 'left' }}
                            placeholder="+249XXXXXXXXX"
                        />
                    </div>
                    <div className="shop-field">
                        <label className="shop-field-label">رقم الواتساب</label>
                        <input
                            className="shop-field-input"
                            value={whatsappNumber}
                            onChange={e => {
                                let val = e.target.value;
                                if (!val.startsWith('+249')) val = '+249';
                                setWhatsappNumber(val);
                            }}
                            dir="ltr" style={{ textAlign: 'left' }}
                            placeholder="+249XXXXXXXXX"
                        />
                    </div>
                </div>
            )}

            {/* Location */}
            {hasPublishedListings && (
                <div className="shop-section">
                    <h3 className="shop-section-title">
                        <MapPin size={18} color="var(--accent)" />
                        الموقع الجغرافي
                    </h3>
                    <div className="shop-field">
                        <label className="shop-field-label">الولاية</label>
                        <button
                            className="dropdown-trigger"
                            style={{ height: 44, fontSize: 14, background: 'var(--background)' }}
                            onClick={() => { setStateDropdown(!stateDropdown); setCityDropdown(false); }}
                        >
                            <span>{state}</span>
                            <ChevronDown size={16} color="var(--text-muted)" />
                        </button>
                        {stateDropdown && (
                            <div style={{ background: 'var(--background)', borderRadius: 'var(--radius-md)', marginTop: 4, padding: '0 12px', maxHeight: 200, overflowY: 'auto' }}>
                                {Object.keys(STATES_CITIES).map(s => (
                                    <div
                                        key={s}
                                        className="dropdown-option"
                                        style={{ fontSize: 14, padding: '12px 0' }}
                                        onClick={() => { setState(s); setCity(''); setStateDropdown(false); }}
                                    >
                                        <span>{s}</span>
                                        {state === s && <span style={{ color: 'var(--primary)', fontWeight: 700 }}>✓</span>}
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>
                    <div className="shop-field">
                        <label className="shop-field-label">المدينة</label>
                        <button
                            className="dropdown-trigger"
                            style={{ height: 44, fontSize: 14, background: 'var(--background)' }}
                            onClick={() => { setCityDropdown(!cityDropdown); setStateDropdown(false); }}
                        >
                            <span className={city ? '' : 'placeholder'}>{city || 'اختر المدينة'}</span>
                            <ChevronDown size={16} color="var(--text-muted)" />
                        </button>
                        {cityDropdown && (
                            <div style={{ background: 'var(--background)', borderRadius: 'var(--radius-md)', marginTop: 4, padding: '0 12px', maxHeight: 200, overflowY: 'auto' }}>
                                {(STATES_CITIES[state] || []).map(c => (
                                    <div
                                        key={c}
                                        className="dropdown-option"
                                        style={{ fontSize: 14, padding: '12px 0' }}
                                        onClick={() => { setCity(c); setCityDropdown(false); }}
                                    >
                                        <span>{c}</span>
                                        {city === c && <span style={{ color: 'var(--primary)', fontWeight: 700 }}>✓</span>}
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>
                </div>
            )}

            <button
                className="btn btn-primary"
                style={{ width: '100%', marginTop: 8 }}
                disabled={saving}
                onClick={handleSaveProfile}
            >
                <Save size={18} /> {saving ? 'جاري الحفظ...' : 'حفظ الملف الشخصي'}
            </button>

            {/* Warranty Policy */}
            <div className="shop-section" style={{ marginTop: 24 }}>
                <h3 className="shop-section-title">
                    <Shield size={18} color="var(--primary)" />
                    سياسة الضمان
                </h3>
                <div className="shop-field">
                    <button
                        className="dropdown-trigger"
                        style={{ height: 44, fontSize: 14, background: 'var(--background)' }}
                        onClick={() => setWarrantyDropdown(!warrantyDropdown)}
                    >
                        <span>
                            {WARRANTY_DISPLAY[warrantyPolicy].icon} {WARRANTY_DISPLAY[warrantyPolicy].label}
                        </span>
                        <ChevronDown size={16} color="var(--text-muted)" />
                    </button>
                    {warrantyDropdown && (
                        <div style={{ background: 'var(--background)', borderRadius: 'var(--radius-md)', marginTop: 4, padding: '0 12px' }}>
                            {(Object.keys(WARRANTY_DISPLAY) as WarrantyPolicy[]).map(w => (
                                <div
                                    key={w}
                                    className="dropdown-option"
                                    style={{ fontSize: 14, padding: '12px 0' }}
                                    onClick={() => { setWarrantyPolicy(w); setWarrantyDropdown(false); }}
                                >
                                    <span>{WARRANTY_DISPLAY[w].icon} {WARRANTY_DISPLAY[w].label}</span>
                                    {warrantyPolicy === w && <span style={{ color: 'var(--primary)', fontWeight: 700 }}>✓</span>}
                                </div>
                            ))}
                        </div>
                    )}
                </div>

                {/* Warranty Preview */}
                <div className="warranty-preview">
                    <span className="warranty-badge" style={{
                        borderColor: WARRANTY_DISPLAY[warrantyPolicy].color,
                        color: WARRANTY_DISPLAY[warrantyPolicy].color,
                    }}>
                        {WARRANTY_DISPLAY[warrantyPolicy].icon} {WARRANTY_DISPLAY[warrantyPolicy].label}
                    </span>
                    <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                        هذا الشعار سيظهر بجانب إعلاناتك
                    </span>
                </div>
            </div>

            {/* Accepted Payments */}
            <div className="shop-section">
                <h3 className="shop-section-title">
                    <CreditCard size={18} color="var(--secondary)" />
                    طرق الدفع المقبولة
                </h3>
                <div className="payment-options-grid">
                    {PAYMENT_OPTIONS.map(opt => (
                        <label key={opt} className="payment-option-label">
                            <input
                                type="checkbox"
                                checked={acceptedPayments.includes(opt)}
                                onChange={e => {
                                    if (e.target.checked) {
                                        setAcceptedPayments(prev => [...prev, opt]);
                                    } else {
                                        setAcceptedPayments(prev => prev.filter(p => p !== opt));
                                    }
                                }}
                            />
                            <span>{opt}</span>
                        </label>
                    ))}
                </div>
            </div>

            <button
                className="btn btn-primary"
                style={{ width: '100%', marginTop: 8 }}
                disabled={saving}
                onClick={handleSaveSettings}
            >
                <Save size={18} /> {saving ? 'جاري الحفظ...' : 'حفظ إعدادات المتجر'}
            </button>

            {/* KYC + Trust Timeline */}
            {!user?.is_verified_merchant && (
                <div className="shop-section" style={{ marginTop: 24 }}>
                    <h3 className="shop-section-title">
                        <CheckCircle size={18} color="var(--success)" />
                        طلب التوثيق (KYC)
                    </h3>
                    <p style={{ fontSize: 13, color: 'var(--text-secondary)', marginBottom: 12 }}>
                        ارفع مستند إثبات النشاط التجاري للحصول على شارة التوثيق الزرقاء
                    </p>
                    <div className="shop-field">
                        <label className="shop-field-label">ملف مستند التوثيق</label>
                        <input
                            className="shop-field-input"
                            type="file"
                            accept="image/*"
                            onChange={e => setKycFile(e.target.files?.[0] || null)}
                        />
                        {kycFile && (
                            <div className="kyc-file-chip">
                                <FileText size={14} />
                                <span>{kycFile.name}</span>
                            </div>
                        )}
                    </div>

                    <div className="shop-field">
                        <label className="shop-field-label">أو رابط مستند Cloudinary</label>
                        <input
                            className="shop-field-input"
                            value={kycDocUrl}
                            onChange={e => setKycDocUrl(e.target.value)}
                            placeholder="https://res.cloudinary.com/.../kyc/..."
                            dir="ltr"
                            style={{ textAlign: 'left' }}
                        />
                    </div>
                    <button
                        className="btn btn-secondary"
                        style={{ width: '100%', marginTop: 8 }}
                        disabled={verificationSubmitting}
                        onClick={handleKycSubmit}
                    >
                        <Upload size={16} /> {verificationSubmitting ? 'جاري الإرسال...' : 'إرسال طلب التوثيق'}
                    </button>

                    {trustSnapshot && (
                        <div className="kyc-status-row">
                            <span>حالة الطلب:</span>
                            <span style={{
                                color: trustSnapshot.verification_status === 'VERIFIED' ? '#10B981' :
                                    trustSnapshot.verification_status === 'REJECTED' ? '#EF4444' : '#F59E0B',
                                fontWeight: 700,
                            }}>
                                {trustSnapshot.verification_status === 'PENDING' ? 'قيد المراجعة' :
                                    trustSnapshot.verification_status === 'VERIFIED' ? 'مقبول' :
                                        trustSnapshot.verification_status === 'REJECTED' ? 'مرفوض' : 'غير موثّق'}
                            </span>
                        </div>
                    )}

                    {trustSnapshot?.rejection_reason && (
                        <div className="kyc-rejection-reason">
                            سبب الرفض: {trustSnapshot.rejection_reason}
                        </div>
                    )}

                    <div className="kyc-timeline">
                        <div className="kyc-timeline-title">
                            <Clock size={14} /> التسلسل الزمني للتوثيق
                        </div>
                        {trustLoading ? (
                            <div className="kyc-timeline-empty">جاري تحميل الأحداث...</div>
                        ) : verificationTimeline.length === 0 ? (
                            <div className="kyc-timeline-empty">لا توجد أحداث توثيق بعد</div>
                        ) : (
                            verificationTimeline.map(event => (
                                <div key={event.event_id} className="kyc-timeline-item">
                                    <div className="kyc-timeline-dot" />
                                    <div>
                                        <div className="kyc-timeline-event">
                                            {event.event_type} • {new Date(event.created_at).toLocaleDateString('ar-SA')}
                                        </div>
                                        {event.note && <div className="kyc-timeline-note">{event.note}</div>}
                                    </div>
                                </div>
                            ))
                        )}
                    </div>

                    {trustSnapshot && (
                        <div className="trust-preview-card">
                            <div className="trust-preview-head">
                                <Shield size={16} />
                                <strong>معاينة الثقة كما يراها المشتري</strong>
                            </div>
                            <div className="trust-preview-score">
                                مؤشر الثقة: {trustSnapshot.trust_score}/100
                            </div>
                            <div className="trust-preview-badges">
                                {trustSnapshot.trust_badges.length === 0 ? (
                                    <span className="trust-preview-empty">أكمل التوثيق والضمان لإظهار الشارات</span>
                                ) : (
                                    trustSnapshot.trust_badges.map(badge => (
                                        <span key={badge.id} className="trust-preview-badge" style={{ borderColor: badge.color, color: badge.color }}>
                                            {badge.label}
                                        </span>
                                    ))
                                )}
                            </div>
                        </div>
                    )}
                </div>
            )}
        </FeatureGate>
    );
}
