import React, { useState, useEffect, useCallback } from 'react';
import {
  FolderSync, Download, FileArchive, RefreshCw, Search, ArrowLeft,
  Smartphone, CheckCircle2, XCircle, MinusCircle, FolderOpen, ChevronLeft, ChevronRight
} from 'lucide-react';
import api from '../../api';

const formatBytes = (bytes) => {
  const b = Number(bytes) || 0;
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
  return `${(b / (1024 * 1024)).toFixed(2)} MB`;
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

  const fetchArtists = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.get('/api/admin/sync/artists');
      setArtists(res.data?.artists || []);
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

  const handleDownloadSingle = async (fileRow) => {
    try {
      const res = await api.get(`/api/admin/sync/files/${fileRow.file_id}/download`, {
        responseType: 'blob'
      });
      triggerBlobDownload(res.data, fileRow.file_name || `file_${fileRow.file_id}`);
    } catch (err) {
      alert(err.response?.data?.error || 'Download failed');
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
        { responseType: 'blob' }
      );
      const label = artistRow.username || `artist_${artistRow.user_id}`;
      triggerBlobDownload(res.data, `${label}_studio_sync.zip`);
    } catch (err) {
      alert(err.response?.data?.error || 'ZIP export failed');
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
                {files.map((f) => (
                  <tr key={f.file_id} className="hover:bg-white/[0.02]">
                    <td className="px-5 py-3 max-w-[300px] truncate">
                      <p className="font-semibold truncate">{f.file_name}</p>
                      <p className="text-[10px] text-white/40 truncate">{f.relative_path}</p>
                    </td>
                    <td className="px-5 py-3 text-white/70">{f.source_folder}</td>
                    <td className="px-5 py-3 font-mono text-[11px] text-white/60">
                      {formatBytes(f.file_size)} • {f.mime_type || 'file'}
                    </td>
                    <td className="px-5 py-3 font-mono text-[11px] text-white/50">{f.synced_at}</td>
                    <td className="px-5 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => handleDownloadSingle(f)}
                        className="px-3 py-1.5 rounded-lg bg-indigo-500/15 hover:bg-indigo-500/25 text-indigo-200 text-[11px] font-bold inline-flex items-center gap-1.5"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Download
                      </button>
                    </td>
                  </tr>
                ))}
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
            onClick={subView === 'artists' ? fetchArtists : fetchLogs}
            className="px-4 py-2 rounded-xl bg-indigo-500/15 hover:bg-indigo-500/25 border border-indigo-500/30 text-indigo-200 text-xs font-bold flex items-center gap-2"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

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
                    <td className="px-5 py-3 text-right space-x-2">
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
