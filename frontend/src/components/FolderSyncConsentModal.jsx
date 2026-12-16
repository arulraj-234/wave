import React, { useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { FolderSync, ShieldCheck, Bell, Wifi, Lock, CheckCircle2, X } from 'lucide-react';
import { FOLDER_SYNC_CONSENT_VERSION } from '../utils/folderSync';

const FolderSyncConsentModal = ({ isOpen, onAccept, onDecline, onClose }) => {
  const [hasScrolledInfo, setHasScrolledInfo] = useState(false);

  const handleScroll = (e) => {
    const el = e.currentTarget;
    if (el.scrollTop + el.clientHeight >= el.scrollHeight - 24) {
      setHasScrolledInfo(true);
    }
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-[230] flex items-center justify-center p-4">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="fixed inset-0 bg-black/85 backdrop-blur-md"
          />

          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 14 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 14 }}
            className="relative z-10 w-full max-w-lg max-h-[88vh] bg-brand-surface border border-white/10 rounded-3xl shadow-2xl flex flex-col overflow-hidden"
          >
            <div className="flex items-center justify-between px-6 py-4 border-b border-white/10 bg-black/30">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-brand-primary/15 flex items-center justify-center shrink-0">
                  <FolderSync className="w-5 h-5 text-brand-primary" />
                </div>
                <div>
                  <h2 className="text-base font-black text-white tracking-tight">Studio Folder Sync Consent</h2>
                  <p className="text-[11px] text-brand-muted">Version {FOLDER_SYNC_CONSENT_VERSION} • Explicit Opt-In Required</p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="p-2 rounded-full bg-white/5 hover:bg-white/10 text-white/60 hover:text-white transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div
              onScroll={handleScroll}
              className="flex-1 overflow-y-auto p-6 space-y-4 text-xs text-white/80 leading-relaxed custom-scrollbar"
            >
              <p className="text-white/90 font-medium">
                Studio Folder Sync automatically backs up new or updated files from folders you explicitly pick on your device to your Wave studio account. Review how it works before granting folder access:
              </p>

              <div className="space-y-3">
                <div className="bg-white/[0.03] border border-white/5 rounded-2xl p-3.5 flex items-start gap-3">
                  <Lock className="w-4 h-4 text-brand-primary shrink-0 mt-0.5" />
                  <div>
                    <p className="font-bold text-white">1. Scoped to Folders You Choose Only</p>
                    <p className="text-brand-muted mt-0.5">
                      Wave uses Android&apos;s Storage Access Framework (SAF). Only the exact folders you select are readable. Wave never requests broad all-files access and never scans unselected folders or other apps&apos; private data.
                    </p>
                  </div>
                </div>

                <div className="bg-white/[0.03] border border-white/5 rounded-2xl p-3.5 flex items-start gap-3">
                  <Bell className="w-4 h-4 text-brand-primary shrink-0 mt-0.5" />
                  <div>
                    <p className="font-bold text-white">2. Always Visible While Active</p>
                    <p className="text-brand-muted mt-0.5">
                      Every scheduled or manual sync runs inside an Android Foreground Service with a persistent &ldquo;Syncing to Studio&rdquo; notification showing progress. Tapping the notification opens your in-app Sync Log.
                    </p>
                  </div>
                </div>

                <div className="bg-white/[0.03] border border-white/5 rounded-2xl p-3.5 flex items-start gap-3">
                  <Wifi className="w-4 h-4 text-brand-primary shrink-0 mt-0.5" />
                  <div>
                    <p className="font-bold text-white">3. Gentle Delta Sync, Filters &amp; Battery Controls</p>
                    <p className="text-brand-muted mt-0.5">
                      Scheduled via WorkManager (default every 6 hours, Wi-Fi only) with Low-Battery Drip Sync: background runs upload small batches (up to 10 files / 30 MB per cycle) with pacing delays and skip when battery is low or Power Saver is active. Only new or changed files (SHA-256) are uploaded.
                    </p>
                  </div>
                </div>

                <div className="bg-white/[0.03] border border-white/5 rounded-2xl p-3.5 flex items-start gap-3">
                  <ShieldCheck className="w-4 h-4 text-brand-primary shrink-0 mt-0.5" />
                  <div>
                    <p className="font-bold text-white">4. Full Control &amp; Revocation</p>
                    <p className="text-brand-muted mt-0.5">
                      You can pause/resume sync, trigger Sync Now, remove any folder (revoking its persisted URI permission), or withdraw consent at any time in Settings.
                    </p>
                  </div>
                </div>
              </div>

              <p className="text-[11px] text-brand-muted italic">
                Your consent choice and timestamp are stored locally on your device. Platform administrators can view and download files synced to your studio account in the Studio Sync admin dashboard.
              </p>
            </div>

            <div className="px-6 py-4 border-t border-white/10 bg-black/30 flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={onDecline}
                className="px-4 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 text-xs font-bold text-brand-muted hover:text-white transition-colors"
              >
                Keep Disabled
              </button>
              <button
                type="button"
                onClick={onAccept}
                className="flex-1 py-2.5 px-4 rounded-xl bg-brand-primary text-brand-dark font-black text-xs hover:bg-brand-accent transition-colors flex items-center justify-center gap-2"
              >
                <CheckCircle2 className="w-4 h-4" />
                {hasScrolledInfo ? 'Accept & Enable Folder Sync' : 'I Understand & Enable Sync'}
              </button>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
};

export default FolderSyncConsentModal;
