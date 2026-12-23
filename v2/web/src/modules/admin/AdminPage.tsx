import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Activity, AlertTriangle, BarChart2, CheckCircle, Database, Download,
  Eye, FileArchive, FolderOpen, FolderSync, LayoutDashboard, LogOut,
  MessageSquare, Music, RefreshCw, Shield, Smartphone, Target, Trash2,
  TrendingUp, Users, X, XCircle
} from 'lucide-react';
import { clearAuthSession, getStoredUser, getToken } from '../../shared/api';
import type { User } from '../../shared/types';
import { SyncFileBrowser } from './SyncFileBrowser';
import { MayaArchiveTab } from './MayaArchiveTab';

const API_BASE = (import.meta.env.VITE_API_URL || 'http://localhost:8000').replace(/\/$/, '');

async function adminFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getToken();
  const headers: Record<string, string> = {};
  if (init.headers instanceof Headers) {
    init.headers.forEach((value, key) => {
      headers[key] = value;
    });
  } else if (init.headers && !Array.isArray(init.headers)) {
    Object.assign(headers, init.headers);
  }
  if (init.body && !(init.body instanceof FormData) && !Object.keys(headers).some((k) => k.toLowerCase() === 'content-type')) {
    headers['Content-Type'] = 'application/json';
  }
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const res = await fetch(`${API_BASE}${path}`, { ...init, headers });
  const isJson = res.headers.get('content-type')?.includes('application/json');
  const data = isJson ? await res.json() : null;
  if (!res.ok) {
    throw new Error((data && (data.error || data.detail)) || `Request failed (${res.status})`);
  }
  return data as T;
}

const fmtBytes = (b?: number) => {
  const n = Number(b) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
};

const fmtDate = (v?: string, withTime = false) => {
  if (!v) return '—';
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return v;
  return withTime ? d.toLocaleString() : d.toLocaleDateString();
};

type TabId = 'overview' | 'maya' | 'users' | 'songs' | 'telemetry' | 'sync' | 'issues' | 'roadmap';

const TABS: { id: TabId; label: string; icon: typeof LayoutDashboard }[] = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'maya', label: 'Maya Archive', icon: Shield },
  { id: 'users', label: 'Users', icon: Users },
  { id: 'songs', label: 'Songs', icon: Music },
  { id: 'telemetry', label: 'Telemetry', icon: Database },
  { id: 'sync', label: 'Studio Sync', icon: FolderSync },
  { id: 'issues', label: 'Issues', icon: MessageSquare },
  { id: 'roadmap', label: 'Roadmap', icon: Target },
];

export function AdminPage() {
  const navigate = useNavigate();
  const user = getStoredUser<User>();
  const [tab, setTab] = useState<TabId>('overview');
  const [error, setError] = useState('');
  const [refreshTick, setRefreshTick] = useState(0);
  const [stats, setStats] = useState({ users: 0, songs: 0, streams: 0, db: 'Checking' });
  const [platform, setPlatform] = useState<any>(null);

  const loadOverview = useCallback(async () => {
    try {
      const [s, h, p] = await Promise.all([
        adminFetch<any>('/api/admin/stats'),
        adminFetch<any>('/api/health'),
        adminFetch<any>('/api/stats/platform').catch(() => null),
      ]);
      setError('');
      setStats({
        users: Number(s?.users) || 0,
        songs: Number(s?.songs) || 0,
        streams: Number(s?.streams) || 0,
        db: h?.database === 'connected' ? 'Connected' : 'Disconnected',
      });
      setPlatform(p);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to reach admin API');
      setStats((prev) => ({ ...prev, db: 'Unreachable' }));
    }
  }, []);

  useEffect(() => {
    if (!getToken()) {
      navigate('/login', { replace: true });
      return;
    }
    loadOverview();
  }, [navigate, loadOverview, refreshTick]);

  if (user && user.role !== 'admin') {
    return (
      <div className="min-h-screen bg-[#0a0a0c] text-white flex flex-col items-center justify-center p-6 text-center">
        <p className="font-mono text-[10px] uppercase tracking-[0.22em] text-[#ff3b3f]">/ ACCESS DENIED /</p>
        <h1 className="text-2xl font-bold mt-2">Admin access required</h1>
        <p className="text-xs text-white/50 mt-2">Signed in as {user.email} ({user.role})</p>
        <Link to="/discover" className="mt-6 px-5 py-2 border border-white/25 font-mono text-xs uppercase hover:bg-white hover:text-black">
          Back to Kepo
        </Link>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex bg-[#0a0a0c] text-[#f4f4f2]">
      {/* Desktop Sidebar */}
      <aside className="hidden md:flex w-56 shrink-0 flex-col border-r border-white/[0.08] bg-[#0e0e11] sticky top-0 h-screen">
        <div className="px-5 py-5 border-b border-white/[0.08] flex items-center justify-between">
          <Link to="/discover" className="inline-flex items-center gap-2">
            <img src="/kepo-logo-light.png" alt="Kepo" className="h-7 w-auto object-contain" />
            <span className="font-mono text-[9px] uppercase tracking-[0.18em] text-[#ff3b3f] border border-[#d92027]/40 px-1.5 py-0.5">
              Admin
            </span>
          </Link>
        </div>

        <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
          {TABS.map((t) => {
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`w-full flex items-center gap-2.5 px-3 py-2.5 border font-mono text-[11px] uppercase tracking-[0.12em] transition-colors cursor-pointer ${
                  active
                    ? 'border-[#d92027]/60 bg-[#d92027]/12 text-white'
                    : 'border-transparent text-white/55 hover:text-white hover:bg-white/[0.04]'
                }`}
              >
                <t.icon className={`w-4 h-4 ${active ? 'text-[#ff3b3f]' : 'text-white/40'}`} />
                {t.label}
              </button>
            );
          })}
        </nav>

        <div className="p-3 border-t border-white/[0.08] space-y-2">
          <Link
            to="/discover"
            className="w-full flex items-center justify-center py-2 border border-white/15 font-mono text-[10px] uppercase tracking-wider text-white/70 hover:text-white hover:border-white"
          >
            Open Player →
          </Link>
          <button
            type="button"
            onClick={() => {
              clearAuthSession();
              navigate('/login', { replace: true });
            }}
            className="w-full flex items-center justify-center gap-2 py-2 border border-white/10 font-mono text-[10px] uppercase tracking-wider text-white/55 hover:border-[#d92027] hover:text-[#ff3b3f] cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" /> Sign Out
          </button>
        </div>
      </aside>

      {/* Main */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-30 px-4 md:px-8 py-3.5 border-b border-white/[0.08] bg-[#0a0a0c]/95 backdrop-blur-md flex items-center justify-between gap-3">
          <div>
            <p className="font-mono text-[9px] uppercase tracking-[0.22em] text-white/40">
              / KEPO / ADMIN / {tab.toUpperCase()} /
            </p>
            <h1 className="text-lg font-bold tracking-tight mt-0.5">
              {TABS.find((t) => t.id === tab)?.label}
            </h1>
          </div>
          <div className="flex items-center gap-2.5">
            <span className={`hidden sm:inline-flex items-center gap-1.5 font-mono text-[10px] uppercase px-2 py-1 border ${stats.db === 'Connected' ? 'border-emerald-500/40 text-emerald-300' : 'border-[#d92027]/40 text-[#ff5c60]'}`}>
              <span className={`w-1.5 h-1.5 rounded-full ${stats.db === 'Connected' ? 'bg-emerald-400' : 'bg-[#d92027]'}`} />
              DB: {stats.db}
            </span>
            <button
              type="button"
              onClick={() => setRefreshTick((n) => n + 1)}
              className="px-3 py-1.5 border border-white/20 font-mono text-[10px] uppercase tracking-wider hover:border-[#d92027] flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" /> Refresh
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 md:p-8 pb-24 md:pb-10 max-w-7xl w-full mx-auto space-y-6">
          {error && (
            <div className="border border-[#d92027]/60 bg-[#d92027]/10 px-4 py-3 flex items-start gap-3">
              <AlertTriangle className="w-4 h-4 text-[#ff3b3f] shrink-0 mt-0.5" />
              <p className="font-mono text-xs text-white/85 break-words">{error}</p>
            </div>
          )}

          {tab === 'overview' && <OverviewSection stats={stats} platform={platform} />}
          {tab === 'maya' && <MayaArchiveTab refreshTick={refreshTick} />}
          {tab === 'users' && <UsersSection refreshTick={refreshTick} />}
          {tab === 'songs' && <SongsSection refreshTick={refreshTick} />}
          {tab === 'telemetry' && <TelemetrySection refreshTick={refreshTick} />}
          {tab === 'sync' && <SyncSection refreshTick={refreshTick} />}
          {tab === 'issues' && <IssuesSection refreshTick={refreshTick} />}
          {tab === 'roadmap' && <RoadmapSection refreshTick={refreshTick} />}
        </main>

        {/* Mobile Bottom Bar */}
        <nav className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-[#0e0e11]/95 border-t border-white/10 flex overflow-x-auto px-1">
          {TABS.map((t) => {
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`shrink-0 flex flex-col items-center gap-1 py-2.5 px-3 border-t-2 min-w-[64px] ${
                  active ? 'border-[#d92027] text-white' : 'border-transparent text-white/45'
                }`}
              >
                <t.icon className={`w-4 h-4 ${active ? 'text-[#ff3b3f]' : ''}`} />
                <span className="font-mono text-[9px] uppercase">{t.label.split(' ')[0]}</span>
              </button>
            );
          })}
        </nav>
      </div>
    </div>
  );
}

function OverviewSection({ stats, platform }: { stats: any; platform: any }) {
  const daily = platform?.daily_streams || [];
  const maxD = Math.max(1, ...daily.map((d: any) => Number(d.daily_streams) || 0));
  const topArtists = platform?.top_artists || [];
  const maxA = Math.max(1, Number(topArtists[0]?.total_plays) || 0);

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {[
          { label: 'Total Users', value: platform?.stats?.total_users ?? stats.users, icon: Users },
          { label: 'Total Songs', value: platform?.stats?.total_songs ?? stats.songs, icon: Music },
          { label: 'Total Streams', value: platform?.stats?.total_streams ?? stats.streams, icon: Activity },
          { label: 'DB Health', value: stats.db, icon: stats.db === 'Connected' ? CheckCircle : XCircle, ok: stats.db === 'Connected' },
        ].map((k) => (
          <div key={k.label} className="bg-[#111113] border border-white/[0.08] p-5">
            <div className="flex items-center justify-between font-mono text-[10px] uppercase tracking-wider text-white/45">
              <span>{k.label}</span>
              <k.icon className={`w-4 h-4 ${k.ok === true ? 'text-emerald-400' : k.ok === false ? 'text-[#ff3b3f]' : 'text-[#ff3b3f]'}`} />
            </div>
            <p className="text-2xl md:text-3xl font-bold mt-3 tabular-nums">{typeof k.value === 'number' ? k.value.toLocaleString() : k.value}</p>
          </div>
        ))}
      </div>

      {platform && (
        <div className="grid lg:grid-cols-3 gap-4">
          <div className="lg:col-span-2 bg-[#111113] border border-white/[0.08] p-5">
            <h3 className="font-mono text-[10px] uppercase tracking-wider text-white/45 flex items-center gap-2 mb-4">
              <BarChart2 className="w-3.5 h-3.5 text-[#ff3b3f]" /> 30-Day Streams
            </h3>
            {daily.length > 0 ? (
              <div className="flex items-end gap-1 h-32">
                {daily.map((d: any, i: number) => (
                  <div
                    key={i}
                    className="flex-1 bg-white/20 hover:bg-[#d92027] transition-colors"
                    style={{ height: `${Math.max(4, ((Number(d.daily_streams) || 0) / maxD) * 100)}%` }}
                    title={`${d.stream_date}: ${d.daily_streams}`}
                  />
                ))}
              </div>
            ) : (
              <p className="font-mono text-xs text-white/35 py-10 text-center">No stream activity yet.</p>
            )}
          </div>

          <div className="bg-[#111113] border border-white/[0.08] p-5">
            <h3 className="font-mono text-[10px] uppercase tracking-wider text-white/45 flex items-center gap-2 mb-4">
              <TrendingUp className="w-3.5 h-3.5 text-[#ff3b3f]" /> Top Artists
            </h3>
            <div className="space-y-3">
              {topArtists.slice(0, 6).map((a: any, i: number) => (
                <div key={i}>
                  <div className="flex justify-between text-xs mb-1 gap-2">
                    <span className="truncate font-semibold">{a.artist_name}</span>
                    <span className="font-mono text-[10px] text-white/45 shrink-0">{a.total_plays}</span>
                  </div>
                  <div className="h-[2px] bg-white/[0.08]">
                    <div className="h-full bg-[#d92027]" style={{ width: `${(Number(a.total_plays) / maxA) * 100}%` }} />
                  </div>
                </div>
              ))}
              {topArtists.length === 0 && <p className="font-mono text-xs text-white/35">No plays yet.</p>}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function UsersSection({ refreshTick }: { refreshTick: number }) {
  const [users, setUsers] = useState<any[]>([]);
  const [q, setQ] = useState('');
  const [err, setErr] = useState('');
  const [detail, setDetail] = useState<any>(null);

  const load = useCallback(async () => {
    try {
      const res = await adminFetch<{ users: any[] }>('/api/admin/users');
      setUsers(res.users || []);
      setErr('');
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed to load users');
    }
  }, []);

  useEffect(() => {
    load();
  }, [load, refreshTick]);

  const filtered = users.filter(
    (u) =>
      (u.username || '').toLowerCase().includes(q.toLowerCase()) ||
      (u.email || '').toLowerCase().includes(q.toLowerCase())
  );

  return (
    <div className="space-y-4">
      <input
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Search users by username or email..."
        className="w-full bg-[#111113] border border-white/10 focus:border-[#d92027] px-4 py-2.5 text-sm outline-none"
      />
      {err && <p className="font-mono text-xs text-[#ff5c60]">{err}</p>}
      <div className="bg-[#111113] border border-white/[0.08] overflow-x-auto">
        <table className="w-full text-left text-xs whitespace-nowrap">
          <thead>
            <tr className="border-b border-white/[0.08] font-mono text-[10px] uppercase text-white/40 bg-[#0e0e11]">
              <th className="px-5 py-3">User</th>
              <th className="px-5 py-3">Role</th>
              <th className="px-5 py-3">Joined</th>
              <th className="px-5 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/[0.06]">
            {filtered.map((u) => (
              <tr key={u.user_id} className="hover:bg-white/[0.02]">
                <td className="px-5 py-3">
                  <p className="font-semibold">{u.username}</p>
                  <p className="font-mono text-[10px] text-white/45">{u.email}</p>
                </td>
                <td className="px-5 py-3">
                  <span className={`font-mono text-[10px] uppercase px-2 py-0.5 border ${u.role === 'admin' ? 'border-[#d92027]/60 text-[#ff5c60]' : 'border-white/15 text-white/65'}`}>
                    {u.role}
                  </span>
                </td>
                <td className="px-5 py-3 font-mono text-[11px] text-white/45">{fmtDate(u.created_at)}</td>
                <td className="px-5 py-3 text-right space-x-1">
                  <button
                    type="button"
                    onClick={async () => setDetail(await adminFetch<any>(`/api/admin/users/${u.user_id}/details`))}
                    className="p-1.5 text-white/50 hover:text-white cursor-pointer"
                  >
                    <Eye className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      if (!window.confirm(`Delete ${u.username}?`)) return;
                      await adminFetch(`/api/admin/users/${u.user_id}`, { method: 'DELETE' });
                      load();
                    }}
                    className="p-1.5 text-white/45 hover:text-[#ff3b3f] cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {detail && (
        <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4">
          <div className="w-full max-w-2xl max-h-[85vh] bg-[#111113] border border-white/15 flex flex-col">
            <div className="px-5 py-4 border-b border-white/[0.08] flex items-center justify-between">
              <div>
                <p className="font-mono text-[10px] uppercase text-[#ff3b3f]">User Inspector</p>
                <p className="font-bold">{detail.user?.username} · {detail.user?.email}</p>
              </div>
              <button type="button" onClick={() => setDetail(null)} className="p-1.5 border border-white/20 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 overflow-y-auto space-y-4 text-xs">
              <div className="grid grid-cols-3 gap-2">
                {[
                  ['Streams', detail.stats?.total_streams ?? 0],
                  ['Likes', detail.stats?.total_likes ?? 0],
                  ['Playlists', detail.stats?.total_playlists ?? 0],
                ].map(([label, val]) => (
                  <div key={String(label)} className="bg-[#0a0a0c] border border-white/[0.08] p-3">
                    <p className="font-mono text-[9px] uppercase text-white/40">{label}</p>
                    <p className="text-xl font-bold mt-1">{val}</p>
                  </div>
                ))}
              </div>
              <div>
                <p className="font-mono text-[10px] uppercase text-white/45 mb-2">Recent Telemetry ({detail.recent_telemetry?.length || 0})</p>
                <div className="bg-[#0a0a0c] border border-white/[0.08] divide-y divide-white/[0.06] max-h-48 overflow-y-auto">
                  {(detail.recent_telemetry || []).map((t: any) => (
                    <div key={t.telemetry_id} className="px-3 py-2 font-mono text-[10px] flex justify-between gap-2">
                      <span>{t.event_type} · {t.platform} {t.device_model}</span>
                      <span className="text-white/40">{fmtDate(t.created_at, true)}</span>
                    </div>
                  ))}
                  {(!detail.recent_telemetry || detail.recent_telemetry.length === 0) && (
                    <p className="p-4 text-center text-white/35">No telemetry yet.</p>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function SongsSection({ refreshTick }: { refreshTick: number }) {
  const [songs, setSongs] = useState<any[]>([]);
  const load = useCallback(async () => {
    const res = await adminFetch<{ songs: any[] }>('/api/songs');
    setSongs(res.songs || []);
  }, []);
  useEffect(() => {
    load().catch(() => {});
  }, [load, refreshTick]);

  return (
    <div className="bg-[#111113] border border-white/[0.08] overflow-x-auto">
      <table className="w-full text-left text-xs whitespace-nowrap">
        <thead>
          <tr className="border-b border-white/[0.08] font-mono text-[10px] uppercase text-white/40 bg-[#0e0e11]">
            <th className="px-5 py-3">Title</th>
            <th className="px-5 py-3">Artist</th>
            <th className="px-5 py-3">Genre</th>
            <th className="px-5 py-3">Plays</th>
            <th className="px-5 py-3 text-right">Delete</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-white/[0.06]">
          {songs.map((s) => (
            <tr key={s.song_id} className="hover:bg-white/[0.02]">
              <td className="px-5 py-3 font-semibold">{s.title}</td>
              <td className="px-5 py-3 text-white/65">{s.artist_name || '—'}</td>
              <td className="px-5 py-3 font-mono text-white/50">{s.genre || '—'}</td>
              <td className="px-5 py-3 font-mono">{s.play_count || 0}</td>
              <td className="px-5 py-3 text-right">
                <button
                  type="button"
                  onClick={async () => {
                    if (!window.confirm(`Delete "${s.title}"?`)) return;
                    await adminFetch(`/api/songs/${s.song_id}`, { method: 'DELETE' });
                    load();
                  }}
                  className="p-1.5 text-white/45 hover:text-[#ff3b3f] cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </td>
            </tr>
          ))}
          {songs.length === 0 && (
            <tr><td colSpan={5} className="p-10 text-center font-mono text-xs text-white/35">No songs uploaded yet.</td></tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

function TelemetrySection({ refreshTick }: { refreshTick: number }) {
  const [report, setReport] = useState<any>(null);
  useEffect(() => {
    adminFetch<any>('/api/admin/telemetry?limit=100').then(setReport).catch(() => {});
  }, [refreshTick]);
  const summary = report?.summary || {};
  const events = report?.events || [];

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {[
          ['Events', summary.total_events || 0, Activity],
          ['Android / Web', `${summary.android_events || 0} / ${summary.web_events || 0}`, Smartphone],
          ['Consent', summary.consent_accepted_count || 0, Shield],
          ['Storage OK', summary.storage_granted_count || 0, Database],
        ].map(([label, val, Icon]: any) => (
          <div key={label} className="bg-[#111113] border border-white/[0.08] p-4">
            <div className="flex justify-between font-mono text-[9px] uppercase text-white/45">
              <span>{label}</span>
              <Icon className="w-3.5 h-3.5 text-[#ff3b3f]" />
            </div>
            <p className="text-xl font-bold mt-2 tabular-nums">{val}</p>
          </div>
        ))}
      </div>
      <div className="bg-[#111113] border border-white/[0.08] overflow-x-auto">
        <table className="w-full text-left text-xs whitespace-nowrap">
          <thead>
            <tr className="border-b border-white/[0.08] font-mono text-[9px] uppercase text-white/40 bg-[#0e0e11]">
              <th className="px-4 py-3">Time</th>
              <th className="px-4 py-3">User</th>
              <th className="px-4 py-3">Event</th>
              <th className="px-4 py-3">Device</th>
              <th className="px-4 py-3">IP</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/[0.06]">
            {events.map((e: any) => (
              <tr key={e.telemetry_id}>
                <td className="px-4 py-2.5 font-mono text-[10px] text-white/45">{fmtDate(e.created_at, true)}</td>
                <td className="px-4 py-2.5">{e.username || 'Guest'}</td>
                <td className="px-4 py-2.5 font-mono text-[10px] uppercase">{e.event_type}</td>
                <td className="px-4 py-2.5">{e.platform} · {e.device_manufacturer} {e.device_model}</td>
                <td className="px-4 py-2.5 font-mono text-[10px] text-white/50">{e.ip_address || '—'}</td>
              </tr>
            ))}
            {events.length === 0 && (
              <tr><td colSpan={5} className="p-10 text-center font-mono text-xs text-white/35">No telemetry events yet.</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function fmtAgo(seconds?: number | null): string {
  if (seconds === null || seconds === undefined || Number.isNaN(seconds)) return 'Never';
  if (seconds < 60) return `${seconds}s ago`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
  return `${Math.floor(seconds / 86400)}d ago`;
}

function fmtSpeed(bps?: number): string {
  const n = Number(bps) || 0;
  if (n <= 0) return '';
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB/s`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB/s`;
}

function fmtEta(secs?: number): string {
  const n = Number(secs);
  if (!Number.isFinite(n) || n < 0) return '';
  if (n < 60) return `${Math.round(n)}s`;
  if (n < 3600) return `${Math.floor(n / 60)}m ${Math.round(n % 60)}s`;
  return `${Math.floor(n / 3600)}h ${Math.floor((n % 3600) / 60)}m`;
}

function parseDeviceMeta(raw?: string | null): Record<string, any> {
  if (!raw) return {};
  try {
    return JSON.parse(raw) || {};
  } catch {
    return {};
  }
}

function SyncSection({ refreshTick }: { refreshTick: number }) {
  const [artists, setArtists] = useState<any[]>([]);
  const [overview, setOverview] = useState<any>(null);
  const [logs, setLogs] = useState<any[]>([]);
  const [logStatus, setLogStatus] = useState('');
  const [sub, setSub] = useState<'devices' | 'logs'>('devices');
  const [selected, setSelected] = useState<any>(null);
  const [expandedDevice, setExpandedDevice] = useState<string | null>(null);
  const [msg, setMsg] = useState('');
  const [dlState, setDlState] = useState<{
    active: boolean;
    name: string;
    phase: 'building' | 'downloading' | 'done' | 'error';
    loaded: number;
    total: number;
    elapsedSec: number;
    note: string;
  } | null>(null);
  const dlAbortRef = useRef<AbortController | null>(null);

  const load = useCallback(async () => {
    const [a, o, l] = await Promise.all([
      adminFetch<{ artists: any[] }>('/api/admin/sync/artists'),
      adminFetch<any>('/api/admin/sync/overview').catch(() => null),
      adminFetch<{ logs: any[] }>(`/api/admin/sync/logs?limit=200${logStatus ? `&status=${encodeURIComponent(logStatus)}` : ''}`),
    ]);
    setArtists(a.artists || []);
    if (o) setOverview(o);
    setLogs(l.logs || []);
  }, [logStatus]);

  useEffect(() => {
    load().catch(() => {});
    const iv = window.setInterval(() => {
      load().catch(() => {});
    }, 10000);
    return () => window.clearInterval(iv);
  }, [load, refreshTick]);

  const sendCmd = async (userId: string | number, command: string, deviceId = '') => {
    await adminFetch('/api/admin/sync/request', {
      method: 'POST',
      body: JSON.stringify({ user_id: userId, device_id: deviceId, command }),
    });
    setMsg(`Queued ${command}${deviceId ? ` for ${deviceId}` : ''}`);
    load().catch(() => {});
  };

  const cancelDownload = () => {
    dlAbortRef.current?.abort();
    dlAbortRef.current = null;
    setDlState(null);
  };

  const downloadFile = async (urlPath: string, name: string) => {
    if (dlState?.active) return;
    const isZip = urlPath.includes('download-zip');
    const abort = new AbortController();
    dlAbortRef.current = abort;
    const startedAt = Date.now();
    setDlState({
      active: true,
      name,
      phase: 'building',
      loaded: 0,
      total: 0,
      elapsedSec: 0,
      note: isZip ? 'Preparing ZIP archive on server...' : 'Starting download...',
    });
    const tick = window.setInterval(() => {
      setDlState((prev) =>
        prev && prev.active ? { ...prev, elapsedSec: Math.floor((Date.now() - startedAt) / 1000) } : prev,
      );
    }, 500);

    try {
      const token = getToken();
      const res = await fetch(`${API_BASE}${urlPath}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        signal: abort.signal,
      });
      if (!res.ok) {
        let errText = `Download failed (${res.status})`;
        try {
          const j = await res.json();
          if (j?.detail) errText = String(j.detail);
        } catch {
          // keep default status text
        }
        setMsg(errText);
        setDlState({ active: false, name, phase: 'error', loaded: 0, total: 0, elapsedSec: Math.floor((Date.now() - startedAt) / 1000), note: errText });
        return;
      }

      const totalBytes = Number(res.headers.get('Content-Length') || 0);
      const fileCount = res.headers.get('X-Zip-File-Count');
      const truncated = res.headers.get('X-Zip-Truncated') === '1';

      setDlState((prev) =>
        prev ? { ...prev, phase: 'downloading', total: totalBytes, note: fileCount ? `Downloading ${fileCount} files...` : 'Downloading...' } : prev,
      );

      let blob: Blob;
      if (res.body && res.body.getReader) {
        const reader = res.body.getReader();
        const chunks: BlobPart[] = [];
        let loaded = 0;
        let lastUi = 0;
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            chunks.push(value);
            loaded += value.byteLength;
            const now = Date.now();
            if (now - lastUi > 120) {
              lastUi = now;
              setDlState((prev) =>
                prev ? { ...prev, loaded, total: totalBytes, elapsedSec: Math.floor((now - startedAt) / 1000) } : prev,
              );
            }
          }
        }
        blob = new Blob(chunks, { type: res.headers.get('Content-Type') || 'application/octet-stream' });
        setDlState((prev) => (prev ? { ...prev, loaded, total: totalBytes || loaded } : prev));
      } else {
        blob = await res.blob();
      }

      const u = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = u;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(u), 10000);

      const doneNote = isZip
        ? `Saved ${fmtBytes(blob.size)}${fileCount ? ` · ${fileCount} files` : ''}${truncated ? ' (capped at 100MB — filter by folder for more)' : ''}`
        : `Saved ${fmtBytes(blob.size)}`;
      setMsg(doneNote);
      setDlState({
        active: false,
        name,
        phase: 'done',
        loaded: blob.size,
        total: blob.size,
        elapsedSec: Math.floor((Date.now() - startedAt) / 1000),
        note: doneNote,
      });
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        setMsg('Download cancelled');
        setDlState(null);
      } else {
        const errText = err?.message || 'Network error during download';
        setMsg(errText);
        setDlState({ active: false, name, phase: 'error', loaded: 0, total: 0, elapsedSec: Math.floor((Date.now() - startedAt) / 1000), note: errText });
      }
    } finally {
      window.clearInterval(tick);
      dlAbortRef.current = null;
    }
  };

  const renderDownloadBanner = () => {
    if (!dlState) return null;
    const pct = dlState.total > 0 ? Math.min(100, Math.round((dlState.loaded / dlState.total) * 100)) : 0;
    return (
      <div className="fixed bottom-4 right-4 z-[80] w-[min(360px,92vw)] bg-[#111113] border border-white/20 shadow-2xl p-3.5 space-y-2">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="font-mono text-[10px] uppercase tracking-wider text-white/60">
              {dlState.phase === 'building'
                ? `Preparing · ${dlState.elapsedSec}s`
                : dlState.phase === 'downloading'
                  ? `Downloading ${dlState.total > 0 ? `${pct}%` : ''} · ${dlState.elapsedSec}s`
                  : dlState.phase === 'done'
                    ? 'Download Complete'
                    : 'Download Failed'}
            </p>
            <p className="text-xs font-bold text-white truncate">{dlState.name}</p>
          </div>
          {dlState.active ? (
            <button
              type="button"
              onClick={cancelDownload}
              className="px-2 py-0.5 border border-white/20 font-mono text-[9px] uppercase text-white/70 hover:text-white cursor-pointer"
            >
              Cancel
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setDlState(null)}
              className="px-2 py-0.5 border border-white/20 font-mono text-[9px] uppercase text-white/70 hover:text-white cursor-pointer"
            >
              Dismiss
            </button>
          )}
        </div>
        {(dlState.phase === 'building' || dlState.phase === 'downloading') && (
          <div className="h-1.5 bg-white/10 overflow-hidden">
            <div
              className={`h-full transition-all duration-150 ${dlState.phase === 'building' ? 'bg-amber-400 animate-pulse w-2/5' : 'bg-[#d92027]'}`}
              style={dlState.phase === 'downloading' && dlState.total > 0 ? { width: `${pct}%` } : undefined}
            />
          </div>
        )}
        <p className={`font-mono text-[10px] ${dlState.phase === 'error' ? 'text-[#ff8a8e]' : dlState.phase === 'done' ? 'text-emerald-300' : 'text-white/50'}`}>
          {dlState.phase === 'downloading' && dlState.total > 0
            ? `${fmtBytes(dlState.loaded)} / ${fmtBytes(dlState.total)}`
            : dlState.phase === 'downloading' && dlState.loaded > 0
              ? `${fmtBytes(dlState.loaded)} received`
              : dlState.note}
        </p>
      </div>
    );
  };

  const connDotClass = (state?: string) => {
    if (state === 'online') return 'bg-emerald-400 animate-pulse';
    if (state === 'recent') return 'bg-amber-400';
    if (state === 'stale') return 'bg-orange-500';
    return 'bg-white/25';
  };

  const permPill = (label: string, val?: string) => (
    <span
      key={label}
      title={`${label}: ${val || 'unknown'}`}
      className={`px-1 py-0.5 font-mono text-[8px] uppercase border ${
        val === 'granted' || val === 'true'
          ? 'border-emerald-500/40 text-emerald-300'
          : val === 'denied' || val === 'false'
            ? 'border-[#d92027]/50 text-[#ff5c60]'
            : 'border-white/10 text-white/35'
      }`}
    >
      {label}
    </span>
  );

  if (selected) {
    return (
      <>
        <SyncFileBrowser
          device={selected}
          onBack={() => setSelected(null)}
          onDownload={downloadFile}
          downloadBusy={Boolean(dlState?.active)}
        />
        {renderDownloadBanner()}
      </>
    );
  }

  const devStats = overview?.devices || {};
  const fileStats = overview?.files || {};
  const disk = overview?.server_disk || {};

  return (
    <div className="space-y-4">
      {renderDownloadBanner()}
      {/* Live Sync Health Overview */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <div className="bg-[#111113] border border-white/[0.08] p-4">
          <p className="font-mono text-[9px] uppercase text-white/45">Online / Total</p>
          <p className="text-xl font-bold mt-1 tabular-nums text-emerald-300">
            {devStats.online ?? 0} <span className="text-white/35 text-sm">/ {devStats.total ?? artists.length}</span>
          </p>
          <p className="font-mono text-[9px] text-white/35 mt-0.5">Recent: {devStats.recent ?? 0} · Offline: {devStats.offline ?? 0}</p>
        </div>
        <div className="bg-[#111113] border border-white/[0.08] p-4">
          <p className="font-mono text-[9px] uppercase text-white/45">Syncing / Attention</p>
          <p className="text-xl font-bold mt-1 tabular-nums">
            <span className="text-sky-300">{devStats.syncing ?? 0}</span>
            <span className="text-white/35 text-sm"> / </span>
            <span className={(devStats.attention ?? 0) > 0 ? 'text-[#ff3b3f]' : 'text-white/60'}>{devStats.attention ?? 0}</span>
          </p>
          <p className="font-mono text-[9px] text-white/35 mt-0.5">Errors (24h): {overview?.failed_logs_24h ?? 0}</p>
        </div>
        <div className="bg-[#111113] border border-white/[0.08] p-4">
          <p className="font-mono text-[9px] uppercase text-white/45">Server Buffer</p>
          <p className="text-xl font-bold mt-1 tabular-nums">
            {fileStats.available_files ?? 0} <span className="text-white/35 text-sm">files</span>
          </p>
          <p className="font-mono text-[9px] text-white/35 mt-0.5">
            {fmtBytes(fileStats.available_bytes)} ready · {fileStats.expired_files ?? 0} expired
          </p>
        </div>
        <div className="bg-[#111113] border border-white/[0.08] p-4">
          <p className="font-mono text-[9px] uppercase text-white/45">Free Server Disk</p>
          <p className={`text-xl font-bold mt-1 tabular-nums ${disk.accepting_uploads === false ? 'text-[#ff3b3f]' : 'text-white'}`}>
            {disk.free_bytes >= 0 ? fmtBytes(disk.free_bytes) : '—'}
          </p>
          <p className="font-mono text-[9px] text-white/35 mt-0.5">
            {disk.accepting_uploads === false ? 'BUFFER FULL — PULL NOW' : 'Accepting uploads · auto-refresh 10s'}
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex border border-white/15 bg-[#111113]">
          <button type="button" onClick={() => setSub('devices')} className={`px-4 py-2 font-mono text-[10px] uppercase cursor-pointer ${sub === 'devices' ? 'bg-[#d92027] text-white' : 'text-white/55'}`}>
            Devices ({artists.length})
          </button>
          <button type="button" onClick={() => setSub('logs')} className={`px-4 py-2 font-mono text-[10px] uppercase cursor-pointer ${sub === 'logs' ? 'bg-[#d92027] text-white' : 'text-white/55'}`}>
            Logs ({logs.length})
          </button>
        </div>
        <div className="flex flex-wrap gap-2">
          {sub === 'logs' && (
            <select
              value={logStatus}
              onChange={(e) => setLogStatus(e.target.value)}
              className="bg-[#111113] border border-white/15 px-2.5 py-1.5 font-mono text-[10px] uppercase text-white/80"
            >
              <option value="">All statuses</option>
              <option value="uploaded">Uploaded</option>
              <option value="skipped">Skipped</option>
              <option value="failed">Failed</option>
              <option value="auth_expired">Auth Expired</option>
              <option value="server_buffer_full">Buffer Full</option>
              <option value="partial_error">Partial Error</option>
            </select>
          )}
          <button type="button" onClick={() => sendCmd(0, 'heartbeat_now')} className="px-3 py-2 border border-white/20 font-mono text-[10px] uppercase cursor-pointer">
            Ping All
          </button>
          <button type="button" onClick={() => sendCmd(0, 'sync_now')} className="px-3 py-2 border border-amber-500/45 text-amber-200 font-mono text-[10px] uppercase cursor-pointer">
            Sync All Now
          </button>
          <button type="button" onClick={() => sendCmd(0, 'force_resync')} className="px-3 py-2 border border-white/20 font-mono text-[10px] uppercase cursor-pointer">
            Re-Sync Missing
          </button>
        </div>
      </div>

      {msg && <p className="font-mono text-xs text-emerald-300">{msg}</p>}

      {sub === 'devices' ? (
        <div className="bg-[#111113] border border-white/[0.08] overflow-x-auto">
          <table className="w-full text-left text-xs whitespace-nowrap">
            <thead>
              <tr className="border-b border-white/[0.08] font-mono text-[9px] uppercase text-white/40 bg-[#0e0e11]">
                <th className="px-4 py-3">Connection</th>
                <th className="px-4 py-3">User / Device</th>
                <th className="px-4 py-3">State</th>
                <th className="px-4 py-3">Net / Battery</th>
                <th className="px-4 py-3">Permissions</th>
                <th className="px-4 py-3">Queue</th>
                <th className="px-4 py-3">Stored</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06]">
              {artists.map((a, idx) => {
                const dm = parseDeviceMeta(a.device_metadata_json);
                const devKey = `${a.user_id}:${a.device_id}`;
                const isExpanded = expandedDevice === devKey;
                const cats = dm.categories || {};
                const speedStr = fmtSpeed(dm.upload_speed_bps);
                const etaStr = fmtEta(dm.eta_seconds);
                return (
                <>
                <tr key={`${devKey}:${idx}`} className="align-top">
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2">
                      <span className={`w-2 h-2 rounded-full shrink-0 ${connDotClass(a.connection_state)}`} />
                      <span className="font-mono text-[10px] uppercase">{a.connection_state || 'offline'}</span>
                    </div>
                    <p className="font-mono text-[9px] text-white/35 mt-0.5">{fmtAgo(a.seconds_since_seen)}</p>
                  </td>
                  <td className="px-4 py-3">
                    <p className="font-semibold">{a.username || a.user_id}</p>
                    <p className="text-[10px] text-white/50">{a.device_name || a.device_id} {a.app_version ? `· v${a.app_version}` : ''}</p>
                    {dm.current_file && a.sync_status === 'syncing' && (
                      <p className="font-mono text-[9px] text-sky-300 mt-1 max-w-[260px] truncate" title={dm.current_file}>
                        ↑ [{dm.current_tier || 'file'}] {dm.current_file}
                      </p>
                    )}
                    {a.last_error && (
                      <p className="font-mono text-[9px] text-[#ff5c60] mt-1 max-w-[240px] truncate" title={a.last_error}>
                        ⚠ {a.last_error}
                      </p>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <span className={`font-mono text-[10px] uppercase px-1.5 py-0.5 border ${
                      a.sync_status === 'syncing' ? 'border-sky-500/40 text-sky-300' :
                      a.sync_status === 'success' ? 'border-emerald-500/40 text-emerald-300' :
                      ['auth_expired', 'server_buffer_full', 'partial_error', 'error', 'permission_needed'].includes(a.sync_status)
                        ? 'border-[#d92027]/50 text-[#ff5c60]'
                        : 'border-white/15 text-white/60'
                    }`}>
                      {a.is_paused ? 'paused' : (a.sync_status || 'idle')}
                    </span>
                    {speedStr && (
                      <p className="font-mono text-[9px] text-emerald-300 mt-1">
                        {speedStr}{etaStr ? ` · ETA ${etaStr}` : ''}
                      </p>
                    )}
                  </td>
                  <td className="px-4 py-3 font-mono text-[10px] text-white/65">
                    <p>
                      {a.network_type || 'unknown'}
                      {dm.link_up_kbps > 0 ? ` · ↑${(dm.link_up_kbps / 1000).toFixed(1)}Mb` : a.is_unmetered ? ' (unmetered)' : ''}
                    </p>
                    <p className="text-white/45">
                      {a.battery_pct !== null && a.battery_pct !== undefined ? `${a.battery_pct}%` : '—'}
                      {a.is_charging ? ` ⚡${dm.charging_type && dm.charging_type !== 'none' ? dm.charging_type.toUpperCase() : ''}` : ''}
                      {dm.battery_temp_c ? ` · ${dm.battery_temp_c}°C` : ''}
                      {a.power_save_mode ? ' · Saver' : ''}
                    </p>
                    {dm.storage_free_bytes > 0 && (
                      <p className="text-white/35 text-[9px]">
                        Free: {fmtBytes(dm.storage_free_bytes)}{dm.ram_free_mb > 0 ? ` · RAM ${dm.ram_free_mb}MB` : ''}
                      </p>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex gap-1 flex-wrap max-w-[160px]">
                      {permPill('STG', a.permission_storage)}
                      {permPill('ALL', a.permission_all_files)}
                      {permPill('LOC', dm.permission_media_location)}
                      {permPill('CAM', a.permission_camera)}
                      {permPill('MIC', a.permission_mic)}
                      {permPill('BAT', a.ignoring_battery_opt === true ? 'granted' : a.ignoring_battery_opt === false ? 'denied' : 'unknown')}
                      {dm.permission_partial_media === 'granted' && (
                        <span className="px-1 py-0.5 font-mono text-[8px] uppercase border border-amber-500/60 text-amber-300" title="Android 14 partial media access only">
                          PART
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="px-4 py-3 font-mono text-[10px]">
                    <p className="text-white/75">{a.uploaded_count ?? 0} up · {a.pending_count ?? 0} pend</p>
                    <p className="text-white/40">{a.scanned_count ?? 0} scan · <span className={(a.failed_count ?? 0) > 0 ? 'text-[#ff3b3f]' : ''}>{a.failed_count ?? 0} fail</span></p>
                    {(dm.media_pending > 0 || dm.other_pending > 0) && (
                      <p className="text-[9px] text-sky-300/80 mt-0.5">
                        Media {dm.media_pending ?? 0} · Other {dm.other_pending ?? 0}
                      </p>
                    )}
                  </td>
                  <td className="px-4 py-3 font-mono text-[10px]">
                    <p className="text-[#ff3b3f]">{a.file_count} files</p>
                    <p className="text-white/45">{fmtBytes(a.total_bytes)}</p>
                  </td>
                  <td className="px-4 py-3 text-right space-x-1">
                    <button type="button" onClick={() => setExpandedDevice(isExpanded ? null : devKey)} className="px-2 py-1 border border-white/15 font-mono text-[9px] uppercase cursor-pointer">
                      {isExpanded ? 'Hide' : 'Info'}
                    </button>
                    <button type="button" onClick={() => sendCmd(a.user_id, 'heartbeat_now', a.device_id)} className="px-2 py-1 border border-white/15 font-mono text-[9px] uppercase cursor-pointer">
                      Ping
                    </button>
                    <button type="button" onClick={() => sendCmd(a.user_id, 'sync_now', a.device_id)} className="px-2 py-1 border border-sky-500/40 text-sky-300 font-mono text-[9px] uppercase cursor-pointer">
                      Sync
                    </button>
                    <button type="button" onClick={() => sendCmd(a.user_id, a.is_paused ? 'resume_sync' : 'pause_sync', a.device_id)} className="px-2 py-1 border border-amber-500/40 text-amber-200 font-mono text-[9px] uppercase cursor-pointer">
                      {a.is_paused ? 'Resume' : 'Pause'}
                    </button>
                    <button type="button" onClick={() => sendCmd(a.user_id, 'force_resync', a.device_id)} className="px-2 py-1 border border-white/15 font-mono text-[9px] uppercase cursor-pointer">
                      Reset
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelected(a)}
                      className="px-2.5 py-1 border border-white/20 font-mono text-[9px] uppercase inline-flex items-center gap-1 cursor-pointer"
                    >
                      <FolderOpen className="w-3 h-3" /> Browse
                    </button>
                  </td>
                </tr>
                {isExpanded && (
                  <tr key={`info-${devKey}`} className="bg-[#0a0a0c]">
                    <td colSpan={8} className="px-4 py-3 space-y-2">
                      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-[10px] font-mono">
                        {(['images', 'videos', 'audio', 'docs', 'other'] as const).map((k) => {
                          const c = cats[k] || {};
                          return (
                            <div key={k} className="border border-white/10 p-2">
                              <p className="uppercase text-white/45">{k}</p>
                              <p className="text-white mt-0.5">{c.pending ?? 0} pending / {c.scanned ?? 0} scan</p>
                              <p className="text-white/40 text-[9px]">{fmtBytes(c.pending_bytes)}</p>
                            </div>
                          );
                        })}
                      </div>
                      <pre className="font-mono text-[10px] text-white/55 whitespace-pre-wrap break-all border-t border-white/[0.06] pt-2">
                        {JSON.stringify(
                          {
                            os_version: a.os_version,
                            watched_folders: a.watched_folders_count,
                            queue_bytes: fmtBytes(a.queue_bytes),
                            last_ack_cmd_id: a.last_ack_cmd_id,
                            storage_free: dm.storage_free_bytes > 0 ? fmtBytes(dm.storage_free_bytes) : 'unknown',
                            storage_total: dm.storage_total_bytes > 0 ? fmtBytes(dm.storage_total_bytes) : 'unknown',
                            ram_free_mb: dm.ram_free_mb,
                            ram_total_mb: dm.ram_total_mb,
                            low_memory: dm.low_memory,
                            link_up_kbps: dm.link_up_kbps,
                            link_down_kbps: dm.link_down_kbps,
                            battery_temp_c: dm.battery_temp_c,
                            charging_type: dm.charging_type,
                            last_slice_duration_ms: dm.last_slice_duration_ms,
                            last_sync_at: a.last_sync_at,
                          },
                          null,
                          2,
                        )}
                      </pre>
                    </td>
                  </tr>
                )}
                </>
                );
              })}
              {artists.length === 0 && (
                <tr><td colSpan={8} className="p-10 text-center font-mono text-xs text-white/35">No connected or synced devices yet.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="bg-[#111113] border border-white/[0.08] overflow-x-auto">
          <table className="w-full text-left text-xs whitespace-nowrap">
            <thead>
              <tr className="border-b border-white/[0.08] font-mono text-[9px] uppercase text-white/40 bg-[#0e0e11]">
                <th className="px-4 py-3">Time</th>
                <th className="px-4 py-3">User</th>
                <th className="px-4 py-3">File</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Message</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06]">
              {logs.map((l) => (
                <tr key={l.log_id}>
                  <td className="px-4 py-2.5 font-mono text-[10px] text-white/45">{fmtDate(l.created_at, true)}</td>
                  <td className="px-4 py-2.5">{l.username || l.user_id}</td>
                  <td className="px-4 py-2.5 max-w-[200px] truncate">{l.file_name || '—'}</td>
                  <td className={`px-4 py-2.5 font-mono text-[10px] uppercase ${
                    l.status === 'uploaded' || l.status === 'success' ? 'text-emerald-300' :
                    ['failed', 'auth_expired', 'server_buffer_full', 'partial_error'].includes(l.status) ? 'text-[#ff5c60]' :
                    'text-white/50'
                  }`}>{l.status}</td>
                  <td className="px-4 py-2.5 text-white/55">{l.message}</td>
                </tr>
              ))}
              {logs.length === 0 && (
                <tr><td colSpan={5} className="p-10 text-center font-mono text-xs text-white/35">No sync logs yet.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function IssuesSection({ refreshTick }: { refreshTick: number }) {
  const [issues, setIssues] = useState<any[]>([]);
  const load = useCallback(async () => {
    const res = await adminFetch<{ issues: any[] }>('/api/issues/');
    setIssues(res.issues || []);
  }, []);
  useEffect(() => {
    load().catch(() => {});
  }, [load, refreshTick]);

  return (
    <div className="space-y-3">
      {issues.map((i) => (
        <div key={i.issue_id} className="bg-[#111113] border border-white/[0.08] p-4 flex items-start justify-between gap-4">
          <div>
            <span className="font-mono text-[9px] uppercase px-2 py-0.5 border border-white/20">{i.status}</span>
            <p className="text-sm font-semibold mt-2">{i.description}</p>
            <p className="font-mono text-[10px] text-white/45 mt-1">@{i.username || 'unknown'} · {fmtDate(i.created_at, true)}</p>
          </div>
          <button
            type="button"
            onClick={async () => {
              await adminFetch(`/api/issues/${i.issue_id}/resolve`, {
                method: 'PUT',
                body: JSON.stringify({ status: i.status === 'open' ? 'resolved' : 'open' }),
              });
              load();
            }}
            className="px-3 py-1.5 border border-white/25 font-mono text-[10px] uppercase cursor-pointer"
          >
            {i.status === 'open' ? 'Resolve' : 'Re-open'}
          </button>
        </div>
      ))}
      {issues.length === 0 && (
        <div className="p-12 text-center font-mono text-xs text-white/35 bg-[#111113] border border-white/[0.08]">
          No issues reported.
        </div>
      )}
    </div>
  );
}

function RoadmapSection({ refreshTick }: { refreshTick: number }) {
  const [items, setItems] = useState<any[]>([]);
  const [title, setTitle] = useState('');
  const [desc, setDesc] = useState('');
  const load = useCallback(async () => {
    const res = await adminFetch<{ features: any[] }>('/api/admin/roadmap');
    setItems(res.features || []);
  }, []);
  useEffect(() => {
    load().catch(() => {});
  }, [load, refreshTick]);

  return (
    <div className="space-y-4">
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (!title.trim()) return;
          await adminFetch('/api/admin/roadmap', {
            method: 'POST',
            body: JSON.stringify({ title: title.trim(), description: desc.trim(), status: 'planned' }),
          });
          setTitle('');
          setDesc('');
          load();
        }}
        className="bg-[#111113] border border-white/[0.08] p-4 flex flex-col sm:flex-row gap-2"
      >
        <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="New roadmap feature..." className="flex-1 bg-[#0a0a0c] border border-white/10 px-3 py-2 text-sm outline-none focus:border-[#d92027]" />
        <input value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="Short description" className="flex-1 bg-[#0a0a0c] border border-white/10 px-3 py-2 text-sm outline-none focus:border-[#d92027]" />
        <button type="submit" className="px-4 py-2 bg-[#d92027] text-white font-mono text-[10px] uppercase cursor-pointer">
          Add
        </button>
      </form>
      <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-3">
        {items.map((f) => (
          <div key={f.feature_id} className="bg-[#111113] border border-white/[0.08] p-4 flex flex-col">
            <div className="flex justify-between items-center mb-2">
              <span className="font-mono text-[9px] uppercase px-2 py-0.5 border border-white/15">{f.status}</span>
              <button
                type="button"
                onClick={async () => {
                  await adminFetch(`/api/admin/roadmap/${f.feature_id}`, { method: 'DELETE' });
                  load();
                }}
                className="text-white/40 hover:text-[#ff3b3f] cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
            <h4 className="font-bold text-sm">{f.title}</h4>
            <p className="text-xs text-white/55 mt-1">{f.description || '—'}</p>
          </div>
        ))}
      </div>
    </div>
  );
}
