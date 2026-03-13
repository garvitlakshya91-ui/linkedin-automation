import { useState, useEffect, useCallback } from 'react';
import { createClient } from '@supabase/supabase-js';
import {
  LineChart, Line, XAxis, YAxis, Tooltip,
  ResponsiveContainer, CartesianGrid, Area, AreaChart,
} from 'recharts';
import {
  Users, Send, MessageSquare, Calendar, RefreshCw, Play,
  Plus, Pencil, Trash2, X, ChevronRight, Pause,
  AlertTriangle, BarChart3, Inbox, ExternalLink,
  Search, TrendingUp, Loader2, Zap, Target, Eye,
  ArrowUpRight, ArrowDownRight, Hash, Clock,
} from 'lucide-react';
import { format, parseISO } from 'date-fns';

/* ───────────────────────────────────────────────────────── */
/*  Supabase + API                                          */
/* ───────────────────────────────────────────────────────── */
const supabase = createClient(
  import.meta.env.VITE_SUPABASE_URL,
  import.meta.env.VITE_SUPABASE_ANON_KEY,
);
const API = import.meta.env.VITE_API_URL || 'http://localhost:3001';

/* ───────────────────────────────────────────────────────── */
/*  Pill / Badge                                            */
/* ───────────────────────────────────────────────────────── */
const CAMPAIGN_STATUS = {
  active:    { bg: 'bg-emerald-50',  text: 'text-emerald-700', dot: 'bg-emerald-500' },
  paused:    { bg: 'bg-amber-50',    text: 'text-amber-700',   dot: 'bg-amber-500' },
  completed: { bg: 'bg-slate-100',   text: 'text-slate-500',   dot: 'bg-slate-400' },
};
const LEAD_STATUS = {
  new:               { bg: 'bg-slate-100',   text: 'text-slate-600' },
  connection_sent:   { bg: 'bg-blue-50',     text: 'text-blue-700' },
  connected:         { bg: 'bg-cyan-50',     text: 'text-cyan-700' },
  follow_up_1_sent:  { bg: 'bg-violet-50',   text: 'text-violet-700' },
  follow_up_2_sent:  { bg: 'bg-purple-50',   text: 'text-purple-700' },
  follow_up_3_sent:  { bg: 'bg-indigo-50',   text: 'text-indigo-700' },
  messaged:          { bg: 'bg-fuchsia-50',  text: 'text-fuchsia-700' },
  replied:           { bg: 'bg-yellow-50',   text: 'text-yellow-700' },
  interested:        { bg: 'bg-emerald-50',  text: 'text-emerald-700' },
  not_interested:    { bg: 'bg-red-50',      text: 'text-red-600' },
  not_now:           { bg: 'bg-orange-50',   text: 'text-orange-700' },
  booked:            { bg: 'bg-green-50',    text: 'text-green-700' },
  churned:           { bg: 'bg-rose-50',     text: 'text-rose-600' },
  disqualified:      { bg: 'bg-slate-50',    text: 'text-slate-400' },
};

function CampaignPill({ status }) {
  const s = CAMPAIGN_STATUS[status] || CAMPAIGN_STATUS.active;
  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1 rounded-full ${s.bg} ${s.text}`}>
      <span className={`w-1.5 h-1.5 rounded-full ${s.dot}`} />
      <span className="capitalize">{status}</span>
    </span>
  );
}

function LeadPill({ status }) {
  const s = LEAD_STATUS[status] || LEAD_STATUS.new;
  return (
    <span className={`inline-flex items-center text-xs font-medium px-2.5 py-1 rounded-full ${s.bg} ${s.text} capitalize`}>
      {(status || 'new').replace(/_/g, ' ')}
    </span>
  );
}

/* ───────────────────────────────────────────────────────── */
/*  Score bar (colored by threshold)                        */
/* ───────────────────────────────────────────────────────── */
function ScoreBar({ score }) {
  const v = score ?? 0;
  const color = v >= 70 ? 'bg-emerald-500' : v >= 40 ? 'bg-amber-500' : 'bg-slate-300';
  return (
    <div className="flex items-center gap-2.5">
      <div className="w-16 h-2 bg-slate-100 rounded-full overflow-hidden">
        <div className={`h-full rounded-full ${color}`} style={{ width: `${v}%` }} />
      </div>
      <span className={`text-xs font-semibold tabular-nums ${v >= 70 ? 'text-emerald-600' : v >= 40 ? 'text-amber-600' : 'text-slate-400'}`}>
        {v}
      </span>
    </div>
  );
}

/* ───────────────────────────────────────────────────────── */
/*  Modal                                                   */
/* ───────────────────────────────────────────────────────── */
function Modal({ title, onClose, children, wide }) {
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center pt-[8vh] p-4 bg-black/50 backdrop-blur-sm"
      onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={`card w-full ${wide ? 'max-w-2xl' : 'max-w-md'} max-h-[82vh] flex flex-col animate-in`}>
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100 shrink-0">
          <h2 className="text-base font-semibold text-slate-900">{title}</h2>
          <button onClick={onClose} className="btn-ghost !p-1.5"><X size={16} /></button>
        </div>
        <div className="px-6 py-5 overflow-y-auto">{children}</div>
      </div>
    </div>
  );
}

/* ───────────────────────────────────────────────────────── */
/*  Campaign form                                           */
/* ───────────────────────────────────────────────────────── */
const BLANK = {
  name: '', search_url: '', target_industry: '', target_location: '',
  target_company_size: '', daily_connection_limit: 25,
  message_tone: 'conversational', icp_definition: '', status: 'active',
};

function CampaignForm({ initial = BLANK, onSave, onCancel, saving }) {
  const [f, setF] = useState(initial);
  const set = (k, v) => setF(p => ({ ...p, [k]: v }));
  return (
    <form onSubmit={e => { e.preventDefault(); if (f.name.trim()) onSave(f); }} className="space-y-5">
      {/* Section: Basic */}
      <div>
        <p className="text-xs font-semibold text-slate-500 uppercase tracking-wider mb-3">Basic info</p>
        <div className="space-y-3">
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">Campaign name <span className="text-red-400">*</span></label>
            <input required value={f.name} onChange={e => set('name', e.target.value)}
              placeholder="e.g. UK SaaS Founders Q2" className="input-field" />
          </div>
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">LinkedIn search URL</label>
            <input value={f.search_url} onChange={e => set('search_url', e.target.value)}
              placeholder="https://www.linkedin.com/search/results/people/?keywords=..."
              className="input-field font-mono text-xs" />
            <p className="text-xs text-slate-400 mt-1.5">Paste the full URL from LinkedIn people search with your filters.</p>
          </div>
        </div>
      </div>

      {/* Section: Targeting */}
      <div>
        <p className="text-xs font-semibold text-slate-500 uppercase tracking-wider mb-3">Targeting</p>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">Industry</label>
            <input value={f.target_industry} onChange={e => set('target_industry', e.target.value)}
              placeholder="e.g. SaaS, FinTech" className="input-field" />
          </div>
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">Location</label>
            <input value={f.target_location} onChange={e => set('target_location', e.target.value)}
              placeholder="e.g. United Kingdom" className="input-field" />
          </div>
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">Company size</label>
            <select value={f.target_company_size} onChange={e => set('target_company_size', e.target.value)} className="input-field">
              <option value="">Any size</option>
              <option value="1-10">1 – 10</option>
              <option value="11-50">11 – 50</option>
              <option value="51-200">51 – 200</option>
              <option value="201-500">201 – 500</option>
              <option value="500+">500+</option>
            </select>
          </div>
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">Daily limit</label>
            <input type="number" min={1} max={50} value={f.daily_connection_limit}
              onChange={e => set('daily_connection_limit', parseInt(e.target.value) || 25)} className="input-field" />
          </div>
        </div>
      </div>

      {/* Section: Messaging */}
      <div>
        <p className="text-xs font-semibold text-slate-500 uppercase tracking-wider mb-3">Messaging</p>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">Tone</label>
            <select value={f.message_tone} onChange={e => set('message_tone', e.target.value)} className="input-field">
              <option value="conversational">Conversational</option>
              <option value="formal">Formal</option>
              <option value="casual">Casual</option>
            </select>
          </div>
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">Status</label>
            <select value={f.status} onChange={e => set('status', e.target.value)} className="input-field">
              <option value="active">Active</option>
              <option value="paused">Paused</option>
              <option value="completed">Completed</option>
            </select>
          </div>
          <div className="col-span-2">
            <label className="block text-sm font-medium text-slate-700 mb-1">ICP definition <span className="text-slate-400 font-normal">(for AI scoring)</span></label>
            <textarea rows={3} value={f.icp_definition} onChange={e => set('icp_definition', e.target.value)}
              placeholder="e.g. B2B SaaS founders, 10-200 employees, Series A/B, looking to scale outbound..."
              className="input-field resize-none" />
          </div>
        </div>
      </div>

      <div className="flex justify-end gap-2.5 pt-4 border-t border-slate-100">
        <button type="button" onClick={onCancel} className="btn-secondary">Cancel</button>
        <button type="submit" disabled={saving} className="btn-primary">
          {saving && <Loader2 size={14} className="animate-spin" />}
          {saving ? 'Saving...' : 'Save campaign'}
        </button>
      </div>
    </form>
  );
}

/* ───────────────────────────────────────────────────────── */
/*  Delete confirmation                                     */
/* ───────────────────────────────────────────────────────── */
function DeleteConfirm({ campaign, onConfirm, onCancel, deleting }) {
  const [withLeads, setWithLeads] = useState(true);
  return (
    <Modal title="Delete campaign" onClose={onCancel}>
      <div className="space-y-4">
        <div className="flex gap-3 p-4 rounded-xl bg-red-50 border border-red-100">
          <AlertTriangle size={18} className="text-red-500 shrink-0 mt-0.5" />
          <div>
            <p className="text-sm font-semibold text-red-800">This action is permanent</p>
            <p className="text-sm text-red-600 mt-0.5">
              Campaign <strong>"{campaign.name}"</strong> will be permanently deleted.
            </p>
          </div>
        </div>
        <label className="flex items-center gap-3 p-3.5 border border-slate-200 rounded-xl cursor-pointer hover:bg-slate-50 transition-colors">
          <input type="checkbox" checked={withLeads} onChange={e => setWithLeads(e.target.checked)}
            className="w-4 h-4 rounded accent-red-500" />
          <div>
            <p className="text-sm font-medium text-slate-800">Delete all associated leads & messages</p>
            <p className="text-xs text-slate-400 mt-0.5">All scraped profiles and message history will be removed.</p>
          </div>
        </label>
        <div className="flex justify-end gap-2.5 pt-2">
          <button onClick={onCancel} className="btn-secondary">Cancel</button>
          <button onClick={() => onConfirm(withLeads)} disabled={deleting} className="btn-danger">
            {deleting && <Loader2 size={14} className="animate-spin" />}
            {deleting ? 'Deleting...' : 'Delete permanently'}
          </button>
        </div>
      </div>
    </Modal>
  );
}

/* ───────────────────────────────────────────────────────── */
/*  Metric card                                             */
/* ───────────────────────────────────────────────────────── */
function MetricCard({ label, value, icon: Icon, gradient, sub }) {
  return (
    <div className="card p-5 relative overflow-hidden">
      <div className={`absolute -top-6 -right-6 w-20 h-20 rounded-full opacity-10 ${gradient}`} />
      <div className={`inline-flex items-center justify-center w-10 h-10 rounded-xl mb-3 ${gradient}`}>
        <Icon size={18} className="text-white" />
      </div>
      <p className="text-2xl font-bold text-slate-900 tabular-nums">{value ?? '—'}</p>
      <p className="text-sm text-slate-500 mt-0.5">{label}</p>
      {sub && <p className="text-xs text-slate-400 mt-1">{sub}</p>}
    </div>
  );
}

/* ───────────────────────────────────────────────────────── */
/*  Empty state                                             */
/* ───────────────────────────────────────────────────────── */
function EmptyState({ icon: Icon, title, sub, action }) {
  return (
    <div className="flex flex-col items-center justify-center py-20 text-center">
      <div className="w-14 h-14 bg-slate-100 rounded-2xl flex items-center justify-center mb-4">
        <Icon size={24} className="text-slate-400" />
      </div>
      <p className="text-sm font-semibold text-slate-700">{title}</p>
      {sub && <p className="text-sm text-slate-400 mt-1 max-w-sm">{sub}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

/* ───────────────────────────────────────────────────────── */
/*  Main App                                                */
/* ───────────────────────────────────────────────────────── */
export default function App() {
  const [campaigns, setCampaigns]             = useState([]);
  const [selected, setSelected]               = useState(null);
  const [funnel, setFunnel]                   = useState(null);
  const [metrics, setMetrics]                 = useState([]);
  const [leads, setLeads]                     = useState([]);
  const [loading, setLoading]                 = useState(true);
  const [tab, setTab]                         = useState('overview');
  const [triggering, setTriggering]           = useState(null);
  const [showCreate, setShowCreate]           = useState(false);
  const [editCampaign, setEditCampaign]       = useState(null);
  const [deleteCampaign, setDeleteCampaign]   = useState(null);
  const [saving, setSaving]                   = useState(false);
  const [deleting, setDeleting]               = useState(false);

  /* ── Fetch data for selected campaign ── */
  const fetchData = useCallback(async (id) => {
    setLoading(true);
    try {
      const [fr, mr, lr] = await Promise.all([
        supabase.from('funnel_stats').select('*').eq('campaign_id', id).maybeSingle(),
        supabase.from('daily_metrics').select('*').eq('campaign_id', id)
          .gte('date', new Date(Date.now() - 30 * 86400000).toISOString().split('T')[0])
          .order('date', { ascending: true }),
        supabase.from('leads').select('*').eq('campaign_id', id)
          .order('score', { ascending: false }).limit(200),
      ]);
      setFunnel(fr.data || null);
      setMetrics(mr.data || []);
      setLeads(lr.data || []);
    } catch (err) {
      console.error('fetchData:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  /* ── Load all campaigns ── */
  const loadCampaigns = useCallback(async (selectId = null) => {
    const { data, error } = await supabase.from('campaigns').select('*').order('created_at', { ascending: false });
    if (error) { console.error(error); setLoading(false); return; }
    setCampaigns(data || []);
    const t = selectId ? (data || []).find(c => c.id === selectId) : (data || [])[0];
    if (t) { setSelected(t); fetchData(t.id); }
    else { setSelected(null); setLoading(false); }
  }, [fetchData]);

  useEffect(() => { loadCampaigns(); }, [loadCampaigns]);

  const selectCampaign = (c) => { setSelected(c); setTab('overview'); fetchData(c.id); };

  /* ── CRUD ── */
  const handleCreate = async (form) => {
    setSaving(true);
    const payload = { ...form };
    ['search_url','target_industry','target_location','target_company_size','icp_definition']
      .forEach(k => { if (!payload[k]) payload[k] = null; });
    const { data, error } = await supabase.from('campaigns').insert([payload]).select().single();
    setSaving(false);
    if (error) { alert('Error: ' + error.message); return; }
    setShowCreate(false);
    loadCampaigns(data.id);
  };

  const handleEdit = async (form) => {
    setSaving(true);
    const payload = { ...form, updated_at: new Date().toISOString() };
    ['search_url','target_industry','target_location','target_company_size','icp_definition']
      .forEach(k => { if (!payload[k]) payload[k] = null; });
    const { error } = await supabase.from('campaigns').update(payload).eq('id', editCampaign.id);
    setSaving(false);
    if (error) { alert('Error: ' + error.message); return; }
    setEditCampaign(null);
    loadCampaigns(editCampaign.id);
  };

  const handleDelete = async (withLeads) => {
    setDeleting(true);
    const id = deleteCampaign.id;
    if (withLeads) {
      await supabase.from('messages').delete().eq('campaign_id', id);
      await supabase.from('leads').delete().eq('campaign_id', id);
    }
    const { error } = await supabase.from('campaigns').delete().eq('id', id);
    setDeleting(false);
    if (error) { alert('Error: ' + error.message); return; }
    setDeleteCampaign(null);
    const rest = campaigns.filter(c => c.id !== id);
    if (rest.length) loadCampaigns(rest[0].id);
    else { setSelected(null); setCampaigns([]); setFunnel(null); setMetrics([]); setLeads([]); setLoading(false); }
  };

  const togglePause = async (c) => {
    await supabase.from('campaigns').update({ status: c.status === 'active' ? 'paused' : 'active' }).eq('id', c.id);
    loadCampaigns(selected?.id);
  };

  const triggerPipeline = async (type) => {
    if (!selected) return;
    setTriggering(type);
    try {
      await fetch(`${API}/run/${type}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ campaign_id: selected.id }),
      });
      setTimeout(() => fetchData(selected.id), 3000);
    } catch (err) { console.error(err); }
    finally { setTimeout(() => setTriggering(null), 2000); }
  };

  const funnelSteps = funnel ? [
    { label: 'Scraped',    value: funnel.total_leads,      color: '#6366f1', bg: 'bg-indigo-500' },
    { label: 'Sent',       value: funnel.connections_sent,  color: '#3b82f6', bg: 'bg-blue-500' },
    { label: 'Connected',  value: funnel.connected,         color: '#06b6d4', bg: 'bg-cyan-500' },
    { label: 'Messaged',   value: funnel.messaged,          color: '#8b5cf6', bg: 'bg-violet-500' },
    { label: 'Replied',    value: funnel.replied,           color: '#f59e0b', bg: 'bg-amber-500' },
    { label: 'Interested', value: funnel.interested,        color: '#10b981', bg: 'bg-emerald-500' },
    { label: 'Booked',     value: funnel.booked,            color: '#059669', bg: 'bg-green-600' },
  ] : [];

  /* ─── Render ─── */
  return (
    <div className="flex h-screen overflow-hidden">

      {/* ════════════════════ SIDEBAR ════════════════════ */}
      <aside className="w-72 bg-gradient-to-b from-slate-900 to-slate-800 flex flex-col shrink-0 text-white">
        {/* Brand */}
        <div className="px-5 py-5 flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-indigo-500 flex items-center justify-center shadow-lg shadow-indigo-500/30">
            <Zap size={18} className="text-white" />
          </div>
          <div>
            <p className="text-sm font-bold tracking-tight">Cursus AI</p>
            <p className="text-[11px] text-slate-400 font-medium">LinkedIn Automation</p>
          </div>
        </div>

        {/* Campaign list */}
        <div className="flex-1 overflow-y-auto px-3 py-2">
          <div className="flex items-center justify-between px-2 mb-2">
            <span className="text-[11px] font-semibold text-slate-400 uppercase tracking-widest">Campaigns</span>
            <button onClick={() => setShowCreate(true)}
              className="w-6 h-6 rounded-md bg-slate-700/50 hover:bg-slate-700 flex items-center justify-center text-slate-400 hover:text-white transition-colors">
              <Plus size={13} />
            </button>
          </div>

          {campaigns.length === 0 ? (
            <div className="px-2 py-8 text-center">
              <p className="text-xs text-slate-500">No campaigns yet</p>
              <button onClick={() => setShowCreate(true)}
                className="mt-2 text-xs text-indigo-400 hover:text-indigo-300 font-medium transition-colors">
                Create your first campaign
              </button>
            </div>
          ) : (
            <div className="space-y-1">
              {campaigns.map(c => {
                const active = selected?.id === c.id;
                return (
                  <button key={c.id} onClick={() => selectCampaign(c)}
                    className={`w-full text-left px-3 py-2.5 rounded-xl transition-all group
                      ${active
                        ? 'bg-white/10 shadow-sm'
                        : 'hover:bg-white/5'}`}>
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className={`text-sm truncate ${active ? 'font-semibold text-white' : 'font-medium text-slate-300'}`}>
                          {c.name}
                        </p>
                        <div className="flex items-center gap-1.5 mt-1">
                          <span className={`w-1.5 h-1.5 rounded-full ${
                            c.status === 'active' ? 'bg-emerald-400' : c.status === 'paused' ? 'bg-amber-400' : 'bg-slate-500'
                          }`} />
                          <span className="text-[11px] text-slate-500 capitalize">{c.status}</span>
                        </div>
                      </div>
                      <ChevronRight size={14} className={`shrink-0 transition-all ${active ? 'text-white opacity-60' : 'text-slate-600 opacity-0 group-hover:opacity-100'}`} />
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Bottom CTA */}
        <div className="px-3 py-3 border-t border-slate-700/50">
          <button onClick={() => setShowCreate(true)}
            className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold bg-indigo-500 hover:bg-indigo-400 text-white transition-colors shadow-md shadow-indigo-500/20">
            <Plus size={14} />
            New campaign
          </button>
        </div>
      </aside>

      {/* ════════════════════ MAIN PANEL ════════════════════ */}
      <main className="flex-1 flex flex-col overflow-hidden bg-slate-50">

        {/* ── Top bar ── */}
        <header className="bg-white border-b border-slate-200/70 px-6 py-3 flex items-center justify-between shrink-0">
          {selected ? (
            <div className="flex items-center gap-4 min-w-0">
              <div className="min-w-0">
                <div className="flex items-center gap-2.5">
                  <h1 className="text-base font-bold text-slate-900 truncate">{selected.name}</h1>
                  <CampaignPill status={selected.status} />
                </div>
                <p className="text-xs text-slate-400 mt-0.5 truncate">
                  {[selected.target_location, selected.target_industry, `${selected.message_tone} tone`, `${selected.daily_connection_limit}/day`]
                    .filter(Boolean).join('  ·  ')}
                </p>
              </div>
            </div>
          ) : (
            <p className="text-sm text-slate-400">Select or create a campaign</p>
          )}

          {selected && (
            <div className="flex items-center gap-1 shrink-0">
              {/* Pipeline triggers */}
              {[
                { key: 'scrape',   label: 'Scrape',    icon: Search,         color: 'hover:text-indigo-600 hover:bg-indigo-50' },
                { key: 'connect',  label: 'Connect',   icon: Send,           color: 'hover:text-blue-600 hover:bg-blue-50' },
                { key: 'followup', label: 'Follow-up', icon: MessageSquare,  color: 'hover:text-violet-600 hover:bg-violet-50' },
                { key: 'replies',  label: 'Replies',   icon: Inbox,          color: 'hover:text-emerald-600 hover:bg-emerald-50' },
              ].map(({ key, label, icon: Icon, color }) => (
                <button key={key} onClick={() => triggerPipeline(key)} disabled={!!triggering}
                  title={`Run ${label}`}
                  className={`flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg text-slate-500 bg-white border border-slate-200 transition-all disabled:opacity-30 ${color}`}>
                  {triggering === key ? <Loader2 size={12} className="animate-spin" /> : <Icon size={12} />}
                  {label}
                </button>
              ))}

              <div className="w-px h-6 bg-slate-200 mx-2" />

              <button onClick={() => togglePause(selected)} title={selected.status === 'active' ? 'Pause' : 'Resume'}
                className="btn-ghost"><Pause size={15} /></button>
              <button onClick={() => setEditCampaign(selected)} title="Edit" className="btn-ghost"><Pencil size={15} /></button>
              <button onClick={() => setDeleteCampaign(selected)} title="Delete"
                className="btn-ghost hover:!text-red-500 hover:!bg-red-50"><Trash2 size={15} /></button>
              <button onClick={() => fetchData(selected.id)} title="Refresh" className="btn-ghost"><RefreshCw size={15} /></button>
            </div>
          )}
        </header>

        {/* ── Content ── */}
        {!selected ? (
          <EmptyState icon={Target} title="No campaign selected"
            sub="Create a campaign to get started with LinkedIn outreach automation."
            action={<button onClick={() => setShowCreate(true)} className="btn-primary"><Plus size={15} /> Create campaign</button>} />
        ) : (
          <div className="flex-1 flex flex-col overflow-hidden">

            {/* Tabs */}
            <div className="bg-white border-b border-slate-200/70 px-6 shrink-0">
              <nav className="flex gap-1 -mb-px">
                {[
                  { key: 'overview', label: 'Overview',  icon: TrendingUp },
                  { key: 'funnel',   label: 'Funnel',    icon: BarChart3 },
                  { key: 'leads',    label: `Leads (${leads.length})`, icon: Users },
                  { key: 'messages', label: 'Replies',   icon: MessageSquare },
                ].map(({ key, label, icon: Icon }) => (
                  <button key={key} onClick={() => setTab(key)}
                    className={`flex items-center gap-2 px-4 py-3 text-sm font-medium border-b-2 transition-colors
                      ${tab === key
                        ? 'border-indigo-500 text-indigo-600'
                        : 'border-transparent text-slate-400 hover:text-slate-600'}`}>
                    <Icon size={14} />
                    {label}
                  </button>
                ))}
              </nav>
            </div>

            {/* Tab body */}
            <div className="flex-1 overflow-y-auto p-6">
              {loading ? (
                <div className="flex items-center justify-center py-24 gap-3 text-slate-400">
                  <Loader2 size={20} className="animate-spin" />
                  <span className="text-sm font-medium">Loading data...</span>
                </div>
              ) : (
                <>
                  {/* ── OVERVIEW ── */}
                  {tab === 'overview' && (
                    <div className="space-y-6 max-w-6xl">
                      {/* Stats row */}
                      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                        <MetricCard label="Total leads" value={funnel?.total_leads ?? leads.length}
                          icon={Users} gradient="bg-gradient-to-br from-indigo-500 to-indigo-600" />
                        <MetricCard label="Acceptance rate"
                          value={funnel?.acceptance_rate != null ? `${funnel.acceptance_rate}%` : '—'}
                          icon={ArrowUpRight} gradient="bg-gradient-to-br from-cyan-500 to-teal-500" />
                        <MetricCard label="Reply rate"
                          value={funnel?.reply_rate != null ? `${funnel.reply_rate}%` : '—'}
                          icon={MessageSquare} gradient="bg-gradient-to-br from-violet-500 to-purple-600" />
                        <MetricCard label="Meetings booked" value={funnel?.booked ?? 0}
                          icon={Calendar} gradient="bg-gradient-to-br from-emerald-500 to-green-600" />
                      </div>

                      {/* Search URL card */}
                      {selected.search_url && (
                        <div className="card px-5 py-4 flex items-center justify-between gap-4">
                          <div className="min-w-0 flex items-center gap-3">
                            <div className="w-8 h-8 rounded-lg bg-blue-50 flex items-center justify-center shrink-0">
                              <Search size={14} className="text-blue-500" />
                            </div>
                            <div className="min-w-0">
                              <p className="text-xs font-semibold text-slate-500 mb-0.5">LinkedIn search URL</p>
                              <p className="text-xs text-slate-400 font-mono truncate">{selected.search_url}</p>
                            </div>
                          </div>
                          <a href={selected.search_url} target="_blank" rel="noreferrer" className="btn-ghost shrink-0">
                            <ExternalLink size={14} />
                          </a>
                        </div>
                      )}

                      {/* Chart */}
                      <div className="card p-5">
                        <div className="flex items-center justify-between mb-5">
                          <div>
                            <p className="text-sm font-semibold text-slate-800">Daily activity</p>
                            <p className="text-xs text-slate-400 mt-0.5">Last 30 days</p>
                          </div>
                          <div className="flex items-center gap-4 text-xs">
                            <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-indigo-500" /> Connections</span>
                            <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-emerald-500" /> Replies</span>
                            <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-amber-500" /> Booked</span>
                          </div>
                        </div>
                        {metrics.length === 0 ? (
                          <div className="text-center py-12 text-sm text-slate-400">No activity data yet. Run pipelines to see metrics.</div>
                        ) : (
                          <ResponsiveContainer width="100%" height={220}>
                            <AreaChart data={metrics}>
                              <defs>
                                <linearGradient id="gIndigo" x1="0" y1="0" x2="0" y2="1">
                                  <stop offset="0%" stopColor="#6366f1" stopOpacity={0.15} />
                                  <stop offset="100%" stopColor="#6366f1" stopOpacity={0} />
                                </linearGradient>
                                <linearGradient id="gGreen" x1="0" y1="0" x2="0" y2="1">
                                  <stop offset="0%" stopColor="#10b981" stopOpacity={0.15} />
                                  <stop offset="100%" stopColor="#10b981" stopOpacity={0} />
                                </linearGradient>
                              </defs>
                              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                              <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#94a3b8' }}
                                tickFormatter={v => format(parseISO(v), 'dd MMM')} axisLine={false} tickLine={false} />
                              <YAxis tick={{ fontSize: 11, fill: '#94a3b8' }} axisLine={false} tickLine={false} />
                              <Tooltip contentStyle={{ borderRadius: 12, border: '1px solid #e2e8f0', boxShadow: '0 4px 12px rgba(0,0,0,0.05)' }}
                                labelFormatter={v => format(parseISO(v), 'dd MMM yyyy')} />
                              <Area type="monotone" dataKey="connections_sent" stroke="#6366f1" strokeWidth={2} fill="url(#gIndigo)" name="Connections" />
                              <Area type="monotone" dataKey="replies_received" stroke="#10b981" strokeWidth={2} fill="url(#gGreen)" name="Replies" />
                              <Line type="monotone" dataKey="meetings_booked" stroke="#f59e0b" strokeWidth={2} dot={false} name="Booked" />
                            </AreaChart>
                          </ResponsiveContainer>
                        )}
                      </div>

                      {/* Campaign settings */}
                      <div className="card p-5">
                        <div className="flex items-center justify-between mb-4">
                          <p className="text-sm font-semibold text-slate-800">Campaign settings</p>
                          <button onClick={() => setEditCampaign(selected)}
                            className="text-xs font-medium text-indigo-600 hover:text-indigo-500 flex items-center gap-1.5 transition-colors">
                            <Pencil size={12} /> Edit
                          </button>
                        </div>
                        <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
                          {[
                            ['Industry',     selected.target_industry,     Target],
                            ['Location',     selected.target_location,     Search],
                            ['Company size', selected.target_company_size, Users],
                            ['Daily limit',  selected.daily_connection_limit, Hash],
                            ['Tone',         selected.message_tone,        MessageSquare],
                            ['Status',       selected.status,              Eye],
                          ].map(([k, v, Icon]) => (
                            <div key={k} className="flex items-start gap-3">
                              <div className="w-8 h-8 rounded-lg bg-slate-50 flex items-center justify-center shrink-0 mt-0.5">
                                <Icon size={13} className="text-slate-400" />
                              </div>
                              <div>
                                <p className="text-xs text-slate-400">{k}</p>
                                <p className="text-sm font-medium text-slate-700 capitalize">{v || '—'}</p>
                              </div>
                            </div>
                          ))}
                        </div>
                        {selected.icp_definition && (
                          <div className="mt-4 pt-4 border-t border-slate-100">
                            <p className="text-xs text-slate-400 mb-2">ICP definition</p>
                            <p className="text-sm text-slate-600 bg-slate-50 rounded-xl p-4 leading-relaxed">{selected.icp_definition}</p>
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* ── FUNNEL ── */}
                  {tab === 'funnel' && (
                    <div className="max-w-3xl space-y-6">
                      <div className="card p-6">
                        <p className="text-sm font-semibold text-slate-800 mb-6">Conversion funnel</p>
                        {funnelSteps.every(s => !s.value) ? (
                          <EmptyState icon={BarChart3} title="No funnel data" sub="Run scrape & connect pipelines to populate." />
                        ) : (
                          <div className="space-y-3">
                            {funnelSteps.map((step, i) => {
                              const pct = funnelSteps[0]?.value
                                ? Math.round(((step.value || 0) / funnelSteps[0].value) * 100) : 0;
                              return (
                                <div key={i} className="flex items-center gap-4">
                                  <div className="w-24 text-right">
                                    <span className="text-xs font-medium text-slate-500">{step.label}</span>
                                  </div>
                                  <div className="flex-1 bg-slate-100 rounded-full h-8 overflow-hidden relative">
                                    <div className={`h-full rounded-full flex items-center px-3 transition-all duration-500 ${step.bg}`}
                                      style={{ width: `${Math.max(pct, 4)}%` }}>
                                      <span className="text-white text-xs font-bold whitespace-nowrap drop-shadow-sm">
                                        {step.value ?? 0}
                                      </span>
                                    </div>
                                  </div>
                                  <div className="w-12 text-right">
                                    <span className="text-xs font-semibold text-slate-500 tabular-nums">{pct}%</span>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>

                      <div className="grid grid-cols-3 gap-4">
                        {[
                          ['Acceptance rate', funnel?.acceptance_rate, 'bg-gradient-to-br from-cyan-500 to-teal-500'],
                          ['Reply rate',     funnel?.reply_rate,      'bg-gradient-to-br from-violet-500 to-purple-600'],
                          ['Booking rate',   funnel?.booking_rate,    'bg-gradient-to-br from-emerald-500 to-green-600'],
                        ].map(([label, val, grad]) => (
                          <div key={label} className="card p-5 text-center">
                            <p className="text-3xl font-bold text-slate-900 tabular-nums">{val != null ? `${val}%` : '—'}</p>
                            <p className="text-xs font-medium text-slate-400 mt-1">{label}</p>
                            <div className={`h-1 w-12 rounded-full mx-auto mt-3 ${grad}`} />
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* ── LEADS ── */}
                  {tab === 'leads' && (
                    <div className="card overflow-hidden">
                      {leads.length === 0 ? (
                        <EmptyState icon={Users} title="No leads yet"
                          sub="Run the scrape pipeline to discover and score leads."
                          action={
                            <button onClick={() => triggerPipeline('scrape')} disabled={!!triggering} className="btn-primary">
                              <Search size={14} /> Run scrape
                            </button>
                          } />
                      ) : (
                        <div className="overflow-x-auto">
                          <table className="w-full">
                            <thead>
                              <tr className="bg-slate-50 border-b border-slate-200/70">
                                {['Name', 'Title', 'Company', 'Score', 'Status'].map(h => (
                                  <th key={h} className="text-left px-5 py-3.5 text-xs font-semibold text-slate-500 uppercase tracking-wider">{h}</th>
                                ))}
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                              {leads.map(lead => (
                                <tr key={lead.id} className="hover:bg-slate-50/50 transition-colors group">
                                  <td className="px-5 py-3.5">
                                    <a href={lead.linkedin_url} target="_blank" rel="noreferrer"
                                      className="inline-flex items-center gap-1.5 text-sm font-medium text-indigo-600 hover:text-indigo-500 transition-colors">
                                      {lead.full_name}
                                      <ExternalLink size={11} className="opacity-0 group-hover:opacity-50 transition-opacity" />
                                    </a>
                                  </td>
                                  <td className="px-5 py-3.5 text-sm text-slate-500 max-w-[220px] truncate">{lead.current_title || '—'}</td>
                                  <td className="px-5 py-3.5 text-sm text-slate-500 max-w-[160px] truncate">{lead.current_company || '—'}</td>
                                  <td className="px-5 py-3.5"><ScoreBar score={lead.score} /></td>
                                  <td className="px-5 py-3.5"><LeadPill status={lead.status} /></td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  )}

                  {/* ── MESSAGES ── */}
                  {tab === 'messages' && <MessagesView campaignId={selected?.id} />}
                </>
              )}
            </div>
          </div>
        )}
      </main>

      {/* ═══ Modals ═══ */}
      {showCreate && (
        <Modal title="New campaign" onClose={() => setShowCreate(false)} wide>
          <CampaignForm onSave={handleCreate} onCancel={() => setShowCreate(false)} saving={saving} />
        </Modal>
      )}
      {editCampaign && (
        <Modal title="Edit campaign" onClose={() => setEditCampaign(null)} wide>
          <CampaignForm
            initial={{
              name: editCampaign.name || '',
              search_url: editCampaign.search_url || '',
              target_industry: editCampaign.target_industry || '',
              target_location: editCampaign.target_location || '',
              target_company_size: editCampaign.target_company_size || '',
              daily_connection_limit: editCampaign.daily_connection_limit || 25,
              message_tone: editCampaign.message_tone || 'conversational',
              icp_definition: editCampaign.icp_definition || '',
              status: editCampaign.status || 'active',
            }}
            onSave={handleEdit} onCancel={() => setEditCampaign(null)} saving={saving}
          />
        </Modal>
      )}
      {deleteCampaign && (
        <DeleteConfirm campaign={deleteCampaign} onConfirm={handleDelete}
          onCancel={() => setDeleteCampaign(null)} deleting={deleting} />
      )}
    </div>
  );
}

/* ───────────────────────────────────────────────────────── */
/*  Messages / Replies view                                 */
/* ───────────────────────────────────────────────────────── */
function MessagesView({ campaignId }) {
  const [messages, setMessages] = useState([]);
  const [msgLoading, setMsgLoading] = useState(true);

  useEffect(() => {
    if (!campaignId) return;
    setMsgLoading(true);
    supabase.from('messages')
      .select('*, leads(full_name, current_title, current_company)')
      .eq('campaign_id', campaignId).eq('direction', 'inbound')
      .order('created_at', { ascending: false }).limit(50)
      .then(({ data }) => { setMessages(data || []); setMsgLoading(false); });
  }, [campaignId]);

  const CARD_STYLE = {
    interested:     'border-l-emerald-500 bg-emerald-50/50',
    not_now:        'border-l-amber-500 bg-amber-50/50',
    not_interested: 'border-l-red-400 bg-red-50/50',
    question:       'border-l-blue-500 bg-blue-50/50',
    referral:       'border-l-purple-500 bg-purple-50/50',
    out_of_office:  'border-l-slate-400 bg-slate-50/50',
    other:          'border-l-slate-300 bg-slate-50/50',
  };
  const BADGE_STYLE = {
    interested:     'bg-emerald-100 text-emerald-700',
    not_now:        'bg-amber-100 text-amber-700',
    not_interested: 'bg-red-100 text-red-600',
    question:       'bg-blue-100 text-blue-700',
    referral:       'bg-purple-100 text-purple-700',
    out_of_office:  'bg-slate-100 text-slate-600',
    other:          'bg-slate-100 text-slate-500',
  };

  if (msgLoading) return (
    <div className="flex items-center justify-center py-20 gap-3 text-slate-400">
      <Loader2 size={18} className="animate-spin" />
      <span className="text-sm font-medium">Loading replies...</span>
    </div>
  );
  if (!messages.length) return (
    <EmptyState icon={MessageSquare} title="No replies yet"
      sub="Replies will appear here once leads respond to your outreach." />
  );

  return (
    <div className="max-w-3xl space-y-3">
      {messages.map(m => (
        <div key={m.id}
          className={`card border-l-4 p-4 ${CARD_STYLE[m.reply_classification] || CARD_STYLE.other}`}>
          <div className="flex items-start justify-between gap-3 mb-2">
            <div className="min-w-0">
              <span className="text-sm font-semibold text-slate-800">{m.leads?.full_name}</span>
              <span className="text-xs text-slate-400 ml-2">
                {m.leads?.current_title}{m.leads?.current_company ? ` at ${m.leads.current_company}` : ''}
              </span>
            </div>
            {m.reply_classification && (
              <span className={`text-xs font-semibold px-2.5 py-1 rounded-full shrink-0 capitalize
                ${BADGE_STYLE[m.reply_classification] || BADGE_STYLE.other}`}>
                {m.reply_classification.replace(/_/g, ' ')}
                {m.classification_confidence ? ` · ${Math.round(m.classification_confidence * 100)}%` : ''}
              </span>
            )}
          </div>
          <p className="text-sm text-slate-600 italic leading-relaxed">"{m.content}"</p>
          {m.classification_reasoning && (
            <p className="text-xs text-slate-400 mt-2 flex items-center gap-1">
              <ArrowUpRight size={10} /> {m.classification_reasoning}
            </p>
          )}
        </div>
      ))}
    </div>
  );
}
