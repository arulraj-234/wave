import { registerPlugin } from '@capacitor/core';
import { App as CapacitorApp } from '@capacitor/app';
import api from '../api';
import { WaveBackground, isNativeAndroid } from './backgroundMode';
import pkg from '../../package.json';

export const WavePermissions = registerPlugin('WavePermissions');

const CONSENT_STORAGE_KEY = 'wave_consent_v1';

export const getStoredConsent = () => {
  try {
    const raw = localStorage.getItem(CONSENT_STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
};

export const saveStoredConsent = (accepted, version = '1.0') => {
  const payload = {
    accepted: Boolean(accepted),
    version,
    acceptedAt: new Date().toISOString()
  };
  localStorage.setItem(CONSENT_STORAGE_KEY, JSON.stringify(payload));
  return payload;
};

export const collectDeviceSnapshot = async () => {
  const nativeAndroid = isNativeAndroid();
  let appVersion = pkg.version || '2.2.0';
  let buildNumber = null;
  let manufacturer = nativeAndroid ? 'Android' : 'Web';
  let model = typeof navigator !== 'undefined' ? navigator.platform || '' : '';
  let ignoringBatteryOptimizations = null;
  let permissions = {
    camera: 'unknown',
    microphone: 'unknown',
    storage: 'unknown',
    notifications: 'unknown'
  };

  if (nativeAndroid) {
    try {
      const appInfo = await CapacitorApp.getInfo();
      if (appInfo?.version) appVersion = appInfo.version;
      if (appInfo?.build) buildNumber = appInfo.build;
    } catch {
      // ignore
    }

    try {
      const bg = await WaveBackground.getStatus();
      if (bg) {
        manufacturer = bg.manufacturer || manufacturer;
        model = bg.model || model;
        ignoringBatteryOptimizations = Boolean(bg.ignoringBatteryOptimizations);
      }
    } catch {
      // ignore
    }

    try {
      const perms = await WavePermissions.getPermissionStatus();
      if (perms) {
        permissions = { ...permissions, ...perms };
      }
    } catch {
      // ignore
    }
  }

  const conn = typeof navigator !== 'undefined'
    ? (navigator.connection || navigator.mozConnection || navigator.webkitConnection)
    : null;

  const consent = getStoredConsent();

  return {
    platform: nativeAndroid ? 'android' : 'web',
    app_version: buildNumber ? `${appVersion} (${buildNumber})` : appVersion,
    device_manufacturer: manufacturer,
    device_model: model,
    network_type: conn?.effectiveType || (typeof navigator !== 'undefined' && navigator.onLine ? 'online' : 'offline'),
    screen_resolution: typeof window !== 'undefined' ? `${window.screen?.width || 0}x${window.screen?.height || 0}` : '',
    ignoring_battery_optimizations: ignoringBatteryOptimizations,
    permission_camera: permissions.camera,
    permission_mic: permissions.microphone,
    permission_storage: permissions.storage,
    permission_notifications: permissions.notifications,
    consent_accepted: Boolean(consent?.accepted),
    consent_version: consent?.version || '1.0'
  };
};

export const trackTelemetry = async (eventType = 'app_open', metadata = {}, forceSend = false) => {
  try {
    const consent = getStoredConsent();
    if (!forceSend && !consent?.accepted) return;

    let userId = null;
    try {
      const u = JSON.parse(localStorage.getItem('user') || '{}');
      userId = u?.user_id || u?.id || null;
    } catch {
      userId = null;
    }

    const snapshot = await collectDeviceSnapshot();
    await api.post('/api/telemetry', {
      ...snapshot,
      user_id: userId,
      event_type: eventType,
      metadata
    });
  } catch {
    // Non-blocking telemetry
  }
};
