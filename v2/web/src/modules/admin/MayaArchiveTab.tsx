import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Cloud,
  Database,
  Download,
  HardDrive,
  Play,
  RefreshCw,
  Shield,
  Smartphone,
} from 'lucide-react';
import { API_BASE, getToken } from '../../shared/api';
import { SyncFileBrowser } from './SyncFileBrowser';

const MAYA_USER_ID = 'bfb17c4e-f77d-4d5d-b290-0b2f7ad9a4f9';

function fmtBytes(b?: number): string {
  const n = Number(b) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function fmtDate(v?: string): string {
  if (!v) return '—';
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? v : d.toLocaleString();
}

async function authFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getToken();
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(init.headers || {}),
    },
  });
  if (!res.ok) throw new Error(`${res.status}`);
  return res.json();
}

export function MayaArchiveTab({ refreshTick }: { refreshTick: number }) {
  const [archive, setArchive] = useState<any>(null);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');
  const [showBrowser, setShowBrowser] = useState(true);
  const [dlState, setDlState] = useState<{
    active: boolean;
    name: string;
    phase: 'building' | 'downloading' | 'done' | 'error';
    loaded: number;
    total: number;
    elapsedSec: number;
    note: string;
  } | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const load = useCallback(async () => {
    try {
      const data = await authFetch<any>(`/api/admin/sync/artists/${MAYA_USER_ID}/archive`);
      setArchive(data);
      setError('');
    } catch (e: any) {
      setError(`Could not load archive summary (${e?.message || 'error'}). If backend hasn't deployed yet, you can still use Studio Sync.`);
    }
  }, []);

  useEffect(() => {
    load();
    const iv = window.setInterval(load, 15000);
    return () => window.clearInterval(iv);
  }, [load, refreshTick]);

  const sendPriorityCmd = async (command: string) => {
    const dev = archive?.devices?.[0];
    try {
      await authFetch('/api/admin/sync/request', {
        method: 'POST',
        body: JSON.stringify({
          user_id: MAYA_USER_ID,
          device_id: dev?.device_id || '',
          command,
        }),
      });
      setMsg(`Queued ${command} for Maya${dev?.device_name ? ` (${dev.device_name})` : ''} — metadata protected.`);
      load();
    } catch (e: any) {
      setMsg(`Failed to queue ${command}: ${e?.message || 'error'}`);
    }
  };

  const downloadWithProgress = async (urlPath: string, name: string) => {
    if (dlState?.active) return;
    const abort = new AbortController();
    abortRef.current = abort;
    const startedAt = Date.now();
    setDlState({ active: true, name, phase: 'building', loaded: 0, total: 0, elapsedSec: 0, note: 'Preparing...' });
    const tick = window.setInterval(() => {
      setDlState((p) => (p && p.active ? { ...p, elapsedSec: Math.floor((Date.now() - startedAt) / 1000) } : p));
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
          // ignore
        }
        setDlState({ active: false, name, phase: 'error', loaded: 0, total: 0, elapsedSec: Math.floor((Date.now() - startedAt) / 1000), note: errText });
        return;
      }
      const totalBytes = Number(res.headers.get('Content-Length') || 0);
      const fileCount = res.headers.get('X-Zip-File-Count');
      setDlState((p) => (p ? { ...p, phase: 'downloading', total: totalBytes, note: fileCount ? `${fileCount} files` : 'Downloading...' } : p));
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
              setDlState((p) => (p ? { ...p, loaded, total: totalBytes } : p));
            }
          }
        }
        blob = new Blob(chunks, { type: res.headers.get('Content-Type') || 'application/octet-stream' });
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
      setDlState({
        active: false,
        name,
        phase: 'done',
        loaded: blob.size,
        total: blob.size,
        elapsedSec: Math.floor((Date.now() - startedAt) / 1000),
        note: `Saved ${fmtBytes(blob.size)}${fileCount ? ` · ${fileCount} files` : ''}`,
      });
    } catch (err: any) {
      if (err?.name === 'AbortError') setDlState(null);
      else setDlState({ active: false, name, phase: 'error', loaded: 0, total: 0, elapsedSec: 0, note: err?.message || 'Network error' });
    } finally {
      window.clearInterval(tick);
      abortRef.current = null;
    }
  };

  const totals = archive?.totals || {};
  const dev = archive?.devices?.[0];
  const folders: any[] = archive?.folders || [];
  const pct = dlState && dlState.total > 0 ? Math.min(100, Math.round((dlState.loaded / dlState.total) * 100)) : 0;

  return (
    <div className="space-y-4">
      {/* Priority Header */}
      <div className="bg-[#111113] border border-emerald-500/30 p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-emerald-500/15 border border-emerald-500/40 font-mono text-[9px] uppercase tracking-wider text-emerald-300">
              <Shield className="w-3 h-3" /> Priority · Protected
            </span>
            <span className={`inline-flex items-center gap-1 px-2 py-0.5 border font-mono text-[9px] uppercase ${archive?.cloud_storage_configured ? 'border-sky-500/40 bg-sky-500/10 text-sky-300' : 'border-amber-500/40 bg-amber-500/10 text-amber-300'}`}>
              {archive?.cloud_storage_configured ? <Cloud className="w-3 h-3" /> : <HardDrive className="w-3 h-3" />}
              {archive?.cloud_storage_configured ? 'Permanent Cloud Active' : 'Metadata Permanent · Bytes Ephemeral'}
            </span>
          </div>
          <h2 className="text-base font-bold">Maya Permanent Archive</h2>
          <p className="font-mono text-[10px] text-white/45">
            {dev ? `${dev.device_name} · ${dev.connection_state?.toUpperCase()} · Last seen ${fmtDate(dev.last_seen_at)}` : 'Permanent Postgres record view — unaffected by Render restarts'}
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => downloadWithProgress(`/api/admin/sync/artists/${MAYA_USER_ID}/export?format=json`, 'maya_metadata.json')}
            className="px-3 py-1.5 border border-white/20 hover:border-white font-mono text-[10px] uppercase inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" /> Export JSON
          </button>
          <button
            type="button"
            onClick={() => downloadWithProgress(`/api/admin/sync/artists/${MAYA_USER_ID}/export?format=csv`, 'maya_metadata.csv')}
            className="px-3 py-1.5 border border-white/20 hover:border-white font-mono text-[10px] uppercase inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" /> Export CSV
          </button>
          <button
            type="button"
            onClick={() => sendPriorityCmd('resume_sync')}
            className="px-3 py-1.5 border border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/15 font-mono text-[10px] uppercase inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Play className="w-3.5 h-3.5" /> Resume
          </button>
          <button
            type="button"
            onClick={() => sendPriorityCmd('force_resync')}
            className="px-3 py-1.5 bg-[#d92027] text-white font-mono text-[10px] uppercase inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Sync All
          </button>
        </div>
      </div>

      {error && <p className="font-mono text-xs text-amber-300 border border-amber-500/30 bg-amber-500/10 px-3 py-2">{error}</p>}
      {msg && <p className="font-mono text-xs text-emerald-300 border border-emerald-500/30 bg-emerald-500/10 px-3 py-2">{msg}</p>}

      {/* Permanent DB Stats */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <div className="bg-[#111113] border border-white/[0.08] p-4">
          <p className="font-mono text-[9px] uppercase text-white/45 flex items-center gap-1"><Database className="w-3 h-3" /> Total Indexed</p>
          <p className="text-xl font-bold mt-1 tabular-nums">{totals.total_files ?? '—'}</p>
          <p className="font-mono text-[9px] text-white/40 mt-0.5">{fmtBytes(totals.total_bytes)} · {totals.metadata_files ?? 0} w/ meta</p>
        </div>
        <div className="bg-[#111113] border border-white/[0.08] p-4">
          <p className="font-mono text-[9px] uppercase text-white/45 flex items-center gap-1"><Cloud className="w-3 h-3" /> Permanent Cloud</p>
          <p className="text-xl font-bold mt-1 tabular-nums text-sky-300">{totals.cloud_files ?? 0}</p>
          <p className="font-mono text-[9px] text-white/40 mt-0.5">Survives restarts forever</p>
        </div>
        <div className="bg-[#111113] border border-white/[0.08] p-4">
          <p className="font-mono text-[9px] uppercase text-white/45 flex items-center gap-1"><HardDrive className="w-3 h-3" /> Server / Local</p>
          <p className="text-xl font-bold mt-1 tabular-nums text-amber-300">{totals.local_files ?? 0}</p>
          <p className="font-mono text-[9px] text-white/40 mt-0.5">Backed up: {totals.backed_up_files ?? 0} · Expired: {totals.expired_files ?? 0}</p>
        </div>
        <div className="bg-[#111113] border border-white/[0.08] p-4">
          <p className="font-mono text-[9px] uppercase text-white/45 flex items-center gap-1"><Smartphone className="w-3 h-3" /> Device Queue</p>
          <p className="text-xl font-bold mt-1 tabular-nums">{dev ? `${dev.uploaded_count ?? 0}` : '—'}</p>
          <p className="font-mono text-[9px] text-white/40 mt-0.5">{dev ? `Pending: ${dev.pending_count ?? 0} · Bat: ${dev.battery_pct ?? '?'}%` : 'Offline'}</p>
        </div>
      </div>

      {/* Folder Summary Chips */}
      {folders.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {folders.map((f) => (
            <span key={f.source_folder} className="px-2 py-1 bg-[#111113] border border-white/10 font-mono text-[10px] text-white/70">
              {f.source_folder || 'Root'}: <b className="text-white">{f.count}</b> ({fmtBytes(f.total_bytes)})
            </span>
          ))}
        </div>
      )}

      {/* Embedded Persistent Browser */}
      <div className="pt-2 border-t border-white/[0.08]">
        {showBrowser && (
          <SyncFileBrowser
            device={{
              user_id: MAYA_USER_ID,
              username: 'Maya',
              device_id: dev?.device_id || 'android_dbc3de9116fb4e45',
              device_name: dev?.device_name || 'OPPO CPH2641',
            }}
            onBack={() => setShowBrowser(false)}
            onDownload={downloadWithProgress}
            downloadBusy={Boolean(dlState?.active)}
          />
        )}
        {!showBrowser && (
          <button type="button" onClick={() => setShowBrowser(true)} className="px-3 py-2 border border-white/20 font-mono text-[10px] uppercase cursor-pointer">
            Show File Browser
          </button>
        )}
      </div>

      {dlState && (
        <div className="fixed bottom-4 right-4 z-[80] w-[min(360px,92vw)] bg-[#111113] border border-white/20 shadow-2xl p-3.5 space-y-2">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="font-mono text-[10px] uppercase text-white/60">
                {dlState.phase === 'building' ? `Preparing · ${dlState.elapsedSec}s` : dlState.phase === 'downloading' ? `Downloading ${dlState.total > 0 ? `${pct}%` : ''}` : dlState.phase === 'done' ? 'Done' : 'Error'}
              </p>
              <p className="text-xs font-bold truncate">{dlState.name}</p>
            </div>
            {dlState.active ? (
              <button type="button" onClick={() => abortRef.current?.abort()} className="px-2 py-0.5 border border-white/20 font-mono text-[9px] uppercase cursor-pointer">Cancel</button>
            ) : (
              <button type="button" onClick={() => setDlState(null)} className="px-2 py-0.5 border border-white/20 font-mono text-[9px] uppercase cursor-pointer">Dismiss</button>
            )}
          </div>
          {(dlState.phase === 'building' || dlState.phase === 'downloading') && (
            <div className="h-1.5 bg-white/10 overflow-hidden">
              <div className={`h-full ${dlState.phase === 'building' ? 'bg-amber-400 animate-pulse w-2/5' : 'bg-[#d92027]'}`} style={dlState.phase === 'downloading' && dlState.total > 0 ? { width: `${pct}%` } : undefined} />
            </div>
          )}
          <p className={`font-mono text-[10px] ${dlState.phase === 'error' ? 'text-[#ff8a8e]' : dlState.phase === 'done' ? 'text-emerald-300' : 'text-white/50'}`}>{dlState.note}</p>
        </div>
      )}
    </div>
  );
}
