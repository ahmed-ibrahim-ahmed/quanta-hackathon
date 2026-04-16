import { create } from 'zustand';

interface Toast {
    id: number;
    message: string;
    type: 'success' | 'error' | 'info';
}

interface ToastState {
    toasts: Toast[];
    show: (message: string, type?: Toast['type']) => void;
    remove: (id: number) => void;
}

let nextId = 0;
// Track active timers so we can clear them on manual dismissal
const activeTimers = new Map<number, ReturnType<typeof setTimeout>>();

export const useToastStore = create<ToastState>((set) => ({
    toasts: [],

    show: (message, type = 'info') => {
        const id = ++nextId;
        set((s) => ({ toasts: [...s.toasts, { id, message, type }] }));
        const timer = setTimeout(() => {
            activeTimers.delete(id);
            set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
        }, 3000);
        activeTimers.set(id, timer);
    },

    remove: (id) => {
        // Clear the auto-dismiss timer to avoid stale closure references
        const timer = activeTimers.get(id);
        if (timer) {
            clearTimeout(timer);
            activeTimers.delete(id);
        }
        set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
    },
}));
