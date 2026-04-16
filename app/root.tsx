/**
 * RR7 root — owns the <html> document and the global app shell.
 *
 * The `Layout` export wraps every page render including error boundaries;
 * it must contain the full HTML skeleton with <Meta />, <Links />, <Scripts />.
 *
 * The default export (`Root`) is the inner app shell rendered inside the Layout
 * for normal routes. It initialises the auth store and mounts the global
 * AuthModal + ToastContainer so every route inherits them.
 */
import { useEffect, Component, type ReactNode } from 'react';
import {
    Links,
    Meta,
    Outlet,
    Scripts,
    ScrollRestoration,
    isRouteErrorResponse,
    useRouteError,
} from 'react-router';
import { QueryClientProvider } from '@tanstack/react-query';
import { useAuthStore } from '@/store/authStore';
import AuthModal from '@/components/AuthModal';
import ToastContainer from '@/components/ToastContainer';
import { queryClient } from '@/lib/queryClient';
// Global CSS design system — CSS custom properties (colours, spacing, typography,
// resets, utility classes) consumed by every component in src/. Must be imported
// here so it is included in the RR7 Vite build and served via <Links />.
import '@/index.css';

// ─── HTML document shell ──────────────────────────────────────────────────────
export function Layout({ children }: { children: ReactNode }) {
    return (
        <html lang="ar" dir="rtl">
            <head>
                <meta charSet="utf-8" />
                <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
                <meta name="theme-color" content="#1E40AF" />
                <meta name="apple-mobile-web-app-capable" content="yes" />
                <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
                <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
                <link rel="apple-touch-icon" href="/icons/icon-192.png" />
                <link rel="preconnect" href="https://fonts.googleapis.com" />
                <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
                {/* Preload font CSS to eliminate render-blocking delay.
                    &display=swap is already set, so text renders in fallback font first.
                    This shaves 2-8 seconds on Sudan's mobile networks. */}
                <link
                    rel="preload"
                    href="https://fonts.googleapis.com/css2?family=Cairo:wght@400;600;700&family=Inter:wght@400;600;700&display=swap"
                    as="style"
                />
                <link
                    href="https://fonts.googleapis.com/css2?family=Cairo:wght@400;600;700&family=Inter:wght@400;600;700&display=swap"
                    rel="stylesheet"
                />
                {/* RR7 injects <title>, <meta name="description">, OG tags, etc. here */}
                <Meta />
                <Links />
            </head>
            <body>
                {children}
                <ScrollRestoration />
                <Scripts />
            </body>
        </html>
    );
}

// ─── Error boundary ───────────────────────────────────────────────────────────
export function ErrorBoundary() {
    const error = useRouteError();
    let status = 500;
    let message = 'حدث خطأ غير متوقع';

    if (isRouteErrorResponse(error)) {
        status = error.status;
        message = status === 404 ? 'الصفحة غير موجودة' : error.statusText || message;
    } else if (error instanceof Error) {
        console.error('[RootError]', error);
    }

    return (
        <div
            style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                minHeight: '100dvh',
                gap: 16,
                padding: 24,
                textAlign: 'center',
                background: 'var(--background, #F8FAFC)',
                direction: 'rtl',
            }}
        >
            <p style={{ fontSize: 40 }}>{status === 404 ? '🔍' : '⚠️'}</p>
            <h2 style={{ fontSize: 22, color: 'var(--text-primary, #1E293B)' }}>{message}</h2>
            {status === 404 && (
                <p style={{ color: 'var(--text-secondary, #64748B)', fontSize: 14 }}>
                    الإعلان الذي تبحث عنه غير موجود أو تم حذفه
                </p>
            )}
            <a
                href="/"
                style={{
                    marginTop: 8,
                    padding: '10px 24px',
                    background: '#1E40AF',
                    color: '#fff',
                    borderRadius: 10,
                    fontWeight: 600,
                    textDecoration: 'none',
                    fontSize: 15,
                }}
            >
                العودة للرئيسية
            </a>
        </div>
    );
}

// ─── App error boundary (class-based for render-phase errors) ─────────────────
interface EBState { hasError: boolean }
class AppErrorBoundary extends Component<{ children: ReactNode }, EBState> {
    state: EBState = { hasError: false };
    static getDerivedStateFromError() { return { hasError: true }; }
    render() {
        if (this.state.hasError) {
            return (
                <div
                    style={{
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        justifyContent: 'center',
                        minHeight: '100dvh',
                        gap: 16,
                        padding: 24,
                        textAlign: 'center',
                        background: 'var(--background)',
                    }}
                >
                    <p style={{ fontSize: 40 }}>⚠️</p>
                    <h2 style={{ fontSize: 20, color: 'var(--text-primary)' }}>حدث خطأ غير متوقع</h2>
                    <p style={{ color: 'var(--text-secondary)', fontSize: 14 }}>
                        يرجى تحديث الصفحة للمحاولة مرة أخرى
                    </p>
                    <button
                        className="btn btn-primary"
                        onClick={() => (window.location.href = '/')}
                    >
                        العودة للرئيسية
                    </button>
                </div>
            );
        }
        return this.props.children;
    }
}

// ─── Root app shell ───────────────────────────────────────────────────────────
export default function Root() {
    const initialize = useAuthStore((s) => s.initialize);
    const profileError = useAuthStore((s) => s.profileError);
    const signOut = useAuthStore((s) => s.signOut);

    // Initialise auth ONLY on the client — the server renders an unauthenticated
    // state which is correct for public data (listings, product pages, sitemap).
    useEffect(() => {
        initialize();
    }, [initialize]);

    return (
        <QueryClientProvider client={queryClient}>
            <AppErrorBoundary>
                {profileError === 'account_broken' && (
                    <div
                        style={{
                            position: 'fixed',
                            top: 0,
                            left: 0,
                            right: 0,
                            zIndex: 9999,
                            background: '#DC2626',
                            color: 'white',
                            padding: '12px 16px',
                            textAlign: 'center',
                            fontSize: 14,
                            fontWeight: 600,
                            direction: 'rtl',
                        }}
                    >
                        حدث خطأ في إنشاء حسابك. يرجى تسجيل الخروج والمحاولة مرة أخرى.
                        <button
                            onClick={signOut}
                            style={{
                                marginRight: 12,
                                background: 'white',
                                color: '#DC2626',
                                border: 'none',
                                borderRadius: 6,
                                padding: '4px 12px',
                                fontWeight: 700,
                                cursor: 'pointer',
                            }}
                        >
                            تسجيل الخروج
                        </button>
                    </div>
                )}
                {/* Global modals — mounted once, triggered via Zustand */}
                <AuthModal />
                <ToastContainer />
                {/* Child routes render here */}
                <Outlet />
            </AppErrorBoundary>
        </QueryClientProvider>
    );
}
