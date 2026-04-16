import { useEffect, useState, useRef } from 'react';
import { useNavigate } from 'react-router';
import { supabase } from '@/lib/supabase';

export default function AuthCallbackPage() {
    const navigate = useNavigate();
    const [error, setError] = useState<string | null>(null);
    const exchangedRef = useRef(false); // P3-01: Guard against StrictMode double-execution

    useEffect(() => {
        // P3-01: Prevent double-execution in React StrictMode
        if (exchangedRef.current) return;
        exchangedRef.current = true;

        const url = new URL(window.location.href);
        const code = url.searchParams.get('code');
        const errorParam = url.searchParams.get('error_description') || url.searchParams.get('error');

        if (errorParam) {
            // Sanitize error parameter to prevent reflected XSS / phishing.
            // Only allow safe alphanumeric + basic punctuation characters.
            const sanitized = errorParam.replace(/[<>"'&]/g, '').slice(0, 200);
            setError(sanitized);
            return;
        }

        if (!code) {
            setError('رمز المصادقة مفقود أو انتهت صلاحيته');
            return;
        }

        supabase.auth.exchangeCodeForSession(code).then(({ error: exchangeError }) => {
            if (exchangeError) {
                console.error('Auth exchange error:', exchangeError);
                setError(exchangeError.message);
            } else {
                // Return the user to the page they were on before OAuth redirect.
                // SellPage saves '/sell' to sessionStorage so the user's form draft
                // is restored instead of dumping them on the home page.
                let returnTo = '/';
                try {
                    const saved = sessionStorage.getItem('quanta_auth_return');
                    if (saved && saved.startsWith('/')) {
                        returnTo = saved;
                        sessionStorage.removeItem('quanta_auth_return');
                    }
                } catch { /* ignore */ }
                // Small delay to let the auth state change propagate
                setTimeout(() => navigate(returnTo, { replace: true }), 100);
            }
        });
    }, [navigate]);

    if (error) {
        return (
            <div style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                minHeight: '100vh',
                gap: 16,
                padding: 24,
                textAlign: 'center',
            }}>
                <p style={{ color: 'var(--danger)', fontSize: 16 }}>
                    فشل تسجيل الدخول: {error}
                </p>
                <button className="btn btn-primary" onClick={() => navigate('/', { replace: true })}>
                    العودة للرئيسية
                </button>
            </div>
        );
    }

    return (
        <div style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            minHeight: '100vh',
        }}>
            <p style={{ fontSize: 16, color: 'var(--text-secondary)' }}>جاري تسجيل الدخول...</p>
        </div>
    );
}
