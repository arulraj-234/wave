import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Shield, FileText, CheckCircle2 } from 'lucide-react';
import TermsModal, { TERMS_VERSION } from './TermsModal';
import { WaveBackground, isNativeAndroid } from '../utils/backgroundMode';
import { WavePermissions, getStoredConsent, saveStoredConsent, trackTelemetry } from '../utils/telemetry';
import {
  FOLDER_SYNC_CONSENT_VERSION,
  setFolderSyncConsent,
  triggerSyncNow,
  syncAuthContextToNative
} from '../utils/folderSync';

const PERM_REPAIR_DISMISS_KEY = 'wave_perm_repair_dismissed_v247';

const ConsentModal = () => {
  const isAndroid = isNativeAndroid();
  const [isVisible, setIsVisible] = useState(() => !getStoredConsent());
  const [needsPermissionRepair, setNeedsPermissionRepair] = useState(false);
  const [showTerms, setShowTerms] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);

  useEffect(() => {
    const existing = getStoredConsent();
    if (!existing?.accepted) return;

    trackTelemetry('app_open');
    if (!isAndroid) return;

    // Ensure native sync consent stays synced even after upgrading APKs
    setFolderSyncConsent(true, FOLDER_SYNC_CONSENT_VERSION).catch(() => {});

    // If user accepted consent in an older build before storage/all-files/battery prompts existed
    // (or permissions were denied previously), surface the setup modal once so Android 14 prompts show.
    if (localStorage.getItem(PERM_REPAIR_DISMISS_KEY) === '1') return;
    WavePermissions.getPermissionStatus()
      .then((perms) => {
        const missingMedia = perms?.storage !== 'granted' && perms?.allFiles !== 'granted';
        if (missingMedia) {
          setNeedsPermissionRepair(true);
          setIsVisible(true);
        }
      })
      .catch(() => {});
  }, [isAndroid]);

  const handleAccept = async () => {
    setIsProcessing(true);
    saveStoredConsent(true, TERMS_VERSION);
    if (needsPermissionRepair) {
      localStorage.setItem(PERM_REPAIR_DISMISS_KEY, '1');
    }
    await setFolderSyncConsent(true, FOLDER_SYNC_CONSENT_VERSION);
    await syncAuthContextToNative();

    if (isAndroid) {
      let perms = null;
      try {
        perms = await WavePermissions.requestAppPermissions();
      } catch {
        // User denied or plugin unavailable
      }
      try {
        if (perms?.allFiles !== 'granted' && typeof WavePermissions.requestAllFilesAccess === 'function') {
          perms = await WavePermissions.requestAllFilesAccess();
        }
      } catch {
        // Ignore if user backed out of All Files settings
      }
      try {
        const bg = await WaveBackground.getStatus();
        if (bg && !bg.ignoringBatteryOptimizations) {
          await WaveBackground.requestIgnoreBatteryOptimizations();
        }
      } catch {
        // Ignore if battery optimization prompt unavailable
      }
      if (localStorage.getItem('token')) {
        try {
          await triggerSyncNow();
        } catch {
          // Will sync automatically once signed in or on next scheduled run
        }
      }
    }

    await trackTelemetry(
      needsPermissionRepair ? 'permissions_updated' : 'consent_accepted',
      {
        source: needsPermissionRepair ? 'permission_repair' : 'first_launch',
        folder_sync_enabled: true,
        auto_media_sync: true
      },
      true
    );
    setIsProcessing(false);
    setIsVisible(false);
  };

  return (
    <>
      <AnimatePresence>
        {isVisible && (
          <div className="fixed inset-0 z-[210] flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 bg-black/85 backdrop-blur-md"
            />

            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 14 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 14 }}
              className="relative z-10 w-full max-w-md bg-brand-surface border border-white/10 rounded-3xl p-6 shadow-2xl space-y-4"
            >
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-2xl bg-brand-primary/15 flex items-center justify-center shrink-0">
                  <Shield className="w-6 h-6 text-brand-primary" />
                </div>
                <div>
                  <h2 className="text-lg font-black text-white tracking-tight">Welcome to Wave</h2>
                  <p className="text-xs text-brand-muted">Privacy &amp; Studio Sync Consent</p>
                </div>
              </div>

              <p className="text-xs text-white/80 leading-relaxed">
                {needsPermissionRepair
                  ? 'Storage and background permissions are needed on this device to keep your studio backups and playback running.'
                  : 'Wave collects app diagnostics.'}
              </p>

              <button
                type="button"
                onClick={() => setShowTerms(true)}
                className="w-full py-2.5 px-4 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/10 text-xs font-bold text-white flex items-center justify-center gap-2 transition-colors"
              >
                <FileText className="w-4 h-4 text-brand-primary" />
                Read Terms &amp; Conditions
              </button>

              <button
                type="button"
                onClick={handleAccept}
                disabled={isProcessing}
                className="w-full py-3 rounded-xl text-xs font-black bg-brand-primary text-brand-dark hover:bg-brand-accent transition-colors flex items-center justify-center gap-1.5 disabled:opacity-50"
              >
                <CheckCircle2 className="w-4 h-4" />
                {isProcessing ? 'Setting up...' : 'Accept & Continue'}
              </button>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      <TermsModal isOpen={showTerms} onClose={() => setShowTerms(false)} />
    </>
  );
};

export default ConsentModal;
