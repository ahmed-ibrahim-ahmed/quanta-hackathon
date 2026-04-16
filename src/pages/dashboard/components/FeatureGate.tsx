import { useState } from 'react';
import { Lock, Crown } from 'lucide-react';

/**
 * Feature Gate — blur overlay for FREE tier users.
 * Spec reference: Part 4.1
 */
export default function FeatureGate({
    children,
    isLocked,
    feature = 'التحليلات المتقدمة',
}: {
    children: React.ReactNode;
    isLocked: boolean;
    feature?: string;
}) {
    const [showUpsell, setShowUpsell] = useState(false);

    if (!isLocked) return <>{children}</>;

    return (
        <div className="feature-gate-wrapper">
            <div className="feature-gate-content">
                {children}
            </div>
            <div
                className="feature-gate-overlay"
                onClick={() => setShowUpsell(true)}
            >
                <div className="feature-gate-cta">
                    <div className="feature-gate-icon">
                        <Lock size={28} />
                    </div>
                    <h3>{feature}</h3>
                    <p>اشترك في Vizzo PRO لفتح التحليلات المتقدمة وأدوات المتجر</p>
                    <button className="btn btn-primary feature-gate-btn">
                        <Crown size={16} />
                        ترقية إلى PRO
                    </button>
                </div>
            </div>
        </div>
    );
}
