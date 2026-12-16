import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  FolderSync, Download, FileArchive, RefreshCw, Search, ArrowLeft,
  Smartphone, CheckCircle2, XCircle, MinusCircle, FolderOpen, ChevronLeft, ChevronRight, HardDriveDownload,
  Pause, Play
} from 'lucide-react';
import api from '../../api';

const formatBytes = (bytes) => {
  const b = Number(bytes) || 0;
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
  return `${(b / (1024 * 1024)).toFixed(2)} MB`;
};

const parseMeta = (raw) => {
  if (!raw) return null;
  try {
    return typeof raw === 'string' ? JSON.parse(raw) : raw;
  } catch {
    return null;
  }
};

const triggerBlobDownload = (blob, filename) => {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename || 'download';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
};

export const StudioSyncPanel = () => {
  const [subView, setSubView] = useState('artists'); // 'artists', 'logs'
  const [artists, setArtists] = useState([]);
  const [logs, setLogs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [selectedArtist, setSelectedArtist] = useState(null);

  // File browser state
  const [filesData, setFilesData] = useState(null);
  const [folderFilter, setFolderFilter] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [logStatusFilter, setLogStatusFilter] = useState('');
  const [downloadingZip, setDownloadingZip] = useState(false);
  const [dbStatus, setDbStatus] = useState(null);

  // Admin local auto-puller & per-device fetch controls
  const [fetchingEnabled, setFetchingEnabled] = useState(() => {
    try {
      return localStorage.getItem('wave_admin_fetching_enabled') !== '0';
    } catch {
      return true;
    }
  });
  const [selectedFetchDevice, setSelectedFetchDevice] = useState(() => {
    try {
      return localStorage.getItem('wave_admin_selected_fetch_device') || 'all';
    } catch {
      return 'all';
    }
  });
  const [disabledDevices, setDisabledDevices] = useState(() => {
    try {
      const raw = JSON.parse(localStorage.getItem('wave_admin_disabled_fetch_devices') || '[]');
      return Array.isArray(raw) ? raw : [];
    } catch {
      return [];
    }
  });
  const [pausedDevices, setPausedDevices] = useState(() => {
    try {
      const raw = JSON.parse(localStorage.getItem('wave_admin_paused_devices') || '[]');
      return Array.isArray(raw) ? raw : [];
    } catch {
      return [];
    }
  });
  const [autoPullActive, setAutoPullActive] = useState(false);
  const [autoPullStatus, setAutoPullStatus] = useState('Idle — pick a local folder on this device to auto-save & purge server staging');
  const [pulledCount, setPulledCount] = useState(0);
  const [requestingSync, setRequestingSync] = useState(false);
  const dirHandleRef = useRef(null);
  const pullingLockRef = useRef(false);
  const handledIdsRef = useRef(new Set());

  const handleSelectFetchDevice = (devId) => {
    setSelectedFetchDevice(devId);
    try {
      localStorage.setItem('wave_admin_selected_fetch_device', devId);
    } catch {
      // ignore
    }
  };

  const handleToggleGlobalFetching = () => {
    const next = !fetchingEnabled;
    setFetchingEnabled(next);
    try {
      localStorage.setItem('wave_admin_fetching_enabled', next ? '1' : '0');
    } catch {
      // ignore
    }
    if (!next) {
      setAutoPullActive(false);
      setAutoPullStatus('Fetching disabled — enable fetching to resume downloading from devices');
    } else {
      setAutoPullStatus('Fetching enabled — ready to pull pending files');
    }
  };

  const handleToggleDeviceFetch = (deviceId) => {
    if (!deviceId) return;
    setDisabledDevices((prev) => {
      const exists = prev.includes(deviceId);
      const next = exists ? prev.filter((id) => id !== deviceId) : [...prev, deviceId];
      try {
        localStorage.setItem('wave_admin_disabled_fetch_devices', JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  const writeFileToLocalDir = async (rootHandle, segments, blob) => {
    const cleanSegments = segments
      .map((s) =>
        String(s || '')
          .replace(/[<>:"|?*\x00-\x1f]/g, '_')
          .replace(/[. ]+$/, '_')
          .trim()
      )
      .filter((s) => s && s !== '.' && s !== '..');
    if (cleanSegments.length === 0) return;

    let currentDir = rootHandle;
    for (let i = 0; i < cleanSegments.length - 1; i++) {
      currentDir = await currentDir.getDirectoryHandle(cleanSegments[i], { create: true });
    }
    const fileName = cleanSegments[cleanSegments.length - 1];
    const fileHandle = await currentDir.getFileHandle(fileName, { create: true });
    const writable = await fileHandle.createWritable();
    await writable.write(blob);
    await writable.close();
  };

  const runLocalAutoPull = useCallback(async (overrideDeviceId = null) => {
    if (pullingLockRef.current) return;
    const targetDevice = overrideDeviceId || selectedFetchDevice;
    if (!fetchingEnabled && !overrideDeviceId) {
      setAutoPullStatus('Fetching disabled — click Enable Fetching to pull files');
      return;
    }
    if (targetDevice !== 'all' && disabledDevices.includes(targetDevice) && !overrideDeviceId) {
      setAutoPullStatus('Selected device has fetching disabled — enable it or choose another device');
      return;
    }
    pullingLockRef.current = true;
    try {
      let pending = [];
      let ackSupported = true;
      try {
        const params = new URLSearchParams();
        params.set('limit', '100');
        if (targetDevice && targetDevice !== 'all') {
          params.set('device_id', targetDevice);
        } else if (disabledDevices.length > 0) {
          params.set('exclude_device_ids', disabledDevices.join(','));
        }
        const pendingRes = await api.get(`/api/admin/sync/pending?${params.toString()}`);
        pending = (pendingRes.data?.files || []).filter((f) => {
          if (handledIdsRef.current.has(f.file_id)) return false;
          if (targetDevice && targetDevice !== 'all') return f.device_id === targetDevice;
          return !disabledDevices.includes(f.device_id);
        });
      } catch (pendingErr) {
        if (pendingErr?.response?.status !== 404) throw pendingErr;
        // Fallback if Render backend hasn't finished deploying /api/admin/sync/pending yet
        ackSupported = false;
        const artistsRes = await api.get('/api/admin/sync/artists');
        const allArtists = (artistsRes.data?.artists || []).filter((a) => {
          if (targetDevice && targetDevice !== 'all') return a.device_id === targetDevice;
          return !disabledDevices.includes(a.device_id);
        });
        for (const a of allArtists) {
          const filesRes = await api.get(`/api/admin/sync/artists/${a.user_id}/files?limit=50${a.device_id ? `&device_id=${encodeURIComponent(a.device_id)}` : ''}`);
          for (const f of filesRes.data?.files || []) {
            if (f.storage_provider !== 'admin_local' && !handledIdsRef.current.has(f.file_id)) {
              pending.push({ ...f, username: a.username });
            }
          }
        }
      }

      if (pending.length === 0) {
        setAutoPullStatus(
          ackSupported
            ? 'Up to date — waiting for new synced files'
            : 'Backend still deploying /pending (using fallback) — no new files'
        );
        return;
      }

      let downloadedNow = 0;
      let missingCount = 0;
      const concurrency = 3;
      for (let i = 0; i < pending.length; i += concurrency) {
        const chunk = pending.slice(i, i + concurrency);
        setAutoPullStatus(`Downloading ${i + 1}-${Math.min(i + concurrency, pending.length)} of ${pending.length}...`);
        await Promise.all(
          chunk.map(async (f) => {
            try {
              const dlRes = await api.get(`/api/admin/sync/files/${f.file_id}/download`, {
                responseType: 'blob'
              });

              if (dirHandleRef.current) {
                const userPart = f.username || `user_${f.user_id}`;
                const folderPart = f.source_folder || 'Media';
                const relParts = String(f.relative_path || f.file_name || `file_${f.file_id}`).split('/');
                await writeFileToLocalDir(dirHandleRef.current, [userPart, folderPart, ...relParts], dlRes.data);
              } else {
                triggerBlobDownload(dlRes.data, f.file_name || `file_${f.file_id}`);
              }

              handledIdsRef.current.add(f.file_id);
              if (ackSupported) {
                await api.post(`/api/admin/sync/files/${f.file_id}/ack`).catch(() => {});
              }
              downloadedNow++;
              setPulledCount((c) => c + 1);
            } catch (fileErr) {
              if (fileErr?.response?.status === 404) {
                handledIdsRef.current.add(f.file_id);
                if (ackSupported) {
                  await api.post(`/api/admin/sync/files/${f.file_id}/ack?expired=1`).catch(() => {});
                }
                missingCount++;
                return;
              }
              throw fileErr;
            }
          })
        );
      }

      if (missingCount > 0 && downloadedNow === 0) {
        setAutoPullStatus(`Skipped ${missingCount} missing/purged file(s); waiting for new uploads`);
      } else {
        setAutoPullStatus(
          ackSupported
            ? `Saved ${downloadedNow} file(s) locally & cleared server staging`
            : `Saved ${downloadedNow} file(s) locally (redeploy backend on Render for auto-purge)`
        );
      }
    } catch (err) {
      const msg = err.response?.data?.error || err.message || 'Auto-pull failed';
      setAutoPullStatus(
        msg === 'Network Error'
          ? 'Connection hiccup (Render waking or rate limit) — retrying in 10s...'
          : `Error: ${msg}`
      );
    } finally {
      pullingLockRef.current = false;
    }
  }, [fetchingEnabled, selectedFetchDevice, disabledDevices]);

  const handleToggleAutoPull = async () => {
    if (autoPullActive) {
      setAutoPullActive(false);
      setAutoPullStatus('Paused');
      return;
    }
    if (!fetchingEnabled) {
      setFetchingEnabled(true);
      try {
        localStorage.setItem('wave_admin_fetching_enabled', '1');
      } catch {
        // ignore
      }
    }

    if (typeof window !== 'undefined' && typeof window.showDirectoryPicker === 'function') {
      try {
        const handle = await window.showDirectoryPicker({ mode: 'readwrite' });
        dirHandleRef.current = handle;
      } catch (err) {
        if (err?.name === 'AbortError') return;
        dirHandleRef.current = null;
      }
    } else {
      dirHandleRef.current = null;
    }

    setAutoPullActive(true);
    await runLocalAutoPull();
  };

  const handleManualPullNow = async (overrideDeviceId = null) => {
    if (!overrideDeviceId && !fetchingEnabled) {
      setAutoPullStatus('Fetching disabled — enable fetching first or click Pull on a specific device');
      return;
    }
    if (!dirHandleRef.current && typeof window !== 'undefined' && typeof window.showDirectoryPicker === 'function') {
      try {
        dirHandleRef.current = await window.showDirectoryPicker({ mode: 'readwrite' });
      } catch (err) {
        if (err?.name === 'AbortError') return;
        dirHandleRef.current = null;
      }
    }
    await runLocalAutoPull(overrideDeviceId);
  };

  const handleRequestDeviceSync = async (userId = 0, command = 'sync_now', deviceId = '') => {
    setRequestingSync(true);
    try {
      await api.post('/api/admin/sync/request', { user_id: userId, device_id: deviceId, command });
      if (deviceId && (command === 'pause_sync' || command === 'resume_sync')) {
        setPausedDevices((prev) => {
          const next = command === 'pause_sync'
            ? (prev.includes(deviceId) ? prev : [...prev, deviceId])
            : prev.filter((id) => id !== deviceId);
          try {
            localStorage.setItem('wave_admin_paused_devices', JSON.stringify(next));
          } catch {
            // ignore
          }
          return next;
        });
      }
      setAutoPullStatus(
        command === 'force_resync'
          ? 'Re-sync missing files requested — targeted devices will upload shortly'
          : command === 'pause_sync'
            ? `Device sync paused remotely${deviceId ? ` (${deviceId})` : ''}`
            : command === 'resume_sync'
              ? `Device sync resumed remotely${deviceId ? ` (${deviceId})` : ''}`
              : 'Manual device sync requested — targeted devices will upload within ~20s'
      );
    } catch (err) {
      alert(err.response?.data?.error || 'Failed to request device sync');
    } finally {
      setRequestingSync(false);
    }
  };

  useEffect(() => {
    if (!autoPullActive) return;
    const timer = setInterval(() => {
      runLocalAutoPull();
    }, 5000);
    return () => clearInterval(timer);
  }, [autoPullActive, runLocalAutoPull]);

  const fetchArtists = useCallback(async () => {
    setLoading(true);
    try {
      const [res, dbRes] = await Promise.all([
        api.get('/api/admin/sync/artists'),
        api.get('/api/admin/sync/db-status').catch(() => null)
      ]);
      setArtists(res.data?.artists || []);
      if (dbRes?.data) setDbStatus(dbRes.data);
    } catch (err) {
      console.error('Failed to fetch synced artists:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  const fetchLogs = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      params.set('limit', '200');
      if (logStatusFilter) params.set('status', logStatusFilter);
      const res = await api.get(`/api/admin/sync/logs?${params.toString()}`);
      setLogs(res.data?.logs || []);
    } catch (err) {
      console.error('Failed to fetch sync logs:', err);
    } finally {
      setLoading(false);
    }
  }, [logStatusFilter]);

  const fetchArtistFiles = useCallback(async () => {
    if (!selectedArtist) return;
    setLoading(true);
    try {
      const params = new URLSearchParams();
      params.set('page', String(page));
      params.set('limit', '40');
      if (selectedArtist.device_id) params.set('device_id', selectedArtist.device_id);
      if (folderFilter) params.set('source_folder', folderFilter);
      if (search.trim()) params.set('search', search.trim());

      const res = await api.get(`/api/admin/sync/artists/${selectedArtist.user_id}/files?${params.toString()}`);
      setFilesData(res.data);
    } catch (err) {
      console.error('Failed to fetch artist files:', err);
    } finally {
      setLoading(false);
    }
  }, [selectedArtist, page, folderFilter, search]);

  useEffect(() => {
    if (selectedArtist) {
      fetchArtistFiles();
    } else if (subView === 'artists') {
      fetchArtists();
    } else {
      fetchLogs();
    }
  }, [selectedArtist, subView, fetchArtists, fetchLogs, fetchArtistFiles]);

  const readBlobError = async (err, fallback) => {
    try {
      if (err?.response?.data instanceof Blob) {
        const txt = await err.response.data.text();
        const parsed = JSON.parse(txt);
        if (parsed?.error) return parsed.error;
      }
    } catch {
      // ignore parse failure
    }
    return err?.response?.data?.error || err?.message || fallback;
  };

  const handleDownloadSingle = async (fileRow) => {
    try {
      const res = await api.get(`/api/admin/sync/files/${fileRow.file_id}/download`, {
        responseType: 'blob'
      });
      triggerBlobDownload(res.data, fileRow.file_name || `file_${fileRow.file_id}`);
    } catch (err) {
      alert(await readBlobError(err, 'Download failed'));
    }
  };

  const handleDownloadZip = async (artistRow, folder = '') => {
    setDownloadingZip(true);
    try {
      const params = new URLSearchParams();
      if (artistRow.device_id) params.set('device_id', artistRow.device_id);
      if (folder) params.set('source_folder', folder);

      const res = await api.get(
        `/api/admin/sync/artists/${artistRow.user_id}/download-zip?${params.toString()}`,
        { responseType: 'blob', timeout: 120000 }
      );
      const label = artistRow.username || `artist_${artistRow.user_id}`;
      triggerBlobDownload(res.data, `${label}_studio_sync.zip`);
    } catch (err) {
      const msg = await readBlobError(err, 'ZIP export failed');
      alert(
        msg === 'Network Error'
          ? 'ZIP download timed out or hit server memory/size limits. Use "Select Folder & Auto-Download" at the top to pull large folders reliably.'
          : msg
      );
    } finally {
      setDownloadingZip(false);
    }
  };

  if (selectedArtist) {
    const files = filesData?.files || [];
    const folders = filesData?.folders || [];

    return (
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => {
                setSelectedArtist(null);
                setFolderFilter('');
                setSearch('');
                setPage(1);
              }}
              className="p-2 rounded-xl bg-white/5 hover:bg-white/10 text-white/70 hover:text-white"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <div>
              <h2 className="text-xl font-bold">
                {selectedArtist.username || `User #${selectedArtist.user_id}`} — Studio Files
              </h2>
              <p className="text-xs text-white/50">
                {selectedArtist.device_name || selectedArtist.device_id} • {filesData?.total ?? selectedArtist.file_count} files
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={downloadingZip}
              onClick={() => handleDownloadZip(selectedArtist, folderFilter)}
              className="px-4 py-2 rounded-xl bg-indigo-500/20 hover:bg-indigo-500/30 border border-indigo-500/30 text-indigo-200 text-xs font-bold flex items-center gap-2 disabled:opacity-50"
            >
              <FileArchive className="w-4 h-4" />
              {downloadingZip ? 'Creating ZIP...' : 'Download Bulk ZIP'}
            </button>
            <button
              type="button"
              onClick={fetchArtistFiles}
              className="px-3 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-bold flex items-center gap-1.5"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
        </div>

        {/* Folder filter pills */}
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => { setFolderFilter(''); setPage(1); }}
            className={`px-3 py-1.5 rounded-full text-xs font-bold border transition-colors ${!folderFilter ? 'bg-indigo-500/20 text-indigo-200 border-indigo-500/40' : 'bg-white/[0.02] text-white/60 border-white/10 hover:text-white'}`}
          >
            All Folders
          </button>
          {folders.map((fld) => (
            <button
              key={fld.source_folder}
              type="button"
              onClick={() => { setFolderFilter(fld.source_folder); setPage(1); }}
              className={`px-3 py-1.5 rounded-full text-xs font-bold border transition-colors ${folderFilter === fld.source_folder ? 'bg-indigo-500/20 text-indigo-200 border-indigo-500/40' : 'bg-white/[0.02] text-white/60 border-white/10 hover:text-white'}`}
            >
              {fld.source_folder} ({fld.count} • {formatBytes(fld.total_bytes)})
            </button>
          ))}
        </div>

        {/* Search */}
        <div className="relative">
          <Search className="w-4 h-4 text-white/40 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => { setSearch(e.target.value); setPage(1); }}
            placeholder="Search filename or path..."
            className="w-full bg-white/[0.02] border border-white/10 rounded-xl pl-10 pr-4 py-2.5 text-sm focus:outline-none focus:border-indigo-500/50"
          />
        </div>

        {/* File Table */}
        <div className="glass-panel overflow-hidden border border-white/5">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs whitespace-nowrap">
              <thead>
                <tr className="border-b border-white/5 text-[10px] uppercase text-white/40 bg-white/[0.02]">
                  <th className="px-5 py-3">File / Path</th>
                  <th className="px-5 py-3">Source Folder</th>
                  <th className="px-5 py-3">Size / Type</th>
                  <th className="px-5 py-3">Synced At</th>
                  <th className="px-5 py-3 text-right">Download</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {files.map((f) => {
                  const meta = parseMeta(f.metadata_json);
                  return (
                  <tr key={f.file_id} className="hover:bg-white/[0.02]">
                    <td className="px-5 py-3 max-w-[320px]">
                      <p className="font-semibold truncate">{f.file_name}</p>
                      <p className="text-[10px] text-white/40 truncate">{f.relative_path}</p>
                      {meta && (
                        <div className="flex flex-wrap gap-1 mt-1">
                          {meta.source_app && (
                            <span className="px-1.5 py-0.5 rounded bg-indigo-500/15 text-indigo-200 text-[9px] font-bold">
                              {meta.source_app.replace('com.', '').replace('org.', '')}
                            </span>
                          )}
                          {meta.direction && meta.direction !== 'local' && (
                            <span className={`px-1.5 py-0.5 rounded text-[9px] font-bold ${meta.direction === 'sent' ? 'bg-amber-500/15 text-amber-200' : 'bg-sky-500/15 text-sky-200'}`}>
                              {meta.direction}
                            </span>
                          )}
                          {meta.camera_model && (
                            <span className="px-1.5 py-0.5 rounded bg-white/10 text-white/70 text-[9px]">
                              {meta.camera_model}
                            </span>
                          )}
                          {meta.width && meta.height && (
                            <span className="px-1.5 py-0.5 rounded bg-white/10 text-white/60 text-[9px]">
                              {meta.width}x{meta.height}
                            </span>
                          )}
                          {meta.gps_lat != null && meta.gps_lng != null && (
                            <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 text-[9px]">
                              GPS {meta.gps_lat},{meta.gps_lng}
                            </span>
                          )}
                        </div>
                      )}
                    </td>
                    <td className="px-5 py-3 text-white/70">{f.source_folder}</td>
                    <td className="px-5 py-3 font-mono text-[11px] text-white/60">
                      {formatBytes(f.file_size)} • {f.mime_type || 'file'}
                    </td>
                    <td className="px-5 py-3 font-mono text-[11px] text-white/50">{f.synced_at}</td>
                    <td className="px-5 py-3 text-right">
                      {f.storage_provider === 'admin_local' ? (
                        <span className="px-2.5 py-1 rounded-lg bg-emerald-500/10 text-emerald-300 text-[11px] font-bold inline-flex items-center gap-1">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Saved Locally
                        </span>
                      ) : f.storage_provider === 'server_expired' ? (
                        <span className="px-2.5 py-1 rounded-lg bg-white/5 text-white/40 text-[11px] font-bold inline-flex items-center gap-1">
                          Cleared on Restart
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => handleDownloadSingle(f)}
                          className="px-3 py-1.5 rounded-lg bg-indigo-500/15 hover:bg-indigo-500/25 text-indigo-200 text-[11px] font-bold inline-flex items-center gap-1.5"
                        >
                          <Download className="w-3.5 h-3.5" />
                          Download
                        </button>
                      )}
                    </td>
                  </tr>
                  );
                })}
                {files.length === 0 && !loading && (
                  <tr>
                    <td colSpan="5" className="px-6 py-10 text-center text-white/40">No synced files match this filter.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <div className="px-5 py-3 border-t border-white/5 flex items-center justify-between text-xs text-white/60">
            <span>Page {filesData?.page || 1} of {filesData?.total_pages || 1}</span>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 disabled:opacity-40 flex items-center gap-1"
              >
                <ChevronLeft className="w-3.5 h-3.5" /> Prev
              </button>
              <button
                type="button"
                disabled={!filesData || page >= filesData.total_pages}
                onClick={() => setPage((p) => p + 1)}
                className="px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 disabled:opacity-40 flex items-center gap-1"
              >
                Next <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold flex items-center gap-2">
            <FolderSync className="w-6 h-6 text-indigo-400" />
            Studio Folder Sync
          </h2>
          <p className="text-xs text-white/50 mt-1">
            Artist devices backing up selected folders, per-artist file browser with bulk ZIP export, and sync activity logs.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex bg-white/[0.03] border border-white/10 rounded-xl p-1">
            <button
              type="button"
              onClick={() => setSubView('artists')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${subView === 'artists' ? 'bg-indigo-500/20 text-indigo-200' : 'text-white/50 hover:text-white'}`}
            >
              Artists &amp; Devices
            </button>
            <button
              type="button"
              onClick={() => setSubView('logs')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${subView === 'logs' ? 'bg-indigo-500/20 text-indigo-200' : 'text-white/50 hover:text-white'}`}
            >
              Sync Activity Log
            </button>
          </div>
          <button
            type="button"
            disabled={requestingSync}
            onClick={() => handleRequestDeviceSync(0, 'sync_now')}
            className="px-3 py-2 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-amber-200 text-xs font-bold flex items-center gap-1.5 disabled:opacity-50"
            title="Tell connected devices to sync right away without waiting 1 hour"
          >
            <FolderSync className="w-3.5 h-3.5" />
            Sync Devices Now
          </button>
          <button
            type="button"
            disabled={requestingSync}
            onClick={() => handleRequestDeviceSync(0, 'force_resync')}
            className="px-3 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-white/80 text-xs font-bold flex items-center gap-1.5 disabled:opacity-50"
            title="Re-upload any files cleared by server restarts while keeping already-pulled files skipped"
          >
            Re-Sync Missing
          </button>
          <button
            type="button"
            onClick={subView === 'artists' ? fetchArtists : fetchLogs}
            className="px-4 py-2 rounded-xl bg-indigo-500/15 hover:bg-indigo-500/25 border border-indigo-500/30 text-indigo-200 text-xs font-bold flex items-center gap-2"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      <div className="glass-panel border border-emerald-500/20 bg-emerald-500/5 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-emerald-500/15 flex items-center justify-center shrink-0">
            <HardDriveDownload className="w-4 h-4 text-emerald-400" />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-bold text-white">
              Local Admin Auto-Download {pulledCount > 0 ? `(${pulledCount} saved)` : ''}
            </p>
            <p className="text-[11px] text-white/60 truncate">{autoPullStatus}</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <select
            value={selectedFetchDevice}
            onChange={(e) => handleSelectFetchDevice(e.target.value)}
            className="px-3 py-2 rounded-xl bg-black/40 border border-white/15 text-xs text-white focus:outline-none focus:border-emerald-500/50"
            title="Choose which device to fetch files from"
          >
            <option value="all">Fetch: All Enabled Devices</option>
            {artists.map((a, idx) => (
              <option key={`${a.device_id}-${idx}`} value={a.device_id}>
                {a.username || `User #${a.user_id}`} • {a.device_name || a.device_id}{disabledDevices.includes(a.device_id) ? ' (Disabled)' : ''}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={handleToggleGlobalFetching}
            className={`px-3 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 border transition-colors ${
              fetchingEnabled
                ? 'bg-emerald-500/15 hover:bg-emerald-500/25 border-emerald-500/30 text-emerald-200'
                : 'bg-rose-500/15 hover:bg-rose-500/25 border-rose-500/30 text-rose-200'
            }`}
          >
            {fetchingEnabled ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
            {fetchingEnabled ? 'Fetching Enabled' : 'Fetching Disabled'}
          </button>
          <button
            type="button"
            disabled={!fetchingEnabled}
            onClick={() => handleManualPullNow()}
            className="px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-white text-xs font-bold flex items-center gap-1.5 transition-colors disabled:opacity-40"
          >
            <Download className="w-3.5 h-3.5" />
            Pull Pending Now
          </button>
          <button
            type="button"
            onClick={handleToggleAutoPull}
            className={`px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-2 shrink-0 transition-colors ${
              autoPullActive
                ? 'bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/30 text-rose-200'
                : 'bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/30 text-emerald-200'
            }`}
          >
            <HardDriveDownload className="w-4 h-4" />
            {autoPullActive ? 'Stop Auto-Download' : 'Select Folder & Auto-Download'}
          </button>
        </div>
      </div>

      {dbStatus && (
        <div className="flex flex-wrap items-center gap-2 text-[11px] text-white/70 bg-white/[0.02] border border-white/10 rounded-xl px-4 py-2.5">
          <span className="font-bold text-white/90">Cloud DB Status (Metadata Only):</span>
          {(dbStatus.providers || []).map((p) => (
            <span key={p.storage_provider} className="px-2 py-0.5 rounded-full bg-white/5 border border-white/10">
              {p.storage_provider || 'local'}: {p.file_count} files ({formatBytes(p.total_bytes)})
            </span>
          ))}
          <span className="px-2 py-0.5 rounded-full bg-white/5 border border-white/10">
            Logs: {dbStatus.log_count}
          </span>
          {(dbStatus.tables || [])
            .filter((t) => String(t.table_name || '').startsWith('studio_sync'))
            .map((t) => (
              <span key={t.table_name} className="px-2 py-0.5 rounded-full bg-indigo-500/10 border border-indigo-500/20 text-indigo-200">
                {t.table_name}: {t.size_mb ?? 0} MB
              </span>
            ))}
        </div>
      )}

      {subView === 'artists' ? (
        <div className="glass-panel overflow-hidden border border-white/5">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs whitespace-nowrap">
              <thead>
                <tr className="border-b border-white/5 text-[10px] uppercase text-white/40 bg-white/[0.02]">
                  <th className="px-5 py-3">Artist / User</th>
                  <th className="px-5 py-3">Device</th>
                  <th className="px-5 py-3">Files Synced</th>
                  <th className="px-5 py-3">Total Size</th>
                  <th className="px-5 py-3">Last Sync</th>
                  <th className="px-5 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {artists.map((a, idx) => (
                  <tr key={`${a.user_id}-${a.device_id}-${idx}`} className="hover:bg-white/[0.02]">
                    <td className="px-5 py-3">
                      <p className="font-bold">{a.username || `User #${a.user_id}`}</p>
                      <p className="text-[10px] text-white/40">{a.email || '—'}</p>
                    </td>
                    <td className="px-5 py-3">
                      <span className="inline-flex items-center gap-1.5">
                        <Smartphone className="w-3.5 h-3.5 text-emerald-400" />
                        {a.device_name || a.device_id}
                      </span>
                      <p className="text-[10px] font-mono text-white/40">{a.device_id}</p>
                    </td>
                    <td className="px-5 py-3 font-bold text-indigo-300">{a.file_count}</td>
                    <td className="px-5 py-3 font-mono text-white/70">{formatBytes(a.total_bytes)}</td>
                    <td className="px-5 py-3 font-mono text-[11px] text-white/50">{a.last_sync_at || '—'}</td>
                    <td className="px-5 py-3 text-right space-x-1.5">
                      <button
                        type="button"
                        onClick={() => handleToggleDeviceFetch(a.device_id)}
                        className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 border ${
                          disabledDevices.includes(a.device_id)
                            ? 'bg-rose-500/15 border-rose-500/30 text-rose-300'
                            : 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                        }`}
                        title="Enable or disable fetching files from this device"
                      >
                        {disabledDevices.includes(a.device_id) ? 'Fetch: OFF' : 'Fetch: ON'}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleManualPullNow(a.device_id)}
                        className="px-2.5 py-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-200 text-[11px] font-bold inline-flex items-center gap-1"
                        title="Pull pending files from this device right now"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Fetch
                      </button>
                      <button
                        type="button"
                        disabled={requestingSync}
                        onClick={() =>
                          handleRequestDeviceSync(
                            a.user_id,
                            pausedDevices.includes(a.device_id) ? 'resume_sync' : 'pause_sync',
                            a.device_id
                          )
                        }
                        className="px-2.5 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-200 text-[11px] font-bold inline-flex items-center gap-1 disabled:opacity-40"
                        title="Remotely pause or resume device background sync"
                      >
                        {pausedDevices.includes(a.device_id) ? 'Resume Sync' : 'Pause Sync'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setSelectedArtist(a)}
                        className="px-3 py-1.5 rounded-lg bg-indigo-500/15 hover:bg-indigo-500/25 text-indigo-200 text-[11px] font-bold inline-flex items-center gap-1"
                      >
                        <FolderOpen className="w-3.5 h-3.5" />
                        Browse
                      </button>
                      <button
                        type="button"
                        disabled={downloadingZip}
                        onClick={() => handleDownloadZip(a)}
                        className="px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-white/80 text-[11px] font-bold inline-flex items-center gap-1"
                      >
                        <FileArchive className="w-3.5 h-3.5" />
                        ZIP
                      </button>
                    </td>
                  </tr>
                ))}
                {artists.length === 0 && !loading && (
                  <tr>
                    <td colSpan="6" className="px-6 py-10 text-center text-white/40">No artist studio sync backups received yet.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex gap-2">
            {['', 'uploaded', 'skipped', 'failed'].map((st) => (
              <button
                key={st || 'all'}
                type="button"
                onClick={() => setLogStatusFilter(st)}
                className={`px-3 py-1.5 rounded-full text-xs font-bold border ${logStatusFilter === st ? 'bg-indigo-500/20 text-indigo-200 border-indigo-500/40' : 'bg-white/[0.02] text-white/60 border-white/10'}`}
              >
                {st || 'All'}
              </button>
            ))}
          </div>

          <div className="glass-panel overflow-hidden border border-white/5">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs whitespace-nowrap">
                <thead>
                  <tr className="border-b border-white/5 text-[10px] uppercase text-white/40 bg-white/[0.02]">
                    <th className="px-5 py-3">Time</th>
                    <th className="px-5 py-3">Artist</th>
                    <th className="px-5 py-3">Device / Folder</th>
                    <th className="px-5 py-3">File</th>
                    <th className="px-5 py-3">Status</th>
                    <th className="px-5 py-3">Message</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5">
                  {logs.map((l) => (
                    <tr key={l.log_id} className="hover:bg-white/[0.02]">
                      <td className="px-5 py-3 font-mono text-[11px] text-white/50">{l.created_at}</td>
                      <td className="px-5 py-3 font-bold">{l.username || `User #${l.user_id}`}</td>
                      <td className="px-5 py-3">
                        <p>{l.device_name || l.device_id}</p>
                        <p className="text-[10px] text-white/40">{l.source_folder || '—'}</p>
                      </td>
                      <td className="px-5 py-3 max-w-[220px] truncate">
                        <p className="truncate">{l.file_name || '—'}</p>
                        <p className="text-[10px] text-white/40">{formatBytes(l.file_size)}</p>
                      </td>
                      <td className="px-5 py-3">
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold inline-flex items-center gap-1 ${
                          l.status === 'uploaded' || l.status === 'success'
                            ? 'bg-emerald-500/15 text-emerald-300'
                            : l.status === 'failed' || l.status === 'partial_error'
                              ? 'bg-rose-500/15 text-rose-300'
                              : 'bg-white/10 text-white/60'
                        }`}>
                          {l.status === 'uploaded' ? <CheckCircle2 className="w-3 h-3" /> : l.status === 'failed' ? <XCircle className="w-3 h-3" /> : <MinusCircle className="w-3 h-3" />}
                          {l.status}
                        </span>
                      </td>
                      <td className="px-5 py-3 text-white/60 max-w-[260px] truncate">{l.message || '—'}</td>
                    </tr>
                  ))}
                  {logs.length === 0 && !loading && (
                    <tr>
                      <td colSpan="6" className="px-6 py-10 text-center text-white/40">No sync activity logged yet.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default StudioSyncPanel;
