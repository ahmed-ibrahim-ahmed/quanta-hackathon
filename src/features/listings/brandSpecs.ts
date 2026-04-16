import type {
    AdditionalSpecValue,
    ListingAdditionalSpecs,
    PhoneBrand,
} from '@/types';

export type AdditionalSpecFieldType = 'text' | 'number' | 'select';

export interface AdditionalSpecOption {
    label: string;
    value: string;
}

export interface AdditionalSpecFieldDefinition {
    key: string;
    label: string;
    type: AdditionalSpecFieldType;
    required?: boolean;
    placeholder?: string;
    options?: AdditionalSpecOption[];
    min?: number;
    max?: number;
    suffix?: string;
}

export interface BrandAdditionalSpecsConfig {
    title: string;
    fields: AdditionalSpecFieldDefinition[];
}

const YES_NO_OPTIONS: AdditionalSpecOption[] = [
    { label: 'نعم', value: 'yes' },
    { label: 'لا', value: 'no' },
];

const LOCK_OPTIONS: AdditionalSpecOption[] = [
    { label: 'مفتوح', value: 'unlocked' },
    { label: 'مقفول', value: 'locked' },
    { label: 'غير معروف', value: 'unknown' },
];

const APPLE_CONFIG: BrandAdditionalSpecsConfig = {
    title: 'مواصفات إضافية (Apple)',
    fields: [
        { key: 'color', label: 'اللون', type: 'text', required: true, placeholder: 'مثال: أسود / Titanium Blue' },
        { key: 'battery_health_percent', label: 'صحة البطارية', type: 'number', min: 50, max: 100, suffix: '%' },
        { key: 'icloud_status', label: 'حالة iCloud', type: 'select', required: true, options: LOCK_OPTIONS },
        { key: 'face_id_status', label: 'Face ID يعمل', type: 'select', options: YES_NO_OPTIONS },
        { key: 'true_tone_status', label: 'True Tone يعمل', type: 'select', options: YES_NO_OPTIONS },
        { key: 'screen_refresh_rate_hz', label: 'معدل التحديث', type: 'number', min: 30, max: 240, suffix: 'Hz' },
        { key: 'battery_cycle_count', label: 'عدد دورات البطارية', type: 'number', min: 0, max: 4000 },
        { key: 'screen_resolution', label: 'دقة الشاشة', type: 'text', placeholder: 'مثال: 2556x1179' },
        { key: 'chipset', label: 'المعالج', type: 'text', placeholder: 'مثال: A17 Pro' },
    ],
};

const PREMIUM_ANDROID_CONFIG: BrandAdditionalSpecsConfig = {
    title: 'مواصفات إضافية',
    fields: [
        { key: 'color', label: 'اللون', type: 'text', required: true, placeholder: 'مثال: أسود / أخضر' },
        { key: 'battery_capacity_mah', label: 'سعة البطارية', type: 'number', required: true, min: 1000, max: 9000, suffix: 'mAh' },
        { key: 'screen_refresh_rate_hz', label: 'معدل التحديث', type: 'number', min: 30, max: 240, suffix: 'Hz' },
        { key: 'screen_resolution', label: 'دقة الشاشة', type: 'text', placeholder: 'مثال: 2400x1080' },
        { key: 'chipset', label: 'المعالج', type: 'text', placeholder: 'مثال: Snapdragon 8 Gen 3' },
        { key: 'charging_watt', label: 'سرعة الشحن', type: 'number', min: 5, max: 240, suffix: 'W' },
        { key: 'supports_5g', label: 'يدعم 5G', type: 'select', options: YES_NO_OPTIONS },
        { key: 'sim_type', label: 'نوع الشرائح', type: 'select', options: [
            { label: 'شريحة واحدة', value: 'single_sim' },
            { label: 'شريحتين', value: 'dual_sim' },
            { label: 'eSIM + شريحة', value: 'esim_plus_sim' },
        ] },
    ],
};

const VALUE_ANDROID_CONFIG: BrandAdditionalSpecsConfig = {
    title: 'مواصفات إضافية',
    fields: [
        { key: 'color', label: 'اللون', type: 'text', required: true, placeholder: 'مثال: أزرق / أسود' },
        { key: 'battery_capacity_mah', label: 'سعة البطارية', type: 'number', required: true, min: 1000, max: 9000, suffix: 'mAh' },
        { key: 'screen_refresh_rate_hz', label: 'معدل التحديث', type: 'number', min: 30, max: 240, suffix: 'Hz' },
        { key: 'screen_resolution', label: 'دقة الشاشة', type: 'text', placeholder: 'مثال: 1612x720' },
        { key: 'chipset', label: 'المعالج', type: 'text', placeholder: 'مثال: Helio G99' },
        { key: 'charger_included', label: 'الشاحن موجود', type: 'select', options: YES_NO_OPTIONS },
        { key: 'fingerprint_status', label: 'البصمة تعمل', type: 'select', options: YES_NO_OPTIONS },
        { key: 'sim_type', label: 'نوع الشرائح', type: 'select', options: [
            { label: 'شريحة واحدة', value: 'single_sim' },
            { label: 'شريحتين', value: 'dual_sim' },
        ] },
    ],
};

const GENERIC_CONFIG: BrandAdditionalSpecsConfig = {
    title: 'مواصفات إضافية',
    fields: [
        { key: 'color', label: 'اللون', type: 'text', required: true, placeholder: 'مثال: أسود' },
        { key: 'battery_capacity_mah', label: 'سعة البطارية', type: 'number', min: 1000, max: 9000, suffix: 'mAh' },
        { key: 'screen_refresh_rate_hz', label: 'معدل التحديث', type: 'number', min: 30, max: 240, suffix: 'Hz' },
        { key: 'screen_resolution', label: 'دقة الشاشة', type: 'text', placeholder: 'مثال: 2400x1080' },
        { key: 'chipset', label: 'المعالج', type: 'text', placeholder: 'مثال: Snapdragon / Helio / Exynos' },
        { key: 'charging_watt', label: 'سرعة الشحن', type: 'number', min: 5, max: 240, suffix: 'W' },
    ],
};

const BRAND_CONFIGS: Partial<Record<PhoneBrand, BrandAdditionalSpecsConfig>> = {
    APPLE: APPLE_CONFIG,
    SAMSUNG: PREMIUM_ANDROID_CONFIG,
    XIAOMI: PREMIUM_ANDROID_CONFIG,
    ONEPLUS: PREMIUM_ANDROID_CONFIG,
    GOOGLE: PREMIUM_ANDROID_CONFIG,
    HUAWEI: PREMIUM_ANDROID_CONFIG,
    OPPO: PREMIUM_ANDROID_CONFIG,
    VIVO: PREMIUM_ANDROID_CONFIG,
    REALME: PREMIUM_ANDROID_CONFIG,
    MOTOROLA: PREMIUM_ANDROID_CONFIG,
    HONOR: PREMIUM_ANDROID_CONFIG,
    NOKIA: VALUE_ANDROID_CONFIG,
    TECNO: VALUE_ANDROID_CONFIG,
    INFINIX: VALUE_ANDROID_CONFIG,
    ITEL: VALUE_ANDROID_CONFIG,
    OTHER: GENERIC_CONFIG,
};

export function getBrandAdditionalSpecsConfig(brand: PhoneBrand | ''): BrandAdditionalSpecsConfig {
    if (!brand) return GENERIC_CONFIG;
    return BRAND_CONFIGS[brand] || GENERIC_CONFIG;
}

export function normalizeAdditionalSpecsInput(
    rawValues: Record<string, string>,
    config: BrandAdditionalSpecsConfig,
): ListingAdditionalSpecs {
    const values: ListingAdditionalSpecs = {};
    const fieldsByKey = new Map(config.fields.map((field) => [field.key, field]));

    for (const [key, value] of Object.entries(rawValues)) {
        const field = fieldsByKey.get(key);
        if (!field) continue;

        const trimmed = value.trim();
        if (!trimmed) continue;

        if (field.type === 'number') {
            const parsed = Number(trimmed);
            if (!Number.isNaN(parsed)) {
                values[key] = parsed;
            }
            continue;
        }

        values[key] = trimmed;
    }

    return values;
}

export function isAdditionalSpecFilled(value: AdditionalSpecValue | undefined): boolean {
    if (value === undefined) return false;
    if (typeof value === 'string') return value.trim().length > 0;
    return true;
}

export function getAdditionalSpecLabel(key: string, brand: PhoneBrand): string {
    const config = getBrandAdditionalSpecsConfig(brand);
    const found = config.fields.find((field) => field.key === key);
    return found?.label || key;
}
