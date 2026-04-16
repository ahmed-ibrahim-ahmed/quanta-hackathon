import { Component, type ReactNode } from 'react';
import { AlertTriangle } from 'lucide-react';

interface Props {
    children: ReactNode;
    title?: string;
}

interface State {
    hasError: boolean;
}

export default class DashboardSectionErrorBoundary extends Component<Props, State> {
    state: State = { hasError: false };

    static getDerivedStateFromError(): State {
        return { hasError: true };
    }

    componentDidCatch(error: unknown): void {
        console.error('[DashboardSectionErrorBoundary]', error);
    }

    render() {
        if (this.state.hasError) {
            return (
                <div className="dashboard-inline-error">
                    <AlertTriangle size={18} />
                    <div>
                        <h4>{this.props.title || 'تعذر تحميل هذا القسم'}</h4>
                        <p>حدث خطأ غير متوقع. حدّث الصفحة أو حاول مجدداً.</p>
                    </div>
                </div>
            );
        }

        return this.props.children;
    }
}
