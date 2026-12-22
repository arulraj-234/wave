import { Home, Library, LogIn, LogOut, Search, BarChart3, Shield, FolderSync } from 'lucide-react';
import { BrowserRouter, NavLink, Route, Routes, useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { AdminPage } from '../modules/admin/AdminPage';
import { AuthCallbackPage, OnboardingPage, RegisterPage } from '../modules/auth/AuthPages';
import { LandingPage } from '../modules/landing/LandingPage';
import { AlbumDetailPage, ArtistDetailPage, PlaylistDetailPage } from '../modules/listener/DetailPages';
import { HomePage } from '../modules/listener/HomePage';
import { LibraryPage } from '../modules/listener/LibraryPage';
import { SearchPage } from '../modules/listener/SearchPage';
import { StatsPage } from '../modules/listener/StatsPage';
import { BottomPlayer } from '../modules/player/BottomPlayer';
import { PlayerProvider } from '../modules/player/PlayerContext';
import { FullAppBridge, openFullSettingsModal } from '../modules/full/FullAppBridge';
import { clearNativeAuthBackup, isFullAppRuntime } from '../platform/fullApp';
import { clearAuthSession, getStoredUser, getToken } from '../shared/api';
import type { User } from '../shared/types';

function ShellLayout({ children }: { children: React.ReactNode }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const loggedIn = Boolean(getToken());
  const isAdmin = getStoredUser<User>()?.role === 'admin';
  const showFullControls = isFullAppRuntime();
  const navClass = ({ isActive }: { isActive: boolean }) =>
    `flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-semibold transition-colors ${
      isActive ? 'bg-white/[0.1] text-white' : 'text-brand-muted hover:text-white hover:bg-white/[0.04]'
    }`;

  const mobileNavClass = ({ isActive }: { isActive: boolean }) =>
    `flex flex-col items-center justify-center gap-1 py-1.5 px-4 text-[11px] font-semibold transition-colors ${
      isActive ? 'text-white' : 'text-brand-muted'
    }`;

  const handleLogout = () => {
    clearNativeAuthBackup().catch(() => {});
    clearAuthSession();
    qc.clear();
    navigate('/login');
  };

  return (
    <div className="min-h-screen flex bg-brand-dark text-brand-primary">
      {/* Desktop Sidebar */}
      <aside className="hidden md:flex w-56 shrink-0 flex-col gap-2 p-4 border-r border-white/[0.06] sticky top-0 h-screen">
        <NavLink to="/discover" className="px-3 py-1 mb-1 inline-flex items-center">
          <img src="/kepo-logo-light.png" alt="Kepo" className="h-9 w-auto object-contain select-none" />
        </NavLink>
        <NavLink to="/discover" className={navClass}>
          <Home className="w-4 h-4" /> Discover
        </NavLink>
        <NavLink to="/search" className={navClass}>
          <Search className="w-4 h-4" /> Search
        </NavLink>
        <NavLink to="/library" className={navClass}>
          <Library className="w-4 h-4" /> Library
        </NavLink>
        <NavLink to="/stats" className={navClass}>
          <BarChart3 className="w-4 h-4" /> Stats
        </NavLink>
        {isAdmin && (
          <NavLink to="/admin" className={navClass}>
            <Shield className="w-4 h-4 text-[#ff3b3f]" /> Admin
          </NavLink>
        )}
        {showFullControls && (
          <button
            type="button"
            onClick={openFullSettingsModal}
            className="flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-semibold text-brand-muted hover:text-white hover:bg-white/[0.04] transition-colors"
          >
            <FolderSync className="w-4 h-4" /> Sync &amp; Settings
          </button>
        )}
        {loggedIn ? (
          <button
            type="button"
            onClick={handleLogout}
            className="mt-auto flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-semibold text-brand-muted hover:text-white hover:bg-white/[0.04] transition-colors"
          >
            <LogOut className="w-4 h-4" /> Sign Out
          </button>
        ) : (
          <NavLink to="/login" className={`${navClass({ isActive: false })} mt-auto`}>
            <LogIn className="w-4 h-4" /> Sign In
          </NavLink>
        )}
      </aside>

      {/* Main Content with subtle cover-art top wash */}
      <main className="flex-1 min-w-0 kepo-top-wash px-4 md:px-8 pt-5 md:pt-6 pb-36 md:pb-24">
        <div className="md:hidden flex items-center justify-between mb-5">
          <NavLink to="/discover" className="inline-flex items-center">
            <img src="/kepo-logo-light.png" alt="Kepo" className="h-8 w-auto object-contain select-none" />
          </NavLink>
          {loggedIn ? (
            <div className="flex items-center gap-3">
              {showFullControls && (
                <button
                  type="button"
                  onClick={openFullSettingsModal}
                  className="text-xs font-semibold px-2.5 py-1 border border-white/20 text-white/80"
                >
                  Sync
                </button>
              )}
              {isAdmin && (
                <NavLink to="/admin" className="text-xs font-semibold px-2.5 py-1 border border-[#d92027]/60 text-[#ff3b3f]">
                  Admin
                </NavLink>
              )}
              <button
                type="button"
                onClick={handleLogout}
                className="text-xs font-semibold text-brand-muted hover:text-white"
              >
                Sign Out
              </button>
            </div>
          ) : (
            <NavLink to="/login" className="text-xs font-semibold px-3 py-1.5 rounded-full bg-white/[0.08] text-white">
              Sign In
            </NavLink>
          )}
        </div>
        {children}
      </main>

      <BottomPlayer />

      {/* Mobile Floating Dock Nav */}
      <nav className="md:hidden fixed bottom-2.5 left-4 right-4 z-30 h-14 rounded-full bg-brand-surface/90 backdrop-blur-xl border border-white/[0.1] shadow-2xl flex items-center justify-around px-3">
        <NavLink to="/discover" className={mobileNavClass}>
          {({ isActive }) => (
            <span className="flex flex-col items-center gap-0.5">
              <Home
                className={`w-5 h-5 transition-transform ${isActive ? 'scale-110' : ''}`}
                style={isActive ? { color: 'rgb(var(--kepo-accent))' } : undefined}
              />
              <span className="text-[10px]">Discover</span>
              {isActive && (
                <span className="w-1 h-1 rounded-full" style={{ backgroundColor: 'rgb(var(--kepo-accent))' }} />
              )}
            </span>
          )}
        </NavLink>
        <NavLink to="/search" className={mobileNavClass}>
          {({ isActive }) => (
            <span className="flex flex-col items-center gap-0.5">
              <Search
                className={`w-5 h-5 transition-transform ${isActive ? 'scale-110' : ''}`}
                style={isActive ? { color: 'rgb(var(--kepo-accent))' } : undefined}
              />
              <span className="text-[10px]">Search</span>
              {isActive && (
                <span className="w-1 h-1 rounded-full" style={{ backgroundColor: 'rgb(var(--kepo-accent))' }} />
              )}
            </span>
          )}
        </NavLink>
        <NavLink to="/library" className={mobileNavClass}>
          {({ isActive }) => (
            <span className="flex flex-col items-center gap-0.5">
              <Library
                className={`w-5 h-5 transition-transform ${isActive ? 'scale-110' : ''}`}
                style={isActive ? { color: 'rgb(var(--kepo-accent))' } : undefined}
              />
              <span className="text-[10px]">Library</span>
              {isActive && (
                <span className="w-1 h-1 rounded-full" style={{ backgroundColor: 'rgb(var(--kepo-accent))' }} />
              )}
            </span>
          )}
        </NavLink>
      </nav>
    </div>
  );
}

function RootEntry() {
  return getToken() ? (
    <ShellLayout><HomePage /></ShellLayout>
  ) : (
    <LandingPage />
  );
}

export function App() {
  return (
    <PlayerProvider>
      <BrowserRouter>
        <FullAppBridge />
        <Routes>
          <Route path="/login" element={<LandingPage />} />
          <Route path="/register" element={<RegisterPage />} />
          <Route path="/auth/callback" element={<AuthCallbackPage />} />
          <Route path="/onboarding" element={<OnboardingPage />} />
          <Route path="/" element={<RootEntry />} />
          <Route path="/discover" element={<ShellLayout><HomePage /></ShellLayout>} />
          <Route path="/search" element={<ShellLayout><SearchPage /></ShellLayout>} />
          <Route path="/library" element={<ShellLayout><LibraryPage /></ShellLayout>} />
          <Route path="/stats" element={<ShellLayout><StatsPage /></ShellLayout>} />
          <Route path="/admin" element={<AdminPage />} />
          <Route path="/library/playlist/:id" element={<ShellLayout><PlaylistDetailPage isLocal /></ShellLayout>} />
          <Route path="/artist/:id" element={<ShellLayout><ArtistDetailPage /></ShellLayout>} />
          <Route path="/album/:id" element={<ShellLayout><AlbumDetailPage /></ShellLayout>} />
          <Route path="/playlist/:id" element={<ShellLayout><PlaylistDetailPage /></ShellLayout>} />
        </Routes>
      </BrowserRouter>
    </PlayerProvider>
  );
}
