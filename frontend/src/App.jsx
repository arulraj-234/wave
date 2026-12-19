import { HashRouter as Router, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import React, { useState, useEffect, Suspense, lazy } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import api from './api';

import Login from './pages/Login';
import Dashboard from './pages/Dashboard';
const Register = lazy(() => import('./pages/Register'));
const Artist = lazy(() => import('./pages/Artist'));
const Admin = lazy(() => import('./pages/Admin'));
const Onboarding = lazy(() => import('./pages/Onboarding'));
import ProfileSettingsModal from './components/ProfileSettingsModal';
import { StatusBar, Style } from '@capacitor/status-bar';
import ErrorBoundary from './components/ErrorBoundary';
import UpdatePrompt from './components/UpdatePrompt';
import BackgroundPrompt from './components/BackgroundPrompt';
import ConsentModal from './components/ConsentModal';
import { WaveFolderSync, getFolderSyncState, syncAuthContextToNative, restoreAuthFromNative } from './utils/folderSync';
import { isNativeAndroid } from './utils/backgroundMode';
const safeGetUser = () => {
  try {
    return JSON.parse(localStorage.getItem('user') || '{}') || {};
  } catch {
    return {};
  }
};

const getDefaultRouteForUser = () => {
  const user = safeGetUser();
  if (user.role === 'admin') return '/admin';
  if (user.role === 'artist') return '/artist';
  if (user.role === 'listener' && !user.onboarding_completed) return '/onboarding';
  return '/dashboard';
};

const HomeRedirect = ({ isAuthenticated }) => {
  if (!isAuthenticated) return <Navigate to="/login" replace />;
  return <Navigate to={getDefaultRouteForUser()} replace />;
};

const ProtectedRoute = ({ children, allowedRoles, isAuthenticated }) => {
  const user = safeGetUser();
  if (!isAuthenticated) return <Navigate to="/login" replace />;
  
  if (allowedRoles && !allowedRoles.includes(user.role)) {
    if (user.role === 'admin') return <Navigate to="/admin" replace />;
    if (user.role === 'artist') return <Navigate to="/artist" replace />;
    return <Navigate to="/dashboard" replace />;
  }
  
  const currentPath = window.location.hash?.replace('#', '') || '/';
  if (user.role === 'listener' && !user.onboarding_completed && !currentPath.includes('/onboarding')) {
    return <Navigate to="/onboarding" replace />;
  }
  
  if (user.role === 'listener' && user.onboarding_completed && currentPath.includes('/onboarding')) {
    return <Navigate to="/dashboard" replace />;
  }
  
  return children;
};

// Animated route wrapper
const AnimatedRoutes = ({ isAuthenticated, setIsAuthenticated }) => {
  const location = useLocation();
  return (
    <AnimatePresence>
      <motion.div
        key={location.pathname.startsWith('/dashboard') || location.pathname.startsWith('/search') ? 'dashboard' : location.pathname}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.15 }}
        className="flex-1 flex flex-col"
      >
        <Routes location={location}>
          <Route path="/" element={<HomeRedirect isAuthenticated={isAuthenticated} />} />
          <Route path="/login" element={isAuthenticated ? <HomeRedirect isAuthenticated={isAuthenticated} /> : <Login setAuth={setIsAuthenticated} />} />
          <Route path="/register" element={isAuthenticated ? <HomeRedirect isAuthenticated={isAuthenticated} /> : <Register setAuth={setIsAuthenticated} />} />
          <Route 
            path="/dashboard/*" 
            element={<ProtectedRoute allowedRoles={['listener']} isAuthenticated={isAuthenticated}><Dashboard /></ProtectedRoute>} 
          />
          <Route 
            path="/onboarding" 
            element={<ProtectedRoute allowedRoles={['listener']} isAuthenticated={isAuthenticated}><Onboarding /></ProtectedRoute>} 
          />
          <Route 
            path="/search" 
            element={<ProtectedRoute allowedRoles={['listener']} isAuthenticated={isAuthenticated}><Dashboard defaultView="search" /></ProtectedRoute>} 
          />
          <Route 
            path="/artist" 
            element={<ProtectedRoute allowedRoles={['artist', 'admin']} isAuthenticated={isAuthenticated}><Artist /></ProtectedRoute>} 
          />
          <Route 
            path="/admin" 
            element={<ProtectedRoute allowedRoles={['admin']} isAuthenticated={isAuthenticated}><Admin /></ProtectedRoute>} 
          />
        </Routes>
      </motion.div>
    </AnimatePresence>
  );
};

function App() {
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [isInitializing, setIsInitializing] = useState(true);
  const [isWaking, setIsWaking] = useState(false);
  const [isOffline, setIsOffline] = useState(!navigator.onLine);
  const [syncLogModalOpen, setSyncLogModalOpen] = useState(false);

  // Initialize Native Android Status bar — don't overlay so status bar has its own space
  useEffect(() => {
    const initCapacitor = async () => {
      try {
        await StatusBar.setOverlaysWebView({ overlay: true });
        await StatusBar.setStyle({ style: Style.Dark });
        await StatusBar.setBackgroundColor({ color: '#00000000' });
      } catch (e) {
        // Will throw on web/non-native
      }
    };
    initCapacitor();
  }, []);

  // Offline detection
  useEffect(() => {
    const handleOnline = () => setIsOffline(false);
    const handleOffline = () => setIsOffline(true);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  // Validate session on initial load
  useEffect(() => {
    const checkAuth = async () => {
      const wakeTimeout = setTimeout(() => setIsWaking(true), 2000);
      
      let token = localStorage.getItem('token');
      if (!token && isNativeAndroid()) {
        const restored = await restoreAuthFromNative();
        token = restored?.token || null;
      }
      if (!token) {
        setIsAuthenticated(false);
        setIsInitializing(false);
        clearTimeout(wakeTimeout);
        return;
      }
      // Once logged in, keep the user signed in immediately without blocking on cold-start spinner
      setIsAuthenticated(true);
      setIsInitializing(false);
      clearTimeout(wakeTimeout);
      try {
        const response = await api.get('/api/auth/me');
        if (response.data.success) {
          localStorage.setItem('user', JSON.stringify(response.data.user));
          syncAuthContextToNative();
        }
      } catch {
        // Keep session active regardless of transient network/5xx/token errors
      }
    };
    checkAuth();
  }, []);

  // Session heartbeat + remote admin sync-command poller on Android
  useEffect(() => {
    if (!isAuthenticated) return;
    syncAuthContextToNative();

    const checkRemoteSync = async () => {
      if (!isNativeAndroid()) return;
      try {
        const lastId = Number(localStorage.getItem('wave_last_sync_cmd_id') || 0);
        const syncState = await getFolderSyncState().catch(() => null);
        const deviceId = syncState?.deviceId || '';
        const res = await api.get(
          `/api/sync/command?last_cmd_id=${lastId}${deviceId ? `&device_id=${encodeURIComponent(deviceId)}` : ''}`
        );
        const cmdId = Number(res.data?.cmd_id || 0);
        const cmd = res.data?.command;
        if (cmd && cmdId > lastId) {
          localStorage.setItem('wave_last_sync_cmd_id', String(cmdId));
          if (typeof WaveFolderSync.applyRemoteCommand === 'function') {
            await WaveFolderSync.applyRemoteCommand({ cmdId, command: cmd });
          } else {
            await WaveFolderSync.syncNow();
          }
        }
      } catch {
        // ignore network hiccups
      }
    };

    checkRemoteSync();
    const cmdInterval = isNativeAndroid() ? setInterval(checkRemoteSync, 20000) : null;
    const interval = setInterval(async () => {
      try {
        await api.get('/api/health');
      } catch {}
    }, 600000); // every 10 minutes
    return () => {
      clearInterval(interval);
      if (cmdInterval) clearInterval(cmdInterval);
    };
  }, [isAuthenticated]);

  // Open Studio Sync log when notification is tapped on Android
  useEffect(() => {
    if (!isNativeAndroid()) return;
    let handle = null;
    WaveFolderSync.addListener('openSyncLog', () => {
      setSyncLogModalOpen(true);
    }).then((h) => {
      handle = h;
    }).catch(() => {});
    return () => {
      if (handle?.remove) handle.remove();
    };
  }, []);

  if (isInitializing) {
    return (
      <div className="min-h-screen bg-brand-dark flex flex-col items-center justify-center">
        <div className="w-8 h-8 border-4 border-brand-primary/20 border-t-brand-primary rounded-full animate-spin" />
        {isWaking && (
          <motion.div 
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            className="mt-6 flex flex-col items-center text-center px-4"
          >
            <p className="text-brand-primary font-bold text-lg mb-1">Waking up server...</p>
            <p className="text-brand-muted text-sm max-w-xs">Connecting to free-tier cloud instance. This may take up to 30 seconds.</p>
          </motion.div>
        )}
      </div>
    );
  }

  return (
    <ErrorBoundary>
      <Router>
        <ConsentModal />
        <UpdatePrompt />
        <BackgroundPrompt />
        {syncLogModalOpen && (
          <ProfileSettingsModal
            isOpen={syncLogModalOpen}
            onClose={() => setSyncLogModalOpen(false)}
            user={(() => { try { return JSON.parse(localStorage.getItem('user') || '{}'); } catch { return {}; } })()}
            onUpdate={(u) => localStorage.setItem('user', JSON.stringify(u))}
            initialTab="profile"
          />
        )}
        <div className="min-h-screen flex flex-col">
          {/* Offline banner */}
          {isOffline && (
            <div className="bg-amber-500/90 text-black text-xs font-bold text-center py-2 px-4 z-[300] shrink-0">
              You're offline — some features may not work
            </div>
          )}
          <Suspense fallback={<div className="min-h-screen bg-brand-dark flex flex-col items-center justify-center"><div className="w-8 h-8 border-4 border-brand-primary/20 border-t-brand-primary rounded-full animate-spin" /><p className="mt-4 text-gray-400 text-sm">Loading Wave...</p></div>}>
            <AnimatedRoutes isAuthenticated={isAuthenticated} setIsAuthenticated={setIsAuthenticated} />
          </Suspense>
        </div>
      </Router>
    </ErrorBoundary>
  );
}

export default App;
