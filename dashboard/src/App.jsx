import { useState, useEffect } from 'react';
import { createClient } from '@supabase/supabase-js';
import { LineChart, Line, BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from 'recharts';
import { Users, Send, MessageSquare, TrendingUp, Calendar, RefreshCw, Play, AlertCircle } from 'lucide-react';
import { format, parseISO } from 'date-fns';

const supabase = createClient(
  import.meta.env.VITE_SUPABASE_URL,
  import.meta.env.VITE_SUPABASE_ANON_KEY
);

const API = import.meta.env.VITE_API_URL || 'http://localhost:3001';

// ─── Status badge ───────────────────────────────────────────────
const STATUS_COLORS = {
  new: 'bg-gray-100 text-gray-700',
  connection_sent: 'bg-blue-100 text-blue-700',
  connected: 'bg-cyan-100 text-cyan-700',
  messaged: 'bg-purple-100 text-purple-700',
  replied: 'bg-yellow-100 text-yellow-700',
  interested: 'bg-green-100 text-green-700',
  not_interested: 'bg-red-100 text-red-700',
  booked: 'bg-emerald-100 text-emerald-700',
  disqualified: 'bg-gray-100 text-gray-400',
};

function StatusBadge({ status }) {
  return (
    <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${STATUS_COLORS[status] || 'bg-gray-100 text-gray-600'}`}>
      {status?.replace(/_/g, ' ')}
    </span>
  );
}

// ─── Metric card ───────────────────────────────────────────────
function MetricCard({ label, value, sub, icon: Icon, color = 'blue' }) {
  const colors = {
    blue: 'text-blue-600 bg-blue-50',
    green: 'text-green-600 bg-green-50',
    purple: 'text-purple-600 bg-purple-50',
    amber: 'text-amber-600 bg-amber-50',
    teal: 'text-teal-600 bg-teal-50',
  };
  return (
    <div className="bg-white rounded-xl border border-gray-100 p-5 flex items-start gap-4">
      <div className={`p-2.5 rounded-lg ${colors[color]}`}>
        <Icon size={18} />
      </div>
      <div>
        <p className="text-2xl font-semibold text-gray-900">{value ?? '—'}</p>
        <p className="text-sm text-gray-500">{label}</p>
        {sub && <p className="text-xs text-gray-400 mt-0.5">{sub}</p>}
      </div>
    </div>
  );
}

// ─── Main App ──────────────────────────────────────────────────
export default function App() {
  const [campaigns, setCampaigns] = useState([]);
  const [selectedCampaign, setSelectedCampaign] = useState(null);
  const [funnel, setFunnel] = useState(null);
  const [metrics, setMetrics] = useState([]);
  const [leads, setLeads] = useState([]);
  const [loading, setLoading] = useState(true);
  const [triggering, setTriggering] = useState(null);
  const [activeTab, setActiveTab] = useState('overview');

  const fetchData = async (campaignId) => {
    setLoading(true);
    try {
      const [funnelRes, metricsRes, leadsRes] = await Promise.all([
        supabase.from('funnel_stats').select('*').eq('campaign_id', campaignId).single(),
        supabase.from('daily_metrics').select('*').eq('campaign_id', campaignId)
          .gte('date', new Date(Date.now() - 30 * 86400000).toISOString().split('T')[0])
          .order('date', { ascending: true }),
        supabase.from('leads').select('*').eq('campaign_id', campaignId)
          .order('score', { ascending: false }).limit(100),
      ]);
      setFunnel(funnelRes.data);
      setMetrics(metricsRes.data || []);
      setLeads(leadsRes.data || []);
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    supabase.from('campaigns').select('*').eq('status', 'active').then(({ data }) => {
      setCampaigns(data || []);
      if (data?.length) {
        setSelectedCampaign(data[0]);
        fetchData(data[0].id);
      }
    });
  }, []);

  const triggerPipeline = async (type) => {
    if (!selectedCampaign) return;
    setTriggering(type);
    try {
      await fetch(`${API}/run/${type}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ campaign_id: selectedCampaign.id }),
      });
      setTimeout(() => fetchData(selectedCampaign.id), 3000);
    } catch (err) {
      console.error(err);
    } finally {
      setTimeout(() => setTriggering(null), 2000);
    }
  };

  const funnelSteps = funnel ? [
    { label: 'Scraped', value: funnel.total_leads, color: '#6366f1' },
    { label: 'Requests sent', value: funnel.connections_sent, color: '#3b82f6' },
    { label: 'Connected', value: funnel.connected, color: '#06b6d4' },
    { label: 'Messaged', value: funnel.messaged, color: '#8b5cf6' },
    { label: 'Replied', value: funnel.replied, color: '#f59e0b' },
    { label: 'Interested', value: funnel.interested, color: '#10b981' },
    { label: 'Booked', value: funnel.booked, color: '#059669' },
  ] : [];

  return (
    <div className="min-h-screen bg-gray-50 font-sans">
      {/* Header */}
      <header className="bg-white border-b border-gray-100 px-6 py-4 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 bg-gray-900 rounded-lg flex items-center justify-center text-white text-xs font-bold">C</div>
          <div>
            <h1 className="text-sm font-semibold text-gray-900">Cursus AI</h1>
            <p className="text-xs text-gray-400">LinkedIn Automation</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {/* Campaign selector */}
          <select
            className="text-sm border border-gray-200 rounded-lg px-3 py-1.5 text-gray-700"
            value={selectedCampaign?.id || ''}
            onChange={e => {
              const c = campaigns.find(c => c.id === e.target.value);
              setSelectedCampaign(c);
              if (c) fetchData(c.id);
            }}
          >
            {campaigns.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <button onClick={() => selectedCampaign && fetchData(selectedCampaign.id)}
            className="p-1.5 text-gray-400 hover:text-gray-600 rounded-lg hover:bg-gray-100">
            <RefreshCw size={15} />
          </button>
        </div>
      </header>

      <div className="max-w-7xl mx-auto px-6 py-6">

        {/* Pipeline trigger buttons */}
        <div className="flex gap-2 mb-6">
          {[
            { key: 'scrape', label: 'Run scrape' },
            { key: 'connect', label: 'Send connections' },
            { key: 'followup', label: 'Send follow-ups' },
            { key: 'replies', label: 'Check replies' },
          ].map(({ key, label }) => (
            <button key={key} onClick={() => triggerPipeline(key)}
              disabled={!!triggering}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-gray-200 rounded-lg
                text-gray-600 hover:bg-gray-50 disabled:opacity-40 bg-white transition-colors">
              {triggering === key ? <RefreshCw size={12} className="animate-spin" /> : <Play size={12} />}
              {triggering === key ? 'Running...' : label}
            </button>
          ))}
        </div>

        {/* Tabs */}
        <div className="flex gap-1 mb-6 border-b border-gray-100">
          {['overview', 'funnel', 'leads', 'messages'].map(tab => (
            <button key={tab} onClick={() => setActiveTab(tab)}
              className={`px-4 py-2 text-sm capitalize transition-colors
                ${activeTab === tab ? 'text-gray-900 border-b-2 border-gray-900 font-medium' : 'text-gray-400 hover:text-gray-600'}`}>
              {tab}
            </button>
          ))}
        </div>

        {loading ? (
          <div className="text-center py-20 text-gray-400 text-sm">Loading...</div>
        ) : (
          <>
            {/* OVERVIEW TAB */}
            {activeTab === 'overview' && (
              <div className="space-y-6">
                <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                  <MetricCard label="Total leads" value={funnel?.total_leads} icon={Users} color="blue" />
                  <MetricCard label="Acceptance rate" value={funnel?.acceptance_rate ? `${funnel.acceptance_rate}%` : '—'} icon={Send} color="teal" />
                  <MetricCard label="Reply rate" value={funnel?.reply_rate ? `${funnel.reply_rate}%` : '—'} icon={MessageSquare} color="purple" />
                  <MetricCard label="Meetings booked" value={funnel?.booked} icon={Calendar} color="green" />
                </div>

                {/* Daily trend chart */}
                <div className="bg-white rounded-xl border border-gray-100 p-5">
                  <h3 className="text-sm font-medium text-gray-700 mb-4">Daily activity (last 30 days)</h3>
                  <ResponsiveContainer width="100%" height={220}>
                    <LineChart data={metrics}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
                      <XAxis dataKey="date" tick={{ fontSize: 11 }}
                        tickFormatter={v => format(parseISO(v), 'dd MMM')} />
                      <YAxis tick={{ fontSize: 11 }} />
                      <Tooltip labelFormatter={v => format(parseISO(v), 'dd MMM yyyy')} />
                      <Line type="monotone" dataKey="connections_sent" stroke="#6366f1" strokeWidth={2} dot={false} name="Connections" />
                      <Line type="monotone" dataKey="replies_received" stroke="#10b981" strokeWidth={2} dot={false} name="Replies" />
                      <Line type="monotone" dataKey="meetings_booked" stroke="#f59e0b" strokeWidth={2} dot={false} name="Booked" />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </div>
            )}

            {/* FUNNEL TAB */}
            {activeTab === 'funnel' && (
              <div className="bg-white rounded-xl border border-gray-100 p-6">
                <h3 className="text-sm font-medium text-gray-700 mb-6">Conversion funnel</h3>
                <div className="space-y-3">
                  {funnelSteps.map((step, i) => {
                    const pct = funnelSteps[0]?.value
                      ? Math.round((step.value / funnelSteps[0].value) * 100)
                      : 0;
                    return (
                      <div key={i} className="flex items-center gap-4">
                        <div className="w-28 text-right text-sm text-gray-500">{step.label}</div>
                        <div className="flex-1 bg-gray-50 rounded-full h-7 overflow-hidden">
                          <div className="h-full rounded-full flex items-center pl-3"
                            style={{ width: `${Math.max(pct, 2)}%`, backgroundColor: step.color }}>
                            <span className="text-white text-xs font-medium whitespace-nowrap">
                              {step.value ?? 0}
                            </span>
                          </div>
                        </div>
                        <div className="w-12 text-sm text-gray-400">{pct}%</div>
                      </div>
                    );
                  })}
                </div>
                <div className="mt-6 grid grid-cols-3 gap-4">
                  <div className="text-center">
                    <p className="text-xl font-semibold text-gray-900">{funnel?.acceptance_rate ?? '—'}%</p>
                    <p className="text-xs text-gray-400">Acceptance rate</p>
                  </div>
                  <div className="text-center">
                    <p className="text-xl font-semibold text-gray-900">{funnel?.reply_rate ?? '—'}%</p>
                    <p className="text-xs text-gray-400">Reply rate</p>
                  </div>
                  <div className="text-center">
                    <p className="text-xl font-semibold text-gray-900">{funnel?.booking_rate ?? '—'}%</p>
                    <p className="text-xs text-gray-400">Booking rate</p>
                  </div>
                </div>
              </div>
            )}

            {/* LEADS TAB */}
            {activeTab === 'leads' && (
              <div className="bg-white rounded-xl border border-gray-100 overflow-hidden">
                <div className="px-5 py-4 border-b border-gray-50 flex items-center justify-between">
                  <h3 className="text-sm font-medium text-gray-700">Leads ({leads.length})</h3>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-gray-50">
                        {['Name', 'Title', 'Company', 'Score', 'Status', 'ICP'].map(h => (
                          <th key={h} className="text-left px-4 py-3 text-xs text-gray-400 font-medium">{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-50">
                      {leads.map(lead => (
                        <tr key={lead.id} className="hover:bg-gray-50 transition-colors">
                          <td className="px-4 py-3">
                            <a href={lead.linkedin_url} target="_blank" rel="noreferrer"
                              className="text-blue-600 hover:underline font-medium text-xs">
                              {lead.full_name}
                            </a>
                          </td>
                          <td className="px-4 py-3 text-xs text-gray-500 max-w-xs truncate">{lead.current_title}</td>
                          <td className="px-4 py-3 text-xs text-gray-500">{lead.current_company}</td>
                          <td className="px-4 py-3">
                            <div className="flex items-center gap-1.5">
                              <div className="w-16 bg-gray-100 rounded-full h-1.5">
                                <div className="h-1.5 rounded-full bg-indigo-500"
                                  style={{ width: `${lead.score}%` }} />
                              </div>
                              <span className="text-xs text-gray-500">{lead.score}</span>
                            </div>
                          </td>
                          <td className="px-4 py-3"><StatusBadge status={lead.status} /></td>
                          <td className="px-4 py-3 text-xs text-gray-400">
                            {lead.score_reasons?.icp_fit || '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* MESSAGES TAB */}
            {activeTab === 'messages' && (
              <div className="bg-white rounded-xl border border-gray-100 p-5">
                <h3 className="text-sm font-medium text-gray-700 mb-4">Reply classifications (last 50)</h3>
                <MessagesView campaignId={selectedCampaign?.id} />
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function MessagesView({ campaignId }) {
  const [messages, setMessages] = useState([]);

  useEffect(() => {
    if (!campaignId) return;
    supabase.from('messages').select('*, leads(full_name, current_title, current_company)')
      .eq('campaign_id', campaignId)
      .eq('direction', 'inbound')
      .order('created_at', { ascending: false })
      .limit(50)
      .then(({ data }) => setMessages(data || []));
  }, [campaignId]);

  const CLASS_COLORS = {
    interested: 'bg-green-50 border-green-200 text-green-700',
    not_now: 'bg-amber-50 border-amber-200 text-amber-700',
    not_interested: 'bg-red-50 border-red-200 text-red-700',
    question: 'bg-blue-50 border-blue-200 text-blue-700',
    other: 'bg-gray-50 border-gray-200 text-gray-600',
  };

  if (!messages.length) return <p className="text-sm text-gray-400">No replies yet.</p>;

  return (
    <div className="space-y-3">
      {messages.map(m => (
        <div key={m.id} className={`border rounded-lg p-4 ${CLASS_COLORS[m.reply_classification] || CLASS_COLORS.other}`}>
          <div className="flex items-start justify-between gap-3 mb-1">
            <div>
              <span className="font-medium text-sm">{m.leads?.full_name}</span>
              <span className="text-xs opacity-70 ml-2">{m.leads?.current_title} · {m.leads?.current_company}</span>
            </div>
            <span className="text-xs font-medium capitalize shrink-0">
              {m.reply_classification?.replace(/_/g, ' ')} ({Math.round((m.classification_confidence || 0) * 100)}%)
            </span>
          </div>
          <p className="text-sm opacity-80 mb-1">"{m.content}"</p>
          {m.classification_reasoning && (
            <p className="text-xs opacity-60">→ {m.classification_reasoning}</p>
          )}
        </div>
      ))}
    </div>
  );
}
