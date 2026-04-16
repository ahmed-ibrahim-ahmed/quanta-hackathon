/**
 * Store Event System
 *
 * Provides a lightweight event emitter for decoupling store dependencies.
 * Allows stores to communicate without direct imports, improving maintainability.
 *
 * Example usage:
 *  - When useMerchantOperationsStore updates inventory, it emits 'inventory:updated'
 *  - merchantStore listens for this event and invalidates its cache
 */

type EventCallback = (...args: any[]) => void;

class StoreEventEmitter {
    private listeners: Map<string, Set<EventCallback>> = new Map();

    /**
     * Subscribe to an event
     * @param event Event name (e.g., 'inventory:updated', 'listing:created')
     * @param callback Function to call when event is emitted
     * @returns Unsubscribe function
     */
    on(event: string, callback: EventCallback): () => void {
        if (!this.listeners.has(event)) {
            this.listeners.set(event, new Set());
        }
        this.listeners.get(event)!.add(callback);

        // Return unsubscribe function
        return () => {
            const callbacks = this.listeners.get(event);
            if (callbacks) {
                callbacks.delete(callback);
                if (callbacks.size === 0) {
                    this.listeners.delete(event);
                }
            }
        };
    }

    /**
     * Emit an event to all subscribers
     * @param event Event name
     * @param args Arguments to pass to callbacks
     */
    emit(event: string, ...args: any[]): void {
        const callbacks = this.listeners.get(event);
        if (callbacks) {
            callbacks.forEach(callback => {
                try {
                    callback(...args);
                } catch (error) {
                    console.error(`[StoreEvents] Error in event handler for '${event}':`, error);
                }
            });
        }
    }

    /**
     * Remove all listeners for an event, or all listeners if no event specified
     * @param event Optional event name to clear
     */
    clear(event?: string): void {
        if (event) {
            this.listeners.delete(event);
        } else {
            this.listeners.clear();
        }
    }

    /**
     * Get count of listeners for an event
     * @param event Event name
     * @returns Number of listeners
     */
    listenerCount(event: string): number {
        return this.listeners.get(event)?.size || 0;
    }
}

// Singleton instance
export const storeEvents = new StoreEventEmitter();

/**
 * Predefined event names for type safety
 */
export const STORE_EVENTS = {
    // Inventory events
    INVENTORY_UPDATED: 'inventory:updated',
    INVENTORY_DELETED: 'inventory:deleted',
    LISTING_CREATED: 'listing:created',
    LISTING_STATUS_CHANGED: 'listing:status_changed',
    LISTING_PRICE_CHANGED: 'listing:price_changed',

    // Bulk operation events
    BULK_STATUS_CHANGED: 'bulk:status_changed',
    BULK_PRICE_ADJUSTED: 'bulk:price_adjusted',

    // Analytics events
    ANALYTICS_INVALIDATED: 'analytics:invalidated',
    PERFORMANCE_INVALIDATED: 'performance:invalidated',

    // Auth events
    USER_SIGNED_OUT: 'user:signed_out',
    USER_SIGNED_IN: 'user:signed_in',
} as const;

export type StoreEventName = typeof STORE_EVENTS[keyof typeof STORE_EVENTS];
