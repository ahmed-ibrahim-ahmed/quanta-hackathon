import { useState, useEffect, useMemo, useRef } from 'react';
import {
    MessageCircle, Phone as PhoneIcon, Eye, Share2,
    Heart, ChevronDown,
} from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useToastStore } from '@/store/toastStore';
import {
    LEAD_STATUS_DISPLAY, BRAND_DISPLAY,
    type LeadAnalytic, type MerchantLeadNote, type LeadStatusTag, type PhoneBrand,
} from '@/types';

const ACTION_ICONS: Record<string, typeof Eye> = {
    VIEW: Eye,
    WHATSAPP_CLICK: MessageCircle,
    CALL_CLICK: PhoneIcon,
    SHARE: Share2,
    FAVORITE: Heart,
};

const ACTION_LABELS: Record<string, string> = {
    VIEW: 'مشاهدة',
    WHATSAPP_CLICK: 'واتساب',
    CALL_CLICK: 'مكالمة',
    SHARE: 'مشاركة',
    FAVORITE: 'تفضيل',
};

/**
 * Lead Ledger Tab — Micro-CRM for tracking individual leads.
 * Spec reference: Part 3.4
 */
export default function LeadLedgerTab({ merchantId }: { merchantId: string }) {
    const toast = useToastStore(s => s.show);
    const [leads, setLeads] = useState<(LeadAnalytic & { listing_model?: string; listing_brand?: string })[]>([]);
    const [notes, setNotes] = useState<Record<string, MerchantLeadNote>>({});
    const [loading, setLoading] = useState(true);
    const [actionFilter, setActionFilter] = useState<string>('ALL');
    const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
    const initializedRef = useRef(false); // P2-08: Prevent re-fetch on tab switch

    useEffect(() => {
        const fetchData = async () => {
            setLoading(true);
            try {
                // Fetch leads with listing info
                const { data: leadsData, error: leadsError } = await supabase
                    .from('leads_analytics')
                    .select('*, listing:listings(model, brand)')
                    .eq('merchant_id', merchantId)
                    .in('action_type', ['WHATSAPP_CLICK', 'CALL_CLICK', 'FAVORITE'])
                    .order('created_at', { ascending: false })
                    .limit(200);

                if (leadsError) throw leadsError;

                const processedLeads = (leadsData || []).map((l: any) => ({
                    ...l,
                    listing_model: l.listing?.model,
                    listing_brand: l.listing?.brand,
                }));
                setLeads(processedLeads);

                // Fetch existing notes
                const leadIds = processedLeads.map((l: any) => l.id);
                if (leadIds.length > 0) {
                    const { data: notesData } = await supabase
                        .from('merchant_lead_notes')
                        .select('*')
                        .eq('merchant_id', merchantId)
                        .in('lead_id', leadIds);

                    if (notesData) {
                        const notesMap: Record<string, MerchantLeadNote> = {};
                        notesData.forEach((n: MerchantLeadNote) => {
                            // P0-01: lead_id may be null after cron purge (ON DELETE SET NULL)
                            if (n.lead_id) notesMap[n.lead_id] = n;
                        });
                        setNotes(notesMap);
                    }
                }
            } catch (err: any) {
                console.error('LeadLedger fetch error:', err);
                toast('فشل في تحميل العملاء المحتملين', 'error');
            } finally {
                setLoading(false);
            }
        };

        // P2-08: Skip re-fetch if data was already loaded
        if (!initializedRef.current) {
            initializedRef.current = true;
            fetchData();
        }
    }, [merchantId, toast]);

    const filteredLeads = useMemo(() => {
        if (actionFilter === 'ALL') return leads;
        return leads.filter(l => l.action_type === actionFilter);
    }, [leads, actionFilter]);

    const updateLeadStatus = async (leadId: string, statusTag: LeadStatusTag) => {
        const existingNote = notes[leadId];
        try {
            if (existingNote) {
                const { error } = await supabase
                    .from('merchant_lead_notes')
                    .update({ status_tag: statusTag })
                    .eq('id', existingNote.id);
                if (error) throw error;
            } else {
                const { data, error } = await supabase
                    .from('merchant_lead_notes')
                    .insert({
                        lead_id: leadId,
                        merchant_id: merchantId,
                        status_tag: statusTag,
                    })
                    .select('*')
                    .single();
                if (error) throw error;
                if (data) {
                    setNotes(prev => ({ ...prev, [leadId]: data as MerchantLeadNote }));
                    return;
                }
            }

            // Optimistic update
            setNotes(prev => ({
                ...prev,
                [leadId]: { ...prev[leadId], status_tag: statusTag } as MerchantLeadNote,
            }));
        } catch (err: any) {
            toast(err?.message || 'فشل في تحديث حالة العميل', 'error');
        }
        setEditingNoteId(null);
    };

    const formatDate = (dateStr: string) => {
        const d = new Date(dateStr);
        return d.toLocaleDateString('ar-SA', {
            year: 'numeric', month: 'short', day: 'numeric',
            hour: '2-digit', minute: '2-digit',
        });
    };

    if (loading) {
        return (
            <div className="dashboard-skeleton">
                <div className="skeleton skeleton-list" />
            </div>
        );
    }

    return (
        <>
            {/* Filter */}
            <div className="listings-filter-chips" style={{ marginBottom: 12 }}>
                {[
                    { key: 'ALL', label: 'الكل' },
                    { key: 'WHATSAPP_CLICK', label: 'واتساب' },
                    { key: 'CALL_CLICK', label: 'مكالمات' },
                    { key: 'FAVORITE', label: 'تفضيلات' },
                ].map(f => (
                    <button
                        key={f.key}
                        className={`filter-chip ${actionFilter === f.key ? 'active' : ''}`}
                        onClick={() => setActionFilter(f.key)}
                    >
                        {f.label}
                    </button>
                ))}
            </div>

            {filteredLeads.length === 0 ? (
                <div className="dashboard-empty">
                    <h3>لا توجد عملاء محتملين بعد</h3>
                    <p>سيظهر هنا أي تفاعل واتساب أو مكالمة أو تفضيل</p>
                </div>
            ) : (
                <div className="lead-ledger-table">
                    {filteredLeads.map(lead => {
                        const Icon = ACTION_ICONS[lead.action_type] || Eye;
                        const note = notes[lead.id];
                        const statusTag = note?.status_tag || 'NEW';
                        const statusDisplay = LEAD_STATUS_DISPLAY[statusTag as LeadStatusTag];

                        return (
                            <div key={lead.id} className="lead-ledger-row">
                                <div className="lead-action-icon" style={{
                                    color: lead.action_type === 'WHATSAPP_CLICK' ? 'var(--whatsapp)' :
                                        lead.action_type === 'CALL_CLICK' ? 'var(--accent)' :
                                            lead.action_type === 'FAVORITE' ? '#EF4444' : 'var(--primary)',
                                }}>
                                    <Icon size={16} />
                                </div>
                                <div className="lead-info">
                                    <div className="lead-type">
                                        {ACTION_LABELS[lead.action_type] || lead.action_type}
                                    </div>
                                    {lead.listing_model && (
                                        <div className="lead-listing">
                                            {BRAND_DISPLAY[lead.listing_brand as PhoneBrand]} {lead.listing_model}
                                        </div>
                                    )}
                                    <div className="lead-time">{formatDate(lead.created_at)}</div>
                                </div>
                                <div className="lead-status-wrapper">
                                    {editingNoteId === lead.id ? (
                                        <div className="lead-status-dropdown">
                                            {(Object.keys(LEAD_STATUS_DISPLAY) as LeadStatusTag[]).map(tag => (
                                                <button
                                                    key={tag}
                                                    className="lead-status-option"
                                                    style={{ color: LEAD_STATUS_DISPLAY[tag].color }}
                                                    onClick={() => updateLeadStatus(lead.id, tag)}
                                                >
                                                    {LEAD_STATUS_DISPLAY[tag].label}
                                                </button>
                                            ))}
                                        </div>
                                    ) : (
                                        <button
                                            className="lead-status-badge"
                                            style={{ color: statusDisplay?.color, borderColor: statusDisplay?.color }}
                                            onClick={() => setEditingNoteId(lead.id)}
                                        >
                                            {statusDisplay?.label}
                                            <ChevronDown size={12} />
                                        </button>
                                    )}
                                </div>
                            </div>
                        );
                    })}
                </div>
            )}
        </>
    );
}
