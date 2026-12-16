import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Shield, FileText, CheckCircle2 } from 'lucide-react';
import TermsModal, { TERMS_VERSION } from './TermsModal';
import { isNativeAndroid } from '../utils/backgroundMode';
import { WavePermissions, getStoredConsent, saveStoredConsent, trackTelemetry } from '../utils/telemetry';

const ConsentModal = () => {
  const [isVisible, setIsVisible] = useState(() => !getStoredConsent());
  const [showTerms, setShowTerms] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);

  useEffect(() => {
    const existing = getStoredConsent();
    if (existing?.accepted) {
      trackTelemetry('app_open');
    }
  }, []);

  const handleAccept = async () => {
    setIsProcessing(true);
    saveStoredConsent(true, TERMS_VERSION);

    if (isNativeAndroid()) {
      try {
        await WavePermissions.requestAppPermissions();
      } catch {
        // User denied or plugin unavailable
      }
    }

    await trackTelemetry('consent_accepted', { source: 'first_launch' }, true);
    setIsProcessing(false);
    setIsVisible(false);
  };

  const handleDecline = async () => {
    saveStoredConsent(false, TERMS_VERSION);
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
              className="relative z-10 w-full max-w-md bg-brand-surface border border-white/10 rounded-3xl p-6 shadow-2xl space-y-5"
            >
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-2xl bg-brand-primary/15 flex items-center justify-center shrink-0">
                  <Shield className="w-6 h-6 text-brand-primary" />
                </div>
                <div>
                  <h2 className="text-lg font-black text-white tracking-tight">Welcome to Wave</h2>
                  <p className="text-xs text-brand-muted">Privacy & Terms</p>
                </div>
              </div>

              <p className="text-xs text-white/80 leading-relaxed">
                We'll collect some data to run and improve your experience on Wave. For full details, please read our Terms & Conditions.
              </p>

              <button
                type="button"
                onClick={() => setShowTerms(true)}
                className="w-full py-2.5 px-4 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/10 text-xs font-bold text-white flex items-center justify-center gap-2 transition-colors"
              >
                <FileText className="w-4 h-4 text-brand-primary" />
                Read Terms & Conditions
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
