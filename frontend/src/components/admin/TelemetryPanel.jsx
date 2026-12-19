import React, { useState, useEffect, useCallback } from 'react';
import {
  Activity, Smartphone, Globe, Shield, Camera,
  RefreshCw, Search, X, Clock, Music, SkipForward,
  Heart, ListMusic, Users, Eye, Download, Trash2,
  ChevronLeft, ChevronRight
} from 'lucide-react';
import api, { resolveUrl } from '../../api';

const PermBadge = ({ label, value }) => {
  const granted = value === 'granted' || value === true || value === 1;
  const denied = value === 'denied' || value === false || value === 0;
  const cls = granted
    ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
    : denied
      ? 'bg-[#d92027]/12 text-[#ff5c60] border-[#d92027]/35'
      : 'bg-white/[0.04] text-white/40 border-white/10';
  return (
    <span className={`font-mono text-[9px] uppercase tracking-wider px-1.5 py-0.5 border ${cls}`}>
      {label}: {granted ? 'ok' : denied ? 'no' : 'n/a'}
    </span>
  );
};

export const UserDetailModal = ({ userId, onClose }) => {
  const [state, setState] = useState({ userId: null, data: null, error: '' });

  useEffect(() => {
    if (!userId) return undefined;
    let active = true;
    api
      .get(`/api/admin/users/${userId}/details`)
      .then((res) => {
        if (active) setState({ userId, data: res.data, error: '' });
      })
      .catch((err) => {
        if (active) {
          setState({
            userId,
            data: null,
            error: err.response?.data?.error || 'Failed to load user details',
          });
        }
      });
    return () => {
      active = false;
    };
  }, [userId]);

  if (!userId) return null;

  const loading = state.userId !== userId;
  const data = state.userId === userId ? state.data : null;
  const error = state.userId === userId ? state.error : '';

  const formatDuration = (secs) => {
    const s = Number(secs) || 0;
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    return h > 0 ? `${h}h ${m}m` : `${m}m ${s % 60}s`;
  };

  return (
    <div className="fixed inset-0 z-[150] flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
      <div className="w-full max-w-4xl max-h-[90vh] bg-[#111113] border border-white/15 shadow-2xl flex flex-col overflow-hidden text-white">
        <div className="flex items-center justify-between px-6 py-4 border-b border-white/[0.08] bg-[#0e0e11]">
          <div>
            <p className="font-mono text-[9px] uppercase tracking-[0.2em] text-[#ff3b3f]">
              / USER INSPECTOR #{userId} /
            </p>
            {data?.user && (
              <p className="text-sm font-bold mt-0.5">
                {data.user.username}{' '}
                <span className="font-mono text-xs font-normal text-white/45">
                  · {data.user.email} · {data.user.role}
                </span>
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="px-2.5 py-1 border border-white/20 font-mono text-[10px] uppercase tracking-wider text-white/75 hover:bg-white hover:text-black cursor-pointer flex items-center gap-1"
          >
            <X className="w-3.5 h-3.5" /> Close
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {loading && (
            <div className="py-16 text-center font-mono text-xs text-white/45">
              Loading user activity &amp; telemetry...
            </div>
          )}
          {error && (
            <div className="p-4 border border-[#d92027]/50 bg-[#d92027]/10 font-mono text-xs text-[#ff5c60]">
              {error}
            </div>
          )}

          {!loading && !error && data && (
            <>
              <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-2.5">
                {[
                  { label: 'Streams', value: data.stats?.total_streams ?? 0, icon: Music },
                  { label: 'Listen', value: formatDuration(data.stats?.total_listen_seconds), icon: Clock },
                  { label: 'Skips', value: data.stats?.total_skips ?? 0, icon: SkipForward },
                  { label: 'Likes', value: data.stats?.total_likes ?? 0, icon: Heart },
                  { label: 'Playlists', value: data.stats?.total_playlists ?? 0, icon: ListMusic },
                  { label: 'Following', value: data.stats?.following_count ?? 0, icon: Users },
                ].map((card) => (
                  <div key={card.label} className="bg-[#0a0a0c] border border-white/[0.08] p-3">
                    <div className="flex items-center justify-between text-white/40 font-mono text-[9px] uppercase tracking-wider">
                      <span>{card.label}</span>
                      <card.icon className="w-3 h-3 text-[#ff3b3f]" />
                    </div>
                    <p className="text-base font-bold mt-1.5 tabular-nums">{card.value}</p>
                  </div>
                ))}
              </div>

              <div className="grid md:grid-cols-2 gap-4">
                <div className="bg-[#0a0a0c] border border-white/[0.08] p-4 space-y-2 text-xs">
                  <h4 className="font-mono text-[#ff3b3f] uppercase tracking-[0.16em] text-[10px]">
                    Account Profile
                  </h4>
                  <div className="flex justify-between">
                    <span className="text-white/45">Name</span>
                    <span>{[data.user.first_name, data.user.last_name].filter(Boolean).join(' ') || '—'}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-white/45">Quality</span>
                    <span className="uppercase font-mono">{data.user.streaming_quality || 'high'}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-white/45">Onboarding</span>
                    <span>{data.user.onboarding_completed ? 'Completed' : 'Pending'}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-white/45">Session</span>
                    <span>{data.user.has_active_session ? 'Active' : 'None'}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-white/45">Joined</span>
                    <span className="font-mono">{data.user.created_at || '—'}</span>
                  </div>
                </div>

                <div className="bg-[#0a0a0c] border border-white/[0.08] p-4 space-y-2 text-xs">
                  <h4 className="font-mono text-[#ff3b3f] uppercase tracking-[0.16em] text-[10px]">
                    Taste Preferences
                  </h4>
                  {data.preferences?.length > 0 ? (
                    <div className="flex flex-wrap gap-1.5">
                      {data.preferences.map((p, i) => (
                        <span
                          key={i}
                          className="px-2 py-0.5 bg-white/[0.04] border border-white/15 font-mono text-[10px] text-white/85"
                        >
                          <span className="text-white/40 uppercase mr-1">{p.preference_type}:</span>
                          {p.preference_value}
                        </span>
                      ))}
                    </div>
                  ) : (
                    <p className="font-mono text-xs text-white/35">No preferences recorded.</p>
                  )}
                </div>
              </div>

              <div className="space-y-2">
                <h4 className="font-mono text-[#ff3b3f] uppercase tracking-[0.16em] text-[10px]">
                  Device &amp; Permission Telemetry ({data.recent_telemetry?.length || 0})
                </h4>
                <div className="bg-[#0a0a0c] border border-white/[0.08] overflow-x-auto">
                  <table className="w-full text-left text-xs whitespace-nowrap">
                    <thead>
                      <tr className="border-b border-white/[0.08] font-mono text-[9px] uppercase tracking-wider text-white/40">
                        <th className="px-4 py-2.5">Time</th>
                        <th className="px-4 py-2.5">Event</th>
                        <th className="px-4 py-2.5">Device</th>
                        <th className="px-4 py-2.5">Permissions</th>
                        <th className="px-4 py-2.5">IP / Net</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.06]">
                      {(data.recent_telemetry || []).map((t) => (
                        <tr key={t.telemetry_id}>
                          <td className="px-4 py-2.5 font-mono text-[10px] text-white/45">{t.created_at}</td>
                          <td className="px-4 py-2.5">
                            <span className="px-1.5 py-0.5 border border-white/20 font-mono text-[9px] uppercase">
                              {t.event_type}
                            </span>
                          </td>
                          <td className="px-4 py-2.5">
                            {t.platform} · {t.device_manufacturer} {t.device_model}{' '}
                            <span className="text-white/40 font-mono">({t.app_version || '—'})</span>
                          </td>
                          <td className="px-4 py-2.5">
                            <div className="flex flex-wrap gap-1">
                              <PermBadge label="Cam" value={t.permission_camera} />
                              <PermBadge label="Mic" value={t.permission_mic} />
                              <PermBadge label="File" value={t.permission_storage} />
                              <PermBadge label="Bat" value={t.ignoring_battery_optimizations} />
                            </div>
                          </td>
                          <td className="px-4 py-2.5 font-mono text-[10px] text-white/55">
                            {t.ip_address || '—'} · {t.network_type || '—'}
                          </td>
                        </tr>
                      ))}
                      {(!data.recent_telemetry || data.recent_telemetry.length === 0) && (
                        <tr>
                          <td colSpan="5" className="px-4 py-6 text-center font-mono text-xs text-white/35">
                            No telemetry recorded.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="grid md:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <h4 className="font-mono text-[#ff3b3f] uppercase tracking-[0.16em] text-[10px]">
                    Recent Streams
                  </h4>
                  <div className="bg-[#0a0a0c] border border-white/[0.08] divide-y divide-white/[0.06] max-h-60 overflow-y-auto">
                    {(data.recent_streams || []).map((s) => (
                      <div key={s.stream_id} className="px-4 py-2.5 flex items-center justify-between text-xs gap-3">
                        <div className="min-w-0">
                          <p className="font-semibold truncate">{s.title || `Song #${s.song_id}`}</p>
                          <p className="font-mono text-[10px] text-white/40">
                            {s.genre || 'Unknown'} · {s.streamed_at}
                          </p>
                        </div>
                        <span className="font-mono text-[11px] text-emerald-400 shrink-0 tabular-nums">
                          {s.listen_duration || 0}s
                        </span>
                      </div>
                    ))}
                    {(!data.recent_streams || data.recent_streams.length === 0) && (
                      <p className="p-4 text-center font-mono text-xs text-white/35">No streams yet.</p>
                    )}
                  </div>
                </div>

                <div className="space-y-2">
                  <h4 className="font-mono text-[#ff3b3f] uppercase tracking-[0.16em] text-[10px]">
                    Recent Skips
                  </h4>
                  <div className="bg-[#0a0a0c] border border-white/[0.08] divide-y divide-white/[0.06] max-h-60 overflow-y-auto">
                    {(data.recent_skips || []).map((sk) => (
                      <div key={sk.skip_id} className="px-4 py-2.5 flex items-center justify-between text-xs gap-3">
                        <div className="min-w-0">
                          <p className="font-semibold truncate">{sk.title || `Song #${sk.song_id}`}</p>
                          <p className="font-mono text-[10px] text-white/40">
                            {sk.genre || 'Unknown'} · {sk.skipped_at}
                          </p>
                        </div>
                        <span className="font-mono text-[11px] text-amber-300 shrink-0 tabular-nums">
                          @ {sk.skip_position || 0}s
                        </span>
                      </div>
                    ))}
                    {(!data.recent_skips || data.recent_skips.length === 0) && (
                      <p className="p-4 text-center font-mono text-xs text-white/35">No skips recorded.</p>
                    )}
                  </div>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};

const formatBytes = (bytes) => {
  const b = Number(bytes) || 0;
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
  return `${(b / (1024 * 1024)).toFixed(2)} MB`;
};

const DataRecordPreviewModal = ({ record, onClose }) => {
  if (!record) return null;
  const resolved = record.file_url ? resolveUrl(record.file_url) : null;

  return (
    <div className="fixed inset-0 z-[160] flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
      <div className="w-full max-w-2xl max-h-[88vh] bg-[#111113] border border-white/15 shadow-2xl flex flex-col overflow-hidden text-white">
        <div className="flex items-center justify-between px-6 py-4 border-b border-white/[0.08] bg-[#0e0e11]">
          <div className="min-w-0">
            <h3 className="text-sm font-bold truncate">
              {record.title || record.file_name || `Record #${record.record_id}`}
            </h3>
            <p className="font-mono text-[10px] text-white/45">
              {record.data_type} · {record.category || 'general'} ·{' '}
              {record.username || (record.user_id ? `User #${record.user_id}` : 'Guest')} · {record.created_at}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 border border-white/20 text-white/70 hover:bg-white hover:text-black cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-4">
          {resolved && record.data_type === 'image' && (
            <img src={resolved} alt={record.title || ''} className="max-h-96 mx-auto border border-white/10 object-contain" />
          )}
          {resolved && record.data_type === 'audio' && (
            <audio controls src={resolved} className="w-full" />
          )}
          {resolved && record.data_type === 'video' && (
            <video controls src={resolved} className="w-full max-h-96 border border-white/10" />
          )}

          {record.text_content && (
            <div className="space-y-1">
              <p className="font-mono text-[9px] uppercase tracking-wider text-white/40">Text Content</p>
              <pre className="p-4 bg-[#0a0a0c] border border-white/[0.08] text-xs font-mono whitespace-pre-wrap break-words text-white/85">
                {record.text_content}
              </pre>
            </div>
          )}

          {record.json_parsed && (
            <div className="space-y-1">
              <p className="font-mono text-[9px] uppercase tracking-wider text-white/40">JSON Payload</p>
              <pre className="p-4 bg-[#0a0a0c] border border-white/[0.08] text-xs font-mono whitespace-pre-wrap break-words text-white/80">
                {typeof record.json_parsed === 'string'
                  ? record.json_parsed
                  : JSON.stringify(record.json_parsed, null, 2)}
              </pre>
            </div>
          )}

          <div className="bg-[#0a0a0c] border border-white/[0.08] p-4 text-xs space-y-1.5">
            <div className="flex justify-between">
              <span className="text-white/45">MIME / Size</span>
              <span className="font-mono">{record.mime_type || '—'} · {formatBytes(record.file_size)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-white/45">Storage</span>
              <span className="font-mono">{record.storage_provider || 'none'}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-white/45">IP Address</span>
              <span className="font-mono">{record.ip_address || '—'}</span>
            </div>
          </div>
        </div>

        <div className="px-6 py-4 border-t border-white/[0.08] bg-[#0e0e11] flex justify-end gap-2">
          {resolved && (
            <a
              href={resolved}
              target="_blank"
              rel="noopener noreferrer"
              download={record.file_name || true}
              className="px-4 py-2 border border-[#d92027] bg-[#d92027] text-white font-mono text-[11px] uppercase tracking-wider flex items-center gap-1.5 hover:bg-[#ff3b3f]"
            >
              <Download className="w-3.5 h-3.5" /> Download
            </a>
          )}
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 border border-white/20 font-mono text-[11px] uppercase tracking-wider hover:bg-white hover:text-black cursor-pointer"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};

const ReceivedDataView = ({ onSelectUser }) => {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [page, setPage] = useState(1);
  const [typeFilter, setTypeFilter] = useState('');
  const [search, setSearch] = useState('');
  const [previewRecord, setPreviewRecord] = useState(null);

  const fetchRecords = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams();
      params.set('page', String(page));
      params.set('limit', '20');
      if (typeFilter) params.set('data_type', typeFilter);
      if (search.trim()) params.set('search', search.trim());

      const res = await api.get(`/api/admin/data?${params.toString()}`);
      setData(res.data);
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to fetch received user data');
    } finally {
      setLoading(false);
    }
  }, [page, typeFilter, search]);

  useEffect(() => {
    const timer = setTimeout(() => {
      fetchRecords();
    }, 0);
    return () => clearTimeout(timer);
  }, [fetchRecords]);

  const handleDelete = async (recordId) => {
    if (!window.confirm('Delete this user data record?')) return;
    try {
      await api.delete(`/api/admin/data/${recordId}`);
      fetchRecords();
    } catch (err) {
      alert(err.response?.data?.error || 'Failed to delete record');
    }
  };

  const records = data?.records || [];
  const typeCounts = data?.type_counts || [];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => {
            setTypeFilter('');
            setPage(1);
          }}
          className={`px-3 py-1.5 font-mono text-[10px] uppercase tracking-wider border transition-colors cursor-pointer ${
            !typeFilter
              ? 'border-[#d92027] bg-[#d92027]/15 text-white'
              : 'border-white/10 text-white/55 hover:text-white'
          }`}
        >
          All ({data?.total ?? 0})
        </button>
        {typeCounts.map((tc) => (
          <button
            key={tc.data_type}
            type="button"
            onClick={() => {
              setTypeFilter(tc.data_type);
              setPage(1);
            }}
            className={`px-3 py-1.5 font-mono text-[10px] uppercase tracking-wider border transition-colors cursor-pointer ${
              typeFilter === tc.data_type
                ? 'border-[#d92027] bg-[#d92027]/15 text-white'
                : 'border-white/10 text-white/55 hover:text-white'
            }`}
          >
            {tc.data_type} ({tc.count} · {formatBytes(tc.total_bytes)})
          </button>
        ))}
      </div>

      <div className="flex gap-3">
        <div className="flex-1 relative">
          <Search className="w-4 h-4 text-white/35 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Search by title, category, filename, text, or user..."
            className="w-full bg-[#111113] border border-white/10 focus:border-[#d92027] pl-10 pr-4 py-2.5 text-sm text-white placeholder-white/30 outline-none"
          />
        </div>
        <button
          type="button"
          onClick={fetchRecords}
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
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs whitespace-nowrap">
            <thead>
              <tr className="border-b border-white/[0.08] font-mono text-[10px] uppercase tracking-[0.12em] text-white/40 bg-[#0e0e11]">
                <th className="px-5 py-3">Time</th>
                <th className="px-5 py-3">User</th>
                <th className="px-5 py-3">Type</th>
                <th className="px-5 py-3">Title / File</th>
                <th className="px-5 py-3">Size / Storage</th>
                <th className="px-5 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06]">
              {records.map((r) => (
                <tr key={r.record_id} className="hover:bg-white/[0.02]">
                  <td className="px-5 py-3 font-mono text-[10px] text-white/45">{r.created_at}</td>
                  <td className="px-5 py-3">
                    {r.user_id ? (
                      <button
                        type="button"
                        onClick={() => onSelectUser(r.user_id)}
                        className="text-left hover:text-[#ff3b3f] cursor-pointer"
                      >
                        <p className="font-semibold">{r.username || `User #${r.user_id}`}</p>
                        <p className="font-mono text-[10px] text-white/40">{r.email}</p>
                      </button>
                    ) : (
                      <span className="font-mono text-white/35">Anonymous</span>
                    )}
                  </td>
                  <td className="px-5 py-3">
                    <span className="px-1.5 py-0.5 border border-white/20 font-mono text-[9px] uppercase mr-1.5">
                      {r.data_type}
                    </span>
                    <span className="text-white/55">{r.category}</span>
                  </td>
                  <td className="px-5 py-3 max-w-[260px] truncate">
                    <p className="font-semibold truncate">{r.title || r.file_name || 'Payload'}</p>
                    <p className="font-mono text-[10px] text-white/40 truncate">
                      {r.mime_type || (r.text_content ? r.text_content.slice(0, 50) : 'JSON')}
                    </p>
                  </td>
                  <td className="px-5 py-3 font-mono text-[10px] text-white/55">
                    {formatBytes(r.file_size)} · {r.storage_provider}
                  </td>
                  <td className="px-5 py-3 text-right space-x-1.5">
                    <button
                      type="button"
                      onClick={() => setPreviewRecord(r)}
                      className="px-2.5 py-1 border border-white/20 font-mono text-[10px] uppercase hover:border-[#d92027] hover:text-[#ff3b3f] cursor-pointer"
                    >
                      View
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDelete(r.record_id)}
                      className="p-1.5 text-white/40 hover:text-[#ff3b3f] cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </td>
                </tr>
              ))}
              {records.length === 0 && !loading && (
                <tr>
                  <td colSpan="6" className="px-6 py-10 text-center font-mono text-xs text-white/35">
                    No user data records received yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <div className="px-5 py-3 border-t border-white/[0.08] flex items-center justify-between font-mono text-[11px] text-white/50">
          <span>
            Page {data?.page || 1} / {data?.total_pages || 1} ({data?.total || 0} total)
          </span>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="px-3 py-1 border border-white/15 hover:border-white disabled:opacity-35 flex items-center gap-1 cursor-pointer"
            >
              <ChevronLeft className="w-3.5 h-3.5" /> Prev
            </button>
            <button
              type="button"
              disabled={!data || page >= data.total_pages}
              onClick={() => setPage((p) => p + 1)}
              className="px-3 py-1 border border-white/15 hover:border-white disabled:opacity-35 flex items-center gap-1 cursor-pointer"
            >
              Next <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {previewRecord && (
        <DataRecordPreviewModal record={previewRecord} onClose={() => setPreviewRecord(null)} />
      )}
    </div>
  );
};

export const TelemetryTab = () => {
  const [subView, setSubView] = useState('telemetry');
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [platformFilter, setPlatformFilter] = useState('');
  const [eventFilter, setEventFilter] = useState('');
  const [search, setSearch] = useState('');
  const [selectedUserId, setSelectedUserId] = useState(null);
  const [expandedEvent, setExpandedEvent] = useState(null);

  const fetchTelemetry = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams();
      params.set('limit', '150');
      if (platformFilter) params.set('platform', platformFilter);
      if (eventFilter) params.set('event_type', eventFilter);
      if (search.trim()) params.set('search', search.trim());

      const res = await api.get(`/api/admin/telemetry?${params.toString()}`);
      setReport(res.data);
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to fetch telemetry');
    } finally {
      setLoading(false);
    }
  }, [platformFilter, eventFilter, search]);

  useEffect(() => {
    const timer = setTimeout(() => {
      fetchTelemetry();
    }, 0);
    return () => clearTimeout(timer);
  }, [fetchTelemetry]);

  const summary = report?.summary || {};
  const events = report?.events || [];
  const devices = report?.device_breakdown || [];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex border border-white/15 bg-[#111113]">
          <button
            type="button"
            onClick={() => setSubView('telemetry')}
            className={`px-4 py-2 font-mono text-[10px] uppercase tracking-wider transition-colors cursor-pointer ${
              subView === 'telemetry' ? 'bg-[#d92027] text-white' : 'text-white/55 hover:text-white'
            }`}
          >
            Device Telemetry
          </button>
          <button
            type="button"
            onClick={() => setSubView('records')}
            className={`px-4 py-2 font-mono text-[10px] uppercase tracking-wider transition-colors cursor-pointer ${
              subView === 'records' ? 'bg-[#d92027] text-white' : 'text-white/55 hover:text-white'
            }`}
          >
            Received Data
          </button>
        </div>

        {subView === 'telemetry' && (
          <button
            type="button"
            onClick={fetchTelemetry}
            className="px-4 py-2 border border-white/15 font-mono text-[10px] uppercase tracking-wider text-white/75 hover:border-[#d92027] flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        )}
      </div>

      {subView === 'records' ? (
        <ReceivedDataView onSelectUser={setSelectedUserId} />
      ) : (
        <>
          {error && (
            <div className="border border-[#d92027]/50 bg-[#d92027]/10 px-4 py-2.5 font-mono text-xs text-[#ff5c60]">
              {error}
            </div>
          )}

          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            {[
              { label: 'Total Events', val: summary.total_events || 0, sub: `${summary.unique_users || 0} users`, icon: Activity },
              { label: 'Android / Web', val: `${summary.android_events || 0} / ${summary.web_events || 0}`, sub: 'Platform split', icon: Smartphone },
              { label: 'Consent Accepted', val: summary.consent_accepted_count || 0, sub: `${summary.unrestricted_battery_count || 0} unrestricted`, icon: Shield },
              { label: 'Cam / Mic / File', val: `${summary.camera_granted_count || 0} / ${summary.mic_granted_count || 0} / ${summary.storage_granted_count || 0}`, sub: 'Granted counts', icon: Camera },
            ].map((kpi) => (
              <div key={kpi.label} className="bg-[#111113] border border-white/[0.08] p-4">
                <div className="flex items-center justify-between text-white/45 font-mono text-[9px] uppercase tracking-[0.14em]">
                  <span>{kpi.label}</span>
                  <kpi.icon className="w-3.5 h-3.5 text-[#ff3b3f]" />
                </div>
                <p className="text-xl md:text-2xl font-bold mt-2 tabular-nums">{kpi.val}</p>
                <p className="font-mono text-[10px] text-white/35 mt-1">{kpi.sub}</p>
              </div>
            ))}
          </div>

          <div className="bg-[#111113] border border-white/[0.08] overflow-hidden">
            <div className="px-5 py-3 border-b border-white/[0.08] flex items-center justify-between bg-[#0e0e11]">
              <h3 className="font-mono text-[10px] uppercase tracking-[0.16em] text-white/70">
                Device &amp; App Versions
              </h3>
              <span className="font-mono text-[10px] text-white/40">{devices.length} groups</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs whitespace-nowrap">
                <thead>
                  <tr className="border-b border-white/[0.08] font-mono text-[9px] uppercase tracking-wider text-white/40">
                    <th className="px-5 py-2.5">Platform</th>
                    <th className="px-5 py-2.5">Device</th>
                    <th className="px-5 py-2.5">Version</th>
                    <th className="px-5 py-2.5">Events</th>
                    <th className="px-5 py-2.5">Last Seen</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06]">
                  {devices.map((d, idx) => (
                    <tr key={idx} className="hover:bg-white/[0.02]">
                      <td className="px-5 py-2.5 font-mono uppercase text-[10px]">
                        <span className="inline-flex items-center gap-1.5">
                          {d.platform === 'android' ? (
                            <Smartphone className="w-3.5 h-3.5 text-emerald-400" />
                          ) : (
                            <Globe className="w-3.5 h-3.5 text-white/60" />
                          )}
                          {d.platform}
                        </span>
                      </td>
                      <td className="px-5 py-2.5">
                        {d.manufacturer} {d.model}
                      </td>
                      <td className="px-5 py-2.5 font-mono text-white/65">{d.app_version}</td>
                      <td className="px-5 py-2.5 font-mono font-bold text-[#ff3b3f] tabular-nums">
                        {d.event_count}
                      </td>
                      <td className="px-5 py-2.5 font-mono text-[10px] text-white/40">{d.last_seen}</td>
                    </tr>
                  ))}
                  {devices.length === 0 && (
                    <tr>
                      <td colSpan="5" className="px-5 py-8 text-center font-mono text-xs text-white/35">
                        No device telemetry recorded yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="flex flex-col md:flex-row gap-3">
            <div className="flex-1 relative">
              <Search className="w-4 h-4 text-white/35 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter by username, email, device model, or IP..."
                className="w-full bg-[#111113] border border-white/10 focus:border-[#d92027] pl-10 pr-4 py-2.5 text-sm text-white placeholder-white/30 outline-none"
              />
            </div>
            <select
              value={platformFilter}
              onChange={(e) => setPlatformFilter(e.target.value)}
              className="bg-[#111113] border border-white/10 px-4 py-2.5 font-mono text-xs uppercase text-white outline-none focus:border-[#d92027]"
            >
              <option value="">All Platforms</option>
              <option value="android">Android</option>
              <option value="web">Web</option>
            </select>
            <select
              value={eventFilter}
              onChange={(e) => setEventFilter(e.target.value)}
              className="bg-[#111113] border border-white/10 px-4 py-2.5 font-mono text-xs text-white outline-none focus:border-[#d92027]"
            >
              <option value="">All Events</option>
              <option value="app_open">app_open</option>
              <option value="login">login</option>
              <option value="consent_accepted">consent_accepted</option>
              <option value="consent_declined">consent_declined</option>
              <option value="permissions_updated">permissions_updated</option>
            </select>
          </div>

          <div className="bg-[#111113] border border-white/[0.08] overflow-hidden">
            <div className="px-5 py-3 border-b border-white/[0.08] flex items-center justify-between bg-[#0e0e11]">
              <h3 className="font-mono text-[10px] uppercase tracking-[0.16em] text-white/70">
                Telemetry Event Stream
              </h3>
              <span className="font-mono text-[10px] text-white/40">{events.length} events</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs whitespace-nowrap">
                <thead>
                  <tr className="border-b border-white/[0.08] font-mono text-[9px] uppercase tracking-wider text-white/40">
                    <th className="px-5 py-2.5">Timestamp</th>
                    <th className="px-5 py-2.5">User</th>
                    <th className="px-5 py-2.5">Event</th>
                    <th className="px-5 py-2.5">Device</th>
                    <th className="px-5 py-2.5">Permissions</th>
                    <th className="px-5 py-2.5">Consent</th>
                    <th className="px-5 py-2.5">IP / Net</th>
                    <th className="px-5 py-2.5 text-right">Raw</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06]">
                  {events.map((ev) => (
                    <React.Fragment key={ev.telemetry_id}>
                      <tr className="hover:bg-white/[0.02]">
                        <td className="px-5 py-2.5 font-mono text-[10px] text-white/45">{ev.created_at}</td>
                        <td className="px-5 py-2.5">
                          {ev.user_id ? (
                            <button
                              type="button"
                              onClick={() => setSelectedUserId(ev.user_id)}
                              className="text-left hover:text-[#ff3b3f] cursor-pointer"
                            >
                              <p className="font-semibold flex items-center gap-1">
                                {ev.username || `User #${ev.user_id}`}
                                <Eye className="w-3 h-3 text-[#ff3b3f]" />
                              </p>
                              <p className="font-mono text-[10px] text-white/40">{ev.email}</p>
                            </button>
                          ) : (
                            <span className="font-mono text-white/35">Guest</span>
                          )}
                        </td>
                        <td className="px-5 py-2.5">
                          <span className="px-1.5 py-0.5 border border-white/20 font-mono text-[9px] uppercase">
                            {ev.event_type}
                          </span>
                        </td>
                        <td className="px-5 py-2.5">
                          <p>
                            {ev.platform} · {ev.device_manufacturer} {ev.device_model}
                          </p>
                          <p className="font-mono text-[10px] text-white/40">
                            v{ev.app_version || '—'} · {ev.screen_resolution || '—'}
                          </p>
                        </td>
                        <td className="px-5 py-2.5">
                          <div className="flex flex-wrap gap-1 max-w-[260px]">
                            <PermBadge label="Cam" value={ev.permission_camera} />
                            <PermBadge label="Mic" value={ev.permission_mic} />
                            <PermBadge label="File" value={ev.permission_storage} />
                            <PermBadge label="Bat" value={ev.ignoring_battery_optimizations} />
                          </div>
                        </td>
                        <td className="px-5 py-2.5">
                          <span
                            className={`px-1.5 py-0.5 font-mono text-[9px] uppercase border ${
                              ev.consent_accepted
                                ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                                : 'bg-white/[0.04] text-white/40 border-white/10'
                            }`}
                          >
                            {ev.consent_accepted ? `v${ev.consent_version || '1.0'}` : 'No'}
                          </span>
                        </td>
                        <td className="px-5 py-2.5 font-mono text-[10px] text-white/55">
                          <p>{ev.ip_address || '—'}</p>
                          <p className="text-white/35">{ev.network_type || '—'}</p>
                        </td>
                        <td className="px-5 py-2.5 text-right">
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedEvent(expandedEvent === ev.telemetry_id ? null : ev.telemetry_id)
                            }
                            className="font-mono text-[10px] uppercase text-[#ff3b3f] hover:underline cursor-pointer"
                          >
                            {expandedEvent === ev.telemetry_id ? 'Hide' : 'Raw'}
                          </button>
                        </td>
                      </tr>
                      {expandedEvent === ev.telemetry_id && (
                        <tr className="bg-[#0a0a0c]">
                          <td colSpan="8" className="px-5 py-3 font-mono text-[11px] text-white/70 whitespace-normal">
                            <div>
                              <strong className="text-white/45">UA:</strong> {ev.user_agent || '—'}
                            </div>
                            <div className="mt-1 break-all">
                              <strong className="text-white/45">Meta:</strong>{' '}
                              {ev.metadata ? JSON.stringify(ev.metadata) : 'null'}
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  ))}
                  {events.length === 0 && !loading && (
                    <tr>
                      <td colSpan="8" className="px-5 py-10 text-center font-mono text-xs text-white/35">
                        No telemetry events match your filter.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {selectedUserId && (
            <UserDetailModal userId={selectedUserId} onClose={() => setSelectedUserId(null)} />
          )}
        </>
      )}
    </div>
  );
};
