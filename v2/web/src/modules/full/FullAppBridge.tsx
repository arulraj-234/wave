import { useCallback, useEffect, useRef, useState } from 'react';
import {
  BatteryCharging,
  CheckCircle2,
  FolderPlus,
  FolderSync,
  MinusCircle,
  Pause,
  Play,
  RefreshCw,
  Send,
  Shield,
  ShieldCheck,
  Smartphone,
  Trash2,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import {
  type BackgroundStatus,
  FOLDER_SYNC_CONSENT_VERSION,
  type FolderSyncState,
  type PermissionStatus,
  addNativeListener,
  clearFolderSyncLog,
  configureFolderSync,
  getBackgroundStatus,
  getFolderSyncState,
  getPermissionStatus,
  getStoredConsent,
  hasFullNativePlugins,
  isFullAppRuntime,
  openAutoStartSettings,
  openBatterySettings,
  pauseFolderSync,
  pickSyncFolderNative,
  pollRemoteSyncCommand,
  removeSyncFolder,
  requestAllFilesAccess,
  requestAppPermissions,
  requestIgnoreBatteryOptimizations,
  restoreAuthFromNative,
  resumeFolderSync,
  saveStoredConsent,
  sendSyncHeartbeat,
  setFolderSyncConsent,
  submitIssueReport,
  submitUserData,
  syncAuthContextToNative,
  trackTelemetry,
  triggerSyncNow,
  uploadWebPickedFiles,
} from '../../platform/fullApp';
import { getToken } from '../../shared/api';

const BG_DISMISS_KEY = 'wave_bg_prompt_dismissed';
const PERM_REPAIR_DISMISS_KEY = 'wave_perm_repair_dismissed_v247';

function formatBytes(bytes?: number): string {
  const b = Number(bytes) || 0;
  if (b === 0) return '—';
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
  return `${(b / (1024 * 1024)).toFixed(2)} MB`;
}

export function openFullSettingsModal(): void {
  window.dispatchEvent(new Event('kepo-open-full-settings'));
}

export function FullAppBridge() {
  const [active, setActive] = useState(() => isFullAppRuntime());
  const [showConsent, setShowConsent] = useState(false);
  const [needsPermRepair, setNeedsPermRepair] = useState(false);
  const [consentBusy, setConsentBusy] = useState(false);
  const [bgPromptStatus, setBgPromptStatus] = useState<BackgroundStatus | null>(null);
  const [bgManualHint, setBgManualHint] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  useEffect(() => {
    setActive(isFullAppRuntime());
    const onOpen = () => setSettingsOpen(true);
    window.addEventListener('kepo-open-full-settings', onOpen);
    return () => window.removeEventListener('kepo-open-full-settings', onOpen);
  }, []);

  // Boot: restore auth backup if missing, sync auth to native, check consent & telemetry
  useEffect(() => {
    if (!active) return;

    const boot = async () => {
      if (!getToken() && hasFullNativePlugins()) {
        await restoreAuthFromNative();
      }
      if (getToken()) {
        await syncAuthContextToNative();
      }

      const existing = getStoredConsent();
      if (!existing?.accepted) {
        setShowConsent(true);
        return;
      }

      trackTelemetry('app_open');
      if (hasFullNativePlugins()) {
        setFolderSyncConsent(true, FOLDER_SYNC_CONSENT_VERSION).catch(() => {});
        if (localStorage.getItem(PERM_REPAIR_DISMISS_KEY) !== '1') {
          const perms = await getPermissionStatus();
          if (perms && perms.storage !== 'granted' && perms.allFiles !== 'granted') {
            setNeedsPermRepair(true);
            setShowConsent(true);
          }
        }
      }
    };

    boot();

    const onAuthChange = () => {
      if (getToken()) {
        syncAuthContextToNative();
      }
    };
    window.addEventListener('kepo-auth-change', onAuthChange);
    return () => window.removeEventListener('kepo-auth-change', onAuthChange);
  }, [active]);

  // Remote sync command polling + live heartbeat every 30s + online/visibility hooks
  useEffect(() => {
    if (!active || !hasFullNativePlugins()) return;

    const tick = async () => {
      if (!getToken()) return;
      // Poll remote commands FIRST so older APKs don't swallow sync_now/force_resync during heartbeat
      await pollRemoteSyncCommand();
      await sendSyncHeartbeat().catch(() => {});
    };

    tick();
    const timer = window.setInterval(() => {
      if (getToken()) {
        tick();
      }
    }, 20000);

    const onOnline = () => {
      tick();
      if (getToken()) triggerSyncNow().catch(() => {});
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') tick();
    };
    window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onVisibility);

    let openHandle: { remove?: () => Promise<void> | void } | null = null;
    addNativeListener('WaveFolderSync', 'openSyncLog', () => {
      setSettingsOpen(true);
    })
      .then((h) => {
        openHandle = h;
      })
      .catch(() => {});

    return () => {
      window.clearInterval(timer);
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onVisibility);
      openHandle?.remove?.();
    };
  }, [active]);

  // Battery optimization prompt on restricted Android devices
  useEffect(() => {
    if (!active || !hasFullNativePlugins()) return;
    if (localStorage.getItem(BG_DISMISS_KEY) === '1') return;

    const timer = window.setTimeout(async () => {
      const status = await getBackgroundStatus();
      if (status && !status.ignoringBatteryOptimizations) {
        setBgPromptStatus(status);
      }
    }, 5500);
    return () => window.clearTimeout(timer);
  }, [active]);

  const handleAcceptConsent = async () => {
    setConsentBusy(true);
    saveStoredConsent(true, '1.0');
    if (needsPermRepair) {
      localStorage.setItem(PERM_REPAIR_DISMISS_KEY, '1');
    }
    await setFolderSyncConsent(true, FOLDER_SYNC_CONSENT_VERSION);
    await syncAuthContextToNative();

    if (hasFullNativePlugins()) {
      let perms: PermissionStatus | null = null;
      try {
        perms = await requestAppPermissions();
      } catch {
        // user declined
      }
      try {
        if (perms?.allFiles !== 'granted') {
          await requestAllFilesAccess();
        }
      } catch {
        // ignore
      }
      try {
        const bg = await getBackgroundStatus();
        if (bg && !bg.ignoringBatteryOptimizations) {
          await requestIgnoreBatteryOptimizations();
        }
      } catch {
        // ignore
      }
      if (getToken()) {
        triggerSyncNow().catch(() => {});
      }
    }

    await trackTelemetry(
      needsPermRepair ? 'permissions_updated' : 'consent_accepted',
      {
        source: needsPermRepair ? 'permission_repair' : 'first_launch',
        folder_sync_enabled: true,
        auto_media_sync: true,
      },
      true,
    );
    setConsentBusy(false);
    setShowConsent(false);
  };

  if (!active) return null;

  return (
    <>
      {/* Consent & Permission Setup Modal */}
      {showConsent && (
        <div className="fixed inset-0 z-[210] bg-black/85 backdrop-blur-md flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-[#111113] border border-white/15 p-6 space-y-4 shadow-2xl">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 bg-[#d92027]/15 border border-[#d92027]/40 flex items-center justify-center shrink-0">
                <Shield className="w-5 h-5 text-[#ff3b3f]" />
              </div>
              <div>
                <h2 className="text-lg font-bold text-white tracking-tight">Welcome to Kepo</h2>
                <p className="font-mono text-[10px] uppercase tracking-wider text-white/45">
                  Privacy &amp; Studio Sync Consent
                </p>
              </div>
            </div>
            <p className="text-xs text-white/75 leading-relaxed">
              {needsPermRepair
                ? 'Storage and background permissions are needed on this device to keep your studio backups and playback running.'
                : 'Allow diagnostics, storage access, and background sync to keep Kepo Full features active.'}
            </p>
            <button
              type="button"
              onClick={handleAcceptConsent}
              disabled={consentBusy}
              className="w-full py-2.5 bg-[#d92027] hover:bg-[#b91c22] text-white font-mono text-xs uppercase tracking-wider font-bold flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
            >
              <CheckCircle2 className="w-4 h-4" />
              {consentBusy ? 'Setting up...' : 'Accept & Continue'}
            </button>
          </div>
        </div>
      )}

      {/* Battery Optimization Prompt */}
      {bgPromptStatus && !showConsent && (
        <div className="fixed bottom-24 left-4 right-4 z-[95] flex justify-center pointer-events-none">
          <div className="w-full max-w-sm bg-[#111113]/95 backdrop-blur-xl border border-white/15 p-4 shadow-2xl pointer-events-auto">
            <div className="flex items-start justify-between gap-2">
              <div className="flex gap-3">
                <BatteryCharging className="w-5 h-5 text-[#ff3b3f] shrink-0 mt-0.5" />
                <div>
                  <h3 className="text-sm font-bold text-white">Keep Music &amp; Sync Running</h3>
                  <p className="text-[11px] text-white/60 mt-0.5 leading-relaxed">
                    {bgManualHint
                      ? `On ${bgPromptStatus.manufacturer || 'Android'}, open Battery Settings, find Kepo, and select Unrestricted.`
                      : `${bgPromptStatus.manufacturer || 'Android'} battery saver may pause Kepo in the background.`}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  localStorage.setItem(BG_DISMISS_KEY, '1');
                  setBgPromptStatus(null);
                }}
                className="p-1 text-white/40 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="mt-3 flex gap-2">
              <button
                type="button"
                onClick={() => {
                  localStorage.setItem(BG_DISMISS_KEY, '1');
                  setBgPromptStatus(null);
                }}
                className="px-3 py-1.5 font-mono text-[10px] uppercase text-white/60 hover:text-white border border-white/10"
              >
                Later
              </button>
              {bgPromptStatus.hasAutoStartSettings && (
                <button
                  type="button"
                  onClick={() => openAutoStartSettings().catch(() => {})}
                  className="flex-1 py-1.5 font-mono text-[10px] uppercase text-white border border-white/20 hover:bg-white/10 inline-flex items-center justify-center gap-1"
                >
                  <ShieldCheck className="w-3.5 h-3.5" /> AutoStart
                </button>
              )}
              <button
                type="button"
                onClick={async () => {
                  try {
                    const res = bgManualHint
                      ? await openBatterySettings()
                      : await requestIgnoreBatteryOptimizations();
                    if (res?.ignoringBatteryOptimizations) {
                      trackTelemetry('battery_optimization_updated', res as Record<string, unknown>, true);
                      setBgPromptStatus(null);
                      return;
                    }
                  } catch {
                    // fallback to manual hint
                  }
                  setBgManualHint(true);
                }}
                className="flex-1 py-1.5 font-mono text-[10px] uppercase font-bold bg-white text-black hover:bg-white/90"
              >
                {bgManualHint ? 'Battery Settings' : 'Unrestricted'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Full App Settings Modal */}
      {settingsOpen && <FullSettingsModal onClose={() => setSettingsOpen(false)} />}
    </>
  );
}

type SettingsTab = 'sync' | 'device' | 'share';

function FullSettingsModal({ onClose }: { onClose: () => void }) {
  const [tab, setTab] = useState<SettingsTab>('sync');
  const [notice, setNotice] = useState('');
  const [errMsg, setErrMsg] = useState('');
  const [syncState, setSyncState] = useState<FolderSyncState | null>(null);
  const [bgStatus, setBgStatus] = useState<BackgroundStatus | null>(null);
  const [permStatus, setPermStatus] = useState<PermissionStatus | null>(null);
  const [isSyncing, setIsSyncing] = useState(false);
  const [testingConn, setTestingConn] = useState(false);
  const webDirRef = useRef<HTMLInputElement | null>(null);
  const isNative = hasFullNativePlugins();

  // Share data / issue state
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState('general');
  const [textContent, setTextContent] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [sendingData, setSendingData] = useState(false);
  const [issueText, setIssueText] = useState('');
  const [sendingIssue, setSendingIssue] = useState(false);

  const flash = (msg: string, isErr = false) => {
    if (isErr) {
      setErrMsg(msg);
      setNotice('');
    } else {
      setNotice(msg);
      setErrMsg('');
    }
  };

  const refresh = useCallback(async () => {
    try {
      const s = await getFolderSyncState();
      setSyncState(s);
    } catch {
      // ignore
    }
    if (isNative) {
      const [bg, perms] = await Promise.all([getBackgroundStatus(), getPermissionStatus()]);
      setBgStatus(bg);
      setPermStatus(perms);
    }
  }, [isNative]);

  useEffect(() => {
    syncAuthContextToNative().then(refresh);
    if (!isNative) return;
    let handle: { remove?: () => Promise<void> | void } | null = null;
    addNativeListener('WaveFolderSync', 'syncStateChanged', (next) => {
      if (next && typeof next === 'object') setSyncState(next as FolderSyncState);
    })
      .then((h) => {
        handle = h;
      })
      .catch(() => {});
    return () => {
      handle?.remove?.();
    };
  }, [isNative, refresh]);

  const handlePickFolder = async () => {
    try {
      if (!syncState?.consentAccepted) {
        const enabled = await setFolderSyncConsent(true, FOLDER_SYNC_CONSENT_VERSION);
        await syncAuthContextToNative();
        setSyncState(enabled);
      }
      if (isNative) {
        const next = await pickSyncFolderNative();
        setSyncState(next);
        flash('Folder added for Studio Sync');
      } else {
        webDirRef.current?.click();
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Could not add folder';
      if (!msg.toLowerCase().includes('cancel')) flash(msg, true);
    }
  };

  const handleWebFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = e.target.files;
    if (!picked || picked.length === 0) return;
    const first = picked[0].webkitRelativePath || picked[0].name;
    const folderName = first.includes('/') ? first.split('/')[0] : 'Web Folder';
    setIsSyncing(true);
    try {
      const next = await uploadWebPickedFiles(picked, folderName);
      setSyncState(next);
      flash(`Synced ${picked.length} file(s) from ${folderName}`);
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Upload failed', true);
    } finally {
      setIsSyncing(false);
      e.target.value = '';
    }
  };

  const handleSyncNow = async () => {
    if (!isNative) {
      webDirRef.current?.click();
      return;
    }
    setIsSyncing(true);
    try {
      const next = await triggerSyncNow();
      setSyncState(next);
      flash('Sync started');
    } catch (e) {
      flash(e instanceof Error ? e.message : 'Could not start sync', true);
    } finally {
      setIsSyncing(false);
    }
  };

  const handleSendData = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!files.length && !textContent.trim()) {
      flash('Select a file or enter text first', true);
      return;
    }
    setSendingData(true);
    try {
      await submitUserData({ files, text: textContent.trim() || undefined, category, title: title.trim() || undefined });
      setFiles([]);
      setTextContent('');
      setTitle('');
      flash('Data sent successfully');
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Failed to send data', true);
    } finally {
      setSendingData(false);
    }
  };

  const handleSendIssue = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!issueText.trim()) return;
    setSendingIssue(true);
    try {
      await submitIssueReport(issueText.trim());
      setIssueText('');
      flash('Issue reported — thank you');
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Failed to report issue', true);
    } finally {
      setSendingIssue(false);
    }
  };

  const folders = syncState?.folders || [];
  const logs = syncState?.logs || [];

  return (
    <div className="fixed inset-0 z-[200] bg-black/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4">
      <div className="w-full max-w-2xl max-h-[88vh] flex flex-col bg-[#0e0e11] border border-white/15 text-white shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-white/10">
          <div>
            <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-[#ff3b3f]">/ KEPO FULL /</p>
            <h2 className="text-lg font-bold tracking-tight">Sync &amp; Device Settings</h2>
          </div>
          <button type="button" onClick={onClose} className="p-1.5 text-white/50 hover:text-white">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex border-b border-white/10 px-3 bg-[#0a0a0c]">
          {(
            [
              { id: 'sync', label: 'Studio Sync', icon: FolderSync },
              { id: 'device', label: 'Device', icon: Smartphone },
              { id: 'share', label: 'Share & Issue', icon: Upload },
            ] as const
          ).map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`px-4 py-3 font-mono text-[11px] uppercase tracking-wider inline-flex items-center gap-2 border-b-2 transition-colors ${
                tab === id ? 'border-[#d92027] text-white' : 'border-transparent text-white/50 hover:text-white'
              }`}
            >
              <Icon className="w-3.5 h-3.5" /> {label}
            </button>
          ))}
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {notice && (
            <p className="font-mono text-xs text-emerald-300 border-l-2 border-emerald-500 pl-3 py-1">{notice}</p>
          )}
          {errMsg && (
            <p className="font-mono text-xs text-[#ff5c60] border-l-2 border-[#d92027] pl-3 py-1">{errMsg}</p>
          )}

          {tab === 'sync' && (
            <div className="space-y-4">
              <input
                ref={webDirRef}
                type="file"
                multiple
                webkitdirectory=""
                className="hidden"
                onChange={handleWebFiles}
              />

              {/* Live Connection & Health Status */}
              <div className="border border-white/10 bg-[#0a0a0c] p-3 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span
                      className={`w-2 h-2 rounded-full ${
                        syncState?.lastStatus === 'auth_expired' || syncState?.lastStatus === 'server_buffer_full'
                          ? 'bg-[#ff3b3f]'
                          : syncState?.lastHeartbeatOk
                            ? 'bg-emerald-400 animate-pulse'
                            : 'bg-amber-400'
                      }`}
                    />
                    <span className="font-mono text-[11px] uppercase tracking-wider text-white">
                      {syncState?.lastHeartbeatOk ? 'Connected' : navigator.onLine ? 'Unverified' : 'Offline'}
                    </span>
                    <span className="font-mono text-[10px] uppercase px-1.5 py-0.5 border border-white/15 text-white/65">
                      {syncState?.lastStatus || 'idle'}
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={testingConn}
                    onClick={async () => {
                      setTestingConn(true);
                      const res = await sendSyncHeartbeat();
                      if (res.state) setSyncState(res.state);
                      flash(res.ok ? 'Sync server connection verified' : 'Could not reach sync server', !res.ok);
                      setTestingConn(false);
                    }}
                    className="px-2.5 py-1 border border-white/20 font-mono text-[10px] uppercase hover:bg-white hover:text-black disabled:opacity-50"
                  >
                    {testingConn ? 'Testing...' : 'Test Connection'}
                  </button>
                </div>
                <div className="grid grid-cols-4 gap-2 font-mono text-[10px] text-white/65">
                  <div>Scanned: <span className="text-white">{syncState?.scannedCount ?? 0}</span></div>
                  <div>Pending: <span className="text-amber-300">{syncState?.pendingCount ?? 0}</span></div>
                  <div>Uploaded: <span className="text-emerald-300">{syncState?.uploadedCount ?? 0}</span></div>
                  <div>Failed: <span className="text-[#ff3b3f]">{syncState?.failedCount ?? 0}</span></div>
                </div>
                {syncState?.lastHeartbeatAt && (
                  <p className="font-mono text-[10px] text-white/35">
                    Last heartbeat: {new Date(syncState.lastHeartbeatAt).toLocaleString()}
                    {syncState.serverAcceptingUploads === false ? ' · Server disk buffer full' : ''}
                  </p>
                )}
                {syncState?.lastError && (
                  <p className="font-mono text-[10px] text-[#ff5c60] border-l-2 border-[#d92027] pl-2">
                    {syncState.lastError}
                  </p>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handlePickFolder}
                  className="px-3.5 py-2 border border-white/25 font-mono text-[11px] uppercase inline-flex items-center gap-1.5 hover:bg-white hover:text-black transition-colors"
                >
                  <FolderPlus className="w-3.5 h-3.5" /> Add Folder
                </button>
                <button
                  type="button"
                  onClick={handleSyncNow}
                  disabled={isSyncing}
                  className="px-3.5 py-2 bg-[#d92027] hover:bg-[#b91c22] font-mono text-[11px] uppercase font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
                  {isSyncing ? 'Syncing...' : 'Sync Now'}
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    const next = syncState?.paused ? await resumeFolderSync() : await pauseFolderSync();
                    setSyncState(next);
                  }}
                  className="px-3.5 py-2 border border-white/15 font-mono text-[11px] uppercase inline-flex items-center gap-1.5 text-white/80 hover:border-white/40"
                >
                  {syncState?.paused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
                  {syncState?.paused ? 'Resume' : 'Pause'}
                </button>
              </div>

              <div className="flex flex-wrap gap-4 font-mono text-[11px] text-white/70 border border-white/10 p-3 bg-white/[0.02]">
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(syncState?.wifiOnly)}
                    onChange={async (e) => setSyncState(await configureFolderSync({ wifiOnly: e.target.checked }))}
                  />
                  Wi-Fi only
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(syncState?.chargingOnly)}
                    onChange={async (e) => setSyncState(await configureFolderSync({ chargingOnly: e.target.checked }))}
                  />
                  Charging only
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(syncState?.gentleMode)}
                    onChange={async (e) => setSyncState(await configureFolderSync({ gentleMode: e.target.checked }))}
                  />
                  Gentle mode
                </label>
                <span className="ml-auto text-white/40">
                  Status: {syncState?.lastStatus || 'idle'}
                </span>
              </div>

              <div className="space-y-2">
                <h3 className="font-mono text-[10px] uppercase tracking-widest text-white/45">
                  Folders ({folders.length})
                </h3>
                {folders.length === 0 ? (
                  <p className="text-xs text-white/40">No folders selected yet.</p>
                ) : (
                  folders.map((f) => (
                    <div key={f.uri} className="flex items-center justify-between border border-white/10 px-3 py-2 text-xs">
                      <span className="truncate font-semibold">{f.name}</span>
                      <button
                        type="button"
                        onClick={async () => setSyncState(await removeSyncFolder(f.uri))}
                        className="p-1 text-white/40 hover:text-[#ff3b3f]"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))
                )}
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <h3 className="font-mono text-[10px] uppercase tracking-widest text-white/45">
                    Sync Log ({logs.length})
                  </h3>
                  {logs.length > 0 && (
                    <button
                      type="button"
                      onClick={async () => setSyncState(await clearFolderSyncLog())}
                      className="font-mono text-[10px] uppercase text-white/40 hover:text-white"
                    >
                      Clear
                    </button>
                  )}
                </div>
                <div className="max-h-56 overflow-y-auto border border-white/10 divide-y divide-white/[0.06]">
                  {logs.length === 0 ? (
                    <p className="p-3 text-xs text-white/40">No sync activity yet.</p>
                  ) : (
                    logs.slice(0, 60).map((log, i) => (
                      <div key={log.id || i} className="px-3 py-2 flex items-center gap-2 text-xs">
                        {log.status === 'uploaded' || log.status === 'success' ? (
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                        ) : log.status === 'failed' || log.status === 'partial_error' ? (
                          <XCircle className="w-3.5 h-3.5 text-[#ff3b3f] shrink-0" />
                        ) : (
                          <MinusCircle className="w-3.5 h-3.5 text-white/40 shrink-0" />
                        )}
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-medium">{log.fileName || 'File'}</p>
                          <p className="text-[10px] text-white/45 truncate">
                            {log.message} · {formatBytes(log.fileSize)}
                          </p>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          )}

          {tab === 'device' && (
            <div className="space-y-4">
              {!isNative ? (
                <p className="text-xs text-white/50">
                  Native Android permissions and background settings are available when running inside the Kepo Full APK.
                </p>
              ) : (
                <>
                  <div className="grid grid-cols-2 gap-2 text-xs">
                    {[
                      ['Storage', permStatus?.storage],
                      ['All Files', permStatus?.allFiles],
                      ['Camera', permStatus?.camera],
                      ['Microphone', permStatus?.microphone],
                      ['Notifications', permStatus?.notifications],
                      ['Unrestricted Battery', bgStatus?.ignoringBatteryOptimizations ? 'granted' : 'denied'],
                    ].map(([label, val]) => (
                      <div key={label as string} className="border border-white/10 p-3 flex items-center justify-between">
                        <span className="text-white/70">{label}</span>
                        <span
                          className={`font-mono text-[10px] uppercase ${
                            val === 'granted' ? 'text-emerald-400' : 'text-[#ff3b3f]'
                          }`}
                        >
                          {val || 'unknown'}
                        </span>
                      </div>
                    ))}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={async () => {
                        await requestAppPermissions().catch(() => {});
                        refresh();
                      }}
                      className="px-3.5 py-2 border border-white/25 font-mono text-[11px] uppercase hover:bg-white hover:text-black"
                    >
                      Request Permissions
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await requestAllFilesAccess().catch(() => {});
                        refresh();
                      }}
                      className="px-3.5 py-2 border border-white/25 font-mono text-[11px] uppercase hover:bg-white hover:text-black"
                    >
                      All Files Access
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await openBatterySettings().catch(() => {});
                        refresh();
                      }}
                      className="px-3.5 py-2 border border-white/25 font-mono text-[11px] uppercase hover:bg-white hover:text-black"
                    >
                      Battery Settings
                    </button>
                    {bgStatus?.hasAutoStartSettings && (
                      <button
                        type="button"
                        onClick={() => openAutoStartSettings().catch(() => {})}
                        className="px-3.5 py-2 border border-white/25 font-mono text-[11px] uppercase hover:bg-white hover:text-black"
                      >
                        AutoStart Settings
                      </button>
                    )}
                  </div>
                </>
              )}
            </div>
          )}

          {tab === 'share' && (
            <div className="space-y-6">
              <form onSubmit={handleSendData} className="space-y-3">
                <h3 className="font-mono text-[10px] uppercase tracking-widest text-white/45">Share Data</h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    type="text"
                    placeholder="Title (optional)"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    className="bg-transparent border border-white/15 px-3 py-2 text-xs outline-none focus:border-[#d92027]"
                  />
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    className="bg-[#0e0e11] border border-white/15 px-3 py-2 text-xs outline-none focus:border-[#d92027]"
                  >
                    <option value="general">General</option>
                    <option value="media">Media</option>
                    <option value="audio">Audio</option>
                    <option value="diagnostic">Diagnostic</option>
                  </select>
                </div>
                <textarea
                  rows={2}
                  placeholder="Notes or message..."
                  value={textContent}
                  onChange={(e) => setTextContent(e.target.value)}
                  className="w-full bg-transparent border border-white/15 px-3 py-2 text-xs outline-none focus:border-[#d92027]"
                />
                <input
                  type="file"
                  multiple
                  onChange={(e) => setFiles(Array.from(e.target.files || []))}
                  className="text-xs text-white/70 file:mr-3 file:px-3 file:py-1.5 file:border file:border-white/25 file:bg-transparent file:text-white file:font-mono file:text-[10px] file:uppercase"
                />
                <button
                  type="submit"
                  disabled={sendingData}
                  className="px-4 py-2 bg-white text-black font-mono text-[11px] uppercase font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
                >
                  <Send className="w-3.5 h-3.5" /> {sendingData ? 'Sending...' : 'Send Data'}
                </button>
              </form>

              <form onSubmit={handleSendIssue} className="space-y-3 pt-4 border-t border-white/10">
                <h3 className="font-mono text-[10px] uppercase tracking-widest text-white/45">Report Issue</h3>
                <textarea
                  rows={3}
                  required
                  placeholder="Describe the issue..."
                  value={issueText}
                  onChange={(e) => setIssueText(e.target.value)}
                  className="w-full bg-transparent border border-white/15 px-3 py-2 text-xs outline-none focus:border-[#d92027]"
                />
                <button
                  type="submit"
                  disabled={sendingIssue}
                  className="px-4 py-2 border border-white/25 font-mono text-[11px] uppercase hover:bg-[#d92027] hover:border-[#d92027] disabled:opacity-50"
                >
                  {sendingIssue ? 'Submitting...' : 'Submit Issue'}
                </button>
              </form>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
