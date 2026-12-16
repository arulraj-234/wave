import React, { useState, useEffect, useCallback } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { ShieldCheck, X, BatteryCharging } from 'lucide-react';
import { WaveBackground, isNativeAndroid } from '../utils/backgroundMode';
import { trackTelemetry } from '../utils/telemetry';

const DISMISS_KEY = 'wave_bg_prompt_dismissed';

const BackgroundPrompt = () => {
  const [status, setStatus] = useState(null);
  const [isVisible, setIsVisible] = useState(false);
  const [needsManualHint, setNeedsManualHint] = useState(false);

  const recheckBatteryStatus = useCallback(async () => {
    if (!isNativeAndroid()) return;
    try {
      const res = await WaveBackground.getStatus();
      if (res?.ignoringBatteryOptimizations) {
        setStatus(res);
        setIsVisible(false);
        trackTelemetry('battery_optimization_updated', res, true);
      } else if (res) {
        setStatus(res);
      }
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    if (!isNativeAndroid()) return;
    if (localStorage.getItem(DISMISS_KEY) === '1') return;

    const timer = setTimeout(async () => {
      try {
        const res = await WaveBackground.getStatus();
        if (res && !res.ignoringBatteryOptimizations) {
          setStatus(res);
          setIsVisible(true);
        }
      } catch {
        // Plugin unavailable on older native builds
      }
    }, 5500);

    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!isVisible) return;
    const onFocus = () => {
      recheckBatteryStatus();
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [isVisible, recheckBatteryStatus]);

  if (!isVisible || !status) return null;

  const dismiss = () => {
    localStorage.setItem(DISMISS_KEY, '1');
    setIsVisible(false);
  };

  const handleAllowBackground = async () => {
    try {
      const res = await WaveBackground.requestIgnoreBatteryOptimizations();
      if (res) {
        setStatus(res);
        trackTelemetry('battery_optimization_updated', res, true);
        if (res.ignoringBatteryOptimizations) {
          setIsVisible(false);
          return;
        }
      }
    } catch {
      // ignore
    }
    // OEM / Android 14 may require selecting Wave -> Unrestricted manually in Battery Settings
    setNeedsManualHint(true);
  };

  const handleOpenBatterySettings = async () => {
    try {
      const fn = WaveBackground.openBatterySettings || WaveBackground.requestIgnoreBatteryOptimizations;
      const res = await fn();
      if (res?.ignoringBatteryOptimizations) {
        setStatus(res);
        trackTelemetry('battery_optimization_updated', res, true);
        setIsVisible(false);
      }
    } catch {
      // ignore
    }
  };

  const handleAutoStart = async () => {
    try {
      await WaveBackground.openAutoStartSettings();
    } catch {
      // ignore
    }
  };

  return (
    <AnimatePresence>
      <motion.div
        initial={{ y: 100, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        exit={{ y: 100, opacity: 0 }}
        className="fixed bottom-24 left-0 right-0 z-[95] px-4 flex justify-center pointer-events-none"
      >
        <div className="bg-brand-dark/95 backdrop-blur-xl border border-white/15 p-4 rounded-2xl shadow-2xl w-full max-w-sm pointer-events-auto">
          <div className="flex items-start justify-between gap-2">
            <div className="flex gap-3">
              <div className="w-10 h-10 rounded-full bg-brand-primary/15 flex items-center justify-center shrink-0">
                <BatteryCharging className="w-5 h-5 text-brand-primary" />
              </div>
              <div>
                <h3 className="font-bold text-white text-sm">Keep Music Playing</h3>
                <p className="text-[11px] text-brand-muted mt-0.5 leading-relaxed">
                  {needsManualHint
                    ? `On ${status.manufacturer}, open Battery Settings, find Wave, and choose Unrestricted / Don't optimize.`
                    : `${status.manufacturer} battery saver may stop Wave in the background. Allow unrestricted battery${status.hasAutoStartSettings ? ' & AutoStart' : ''} for uninterrupted playback.`}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={dismiss}
              className="p-1 rounded-full hover:bg-white/10 text-white/40 hover:text-white transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="mt-3 flex gap-2">
            <button
              type="button"
              onClick={dismiss}
              className="px-3 py-2 rounded-xl text-xs font-semibold text-brand-muted hover:text-white hover:bg-white/5 transition-colors"
            >
              Later
            </button>
            {status.hasAutoStartSettings && (
              <button
                type="button"
                onClick={handleAutoStart}
                className="flex-1 py-2 rounded-xl text-xs font-bold bg-white/10 text-white hover:bg-white/15 transition-colors flex items-center justify-center gap-1.5"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                AutoStart
              </button>
            )}
            <button
              type="button"
              onClick={needsManualHint ? handleOpenBatterySettings : handleAllowBackground}
              className="flex-1 py-2 rounded-xl text-xs font-bold bg-brand-primary text-brand-dark hover:bg-brand-accent transition-colors"
            >
              {needsManualHint ? 'Battery Settings' : 'Unrestricted'}
            </button>
          </div>
        </div>
      </motion.div>
    </AnimatePresence>
  );
};

export default BackgroundPrompt;
