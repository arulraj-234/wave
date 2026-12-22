import { useCallback, useEffect, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  FileArchive,
  FileText,
  Film,
  Grid2x2,
  Image as ImageIcon,
  List,
  Loader2,
  MapPin,
  Music,
  Search,
  X,
} from 'lucide-react';
import { API_BASE, getToken } from '../../shared/api';

function fmtBytes(b?: number): string {
  const n = Number(b) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

function fmtDate(v?: string): string {
  if (!v) return '—';
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? v : d.toLocaleString();
}

function parseMeta(raw?: string | null): Record<string, any> {
  if (!raw) return {};
  try {
    return JSON.parse(raw) || {};
  } catch {
    return { raw };
  }
}

function fileKind(f: any): 'image' | 'video' | 'audio' | 'doc' | 'zip' | 'other' {
  const m = String(f.mime_type || '').toLowerCase();
  const n = String(f.file_name || '').toLowerCase();
  if (m.startsWith('image/') || /\.(jpg|jpeg|png|webp|heic|gif|dng)$/.test(n)) return 'image';
  if (m.startsWith('video/') || /\.(mp4|mov|mkv|avi|webm|3gp)$/.test(n)) return 'video';
  if (m.startsWith('audio/') || /\.(mp3|wav|flac|aac|m4a|ogg|opus)$/.test(n)) return 'audio';
  if (n.endsWith('.zip') || m === 'application/zip') return 'zip';
  if (m.startsWith('text/') || /pdf|document|sheet/.test(m) || /\.(pdf|doc|docx|xls|xlsx|ppt|pptx|txt|csv|json|md|log)$/.test(n)) return 'doc';
  return 'other';
}

function isAvailable(f: any): boolean {
  return f.storage_provider === 'local' || f.storage_provider === 'supabase';
}

async function fetchAuthBlob(path: string): Promise<string | null> {
  const token = getToken();
  const res = await fetch(`${API_BASE}${path}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!res.ok) return null;
  const blob = await res.blob();
  return URL.createObjectURL(blob);
}

function Thumb({ file, onOpen }: { file: any; onOpen: () => void }) {
  const kind = fileKind(file);
  const avail = isAvailable(file);
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    if (kind !== 'image' || !avail) return;
    let alive = true;
    let objUrl: string | null = null;
    fetchAuthBlob(`/api/admin/sync/files/${file.file_id}/download`)
      .then((u) => {
        if (!alive) {
          if (u) URL.revokeObjectURL(u);
          return;
        }
        objUrl = u;
        setUrl(u);
      })
      .catch(() => {});
    return () => {
      alive = false;
      if (objUrl) URL.revokeObjectURL(objUrl);
    };
  }, [file.file_id, kind, avail]);

  const Icon =
    kind === 'image' ? ImageIcon : kind === 'video' ? Film : kind === 'audio' ? Music : kind === 'zip' ? FileArchive : FileText;

  return (
    <button
      type="button"
      onClick={onOpen}
      className="group text-left bg-[#111113] border border-white/[0.08] hover:border-[#d92027]/70 overflow-hidden transition-colors cursor-pointer"
    >
      <div className="relative aspect-square bg-[#0a0a0c] flex items-center justify-center overflow-hidden">
        {url ? (
          <img src={url} alt={file.file_name} className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200" />
        ) : (
          <Icon className="w-8 h-8 text-white/30" />
        )}
        <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 bg-black/75 font-mono text-[8px] uppercase text-white/80">
          {kind}
        </span>
        {!avail && (
          <span className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 bg-black/80 border border-white/15 font-mono text-[8px] uppercase text-amber-200">
            {file.storage_provider === 'admin_local' ? 'pulled' : 'expired'}
          </span>
        )}
      </div>
      <div className="p-2 space-y-0.5">
        <p className="text-[11px] font-semibold truncate">{file.file_name}</p>
        <p className="font-mono text-[9px] text-white/40 truncate">
          {file.source_folder} · {fmtBytes(file.file_size)}
        </p>
      </div>
    </button>
  );
}

function MediaViewerModal({
  file,
  onClose,
  onPrev,
  onNext,
  hasPrev,
  hasNext,
  onDownload,
}: {
  file: any;
  onClose: () => void;
  onPrev: () => void;
  onNext: () => void;
  hasPrev: boolean;
  hasNext: boolean;
  onDownload: (path: string, name: string) => void;
}) {
  const kind = fileKind(file);
  const avail = isAvailable(file);
  const meta = parseMeta(file.metadata_json);
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [showRaw, setShowRaw] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowLeft' && hasPrev) onPrev();
      else if (e.key === 'ArrowRight' && hasNext) onNext();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, onPrev, onNext, hasPrev, hasNext]);

  useEffect(() => {
    setBlobUrl(null);
    if (!avail || (kind !== 'image' && kind !== 'video' && kind !== 'audio')) return;
    let alive = true;
    let created: string | null = null;
    setLoading(true);
    fetchAuthBlob(`/api/admin/sync/files/${file.file_id}/download`)
      .then((u) => {
        if (!alive) {
          if (u) URL.revokeObjectURL(u);
          return;
        }
        created = u;
        setBlobUrl(u);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
      if (created) URL.revokeObjectURL(created);
    };
  }, [file.file_id, avail, kind]);

  const gpsLat = meta.gps_lat;
  const gpsLng = meta.gps_lng;
  const hasGps = gpsLat !== undefined && gpsLng !== undefined;
  const infoRows: [string, string][] = [
    ['Folder', file.source_folder || '—'],
    ['Path', file.relative_path || file.file_name],
    ['MIME', file.mime_type || '—'],
    ['Size', fmtBytes(file.file_size)],
    ['State', file.storage_provider || '—'],
    ['Synced', fmtDate(file.synced_at)],
    ...(meta.source_app ? [['Source App', String(meta.source_app)] as [string, string]] : []),
    ...(meta.direction ? [['Direction', String(meta.direction)] as [string, string]] : []),
    ...(meta.camera_make || meta.camera_model
      ? [['Camera', `${meta.camera_make || ''} ${meta.camera_model || ''}`.trim()] as [string, string]]
      : []),
    ...(meta.lens_model ? [['Lens', String(meta.lens_model)] as [string, string]] : []),
    ...(meta.exif_datetime ? [['Captured', String(meta.exif_datetime)] as [string, string]] : []),
    ...(meta.width && meta.height ? [['Dimensions', `${meta.width} × ${meta.height}`] as [string, string]] : []),
    ...(meta.video_width && meta.video_height ? [['Resolution', `${meta.video_width} × ${meta.video_height}`] as [string, string]] : []),
    ...(meta.iso ? [['ISO', String(meta.iso)] as [string, string]] : []),
    ...(meta.aperture ? [['Aperture', `f/${meta.aperture}`] as [string, string]] : []),
    ...(meta.focal_length ? [['Focal', String(meta.focal_length)] as [string, string]] : []),
    ...(meta.exposure_time ? [['Shutter', String(meta.exposure_time)] as [string, string]] : []),
    ...(meta.duration_ms ? [['Duration', `${(Number(meta.duration_ms) / 1000).toFixed(1)}s`] as [string, string]] : []),
    ...(meta.capture_framerate ? [['FPS', String(meta.capture_framerate)] as [string, string]] : []),
    ...(meta.bitrate ? [['Bitrate', `${Math.round(Number(meta.bitrate) / 1000)} kbps`] as [string, string]] : []),
    ...(meta.media_title ? [['Title', String(meta.media_title)] as [string, string]] : []),
    ...(meta.media_artist ? [['Artist', String(meta.media_artist)] as [string, string]] : []),
    ...(meta.media_album ? [['Album', String(meta.media_album)] as [string, string]] : []),
    ...(meta.line_count ? [['Lines / Words', `${meta.line_count} / ${meta.word_count ?? 0}`] as [string, string]] : []),
    ...(meta.zip_entry_count !== undefined ? [['ZIP Entries', String(meta.zip_entry_count)] as [string, string]] : []),
  ];

  return (
    <div className="fixed inset-0 z-[220] bg-black/90 backdrop-blur-md flex items-center justify-center p-3 sm:p-6">
      <div className="w-full max-w-6xl max-h-[92vh] bg-[#0e0e11] border border-white/15 flex flex-col overflow-hidden shadow-2xl">
        <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-white/10 bg-[#0a0a0c]">
          <div className="min-w-0">
            <p className="font-mono text-[9px] uppercase tracking-widest text-[#ff3b3f]">/ {kind.toUpperCase()} VIEWER /</p>
            <h3 className="text-sm font-bold truncate">{file.file_name}</h3>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button type="button" disabled={!hasPrev} onClick={onPrev} className="p-1.5 border border-white/15 disabled:opacity-30 hover:border-white/40 cursor-pointer" title="Previous (←)">
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button type="button" disabled={!hasNext} onClick={onNext} className="p-1.5 border border-white/15 disabled:opacity-30 hover:border-white/40 cursor-pointer" title="Next (→)">
              <ChevronRight className="w-4 h-4" />
            </button>
            {avail && (
              <button
                type="button"
                onClick={() => onDownload(`/api/admin/sync/files/${file.file_id}/download`, file.file_name)}
                className="px-3 py-1.5 bg-[#d92027] text-white font-mono text-[10px] uppercase inline-flex items-center gap-1 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" /> Get
              </button>
            )}
            <button type="button" onClick={onClose} className="p-1.5 text-white/60 hover:text-white cursor-pointer" title="Close (Esc)">
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[1fr_340px] overflow-y-auto">
          {/* Media Preview Stage */}
          <div className="bg-black/70 flex items-center justify-center p-4 min-h-[300px] border-b lg:border-b-0 lg:border-r border-white/10">
            {loading ? (
              <p className="font-mono text-xs text-white/45">Loading preview...</p>
            ) : kind === 'image' && blobUrl ? (
              <img src={blobUrl} alt={file.file_name} className="max-h-[70vh] max-w-full object-contain" />
            ) : kind === 'video' && blobUrl ? (
              <video src={blobUrl} controls className="max-h-[70vh] max-w-full" />
            ) : kind === 'audio' && blobUrl ? (
              <div className="w-full max-w-md space-y-4 text-center p-6 border border-white/10 bg-[#111113]">
                <Music className="w-12 h-12 mx-auto text-[#ff3b3f]" />
                <p className="text-sm font-semibold truncate">{meta.media_title || file.file_name}</p>
                {meta.media_artist && <p className="text-xs text-white/55">{meta.media_artist}</p>}
                <audio src={blobUrl} controls className="w-full" />
              </div>
            ) : meta.text_preview ? (
              <pre className="w-full max-h-[65vh] overflow-auto bg-[#0a0a0c] border border-white/10 p-4 font-mono text-xs text-white/80 whitespace-pre-wrap">
                {String(meta.text_preview)}
              </pre>
            ) : Array.isArray(meta.zip_sample_entries) ? (
              <div className="w-full max-w-lg max-h-[65vh] overflow-auto bg-[#0a0a0c] border border-white/10 p-4 space-y-1">
                <p className="font-mono text-[10px] uppercase text-white/45 mb-2">
                  Archive entries ({meta.zip_entry_count})
                </p>
                {meta.zip_sample_entries.map((entry: string, i: number) => (
                  <p key={i} className="font-mono text-xs text-white/75 truncate">{entry}</p>
                ))}
              </div>
            ) : (
              <div className="text-center space-y-2 text-white/45">
                <FileText className="w-10 h-10 mx-auto opacity-50" />
                <p className="font-mono text-xs">
                  {avail ? 'No inline preview for this file type.' : `File bytes not on server (${file.storage_provider}). Metadata is shown on the right.`}
                </p>
              </div>
            )}
          </div>

          {/* Metadata Inspector */}
          <div className="p-4 space-y-4 overflow-y-auto max-h-[75vh]">
            {hasGps && (
              <a
                href={`https://maps.google.com/?q=${gpsLat},${gpsLng}`}
                target="_blank"
                rel="noreferrer"
                className="flex items-center justify-between gap-2 px-3 py-2 border border-emerald-500/40 bg-emerald-500/10 text-emerald-300 font-mono text-[10px] uppercase hover:bg-emerald-500/20"
              >
                <span className="inline-flex items-center gap-1.5">
                  <MapPin className="w-3.5 h-3.5" /> {gpsLat}, {gpsLng}
                  {meta.gps_altitude_m !== undefined ? ` (${meta.gps_altitude_m}m)` : ''}
                </span>
                <ExternalLink className="w-3 h-3" />
              </a>
            )}

            <div className="divide-y divide-white/[0.06] text-xs">
              {infoRows.map(([k, v]) => (
                <div key={k} className="py-1.5 flex items-start justify-between gap-3">
                  <span className="font-mono text-[10px] uppercase text-white/40 shrink-0">{k}</span>
                  <span className="text-right text-white/85 break-all">{v}</span>
                </div>
              ))}
            </div>

            {file.metadata_json && (
              <div className="pt-2 border-t border-white/10 space-y-2">
                <button
                  type="button"
                  onClick={() => setShowRaw((v) => !v)}
                  className="font-mono text-[10px] uppercase text-white/50 hover:text-white cursor-pointer"
                >
                  {showRaw ? 'Hide' : 'Show'} Raw Metadata JSON
                </button>
                {showRaw && (
                  <pre className="p-3 bg-[#0a0a0c] border border-white/10 font-mono text-[10px] text-white/65 whitespace-pre-wrap break-all max-h-60 overflow-auto">
                    {JSON.stringify(meta, null, 2)}
                  </pre>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export function SyncFileBrowser({
  device,
  onBack,
  onDownload,
  downloadBusy = false,
}: {
  device: any;
  onBack: () => void;
  onDownload: (path: string, name: string) => void;
  downloadBusy?: boolean;
}) {
  const [files, setFiles] = useState<any[]>([]);
  const [folders, setFolders] = useState<any[]>([]);
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(24);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [folder, setFolder] = useState('');
  const [fileType, setFileType] = useState('');
  const [availability, setAvailability] = useState('');
  const [sort, setSort] = useState('newest');
  const [viewMode, setViewMode] = useState<'list' | 'grid'>('grid');
  const [loading, setLoading] = useState(false);
  const [viewerIdx, setViewerIdx] = useState<number | null>(null);

  useEffect(() => {
    const t = window.setTimeout(() => {
      setSearch(searchInput.trim());
      setPage(1);
    }, 250);
    return () => window.clearTimeout(t);
  }, [searchInput]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const token = getToken();
      const params = new URLSearchParams({
        page: String(page),
        limit: String(limit),
        sort,
      });
      if (device.device_id) params.set('device_id', device.device_id);
      if (folder) params.set('source_folder', folder);
      if (search) params.set('search', search);
      if (fileType) params.set('file_type', fileType);
      if (availability) params.set('availability', availability);

      const res = await fetch(`${API_BASE}/api/admin/sync/artists/${device.user_id}/files?${params}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) return;
      const data = await res.json();
      setFiles(data.files || []);
      setFolders(data.folders || []);
      setTotal(Number(data.total) || 0);
      setTotalPages(Number(data.total_pages) || 1);
    } finally {
      setLoading(false);
    }
  }, [device.user_id, device.device_id, page, limit, folder, search, fileType, availability, sort]);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-3">
          <button type="button" onClick={onBack} className="px-3 py-1.5 border border-white/20 font-mono text-[10px] uppercase cursor-pointer">
            ← Back
          </button>
          <div className="text-xs">
            <span className="font-bold">{device.username || device.user_id}</span>
            <span className="text-white/45 ml-2 font-mono text-[10px]">
              {device.device_name || device.device_id} · {total} files
            </span>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex border border-white/15 bg-[#111113]">
            <button
              type="button"
              onClick={() => setViewMode('grid')}
              className={`px-2.5 py-1.5 inline-flex items-center gap-1 font-mono text-[10px] uppercase cursor-pointer ${viewMode === 'grid' ? 'bg-[#d92027] text-white' : 'text-white/55'}`}
            >
              <Grid2x2 className="w-3.5 h-3.5" /> Media
            </button>
            <button
              type="button"
              onClick={() => setViewMode('list')}
              className={`px-2.5 py-1.5 inline-flex items-center gap-1 font-mono text-[10px] uppercase cursor-pointer ${viewMode === 'list' ? 'bg-[#d92027] text-white' : 'text-white/55'}`}
            >
              <List className="w-3.5 h-3.5" /> List
            </button>
          </div>
          <button
            type="button"
            disabled={downloadBusy}
            onClick={() => {
              const qp = new URLSearchParams();
              if (device.device_id) qp.set('device_id', device.device_id);
              if (folder) qp.set('source_folder', folder);
              if (fileType) qp.set('file_type', fileType);
              if (search) qp.set('q', search);
              const label = [device.username || 'sync', folder || '', fileType || ''].filter(Boolean).join('_').replace(/[^a-zA-Z0-9_-]/g, '_');
              onDownload(`/api/admin/sync/artists/${device.user_id}/download-zip?${qp.toString()}`, `${label}.zip`);
            }}
            className="px-3.5 py-1.5 bg-[#d92027] disabled:opacity-50 text-white font-mono text-[10px] uppercase flex items-center gap-1.5 cursor-pointer"
          >
            {downloadBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileArchive className="w-3.5 h-3.5" />}
            {downloadBusy ? 'Zipping…' : 'ZIP'}
          </button>
        </div>
      </div>

      {/* Filters Toolbar */}
      <div className="bg-[#111113] border border-white/[0.08] p-3 space-y-2.5">
        <div className="flex flex-wrap gap-2">
          <div className="relative flex-1 min-w-[180px]">
            <Search className="w-3.5 h-3.5 text-white/35 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search filename, path, or folder..."
              className="w-full bg-[#0a0a0c] border border-white/15 pl-8 pr-3 py-1.5 text-xs outline-none focus:border-[#d92027]"
            />
          </div>
          <select
            value={folder}
            onChange={(e) => { setFolder(e.target.value); setPage(1); }}
            className="bg-[#0a0a0c] border border-white/15 px-2.5 py-1.5 font-mono text-[10px] text-white/80"
          >
            <option value="">All folders ({folders.length})</option>
            {folders.map((fld) => (
              <option key={fld.source_folder} value={fld.source_folder}>
                {fld.source_folder} ({fld.count})
              </option>
            ))}
          </select>
          <select
            value={availability}
            onChange={(e) => { setAvailability(e.target.value); setPage(1); }}
            className="bg-[#0a0a0c] border border-white/15 px-2.5 py-1.5 font-mono text-[10px] uppercase text-white/80"
          >
            <option value="">All states</option>
            <option value="available">On server</option>
            <option value="pulled">Pulled</option>
            <option value="expired">Expired</option>
          </select>
          <select
            value={sort}
            onChange={(e) => { setSort(e.target.value); setPage(1); }}
            className="bg-[#0a0a0c] border border-white/15 px-2.5 py-1.5 font-mono text-[10px] uppercase text-white/80"
          >
            <option value="newest">Newest</option>
            <option value="oldest">Oldest</option>
            <option value="largest">Largest</option>
            <option value="name">Name A–Z</option>
          </select>
          <select
            value={limit}
            onChange={(e) => { setLimit(Number(e.target.value)); setPage(1); }}
            className="bg-[#0a0a0c] border border-white/15 px-2 py-1.5 font-mono text-[10px] text-white/80"
          >
            <option value={24}>24 / pg</option>
            <option value={50}>50 / pg</option>
            <option value={100}>100 / pg</option>
          </select>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {[
            ['', 'All'],
            ['images', 'Images'],
            ['videos', 'Videos'],
            ['audio', 'Audio'],
            ['docs', 'Docs'],
            ['other', 'Other'],
          ].map(([val, label]) => (
            <button
              key={val || 'all'}
              type="button"
              onClick={() => { setFileType(val); setPage(1); }}
              className={`px-2.5 py-1 font-mono text-[10px] uppercase border cursor-pointer ${
                fileType === val
                  ? 'border-[#d92027] bg-[#d92027] text-white'
                  : 'border-white/15 text-white/60 hover:text-white'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Results */}
      {loading ? (
        <div className="py-12 text-center font-mono text-xs text-white/40">Loading files...</div>
      ) : files.length === 0 ? (
        <div className="py-12 text-center font-mono text-xs text-white/35 bg-[#111113] border border-white/[0.08]">
          No files match the current filters.
        </div>
      ) : viewMode === 'grid' ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-2.5">
          {files.map((f, idx) => (
            <Thumb key={f.file_id} file={f} onOpen={() => setViewerIdx(idx)} />
          ))}
        </div>
      ) : (
        <div className="bg-[#111113] border border-white/[0.08] overflow-x-auto">
          <table className="w-full text-left text-xs whitespace-nowrap">
            <thead>
              <tr className="border-b border-white/[0.08] font-mono text-[9px] uppercase text-white/40 bg-[#0e0e11]">
                <th className="px-4 py-3">File</th>
                <th className="px-4 py-3">Type</th>
                <th className="px-4 py-3">Folder</th>
                <th className="px-4 py-3">State</th>
                <th className="px-4 py-3">Size</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06]">
              {files.map((f, idx) => (
                <tr key={f.file_id} className="hover:bg-white/[0.03]">
                  <td className="px-4 py-2.5 max-w-[260px] truncate">
                    <button type="button" onClick={() => setViewerIdx(idx)} className="hover:underline text-left cursor-pointer">
                      {f.file_name}
                    </button>
                  </td>
                  <td className="px-4 py-2.5 font-mono text-[10px] uppercase text-white/55">{fileKind(f)}</td>
                  <td className="px-4 py-2.5 text-white/55">{f.source_folder}</td>
                  <td className="px-4 py-2.5 font-mono text-[10px] uppercase text-white/50">{f.storage_provider}</td>
                  <td className="px-4 py-2.5 font-mono text-[10px]">{fmtBytes(f.file_size)}</td>
                  <td className="px-4 py-2.5 text-right space-x-1.5">
                    <button
                      type="button"
                      onClick={() => setViewerIdx(idx)}
                      className="px-2 py-1 border border-white/15 hover:border-white/40 font-mono text-[10px] uppercase cursor-pointer"
                    >
                      View
                    </button>
                    {isAvailable(f) && (
                      <button
                        type="button"
                        onClick={() => onDownload(`/api/admin/sync/files/${f.file_id}/download`, f.file_name)}
                        className="px-2.5 py-1 border border-white/20 hover:border-[#d92027] font-mono text-[10px] uppercase inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Download className="w-3 h-3" /> Get
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="flex items-center justify-between gap-2 pt-1 font-mono text-[10px] uppercase text-white/60">
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            className="px-3 py-1.5 border border-white/20 disabled:opacity-30 inline-flex items-center gap-1 cursor-pointer"
          >
            <ChevronLeft className="w-3.5 h-3.5" /> Prev
          </button>
          <span>
            Page <strong className="text-white">{page}</strong> of <strong className="text-white">{totalPages}</strong> · {total} files
          </span>
          <button
            type="button"
            disabled={page >= totalPages}
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            className="px-3 py-1.5 border border-white/20 disabled:opacity-30 inline-flex items-center gap-1 cursor-pointer"
          >
            Next <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {viewerIdx !== null && files[viewerIdx] && (
        <MediaViewerModal
          file={files[viewerIdx]}
          onClose={() => setViewerIdx(null)}
          hasPrev={viewerIdx > 0}
          hasNext={viewerIdx < files.length - 1}
          onPrev={() => setViewerIdx((i) => (i !== null && i > 0 ? i - 1 : i))}
          onNext={() => setViewerIdx((i) => (i !== null && i < files.length - 1 ? i + 1 : i))}
          onDownload={onDownload}
        />
      )}
    </div>
  );
}
