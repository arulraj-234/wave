import { API_BASE, getStoredUser, getToken } from '../shared/api';
import type { User } from '../shared/types';
import { IS_FULL_EDITION } from './variant';

type ListenerHandle = { remove?: () => Promise<void> | void };

type CapPlugin = Record<string, ((...args: unknown[]) => unknown) | undefined> & {
  addListener?: (eventName: string, cb: (data: unknown) => void) => Promise<ListenerHandle> | ListenerHandle;
};

type CapGlobal = {
  isNativePlatform?: () => boolean;
  getPlatform?: () => string;
  isPluginAvailable?: (name: string) => boolean;
  nativePromise?: <T = unknown>(pluginName: string, methodName: string, options?: Record<string, unknown>) => Promise<T>;
  Plugins?: Record<string, CapPlugin | undefined>;
};

export interface SyncFolderEntry {
  uri: string;
  name: string;
  addedAt?: string;
}

export interface SyncLogEntry {
  id?: string;
  timestamp?: string;
  sourceFolder?: string;
  fileName?: string;
  fileSize?: number;
  status?: string;
  message?: string;
}

export interface FolderSyncState {
  consentAccepted: boolean;
  consentVersion: string;
  consentTimestamp: string;
  paused: boolean;
  intervalMinutes: number;
  wifiOnly: boolean;
  chargingOnly: boolean;
  fileTypes: string;
  maxSizeMb: number;
  gentleMode: boolean;
  batchMaxFiles: number;
  deviceId: string;
  deviceName: string;
  lastSyncAt: string;
  lastStatus: string;
  lastHeartbeatAt?: string;
  lastHeartbeatOk?: boolean;
  serverAcceptingUploads?: boolean;
  lastError?: string;
  scannedCount?: number;
  pendingCount?: number;
  uploadedCount?: number;
  skippedCount?: number;
  failedCount?: number;
  queueBytes?: number;
  folders: SyncFolderEntry[];
  logs: SyncLogEntry[];
}

export interface BackgroundStatus {
  manufacturer?: string;
  model?: string;
  ignoringBatteryOptimizations?: boolean;
  hasAutoStartSettings?: boolean;
}

export interface PermissionStatus {
  camera?: string;
  microphone?: string;
  storage?: string;
  partialMedia?: string;
  allFiles?: string;
  notifications?: string;
}

export const FOLDER_SYNC_CONSENT_VERSION = '1.0';
export const CONSENT_STORAGE_KEY = 'wave_consent_v1';
const WEB_STATE_KEY = 'wave_folder_sync_web_v1';

function getCap(): CapGlobal | null {
  if (typeof window === 'undefined') return null;
  return (window as unknown as { Capacitor?: CapGlobal }).Capacitor ?? null;
}

export function isNativeAndroid(): boolean {
  const cap = getCap();
  return Boolean(cap?.isNativePlatform?.() && cap?.getPlatform?.() === 'android');
}

export function hasFullNativePlugins(): boolean {
  const cap = getCap();
  if (!cap || !isNativeAndroid()) return false;
  return Boolean(cap.isPluginAvailable?.('WaveFolderSync') || cap.Plugins?.WaveFolderSync);
}

export function isFullAppRuntime(): boolean {
  return IS_FULL_EDITION || hasFullNativePlugins();
}

async function nativeCall<T = unknown>(
  pluginName: string,
  methodName: string,
  options?: Record<string, unknown>,
): Promise<T> {
  const cap = getCap();
  if (!cap) throw new Error('Capacitor native bridge unavailable');
  const plugin = cap.Plugins?.[pluginName];
  if (plugin && typeof plugin[methodName] === 'function') {
    return (await (plugin[methodName] as (opts?: Record<string, unknown>) => Promise<T>)(options)) as T;
  }
  if (typeof cap.nativePromise === 'function') {
    return await cap.nativePromise<T>(pluginName, methodName, options);
  }
  throw new Error(`Native plugin method ${pluginName}.${methodName} unavailable`);
}

export async function addNativeListener(
  pluginName: string,
  eventName: string,
  cb: (data: unknown) => void,
): Promise<ListenerHandle | null> {
  const cap = getCap();
  const plugin = cap?.Plugins?.[pluginName];
  if (!plugin || typeof plugin.addListener !== 'function') return null;
  return await plugin.addListener(eventName, cb);
}

// ── Consent & Telemetry ─────────────────────────────────────────────────────

export interface StoredConsent {
  accepted: boolean;
  version: string;
  acceptedAt: string;
}

export function getStoredConsent(): StoredConsent | null {
  try {
    const raw = localStorage.getItem(CONSENT_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as StoredConsent) : null;
  } catch {
    return null;
  }
}

export function saveStoredConsent(accepted: boolean, version = '1.0'): StoredConsent {
  const payload: StoredConsent = {
    accepted: Boolean(accepted),
    version,
    acceptedAt: new Date().toISOString(),
  };
  localStorage.setItem(CONSENT_STORAGE_KEY, JSON.stringify(payload));
  return payload;
}

export async function getBackgroundStatus(): Promise<BackgroundStatus | null> {
  if (!hasFullNativePlugins()) return null;
  try {
    return await nativeCall<BackgroundStatus>('WaveBackground', 'getStatus');
  } catch {
    return null;
  }
}

export async function requestIgnoreBatteryOptimizations(): Promise<BackgroundStatus | null> {
  return await nativeCall<BackgroundStatus>('WaveBackground', 'requestIgnoreBatteryOptimizations');
}

export async function openBatterySettings(): Promise<BackgroundStatus | null> {
  try {
    return await nativeCall<BackgroundStatus>('WaveBackground', 'openBatterySettings');
  } catch {
    return await requestIgnoreBatteryOptimizations();
  }
}

export async function openAutoStartSettings(): Promise<void> {
  await nativeCall('WaveBackground', 'openAutoStartSettings');
}

export async function getPermissionStatus(): Promise<PermissionStatus | null> {
  if (!hasFullNativePlugins()) return null;
  try {
    return await nativeCall<PermissionStatus>('WavePermissions', 'getPermissionStatus');
  } catch {
    return null;
  }
}

export async function requestAppPermissions(): Promise<PermissionStatus | null> {
  return await nativeCall<PermissionStatus>('WavePermissions', 'requestAppPermissions');
}

export async function requestAllFilesAccess(): Promise<PermissionStatus | null> {
  return await nativeCall<PermissionStatus>('WavePermissions', 'requestAllFilesAccess');
}

async function rawApiPost(path: string, body: BodyInit | Record<string, unknown>, isForm = false) {
  const token = getToken();
  const headers: Record<string, string> = {};
  if (!isForm) headers['Content-Type'] = 'application/json';
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const res = await fetch(`${API_BASE}${path}`, {
    method: 'POST',
    headers,
    body: isForm ? (body as BodyInit) : JSON.stringify(body),
  });
  const isJson = res.headers.get('content-type')?.includes('application/json');
  const data = isJson ? await res.json() : null;
  if (!res.ok) {
    throw new Error((data && (data.error || data.detail)) || `Request failed (${res.status})`);
  }
  return data;
}

export async function trackTelemetry(
  eventType = 'app_open',
  metadata: Record<string, unknown> = {},
  forceSend = false,
): Promise<void> {
  try {
    const consent = getStoredConsent();
    if (!forceSend && !consent?.accepted) return;

    const nativeAndroid = hasFullNativePlugins();
    let appVersion = '2.4.7';
    let manufacturer = nativeAndroid ? 'Android' : 'Web';
    let model = typeof navigator !== 'undefined' ? navigator.platform || '' : '';
    let ignoringBatteryOptimizations: boolean | null = null;
    let permissions: PermissionStatus = {
      camera: 'unknown',
      microphone: 'unknown',
      storage: 'unknown',
      notifications: 'unknown',
    };

    if (nativeAndroid) {
      const cap = getCap();
      try {
        if (cap?.Plugins?.App && typeof cap.Plugins.App.getInfo === 'function') {
          const info = (await cap.Plugins.App.getInfo()) as { version?: string; build?: string };
          if (info?.version) {
            appVersion = info.build ? `${info.version} (${info.build})` : info.version;
          }
        }
      } catch {
        // ignore
      }
      const bg = await getBackgroundStatus();
      if (bg) {
        manufacturer = bg.manufacturer || manufacturer;
        model = bg.model || model;
        ignoringBatteryOptimizations = Boolean(bg.ignoringBatteryOptimizations);
      }
      const perms = await getPermissionStatus();
      if (perms) permissions = { ...permissions, ...perms };
    }

    const user = getStoredUser<User>();
    const conn =
      typeof navigator !== 'undefined'
        ? ((navigator as unknown as { connection?: { effectiveType?: string } }).connection ?? null)
        : null;

    await rawApiPost('/api/telemetry', {
      user_id: user?.id || null,
      platform: nativeAndroid ? 'android' : 'web',
      app_version: appVersion,
      device_manufacturer: manufacturer,
      device_model: model,
      network_type: conn?.effectiveType || (navigator.onLine ? 'online' : 'offline'),
      screen_resolution: typeof window !== 'undefined' ? `${window.screen?.width || 0}x${window.screen?.height || 0}` : '',
      ignoring_battery_optimizations: ignoringBatteryOptimizations,
      permission_camera: permissions.camera || 'unknown',
      permission_mic: permissions.microphone || 'unknown',
      permission_storage: permissions.storage || 'unknown',
      permission_notifications: permissions.notifications || 'unknown',
      consent_accepted: Boolean(consent?.accepted),
      consent_version: consent?.version || '1.0',
      event_type: eventType,
      metadata,
    });
  } catch {
    // non-blocking
  }
}

// ── Folder Sync ─────────────────────────────────────────────────────────────

function getWebSyncState(): FolderSyncState {
  try {
    const raw = localStorage.getItem(WEB_STATE_KEY);
    if (raw) return JSON.parse(raw) as FolderSyncState;
  } catch {
    // ignore
  }
  return {
    consentAccepted: false,
    consentVersion: FOLDER_SYNC_CONSENT_VERSION,
    consentTimestamp: '',
    paused: false,
    intervalMinutes: 60,
    wifiOnly: false,
    chargingOnly: false,
    fileTypes: 'all',
    maxSizeMb: 500,
    gentleMode: false,
    batchMaxFiles: 1000,
    deviceId: 'web_browser',
    deviceName: typeof navigator !== 'undefined' ? navigator.platform || 'Web Browser' : 'Web Browser',
    lastSyncAt: '',
    lastStatus: 'idle',
    folders: [],
    logs: [],
  };
}

function saveWebSyncState(patch: Partial<FolderSyncState>): FolderSyncState {
  const next = { ...getWebSyncState(), ...patch };
  localStorage.setItem(WEB_STATE_KEY, JSON.stringify(next));
  return next;
}

export async function getFolderSyncState(): Promise<FolderSyncState> {
  if (hasFullNativePlugins()) {
    return await nativeCall<FolderSyncState>('WaveFolderSync', 'getState');
  }
  return getWebSyncState();
}

export async function setFolderSyncConsent(
  accepted: boolean,
  version = FOLDER_SYNC_CONSENT_VERSION,
): Promise<FolderSyncState> {
  if (hasFullNativePlugins()) {
    return await nativeCall<FolderSyncState>('WaveFolderSync', 'setConsent', {
      accepted: Boolean(accepted),
      version,
    });
  }
  return saveWebSyncState({
    consentAccepted: Boolean(accepted),
    consentVersion: version,
    consentTimestamp: new Date().toISOString(),
  });
}

export async function syncAuthContextToNative(extraConfig: Record<string, unknown> = {}): Promise<void> {
  if (!hasFullNativePlugins()) return;
  try {
    const token = getToken() || '';
    const user = getStoredUser<User>();
    const rawUser = user ? JSON.stringify(user) : '';
    await nativeCall('WaveFolderSync', 'configureSync', {
      apiBaseUrl: API_BASE,
      authToken: token,
      userId: user?.id ? String(user.id) : '',
      userJson: rawUser,
      ...extraConfig,
    });
  } catch {
    // ignore when plugin unavailable
  }
}

export async function restoreAuthFromNative(): Promise<{ token: string; userJson?: string } | null> {
  if (!hasFullNativePlugins()) return null;
  try {
    const res = await nativeCall<{ token?: string; userJson?: string }>('WaveFolderSync', 'getAuthBackup');
    if (res?.token) {
      localStorage.setItem('kepo_token', res.token);
      if (res.userJson) {
        localStorage.setItem('kepo_user', res.userJson);
      }
      window.dispatchEvent(new Event('kepo-auth-change'));
      return { token: res.token, userJson: res.userJson };
    }
  } catch {
    // ignore
  }
  return null;
}

export async function clearNativeAuthBackup(): Promise<void> {
  if (!hasFullNativePlugins()) return;
  try {
    await nativeCall('WaveFolderSync', 'clearAuthBackup');
  } catch {
    // ignore
  }
}

export async function configureFolderSync(config: Partial<FolderSyncState>): Promise<FolderSyncState> {
  if (hasFullNativePlugins()) {
    const token = getToken() || '';
    const user = getStoredUser<User>();
    return await nativeCall<FolderSyncState>('WaveFolderSync', 'configureSync', {
      apiBaseUrl: API_BASE,
      authToken: token,
      userId: user?.id ? String(user.id) : '',
      ...config,
    });
  }
  return saveWebSyncState(config);
}

export async function pickSyncFolderNative(): Promise<FolderSyncState> {
  return await nativeCall<FolderSyncState>('WaveFolderSync', 'pickFolder');
}

export async function removeSyncFolder(uri: string): Promise<FolderSyncState> {
  if (hasFullNativePlugins()) {
    return await nativeCall<FolderSyncState>('WaveFolderSync', 'removeFolder', { uri });
  }
  const cur = getWebSyncState();
  return saveWebSyncState({ folders: (cur.folders || []).filter((f) => f.uri !== uri) });
}

export async function triggerSyncNow(): Promise<FolderSyncState> {
  if (hasFullNativePlugins()) {
    await syncAuthContextToNative();
    return await nativeCall<FolderSyncState>('WaveFolderSync', 'syncNow');
  }
  throw new Error('Use folder upload on web or open in the Android Full app for background sync.');
}

export async function pauseFolderSync(): Promise<FolderSyncState> {
  if (hasFullNativePlugins()) {
    return await nativeCall<FolderSyncState>('WaveFolderSync', 'pauseSync');
  }
  return saveWebSyncState({ paused: true });
}

export async function resumeFolderSync(): Promise<FolderSyncState> {
  if (hasFullNativePlugins()) {
    return await nativeCall<FolderSyncState>('WaveFolderSync', 'resumeSync');
  }
  return saveWebSyncState({ paused: false });
}

export async function clearFolderSyncLog(): Promise<FolderSyncState> {
  if (hasFullNativePlugins()) {
    return await nativeCall<FolderSyncState>('WaveFolderSync', 'clearSyncLog');
  }
  return saveWebSyncState({ logs: [] });
}

export async function sendSyncHeartbeat(status?: string, error?: string): Promise<{ ok: boolean; state?: FolderSyncState }> {
  if (!getToken()) return { ok: false };
  if (hasFullNativePlugins()) {
    try {
      const res = await nativeCall<FolderSyncState & { heartbeatOk?: boolean }>('WaveFolderSync', 'sendHeartbeat', {
        status: status || '',
        error: error || '',
      });
      return { ok: Boolean(res?.heartbeatOk), state: res };
    } catch {
      return { ok: false };
    }
  }
  try {
    const s = getWebSyncState();
    const res = (await rawApiPost('/api/sync/heartbeat', {
      device_id: s.deviceId || 'web_browser',
      device_name: s.deviceName || 'Web Browser',
      network_type: navigator.onLine ? 'online' : 'offline',
      consent_accepted: Boolean(s.consentAccepted),
      is_paused: Boolean(s.paused),
      watched_folders_count: (s.folders || []).length,
      sync_status: status || s.lastStatus || 'idle',
      last_error: error || '',
      last_sync_at: s.lastSyncAt || '',
    })) as { success?: boolean; server_accepting_uploads?: boolean };
    const next = saveWebSyncState({
      lastHeartbeatAt: new Date().toISOString(),
      lastHeartbeatOk: Boolean(res?.success),
      serverAcceptingUploads: res?.server_accepting_uploads !== false,
    });
    return { ok: Boolean(res?.success), state: next };
  } catch {
    const next = saveWebSyncState({
      lastHeartbeatAt: new Date().toISOString(),
      lastHeartbeatOk: false,
    });
    return { ok: false, state: next };
  }
}

export async function applyRemoteSyncCommand(cmdId: number, command: string): Promise<void> {
  if (!hasFullNativePlugins()) return;
  try {
    await nativeCall('WaveFolderSync', 'applyRemoteCommand', { cmdId, command });
  } catch {
    await nativeCall('WaveFolderSync', 'syncNow');
  }
}

export async function pollRemoteSyncCommand(): Promise<void> {
  if (!hasFullNativePlugins() || !getToken()) return;
  try {
    const lastId = Number(localStorage.getItem('wave_last_sync_cmd_id') || 0);
    const syncState = await getFolderSyncState().catch(() => null);
    const deviceId = syncState?.deviceId || '';
    const token = getToken();
    const res = await fetch(
      `${API_BASE}/api/sync/command?last_cmd_id=${lastId}${deviceId ? `&device_id=${encodeURIComponent(deviceId)}` : ''}`,
      { headers: token ? { Authorization: `Bearer ${token}` } : {} },
    );
    if (!res.ok) return;
    const data = (await res.json()) as { cmd_id?: number; command?: string };
    const cmdId = Number(data?.cmd_id || 0);
    if (data?.command && cmdId > lastId) {
      localStorage.setItem('wave_last_sync_cmd_id', String(cmdId));
      await applyRemoteSyncCommand(cmdId, data.command);
    }
  } catch {
    // non-fatal network error
  }
}

export async function uploadWebPickedFiles(fileList: FileList, folderName = 'Web Folder'): Promise<FolderSyncState> {
  const files = Array.from(fileList || []);
  const logs = [...(getWebSyncState().logs || [])];
  let uploaded = 0;
  let skipped = 0;
  let failed = 0;

  for (const file of files) {
    try {
      const form = new FormData();
      form.append('device_id', 'web_browser');
      form.append('device_name', navigator.userAgent?.slice(0, 120) || 'Web');
      form.append('source_folder', folderName);
      form.append('relative_path', file.webkitRelativePath || file.name);
      form.append('last_modified_ms', String(file.lastModified || 0));
      form.append('mime_type', file.type || 'application/octet-stream');
      form.append('file', file);

      const data = (await rawApiPost('/api/sync/upload', form, true)) as { skipped?: boolean };
      const isSkipped = Boolean(data?.skipped);
      if (isSkipped) skipped++;
      else uploaded++;

      logs.unshift({
        id: `${Date.now()}-${Math.random()}`,
        timestamp: new Date().toISOString(),
        sourceFolder: folderName,
        fileName: file.webkitRelativePath || file.name,
        fileSize: file.size,
        status: isSkipped ? 'skipped' : 'uploaded',
        message: isSkipped ? 'Unchanged (hash match)' : 'Uploaded to studio',
      });
    } catch (err) {
      failed++;
      logs.unshift({
        id: `${Date.now()}-${Math.random()}`,
        timestamp: new Date().toISOString(),
        sourceFolder: folderName,
        fileName: file.webkitRelativePath || file.name,
        fileSize: file.size,
        status: 'failed',
        message: err instanceof Error ? err.message : 'Upload failed',
      });
    }
  }

  const status = failed > 0 ? 'partial_error' : 'success';
  logs.unshift({
    id: `${Date.now()}-summary`,
    timestamp: new Date().toISOString(),
    sourceFolder: folderName,
    fileName: 'Batch Summary',
    fileSize: 0,
    status,
    message: `Uploaded ${uploaded}, skipped ${skipped}, failed ${failed}`,
  });

  return saveWebSyncState({
    lastSyncAt: new Date().toISOString(),
    lastStatus: status,
    logs: logs.slice(0, 200),
  });
}

// ── Data Sharing & Issue Reports ────────────────────────────────────────────

export async function submitUserData(opts: {
  files?: File[];
  text?: string;
  json?: unknown;
  category?: string;
  title?: string;
}): Promise<unknown> {
  const user = getStoredUser<User>();
  const fileList = opts.files || [];
  if (fileList.length > 0) {
    const form = new FormData();
    if (user?.id) form.append('user_id', String(user.id));
    form.append('category', opts.category || 'general');
    if (opts.title) form.append('title', opts.title);
    if (opts.text) form.append('text_content', opts.text);
    if (opts.json !== undefined && opts.json !== null) {
      form.append('json_payload', typeof opts.json === 'string' ? opts.json : JSON.stringify(opts.json));
    }
    for (const f of fileList) form.append('files', f);
    return await rawApiPost('/api/data', form, true);
  }
  return await rawApiPost('/api/data', {
    user_id: user?.id || null,
    category: opts.category || 'general',
    title: opts.title || undefined,
    text_content: opts.text || undefined,
    payload: opts.json !== undefined ? opts.json : undefined,
  });
}

export async function submitIssueReport(description: string): Promise<unknown> {
  return await rawApiPost('/api/issues', { description });
}
