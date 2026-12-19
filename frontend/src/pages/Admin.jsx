import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Users, Music as MusicIcon, Activity, Trash2, Upload, Plus,
  TrendingUp, BarChart2, CheckCircle, XCircle, LayoutDashboard,
  Image as ImageIcon, Edit, X, Save, LogOut,
  MessageSquare, AlertCircle, Check, Target, PlusCircle, PenLine,
  Database, Eye, FolderSync, RefreshCw, AlertTriangle
} from 'lucide-react';
import api, { resolveUrl } from '../api';
import WaveLogo from '../components/Logo';
import { TelemetryTab, UserDetailModal } from '../components/admin/TelemetryPanel';
import StudioSyncPanel from '../components/admin/StudioSyncPanel';
import { clearNativeAuthBackup } from '../utils/folderSync';

const safeGetUser = () => {
  try {
    const raw = localStorage.getItem('user');
    return raw ? JSON.parse(raw) || {} : {};
  } catch {
    return {};
  }
};

const formatDuration = (secs) => {
  const s = Number(secs);
  if (!Number.isFinite(s) || s < 0) return '0:00';
  const m = Math.floor(s / 60);
  const rem = Math.floor(s % 60);
  return `${m}:${String(rem).padStart(2, '0')}`;
};

const formatDate = (val, withTime = false) => {
  if (!val) return '—';
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return String(val);
  return withTime ? d.toLocaleString() : d.toLocaleDateString();
};

const FilePreviewImg = ({ file, fallbackUrl, className, alt = '' }) => {
  const objectUrl = useMemo(() => (file ? URL.createObjectURL(file) : ''), [file]);

  useEffect(() => {
    if (!objectUrl) return undefined;
    return () => URL.revokeObjectURL(objectUrl);
  }, [objectUrl]);

  const src = objectUrl || (fallbackUrl ? resolveUrl(fallbackUrl) : '');
  if (!src) return null;
  return <img src={src} className={className} alt={alt} />;
};

class AdminErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }
  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }
  componentDidCatch(error, errorInfo) {
    console.error('Admin ErrorBoundary caught an error', error, errorInfo);
  }
  render() {
    if (this.state.hasError) {
      return (
        <div className="p-6 bg-[#111113] border border-[#d92027]/40 text-white">
          <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-[#ff3b3f]">/ RENDER FAULT /</p>
          <h2 className="text-xl font-bold mt-1 mb-3">Panel failed to render</h2>
          <p className="font-mono text-xs text-white/70 whitespace-pre-wrap break-words">
            {String(this.state.error || 'Unknown error')}
          </p>
          <button
            type="button"
            onClick={() => this.setState({ hasError: false, error: null })}
            className="mt-4 px-4 py-2 border border-white/25 font-mono text-xs uppercase tracking-wider hover:bg-white hover:text-black transition-colors cursor-pointer"
          >
            Retry Panel
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

const NAV_TABS = [
  { id: 'overview', icon: LayoutDashboard, label: 'Overview', short: 'Overview' },
  { id: 'songs', icon: MusicIcon, label: 'Manage Songs', short: 'Songs' },
  { id: 'upload', icon: Upload, label: 'Upload Tracks', short: 'Upload' },
  { id: 'users', icon: Users, label: 'Manage Users', short: 'Users' },
  { id: 'telemetry', icon: Database, label: 'Data & Telemetry', short: 'Data' },
  { id: 'sync', icon: FolderSync, label: 'Studio Sync', short: 'Sync' },
  { id: 'issues', icon: MessageSquare, label: 'User Issues', short: 'Issues' },
  { id: 'roadmap', icon: Target, label: 'Roadmap', short: 'Roadmap' },
];

const Admin = () => {
  const navigate = useNavigate();
  const [activeTab, setActiveTab] = useState('overview');
  const [stats, setStats] = useState({
    users: 0,
    songs: 0,
    activeStreams: 0,
    health: 'Unknown',
    db_status: 'Checking',
  });
  const [platformStats, setPlatformStats] = useState(null);
  const [apiError, setApiError] = useState('');
  const [refreshing, setRefreshing] = useState(false);

  const currentUser = safeGetUser();
  const token = localStorage.getItem('token') || '';

  const fetchAdminData = useCallback(async () => {
    setRefreshing(true);
    try {
      const [statsRes, healthRes, platformRes] = await Promise.all([
        api.get('/api/admin/stats'),
        api.get('/api/health'),
        api.get('/api/stats/platform').catch(() => ({ data: null })),
      ]);

      setApiError('');
      setPlatformStats(platformRes?.data || null);
      setStats({
        users: Number(statsRes.data?.users) || 0,
        songs: Number(statsRes.data?.songs) || 0,
        activeStreams: Number(statsRes.data?.streams) || 0,
        health: healthRes.data?.status === 'healthy' ? 'Optimal' : 'Degraded',
        db_status: healthRes.data?.database === 'connected' ? 'Connected' : 'Disconnected',
      });
    } catch (error) {
      const status = error?.response?.status;
      const msg =
        status === 404
          ? 'Legacy /api/* admin endpoints returned 404 on the active API server. Point VITE_API_URL to the Wave Flask backend or port admin routes to FastAPI.'
          : error?.response?.data?.error || error?.message || 'Unable to reach admin API';
      setApiError(msg);
      setStats((prev) => ({ ...prev, health: 'Offline', db_status: 'Unreachable' }));
    } finally {
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    fetchAdminData();
    const interval = setInterval(fetchAdminData, 30000);
    return () => clearInterval(interval);
  }, [fetchAdminData]);

  const handleLogout = async () => {
    try {
      await api.post('/api/auth/logout');
    } catch {
      // ignore network error during logout
    }
    try {
      await clearNativeAuthBackup();
    } catch {
      // ignore
    }
    localStorage.removeItem('token');
    localStorage.removeItem('user');
    navigate('/login', { replace: true });
  };

  return (
    <div className="flex h-screen bg-[#0a0a0c] overflow-hidden font-sans text-[#f4f4f2] relative">
      {/* Subtle architectural dark grid */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-0"
        style={{
          backgroundImage:
            'linear-gradient(to right, rgba(255,255,255,0.025) 1px, transparent 1px), linear-gradient(to bottom, rgba(255,255,255,0.025) 1px, transparent 1px)',
          backgroundSize: '64px 64px',
        }}
      />

      {/* Desktop Sidebar */}
      <aside className="hidden md:flex w-60 shrink-0 relative z-20 border-r border-white/[0.08] bg-[#0e0e11] flex-col">
        <div className="px-5 py-6 border-b border-white/[0.08]">
          <div className="flex items-center gap-2.5">
            <WaveLogo size={22} />
            <div>
              <h1 className="text-sm font-bold tracking-wider uppercase text-white leading-none">
                Wave Admin
              </h1>
              <p className="font-mono text-[9px] uppercase tracking-[0.2em] text-[#ff3b3f] mt-1">
                Control Console
              </p>
            </div>
          </div>
        </div>

        <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
          {NAV_TABS.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`w-full flex items-center gap-3 px-3.5 py-2.5 text-left text-xs font-mono uppercase tracking-[0.12em] border transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#d92027]/12 text-white border-[#d92027]/60'
                    : 'text-white/55 border-transparent hover:text-white hover:bg-white/[0.04]'
                }`}
              >
                <tab.icon className={`w-4 h-4 shrink-0 ${active ? 'text-[#ff3b3f]' : 'text-white/40'}`} />
                <span className="truncate">{tab.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-3 border-t border-white/[0.08] space-y-2">
          <div className="px-3 py-2 bg-[#0a0a0c] border border-white/[0.08] flex items-center justify-between">
            <span className="font-mono text-[10px] uppercase tracking-wider text-white/50">DB</span>
            <span
              className={`font-mono text-[10px] uppercase tracking-wider flex items-center gap-1.5 ${
                stats.db_status === 'Connected' ? 'text-emerald-400' : 'text-[#ff5c60]'
              }`}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  stats.db_status === 'Connected' ? 'bg-emerald-400' : 'bg-[#d92027]'
                }`}
              />
              {stats.db_status}
            </span>
          </div>
          <button
            type="button"
            onClick={handleLogout}
            className="w-full flex items-center gap-3 px-3.5 py-2.5 text-xs font-mono uppercase tracking-[0.12em] text-white/60 border border-white/[0.08] hover:border-[#d92027] hover:text-[#ff3b3f] transition-colors cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            Sign Out
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 min-w-0 relative z-10 overflow-y-auto flex flex-col">
        {/* Top Bar (Desktop + Mobile) */}
        <header className="sticky top-0 z-30 flex items-center justify-between px-4 md:px-8 pt-safe py-3.5 border-b border-white/[0.08] bg-[#0a0a0c]/92 backdrop-blur-md">
          <div className="flex items-center gap-3 min-w-0">
            <div className="md:hidden flex items-center gap-2">
              <WaveLogo size={18} />
            </div>
            <div className="min-w-0">
              <p className="font-mono text-[9px] uppercase tracking-[0.22em] text-white/40 leading-none">
                / ADMIN / {activeTab.toUpperCase()} /
              </p>
              <h2 className="text-base md:text-lg font-bold tracking-tight text-white truncate mt-1">
                {NAV_TABS.find((t) => t.id === activeTab)?.label || 'Overview'}
              </h2>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <span className="hidden sm:inline-block font-mono text-[10px] uppercase tracking-wider text-white/45">
              {currentUser?.username ? `@${currentUser.username}` : 'Admin'}
            </span>
            <button
              type="button"
              onClick={fetchAdminData}
              className="px-3 py-1.5 border border-white/15 font-mono text-[10px] uppercase tracking-wider text-white/75 hover:border-[#d92027] hover:text-white flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">Refresh</span>
            </button>
            <button
              type="button"
              onClick={handleLogout}
              className="md:hidden p-2 border border-white/15 text-white/70 hover:border-[#d92027] hover:text-[#ff3b3f] transition-colors cursor-pointer"
              title="Sign Out"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 md:p-8 pb-24 md:pb-10">
          <div className="max-w-7xl mx-auto space-y-6">
            {apiError && (
              <div className="border border-[#d92027]/60 bg-[#d92027]/10 px-4 py-3 flex items-start gap-3">
                <AlertTriangle className="w-4 h-4 text-[#ff3b3f] shrink-0 mt-0.5" />
                <div className="min-w-0 flex-1">
                  <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-[#ff3b3f]">
                    API Connection Error
                  </p>
                  <p className="text-xs text-white/85 mt-0.5 break-words">{apiError}</p>
                </div>
                <button
                  type="button"
                  onClick={fetchAdminData}
                  className="px-3 py-1 border border-white/25 font-mono text-[10px] uppercase tracking-wider hover:bg-white hover:text-black transition-colors shrink-0 cursor-pointer"
                >
                  Retry
                </button>
              </div>
            )}

            <AdminErrorBoundary key={activeTab}>
              {activeTab === 'overview' && (
                <OverviewTab stats={stats} platformStats={platformStats} />
              )}
              {activeTab === 'upload' && (
                <UploadTab
                  token={token}
                  currentUser={currentUser}
                  onUploadComplete={fetchAdminData}
                />
              )}
              {activeTab === 'songs' && <SongsTab token={token} />}
              {activeTab === 'users' && <UsersTab />}
              {activeTab === 'telemetry' && <TelemetryTab />}
              {activeTab === 'sync' && <StudioSyncPanel />}
              {activeTab === 'issues' && <IssuesTab />}
              {activeTab === 'roadmap' && <RoadmapTab token={token} />}
            </AdminErrorBoundary>
          </div>
        </main>

        {/* Mobile Bottom Nav */}
        <nav className="md:hidden fixed bottom-0 left-0 right-0 bg-[#0e0e11]/95 backdrop-blur-md border-t border-white/[0.1] flex items-center overflow-x-auto hide-scrollbar px-1 pb-safe z-40">
          {NAV_TABS.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`shrink-0 flex flex-col items-center gap-1 py-2.5 px-3 min-w-[60px] border-t-2 transition-colors ${
                  active ? 'border-[#d92027] text-white' : 'border-transparent text-white/45'
                }`}
              >
                <tab.icon className={`w-4 h-4 ${active ? 'text-[#ff3b3f]' : ''}`} />
                <span className="font-mono text-[9px] uppercase tracking-wider">{tab.short}</span>
              </button>
            );
          })}
        </nav>
      </div>
    </div>
  );
};

// ==================== [ OVERVIEW TAB ] ====================

const OverviewTab = ({ stats, platformStats }) => {
  const dailyStreams = platformStats?.daily_streams || [];
  const maxStreams = Math.max(1, ...dailyStreams.map((d) => Number(d.daily_streams) || 0));
  const topArtists = platformStats?.top_artists || [];
  const maxArtistPlays = Math.max(1, Number(topArtists[0]?.total_plays) || 0);
  const roleDistribution = platformStats?.role_distribution || [];

  const kpis = [
    { label: 'Total Users', count: platformStats?.stats?.total_users ?? stats.users, icon: Users },
    { label: 'Total Songs', count: platformStats?.stats?.total_songs ?? stats.songs, icon: MusicIcon },
    { label: 'Total Streams', count: platformStats?.stats?.total_streams ?? stats.activeStreams, icon: Activity },
    {
      label: 'Database',
      count: stats.db_status,
      icon: stats.db_status === 'Connected' ? CheckCircle : XCircle,
      accent: stats.db_status === 'Connected' ? 'text-emerald-400' : 'text-[#ff3b3f]',
    },
  ];

  return (
    <div className="space-y-6">
      {/* KPI Grid */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 md:gap-4">
        {kpis.map((kpi) => (
          <div
            key={kpi.label}
            className="bg-[#111113] border border-white/[0.08] p-5 flex flex-col justify-between"
          >
            <div className="flex items-center justify-between">
              <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-white/45">
                {kpi.label}
              </span>
              <kpi.icon className={`w-4 h-4 ${kpi.accent || 'text-[#ff3b3f]'}`} />
            </div>
            <p className={`text-2xl md:text-3xl font-bold tracking-tight mt-4 tabular-nums ${kpi.accent || 'text-white'}`}>
              {typeof kpi.count === 'number' ? kpi.count.toLocaleString() : kpi.count}
            </p>
          </div>
        ))}
      </div>

      {platformStats?.stats && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className="lg:col-span-2 bg-[#111113] border border-white/[0.08] p-6 flex flex-col justify-between">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 sm:divide-x divide-white/[0.08]">
              <div className="sm:pr-4">
                <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-white/45">
                  Streams Today
                </p>
                <p className="text-3xl font-bold text-white mt-2 tabular-nums">
                  {(Number(platformStats.stats.streams_today) || 0).toLocaleString()}
                </p>
              </div>
              <div className="sm:px-4">
                <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-white/45">
                  Streams This Week
                </p>
                <p className="text-3xl font-bold text-white mt-2 tabular-nums">
                  {(Number(platformStats.stats.streams_this_week) || 0).toLocaleString()}
                </p>
              </div>
              <div className="sm:pl-4">
                <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-white/45">
                  New Users (7d)
                </p>
                <p className="text-3xl font-bold text-[#ff3b3f] mt-2 tabular-nums">
                  {(Number(platformStats.stats.new_users_this_week) || 0).toLocaleString()}
                </p>
              </div>
            </div>

            <div className="mt-6 pt-5 border-t border-white/[0.08] flex flex-wrap items-baseline justify-between gap-2">
              <div>
                <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-white/40">
                  Most Played Track
                </p>
                <p className="text-lg font-bold text-white mt-1 truncate max-w-md">
                  {platformStats.stats.most_popular_song || '—'}
                </p>
              </div>
              <span className="font-mono text-xs text-white/55 tabular-nums">
                {(Number(platformStats.stats.most_popular_song_plays) || 0).toLocaleString()} plays
              </span>
            </div>
          </div>

          <div className="bg-[#111113] border border-white/[0.08] p-6 flex flex-col">
            <h3 className="font-mono text-[10px] uppercase tracking-[0.16em] text-white/45 flex items-center gap-2 mb-4">
              <BarChart2 className="w-3.5 h-3.5 text-[#ff3b3f]" /> 30-Day Streams
            </h3>
            {dailyStreams.length > 0 ? (
              <div className="flex items-end gap-1 h-32 mt-auto pt-4">
                {dailyStreams.map((day, i) => {
                  const count = Number(day.daily_streams) || 0;
                  const pct = Math.max(3, (count / maxStreams) * 100);
                  return (
                    <div
                      key={`${day.stream_date || i}`}
                      className="flex-1 min-w-[3px] bg-white/20 hover:bg-[#d92027] transition-colors relative group"
                      style={{ height: `${pct}%` }}
                      title={`${day.stream_date}: ${count}`}
                    />
                  );
                })}
              </div>
            ) : (
              <div className="h-32 flex items-center justify-center font-mono text-xs text-white/30">
                No stream activity
              </div>
            )}
          </div>
        </div>
      )}

      {platformStats && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="bg-[#111113] border border-white/[0.08] p-6">
            <h3 className="font-mono text-[10px] uppercase tracking-[0.16em] text-white/45 flex items-center gap-2 mb-5">
              <TrendingUp className="w-3.5 h-3.5 text-[#ff3b3f]" /> Top Artists
            </h3>
            <div className="space-y-4">
              {topArtists.length > 0 ? (
                topArtists.map((artist, i) => {
                  const plays = Number(artist.total_plays) || 0;
                  const widthPct = maxArtistPlays > 0 ? (plays / maxArtistPlays) * 100 : 0;
                  return (
                    <div key={`${artist.artist_name}-${i}`} className="flex items-center gap-3">
                      <span className="font-mono text-xs text-white/35 w-5 text-right tabular-nums">
                        {String(i + 1).padStart(2, '0')}
                      </span>
                      <div className="flex-1 min-w-0">
                        <div className="flex justify-between items-baseline mb-1.5 gap-2">
                          <span className="text-sm font-semibold text-white truncate">
                            {artist.artist_name || 'Unknown'}
                          </span>
                          <span className="font-mono text-[10px] text-white/45 shrink-0 tabular-nums">
                            {plays.toLocaleString()} plays
                          </span>
                        </div>
                        <div className="h-[2px] bg-white/[0.08]">
                          <div className="h-full bg-[#d92027]" style={{ width: `${widthPct}%` }} />
                        </div>
                      </div>
                    </div>
                  );
                })
              ) : (
                <p className="font-mono text-xs text-white/30">No artist plays recorded yet.</p>
              )}
            </div>
          </div>

          <div className="bg-[#111113] border border-white/[0.08] p-6 flex flex-col">
            <h3 className="font-mono text-[10px] uppercase tracking-[0.16em] text-white/45 mb-5">
              User Roles
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 my-auto">
              {roleDistribution.length > 0 ? (
                roleDistribution.map((role, i) => (
                  <div
                    key={`${role.role}-${i}`}
                    className="p-5 bg-[#0a0a0c] border border-white/[0.08] text-center"
                  >
                    <p className="text-3xl font-bold text-white tabular-nums">{role.count}</p>
                    <p className="font-mono text-[10px] text-[#ff3b3f] uppercase tracking-[0.18em] mt-2">
                      {role.role || 'listener'}s
                    </p>
                  </div>
                ))
              ) : (
                <p className="font-mono text-xs text-white/30 col-span-3 text-center">No role data.</p>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

// ==================== [ UPLOAD TAB ] ====================

const UploadTab = ({ token, currentUser, onUploadComplete }) => {
  const [uploads, setUploads] = useState([]);
  const [isProcessing, setIsProcessing] = useState(false);
  const fileInputRef = useRef(null);

  const handleFilesSelected = (e) => {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;

    const newUploads = files.map((file) => ({
      id: `${Date.now()}_${Math.random().toString(36).slice(2, 9)}`,
      audioFile: file,
      coverFile: null,
      title: file.name.replace(/\.[^/.]+$/, ''),
      artistName: '',
      genre: '',
      status: 'idle',
      message: '',
    }));

    setUploads((prev) => [...prev, ...newUploads]);
    e.target.value = '';
  };

  const removeUpload = (id) => {
    setUploads((prev) => prev.filter((u) => u.id !== id));
  };

  const updateUploadData = (id, field, value) => {
    setUploads((prev) => prev.map((u) => (u.id === id ? { ...u, [field]: value } : u)));
  };

  const handleBatchUpload = async () => {
    setIsProcessing(true);
    let anySuccess = false;
    const ownerId = currentUser?.id ?? currentUser?.user_id;

    for (const u of uploads) {
      if (u.status === 'success') continue;

      updateUploadData(u.id, 'status', 'uploading');
      updateUploadData(u.id, 'message', 'Uploading...');

      const formData = new FormData();
      formData.append('audio_file', u.audioFile);
      if (ownerId != null && ownerId !== '') formData.append('user_id', String(ownerId));
      if (u.title.trim()) formData.append('title', u.title.trim());
      if (u.artistName.trim()) formData.append('artist_name', u.artistName.trim());
      if (u.genre.trim()) formData.append('genre', u.genre.trim());
      if (u.coverFile) formData.append('cover_image_file', u.coverFile);

      try {
        await api.post('/api/songs', formData, {
          headers: {
            'Content-Type': 'multipart/form-data',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
        });
        anySuccess = true;
        updateUploadData(u.id, 'status', 'success');
        updateUploadData(u.id, 'message', 'Uploaded');
      } catch (error) {
        updateUploadData(u.id, 'status', 'error');
        updateUploadData(u.id, 'message', error.response?.data?.error || 'Upload failed');
      }
    }

    setIsProcessing(false);
    if (anySuccess) onUploadComplete?.();
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap justify-between items-center gap-3">
        <p className="font-mono text-xs text-white/50">
          Batch upload MP3, WAV, FLAC, or M4A tracks to the catalog.
        </p>
        <div className="flex gap-2">
          <input
            type="file"
            accept="audio/*,.mp3,.wav,.flac,.m4a"
            multiple
            className="hidden"
            ref={fileInputRef}
            onChange={handleFilesSelected}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="px-4 py-2 border border-white/20 text-xs font-mono uppercase tracking-wider text-white hover:bg-white hover:text-black transition-colors flex items-center gap-2 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" /> Add Files
          </button>
          {uploads.length > 0 && (
            <button
              type="button"
              onClick={handleBatchUpload}
              disabled={isProcessing || !uploads.some((u) => u.status !== 'success')}
              className="px-5 py-2 border border-[#d92027] bg-[#d92027] text-white text-xs font-mono uppercase tracking-wider hover:bg-[#ff3b3f] transition-colors flex items-center gap-2 disabled:opacity-40 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              {isProcessing ? 'Uploading...' : 'Upload All'}
            </button>
          )}
        </div>
      </div>

      {uploads.length === 0 ? (
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className="w-full border border-dashed border-white/20 bg-[#111113] p-16 text-center hover:border-[#d92027] transition-colors cursor-pointer flex flex-col items-center justify-center"
        >
          <Upload className="w-7 h-7 text-[#ff3b3f] mb-4" />
          <p className="text-base font-bold text-white">Select audio files to queue</p>
          <p className="font-mono text-[11px] uppercase tracking-wider text-white/40 mt-2">
            MP3 · WAV · FLAC · M4A — Multi-file supported
          </p>
        </button>
      ) : (
        <div className="space-y-3">
          {uploads.map((track) => (
            <div
              key={track.id}
              className={`bg-[#111113] p-4 flex flex-col md:flex-row gap-4 md:items-center border ${
                track.status === 'success'
                  ? 'border-emerald-500/40'
                  : track.status === 'error'
                    ? 'border-[#d92027]/60'
                    : 'border-white/[0.08]'
              }`}
            >
              <div className="relative group w-16 h-16 bg-[#0a0a0c] shrink-0 flex items-center justify-center border border-white/10 overflow-hidden">
                {track.coverFile ? (
                  <FilePreviewImg file={track.coverFile} className="w-full h-full object-cover" alt="cover" />
                ) : (
                  <ImageIcon className="text-white/25 w-6 h-6" />
                )}
                <label className="absolute inset-0 bg-black/75 opacity-0 group-hover:opacity-100 flex items-center justify-center cursor-pointer transition-opacity font-mono text-[9px] uppercase tracking-wider text-white">
                  Cover
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => {
                      if (e.target.files?.[0]) updateUploadData(track.id, 'coverFile', e.target.files[0]);
                    }}
                  />
                </label>
              </div>

              <div className="flex-1 grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <label className="block font-mono text-[9px] uppercase tracking-[0.18em] text-white/45 mb-1">
                    Title
                  </label>
                  <input
                    type="text"
                    value={track.title}
                    onChange={(e) => updateUploadData(track.id, 'title', e.target.value)}
                    disabled={track.status === 'uploading' || track.status === 'success'}
                    className="w-full bg-transparent border-b border-white/20 focus:border-[#d92027] py-1.5 text-sm text-white outline-none disabled:opacity-50"
                  />
                </div>
                <div>
                  <label className="block font-mono text-[9px] uppercase tracking-[0.18em] text-white/45 mb-1">
                    Artist
                  </label>
                  <input
                    type="text"
                    value={track.artistName}
                    onChange={(e) => updateUploadData(track.id, 'artistName', e.target.value)}
                    disabled={track.status === 'uploading' || track.status === 'success'}
                    placeholder="Auto-detect"
                    className="w-full bg-transparent border-b border-white/20 focus:border-[#d92027] py-1.5 text-sm text-white placeholder-white/25 outline-none disabled:opacity-50"
                  />
                </div>
                <div>
                  <label className="block font-mono text-[9px] uppercase tracking-[0.18em] text-white/45 mb-1">
                    Genre
                  </label>
                  <input
                    type="text"
                    value={track.genre}
                    onChange={(e) => updateUploadData(track.id, 'genre', e.target.value)}
                    disabled={track.status === 'uploading' || track.status === 'success'}
                    placeholder="e.g. Dark Pop"
                    className="w-full bg-transparent border-b border-white/20 focus:border-[#d92027] py-1.5 text-sm text-white placeholder-white/25 outline-none disabled:opacity-50"
                  />
                </div>
              </div>

              <div className="md:w-36 flex md:flex-col items-center md:items-end justify-between gap-1 shrink-0">
                {track.status === 'idle' && (
                  <button
                    type="button"
                    onClick={() => removeUpload(track.id)}
                    className="p-1.5 text-white/40 hover:text-[#ff3b3f] cursor-pointer"
                    title="Remove"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
                {track.status === 'uploading' && (
                  <span className="font-mono text-[10px] uppercase text-white/75 animate-pulse">
                    Uploading...
                  </span>
                )}
                {track.status === 'success' && (
                  <span className="font-mono text-[10px] uppercase text-emerald-400 flex items-center gap-1">
                    <CheckCircle className="w-3.5 h-3.5" /> Done
                  </span>
                )}
                {track.status === 'error' && (
                  <span
                    className="font-mono text-[10px] text-[#ff5c60] flex items-center gap-1 truncate max-w-full"
                    title={track.message}
                  >
                    <XCircle className="w-3.5 h-3.5 shrink-0" /> {track.message}
                  </span>
                )}
                <span className="font-mono text-[9px] text-white/30 truncate max-w-[140px]" title={track.audioFile.name}>
                  {track.audioFile.name}
                </span>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

// ==================== [ SONGS TAB ] ====================

const SongsTab = ({ token }) => {
  const [songs, setSongs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [editingSong, setEditingSong] = useState(null);

  const fetchSongs = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await api.get('/api/songs');
      setSongs(Array.isArray(res.data?.songs) ? res.data.songs : []);
    } catch (e) {
      setError(e.response?.data?.error || 'Failed to load songs');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchSongs();
  }, [fetchSongs]);

  const handleDelete = async (songId, title) => {
    if (!window.confirm(`Delete "${title}" permanently?`)) return;
    try {
      await api.delete(`/api/songs/${songId}`);
      fetchSongs();
    } catch (e) {
      alert(e.response?.data?.error || 'Failed to delete song');
    }
  };

  const handleEditSubmit = async (e) => {
    e.preventDefault();
    const formData = new FormData();
    formData.append('title', editingSong.title || '');
    if (editingSong.artist_name) formData.append('artist_name', editingSong.artist_name);
    formData.append('genre', editingSong.genre || '');
    if (editingSong.newCoverFile) formData.append('cover_image_file', editingSong.newCoverFile);

    try {
      await api.put(`/api/songs/${editingSong.song_id}`, formData, {
        headers: {
          'Content-Type': 'multipart/form-data',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
      });
      setEditingSong(null);
      fetchSongs();
    } catch (err) {
      alert(err.response?.data?.error || 'Failed to update song');
    }
  };

  const filteredSongs = songs.filter((s) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      (s.title || '').toLowerCase().includes(q) ||
      (s.artist_name || '').toLowerCase().includes(q) ||
      (s.genre || '').toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-3 items-center justify-between">
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Filter songs by title, artist, or genre..."
          className="flex-1 min-w-[220px] bg-[#111113] border border-white/10 focus:border-[#d92027] px-4 py-2.5 text-sm text-white placeholder-white/30 outline-none"
        />
        <button
          type="button"
          onClick={fetchSongs}
          className="px-4 py-2.5 border border-white/15 font-mono text-[10px] uppercase tracking-wider text-white/75 hover:border-[#d92027] flex items-center gap-1.5 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {error && (
        <div className="border border-[#d92027]/50 bg-[#d92027]/10 px-4 py-2.5 font-mono text-xs text-[#ff5c60]">
          {error}
        </div>
      )}

      <div className="bg-[#111113] border border-white/[0.08] overflow-hidden">
        {loading ? (
          <div className="p-10 text-center font-mono text-xs text-white/40">Loading songs...</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs whitespace-nowrap">
              <thead>
                <tr className="border-b border-white/[0.08] font-mono text-[10px] uppercase tracking-[0.14em] text-white/40 bg-[#0e0e11]">
                  <th className="px-5 py-3">Track</th>
                  <th className="px-5 py-3">Artist</th>
                  <th className="px-5 py-3">Genre</th>
                  <th className="px-5 py-3">Plays</th>
                  <th className="px-5 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {filteredSongs.map((song) => (
                  <tr key={song.song_id} className="hover:bg-white/[0.02] transition-colors">
                    <td className="px-5 py-3">
                      <div className="flex items-center gap-3">
                        <div className="w-9 h-9 bg-[#0a0a0c] border border-white/10 overflow-hidden shrink-0 flex items-center justify-center">
                          {song.cover_image_url ? (
                            <img src={resolveUrl(song.cover_image_url)} className="w-full h-full object-cover" alt="" />
                          ) : (
                            <MusicIcon className="w-4 h-4 text-white/30" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <p className="font-semibold text-white max-w-[220px] truncate">{song.title}</p>
                          <p className="font-mono text-[10px] text-white/40">{formatDuration(song.duration)}</p>
                        </div>
                      </div>
                    </td>
                    <td className="px-5 py-3 text-white/70 max-w-[220px] truncate">{song.artist_name || '—'}</td>
                    <td className="px-5 py-3 font-mono text-[11px] text-white/50">{song.genre || '—'}</td>
                    <td className="px-5 py-3 font-mono text-[11px] text-white/75 tabular-nums">
                      {Number(song.play_count || 0).toLocaleString()}
                    </td>
                    <td className="px-5 py-3 text-right space-x-1">
                      <button
                        type="button"
                        onClick={() =>
                          setEditingSong({
                            ...song,
                            title: song.title || '',
                            artist_name: song.artist_name || '',
                            genre: song.genre || '',
                            newCoverFile: null,
                          })
                        }
                        className="p-2 border border-transparent hover:border-white/20 text-white/45 hover:text-white cursor-pointer"
                        title="Edit song"
                      >
                        <Edit className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(song.song_id, song.title)}
                        className="p-2 border border-transparent hover:border-[#d92027]/50 text-white/45 hover:text-[#ff3b3f] cursor-pointer"
                        title="Delete song"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
                {filteredSongs.length === 0 && (
                  <tr>
                    <td colSpan="5" className="text-center p-10 font-mono text-xs text-white/35">
                      No songs found.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {editingSong && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-[#111113] border border-white/15 w-full max-w-md p-6 relative shadow-2xl">
            <div className="flex items-start justify-between mb-6">
              <div>
                <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-white/45">
                  / TRACK #{editingSong.song_id} /
                </p>
                <h3 className="text-xl font-bold mt-1">Edit Song</h3>
              </div>
              <button
                type="button"
                onClick={() => setEditingSong(null)}
                className="px-2.5 py-1 border border-white/20 font-mono text-[10px] uppercase text-white/75 hover:bg-white hover:text-black cursor-pointer"
              >
                Close
              </button>
            </div>

            <form onSubmit={handleEditSubmit} className="space-y-5">
              <div className="flex justify-center">
                <div className="relative group w-28 h-28 bg-[#0a0a0c] border border-white/15 overflow-hidden flex items-center justify-center">
                  {editingSong.newCoverFile || editingSong.cover_image_url ? (
                    <FilePreviewImg
                      file={editingSong.newCoverFile}
                      fallbackUrl={editingSong.cover_image_url}
                      className="w-full h-full object-cover"
                      alt="cover"
                    />
                  ) : (
                    <ImageIcon className="w-7 h-7 text-white/25" />
                  )}
                  <label className="absolute inset-0 bg-black/75 opacity-0 group-hover:opacity-100 flex items-center justify-center cursor-pointer font-mono text-[9px] uppercase tracking-wider text-white">
                    Change Cover
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => {
                        if (e.target.files?.[0]) {
                          setEditingSong({ ...editingSong, newCoverFile: e.target.files[0] });
                        }
                      }}
                    />
                  </label>
                </div>
              </div>

              <div>
                <label className="block font-mono text-[10px] uppercase tracking-widest text-white/45 mb-1">
                  Title
                </label>
                <input
                  type="text"
                  required
                  value={editingSong.title}
                  onChange={(e) => setEditingSong({ ...editingSong, title: e.target.value })}
                  className="w-full bg-transparent border-b border-white/25 focus:border-[#d92027] py-2 text-sm text-white outline-none"
                />
              </div>
              <div>
                <label className="block font-mono text-[10px] uppercase tracking-widest text-white/45 mb-1">
                  Artist Name
                </label>
                <input
                  type="text"
                  required
                  value={editingSong.artist_name}
                  onChange={(e) => setEditingSong({ ...editingSong, artist_name: e.target.value })}
                  className="w-full bg-transparent border-b border-white/25 focus:border-[#d92027] py-2 text-sm text-white outline-none"
                />
              </div>
              <div>
                <label className="block font-mono text-[10px] uppercase tracking-widest text-white/45 mb-1">
                  Genre
                </label>
                <input
                  type="text"
                  value={editingSong.genre || ''}
                  onChange={(e) => setEditingSong({ ...editingSong, genre: e.target.value })}
                  className="w-full bg-transparent border-b border-white/25 focus:border-[#d92027] py-2 text-sm text-white outline-none"
                />
              </div>

              <div className="pt-2 flex gap-3">
                <button
                  type="button"
                  onClick={() => setEditingSong(null)}
                  className="flex-1 py-2.5 border border-white/20 font-mono text-xs uppercase tracking-wider text-white/80 hover:bg-white/5 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="flex-1 py-2.5 border border-[#d92027] bg-[#d92027] font-mono text-xs uppercase tracking-wider text-white hover:bg-[#ff3b3f] flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" /> Save
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

// ==================== [ USERS TAB ] ====================

const UsersTab = () => {
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState('all');
  const [sortBy, setSortBy] = useState('newest');
  const [inspectedUserId, setInspectedUserId] = useState(null);

  const fetchUsers = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await api.get('/api/admin/users');
      setUsers(Array.isArray(res.data?.users) ? res.data.users : []);
    } catch (e) {
      setError(e.response?.data?.error || 'Failed to load users');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchUsers();
  }, [fetchUsers]);

  const deleteUser = async (user) => {
    if (!window.confirm(`Delete user "${user.username}" and all their data?`)) return;
    try {
      await api.delete(`/api/admin/users/${user.user_id}`);
      fetchUsers();
    } catch (e) {
      alert(e.response?.data?.error || 'Error deleting user.');
    }
  };

  const filteredUsers = users
    .filter((u) => {
      const q = searchQuery.toLowerCase();
      const matchesSearch =
        (u.username?.toLowerCase() || '').includes(q) ||
        (u.email?.toLowerCase() || '').includes(q);
      const matchesRole = roleFilter === 'all' || (u.role || 'listener') === roleFilter;
      return matchesSearch && matchesRole;
    })
    .sort((a, b) => {
      if (sortBy === 'newest') return new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime();
      if (sortBy === 'oldest') return new Date(a.created_at || 0).getTime() - new Date(b.created_at || 0).getTime();
      if (sortBy === 'username_asc') return (a.username || '').localeCompare(b.username || '');
      if (sortBy === 'username_desc') return (b.username || '').localeCompare(a.username || '');
      return 0;
    });

  return (
    <div className="space-y-4">
      <div className="flex flex-col md:flex-row gap-3">
        <input
          type="text"
          placeholder="Search by username or email..."
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          className="flex-1 bg-[#111113] border border-white/10 focus:border-[#d92027] px-4 py-2.5 text-sm text-white placeholder-white/30 outline-none"
        />
        <select
          value={roleFilter}
          onChange={(e) => setRoleFilter(e.target.value)}
          className="bg-[#111113] border border-white/10 px-4 py-2.5 text-xs font-mono uppercase tracking-wider text-white outline-none focus:border-[#d92027]"
        >
          <option value="all">All Roles</option>
          <option value="admin">Admins</option>
          <option value="artist">Artists</option>
          <option value="listener">Listeners</option>
        </select>
        <select
          value={sortBy}
          onChange={(e) => setSortBy(e.target.value)}
          className="bg-[#111113] border border-white/10 px-4 py-2.5 text-xs font-mono uppercase tracking-wider text-white outline-none focus:border-[#d92027]"
        >
          <option value="newest">Newest First</option>
          <option value="oldest">Oldest First</option>
          <option value="username_asc">Username (A-Z)</option>
          <option value="username_desc">Username (Z-A)</option>
        </select>
      </div>

      {error && (
        <div className="border border-[#d92027]/50 bg-[#d92027]/10 px-4 py-2.5 font-mono text-xs text-[#ff5c60]">
          {error}
        </div>
      )}

      <div className="bg-[#111113] border border-white/[0.08] overflow-hidden">
        {loading ? (
          <div className="p-10 text-center font-mono text-xs text-white/40">Loading users...</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs whitespace-nowrap">
              <thead>
                <tr className="border-b border-white/[0.08] font-mono text-[10px] uppercase tracking-[0.14em] text-white/40 bg-[#0e0e11]">
                  <th className="px-5 py-3">User</th>
                  <th className="px-5 py-3">Role</th>
                  <th className="px-5 py-3">Joined</th>
                  <th className="px-5 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {filteredUsers.map((u) => (
                  <tr key={u.user_id} className="hover:bg-white/[0.02] transition-colors">
                    <td className="px-5 py-3">
                      <div className="flex items-center gap-3">
                        <div className="w-8 h-8 bg-[#0a0a0c] border border-white/15 flex items-center justify-center font-mono text-xs font-bold text-white/80 shrink-0">
                          {(u.username || 'U').charAt(0).toUpperCase()}
                        </div>
                        <div>
                          <p className="font-semibold text-white">{u.username || `User #${u.user_id}`}</p>
                          <p className="font-mono text-[10px] text-white/40">{u.email || '—'}</p>
                        </div>
                      </div>
                    </td>
                    <td className="px-5 py-3">
                      <span
                        className={`font-mono text-[10px] px-2 py-0.5 uppercase tracking-wider border ${
                          u.role === 'admin'
                            ? 'bg-[#d92027]/15 text-[#ff5c60] border-[#d92027]/50'
                            : u.role === 'artist'
                              ? 'bg-white/10 text-white border-white/25'
                              : 'bg-transparent text-white/55 border-white/15'
                        }`}
                      >
                        {u.role || 'listener'}
                      </span>
                    </td>
                    <td className="px-5 py-3 font-mono text-[11px] text-white/45">
                      {formatDate(u.created_at)}
                    </td>
                    <td className="px-5 py-3 text-right space-x-1">
                      <button
                        type="button"
                        onClick={() => setInspectedUserId(u.user_id)}
                        title="Inspect user activity & telemetry"
                        className="p-2 border border-transparent hover:border-white/20 text-white/50 hover:text-white cursor-pointer"
                      >
                        <Eye className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteUser(u)}
                        title="Delete user"
                        className="p-2 border border-transparent hover:border-[#d92027]/50 text-white/45 hover:text-[#ff3b3f] cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
                {filteredUsers.length === 0 && (
                  <tr>
                    <td colSpan="4" className="text-center p-10 font-mono text-xs text-white/35">
                      No users match your filters.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {inspectedUserId && (
        <UserDetailModal userId={inspectedUserId} onClose={() => setInspectedUserId(null)} />
      )}
    </div>
  );
};

// ==================== [ ISSUES TAB ] ====================

const IssuesTab = () => {
  const [issues, setIssues] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const fetchIssues = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await api.get('/api/issues/');
      setIssues(Array.isArray(res.data?.issues) ? res.data.issues : []);
    } catch (e) {
      setError(e.response?.data?.error || 'Failed to load issues');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchIssues();
  }, [fetchIssues]);

  const handleResolve = async (issueId, currentStatus) => {
    const newStatus = currentStatus === 'open' ? 'resolved' : 'open';
    try {
      await api.put(`/api/issues/${issueId}/resolve`, { status: newStatus });
      fetchIssues();
    } catch (e) {
      alert(e.response?.data?.error || 'Failed to update status');
    }
  };

  return (
    <div className="space-y-4">
      {error && (
        <div className="border border-[#d92027]/50 bg-[#d92027]/10 px-4 py-2.5 font-mono text-xs text-[#ff5c60]">
          {error}
        </div>
      )}

      {loading ? (
        <div className="p-12 text-center font-mono text-xs text-white/40 bg-[#111113] border border-white/[0.08]">
          Scanning reports...
        </div>
      ) : issues.length === 0 ? (
        <div className="p-16 text-center font-mono text-xs text-white/30 bg-[#111113] border border-white/[0.08]">
          No issues reported.
        </div>
      ) : (
        <div className="space-y-3">
          {issues.map((issue) => (
            <div
              key={issue.issue_id}
              className={`p-5 bg-[#111113] border flex flex-col md:flex-row justify-between gap-4 ${
                issue.status === 'resolved' ? 'border-emerald-500/25 opacity-70' : 'border-white/10'
              }`}
            >
              <div className="min-w-0 space-y-2">
                <div className="flex flex-wrap items-center gap-3">
                  <span
                    className={`font-mono text-[10px] px-2 py-0.5 uppercase tracking-widest border ${
                      issue.status === 'resolved'
                        ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30'
                        : 'bg-[#d92027]/15 text-[#ff5c60] border-[#d92027]/40'
                    }`}
                  >
                    {issue.status || 'open'}
                  </span>
                  <span className="font-mono text-[10px] text-white/40">
                    {formatDate(issue.created_at, true)}
                  </span>
                </div>
                <h4 className="text-base font-semibold text-white break-words">{issue.description}</h4>
                <p className="font-mono text-[11px] text-white/45 flex items-center gap-1.5">
                  <Users className="w-3 h-3" /> @{issue.username || 'unknown'} ({issue.email || '—'})
                </p>
              </div>

              <div className="flex items-center shrink-0">
                <button
                  type="button"
                  onClick={() => handleResolve(issue.issue_id, issue.status)}
                  className={`flex items-center gap-2 px-4 py-2 font-mono text-[11px] uppercase tracking-wider border transition-colors cursor-pointer ${
                    issue.status === 'resolved'
                      ? 'border-white/20 text-white/60 hover:text-white'
                      : 'border-emerald-500/60 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500 hover:text-black'
                  }`}
                >
                  {issue.status === 'resolved' ? (
                    <>
                      <AlertCircle className="w-3.5 h-3.5" /> Re-open
                    </>
                  ) : (
                    <>
                      <Check className="w-3.5 h-3.5" /> Resolve
                    </>
                  )}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

// ==================== [ ROADMAP TAB ] ====================

const RoadmapTab = ({ token }) => {
  const [features, setFeatures] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');
  const [isEditing, setIsEditing] = useState(false);
  const [formData, setFormData] = useState({ title: '', description: '', status: 'planned', feature_id: null });

  const fetchRoadmap = useCallback(async () => {
    setIsLoading(true);
    setError('');
    try {
      const res = await api.get('/api/admin/roadmap');
      setFeatures(Array.isArray(res.data?.features) ? res.data.features : []);
    } catch (e) {
      setError(e.response?.data?.error || 'Failed to load roadmap');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchRoadmap();
  }, [fetchRoadmap]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    const headers = token ? { Authorization: `Bearer ${token}` } : {};
    try {
      if (formData.feature_id) {
        await api.put(`/api/admin/roadmap/${formData.feature_id}`, formData, { headers });
      } else {
        await api.post('/api/admin/roadmap', formData, { headers });
      }
      setFormData({ title: '', description: '', status: 'planned', feature_id: null });
      setIsEditing(false);
      fetchRoadmap();
    } catch (e) {
      alert(e.response?.data?.error || 'Failed to save feature');
    }
  };

  const handleDelete = async (id) => {
    if (!window.confirm('Delete this roadmap feature?')) return;
    const headers = token ? { Authorization: `Bearer ${token}` } : {};
    try {
      await api.delete(`/api/admin/roadmap/${id}`, { headers });
      fetchRoadmap();
    } catch (e) {
      alert(e.response?.data?.error || 'Failed to delete feature');
    }
  };

  const getStatusClass = (status) => {
    if (status === 'completed') return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35';
    if (status === 'in_progress') return 'bg-amber-500/15 text-amber-300 border-amber-500/35';
    return 'bg-white/5 text-white/75 border-white/20';
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap justify-between items-center gap-3 bg-[#111113] border border-white/[0.08] p-5">
        <div>
          <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-white/45">
            Feature Tracker
          </p>
          <p className="text-sm text-white/75 mt-1">Plan and track upcoming releases.</p>
        </div>
        <button
          type="button"
          onClick={() => {
            setFormData({ title: '', description: '', status: 'planned', feature_id: null });
            setIsEditing(true);
          }}
          className="px-4 py-2 border border-[#d92027] bg-[#d92027] text-white font-mono text-xs uppercase tracking-wider hover:bg-[#ff3b3f] transition-colors flex items-center gap-2 cursor-pointer"
        >
          <PlusCircle className="w-3.5 h-3.5" /> Add Feature
        </button>
      </div>

      {error && (
        <div className="border border-[#d92027]/50 bg-[#d92027]/10 px-4 py-2.5 font-mono text-xs text-[#ff5c60]">
          {error}
        </div>
      )}

      {isEditing && (
        <form onSubmit={handleSubmit} className="bg-[#111113] border border-white/15 p-6 space-y-5">
          <div className="flex justify-between items-center">
            <h3 className="font-bold text-lg">{formData.feature_id ? 'Edit Feature' : 'New Feature'}</h3>
            <button
              type="button"
              onClick={() => setIsEditing(false)}
              className="px-2.5 py-1 border border-white/20 font-mono text-[10px] uppercase text-white/75 hover:bg-white hover:text-black cursor-pointer"
            >
              Cancel
            </button>
          </div>
          <div>
            <label className="block font-mono text-[10px] uppercase tracking-widest text-white/45 mb-1">
              Title *
            </label>
            <input
              required
              value={formData.title}
              onChange={(e) => setFormData({ ...formData, title: e.target.value })}
              placeholder="e.g. Synced Lyrics"
              className="w-full bg-transparent border-b border-white/25 focus:border-[#d92027] py-2 text-sm text-white outline-none"
            />
          </div>
          <div>
            <label className="block font-mono text-[10px] uppercase tracking-widest text-white/45 mb-1">
              Description
            </label>
            <textarea
              value={formData.description || ''}
              onChange={(e) => setFormData({ ...formData, description: e.target.value })}
              rows={3}
              className="w-full bg-[#0a0a0c] border border-white/15 focus:border-[#d92027] p-3 text-sm text-white outline-none"
            />
          </div>
          <div>
            <label className="block font-mono text-[10px] uppercase tracking-widest text-white/45 mb-1">
              Status
            </label>
            <select
              value={formData.status || 'planned'}
              onChange={(e) => setFormData({ ...formData, status: e.target.value })}
              className="w-full bg-[#0a0a0c] border border-white/15 focus:border-[#d92027] p-2.5 font-mono text-xs uppercase text-white outline-none"
            >
              <option value="planned">Planned</option>
              <option value="in_progress">In Progress</option>
              <option value="completed">Completed</option>
            </select>
          </div>
          <button
            type="submit"
            className="px-6 py-2.5 border border-white font-mono text-xs uppercase tracking-widest text-white hover:bg-[#d92027] hover:border-[#d92027] transition-colors cursor-pointer"
          >
            {formData.feature_id ? 'Save Changes' : 'Create Feature'}
          </button>
        </form>
      )}

      {isLoading ? (
        <div className="text-center font-mono text-xs text-white/40 py-10">Loading roadmap...</div>
      ) : features.length === 0 ? (
        <div className="text-center font-mono text-xs text-white/35 border border-dashed border-white/15 p-12">
          No roadmap features yet.
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {features.map((f) => (
            <div
              key={f.feature_id}
              className="bg-[#111113] border border-white/[0.08] p-5 flex flex-col hover:border-white/25 transition-colors"
            >
              <div className="flex items-start justify-between gap-2 mb-4">
                <span className={`px-2 py-0.5 font-mono text-[9px] uppercase tracking-widest border ${getStatusClass(f.status)}`}>
                  {(f.status || 'planned').replace('_', ' ')}
                </span>
                <div className="flex gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setFormData({
                        feature_id: f.feature_id,
                        title: f.title || '',
                        description: f.description || '',
                        status: f.status || 'planned',
                      });
                      setIsEditing(true);
                    }}
                    className="p-1.5 text-white/45 hover:text-white cursor-pointer"
                    title="Edit"
                  >
                    <PenLine className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDelete(f.feature_id)}
                    className="p-1.5 text-white/45 hover:text-[#ff3b3f] cursor-pointer"
                    title="Delete"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
              <h3 className="font-bold text-base text-white leading-snug mb-2">{f.title}</h3>
              <p className="text-xs text-white/55 mb-5 flex-1 leading-relaxed">{f.description || '—'}</p>
              <div className="pt-3 border-t border-white/[0.06] flex items-center justify-between font-mono text-[10px] text-white/35">
                <span>ID #{f.feature_id}</span>
                <span>{formatDate(f.created_at)}</span>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export default Admin;
