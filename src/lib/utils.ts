const FALLBACK_IMAGE = 'https://images.unsplash.com/photo-1511707171634-5f897ff02aa9?w=400&h=400&fit=crop';
const ALLOWED_IMAGE_HOSTS = ['res.cloudinary.com', 'images.unsplash.com'];

/** Returns a safe image URL, rejecting anything that isn't from a trusted CDN host. */
export function safeImageUrl(url: string | undefined | null): string {
    if (!url || typeof url !== 'string') return FALLBACK_IMAGE;
    try {
        const parsed = new URL(url);
        if (parsed.protocol !== 'https:') return FALLBACK_IMAGE;
        if (!ALLOWED_IMAGE_HOSTS.some(h => parsed.hostname === h || parsed.hostname.endsWith('.' + h))) {
            return FALLBACK_IMAGE;
        }
        return url;
    } catch {
        return FALLBACK_IMAGE;
    }
}

interface OptimizedImageOptions {
    quality?: string;
    format?: 'auto' | 'webp';
    fit?: 'limit' | 'fill' | 'pad';
}

/**
 * Returns a Cloudinary-optimized image URL with width, format, and quality transforms.
 * For non-Cloudinary URLs, returns the safe URL as-is.
 * This dramatically reduces image payload on mobile networks (Sudan: 2G/3G).
 *
 * Example: transforms a raw upload URL like
 *   https://res.cloudinary.com/xxx/image/upload/v123/listings/abc.jpg
 * into:
 *   https://res.cloudinary.com/xxx/image/upload/c_limit,w_400,f_auto,q_auto,dpr_auto/v123/listings/abc.jpg
 */
export function optimizedImageUrl(
    url: string | undefined | null,
    width = 400,
    options: OptimizedImageOptions = {},
): string {
    const safe = safeImageUrl(url);
    if (!safe.includes('res.cloudinary.com')) return safe;

    const {
        quality = 'auto',
        format = 'auto',
        fit = 'limit',
    } = options;
    const boundedWidth = Math.max(100, Math.round(width));
    const transforms = `c_${fit},w_${boundedWidth},f_${format},q_${quality},dpr_auto`;

    // Insert transformation params after /upload/
    return safe.replace(
        '/upload/',
        `/upload/${transforms}/`,
    );
}

export function formatPrice(price: number): string {
    return price.toLocaleString('ar-SA') + ' ج.س';
}

export function getTimeAgo(timestamp: string | number): string {
    const date = typeof timestamp === 'string' ? new Date(timestamp) : new Date(timestamp);
    const diff = Date.now() - date.getTime();
    const minutes = Math.floor(diff / 60000);
    const hours = Math.floor(diff / 3600000);
    const days = Math.floor(diff / 86400000);

    if (minutes < 1) return 'الآن';
    if (minutes < 60) return `منذ ${minutes} دقيقة`;
    if (hours < 24) return `منذ ${hours} ساعة`;
    if (days < 7) return `منذ ${days} يوم`;
    if (days < 30) return `منذ ${Math.floor(days / 7)} أسبوع`;
    return `منذ ${Math.floor(days / 30)} شهر`;
}

export function getConditionShort(condition: string): string {
    if (condition === 'NEW') return 'جديد';
    if (condition === 'USED_LIKE_NEW') return 'شبه جديد';
    return 'مستعمل';
}

export function getVisitorId(): string {
    const KEY = 'quanta_visitor_id';
    let id = localStorage.getItem(KEY);
    if (!id) {
        // Migrate from old key
        id = localStorage.getItem('aman_visitor_id');
        if (id) {
            localStorage.setItem(KEY, id);
            localStorage.removeItem('aman_visitor_id');
        } else {
            // Use cryptographically strong random ID instead of Math.random()
            id = 'v_' + crypto.randomUUID().replace(/-/g, '');
            localStorage.setItem(KEY, id);
        }
    }
    return id;
}

/**
 * Validates a Sudanese phone number format: +249XXXXXXXXX (13 chars total)
 */
export function isValidSudanesePhone(phone: string): boolean {
    if (!phone || phone === '+249') return false;
    const cleaned = phone.replace(/[\s-]/g, '');
    return /^\+249\d{9}$/.test(cleaned);
}

/**
 * Normalizes a phone number to +249XXXXXXXXX format.
 * Handles: "0912345678" → "+249912345678", "249912345678" → "+249912345678"
 */
export function normalizePhone(phone: string): string {
    let digits = phone.replace(/[^\d+]/g, '');
    // Already in correct format
    if (/^\+249\d{9}$/.test(digits)) return digits;
    // Has 249 prefix without +
    if (/^249\d{9}$/.test(digits)) return '+' + digits;
    // Local format starting with 0
    if (/^0\d{9}$/.test(digits)) return '+249' + digits.substring(1);
    // Just digits, 9 chars
    if (/^\d{9}$/.test(digits)) return '+249' + digits;
    // Return as-is if can't normalize
    return phone;
}
