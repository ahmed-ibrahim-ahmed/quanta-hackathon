/**
 * Cloudinary Image Upload Utility — signed uploads via Cloudflare Pages Function.
 *
 * The browser never receives the API secret. Instead it asks `/api/sign-cloudinary`
 * for a short-lived signature, then uploads directly to Cloudinary.
 */

import imageCompression from 'browser-image-compression';

const ALLOWED_FILE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/heic'];
const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024;
const SIGNING_ENDPOINT = '/api/sign-cloudinary';
const REQUEST_TIMEOUT_MS = 20_000;
const MOCK_CLOUD_NAME = 'mocked_cloud';
const MOCK_IMAGE_URL = 'https://res.cloudinary.com/demo/image/upload/sample.jpg';

export type UploadPurpose = 'listing' | 'verification';

interface UploadSignature {
    signature: string;
    timestamp: number;
    api_key: string;
    cloud_name: string;
    folder: string;
}

function shouldUseMockCloudinaryUpload(): boolean {
    return import.meta.env.VITE_CLOUDINARY_CLOUD_NAME === MOCK_CLOUD_NAME;
}

async function fetchWithTimeout(input: RequestInfo | URL, init: RequestInit, timeoutMs = REQUEST_TIMEOUT_MS): Promise<Response> {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), timeoutMs);

    try {
        return await fetch(input, { ...init, signal: controller.signal });
    } catch (error: any) {
        if (error?.name === 'AbortError') {
            throw new Error('انتهت مهلة الطلب. تحقق من الاتصال أو إعدادات Cloudflare/Cloudinary ثم حاول مرة أخرى');
        }
        throw error;
    } finally {
        window.clearTimeout(timer);
    }
}

async function getUploadSignature(purpose: UploadPurpose = 'listing'): Promise<UploadSignature> {
    const response = await fetchWithTimeout(SIGNING_ENDPOINT, {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
            'Content-Type': 'application/json',
        },
        body: JSON.stringify({ purpose }),
    });

    if (!response.ok) {
        const body = await response.json().catch(() => ({})) as Record<string, unknown>;
        throw new Error((body?.error as string) || `فشل الحصول على توقيع الرفع (رمز ${response.status})`);
    }

    return response.json() as Promise<UploadSignature>;
}

async function compressImage(file: File, purpose: UploadPurpose): Promise<File> {
    const options = purpose === 'verification'
        ? {
            maxSizeMB: 0.8,
            maxWidthOrHeight: 1800,
            useWebWorker: true,
            fileType: 'image/webp' as const,
            initialQuality: 0.88,
        }
        : {
            maxSizeMB: 0.3,
            maxWidthOrHeight: 1280,
            useWebWorker: true,
            fileType: 'image/webp' as const,
            initialQuality: 0.82,
        };

    return imageCompression(file, options);
}

async function uploadImageToCloudinaryByPurpose(file: File, purpose: UploadPurpose): Promise<string> {
    if (!ALLOWED_FILE_TYPES.includes(file.type) && !file.name.match(/\.(jpg|jpeg|png|webp|heic)$/i)) {
        throw new Error('نوع الملف غير مدعوم. يرجى رفع صورة (JPG, PNG, WebP)');
    }

    if (file.size > MAX_FILE_SIZE_BYTES) {
        throw new Error('حجم الصورة كبير جداً. الحد الأقصى 10MB');
    }

    if (shouldUseMockCloudinaryUpload()) {
        return MOCK_IMAGE_URL;
    }

    const compressed = await compressImage(file, purpose);
    const { signature, timestamp, api_key, cloud_name, folder } = await getUploadSignature(purpose);

    const formData = new FormData();
    formData.append('file', compressed);
    formData.append('signature', signature);
    formData.append('timestamp', String(timestamp));
    formData.append('api_key', api_key);
    formData.append('folder', folder);

    const response = await fetchWithTimeout(
        `https://api.cloudinary.com/v1_1/${encodeURIComponent(cloud_name)}/image/upload`,
        { method: 'POST', body: formData },
    );

    if (!response.ok) {
        const err = await response.json().catch(() => ({})) as Record<string, unknown>;
        const msg = (err as { error?: { message?: string } })?.error?.message;
        throw new Error(msg || `فشل رفع الصورة (رمز ${response.status})`);
    }

    const data = await response.json() as { secure_url?: string };
    if (!data.secure_url) {
        throw new Error('لم يتم الحصول على رابط الصورة من Cloudinary');
    }

    if (!data.secure_url.startsWith('https://res.cloudinary.com/')) {
        throw new Error('رابط الصورة المرتجع غير صالح');
    }

    return data.secure_url;
}

export async function uploadImageToCloudinary(file: File): Promise<string> {
    return uploadImageToCloudinaryByPurpose(file, 'listing');
}

export async function uploadVerificationDocumentToCloudinary(file: File): Promise<string> {
    return uploadImageToCloudinaryByPurpose(file, 'verification');
}

export async function uploadImagesToCloudinary(files: File[]): Promise<string[]> {
    // Use Promise.allSettled with per-image retry instead of Promise.all.
    // On Sudan's high-latency networks, a single failure in Promise.all
    // would discard all successful uploads. This preserves partial success.
    const results = await Promise.allSettled(
        files.map((file) => uploadWithRetry(file, 3)),
    );

    const urls: string[] = [];
    const errors: string[] = [];
    for (const result of results) {
        if (result.status === 'fulfilled') {
            urls.push(result.value);
        } else {
            errors.push(result.reason?.message ?? 'فشل رفع صورة');
        }
    }

    if (urls.length === 0) {
        throw new Error(errors[0] || 'فشل رفع جميع الصور. تحقق من اتصالك وحاول مرة أخرى');
    }

    return urls;
}

/** Retry a single image upload with exponential backoff. */
async function uploadWithRetry(file: File, maxRetries: number): Promise<string> {
    let lastError: Error | null = null;
    for (let attempt = 0; attempt < maxRetries; attempt++) {
        try {
            return await uploadImageToCloudinary(file);
        } catch (err: any) {
            lastError = err;
            // Don't retry on validation errors (wrong file type, too large)
            if (err?.message?.includes('نوع الملف') || err?.message?.includes('حجم الصورة')) {
                throw err;
            }
            // Exponential backoff: 1s, 2s, 4s
            if (attempt < maxRetries - 1) {
                await new Promise(r => setTimeout(r, 1000 * Math.pow(2, attempt)));
            }
        }
    }
    throw lastError ?? new Error('فشل رفع الصورة بعد عدة محاولات');
}
