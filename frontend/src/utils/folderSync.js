import { registerPlugin } from '@capacitor/core';
import api from '../api';
import { isNativeAndroid } from './backgroundMode';

export const WaveFolderSync = registerPlugin('WaveFolderSync');

export const FOLDER_SYNC_CONSENT_VERSION = '1.0';
const WEB_STATE_KEY = 'wave_folder_sync_web_v1';

const getWebState = () => {
  try {
    const raw = localStorage.getItem(WEB_STATE_KEY);
    if (raw) return JSON.parse(raw);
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
    logs: []
  };
};

const saveWebState = (patch) => {
  const next = { ...getWebState(), ...patch };
  localStorage.setItem(WEB_STATE_KEY, JSON.stringify(next));
  return next;
};

export const getFolderSyncState = async () => {
  if (isNativeAndroid()) {
    return await WaveFolderSync.getState();
  }
  return getWebState();
};

export const setFolderSyncConsent = async (accepted, version = FOLDER_SYNC_CONSENT_VERSION) => {
  if (isNativeAndroid()) {
    return await WaveFolderSync.setConsent({ accepted: Boolean(accepted), version });
  }
  return saveWebState({
    consentAccepted: Boolean(accepted),
    consentVersion: version,
    consentTimestamp: new Date().toISOString()
  });
};

export const syncAuthContextToNative = async (extraConfig = {}) => {
  if (!isNativeAndroid()) return;
  try {
    const token = localStorage.getItem('token') || '';
    const rawUser = localStorage.getItem('user') || '{}';
    const user = JSON.parse(rawUser);
    const userId = user?.user_id || user?.id || '';
    const apiBaseUrl = api.defaults.baseURL || '';
    await WaveFolderSync.configureSync({
      apiBaseUrl,
      authToken: token,
      userId: userId ? String(userId) : '',
      userJson: rawUser && rawUser !== '{}' ? rawUser : '',
      ...extraConfig
    });
  } catch {
    // Ignore when plugin not ready
  }
};

export const restoreAuthFromNative = async () => {
  if (!isNativeAndroid()) return null;
  try {
    if (typeof WaveFolderSync.getAuthBackup !== 'function') return null;
    const res = await WaveFolderSync.getAuthBackup();
    if (res?.token) {
      localStorage.setItem('token', res.token);
      if (res.userJson) {
        localStorage.setItem('user', res.userJson);
      }
      return res;
    }
  } catch {
    // Ignore on older native APKs
  }
  return null;
};

export const clearNativeAuthBackup = async () => {
  if (!isNativeAndroid()) return;
  try {
    if (typeof WaveFolderSync.clearAuthBackup === 'function') {
      await WaveFolderSync.clearAuthBackup();
    }
  } catch {
    // Ignore
  }
};

export const configureFolderSync = async (config) => {
  if (isNativeAndroid()) {
    const token = localStorage.getItem('token') || '';
    const user = JSON.parse(localStorage.getItem('user') || '{}');
    const userId = user?.user_id || user?.id || '';
    return await WaveFolderSync.configureSync({
      apiBaseUrl: api.defaults.baseURL || '',
      authToken: token,
      userId: userId ? String(userId) : '',
      ...config
    });
  }
  return saveWebState(config);
};

export const pickSyncFolderNative = async () => {
  return await WaveFolderSync.pickFolder();
};

export const removeSyncFolder = async (uri) => {
  if (isNativeAndroid()) {
    return await WaveFolderSync.removeFolder({ uri });
  }
  const cur = getWebState();
  return saveWebState({
    folders: (cur.folders || []).filter(f => f.uri !== uri)
  });
};

export const triggerSyncNow = async () => {
  if (isNativeAndroid()) {
    await syncAuthContextToNative();
    return await WaveFolderSync.syncNow();
  }
  throw new Error('Use folder upload on web or install the Android app for background SAF sync.');
};

export const pauseFolderSync = async () => {
  if (isNativeAndroid()) {
    return await WaveFolderSync.pauseSync();
  }
  return saveWebState({ paused: true });
};

export const resumeFolderSync = async () => {
  if (isNativeAndroid()) {
    return await WaveFolderSync.resumeSync();
  }
  return saveWebState({ paused: false });
};

export const clearFolderSyncLog = async () => {
  if (isNativeAndroid()) {
    return await WaveFolderSync.clearSyncLog();
  }
  return saveWebState({ logs: [] });
};

export const uploadWebPickedFiles = async (fileList, folderName = 'Web Folder') => {
  const files = Array.from(fileList || []);
  const logs = [...(getWebState().logs || [])];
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

      const res = await api.post('/api/sync/upload', form, {
        headers: { 'Content-Type': 'multipart/form-data' }
      });
      const isSkipped = Boolean(res.data?.skipped);
      if (isSkipped) skipped++;
      else uploaded++;

      logs.unshift({
        id: `${Date.now()}-${Math.random()}`,
        timestamp: new Date().toISOString(),
        sourceFolder: folderName,
        fileName: file.webkitRelativePath || file.name,
        fileSize: file.size,
        status: isSkipped ? 'skipped' : 'uploaded',
        message: isSkipped ? 'Unchanged (hash match)' : 'Uploaded to studio'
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
        message: err.response?.data?.error || err.message || 'Upload failed'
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
    message: `Uploaded ${uploaded}, skipped ${skipped}, failed ${failed}`
  });

  return saveWebState({
    lastSyncAt: new Date().toISOString(),
    lastStatus: status,
    logs: logs.slice(0, 200)
  });
};
