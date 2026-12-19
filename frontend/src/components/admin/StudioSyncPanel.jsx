import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  FolderSync, Download, FileArchive, RefreshCw, Search, ArrowLeft,
  Smartphone, CheckCircle2, XCircle, MinusCircle, FolderOpen,
  ChevronLeft, ChevronRight, HardDriveDownload, Pause, Play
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
  const [subView, setSubView] = useState('artists');
  const [artists, setArtists] = useState([]);
  const [logs, setLogs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selectedArtist, setSelectedArtist] = useState(null);

  const [filesData, setFilesData] = useState(null);
  const [folderFilter, setFolderFilter] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [logStatusFilter, setLogStatusFilter] = useState('');
  const [downloadingZip, setDownloadingZip] = useState(false);
  const [dbStatus, setDbStatus] = useState(null);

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
  const [autoPullStatus, setAutoPullStatus] = useState(
    'Idle — pick a local folder to auto-save & purge server staging'
  );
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
      setAutoPullStatus('Fetching disabled — enable fetching to resume pulling files');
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
          .replace(/[<>:"|?*]/g, '_')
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

  const runLocalAutoPull = useCallback(
    async (overrideDeviceId = null) => {
      if (pullingLockRef.current) return;
      const targetDevice = overrideDeviceId || selectedFetchDevice;
      if (!fetchingEnabled && !overrideDeviceId) {
        setAutoPullStatus('Fetching disabled — enable fetching first');
        return;
      }
      if (targetDevice !== 'all' && disabledDevices.includes(targetDevice) && !overrideDeviceId) {
        setAutoPullStatus('Selected device has fetching disabled');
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
          ackSupported = false;
          const artistsRes = await api.get('/api/admin/sync/artists');
          const allArtists = (artistsRes.data?.artists || []).filter((a) => {
            if (targetDevice && targetDevice !== 'all') return a.device_id === targetDevice;
            return !disabledDevices.includes(a.device_id);
          });
          for (const a of allArtists) {
            const q = a.device_id ? `&device_id=${encodeURIComponent(a.device_id)}` : '';
            const filesRes = await api.get(`/api/admin/sync/artists/${a.user_id}/files?limit=50${q}`);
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
              : 'Using fallback (no /pending endpoint) — no new files'
          );
          return;
        }

        let downloadedNow = 0;
        let missingCount = 0;
        let failedCount = 0;
        const concurrency = 3;

        for (let i = 0; i < pending.length; i += concurrency) {
          const chunk = pending.slice(i, i + concurrency);
          setAutoPullStatus(
            `Downloading ${i + 1}-${Math.min(i + concurrency, pending.length)} of ${pending.length}...`
          );
          await Promise.all(
            chunk.map(async (f) => {
              try {
                const dlRes = await api.get(`/api/admin/sync/files/${f.file_id}/download`, {
                  responseType: 'blob',
                });
                if (dirHandleRef.current) {
                  const userPart = f.username || `user_${f.user_id}`;
                  const folderPart = f.source_folder || 'Media';
                  const relParts = String(f.relative_path || f.file_name || `file_${f.file_id}`).split('/');
                  await writeFileToLocalDir(
                    dirHandleRef.current,
                    [userPart, folderPart, ...relParts],
                    dlRes.data
                  );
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
                } else {
                  // Do not abort the rest of the batch when a single file fails
                  failedCount++;
                }
              }
            })
          );
        }

        if (failedCount > 0 && downloadedNow === 0) {
          setAutoPullStatus(`Failed ${failedCount} file(s) — will retry next cycle`);
        } else if (missingCount > 0 && downloadedNow === 0) {
          setAutoPullStatus(`Skipped ${missingCount} missing/purged file(s)`);
        } else {
          const extra = [
            missingCount > 0 ? `${missingCount} skipped` : '',
            failedCount > 0 ? `${failedCount} failed` : '',
          ]
            .filter(Boolean)
            .join(', ');
          setAutoPullStatus(
            `Saved ${downloadedNow} file(s)${ackSupported ? ' & cleared staging' : ''}${extra ? ` (${extra})` : ''}`
          );
        }
      } catch (err) {
        const msg = err.response?.data?.error || err.message || 'Auto-pull failed';
        setAutoPullStatus(
          msg === 'Network Error' ? 'Network hiccup — retrying shortly...' : `Error: ${msg}`
        );
      } finally {
        pullingLockRef.current = false;
      }
    },
    [fetchingEnabled, selectedFetchDevice, disabledDevices]
  );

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
        dirHandleRef.current = await window.showDirectoryPicker({ mode: 'readwrite' });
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
      setAutoPullStatus('Fetching disabled — enable fetching or pull a specific device');
      return;
    }
    if (
      !dirHandleRef.current &&
      typeof window !== 'undefined' &&
      typeof window.showDirectoryPicker === 'function'
    ) {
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
          const next =
            command === 'pause_sync'
              ? prev.includes(deviceId)
                ? prev
                : [...prev, deviceId]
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
          ? 'Re-sync missing requested — targeted devices will upload shortly'
          : command === 'pause_sync'
            ? `Device sync paused remotely${deviceId ? ` (${deviceId})` : ''}`
            : command === 'resume_sync'
              ? `Device sync resumed remotely${deviceId ? ` (${deviceId})` : ''}`
              : 'Manual device sync requested (~20s delivery)'
      );
    } catch (err) {
      alert(err.response?.data?.error || 'Failed to request device sync');
    } finally {
      setRequestingSync(false);
    }
  };

  useEffect(() => {
    if (!autoPullActive) return undefined;
    const timer = setInterval(() => {
      runLocalAutoPull();
    }, 5000);
    return () => clearInterval(timer);
  }, [autoPullActive, runLocalAutoPull]);

  const fetchArtists = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [res, dbRes] = await Promise.all([
        api.get('/api/admin/sync/artists'),
        api.get('/api/admin/sync/db-status').catch(() => null),
      ]);
      setArtists(Array.isArray(res.data?.artists) ? res.data.artists : []);
      if (dbRes?.data) setDbStatus(dbRes.data);
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to fetch synced artists');
    } finally {
      setLoading(false);
    }
  }, []);

  const fetchLogs = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams();
      params.set('limit', '200');
      if (logStatusFilter) params.set('status', logStatusFilter);
      const res = await api.get(`/api/admin/sync/logs?${params.toString()}`);
      setLogs(Array.isArray(res.data?.logs) ? res.data.logs : []);
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to fetch sync logs');
    } finally {
      setLoading(false);
    }
  }, [logStatusFilter]);

  const fetchArtistFiles = useCallback(async () => {
    if (!selectedArtist) return;
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams();
      params.set('page', String(page));
      params.set('limit', '40');
      if (selectedArtist.device_id) params.set('device_id', selectedArtist.device_id);
      if (folderFilter) params.set('source_folder', folderFilter);
      if (search.trim()) params.set('search', search.trim());

      const res = await api.get(
        `/api/admin/sync/artists/${selectedArtist.user_id}/files?${params.toString()}`
      );
      setFilesData(res.data);
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to fetch artist files');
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
        responseType: 'blob',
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
          ? 'ZIP download timed out or hit server memory limits. Use "Select Folder & Auto-Download" to pull reliably.'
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
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => {
                setSelectedArtist(null);
                setFolderFilter('');
                setSearch('');
                setPage(1);
              }}
              className="p-2 border border-white/15 hover:border-white text-white/75 hover:text-white cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <div>
              <h3 className="text-lg font-bold">
                {selectedArtist.username || `User #${selectedArtist.user_id}`} — Studio Files
              </h3>
              <p className="font-mono text-[11px] text-white/45">
                {selectedArtist.device_name || selectedArtist.device_id} ·{' '}
                {filesData?.total ?? selectedArtist.file_count} files
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={downloadingZip}
              onClick={() => handleDownloadZip(selectedArtist, folderFilter)}
              className="px-4 py-2 border border-[#d92027] bg-[#d92027] text-white font-mono text-[10px] uppercase tracking-wider flex items-center gap-1.5 disabled:opacity-45 cursor-pointer"
            >
              <FileArchive className="w-3.5 h-3.5" />
              {downloadingZip ? 'Zipping...' : 'Download ZIP'}
            </button>
            <button
              type="button"
              onClick={fetchArtistFiles}
              className="px-3 py-2 border border-white/15 font-mono text-[10px] uppercase tracking-wider flex items-center gap-1.5 hover:border-white cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
        </div>

        {error && (
          <div className="border border-[#d92027]/50 bg-[#d92027]/10 px-4 py-2.5 font-mono text-xs text-[#ff5c60]">
            {error}
          </div>
        )}

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => {
              setFolderFilter('');
              setPage(1);
            }}
            className={`px-3 py-1.5 font-mono text-[10px] uppercase tracking-wider border cursor-pointer ${
              !folderFilter
                ? 'border-[#d92027] bg-[#d92027]/15 text-white'
                : 'border-white/10 text-white/55 hover:text-white'
            }`}
          >
            All Folders
          </button>
          {folders.map((fld) => (
            <button
              key={fld.source_folder}
              type="button"
              onClick={() => {
                setFolderFilter(fld.source_folder);
                setPage(1);
              }}
              className={`px-3 py-1.5 font-mono text-[10px] uppercase tracking-wider border cursor-pointer ${
                folderFilter === fld.source_folder
                  ? 'border-[#d92027] bg-[#d92027]/15 text-white'
                  : 'border-white/10 text-white/55 hover:text-white'
              }`}
            >
              {fld.source_folder} ({fld.count} · {formatBytes(fld.total_bytes)})
            </button>
          ))}
        </div>

        <div className="relative">
          <Search className="w-4 h-4 text-white/35 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Search filename or path..."
            className="w-full bg-[#111113] border border-white/10 focus:border-[#d92027] pl-10 pr-4 py-2.5 text-sm text-white placeholder-white/30 outline-none"
          />
        </div>

        <div className="bg-[#111113] border border-white/[0.08] overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs whitespace-nowrap">
              <thead>
                <tr className="border-b border-white/[0.08] font-mono text-[9px] uppercase tracking-[0.12em] text-white/40 bg-[#0e0e11]">
                  <th className="px-5 py-3">File / Path</th>
                  <th className="px-5 py-3">Folder</th>
                  <th className="px-5 py-3">Size / Type</th>
                  <th className="px-5 py-3">Synced At</th>
                  <th className="px-5 py-3 text-right">Download</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {files.map((f) => {
                  const meta = parseMeta(f.metadata_json);
                  return (
                    <tr key={f.file_id} className="hover:bg-white/[0.02]">
                      <td className="px-5 py-3 max-w-[320px]">
                        <p className="font-semibold truncate">{f.file_name}</p>
                        <p className="font-mono text-[10px] text-white/40 truncate">{f.relative_path}</p>
                        {meta && (
                          <div className="flex flex-wrap gap-1 mt-1">
                            {meta.source_app && (
                              <span className="px-1.5 py-0.5 border border-white/15 font-mono text-[9px] text-white/75">
                                {meta.source_app.replace('com.', '').replace('org.', '')}
                              </span>
                            )}
                            {meta.direction && meta.direction !== 'local' && (
                              <span className="px-1.5 py-0.5 border border-amber-500/35 text-amber-200 font-mono text-[9px] uppercase">
                                {meta.direction}
                              </span>
                            )}
                            {meta.camera_model && (
                              <span className="px-1.5 py-0.5 border border-white/10 text-white/60 font-mono text-[9px]">
                                {meta.camera_model}
                              </span>
                            )}
                            {meta.width && meta.height && (
                              <span className="px-1.5 py-0.5 border border-white/10 text-white/50 font-mono text-[9px]">
                                {meta.width}x{meta.height}
                              </span>
                            )}
                            {meta.gps_lat != null && meta.gps_lng != null && (
                              <span className="px-1.5 py-0.5 border border-emerald-500/35 text-emerald-300 font-mono text-[9px]">
                                GPS {meta.gps_lat},{meta.gps_lng}
                              </span>
                            )}
                          </div>
                        )}
                      </td>
                      <td className="px-5 py-3 text-white/65">{f.source_folder}</td>
                      <td className="px-5 py-3 font-mono text-[10px] text-white/55">
                        {formatBytes(f.file_size)} · {f.mime_type || 'file'}
                      </td>
                      <td className="px-5 py-3 font-mono text-[10px] text-white/45">{f.synced_at}</td>
                      <td className="px-5 py-3 text-right">
                        {f.storage_provider === 'admin_local' ? (
                          <span className="px-2 py-1 border border-emerald-500/35 text-emerald-300 font-mono text-[9px] uppercase inline-flex items-center gap-1">
                            <CheckCircle2 className="w-3 h-3" /> Saved Local
                          </span>
                        ) : f.storage_provider === 'server_expired' ? (
                          <span className="px-2 py-1 border border-white/10 text-white/35 font-mono text-[9px] uppercase">
                            Cleared
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleDownloadSingle(f)}
                            className="px-3 py-1 border border-white/20 hover:border-[#d92027] hover:text-[#ff3b3f] font-mono text-[10px] uppercase inline-flex items-center gap-1.5 cursor-pointer"
                          >
                            <Download className="w-3 h-3" /> Get
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {files.length === 0 && !loading && (
                  <tr>
                    <td colSpan="5" className="px-6 py-10 text-center font-mono text-xs text-white/35">
                      No synced files match this filter.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <div className="px-5 py-3 border-t border-white/[0.08] flex items-center justify-between font-mono text-[11px] text-white/50">
            <span>
              Page {filesData?.page || 1} / {filesData?.total_pages || 1}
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
                disabled={!filesData || page >= filesData.total_pages}
                onClick={() => setPage((p) => p + 1)}
                className="px-3 py-1 border border-white/15 hover:border-white disabled:opacity-35 flex items-center gap-1 cursor-pointer"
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
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex border border-white/15 bg-[#111113]">
          <button
            type="button"
            onClick={() => setSubView('artists')}
            className={`px-4 py-2 font-mono text-[10px] uppercase tracking-wider cursor-pointer ${
              subView === 'artists' ? 'bg-[#d92027] text-white' : 'text-white/55 hover:text-white'
            }`}
          >
            Artists &amp; Devices
          </button>
          <button
            type="button"
            onClick={() => setSubView('logs')}
            className={`px-4 py-2 font-mono text-[10px] uppercase tracking-wider cursor-pointer ${
              subView === 'logs' ? 'bg-[#d92027] text-white' : 'text-white/55 hover:text-white'
            }`}
          >
            Activity Log
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={requestingSync}
            onClick={() => handleRequestDeviceSync(0, 'sync_now')}
            className="px-3 py-2 border border-amber-500/45 bg-amber-500/10 text-amber-200 font-mono text-[10px] uppercase tracking-wider hover:bg-amber-500/20 flex items-center gap-1.5 disabled:opacity-45 cursor-pointer"
          >
            <FolderSync className="w-3.5 h-3.5" /> Sync Devices Now
          </button>
          <button
            type="button"
            disabled={requestingSync}
            onClick={() => handleRequestDeviceSync(0, 'force_resync')}
            className="px-3 py-2 border border-white/15 text-white/80 font-mono text-[10px] uppercase tracking-wider hover:border-white disabled:opacity-45 cursor-pointer"
          >
            Re-Sync Missing
          </button>
          <button
            type="button"
            onClick={subView === 'artists' ? fetchArtists : fetchLogs}
            className="px-3 py-2 border border-white/15 text-white/80 font-mono text-[10px] uppercase tracking-wider hover:border-[#d92027] flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
          </button>
        </div>
      </div>

      {/* Local Admin Auto-Pull Bar */}
      <div className="bg-[#111113] border border-emerald-500/30 p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <HardDriveDownload className="w-5 h-5 text-emerald-400 shrink-0" />
          <div className="min-w-0">
            <p className="font-mono text-[11px] uppercase tracking-wider text-white font-bold">
              Local Auto-Download {pulledCount > 0 ? `(${pulledCount} saved)` : ''}
            </p>
            <p className="font-mono text-[10px] text-white/55 truncate">{autoPullStatus}</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <select
            value={selectedFetchDevice}
            onChange={(e) => handleSelectFetchDevice(e.target.value)}
            className="px-3 py-2 bg-[#0a0a0c] border border-white/15 font-mono text-[10px] text-white outline-none focus:border-emerald-500"
          >
            <option value="all">Fetch: All Enabled Devices</option>
            {artists.map((a, idx) => (
              <option key={`${a.device_id}-${idx}`} value={a.device_id}>
                {a.username || `User #${a.user_id}`} · {a.device_name || a.device_id}
                {disabledDevices.includes(a.device_id) ? ' (Off)' : ''}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={handleToggleGlobalFetching}
            className={`px-3 py-2 border font-mono text-[10px] uppercase tracking-wider flex items-center gap-1.5 cursor-pointer ${
              fetchingEnabled
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                : 'border-[#d92027]/50 bg-[#d92027]/12 text-[#ff5c60]'
            }`}
          >
            {fetchingEnabled ? <Play className="w-3 h-3" /> : <Pause className="w-3 h-3" />}
            {fetchingEnabled ? 'Fetch ON' : 'Fetch OFF'}
          </button>
          <button
            type="button"
            disabled={!fetchingEnabled}
            onClick={() => handleManualPullNow()}
            className="px-3 py-2 border border-white/20 text-white font-mono text-[10px] uppercase tracking-wider hover:border-white disabled:opacity-40 flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3 h-3" /> Pull Now
          </button>
          <button
            type="button"
            onClick={handleToggleAutoPull}
            className={`px-4 py-2 border font-mono text-[10px] uppercase tracking-wider flex items-center gap-1.5 cursor-pointer ${
              autoPullActive
                ? 'border-[#d92027] bg-[#d92027] text-white'
                : 'border-emerald-500/60 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500 hover:text-black'
            }`}
          >
            <HardDriveDownload className="w-3.5 h-3.5" />
            {autoPullActive ? 'Stop Auto-Pull' : 'Folder & Auto-Pull'}
          </button>
        </div>
      </div>

      {error && (
        <div className="border border-[#d92027]/50 bg-[#d92027]/10 px-4 py-2.5 font-mono text-xs text-[#ff5c60]">
          {error}
        </div>
      )}

      {dbStatus && (
        <div className="flex flex-wrap items-center gap-2 font-mono text-[10px] text-white/60 bg-[#111113] border border-white/[0.08] px-4 py-2.5">
          <span className="uppercase tracking-wider text-white/85">DB Status:</span>
          {(dbStatus.providers || []).map((p) => (
            <span key={p.storage_provider} className="px-2 py-0.5 border border-white/10">
              {p.storage_provider || 'local'}: {p.file_count} ({formatBytes(p.total_bytes)})
            </span>
          ))}
          <span className="px-2 py-0.5 border border-white/10">Logs: {dbStatus.log_count}</span>
          {(dbStatus.tables || [])
            .filter((t) => String(t.table_name || '').startsWith('studio_sync'))
            .map((t) => (
              <span key={t.table_name} className="px-2 py-0.5 border border-[#d92027]/30 text-[#ff5c60]">
                {t.table_name}: {t.size_mb ?? 0} MB
              </span>
            ))}
        </div>
      )}

      {subView === 'artists' ? (
        <div className="bg-[#111113] border border-white/[0.08] overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs whitespace-nowrap">
              <thead>
                <tr className="border-b border-white/[0.08] font-mono text-[9px] uppercase tracking-[0.12em] text-white/40 bg-[#0e0e11]">
                  <th className="px-5 py-3">Artist / User</th>
                  <th className="px-5 py-3">Device</th>
                  <th className="px-5 py-3">Files</th>
                  <th className="px-5 py-3">Size</th>
                  <th className="px-5 py-3">Last Sync</th>
                  <th className="px-5 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {artists.map((a, idx) => (
                  <tr key={`${a.user_id}-${a.device_id}-${idx}`} className="hover:bg-white/[0.02]">
                    <td className="px-5 py-3">
                      <p className="font-semibold">{a.username || `User #${a.user_id}`}</p>
                      <p className="font-mono text-[10px] text-white/40">{a.email || '—'}</p>
                    </td>
                    <td className="px-5 py-3">
                      <span className="inline-flex items-center gap-1.5">
                        <Smartphone className="w-3.5 h-3.5 text-emerald-400" />
                        {a.device_name || a.device_id}
                      </span>
                      <p className="font-mono text-[10px] text-white/40">{a.device_id}</p>
                    </td>
                    <td className="px-5 py-3 font-mono font-bold text-[#ff3b3f] tabular-nums">
                      {a.file_count}
                    </td>
                    <td className="px-5 py-3 font-mono text-[11px] text-white/65 tabular-nums">
                      {formatBytes(a.total_bytes)}
                    </td>
                    <td className="px-5 py-3 font-mono text-[10px] text-white/45">
                      {a.last_sync_at || '—'}
                    </td>
                    <td className="px-5 py-3 text-right space-x-1.5">
                      <button
                        type="button"
                        onClick={() => handleToggleDeviceFetch(a.device_id)}
                        className={`px-2 py-1 font-mono text-[9px] uppercase border cursor-pointer ${
                          disabledDevices.includes(a.device_id)
                            ? 'border-[#d92027]/50 text-[#ff5c60]'
                            : 'border-emerald-500/40 text-emerald-300'
                        }`}
                      >
                        {disabledDevices.includes(a.device_id) ? 'Fetch: Off' : 'Fetch: On'}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleManualPullNow(a.device_id)}
                        className="px-2 py-1 border border-emerald-500/40 text-emerald-300 font-mono text-[9px] uppercase hover:bg-emerald-500 hover:text-black inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Download className="w-3 h-3" /> Fetch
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
                        className="px-2 py-1 border border-amber-500/40 text-amber-200 font-mono text-[9px] uppercase hover:bg-amber-500/20 disabled:opacity-40 cursor-pointer"
                      >
                        {pausedDevices.includes(a.device_id) ? 'Resume' : 'Pause'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setSelectedArtist(a)}
                        className="px-2.5 py-1 border border-white/20 text-white font-mono text-[9px] uppercase hover:border-[#d92027] inline-flex items-center gap-1 cursor-pointer"
                      >
                        <FolderOpen className="w-3 h-3" /> Browse
                      </button>
                      <button
                        type="button"
                        disabled={downloadingZip}
                        onClick={() => handleDownloadZip(a)}
                        className="px-2.5 py-1 border border-white/15 text-white/75 font-mono text-[9px] uppercase hover:border-white inline-flex items-center gap-1 disabled:opacity-40 cursor-pointer"
                      >
                        <FileArchive className="w-3 h-3" /> ZIP
                      </button>
                    </td>
                  </tr>
                ))}
                {artists.length === 0 && !loading && (
                  <tr>
                    <td colSpan="6" className="px-6 py-10 text-center font-mono text-xs text-white/35">
                      No studio sync backups received yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-2">
            {['', 'uploaded', 'skipped', 'failed'].map((st) => (
              <button
                key={st || 'all'}
                type="button"
                onClick={() => setLogStatusFilter(st)}
                className={`px-3 py-1.5 font-mono text-[10px] uppercase tracking-wider border cursor-pointer ${
                  logStatusFilter === st
                    ? 'border-[#d92027] bg-[#d92027]/15 text-white'
                    : 'border-white/10 text-white/55 hover:text-white'
                }`}
              >
                {st || 'All'}
              </button>
            ))}
          </div>

          <div className="bg-[#111113] border border-white/[0.08] overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs whitespace-nowrap">
                <thead>
                  <tr className="border-b border-white/[0.08] font-mono text-[9px] uppercase tracking-[0.12em] text-white/40 bg-[#0e0e11]">
                    <th className="px-5 py-3">Time</th>
                    <th className="px-5 py-3">Artist</th>
                    <th className="px-5 py-3">Device / Folder</th>
                    <th className="px-5 py-3">File</th>
                    <th className="px-5 py-3">Status</th>
                    <th className="px-5 py-3">Message</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06]">
                  {logs.map((l) => (
                    <tr key={l.log_id} className="hover:bg-white/[0.02]">
                      <td className="px-5 py-2.5 font-mono text-[10px] text-white/45">{l.created_at}</td>
                      <td className="px-5 py-2.5 font-semibold">{l.username || `User #${l.user_id}`}</td>
                      <td className="px-5 py-2.5">
                        <p>{l.device_name || l.device_id}</p>
                        <p className="font-mono text-[10px] text-white/40">{l.source_folder || '—'}</p>
                      </td>
                      <td className="px-5 py-2.5 max-w-[220px] truncate">
                        <p className="truncate">{l.file_name || '—'}</p>
                        <p className="font-mono text-[10px] text-white/40">{formatBytes(l.file_size)}</p>
                      </td>
                      <td className="px-5 py-2.5">
                        <span
                          className={`px-1.5 py-0.5 font-mono text-[9px] uppercase border inline-flex items-center gap-1 ${
                            l.status === 'uploaded' || l.status === 'success'
                              ? 'border-emerald-500/35 text-emerald-300'
                              : l.status === 'failed' || l.status === 'partial_error'
                                ? 'border-[#d92027]/45 text-[#ff5c60]'
                                : 'border-white/15 text-white/55'
                          }`}
                        >
                          {l.status === 'uploaded' ? (
                            <CheckCircle2 className="w-3 h-3" />
                          ) : l.status === 'failed' ? (
                            <XCircle className="w-3 h-3" />
                          ) : (
                            <MinusCircle className="w-3 h-3" />
                          )}
                          {l.status}
                        </span>
                      </td>
                      <td className="px-5 py-2.5 text-white/55 max-w-[260px] truncate">{l.message || '—'}</td>
                    </tr>
                  ))}
                  {logs.length === 0 && !loading && (
                    <tr>
                      <td colSpan="6" className="px-6 py-10 text-center font-mono text-xs text-white/35">
                        No sync activity logged yet.
                      </td>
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
