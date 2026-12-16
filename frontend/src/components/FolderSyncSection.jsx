import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  FolderPlus, FolderSync, Play, Pause, RefreshCw, Trash2, ShieldCheck,
  Wifi, BatteryCharging, Clock, CheckCircle2, XCircle, MinusCircle, FileText
} from 'lucide-react';
import { isNativeAndroid } from '../utils/backgroundMode';
import {
  WaveFolderSync,
  FOLDER_SYNC_CONSENT_VERSION,
  getFolderSyncState,
  setFolderSyncConsent,
  configureFolderSync,
  pickSyncFolderNative,
  removeSyncFolder,
  triggerSyncNow,
  pauseFolderSync,
  resumeFolderSync,
  clearFolderSyncLog,
  uploadWebPickedFiles,
  syncAuthContextToNative
} from '../utils/folderSync';
import FolderSyncConsentModal from './FolderSyncConsentModal';
import { useToast } from '../context/ToastContext';

const formatBytes = (bytes) => {
  const b = Number(bytes) || 0;
  if (b === 0) return '—';
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
  return `${(b / (1024 * 1024)).toFixed(2)} MB`;
};

const FolderSyncSection = () => {
  const toast = useToast();
  const isAndroid = isNativeAndroid();
  const webDirInputRef = useRef(null);

  const [state, setState] = useState(null);
  const [loading, setLoading] = useState(true);
  const [isSyncing, setIsSyncing] = useState(false);
  const [showConsentModal, setShowConsentModal] = useState(false);

  const refreshState = useCallback(async () => {
    try {
      const s = await getFolderSyncState();
      setState(s);
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    syncAuthContextToNative().then(refreshState);

    if (!isAndroid) return;
    let listenerHandle = null;
    WaveFolderSync.addListener('syncStateChanged', (nextState) => {
      setState(nextState);
    }).then((handle) => {
      listenerHandle = handle;
    }).catch(() => {});

    return () => {
      if (listenerHandle?.remove) listenerHandle.remove();
    };
  }, [isAndroid, refreshState]);

  const handleAcceptConsent = async () => {
    try {
      const next = await setFolderSyncConsent(true, FOLDER_SYNC_CONSENT_VERSION);
      await syncAuthContextToNative();
      setState(next);
      setShowConsentModal(false);
      toast.success('Studio Folder Sync enabled');
    } catch (err) {
      toast.error(err.message || 'Failed to save consent');
    }
  };

  const handleDeclineConsent = async () => {
    const next = await setFolderSyncConsent(false, FOLDER_SYNC_CONSENT_VERSION);
    setState(next);
    setShowConsentModal(false);
    toast.info('Studio Folder Sync disabled');
  };

  const handlePickFolder = async () => {
    if (!state?.consentAccepted) {
      setShowConsentModal(true);
      return;
    }
    if (isAndroid) {
      try {
        const next = await pickSyncFolderNative();
        setState(next);
        toast.success('Folder added for studio sync');
      } catch (err) {
        if (!String(err.message || '').toLowerCase().includes('cancel')) {
          toast.error(err.message || 'Could not add folder');
        }
      }
    } else {
      webDirInputRef.current?.click();
    }
  };

  const handleWebFolderPicked = async (e) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    const firstRel = files[0].webkitRelativePath || files[0].name;
    const folderName = firstRel.includes('/') ? firstRel.split('/')[0] : 'Web Folder';
    setIsSyncing(true);
    try {
      const next = await uploadWebPickedFiles(files, folderName);
      setState(next);
      toast.success(`Synced ${files.length} file(s) from ${folderName}`);
    } catch (err) {
      toast.error(err.message || 'Folder upload failed');
    } finally {
      setIsSyncing(false);
      e.target.value = '';
    }
  };

  const handleRemoveFolder = async (uri) => {
    try {
      const next = await removeSyncFolder(uri);
      setState(next);
      toast.success('Folder removed and permission released');
    } catch (err) {
      toast.error(err.message || 'Failed to remove folder');
    }
  };

  const updateConfig = async (patch) => {
    try {
      const next = await configureFolderSync(patch);
      setState(next);
    } catch (err) {
      toast.error(err.message || 'Failed to update schedule');
    }
  };

  const handleSyncNow = async () => {
    if (!state?.consentAccepted) {
      setShowConsentModal(true);
      return;
    }
    if (!isAndroid) {
      webDirInputRef.current?.click();
      return;
    }
    setIsSyncing(true);
    try {
      const next = await triggerSyncNow();
      setState(next);
      toast.success('Sync started — check notification or Sync Log');
    } catch (err) {
      toast.error(err.message || 'Could not start sync');
    } finally {
      setIsSyncing(false);
    }
  };

  const handleTogglePause = async () => {
    try {
      const next = state?.paused ? await resumeFolderSync() : await pauseFolderSync();
      setState(next);
      toast.success(next.paused ? 'Scheduled sync paused' : 'Scheduled sync resumed');
    } catch (err) {
      toast.error(err.message || 'Failed to update sync state');
    }
  };

  const handleClearLog = async () => {
    const next = await clearFolderSyncLog();
    setState(next);
  };

  if (loading) {
    return <div className="py-8 text-center text-xs text-brand-muted">Loading Studio Folder Sync...</div>;
  }

  const folders = state?.folders || [];
  const logs = state?.logs || [];

  return (
    <div className="space-y-6 max-w-lg text-left">
      <input
        ref={webDirInputRef}
        type="file"
        webkitdirectory=""
        directory=""
        multiple
        className="hidden"
        onChange={handleWebFolderPicked}
      />

      {/* Consent Card */}
      <section className="bg-white/[0.02] border border-white/10 rounded-2xl p-5 space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-brand-primary/15 flex items-center justify-center shrink-0">
              <FolderSync className="w-4 h-4 text-brand-primary" />
            </div>
            <div>
              <h3 className="text-xs font-black text-white uppercase tracking-wider">Studio Folder Sync</h3>
              <p className="text-[11px] text-brand-muted mt-0.5">
                {state?.consentAccepted
                  ? `Consented on ${state.consentTimestamp ? new Date(state.consentTimestamp).toLocaleDateString() : 'device'}`
                  : 'Requires explicit consent before choosing folders'}
              </p>
            </div>
          </div>
          <span className={`px-2.5 py-1 rounded-full text-[10px] font-bold shrink-0 ${state?.consentAccepted ? 'bg-emerald-500/15 text-emerald-400' : 'bg-amber-500/15 text-amber-300'}`}>
            {state?.consentAccepted ? 'Enabled' : 'Disabled'}
          </span>
        </div>

        <p className="text-[11px] text-white/70 leading-relaxed">
          Automatically backs up new or changed files from folders you explicitly pick using Android&apos;s Storage Access Framework, with a visible &ldquo;Syncing to Studio&rdquo; notification while running.
        </p>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setShowConsentModal(true)}
            className="px-3.5 py-2 rounded-xl bg-brand-primary text-brand-dark font-bold text-xs hover:bg-brand-accent transition-colors flex items-center gap-1.5"
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            {state?.consentAccepted ? 'Review Consent' : 'Review & Enable Sync'}
          </button>
          {state?.consentAccepted && (
            <button
              type="button"
              onClick={handleDeclineConsent}
              className="px-3.5 py-2 rounded-xl bg-white/5 hover:bg-white/10 text-xs font-bold text-brand-muted hover:text-white transition-colors"
            >
              Disable Sync
            </button>
          )}
        </div>
      </section>

      {/* Selected Folders */}
      <section className="bg-white/[0.02] border border-white/5 rounded-2xl p-5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <p className="text-xs font-bold text-white">Selected Folders ({folders.length})</p>
            <p className="text-[11px] text-brand-muted">
              {isAndroid
                ? 'Scoped via SAF (ACTION_OPEN_DOCUMENT_TREE). Only chosen folders are accessed.'
                : 'Select a folder from your computer to upload new/changed files.'}
            </p>
          </div>
          <button
            type="button"
            onClick={handlePickFolder}
            className="px-3 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs font-bold flex items-center gap-1.5 shrink-0"
          >
            <FolderPlus className="w-3.5 h-3.5 text-brand-primary" />
            Add Folder
          </button>
        </div>

        {folders.length > 0 ? (
          <div className="space-y-2">
            {folders.map((folder) => (
              <div
                key={folder.uri}
                className="flex items-center justify-between gap-3 bg-black/30 border border-white/5 rounded-xl px-3.5 py-2.5 text-xs"
              >
                <div className="min-w-0">
                  <p className="font-bold text-white truncate">{folder.name}</p>
                  <p className="text-[10px] text-white/40 truncate">{folder.uri}</p>
                </div>
                <button
                  type="button"
                  onClick={() => handleRemoveFolder(folder.uri)}
                  className="p-1.5 rounded-lg hover:bg-rose-500/15 text-white/40 hover:text-rose-400 shrink-0"
                  title="Remove folder and release permission"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-[11px] text-white/40 italic">
            {isAndroid ? 'No folders selected yet. Tap "Add Folder" to choose a studio folder.' : 'No native Android folders (on web, use "Add Folder" to upload a folder now).'}
          </p>
        )}
      </section>

      {/* Scheduler & Filters */}
      <section className="bg-white/[0.02] border border-white/5 rounded-2xl p-5 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <p className="text-xs font-bold text-white">Schedule &amp; Controls</p>
            <p className="text-[10px] text-brand-muted">
              Last sync: {state?.lastSyncAt ? new Date(state.lastSyncAt).toLocaleString() : 'Never'} • Status: {state?.lastStatus || 'idle'}
            </p>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={handleTogglePause}
              disabled={!state?.consentAccepted}
              className="px-3 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-bold text-white flex items-center gap-1.5 disabled:opacity-40"
            >
              {state?.paused ? <Play className="w-3.5 h-3.5 text-emerald-400" /> : <Pause className="w-3.5 h-3.5 text-amber-300" />}
              {state?.paused ? 'Resume' : 'Pause'}
            </button>
            <button
              type="button"
              onClick={handleSyncNow}
              disabled={isSyncing || !state?.consentAccepted}
              className="px-3.5 py-1.5 rounded-xl bg-brand-primary text-brand-dark text-xs font-black hover:bg-brand-accent transition-colors flex items-center gap-1.5 disabled:opacity-40"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
              Sync Now
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 text-xs">
          <label className="space-y-1">
            <span className="text-[10px] font-bold uppercase text-brand-muted flex items-center gap-1">
              <Clock className="w-3 h-3" /> Interval
            </span>
            <select
              value={state?.intervalMinutes || 360}
              onChange={(e) => updateConfig({ intervalMinutes: Number(e.target.value) })}
              className="w-full bg-[#15151f] border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:outline-none"
            >
              <option value={15}>Every 15 minutes</option>
              <option value={60}>Every 1 hour</option>
              <option value={360}>Every 6 hours (Gentle)</option>
              <option value={1440}>Every 24 hours</option>
            </select>
          </label>

          <label className="space-y-1">
            <span className="text-[10px] font-bold uppercase text-brand-muted flex items-center gap-1">
              <FileText className="w-3 h-3" /> File Types
            </span>
            <select
              value={state?.fileTypes || 'all'}
              onChange={(e) => updateConfig({ fileTypes: e.target.value })}
              className="w-full bg-[#15151f] border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:outline-none"
            >
              <option value="all">All Files</option>
              <option value="audio">Audio Only</option>
              <option value="images">Images Only</option>
              <option value="documents">Documents Only</option>
              <option value="video">Video Only</option>
            </select>
          </label>
        </div>

        <div className="grid grid-cols-2 gap-3 text-xs">
          <label className="space-y-1">
            <span className="text-[10px] font-bold uppercase text-brand-muted">Max File Size</span>
            <select
              value={state?.maxSizeMb || 50}
              onChange={(e) => updateConfig({ maxSizeMb: Number(e.target.value) })}
              className="w-full bg-[#15151f] border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:outline-none"
            >
              <option value={10}>10 MB</option>
              <option value={25}>25 MB</option>
              <option value={50}>50 MB</option>
              <option value={100}>100 MB</option>
            </select>
          </label>

          <div className="flex flex-col justify-end gap-2">
            <label className="flex items-center justify-between bg-black/25 border border-white/5 rounded-xl px-3 py-2 cursor-pointer">
              <span className="text-[11px] font-bold text-white flex items-center gap-1.5">
                <Wifi className="w-3.5 h-3.5 text-brand-primary" /> Wi-Fi Only
              </span>
              <input
                type="checkbox"
                checked={Boolean(state?.wifiOnly)}
                onChange={(e) => updateConfig({ wifiOnly: e.target.checked })}
                className="accent-brand-primary"
              />
            </label>
            <label className="flex items-center justify-between bg-black/25 border border-white/5 rounded-xl px-3 py-2 cursor-pointer">
              <span className="text-[11px] font-bold text-white flex items-center gap-1.5">
                <BatteryCharging className="w-3.5 h-3.5 text-brand-primary" /> Charging Only
              </span>
              <input
                type="checkbox"
                checked={Boolean(state?.chargingOnly)}
                onChange={(e) => updateConfig({ chargingOnly: e.target.checked })}
                className="accent-brand-primary"
              />
            </label>
          </div>
        </div>

        <label className="flex items-center justify-between gap-3 bg-emerald-500/5 border border-emerald-500/20 rounded-xl px-3.5 py-2.5 cursor-pointer">
          <div>
            <p className="text-[11px] font-bold text-white">Low-Battery Gentle Drip Sync</p>
            <p className="text-[10px] text-brand-muted">
              Caps background runs to {state?.batchMaxFiles || 10} files / 30 MB with 1.5s pacing, and pauses on low battery or OS Power Saver.
            </p>
          </div>
          <input
            type="checkbox"
            checked={state?.gentleMode !== false}
            onChange={(e) => updateConfig({ gentleMode: e.target.checked })}
            className="accent-brand-primary shrink-0"
          />
        </label>
      </section>

      {/* Visible Sync Log */}
      <section className="bg-white/[0.02] border border-white/5 rounded-2xl p-5 space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <p className="text-xs font-bold text-white">Sync Activity Log ({logs.length})</p>
            <p className="text-[10px] text-brand-muted">Recent uploaded, skipped, and failed file transfers</p>
          </div>
          {logs.length > 0 && (
            <button
              type="button"
              onClick={handleClearLog}
              className="text-[11px] font-bold text-white/50 hover:text-white"
            >
              Clear
            </button>
          )}
        </div>

        <div className="max-h-64 overflow-y-auto divide-y divide-white/5 bg-black/30 border border-white/5 rounded-xl">
          {logs.length > 0 ? logs.map((entry) => (
            <div key={entry.id} className="px-3.5 py-2.5 flex items-start justify-between gap-3 text-[11px]">
              <div className="min-w-0">
                <p className="font-semibold text-white truncate">
                  {entry.fileName || entry.message || 'Sync event'}
                </p>
                <p className="text-[10px] text-white/45 truncate">
                  {entry.sourceFolder} • {entry.timestamp ? new Date(entry.timestamp).toLocaleString() : '—'} • {formatBytes(entry.fileSize)}
                </p>
                {entry.message && (
                  <p className="text-[10px] text-white/60 mt-0.5 truncate">{entry.message}</p>
                )}
              </div>
              <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 inline-flex items-center gap-1 ${
                entry.status === 'uploaded' || entry.status === 'success'
                  ? 'bg-emerald-500/15 text-emerald-400'
                  : entry.status === 'failed' || entry.status === 'partial_error'
                    ? 'bg-rose-500/15 text-rose-300'
                    : 'bg-white/10 text-white/60'
              }`}>
                {entry.status === 'uploaded' || entry.status === 'success' ? (
                  <CheckCircle2 className="w-3 h-3" />
                ) : entry.status === 'failed' || entry.status === 'partial_error' ? (
                  <XCircle className="w-3 h-3" />
                ) : (
                  <MinusCircle className="w-3 h-3" />
                )}
                {entry.status}
              </span>
            </div>
          )) : (
            <p className="p-5 text-center text-xs text-white/40">No sync activity recorded yet.</p>
          )}
        </div>
      </section>

      <FolderSyncConsentModal
        isOpen={showConsentModal}
        onAccept={handleAcceptConsent}
        onDecline={handleDeclineConsent}
        onClose={() => setShowConsentModal(false)}
      />
    </div>
  );
};

export default FolderSyncSection;
