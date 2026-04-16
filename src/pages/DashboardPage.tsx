import { useState, useEffect, useMemo, useRef } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import {
    ArrowRight, LayoutDashboard, Package, BarChart3, Store,
    CreditCard, Users,
} from 'lucide-react';
import { useAuthStore } from '@/store/authStore';
import { getEffectiveTier } from '@/lib/subscription';
import { trackDashboardEvent, flushDashboardEvents } from '@/lib/productAnalytics';
import './Dashboard.css';

// Tab components
import OverviewTab from './dashboard/OverviewTab';
import InventoryTab from './dashboard/InventoryTab';
import IntelligenceTab from './dashboard/IntelligenceTab';
import LeadLedgerTab from './dashboard/LeadLedgerTab';
import MonetizationTab from './dashboard/MonetizationTab';
import StorefrontTab from './dashboard/StorefrontTab';

type TabId = 'overview' | 'inventory' | 'intelligence' | 'leads' | 'monetization' | 'storefront';

const TABS: { id: TabId; label: string; icon: typeof LayoutDashboard }[] = [
    { id: 'overview', label: 'نظرة عامة', icon: LayoutDashboard },
    { id: 'inventory', label: 'المخزون', icon: Package },
    { id: 'intelligence', label: 'التحليلات', icon: BarChart3 },
    { id: 'leads', label: 'العملاء', icon: Users },
    { id: 'monetization', label: 'الاشتراكات', icon: CreditCard },
    { id: 'storefront', label: 'المتجر', icon: Store },
];

function isTabId(value: string | null): value is TabId {
    return !!value && TABS.some(tab => tab.id === value);
}

export default function DashboardPage() {
    const navigate = useNavigate();
    const [searchParams, setSearchParams] = useSearchParams();
    const { user, supabaseUserId } = useAuthStore();
    const initialTab = useMemo<TabId>(() => {
        const fromQuery = searchParams.get('tab');
        return isTabId(fromQuery) ? fromQuery : 'overview';
    }, [searchParams]);
    const [activeTab, setActiveTab] = useState<TabId>(initialTab);
    const openedTrackedRef = useRef(false);

    useEffect(() => {
        if (!user) {
            navigate('/profile');
        } else if (user.role !== 'MERCHANT' && user.role !== 'ADMIN') {
            navigate('/');
        }
    }, [user, navigate]);

    useEffect(() => {
        const fromQuery = searchParams.get('tab');
        const normalized = isTabId(fromQuery) ? fromQuery : 'overview';
        if (normalized !== activeTab) {
            setActiveTab(normalized);
        }
    }, [searchParams, activeTab]);

    if (!user || !supabaseUserId) return null;
    const effectiveTier = getEffectiveTier(user);

    useEffect(() => {
        if (!openedTrackedRef.current) {
            openedTrackedRef.current = true;
            trackDashboardEvent('dashboard_opened', {
                effective_tier: effectiveTier,
                role: user.role,
            });

            // Best-effort background flush of queued analytics events.
            flushDashboardEvents(supabaseUserId);
        }
    }, [effectiveTier, user.role, supabaseUserId]);

    useEffect(() => {
        trackDashboardEvent('dashboard_tab_viewed', {
            tab: activeTab,
            effective_tier: effectiveTier,
        });
    }, [activeTab, effectiveTier]);

    const handleTabChange = (tab: TabId) => {
        setActiveTab(tab);
        const next = new URLSearchParams(searchParams);
        if (tab === 'overview') next.delete('tab');
        else next.set('tab', tab);
        setSearchParams(next, { replace: true });
    };

    useEffect(() => {
        const onOnline = () => {
            flushDashboardEvents(supabaseUserId);
        };

        window.addEventListener('online', onOnline);
        return () => window.removeEventListener('online', onOnline);
    }, [supabaseUserId]);

    return (
        <div className="dashboard">
            {/* Header */}
            <header className="dashboard-header">
                <div className="dashboard-brand">
                    <h1>Vizzo</h1>
                    <span className="merchant-label">لوحة التاجر</span>
                    {effectiveTier !== 'FREE' && (
                        <span className="tier-badge">{effectiveTier}</span>
                    )}
                </div>
                <div className="dashboard-header-right">
                    <button className="dashboard-back-btn" onClick={() => navigate('/')}>
                        <span>العودة للمتجر</span>
                        <ArrowRight size={16} />
                    </button>
                </div>
            </header>

            {/* Navigation tabs */}
            <nav className="dashboard-nav">
                <div className="dashboard-nav-inner">
                    {TABS.map(tab => {
                        const Icon = tab.icon;
                        return (
                            <button
                                key={tab.id}
                                className={`dashboard-nav-item ${activeTab === tab.id ? 'active' : ''}`}
                                onClick={() => handleTabChange(tab.id)}
                            >
                                <Icon size={16} />
                                <span>{tab.label}</span>
                            </button>
                        );
                    })}
                </div>
            </nav>

            {/* Content */}
            <div className="dashboard-content">
                {activeTab === 'overview' && <OverviewTab merchantId={supabaseUserId} />}
                {activeTab === 'inventory' && <InventoryTab merchantId={supabaseUserId} />}
                {activeTab === 'intelligence' && <IntelligenceTab merchantId={supabaseUserId} />}
                {activeTab === 'leads' && <LeadLedgerTab merchantId={supabaseUserId} />}
                {activeTab === 'monetization' && <MonetizationTab merchantId={supabaseUserId} />}
                {activeTab === 'storefront' && <StorefrontTab merchantId={supabaseUserId} />}
            </div>
        </div>
    );
}
