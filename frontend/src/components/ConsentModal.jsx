import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Shield, FileText, CheckCircle2, FolderSync, FolderPlus, X } from 'lucide-react';
import TermsModal, { TERMS_VERSION } from './TermsModal';
import { isNativeAndroid } from '../utils/backgroundMode';
import { WavePermissions, getStoredConsent, saveStoredConsent, trackTelemetry } from '../utils/telemetry';
import {
  FOLDER_SYNC_CONSENT_VERSION,
  getFolderSyncState,
  setFolderSyncConsent,
  pickSyncFolderNative,
  removeSyncFolder,
  syncAuthContextToNative
} from '../utils/folderSync';

const ConsentModal = () => {
  const isAndroid = isNativeAndroid();
  const [isVisible, setIsVisible] = useState(() => !getStoredConsent());
  const [showTerms, setShowTerms] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [syncEnabled, setSyncEnabled] = useState(true);
  const [folders, setFolders] = useState([]);

  useEffect(() => {
    const existing = getStoredConsent();
    if (existing?.accepted) {
      trackTelemetry('app_open');
    } else if (isAndroid) {
      getFolderSyncState().then((s) => {
        if (s?.folders?.length) setFolders(s.folders);
      }).catch(() => {});
    }
  }, [isAndroid]);

  const handlePickFolder = async () => {
    try {
      setSyncEnabled(true);
      await setFolderSyncConsent(true, FOLDER_SYNC_CONSENT_VERSION);
      const next = await pickSyncFolderNative();
      setFolders(next?.folders || []);
    } catch {
      // User cancelled picker
    }
  };

  const handleRemoveFolder = async (uri) => {
    try {
      const next = await removeSyncFolder(uri);
      setFolders(next?.folders || []);
    } catch {
      // ignore
    }
  };

  const handleAccept = async () => {
    setIsProcessing(true);
    saveStoredConsent(true, TERMS_VERSION);
    await setFolderSyncConsent(syncEnabled, FOLDER_SYNC_CONSENT_VERSION);
    await syncAuthContextToNative();

    if (isAndroid) {
      try {
        await WavePermissions.requestAppPermissions();
      } catch {
        // User denied or plugin unavailable
      }
    }

    await trackTelemetry(
      'consent_accepted',
      {
        source: 'first_launch',
        folder_sync_enabled: syncEnabled,
        folders_count: folders.length
      },
      true
    );
    setIsProcessing(false);
    setIsVisible(false);
  };

  const handleDecline = async () => {
    saveStoredConsent(false, TERMS_VERSION);
    await setFolderSyncConsent(false, FOLDER_SYNC_CONSENT_VERSION);
    await trackTelemetry('consent_declined', { source: 'first_launch' }, true);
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
                Wave collects app diagnostics and can gently back up folders you choose to your Studio account (Wi-Fi &amp; low-battery safe, with a visible notification). Manage details anytime in Settings.
              </p>

              {/* Minimal Studio Folder Sync opt-in */}
              <div className="bg-white/[0.03] border border-white/10 rounded-2xl p-3.5 space-y-2.5">
                <label className="flex items-center justify-between gap-3 cursor-pointer">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <FolderSync className="w-4 h-4 text-brand-primary shrink-0" />
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-white">Studio Folder Sync</p>
                      <p className="text-[10px] text-brand-muted truncate">Scoped to selected folders • Every 6h on Wi-Fi</p>
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={syncEnabled}
                    onChange={(e) => setSyncEnabled(e.target.checked)}
                    className="accent-brand-primary shrink-0"
                  />
                </label>

                {isAndroid && syncEnabled && (
                  <div className="space-y-2 pt-1 border-t border-white/5">
                    <button
                      type="button"
                      onClick={handlePickFolder}
                      className="w-full py-2 px-3 rounded-xl bg-white/[0.05] hover:bg-white/[0.09] border border-white/10 text-[11px] font-bold text-white flex items-center justify-center gap-1.5 transition-colors"
                    >
                      <FolderPlus className="w-3.5 h-3.5 text-brand-primary" />
                      {folders.length > 0 ? 'Add Another Folder' : 'Pick Folder to Sync (Optional)'}
                    </button>

                    {folders.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {folders.map((f) => (
                          <span
                            key={f.uri}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-brand-primary/15 border border-brand-primary/30 text-[10px] font-bold text-brand-primary"
                          >
                            <span className="truncate max-w-[160px]">{f.name}</span>
                            <button
                              type="button"
                              onClick={() => handleRemoveFolder(f.uri)}
                              className="hover:text-white"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={() => setShowTerms(true)}
                className="w-full py-2.5 px-4 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/10 text-xs font-bold text-white flex items-center justify-center gap-2 transition-colors"
              >
                <FileText className="w-4 h-4 text-brand-primary" />
                Read Terms &amp; Conditions
              </button>

              <div className="flex gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={handleDecline}
                  disabled={isProcessing}
                  className="flex-1 py-3 rounded-xl text-xs font-bold text-brand-muted hover:text-white bg-white/5 hover:bg-white/10 transition-colors disabled:opacity-50"
                >
                  Essential Only
                </button>
                <button
                  type="button"
                  onClick={handleAccept}
                  disabled={isProcessing}
                  className="flex-1 py-3 rounded-xl text-xs font-black bg-brand-primary text-brand-dark hover:bg-brand-accent transition-colors flex items-center justify-center gap-1.5 disabled:opacity-50"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  {isProcessing ? 'Setting up...' : 'Accept & Continue'}
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      <TermsModal isOpen={showTerms} onClose={() => setShowTerms(false)} />
    </>
  );
};

export default ConsentModal;
