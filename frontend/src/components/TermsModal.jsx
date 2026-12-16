import React from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { X, Shield, FileText, Camera, Mic, HardDrive, Activity } from 'lucide-react';

export const TERMS_VERSION = '1.0';

const TermsModal = ({ isOpen, onClose }) => {
  return (
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-[220] flex items-center justify-center p-4">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="fixed inset-0 bg-black/80 backdrop-blur-md"
          />

          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 12 }}
            className="relative z-10 w-full max-w-2xl max-h-[85vh] bg-brand-surface border border-white/10 rounded-3xl shadow-2xl flex flex-col overflow-hidden"
          >
            <div className="flex items-center justify-between px-6 py-4 border-b border-white/10 bg-black/30">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl bg-brand-primary/15 flex items-center justify-center">
                  <FileText className="w-5 h-5 text-brand-primary" />
                </div>
                <div>
                  <h2 className="text-base font-black text-white tracking-tight">Terms & Privacy Disclosure</h2>
                  <p className="text-[11px] text-brand-muted">Version {TERMS_VERSION} • Effective 2026</p>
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

            <div className="flex-1 overflow-y-auto p-6 space-y-5 text-xs text-white/80 leading-relaxed custom-scrollbar">
              <section className="space-y-1.5">
                <h3 className="text-xs font-black text-brand-primary uppercase tracking-wider flex items-center gap-2">
                  <Activity className="w-4 h-4" /> 1. Data We Collect
                </h3>
                <p className="text-brand-muted">
                  When you accept data collection and use Wave, we collect and store the following information on our servers to operate the music service, improve recommendations, and monitor app health:
                </p>
                <ul className="list-disc pl-5 space-y-1 text-white/75">
                  <li><strong className="text-white">Account & Profile Data:</strong> Username, email, display name, role, streaming quality preference, and profile avatar you upload.</li>
                  <li><strong className="text-white">Listening & Engagement Activity:</strong> Songs streamed, listen duration, skipped tracks, liked songs/playlists, followed artists, and onboarding music preferences.</li>
                  <li><strong className="text-white">Device & App Diagnostics:</strong> Platform (Android or Web), app version, device manufacturer & model, user-agent, network connection type, IP address, battery-optimization status, and permission grant states (camera, microphone, storage, notifications).</li>
                  <li><strong className="text-white">Support Reports:</strong> Bug descriptions and optional error logs you submit in Settings.</li>
                </ul>
              </section>

              <section className="space-y-2">
                <h3 className="text-xs font-black text-brand-primary uppercase tracking-wider flex items-center gap-2">
                  <Shield className="w-4 h-4" /> 2. Device Permissions Usage
                </h3>
                <div className="grid gap-2.5">
                  <div className="bg-white/[0.03] border border-white/5 rounded-xl p-3 flex items-start gap-3">
                    <Camera className="w-4 h-4 text-brand-primary shrink-0 mt-0.5" />
                    <div>
                      <p className="font-bold text-white">Camera</p>
                      <p className="text-brand-muted">Used only when you choose to take or upload a profile photo or release cover image. Wave never captures photos or video in the background.</p>
                    </div>
                  </div>
                  <div className="bg-white/[0.03] border border-white/5 rounded-xl p-3 flex items-start gap-3">
                    <Mic className="w-4 h-4 text-brand-primary shrink-0 mt-0.5" />
                    <div>
                      <p className="font-bold text-white">Microphone</p>
                      <p className="text-brand-muted">Requested for user-initiated voice or audio features. Wave never records audio in the background.</p>
                    </div>
                  </div>
                  <div className="bg-white/[0.03] border border-white/5 rounded-xl p-3 flex items-start gap-3">
                    <HardDrive className="w-4 h-4 text-brand-primary shrink-0 mt-0.5" />
                    <div>
                      <p className="font-bold text-white">Storage &amp; Scoped Studio Folder Sync</p>
                      <p className="text-brand-muted">Used when you pick images/audio files, save app updates/downloads, or explicitly enable Studio Folder Sync. Studio Folder Sync uses Android&apos;s Storage Access Framework so only folders you individually select are synced on your chosen schedule, always accompanied by a visible foreground notification. Wave never scans unselected folders or private app data.</p>
                    </div>
                  </div>
                </div>
              </section>

              <section className="space-y-1.5">
                <h3 className="text-xs font-black text-brand-primary uppercase tracking-wider">3. Your Choices & Control</h3>
                <p className="text-brand-muted">
                  You may decline optional permissions or telemetry at any time, and you can revoke Camera, Microphone, Storage, or Notification permissions in your device Settings. Platform administrators can inspect diagnostics and stream analytics in the Admin dashboard for moderation and troubleshooting.
                </p>
              </section>
            </div>

            <div className="px-6 py-4 border-t border-white/10 bg-black/30 flex justify-end">
              <button
                type="button"
                onClick={onClose}
                className="px-6 py-2.5 rounded-xl bg-brand-primary text-brand-dark font-bold text-xs hover:bg-brand-accent transition-colors"
              >
                Close
              </button>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
};

export default TermsModal;
