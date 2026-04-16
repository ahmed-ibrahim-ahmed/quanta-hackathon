import { useState, useRef, useEffect } from 'react';
import { useNavigate } from 'react-router';
import { Camera, ChevronDown, X, Plus, Trash2 } from 'lucide-react';
import { useAuthStore } from '@/store/authStore';
import { useListingsStore } from '@/store/listingsStore';
import { useToastStore } from '@/store/toastStore';
import { useMerchantStore } from '@/store/merchantStore';
import { BRANDS, BRAND_DISPLAY, RAM_OPTIONS, STORAGE_OPTIONS, CONDITIONS, CONDITION_DISPLAY, STATES_CITIES } from '@/types';
import type { PhoneBrand, PhoneCondition, RamCapacity, StorageCapacity } from '@/types';
import { uploadImagesToCloudinary } from '@/lib/cloudinary';
import {
    getBrandAdditionalSpecsConfig,
    isAdditionalSpecFilled,
    normalizeAdditionalSpecsInput,
} from '@/features/listings/brandSpecs';
import './SellPage.css';

type DropdownField = 'brand' | 'ram' | 'storage' | 'condition' | 'state' | 'city' | null;

export default function SellPage() {
    const { requireAuth, ensureMerchantRole } = useAuthStore();
    const { createListing } = useListingsStore();
    const toast = useToastStore((s) => s.show);
    const navigate = useNavigate();

    const [brand, setBrand] = useState('');
    const [model, setModel] = useState('');
    const [ram, setRam] = useState('');
    const [storage, setStorage] = useState('');
    const [condition, setCondition] = useState('');
    const [description, setDescription] = useState('');
    const [price, setPrice] = useState('');
    const [selectedState, setSelectedState] = useState('الخرطوم');
    const [selectedCity, setSelectedCity] = useState('الخرطوم');
    const [additionalSpecs, setAdditionalSpecs] = useState<Record<string, string>>({});
    const [activeDropdown, setActiveDropdown] = useState<DropdownField>(null);
    const [submitted, setSubmitted] = useState(false);
    const [images, setImages] = useState<{ file: File; preview: string }[]>([]);
    const [uploading, setUploading] = useState(false);
    const fileInputRef = useRef<HTMLInputElement>(null);

    // Restore form state from sessionStorage if user was redirected to OAuth
    // mid-submission and came back. This prevents data loss across the redirect.
    useEffect(() => {
        try {
            const saved = sessionStorage.getItem('quanta_sell_draft');
            if (saved) {
                const draft = JSON.parse(saved);
                if (draft.brand) setBrand(draft.brand);
                if (draft.model) setModel(draft.model);
                if (draft.ram) setRam(draft.ram);
                if (draft.storage) setStorage(draft.storage);
                if (draft.condition) setCondition(draft.condition);
                if (draft.description) setDescription(draft.description);
                if (draft.price) setPrice(draft.price);
                if (draft.selectedState) setSelectedState(draft.selectedState);
                if (draft.selectedCity) setSelectedCity(draft.selectedCity);
                if (draft.additionalSpecs && typeof draft.additionalSpecs === 'object') {
                    setAdditionalSpecs(draft.additionalSpecs as Record<string, string>);
                }
                // Note: images (File objects) cannot be serialized to sessionStorage,
                // so the user will need to re-select photos. This is acceptable UX.
                sessionStorage.removeItem('quanta_sell_draft');
            }
        } catch { /* ignore */ }
    }, []);

    // Clean up object URLs on unmount to prevent memory leaks.
    // We use a ref to track the current images array so the cleanup
    // always revokes the latest URLs, not the initially-captured empty array.
    const imagesRef = useRef(images);
    imagesRef.current = images;
    useEffect(() => {
        return () => {
            imagesRef.current.forEach(img => URL.revokeObjectURL(img.preview));
        };
    }, []);

    const handleImageSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
        const files = e.target.files;
        if (!files) return;
        const newImages = Array.from(files).slice(0, 5 - images.length).map((file) => ({
            file,
            preview: URL.createObjectURL(file),
        }));
        setImages((prev) => [...prev, ...newImages].slice(0, 5));
        if (fileInputRef.current) fileInputRef.current.value = '';
    };

    const removeImage = (index: number) => {
        setImages((prev) => {
            URL.revokeObjectURL(prev[index].preview);
            return prev.filter((_, i) => i !== index);
        });
    };

    const uploadImages = async (): Promise<string[]> => {
        return uploadImagesToCloudinary(images.map((img) => img.file));
    };

    const validate = (): string | null => {
        const brandConfig = getBrandAdditionalSpecsConfig(brand as PhoneBrand);
        const normalizedAdditionalSpecs = normalizeAdditionalSpecsInput(additionalSpecs, brandConfig);

        if (images.length === 0) return 'يرجى إضافة صورة واحدة على الأقل';
        if (!brand) return 'يرجى اختيار الشركة المصنعة';
        if (!model.trim()) return 'يرجى إدخال موديل الجهاز';
        if (model.trim().length > 200) return 'اسم الموديل طويل جداً (الحد الأقصى 200 حرف)';
        if (!ram) return 'يرجى اختيار حجم الرام';
        if (!storage) return 'يرجى اختيار سعة التخزين';
        if (!condition) return 'يرجى اختيار حالة الجهاز';
        if (!price.trim() || isNaN(parseFloat(price)) || parseFloat(price) <= 0) return 'يرجى إدخال سعر صحيح';
        if (description.trim().length > 2000) return 'الوصف طويل جداً (الحد الأقصى 2000 حرف)';
        if (!selectedState) return 'يرجى اختيار الولاية';
        if (!selectedCity) return 'يرجى اختيار المدينة';

        const requiredFields = brandConfig.fields.filter((field) => field.required);
        const firstMissingRequired = requiredFields.find(
            (field) => !isAdditionalSpecFilled(normalizedAdditionalSpecs[field.key]),
        );
        if (firstMissingRequired) {
            return `يرجى إدخال ${firstMissingRequired.label}`;
        }

        if (brand === 'APPLE' && condition !== 'NEW' && !isAdditionalSpecFilled(normalizedAdditionalSpecs.battery_health_percent)) {
            return 'يرجى إدخال صحة البطارية لأجهزة Apple المستعملة';
        }

        return null;
    };

    const handleSubmit = () => {
        setSubmitted(true);
        const validationError = validate();
        if (validationError) {
            toast(validationError, 'error');
            return;
        }

        // Save form state to sessionStorage before triggering auth.
        // If the user isn't logged in, requireAuth will open the auth modal → Google
        // OAuth redirect → page unloads → all React state is lost.
        // By persisting the draft, we restore it when the user returns to /sell.
        const { user } = useAuthStore.getState();
        if (!user) {
            try {
                sessionStorage.setItem('quanta_sell_draft', JSON.stringify({
                    brand, model, ram, storage, condition, description, price,
                    selectedState, selectedCity,
                    additionalSpecs,
                }));
                sessionStorage.setItem('quanta_auth_return', '/sell');
            } catch { /* quota exceeded — proceed without saving */ }
        }

        requireAuth(async () => {
            setUploading(true);
            try {
                // Ensure user has MERCHANT role (auto-upgrade from BUYER)
                const roleReady = await ensureMerchantRole();
                if (!roleReady) {
                    toast('تعذر تفعيل حساب التاجر حالياً. تحقق من اتصال Supabase ثم حاول مرة أخرى', 'error');
                    return;
                }

                const currentUser = useAuthStore.getState().user;
                if (!currentUser) {
                    toast('انتهت جلسة المستخدم. يرجى تسجيل الدخول مرة أخرى', 'error');
                    return;
                }

                const brandConfig = getBrandAdditionalSpecsConfig(brand as PhoneBrand);
                const normalizedAdditionalSpecs = normalizeAdditionalSpecsInput(additionalSpecs, brandConfig);

                // Upload images to Cloudinary
                const imageUrls = await uploadImages();
                if (!imageUrls.length) {
                    toast('فشل في رفع الصور، يرجى المحاولة مرة أخرى', 'error');
                    return;
                }

                const err = await createListing({
                    merchant_id: currentUser.id,
                    brand: brand as PhoneBrand,
                    model: model.trim(),
                    ram: ram as RamCapacity,
                    storage: storage as StorageCapacity,
                    condition: condition as PhoneCondition,
                    price: parseFloat(price),
                    description: description.trim() || null,
                    additional_specs: normalizedAdditionalSpecs,
                    images: imageUrls,
                    listing_state: selectedState,
                    listing_city: selectedCity,
                    status: 'ACTIVE',
                    currency: 'SDG',
                });

                if (err) {
                    toast(err, 'error');
                } else {
                    toast('تم نشر إعلانك بنجاح!', 'success');
                    // Invalidate dashboard analytics cache so the new listing appears immediately
                    useMerchantStore.getState().invalidateCache();
                    // Navigate to profile so the user can see their new listing
                    navigate('/profile');
                }
            } catch (e: any) {
                console.error('Listing creation error:', e);
                toast(e?.message || 'فشل في رفع الصور، يرجى المحاولة مرة أخرى', 'error');
            } finally {
                setUploading(false);
            }
        });
    };

    const getDropdownOptions = (): { label: string; value: string }[] => {
        switch (activeDropdown) {
            case 'brand': return BRANDS.map((b) => ({ label: BRAND_DISPLAY[b], value: b }));
            case 'ram': return RAM_OPTIONS.map((r) => ({ label: r, value: r }));
            case 'storage': return STORAGE_OPTIONS.map((s) => ({ label: s, value: s }));
            case 'condition': return CONDITIONS.map((c) => ({ label: CONDITION_DISPLAY[c].label, value: c }));
            case 'state': return Object.keys(STATES_CITIES).map((s) => ({ label: s, value: s }));
            case 'city': return (STATES_CITIES[selectedState] || []).map((c) => ({ label: c, value: c }));
            default: return [];
        }
    };

    const handleSelect = (value: string) => {
        switch (activeDropdown) {
            case 'brand':
                setBrand(value);
                setAdditionalSpecs({});
                break;
            case 'ram': setRam(value); break;
            case 'storage': setStorage(value); break;
            case 'condition': setCondition(value); break;
            case 'state': setSelectedState(value); setSelectedCity(''); break;
            case 'city': setSelectedCity(value); break;
        }
        setActiveDropdown(null);
    };

    const isErr = (val: string) => submitted && !val;
    const selectedBrandConfig = getBrandAdditionalSpecsConfig(brand as PhoneBrand);

    const dropdownTitles: Record<string, string> = {
        brand: 'الشركة المصنعة', ram: 'الرام', storage: 'التخزين',
        condition: 'حالة الجهاز', state: 'الولاية', city: 'المدينة'
    };

    return (
        <div className="page">
            <header className="page-header">
                <h1>إضافة إعلان جديد</h1>
                <p className="subtitle">أضف هاتفك للبيع عبر المنصة</p>
            </header>

            <div className="page-content sell-content">
                {/* Image Upload Section */}
                <label className="field-label">صور الجهاز * (حتى 5 صور)</label>
                <div className="image-upload-section">
                    {images.map((img, index) => (
                        <div key={index} className="image-preview-item">
                            <img src={img.preview} alt={`صورة ${index + 1}`} />
                            <button className="remove-image-btn" onClick={() => removeImage(index)} type="button">
                                <Trash2 size={14} />
                            </button>
                            {index === 0 && <span className="main-image-label">رئيسية</span>}
                        </div>
                    ))}
                    {images.length < 5 && (
                        <button
                            className={`add-image-btn ${submitted && images.length === 0 ? 'error' : ''}`}
                            onClick={() => fileInputRef.current?.click()}
                            type="button"
                        >
                            <Camera size={24} color="var(--text-muted)" />
                            <span>إضافة صورة</span>
                        </button>
                    )}
                    <input
                        ref={fileInputRef}
                        type="file"
                        accept="image/*"
                        multiple
                        onChange={handleImageSelect}
                        style={{ display: 'none' }}
                    />
                </div>

                <label className="field-label">الشركة المصنعة *</label>
                <button className={`dropdown-trigger ${isErr(brand) ? 'error' : ''}`} onClick={() => setActiveDropdown('brand')}>
                    <span className={brand ? '' : 'placeholder'}>{brand ? BRAND_DISPLAY[brand as PhoneBrand] : 'اختر الشركة المصنعة'}</span>
                    <ChevronDown size={20} color="var(--text-muted)" />
                </button>

                <label className="field-label">موديل الهاتف *</label>
                <input className={`input-field ${isErr(model.trim()) ? 'error' : ''}`} placeholder="مثال: iPhone 15 Pro Max" value={model} onChange={(e) => setModel(e.target.value)} />

                <div className="form-row">
                    <div style={{ flex: 1 }}>
                        <label className="field-label">الرام *</label>
                        <button className={`dropdown-trigger ${isErr(ram) ? 'error' : ''}`} onClick={() => setActiveDropdown('ram')}>
                            <span className={ram ? '' : 'placeholder'}>{ram || 'اختر'}</span>
                            <ChevronDown size={18} color="var(--text-muted)" />
                        </button>
                    </div>
                    <div style={{ flex: 1 }}>
                        <label className="field-label">التخزين *</label>
                        <button className={`dropdown-trigger ${isErr(storage) ? 'error' : ''}`} onClick={() => setActiveDropdown('storage')}>
                            <span className={storage ? '' : 'placeholder'}>{storage || 'اختر'}</span>
                            <ChevronDown size={18} color="var(--text-muted)" />
                        </button>
                    </div>
                </div>

                <label className="field-label">حالة الجهاز *</label>
                <button className={`dropdown-trigger ${isErr(condition) ? 'error' : ''}`} onClick={() => setActiveDropdown('condition')}>
                    <span className={condition ? '' : 'placeholder'}>{condition ? CONDITION_DISPLAY[condition as PhoneCondition].label : 'اختر حالة الجهاز'}</span>
                    <ChevronDown size={20} color="var(--text-muted)" />
                </button>

                {brand && (
                    <div style={{ borderTop: '1px solid var(--border)', margin: '20px 0', paddingTop: 4 }}>
                        <h4 style={{ fontSize: 16, fontWeight: 700, marginBottom: 4 }}>
                            {selectedBrandConfig.title}
                        </h4>
                        <p style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 12 }}>
                            الحقول الأساسية مطلوبة، وباقي المواصفات اختيارية لكنها تساعد المشتري في اتخاذ القرار.
                        </p>

                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10 }}>
                            {selectedBrandConfig.fields.map((field) => {
                                const currentValue = additionalSpecs[field.key] || '';

                                return (
                                    <div key={field.key} style={{ minWidth: 0 }}>
                                        <label className="field-label" style={{ marginTop: 0 }}>
                                            {field.label} {field.required ? '*' : ''}
                                        </label>

                                        {field.type === 'select' ? (
                                            <select
                                                className="input-field"
                                                value={currentValue}
                                                onChange={(event) => setAdditionalSpecs((prev) => ({
                                                    ...prev,
                                                    [field.key]: event.target.value,
                                                }))}
                                            >
                                                <option value="">اختر</option>
                                                {(field.options || []).map((option) => (
                                                    <option key={option.value} value={option.value}>
                                                        {option.label}
                                                    </option>
                                                ))}
                                            </select>
                                        ) : (
                                            <input
                                                className="input-field"
                                                type={field.type === 'number' ? 'number' : 'text'}
                                                value={currentValue}
                                                min={field.min}
                                                max={field.max}
                                                placeholder={field.placeholder || ''}
                                                onChange={(event) => setAdditionalSpecs((prev) => ({
                                                    ...prev,
                                                    [field.key]: event.target.value,
                                                }))}
                                            />
                                        )}

                                        {field.suffix && (
                                            <p style={{ marginTop: 4, fontSize: 11, color: 'var(--text-muted)' }}>
                                                الوحدة: {field.suffix}
                                            </p>
                                        )}
                                    </div>
                                );
                            })}
                        </div>
                    </div>
                )}

                <label className="field-label">السعر (ج.س) *</label>
                <input className={`input-field ${isErr(price.trim()) ? 'error' : ''}`} placeholder="أدخل السعر بالجنيه السوداني" value={price}
                    onChange={(e) => setPrice(e.target.value.replace(/[^0-9]/g, ''))} inputMode="numeric" />

                <label className="field-label">ملاحظات البائع</label>
                <textarea className="input-field" placeholder="ملاحظات حول الجهاز مثلا خدوش شاشة مكسورة و هكذا" value={description} onChange={(e) => setDescription(e.target.value)} rows={4} />

                <div style={{ borderTop: '1px solid var(--border)', margin: '20px 0', paddingTop: 4 }}>
                    <h4 style={{ fontSize: 16, fontWeight: 700, marginBottom: 4 }}>الموقع الجغرافي</h4>
                </div>

                <div className="form-row">
                    <div style={{ flex: 1 }}>
                        <label className="field-label">الولاية</label>
                        <button className="dropdown-trigger" onClick={() => setActiveDropdown('state')}>
                            <span>{selectedState}</span>
                            <ChevronDown size={18} color="var(--text-muted)" />
                        </button>
                    </div>
                    <div style={{ flex: 1 }}>
                        <label className="field-label">المدينة</label>
                        <button className="dropdown-trigger" onClick={() => setActiveDropdown('city')}>
                            <span className={selectedCity ? '' : 'placeholder'}>{selectedCity || 'اختر'}</span>
                            <ChevronDown size={18} color="var(--text-muted)" />
                        </button>
                    </div>
                </div>

                <button className="btn btn-primary sell-submit" onClick={handleSubmit} disabled={uploading}>
                    {uploading ? 'جاري الرفع...' : 'نشر الإعلان'}
                </button>
            </div>

            {/* Dropdown Modal */}
            {activeDropdown && (
                <div className="modal-overlay" onClick={() => setActiveDropdown(null)}>
                    <div className="modal-content" onClick={(e) => e.stopPropagation()}>
                        <div className="modal-header">
                            <button onClick={() => setActiveDropdown(null)}><X size={24} /></button>
                            <h2 className="modal-title">{dropdownTitles[activeDropdown]}</h2>
                            <div style={{ width: 24 }} />
                        </div>
                        <div style={{ paddingBottom: 24 }}>
                            {getDropdownOptions().map((opt) => (
                                <div key={opt.value} className="dropdown-option" onClick={() => handleSelect(opt.value)}>
                                    <span>{opt.label}</span>
                                    {((activeDropdown === 'brand' && brand === opt.value) ||
                                        (activeDropdown === 'ram' && ram === opt.value) ||
                                        (activeDropdown === 'storage' && storage === opt.value) ||
                                        (activeDropdown === 'condition' && condition === opt.value) ||
                                        (activeDropdown === 'state' && selectedState === opt.value) ||
                                        (activeDropdown === 'city' && selectedCity === opt.value)) && (
                                            <span style={{ color: 'var(--primary)', fontWeight: 700 }}>✓</span>
                                        )}
                                </div>
                            ))}
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
