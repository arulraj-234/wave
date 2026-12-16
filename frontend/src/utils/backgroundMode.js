import { registerPlugin } from '@capacitor/core';

export const WaveBackground = registerPlugin('WaveBackground');

export const isNativeAndroid = () => {
  if (typeof window === 'undefined' || !window.Capacitor) return false;
  return Boolean(window.Capacitor.isNativePlatform?.() && window.Capacitor.getPlatform?.() === 'android');
};
