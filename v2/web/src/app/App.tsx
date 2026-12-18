import { Home, Library, LogIn, LogOut, Search } from 'lucide-react';
import { BrowserRouter, NavLink, Route, Routes, useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { AuthCallbackPage, LoginPage, OnboardingPage, RegisterPage } from '../modules/auth/AuthPages';
import { AlbumDetailPage, ArtistDetailPage, PlaylistDetailPage } from '../modules/listener/DetailPages';
import { HomePage } from '../modules/listener/HomePage';
import { LibraryPage } from '../modules/listener/LibraryPage';
import { SearchPage } from '../modules/listener/SearchPage';
import { BottomPlayer } from '../modules/player/BottomPlayer';
import { PlayerProvider } from '../modules/player/PlayerContext';
import { clearAuthSession, getToken } from '../shared/api';

function ShellLayout({ children }: { children: React.ReactNode }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const loggedIn = Boolean(getToken());
  const navClass = ({ isActive }: { isActive: boolean }) =>
    `flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-semibold transition-colors ${
      isActive ? 'bg-white/[0.1] text-white' : 'text-brand-muted hover:text-white hover:bg-white/[0.04]'
    }`;

  const handleLogout = () => {
    clearAuthSession();
    qc.clear();
    navigate('/login');
  };

  return (
    <div className="min-h-screen flex bg-brand-dark text-brand-primary">
      <aside className="hidden md:flex w-56 shrink-0 flex-col gap-2 p-4 border-r border-white/[0.06] sticky top-0 h-screen">
        <NavLink to="/" end className="px-3 py-1 mb-1 inline-flex items-center">
          <img src="/kepo-logo-light.png" alt="Kepo" className="h-9 w-auto object-contain select-none" />
        </NavLink>
        <NavLink to="/" end className={navClass}>
          <Home className="w-4 h-4" /> Discover
        </NavLink>
        <NavLink to="/search" className={navClass}>
          <Search className="w-4 h-4" /> Search
        </NavLink>
        <NavLink to="/library" className={navClass}>
          <Library className="w-4 h-4" /> Library
        </NavLink>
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

      <main className="flex-1 min-w-0 px-4 md:px-8 pt-6">
        <div className="md:hidden flex items-center justify-between mb-5">
          <NavLink to="/" end className="inline-flex items-center">
            <img src="/kepo-logo-light.png" alt="Kepo" className="h-8 w-auto object-contain select-none" />
          </NavLink>
          <div className="flex items-center gap-3 text-xs font-semibold">
            <NavLink to="/" end className={({ isActive }) => (isActive ? 'text-white' : 'text-brand-muted')}>
              Discover
            </NavLink>
            <NavLink to="/search" className={({ isActive }) => (isActive ? 'text-white' : 'text-brand-muted')}>
              Search
            </NavLink>
            <NavLink to="/library" className={({ isActive }) => (isActive ? 'text-white' : 'text-brand-muted')}>
              Library
            </NavLink>
          </div>
        </div>
        {children}
      </main>

      <BottomPlayer />
    </div>
  );
}

export function App() {
  return (
    <PlayerProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/register" element={<RegisterPage />} />
          <Route path="/auth/callback" element={<AuthCallbackPage />} />
          <Route path="/onboarding" element={<OnboardingPage />} />
          <Route path="/" element={<ShellLayout><HomePage /></ShellLayout>} />
          <Route path="/search" element={<ShellLayout><SearchPage /></ShellLayout>} />
          <Route path="/library" element={<ShellLayout><LibraryPage /></ShellLayout>} />
          <Route path="/library/playlist/:id" element={<ShellLayout><PlaylistDetailPage isLocal /></ShellLayout>} />
          <Route path="/artist/:id" element={<ShellLayout><ArtistDetailPage /></ShellLayout>} />
          <Route path="/album/:id" element={<ShellLayout><AlbumDetailPage /></ShellLayout>} />
          <Route path="/playlist/:id" element={<ShellLayout><PlaylistDetailPage /></ShellLayout>} />
        </Routes>
      </BrowserRouter>
    </PlayerProvider>
  );
}
