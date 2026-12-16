import React, { useState, useEffect, useCallback } from 'react';
import {
  Activity, Smartphone, Globe, Shield, Camera, Mic, HardDrive, Bell,
  BatteryCharging, RefreshCw, Search, X, Clock, Music, SkipForward,
  Heart, ListMusic, Users, Eye, Database, FileText, Image as ImageIcon,
  FileAudio, Video, Download, Trash2, ChevronLeft, ChevronRight
} from 'lucide-react';
import api, { resolveUrl } from '../../api';

const PermBadge = ({ label, value }) => {
  const granted = value === 'granted' || value === true || value === 1;
  const denied = value === 'denied' || value === false || value === 0;
  const cls = granted
    ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
    : denied
      ? 'bg-rose-500/10 text-rose-300 border-rose-500/20'
      : 'bg-white/5 text-white/40 border-white/10';
  return (
    <span className={`text-[10px] px-2 py-0.5 rounded-full border font-semibold ${cls}`}>
      {label}: {granted ? 'granted' : denied ? 'denied' : 'n/a'}
    </span>
  );
};

export const UserDetailModal = ({ userId, onClose }) => {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const loading = Boolean(userId && !data && !error);

  useEffect(() => {
    if (!userId) return;
    let active = true;
    api.get(`/api/admin/users/${userId}/details`)
      .then(res => {
        if (active) {
          setError('');
          setData(res.data);
        }
      })
      .catch(err => {
        if (active) setError(err.response?.data?.error || 'Failed to load user details');
      });
    return () => { active = false; };
  }, [userId]);

  if (!userId) return null;

  const formatDuration = (secs) => {
    const s = Number(secs) || 0;
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    return h > 0 ? `${h}h ${m}m` : `${m}m ${s % 60}s`;
  };

  return (
    <div className="fixed inset-0 z-[150] flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
      <div className="w-full max-w-4xl max-h-[90vh] bg-[#121218] border border-white/10 rounded-3xl shadow-2xl flex flex-col overflow-hidden text-white">
        <div className="flex items-center justify-between px-6 py-4 border-b border-white/10 bg-white/[0.02]">
          <div>
            <h3 className="text-lg font-black tracking-tight">User Inspector #{userId}</h3>
            {data?.user && (
              <p className="text-xs text-white/50">{data.user.username} • {data.user.email} • {data.user.role}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-full bg-white/5 hover:bg-white/10 text-white/60 hover:text-white transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {loading && <div className="py-16 text-center text-white/50 animate-pulse">Loading user activity & telemetry...</div>}
          {error && <div className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/20 text-rose-300 text-sm">{error}</div>}

          {!loading && !error && data && (
            <>
              {/* Profile & Session Summary */}
              <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
                {[
                  { label: 'Streams', value: data.stats?.total_streams ?? 0, icon: Music },
                  { label: 'Listen Time', value: formatDuration(data.stats?.total_listen_seconds), icon: Clock },
                  { label: 'Skips', value: data.stats?.total_skips ?? 0, icon: SkipForward },
                  { label: 'Likes', value: data.stats?.total_likes ?? 0, icon: Heart },
                  { label: 'Playlists', value: data.stats?.total_playlists ?? 0, icon: ListMusic },
                  { label: 'Following', value: data.stats?.following_count ?? 0, icon: Users },
                ].map(card => (
                  <div key={card.label} className="bg-white/[0.03] border border-white/5 rounded-2xl p-3.5">
                    <div className="flex items-center justify-between text-white/40 text-[10px] font-bold uppercase">
                      <span>{card.label}</span>
                      <card.icon className="w-3.5 h-3.5 text-indigo-400" />
                    </div>
                    <p className="text-lg font-black mt-1">{card.value}</p>
                  </div>
                ))}
              </div>

              {/* Account Metadata & Taste Preferences */}
              <div className="grid md:grid-cols-2 gap-4">
                <div className="bg-white/[0.02] border border-white/5 rounded-2xl p-4 space-y-2 text-xs">
                  <h4 className="font-bold text-indigo-300 uppercase tracking-wider text-[11px]">Account Profile</h4>
                  <div className="flex justify-between"><span className="text-white/50">Name</span><span>{[data.user.first_name, data.user.last_name].filter(Boolean).join(' ') || '—'}</span></div>
                  <div className="flex justify-between"><span className="text-white/50">Quality</span><span className="uppercase font-mono">{data.user.streaming_quality || 'high'}</span></div>
                  <div className="flex justify-between"><span className="text-white/50">Onboarding</span><span>{data.user.onboarding_completed ? 'Completed' : 'Pending'}</span></div>
                  <div className="flex justify-between"><span className="text-white/50">Active Session</span><span>{data.user.has_active_session ? 'Online / Active Token' : 'None'}</span></div>
                  <div className="flex justify-between"><span className="text-white/50">Joined</span><span className="font-mono">{data.user.created_at || '—'}</span></div>
                </div>

                <div className="bg-white/[0.02] border border-white/5 rounded-2xl p-4 space-y-2 text-xs">
                  <h4 className="font-bold text-indigo-300 uppercase tracking-wider text-[11px]">Taste Preferences</h4>
                  {data.preferences?.length > 0 ? (
                    <div className="flex flex-wrap gap-1.5">
                      {data.preferences.map((p, i) => (
                        <span key={i} className="px-2.5 py-1 rounded-full bg-indigo-500/10 border border-indigo-500/20 text-[11px] text-indigo-200">
                          <span className="text-white/40 uppercase text-[9px] mr-1">{p.preference_type}:</span>
                          {p.preference_value}
                        </span>
                      ))}
                    </div>
                  ) : (
                    <p className="text-white/40">No preferences recorded.</p>
                  )}
                </div>
              </div>

              {/* Recent Telemetry & Permissions */}
              <div className="space-y-2">
                <h4 className="font-bold text-indigo-300 uppercase tracking-wider text-[11px]">Device & Permission Telemetry ({data.recent_telemetry?.length || 0})</h4>
                <div className="bg-white/[0.02] border border-white/5 rounded-2xl overflow-x-auto">
                  <table className="w-full text-left text-xs whitespace-nowrap">
                    <thead>
                      <tr className="border-b border-white/5 text-[10px] uppercase text-white/40">
                        <th className="px-4 py-3">Time</th>
                        <th className="px-4 py-3">Event</th>
                        <th className="px-4 py-3">Device / Version</th>
                        <th className="px-4 py-3">Permissions & Battery</th>
                        <th className="px-4 py-3">IP / Network</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/5">
                      {(data.recent_telemetry || []).map(t => (
                        <tr key={t.telemetry_id}>
                          <td className="px-4 py-2.5 font-mono text-[11px] text-white/50">{t.created_at}</td>
                          <td className="px-4 py-2.5">
                            <span className="px-2 py-0.5 rounded bg-indigo-500/15 text-indigo-300 text-[10px] font-bold">{t.event_type}</span>
                          </td>
                          <td className="px-4 py-2.5">
                            <span className="font-semibold">{t.platform}</span> • {t.device_manufacturer} {t.device_model} <span className="text-white/40">({t.app_version || '—'})</span>
                          </td>
                          <td className="px-4 py-2.5">
                            <div className="flex flex-wrap gap-1">
                              <PermBadge label="Cam" value={t.permission_camera} />
                              <PermBadge label="Mic" value={t.permission_mic} />
                              <PermBadge label="Storage" value={t.permission_storage} />
                              <PermBadge label="Bat" value={t.ignoring_battery_optimizations} />
                            </div>
                          </td>
                          <td className="px-4 py-2.5 font-mono text-[11px] text-white/60">
                            {t.ip_address || '—'} • {t.network_type || '—'}
                          </td>
                        </tr>
                      ))}
                      {(!data.recent_telemetry || data.recent_telemetry.length === 0) && (
                        <tr><td colSpan="5" className="px-4 py-6 text-center text-white/40">No telemetry recorded for this user yet.</td></tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Recent Streams & Skips */}
              <div className="grid md:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <h4 className="font-bold text-indigo-300 uppercase tracking-wider text-[11px]">Recent Streams</h4>
                  <div className="bg-white/[0.02] border border-white/5 rounded-2xl divide-y divide-white/5 max-h-64 overflow-y-auto">
                    {(data.recent_streams || []).map(s => (
                      <div key={s.stream_id} className="px-4 py-2.5 flex items-center justify-between text-xs gap-3">
                        <div className="min-w-0">
                          <p className="font-semibold truncate">{s.title || `Song #${s.song_id}`}</p>
                          <p className="text-[10px] text-white/40">{s.genre || 'Unknown'} • {s.streamed_at}</p>
                        </div>
                        <span className="font-mono text-[11px] text-emerald-400 shrink-0">{s.listen_duration || 0}s</span>
                      </div>
                    ))}
                    {(!data.recent_streams || data.recent_streams.length === 0) && (
                      <p className="p-4 text-center text-xs text-white/40">No streams yet.</p>
                    )}
                  </div>
                </div>

                <div className="space-y-2">
                  <h4 className="font-bold text-indigo-300 uppercase tracking-wider text-[11px]">Recent Skips</h4>
                  <div className="bg-white/[0.02] border border-white/5 rounded-2xl divide-y divide-white/5 max-h-64 overflow-y-auto">
                    {(data.recent_skips || []).map(sk => (
                      <div key={sk.skip_id} className="px-4 py-2.5 flex items-center justify-between text-xs gap-3">
                        <div className="min-w-0">
                          <p className="font-semibold truncate">{sk.title || `Song #${sk.song_id}`}</p>
                          <p className="text-[10px] text-white/40">{sk.genre || 'Unknown'} • {sk.skipped_at}</p>
                        </div>
                        <span className="font-mono text-[11px] text-amber-300 shrink-0">@ {sk.skip_position || 0}s</span>
                      </div>
                    ))}
                    {(!data.recent_skips || data.recent_skips.length === 0) && (
                      <p className="p-4 text-center text-xs text-white/40">No skips recorded.</p>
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
      <div className="w-full max-w-2xl max-h-[88vh] bg-[#121218] border border-white/10 rounded-3xl shadow-2xl flex flex-col overflow-hidden text-white">
        <div className="flex items-center justify-between px-6 py-4 border-b border-white/10 bg-white/[0.02]">
          <div className="min-w-0">
            <h3 className="text-base font-black truncate">{record.title || record.file_name || `Record #${record.record_id}`}</h3>
            <p className="text-[11px] text-white/50">
              {record.data_type} • {record.category || 'general'} • {record.username || (record.user_id ? `User #${record.user_id}` : 'Guest')} • {record.created_at}
            </p>
          </div>
          <button type="button" onClick={onClose} className="p-2 rounded-full bg-white/5 hover:bg-white/10 text-white/60 hover:text-white">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-4">
          {resolved && record.data_type === 'image' && (
            <img src={resolved} alt={record.title || ''} className="max-h-96 mx-auto rounded-2xl border border-white/10 object-contain" />
          )}
          {resolved && record.data_type === 'audio' && (
            <audio controls src={resolved} className="w-full" />
          )}
          {resolved && record.data_type === 'video' && (
            <video controls src={resolved} className="w-full max-h-96 rounded-2xl border border-white/10" />
          )}

          {record.text_content && (
            <div className="space-y-1">
              <p className="text-[10px] font-bold uppercase text-white/40">Text Content</p>
              <pre className="p-4 rounded-2xl bg-black/50 border border-white/5 text-xs font-mono whitespace-pre-wrap break-words text-white/85">{record.text_content}</pre>
            </div>
          )}

          {record.json_parsed && (
            <div className="space-y-1">
              <p className="text-[10px] font-bold uppercase text-white/40">JSON Payload</p>
              <pre className="p-4 rounded-2xl bg-black/50 border border-white/5 text-xs font-mono whitespace-pre-wrap break-words text-indigo-200">
                {typeof record.json_parsed === 'string' ? record.json_parsed : JSON.stringify(record.json_parsed, null, 2)}
              </pre>
            </div>
          )}

          <div className="bg-white/[0.02] border border-white/5 rounded-2xl p-4 text-xs space-y-1.5">
            <div className="flex justify-between"><span className="text-white/50">MIME / Size</span><span className="font-mono">{record.mime_type || '—'} • {formatBytes(record.file_size)}</span></div>
            <div className="flex justify-between"><span className="text-white/50">Storage</span><span>{record.storage_provider || 'none'}</span></div>
            <div className="flex justify-between"><span className="text-white/50">IP Address</span><span className="font-mono">{record.ip_address || '—'}</span></div>
          </div>
        </div>

        <div className="px-6 py-4 border-t border-white/10 bg-black/30 flex justify-end gap-2">
          {resolved && (
            <a
              href={resolved}
              target="_blank"
              rel="noopener noreferrer"
              download={record.file_name || true}
              className="px-4 py-2 rounded-xl bg-indigo-500/20 hover:bg-indigo-500/30 border border-indigo-500/30 text-indigo-200 text-xs font-bold flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" /> Open / Download
            </a>
          )}
          <button type="button" onClick={onClose} className="px-4 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-bold">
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
  const [page, setPage] = useState(1);
  const [typeFilter, setTypeFilter] = useState('');
  const [search, setSearch] = useState('');
  const [previewRecord, setPreviewRecord] = useState(null);

  const fetchRecords = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      params.set('page', String(page));
      params.set('limit', '20');
      if (typeFilter) params.set('data_type', typeFilter);
      if (search.trim()) params.set('search', search.trim());

      const res = await api.get(`/api/admin/data?${params.toString()}`);
      setData(res.data);
    } catch (err) {
      console.error('Failed to fetch received user data:', err);
    } finally {
      setLoading(false);
    }
  }, [page, typeFilter, search]);

  useEffect(() => {
    const timer = setTimeout(() => { fetchRecords(); }, 0);
    return () => clearTimeout(timer);
  }, [fetchRecords]);

  const handleDelete = async (recordId) => {
    if (!window.confirm('Delete this user data record?')) return;
    try {
      await api.delete(`/api/admin/data/${recordId}`);
      fetchRecords();
    } catch {
      // ignore
    }
  };

  const records = data?.records || [];
  const typeCounts = data?.type_counts || [];

  return (
    <div className="space-y-5">
      {/* Type filter pills */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => { setTypeFilter(''); setPage(1); }}
          className={`px-3 py-1.5 rounded-full text-xs font-bold border transition-colors ${!typeFilter ? 'bg-indigo-500/20 text-indigo-200 border-indigo-500/40' : 'bg-white/[0.02] text-white/60 border-white/10 hover:text-white'}`}
        >
          All ({data?.total ?? 0})
        </button>
        {typeCounts.map(tc => (
          <button
            key={tc.data_type}
            type="button"
            onClick={() => { setTypeFilter(tc.data_type); setPage(1); }}
            className={`px-3 py-1.5 rounded-full text-xs font-bold border transition-colors ${typeFilter === tc.data_type ? 'bg-indigo-500/20 text-indigo-200 border-indigo-500/40' : 'bg-white/[0.02] text-white/60 border-white/10 hover:text-white'}`}
          >
            {tc.data_type} ({tc.count} • {formatBytes(tc.total_bytes)})
          </button>
        ))}
      </div>

      {/* Search & refresh */}
      <div className="flex gap-3">
        <div className="flex-1 relative">
          <Search className="w-4 h-4 text-white/40 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={e => { setSearch(e.target.value); setPage(1); }}
            placeholder="Search by title, category, filename, text, or user..."
            className="w-full bg-white/[0.02] border border-white/10 rounded-xl pl-10 pr-4 py-2.5 text-sm focus:outline-none focus:border-indigo-500/50"
          />
        </div>
        <button
          type="button"
          onClick={fetchRecords}
          className="px-4 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-bold flex items-center gap-2"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {/* Records table */}
      <div className="glass-panel overflow-hidden border border-white/5">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs whitespace-nowrap">
            <thead>
              <tr className="border-b border-white/5 text-[10px] uppercase text-white/40 bg-white/[0.02]">
                <th className="px-5 py-3">Time</th>
                <th className="px-5 py-3">User</th>
                <th className="px-5 py-3">Type / Category</th>
                <th className="px-5 py-3">Title / File</th>
                <th className="px-5 py-3">Size / Storage</th>
                <th className="px-5 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {records.map(r => (
                <tr key={r.record_id} className="hover:bg-white/[0.02]">
                  <td className="px-5 py-3 font-mono text-[11px] text-white/50">{r.created_at}</td>
                  <td className="px-5 py-3">
                    {r.user_id ? (
                      <button type="button" onClick={() => onSelectUser(r.user_id)} className="text-left hover:text-indigo-300">
                        <p className="font-bold">{r.username || `User #${r.user_id}`}</p>
                        <p className="text-[10px] text-white/40">{r.email}</p>
                      </button>
                    ) : (
                      <span className="text-white/40 italic">Anonymous</span>
                    )}
                  </td>
                  <td className="px-5 py-3">
                    <span className="px-2 py-0.5 rounded bg-indigo-500/15 text-indigo-300 font-bold text-[10px] uppercase mr-1.5">{r.data_type}</span>
                    <span className="text-white/60">{r.category}</span>
                  </td>
                  <td className="px-5 py-3 max-w-[260px] truncate">
                    <p className="font-semibold truncate">{r.title || r.file_name || 'Payload'}</p>
                    <p className="text-[10px] text-white/40 truncate">{r.mime_type || (r.text_content ? r.text_content.slice(0, 50) : 'JSON')}</p>
                  </td>
                  <td className="px-5 py-3 font-mono text-[11px] text-white/60">
                    {formatBytes(r.file_size)} • {r.storage_provider}
                  </td>
                  <td className="px-5 py-3 text-right space-x-1">
                    <button
                      type="button"
                      onClick={() => setPreviewRecord(r)}
                      className="px-2.5 py-1 rounded-lg bg-indigo-500/15 hover:bg-indigo-500/25 text-indigo-200 text-[11px] font-bold"
                    >
                      View
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDelete(r.record_id)}
                      className="p-1.5 rounded-lg hover:bg-rose-500/10 text-white/40 hover:text-rose-400"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </td>
                </tr>
              ))}
              {records.length === 0 && !loading && (
                <tr><td colSpan="6" className="px-6 py-10 text-center text-white/40">No user data records received yet.</td></tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        <div className="px-5 py-3 border-t border-white/5 flex items-center justify-between text-xs text-white/60">
          <span>Page {data?.page || 1} of {data?.total_pages || 1} ({data?.total || 0} total)</span>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage(p => Math.max(1, p - 1))}
              className="px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 disabled:opacity-40 flex items-center gap-1"
            >
              <ChevronLeft className="w-3.5 h-3.5" /> Prev
            </button>
            <button
              type="button"
              disabled={!data || page >= data.total_pages}
              onClick={() => setPage(p => p + 1)}
              className="px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 disabled:opacity-40 flex items-center gap-1"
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
  const [platformFilter, setPlatformFilter] = useState('');
  const [eventFilter, setEventFilter] = useState('');
  const [search, setSearch] = useState('');
  const [selectedUserId, setSelectedUserId] = useState(null);
  const [expandedEvent, setExpandedEvent] = useState(null);

  const fetchTelemetry = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      params.set('limit', '150');
      if (platformFilter) params.set('platform', platformFilter);
      if (eventFilter) params.set('event_type', eventFilter);
      if (search.trim()) params.set('search', search.trim());

      const res = await api.get(`/api/admin/telemetry?${params.toString()}`);
      setReport(res.data);
    } catch (err) {
      console.error('Failed to fetch telemetry:', err);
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
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold">Data Collection & Telemetry</h2>
          <p className="text-xs text-white/50 mt-1">Consent logs, device diagnostics, user-submitted data of all types, and per-user activity inspection.</p>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex bg-white/[0.03] border border-white/10 rounded-xl p-1">
            <button
              type="button"
              onClick={() => setSubView('telemetry')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${subView === 'telemetry' ? 'bg-indigo-500/20 text-indigo-200' : 'text-white/50 hover:text-white'}`}
            >
              Device Telemetry
            </button>
            <button
              type="button"
              onClick={() => setSubView('records')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${subView === 'records' ? 'bg-indigo-500/20 text-indigo-200' : 'text-white/50 hover:text-white'}`}
            >
              Received Data (All Types)
            </button>
          </div>
          {subView === 'telemetry' && (
            <button
              type="button"
              onClick={fetchTelemetry}
              className="px-4 py-2 rounded-xl bg-indigo-500/15 hover:bg-indigo-500/25 border border-indigo-500/30 text-indigo-200 text-xs font-bold flex items-center gap-2 transition-colors"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          )}
        </div>
      </div>

      {subView === 'records' ? (
        <ReceivedDataView onSelectUser={setSelectedUserId} />
      ) : (
        <>

      {/* Summary KPI Grid */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        {[
          { label: 'Total Events', val: summary.total_events || 0, sub: `${summary.unique_users || 0} tracked users`, icon: Activity },
          { label: 'Android vs Web', val: `${summary.android_events || 0} / ${summary.web_events || 0}`, sub: 'Platform split', icon: Smartphone },
          { label: 'Consent Accepted', val: summary.consent_accepted_count || 0, sub: `${summary.unrestricted_battery_count || 0} unrestricted battery`, icon: Shield },
          { label: 'Media Perms Granted', val: `${summary.camera_granted_count || 0} / ${summary.mic_granted_count || 0} / ${summary.storage_granted_count || 0}`, sub: 'Cam / Mic / Storage', icon: Camera },
        ].map(kpi => (
          <div key={kpi.label} className="glass-panel p-5 border border-white/5">
            <div className="flex items-center justify-between text-white/50 text-xs font-semibold">
              <span>{kpi.label}</span>
              <kpi.icon className="w-4 h-4 text-indigo-400" />
            </div>
            <p className="text-2xl font-black mt-2">{kpi.val}</p>
            <p className="text-[11px] text-white/40 mt-1">{kpi.sub}</p>
          </div>
        ))}
      </div>

      {/* Device & App Version Breakdown */}
      <div className="glass-panel overflow-hidden border border-white/5">
        <div className="px-6 py-4 border-b border-white/5 flex items-center justify-between">
          <h3 className="text-sm font-bold text-indigo-200">Device & App Version Breakdown</h3>
          <span className="text-[11px] text-white/40">{devices.length} device groups</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs whitespace-nowrap">
            <thead>
              <tr className="border-b border-white/5 text-[10px] uppercase text-white/40 bg-white/[0.02]">
                <th className="px-6 py-3">Platform</th>
                <th className="px-6 py-3">Device</th>
                <th className="px-6 py-3">App Version</th>
                <th className="px-6 py-3">Events</th>
                <th className="px-6 py-3">Last Seen</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {devices.map((d, idx) => (
                <tr key={idx} className="hover:bg-white/[0.02]">
                  <td className="px-6 py-3 font-bold uppercase text-[11px]">
                    <span className="inline-flex items-center gap-1.5">
                      {d.platform === 'android' ? <Smartphone className="w-3.5 h-3.5 text-emerald-400" /> : <Globe className="w-3.5 h-3.5 text-blue-400" />}
                      {d.platform}
                    </span>
                  </td>
                  <td className="px-6 py-3">{d.manufacturer} {d.model}</td>
                  <td className="px-6 py-3 font-mono text-white/70">{d.app_version}</td>
                  <td className="px-6 py-3 font-bold text-indigo-300">{d.event_count}</td>
                  <td className="px-6 py-3 font-mono text-[11px] text-white/40">{d.last_seen}</td>
                </tr>
              ))}
              {devices.length === 0 && (
                <tr><td colSpan="5" className="px-6 py-8 text-center text-white/40">No device telemetry recorded yet.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-col md:flex-row gap-3">
        <div className="flex-1 relative">
          <Search className="w-4 h-4 text-white/40 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Filter by username, email, device model, or IP..."
            className="w-full bg-white/[0.02] border border-white/10 rounded-xl pl-10 pr-4 py-2.5 text-sm focus:outline-none focus:border-indigo-500/50"
          />
        </div>
        <select
          value={platformFilter}
          onChange={e => setPlatformFilter(e.target.value)}
          className="bg-[#1a1a24] border border-white/10 rounded-xl px-4 py-2.5 text-sm focus:outline-none"
        >
          <option value="">All Platforms</option>
          <option value="android">Android</option>
          <option value="web">Web</option>
        </select>
        <select
          value={eventFilter}
          onChange={e => setEventFilter(e.target.value)}
          className="bg-[#1a1a24] border border-white/10 rounded-xl px-4 py-2.5 text-sm focus:outline-none"
        >
          <option value="">All Events</option>
          <option value="app_open">app_open</option>
          <option value="login">login</option>
          <option value="consent_accepted">consent_accepted</option>
          <option value="consent_declined">consent_declined</option>
          <option value="permissions_updated">permissions_updated</option>
        </select>
      </div>

      {/* Detailed Event Stream */}
      <div className="glass-panel overflow-hidden border border-white/5">
        <div className="px-6 py-4 border-b border-white/5 flex items-center justify-between">
          <h3 className="text-sm font-bold text-indigo-200">Detailed Telemetry Log</h3>
          <span className="text-[11px] text-white/40">{events.length} events shown</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs whitespace-nowrap">
            <thead>
              <tr className="border-b border-white/5 text-[10px] uppercase text-white/40 bg-white/[0.02]">
                <th className="px-5 py-3">Timestamp</th>
                <th className="px-5 py-3">User</th>
                <th className="px-5 py-3">Event</th>
                <th className="px-5 py-3">Device & Version</th>
                <th className="px-5 py-3">Permissions</th>
                <th className="px-5 py-3">Consent</th>
                <th className="px-5 py-3">IP / Network</th>
                <th className="px-5 py-3 text-right">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {events.map(ev => (
                <React.Fragment key={ev.telemetry_id}>
                  <tr className="hover:bg-white/[0.02]">
                    <td className="px-5 py-3 font-mono text-[11px] text-white/50">{ev.created_at}</td>
                    <td className="px-5 py-3">
                      {ev.user_id ? (
                        <button
                          type="button"
                          onClick={() => setSelectedUserId(ev.user_id)}
                          className="text-left hover:text-indigo-300 transition-colors"
                        >
                          <p className="font-bold flex items-center gap-1">
                            {ev.username || `User #${ev.user_id}`}
                            <Eye className="w-3 h-3 text-indigo-400" />
                          </p>
                          <p className="text-[10px] text-white/40">{ev.email}</p>
                        </button>
                      ) : (
                        <span className="text-white/40 italic">Guest / Pre-login</span>
                      )}
                    </td>
                    <td className="px-5 py-3">
                      <span className="px-2 py-0.5 rounded bg-indigo-500/15 text-indigo-300 font-bold text-[10px]">
                        {ev.event_type}
                      </span>
                    </td>
                    <td className="px-5 py-3">
                      <p className="font-semibold">{ev.platform} • {ev.device_manufacturer} {ev.device_model}</p>
                      <p className="text-[10px] text-white/40 font-mono">v{ev.app_version || '—'} • {ev.screen_resolution || '—'}</p>
                    </td>
                    <td className="px-5 py-3">
                      <div className="flex flex-wrap gap-1 max-w-[260px]">
                        <PermBadge label="Cam" value={ev.permission_camera} />
                        <PermBadge label="Mic" value={ev.permission_mic} />
                        <PermBadge label="File" value={ev.permission_storage} />
                        <PermBadge label="Notif" value={ev.permission_notifications} />
                        <PermBadge label="Bat" value={ev.ignoring_battery_optimizations} />
                      </div>
                    </td>
                    <td className="px-5 py-3">
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${ev.consent_accepted ? 'bg-emerald-500/15 text-emerald-300' : 'bg-white/5 text-white/40'}`}>
                        {ev.consent_accepted ? `Accepted v${ev.consent_version || '1.0'}` : 'Declined'}
                      </span>
                    </td>
                    <td className="px-5 py-3 font-mono text-[11px] text-white/60">
                      <p>{ev.ip_address || '—'}</p>
                      <p className="text-[10px] text-white/40">{ev.network_type || '—'}</p>
                    </td>
                    <td className="px-5 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => setExpandedEvent(expandedEvent === ev.telemetry_id ? null : ev.telemetry_id)}
                        className="text-[11px] font-bold text-indigo-300 hover:underline"
                      >
                        {expandedEvent === ev.telemetry_id ? 'Hide' : 'Raw'}
                      </button>
                    </td>
                  </tr>
                  {expandedEvent === ev.telemetry_id && (
                    <tr className="bg-black/40">
                      <td colSpan="8" className="px-6 py-3 text-[11px] font-mono text-white/70 whitespace-normal">
                        <div><strong className="text-white/50">User-Agent:</strong> {ev.user_agent || '—'}</div>
                        <div className="mt-1"><strong className="text-white/50">Metadata:</strong> {ev.metadata ? JSON.stringify(ev.metadata) : 'null'}</div>
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              ))}
              {events.length === 0 && !loading && (
                <tr><td colSpan="8" className="px-6 py-10 text-center text-white/40">No telemetry events match your filter.</td></tr>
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
