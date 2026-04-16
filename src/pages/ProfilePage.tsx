import { useState, useEffect, useMemo } from 'react';
import { Link, useNavigate, useLocation } from 'react-router';
import { MapPin, Settings, Bell, HelpCircle, Edit, CheckCircle, Trash2, BadgeCheck, Star, LogOut, LogIn, X, ChevronLeft, ChevronDown, Phone as PhoneIcon, MessageCircle, Save, LayoutDashboard, BarChart3 } from 'lucide-react';
import { useAuthStore } from '@/store/authStore';
import { useListingsStore } from '@/store/listingsStore';
import { useToastStore } from '@/store/toastStore';
import { BRAND_DISPLAY, STATUS_DISPLAY, STATES_CITIES, type Listing } from '@/types';
import { formatPrice, getTimeAgo, isValidSudanesePhone, normalizePhone, optimizedImageUrl } from '@/lib/utils';
import './ProfilePage.css';

export default function ProfilePage() {
    const { user, supabaseUserId, signOut, requireAuth, updateProfile } = useAuthStore();
    const {
        fetchMyListings,
        updateListingStatus,
        deleteListing,
        geoPreference,
        setGeoPreference,
    } = useListingsStore();
    const toast = useToastStore((s) => s.show);
    const navigate = useNavigate();
    const location = useLocation();
    const [myListings, setMyListings] = useState<Listing[]>([]);
    const [showLocationModal, setShowLocationModal] = useState(false);
    const [showContactModal, setShowContactModal] = useState(false);
    const [tempState, setTempState] = useState(user?.state || 'الخرطوم');
    const [tempCity, setTempCity] = useState(user?.city_locality || 'الخرطوم');
    const [tempPhone, setTempPhone] = useState(user?.phone_number || '+249');
    const [tempWhatsapp, setTempWhatsapp] = useState(user?.whatsapp_number || '+249');
    const [locationDropdown, setLocationDropdown] = useState<'state' | 'city' | null>(null);
    const [savingLocation, setSavingLocation] = useState(false);
    const [savingContact, setSavingContact] = useState(false);

    useEffect(() => {
        if (supabaseUserId) {
            fetchMyListings(supabaseUserId).then(setMyListings);
        }
    }, [supabaseUserId, fetchMyListings]);

    const activeListings = myListings.filter((p) => p.status === 'ACTIVE');
    const soldListings = myListings.filter((p) => p.status === 'SOLD');
    const shouldShowContactSettings = !!user && (user.role === 'ADMIN' || myListings.length > 0);

    const handleMarkSold = async (id: string) => {
        try {
            await updateListingStatus(id, 'SOLD');
            setMyListings((prev) => prev.map((p) => p.id === id ? { ...p, status: 'SOLD' as const } : p));
            toast('تم تحديد الإعلان كمباع', 'success');
        } catch (err: any) {
            toast(err?.message || 'فشل في تحديث حالة الإعلان', 'error');
        }
    };

    const handleDelete = async (id: string) => {
        try {
            await deleteListing(id);
            setMyListings((prev) => prev.filter((p) => p.id !== id));
            toast('تم حذف الإعلان', 'success');
        } catch (err: any) {
            toast(err?.message || 'فشل في حذف الإعلان', 'error');
        }
    };

    const getStatusColor = (status: string) => {
        const map: Record<string, string> = { ACTIVE: 'var(--success)', SOLD: 'var(--text-muted)', HIDDEN: 'var(--warning)', BANNED: 'var(--danger)' };
        return map[status] || 'var(--text-secondary)';
    };

    if (!user) {
        return (
            <div className="page">
                <header className="page-header"><h1>حسابي</h1></header>
                <div className="page-content">
                    <div className="section" style={{ marginTop: 0 }}>
                        <h3 className="section-title">الإعدادات</h3>
                        <button className="card settings-row" onClick={() => {
                            setTempState(geoPreference.state || 'الخرطوم');
                            setTempCity(geoPreference.city || '');
                            setShowLocationModal(true);
                        }}>
                            <div className="settings-icon" style={{ background: 'var(--primary-10)' }}>
                                <MapPin size={20} color="var(--primary)" />
                            </div>
                            <div className="settings-info">
                                <span className="settings-label">الموقع الجغرافي</span>
                                <span className="settings-value">{geoPreference.city || 'غير محدد'}، {geoPreference.state || 'غير محدد'}</span>
                            </div>
                            <ChevronLeft size={20} color="var(--text-muted)" />
                        </button>
                    </div>

                    <div className="empty-state">
                        <div className="icon-circle"><LogIn size={48} color="var(--text-muted)" /></div>
                        <h3>لم تقم بتسجيل الدخول</h3>
                        <p>يمكنك حفظ موقعك الآن، وسينتقل تلقائياً إلى حسابك بعد تسجيل الدخول</p>
                        <button className="btn btn-primary" style={{ marginTop: 20 }} onClick={() => requireAuth(() => { })}>
                            تسجيل الدخول
                        </button>
                    </div>
                </div>

                {showLocationModal && (
                    <div className="modal-overlay" onClick={() => { setShowLocationModal(false); setLocationDropdown(null); }}>
                        <div className="modal-content" onClick={(e) => e.stopPropagation()}>
                            <div className="modal-header">
                                <button onClick={() => { setShowLocationModal(false); setLocationDropdown(null); }}><X size={24} /></button>
                                <h2 className="modal-title">الموقع الجغرافي</h2>
                                <div style={{ width: 24 }} />
                            </div>
                            <div style={{ padding: '16px 0 24px' }}>
                                <label className="field-label">الولاية</label>
                                <button className="dropdown-trigger" onClick={() => setLocationDropdown(locationDropdown === 'state' ? null : 'state')}>
                                    <span>{tempState}</span>
                                    <ChevronDown size={18} color="var(--text-muted)" />
                                </button>
                                {locationDropdown === 'state' && (
                                    <div className="inline-dropdown">
                                        {Object.keys(STATES_CITIES).map((s) => (
                                            <div key={s} className="dropdown-option" onClick={() => {
                                                setTempState(s);
                                                setTempCity('');
                                                setLocationDropdown(null);
                                            }}>
                                                <span>{s}</span>
                                                {tempState === s && <span style={{ color: 'var(--primary)', fontWeight: 700 }}>✓</span>}
                                            </div>
                                        ))}
                                    </div>
                                )}

                                <label className="field-label" style={{ marginTop: 16 }}>المحلية</label>
                                <button className="dropdown-trigger" onClick={() => setLocationDropdown(locationDropdown === 'city' ? null : 'city')}>
                                    <span className={tempCity ? '' : 'placeholder'}>{tempCity || 'اختر المحلية'}</span>
                                    <ChevronDown size={18} color="var(--text-muted)" />
                                </button>
                                {locationDropdown === 'city' && (
                                    <div className="inline-dropdown">
                                        {(STATES_CITIES[tempState] || []).map((c) => (
                                            <div key={c} className="dropdown-option" onClick={() => {
                                                setTempCity(c);
                                                setLocationDropdown(null);
                                            }}>
                                                <span>{c}</span>
                                                {tempCity === c && <span style={{ color: 'var(--primary)', fontWeight: 700 }}>✓</span>}
                                            </div>
                                        ))}
                                    </div>
                                )}

                                <button
                                    className="btn btn-primary"
                                    style={{ width: '100%', marginTop: 24 }}
                                    onClick={() => {
                                        setGeoPreference({
                                            state: tempState,
                                            city: tempCity,
                                            source: 'manual',
                                            lastUpdatedAt: new Date().toISOString(),
                                        });
                                        toast('تم تحديث الموقع بنجاح', 'success');
                                        setShowLocationModal(false);
                                        setLocationDropdown(null);
                                    }}
                                >
                                    <Save size={18} /> حفظ الموقع
                                </button>
                            </div>
                        </div>
                    </div>
                )}
            </div>
        );
    }

    return (
        <div className="page">
            <div className="page-content" style={{ padding: 0 }}>
                {/* Profile Header */}
                <div className="profile-header">
                    <div className="avatar-wrap">
                        <div className="avatar">{user.full_name?.charAt(0) || '?'}</div>
                        {user.is_verified_merchant && (
                            <div className="verified-badge"><BadgeCheck size={20} color="var(--verified)" /></div>
                        )}
                    </div>
                    <h2 className="user-name">{user.full_name}</h2>
                    {user.is_verified_merchant && (
                        <span className="merchant-tag"><BadgeCheck size={12} /> تاجر موثق</span>
                    )}
                    {shouldShowContactSettings && (
                        <p className="user-phone">{user.phone_number || 'لم يُضف رقم هاتف بعد'}</p>
                    )}
                    <div className="location-badge">
                        <MapPin size={14} />
                        <span>{user.city_locality || 'غير محدد'}، {user.state || 'غير محدد'}</span>
                    </div>
                </div>

                {/* Stats */}
                <div className="stats-row">
                    <div className="card stat-box">
                        <span className="stat-num">{activeListings.length}</span>
                        <span className="stat-lbl">إعلان نشط</span>
                    </div>
                    <div className="card stat-box">
                        <span className="stat-num">{soldListings.length}</span>
                        <span className="stat-lbl">تم بيعه</span>
                    </div>
                </div>

                {/* Dashboard Access — for merchants */}
                {(user.role === 'MERCHANT' || user.role === 'ADMIN') && (
                    <div className="section" style={{ marginTop: 12 }}>
                        <button
                            className="dashboard-access-btn"
                            onClick={() => navigate('/dashboard')}
                        >
                            <div className="dashboard-access-icon">
                                <LayoutDashboard size={24} color="var(--primary)" />
                            </div>
                            <div className="dashboard-access-info">
                                <span className="dashboard-access-title">لوحة تحكم التاجر</span>
                                <span className="dashboard-access-desc">تحليلات، إدارة الإعلانات، إعدادات المتجر</span>
                            </div>
                            <ChevronLeft size={20} color="var(--primary)" />
                        </button>
                    </div>
                )}

                {/* My Listings */}
                <div className="section">
                    <h3 className="section-title">إعلاناتي</h3>
                    {myListings.length === 0 ? (
                        <div className="card" style={{ padding: 30, textAlign: 'center', color: 'var(--text-muted)' }}>
                            لم تنشر أي إعلانات بعد
                        </div>
                    ) : (
                        myListings.map((product) => (
                            <div key={product.id} className="card listing-card">
                                <Link to={`/product/${product.id}`} state={{ from: `${location.pathname}${location.search}` }} className="listing-top">
                                    <img
                                        src={optimizedImageUrl(product.images?.[0], 200)}
                                        alt={product.model}
                                    />
                                    <div className="listing-info">
                                        <p className="listing-model">{BRAND_DISPLAY[product.brand]} {product.model}</p>
                                        <p className="listing-specs">{product.ram} • {product.storage}</p>
                                        <p className="listing-price">{formatPrice(product.price)}</p>
                                        <div className="listing-status-row">
                                            <span className="status-dot" style={{ background: getStatusColor(product.status) }} />
                                            <span style={{ color: getStatusColor(product.status), fontSize: 12, fontWeight: 600 }}>
                                                {STATUS_DISPLAY[product.status]}
                                            </span>
                                            <span className="listing-time">{getTimeAgo(product.created_at)}</span>
                                        </div>
                                    </div>
                                </Link>
                                {product.status === 'ACTIVE' && (
                                    <div className="listing-actions">
                                        <button className="action-btn success" onClick={() => handleMarkSold(product.id)}>
                                            <CheckCircle size={16} /> تم البيع
                                        </button>
                                        <button className="action-btn danger" onClick={() => handleDelete(product.id)}>
                                            <Trash2 size={16} /> حذف
                                        </button>
                                    </div>
                                )}
                            </div>
                        ))
                    )}
                </div>

                {/* Settings */}
                <div className="section">
                    <h3 className="section-title">الإعدادات</h3>
                    <button className="card settings-row" onClick={() => {
                        setTempState(user.state || 'الخرطوم');
                        setTempCity(user.city_locality || '');
                        setShowLocationModal(true);
                    }}>
                        <div className="settings-icon" style={{ background: 'var(--primary-10)' }}>
                            <MapPin size={20} color="var(--primary)" />
                        </div>
                        <div className="settings-info">
                            <span className="settings-label">الموقع الجغرافي</span>
                            <span className="settings-value">{user.city_locality || 'غير محدد'}، {user.state || 'غير محدد'}</span>
                        </div>
                        <ChevronLeft size={20} color="var(--text-muted)" />
                    </button>

                    {shouldShowContactSettings && (
                        <button className="card settings-row" onClick={() => {
                            setTempPhone(user.phone_number || '+249');
                            setTempWhatsapp(user.whatsapp_number || '+249');
                            setShowContactModal(true);
                        }}>
                            <div className="settings-icon" style={{ background: 'rgba(5, 150, 105, 0.1)' }}>
                                <PhoneIcon size={20} color="var(--secondary)" />
                            </div>
                            <div className="settings-info">
                                <span className="settings-label">معلومات التواصل</span>
                                <span className="settings-value">{user.phone_number || 'غير محدد'}</span>
                            </div>
                            <ChevronLeft size={20} color="var(--text-muted)" />
                        </button>
                    )}
                </div>

                {/* About + Logout */}
                <div className="section">
                    <div className="card about-card">
                        <h2 style={{ fontSize: 24, fontWeight: 800, color: 'var(--primary)' }}>Vizzo</h2>
                        <p style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>الإصدار 2.0.0 — PWA</p>
                        <p style={{ fontSize: 13, color: 'var(--text-secondary)', textAlign: 'center', marginTop: 12, lineHeight: '20px' }}>
                            منصة إعلانات مبوبة متقدمة لبيع وشراء الهواتف الذكية — تواصل مباشر وآمن
                        </p>
                    </div>
                    <button className="btn btn-primary" style={{ width: '100%', marginTop: 16, background: 'var(--danger)' }} onClick={signOut}>
                        <LogOut size={18} /> تسجيل الخروج
                    </button>
                </div>
            </div>

            {/* Location Modal */}
            {showLocationModal && (
                <div className="modal-overlay" onClick={() => { setShowLocationModal(false); setLocationDropdown(null); }}>
                    <div className="modal-content" onClick={(e) => e.stopPropagation()}>
                        <div className="modal-header">
                            <button onClick={() => { setShowLocationModal(false); setLocationDropdown(null); }}><X size={24} /></button>
                            <h2 className="modal-title">الموقع الجغرافي</h2>
                            <div style={{ width: 24 }} />
                        </div>
                        <div style={{ padding: '16px 0 24px' }}>
                            <label className="field-label">الولاية</label>
                            <button className="dropdown-trigger" onClick={() => setLocationDropdown(locationDropdown === 'state' ? null : 'state')}>
                                <span>{tempState}</span>
                                <ChevronDown size={18} color="var(--text-muted)" />
                            </button>
                            {locationDropdown === 'state' && (
                                <div className="inline-dropdown">
                                    {Object.keys(STATES_CITIES).map((s) => (
                                        <div key={s} className="dropdown-option" onClick={() => {
                                            setTempState(s);
                                            setTempCity('');
                                            setLocationDropdown(null);
                                        }}>
                                            <span>{s}</span>
                                            {tempState === s && <span style={{ color: 'var(--primary)', fontWeight: 700 }}>✓</span>}
                                        </div>
                                    ))}
                                </div>
                            )}

                            <label className="field-label" style={{ marginTop: 16 }}>المحلية</label>
                            <button className="dropdown-trigger" onClick={() => setLocationDropdown(locationDropdown === 'city' ? null : 'city')}>
                                <span className={tempCity ? '' : 'placeholder'}>{tempCity || 'اختر المحلية'}</span>
                                <ChevronDown size={18} color="var(--text-muted)" />
                            </button>
                            {locationDropdown === 'city' && (
                                <div className="inline-dropdown">
                                    {(STATES_CITIES[tempState] || []).map((c) => (
                                        <div key={c} className="dropdown-option" onClick={() => {
                                            setTempCity(c);
                                            setLocationDropdown(null);
                                        }}>
                                            <span>{c}</span>
                                            {tempCity === c && <span style={{ color: 'var(--primary)', fontWeight: 700 }}>✓</span>}
                                        </div>
                                    ))}
                                </div>
                            )}

                            <button
                                className="btn btn-primary"
                                style={{ width: '100%', marginTop: 24 }}
                                disabled={savingLocation}
                                onClick={async () => {
                                    setSavingLocation(true);
                                    const err = await updateProfile({ state: tempState, city_locality: tempCity });
                                    setSavingLocation(false);
                                    if (err) {
                                        toast(err, 'error');
                                    } else {
                                        setGeoPreference({
                                            state: tempState,
                                            city: tempCity,
                                            source: 'profile',
                                            lastUpdatedAt: new Date().toISOString(),
                                        });
                                        toast('تم تحديث الموقع بنجاح', 'success');
                                        setShowLocationModal(false);
                                        setLocationDropdown(null);
                                    }
                                }}
                            >
                                <Save size={18} /> {savingLocation ? 'جاري الحفظ...' : 'حفظ الموقع'}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Contact Info Modal */}
            {showContactModal && (
                <div className="modal-overlay" onClick={() => setShowContactModal(false)}>
                    <div className="modal-content" onClick={(e) => e.stopPropagation()}>
                        <div className="modal-header">
                            <button onClick={() => setShowContactModal(false)}><X size={24} /></button>
                            <h2 className="modal-title">معلومات التواصل</h2>
                            <div style={{ width: 24 }} />
                        </div>
                        <div style={{ padding: '16px 0 24px' }}>
                            <label className="field-label">رقم الهاتف</label>
                            <div className="contact-input-wrap">
                                <PhoneIcon size={18} color="var(--text-muted)" />
                                <input
                                    type="tel"
                                    placeholder="+249XXXXXXXXX"
                                    value={tempPhone}
                                    onChange={(e) => {
                                        let val = e.target.value;
                                        if (!val.startsWith('+249')) val = '+249';
                                        setTempPhone(val);
                                    }}
                                    dir="ltr"
                                    style={{ textAlign: 'left' }}
                                />
                            </div>

                            <label className="field-label" style={{ marginTop: 16 }}>رقم الواتساب</label>
                            <div className="contact-input-wrap whatsapp">
                                <MessageCircle size={18} color="var(--whatsapp)" />
                                <input
                                    type="tel"
                                    placeholder="+249XXXXXXXXX"
                                    value={tempWhatsapp}
                                    onChange={(e) => {
                                        let val = e.target.value;
                                        if (!val.startsWith('+249')) val = '+249';
                                        setTempWhatsapp(val);
                                    }}
                                    dir="ltr"
                                    style={{ textAlign: 'left' }}
                                />
                            </div>
                            <p style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 8 }}>
                                سيتمكن المشترون من التواصل معك عبر هذه الأرقام
                            </p>

                            <button
                                className="btn btn-primary"
                                style={{ width: '100%', marginTop: 24 }}
                                disabled={savingContact}
                                onClick={async () => {
                                    // Validate phone numbers before saving
                                    if (tempPhone && tempPhone !== '+249' && !isValidSudanesePhone(tempPhone)) {
                                        toast('رقم الهاتف غير صحيح. الصيغة: +249XXXXXXXXX', 'error');
                                        return;
                                    }
                                    if (tempWhatsapp && tempWhatsapp !== '+249' && !isValidSudanesePhone(tempWhatsapp)) {
                                        toast('رقم الواتساب غير صحيح. الصيغة: +249XXXXXXXXX', 'error');
                                        return;
                                    }
                                    setSavingContact(true);
                                    const normalizedPhone = tempPhone && tempPhone !== '+249' ? normalizePhone(tempPhone) : null;
                                    const normalizedWhatsapp = tempWhatsapp && tempWhatsapp !== '+249' ? normalizePhone(tempWhatsapp) : null;
                                    const err = await updateProfile({
                                        phone_number: normalizedPhone,
                                        whatsapp_number: normalizedWhatsapp,
                                    });
                                    setSavingContact(false);
                                    if (err) {
                                        toast(err, 'error');
                                    } else {
                                        toast('تم تحديث معلومات التواصل بنجاح', 'success');
                                        setShowContactModal(false);
                                    }
                                }}
                            >
                                <Save size={18} /> {savingContact ? 'جاري الحفظ...' : 'حفظ المعلومات'}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
