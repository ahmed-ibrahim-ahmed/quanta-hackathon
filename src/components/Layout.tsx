import { Outlet, NavLink, useLocation } from 'react-router';
import { Home, Compass, PlusCircle, Heart, User } from 'lucide-react';
import './Layout.css';

const tabs = [
    { path: '/', icon: Home, label: 'الرئيسية' },
    { path: '/explore', icon: Compass, label: 'استكشاف' },
    { path: '/sell', icon: PlusCircle, label: 'بيع' },
    { path: '/favorites', icon: Heart, label: 'المفضلة' },
    { path: '/profile', icon: User, label: 'حسابي' },
];

export default function Layout() {
    const location = useLocation();

    return (
        <div className="app-shell">
            <main className="app-main">
                <Outlet />
            </main>
            <nav className="tab-bar" role="navigation" aria-label="التنقل الرئيسي">
                {tabs.map((tab) => {
                    const isActive = tab.path === '/'
                        ? location.pathname === '/'
                        : location.pathname.startsWith(tab.path);
                    const Icon = tab.icon;
                    return (
                        <NavLink
                            key={tab.path}
                            to={tab.path}
                            className={`tab-item ${isActive ? 'active' : ''}`}
                            aria-label={tab.label}
                        >
                            <Icon size={22} strokeWidth={isActive ? 2.5 : 1.8} />
                            <span>{tab.label}</span>
                        </NavLink>
                    );
                })}
            </nav>
        </div>
    );
}
