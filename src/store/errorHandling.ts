/**
 * Standardized Error Handling Utilities for Stores
 *
 * Provides consistent error handling patterns across all Zustand stores.
 * Reduces code duplication and ensures uniform error reporting.
 */

import { useToastStore } from './toastStore';

/**
 * Standard error response structure
 */
export interface StoreError {
    message: string;
    code?: string;
    field?: string;
    originalError?: any;
}

/**
 * Options for error handling
 */
export interface ErrorHandlerOptions {
    /** Show toast notification to user */
    showToast?: boolean;
    /** Log error to console */
    logError?: boolean;
    /** Fallback error message if none provided */
    fallbackMessage?: string;
    /** Context for logging (e.g., function name) */
    context?: string;
}

/**
 * Extract error message from various error types
 */
export function extractErrorMessage(error: any): string {
    if (typeof error === 'string') return error;
    if (error?.message) return error.message;
    if (error?.msg) return error.msg;
    if (error?.error) return extractErrorMessage(error.error);
    return 'حدث خطأ غير معروف';
}

/**
 * Handle store operation errors with consistent pattern
 *
 * @param error The error object
 * @param options Handler options
 * @returns Standardized error object
 *
 * @example
 * ```typescript
 * try {
 *     await supabase.from('table').select();
 * } catch (err) {
 *     return handleStoreError(err, {
 *         showToast: true,
 *         fallbackMessage: 'فشل تحميل البيانات',
 *         context: 'fetchData'
 *     });
 * }
 * ```
 */
export function handleStoreError(
    error: any,
    options: ErrorHandlerOptions = {}
): StoreError {
    const {
        showToast = true,
        logError = true,
        fallbackMessage = 'حدث خطأ أثناء العملية',
        context = 'StoreOperation'
    } = options;

    const message = extractErrorMessage(error) || fallbackMessage;

    // Log to console for debugging
    if (logError) {
        console.error(`[${context}]`, error);
    }

    // Show user notification
    if (showToast) {
        useToastStore.getState().show(message, 'error');
    }

    return {
        message,
        code: error?.code,
        field: error?.field,
        originalError: error
    };
}

/**
 * Wrapper for async store operations with automatic error handling
 *
 * @param operation The async operation to execute
 * @param options Error handler options
 * @returns Result of operation or error
 *
 * @example
 * ```typescript
 * const result = await withErrorHandling(
 *     async () => {
 *         const { data, error } = await supabase.from('table').select();
 *         if (error) throw error;
 *         return data;
 *     },
 *     {
 *         showToast: true,
 *         fallbackMessage: 'فشل تحميل البيانات',
 *         context: 'fetchData'
 *     }
 * );
 * ```
 */
export async function withErrorHandling<T>(
    operation: () => Promise<T>,
    options: ErrorHandlerOptions = {}
): Promise<{ data?: T; error?: StoreError }> {
    try {
        const data = await operation();
        return { data };
    } catch (err) {
        const error = handleStoreError(err, options);
        return { error };
    }
}

/**
 * Retry an operation with exponential backoff
 *
 * @param operation The operation to retry
 * @param options Retry options
 * @returns Result of operation
 *
 * @example
 * ```typescript
 * const data = await withRetry(
 *     async () => {
 *         const { data, error } = await supabase.from('profiles').select().single();
 *         if (error) throw error;
 *         return data;
 *     },
 *     { maxRetries: 3, baseDelay: 200 }
 * );
 * ```
 */
export async function withRetry<T>(
    operation: () => Promise<T>,
    options: {
        maxRetries?: number;
        baseDelay?: number;
        shouldRetry?: (error: any, attempt: number) => boolean;
    } = {}
): Promise<T> {
    const {
        maxRetries = 3,
        baseDelay = 1000,
        shouldRetry = () => true
    } = options;

    let lastError: any;

    for (let attempt = 0; attempt < maxRetries; attempt++) {
        try {
            return await operation();
        } catch (error) {
            lastError = error;

            // Don't retry if shouldRetry returns false
            if (!shouldRetry(error, attempt)) {
                throw error;
            }

            // Don't delay after last attempt
            if (attempt < maxRetries - 1) {
                const delay = baseDelay * Math.pow(2, attempt);
                await new Promise(resolve => setTimeout(resolve, delay));
            }
        }
    }

    throw lastError;
}

/**
 * Validate Supabase response and throw on error
 *
 * @param response Supabase query response
 * @returns Data from response
 * @throws Error if response contains error
 *
 * @example
 * ```typescript
 * const data = validateSupabaseResponse(
 *     await supabase.from('table').select()
 * );
 * ```
 */
export function validateSupabaseResponse<T>(
    response: { data: T | null; error: any }
): T {
    if (response.error) {
        throw response.error;
    }
    return response.data!;
}

/**
 * Type guard to check if operation result contains error
 */
export function hasError<T>(
    result: { data?: T; error?: StoreError }
): result is { error: StoreError } {
    return !!result.error;
}

/**
 * Error messages in Arabic for common scenarios
 */
export const ERROR_MESSAGES = {
    FETCH_FAILED: 'فشل تحميل البيانات',
    UPDATE_FAILED: 'فشل تحديث البيانات',
    DELETE_FAILED: 'فشل حذف البيانات',
    CREATE_FAILED: 'فشل إنشاء البيانات',
    NETWORK_ERROR: 'خطأ في الاتصال بالشبكة',
    UNAUTHORIZED: 'غير مصرح لك بهذه العملية',
    NOT_FOUND: 'العنصر المطلوب غير موجود',
    TIMEOUT: 'انتهت مهلة العملية',
    UNKNOWN: 'حدث خطأ غير معروف',

    // Specific operations
    STATS_FETCH_FAILED: 'فشل تحميل الإحصائيات',
    ANALYTICS_FETCH_FAILED: 'فشل تحميل بيانات التحليلات',
    PERFORMANCE_FETCH_FAILED: 'فشل تحميل أداء الإعلانات',
    INVENTORY_FETCH_FAILED: 'فشل في تحميل المخزون',
    STATUS_UPDATE_FAILED: 'فشل في تحديث الحالة',
    PRICE_UPDATE_FAILED: 'فشل في تعديل الأسعار',
    LISTING_CLONE_FAILED: 'فشل في استنساخ الإعلان',
    PRICE_INLINE_UPDATE_FAILED: 'فشل في تعديل السعر',
    FIELD_UPDATE_FAILED: 'فشل في التحديث',
} as const;
