import { useState, useEffect, useMemo, useRef } from 'react';
import { Link, useLocation } from 'react-router';
import {
    Search, Plus, X, Copy, CheckCircle, Eye, EyeOff,
    BarChart3, DollarSign, AlertTriangle, ChevronDown,
} from 'lucide-react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { useMerchantOperationsStore } from '@/store/useMerchantOperationsStore';
import { useMerchantStore } from '@/store/merchantStore';
import { useToastStore } from '@/store/toastStore';
import {
    BRAND_DISPLAY, STATUS_DISPLAY, CONDITION_DISPLAY,
    type Listing, type ListingStatus,
} from '@/types';
import { formatPrice, optimizedImageUrl } from '@/lib/utils';
import BulkPriceModal from './components/BulkPriceModal';

/**
 * Inventory Tab — Virtualized data grid with inline editing, bulk ops, cloning.
 * Spec reference: Part 2 (Module 1 — Inventory & Operations Hub)
 */
export default function InventoryTab({ merchantId }: { merchantId: string }) {
    const location = useLocation();
    const {
        inventory,
        selectedIds,
        isProcessingBulk,
        inventoryLoading,
        inventoryLoadingMore,
        inventoryInitialized,
        inventoryHasMore,
        inventoryTotalCount,
        statusCounts,
        filters,
        loadMoreInventory,
        refreshInventory,
        setFilters,
        toggleSelection,
        clearSelection,
        executeBulkStatusChange, executePriceAdjustment,
        duplicateListingToDraft, updateSinglePrice,
    } = useMerchantOperationsStore();

    const { listingPerformance, fetchListingPerformance } = useMerchantStore();
    const toast = useToastStore(s => s.show);

    const [showBulkPrice, setShowBulkPrice] = useState(false);
    const [editingPriceId, setEditingPriceId] = useState<string | null>(null);
    const [editPriceValue, setEditPriceValue] = useState('');
    const [statusDropdown, setStatusDropdown] = useState(false);
    const [searchInput, setSearchInput] = useState(filters.search);
    const listRef = useRef<HTMLDivElement | null>(null);

    // Load data
    useEffect(() => {
        if (!inventoryInitialized) {
            refreshInventory(merchantId);
            fetchListingPerformance(merchantId);
        }
    }, [merchantId, inventoryInitialized, refreshInventory, fetchListingPerformance]);

    // Keep local input in sync when filters are changed programmatically
    useEffect(() => {
        setSearchInput(filters.search);
    }, [filters.search]);

    // Debounce server-side search to avoid request storms on fast typing
    useEffect(() => {
        const timer = window.setTimeout(() => {
            if (searchInput !== filters.search) {
                setFilters({ search: searchInput });
            }
        }, 300);

        return () => window.clearTimeout(timer);
    }, [searchInput, filters.search, setFilters]);

    // Performance lookup map
    const perfMap = useMemo(() => {
        const map: Record<string, typeof listingPerformance[0]> = {};
        listingPerformance.forEach(p => { map[p.listing_id] = p; });
        return map;
    }, [listingPerformance]);

    const rowCount = inventory.length + (inventoryHasMore ? 1 : 0);

    const rowVirtualizer = useVirtualizer({
        count: rowCount,
        getScrollElement: () => listRef.current,
        estimateSize: () => 66,
        overscan: 8,
    });

    const virtualRows = rowVirtualizer.getVirtualItems();

    // Infinite pagination: when nearing bottom, fetch next page
    useEffect(() => {
        const last = virtualRows[virtualRows.length - 1];
        if (!last) return;

        if (
            inventoryInitialized &&
            last.index >= inventory.length - 5 &&
            inventoryHasMore &&
            !inventoryLoading &&
            !inventoryLoadingMore
        ) {
            loadMoreInventory(merchantId);
        }
    }, [
        virtualRows,
        inventory.length,
        inventoryInitialized,
        inventoryHasMore,
        inventoryLoading,
        inventoryLoadingMore,
        loadMoreInventory,
        merchantId,
    ]);

    // Days on Market
    const getDaysOnMarket = (createdAt: string) => {
        const created = new Date(createdAt);
        const now = new Date();
        return Math.floor((now.getTime() - created.getTime()) / (1000 * 60 * 60 * 24));
    };

    // Inline price editing
    const handlePriceDoubleClick = (listing: Listing) => {
        setEditingPriceId(listing.id);
        setEditPriceValue(String(listing.price));
    };

    const handlePriceSubmit = async (listingId: string) => {
        const newPrice = parseFloat(editPriceValue);
        if (isNaN(newPrice) || newPrice <= 0) {
            toast('أدخل سعراً صالحاً', 'error');
            return;
        }
        await updateSinglePrice(merchantId, listingId, newPrice);
        setEditingPriceId(null);
    };

    const handlePriceKeyDown = (e: React.KeyboardEvent, listingId: string) => {
        if (e.key === 'Enter') handlePriceSubmit(listingId);
        else if (e.key === 'Escape') setEditingPriceId(null);
    };

    // Clone handler
    const handleClone = async (sourceId: string) => {
        try {
            await duplicateListingToDraft(merchantId, sourceId);
        } catch { /* error handled in store */ }
    };

    // Bulk status
    const handleBulkStatus = async (status: ListingStatus) => {
        await executeBulkStatusChange(merchantId, status);
        setStatusDropdown(false);
    };

    // Bulk price
    const handleBulkPrice = async (percentage: number) => {
        const ids = Array.from(selectedIds);
        await executePriceAdjustment(merchantId, percentage, ids.length > 0 ? ids : undefined);
        setShowBulkPrice(false);
    };

    // Select all visible
    const allVisibleSelected = inventory.length > 0 && inventory.every(l => selectedIds.has(l.id));

    const handleSelectAllVisible = () => {
        if (allVisibleSelected) {
            clearSelection();
        } else {
            const ids = new Set(inventory.map(l => l.id));
            useMerchantOperationsStore.getState().setSelectedIds(ids);
        }
    };

    if (inventoryLoading && !inventoryInitialized) {
        return (
            <div className="dashboard-skeleton">
                <div className="skeleton skeleton-chart" style={{ height: 50 }} />
                <div className="skeleton skeleton-list" />
            </div>
        );
    }

    const selectedListings = inventory.filter(l => selectedIds.has(l.id));

    return (
        <>
            {/* Toolbar */}
            <div className="listings-toolbar">
                <div className="listings-search">
                    <Search size={18} color="var(--text-muted)" />
                    <input
                        placeholder="ابحث في المخزون..."
                        value={searchInput}
                        onChange={e => setSearchInput(e.target.value)}
                    />
                    {searchInput && (
                        <button onClick={() => setSearchInput('')}>
                            <X size={16} color="var(--text-muted)" />
                        </button>
                    )}
                </div>
                <div className="inventory-toolbar-actions">
                    {selectedIds.size > 0 && (
                        <>
                            <button
                                className="btn btn-secondary btn-sm"
                                onClick={() => setShowBulkPrice(true)}
                            >
                                <DollarSign size={14} />
                                تعديل الأسعار ({selectedIds.size})
                            </button>
                            <div className="bulk-status-dropdown-wrapper">
                                <button
                                    className="btn btn-secondary btn-sm"
                                    onClick={() => setStatusDropdown(!statusDropdown)}
                                >
                                    <BarChart3 size={14} />
                                    تغيير الحالة
                                    <ChevronDown size={14} />
                                </button>
                                {statusDropdown && (
                                    <div className="bulk-status-dropdown">
                                        {(['ACTIVE', 'SOLD', 'HIDDEN'] as ListingStatus[]).map(s => (
                                            <button
                                                key={s}
                                                className="bulk-status-option"
                                                onClick={() => handleBulkStatus(s)}
                                            >
                                                {STATUS_DISPLAY[s]}
                                            </button>
                                        ))}
                                    </div>
                                )}
                            </div>
                        </>
                    )}
                    <Link to="/sell" className="btn btn-primary btn-sm">
                        <Plus size={14} /> إعلان جديد
                    </Link>
                </div>
            </div>

            {/* Filter Chips */}
            <div className="listings-filter-chips" style={{ marginBottom: 12 }}>
                {([
                    { key: null, label: 'الكل' },
                    { key: 'ACTIVE', label: 'نشط' },
                    { key: 'DRAFT', label: 'مسودة' },
                    { key: 'RESERVED', label: 'محجوز' },
                    { key: 'SOLD', label: 'مُباع' },
                    { key: 'HIDDEN', label: 'مخفي' },
                ] as Array<{ key: ListingStatus | null; label: string }>).map((f) => (
                    <button
                        key={f.key ?? 'ALL'}
                        className={`filter-chip ${filters.status === f.key ? 'active' : ''}`}
                        onClick={() => setFilters({ status: f.key as ListingStatus | null })}
                    >
                        {f.label} ({f.key ? (statusCounts[f.key as keyof typeof statusCounts] || 0) : statusCounts.ALL || 0})
                    </button>
                ))}
            </div>

            <div className="inventory-meta-row">
                <span>
                    عرض {inventory.length} من أصل {inventoryTotalCount} إعلان
                </span>
                {selectedIds.size > 0 && (
                    <span>تم تحديد {selectedIds.size} إعلان</span>
                )}
            </div>

            {/* Data Grid */}
            {inventory.length === 0 && !inventoryLoadingMore ? (
                <div className="dashboard-empty">
                    <div className="dashboard-empty-icon">
                        <BarChart3 size={36} color="var(--primary)" />
                    </div>
                    <h3>{filters.status || filters.search ? 'لا توجد نتائج' : 'لا توجد إعلانات'}</h3>
                    <p>أضف إعلانك الأول وابدأ البيع على Vizzo</p>
                    <Link to="/sell" className="btn btn-primary" style={{ marginTop: 16 }}>
                        <Plus size={18} /> إضافة إعلان
                    </Link>
                </div>
            ) : (
                <div className="inventory-grid">
                    {/* Header */}
                    <div className="inventory-grid-header">
                        <div className="inv-cell inv-checkbox">
                            <input
                                type="checkbox"
                                checked={allVisibleSelected}
                                onChange={handleSelectAllVisible}
                            />
                        </div>
                        <div className="inv-cell inv-thumb">صورة</div>
                        <div className="inv-cell inv-brand">الماركة</div>
                        <div className="inv-cell inv-model">الموديل</div>
                        <div className="inv-cell inv-condition">الحالة</div>
                        <div className="inv-cell inv-price">السعر</div>
                        <div className="inv-cell inv-status">الحالة</div>
                        <div className="inv-cell inv-dom">أيام</div>
                        <div className="inv-cell inv-views">👁</div>
                        <div className="inv-cell inv-actions">إجراءات</div>
                    </div>

                    {/* Rows */}
                    <div className="inventory-grid-body inventory-virtual-scroll" ref={listRef}>
                        <div className="inventory-virtual-inner" style={{ height: `${rowVirtualizer.getTotalSize()}px` }}>
                            {virtualRows.map(virtualRow => {
                                if (virtualRow.index >= inventory.length) {
                                    return (
                                        <div
                                            key={`loader-${virtualRow.index}`}
                                            className="inventory-grid-row inventory-loader-row"
                                            style={{ transform: `translateY(${virtualRow.start}px)` }}
                                        >
                                            <div className="inv-cell" style={{ width: '100%' }}>
                                                {inventoryHasMore
                                                    ? (inventoryLoadingMore ? 'جاري تحميل المزيد...' : 'اسحب للأسفل لتحميل المزيد')
                                                    : 'تم تحميل جميع النتائج'}
                                            </div>
                                        </div>
                                    );
                                }

                                const listing = inventory[virtualRow.index];
                                if (!listing) return null;

                            const perf = perfMap[listing.id];
                            const dom = getDaysOnMarket(listing.created_at);
                            const isSelected = selectedIds.has(listing.id);
                            const convRate = perf ? (
                                perf.views > 0
                                    ? ((perf.whatsapp_clicks + perf.call_clicks) / perf.views) * 100
                                    : 0
                            ) : 0;
                            const lowConversion = perf && perf.views > 10 && convRate < 1;

                            return (
                                <div
                                    key={listing.id}
                                    className={`inventory-grid-row ${isSelected ? 'selected' : ''} ${lowConversion ? 'low-conversion' : ''}`}
                                    style={{ transform: `translateY(${virtualRow.start}px)` }}
                                >
                                    <div className="inv-cell inv-checkbox">
                                        <input
                                            type="checkbox"
                                            checked={isSelected}
                                            onChange={() => toggleSelection(listing.id)}
                                        />
                                    </div>
                                    <div className="inv-cell inv-thumb">
                                        {listing.images?.[0] ? (
                                            <img
                                                src={optimizedImageUrl(listing.images[0], 100)}
                                                alt={listing.model}
                                                className="inv-thumbnail"
                                                loading="lazy"
                                            />
                                        ) : (
                                            <div className="inv-no-img">—</div>
                                        )}
                                    </div>
                                    <div className="inv-cell inv-brand">
                                        {BRAND_DISPLAY[listing.brand]}
                                    </div>
                                    <div className="inv-cell inv-model">
                                        <Link to={`/product/${listing.id}`} state={{ from: `${location.pathname}${location.search}` }} className="inv-model-link">
                                            {listing.model}
                                        </Link>
                                    </div>
                                    <div className="inv-cell inv-condition">
                                        {listing.condition ? (
                                            <span
                                                className="condition-dot"
                                                style={{ color: CONDITION_DISPLAY[listing.condition]?.color }}
                                            >
                                                {CONDITION_DISPLAY[listing.condition]?.label}
                                            </span>
                                        ) : (
                                            <span style={{ color: 'var(--text-muted)' }}>—</span>
                                        )}
                                    </div>
                                    <div
                                        className="inv-cell inv-price"
                                        onDoubleClick={() => handlePriceDoubleClick(listing)}
                                    >
                                        {editingPriceId === listing.id ? (
                                            <input
                                                className="inv-price-input"
                                                type="number"
                                                value={editPriceValue}
                                                onChange={e => setEditPriceValue(e.target.value)}
                                                onKeyDown={e => handlePriceKeyDown(e, listing.id)}
                                                onBlur={() => handlePriceSubmit(listing.id)}
                                                autoFocus
                                                dir="ltr"
                                            />
                                        ) : (
                                            <span className="inv-price-display">
                                                {listing.price > 0 ? formatPrice(listing.price) : '—'}
                                            </span>
                                        )}
                                    </div>
                                    <div className="inv-cell inv-status">
                                        <span className={`status-badge ${listing.status.toLowerCase()}`}>
                                            {STATUS_DISPLAY[listing.status]}
                                        </span>
                                    </div>
                                    <div className="inv-cell inv-dom">
                                        {dom}
                                    </div>
                                    <div className="inv-cell inv-views">
                                        {perf?.views || 0}
                                        {lowConversion && (
                                            <span className="low-conv-flag" title="معدل تحويل منخفض">
                                                <AlertTriangle size={12} />
                                            </span>
                                        )}
                                    </div>
                                    <div className="inv-cell inv-actions">
                                        <button
                                            className="inv-action-btn"
                                            title="استنساخ كمسودة"
                                            onClick={() => handleClone(listing.id)}
                                        >
                                            <Copy size={14} />
                                        </button>
                                        {listing.status === 'ACTIVE' && (
                                            <button
                                                className="inv-action-btn"
                                                title="تعليم كمباع"
                                                onClick={() => {
                                                    useMerchantOperationsStore.getState().setSelectedIds(new Set([listing.id]));
                                                    executeBulkStatusChange(merchantId, 'SOLD');
                                                }}
                                            >
                                                <CheckCircle size={14} />
                                            </button>
                                        )}
                                        {listing.status === 'ACTIVE' && (
                                            <button
                                                className="inv-action-btn"
                                                title="إخفاء"
                                                onClick={() => {
                                                    useMerchantOperationsStore.getState().setSelectedIds(new Set([listing.id]));
                                                    executeBulkStatusChange(merchantId, 'HIDDEN');
                                                }}
                                            >
                                                <EyeOff size={14} />
                                            </button>
                                        )}
                                        {listing.status === 'HIDDEN' && (
                                            <button
                                                className="inv-action-btn"
                                                title="تنشيط"
                                                onClick={() => {
                                                    useMerchantOperationsStore.getState().setSelectedIds(new Set([listing.id]));
                                                    executeBulkStatusChange(merchantId, 'ACTIVE');
                                                }}
                                            >
                                                <Eye size={14} />
                                            </button>
                                        )}
                                    </div>
                                </div>
                            );
                        })}
                        </div>
                    </div>
                </div>
            )}

            {/* Bulk Price Modal */}
            {showBulkPrice && (
                <BulkPriceModal
                    listings={selectedListings.length > 0 ? selectedListings : inventory}
                    onConfirm={handleBulkPrice}
                    onClose={() => setShowBulkPrice(false)}
                />
            )}
        </>
    );
}
