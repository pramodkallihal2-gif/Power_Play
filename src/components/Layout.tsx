import { useState, type ReactNode } from 'react';
import {
  BarChart3,
  Compass,
  LayoutDashboard,
  LogOut,
  Menu,
  PlusCircle,
  Settings,
  Shield,
  Trophy,
  User,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { PWAInstallButton } from './PWAInstallButton.tsx';
import { TradeNotificationCenter } from './TradeNotificationCenter.tsx';
import { GlobalVoiceDock } from './GlobalVoiceDock.tsx';

interface LayoutProps {
  currentPath: string;
  onNavigate: (path: string) => void;
  breadcrumb: string;
  primaryAction?: ReactNode;
  children: ReactNode;
}

export function Layout({ currentPath, onNavigate, breadcrumb, primaryAction, children }: LayoutProps) {
  const { dbUser, openAuthModal, signOutUser } = useAuth();
  const [mobileOpen, setMobileOpen] = useState(false);

  const navItems = [
    { path: '/', label: 'Dashboard', icon: LayoutDashboard },
    { path: '/my-tournaments', label: 'My Tournaments', icon: Trophy },
    { path: '/explore', label: 'Explore', icon: Compass },
    { path: '/create', label: 'Create Tournament', icon: PlusCircle },
    { path: '/players', label: 'Player Database', icon: Users },
    { path: '/statistics', label: 'Statistics', icon: BarChart3 },
    { path: '/profile', label: 'Profile', icon: User },
    { path: '/settings', label: 'Settings', icon: Settings },
  ];

  if (dbUser?.role === 'admin') {
    navItems.push({ path: '/admin', label: 'Administration', icon: Shield });
  }

  const isActive = (path: string) =>
    path === '/' ? currentPath === '/' : currentPath.startsWith(path);

  const handleNav = (path: string) => {
    setMobileOpen(false);
    onNavigate(path);
  };

  return (
    <div className="min-h-screen flex bg-transparent text-slate-100">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:flex-col w-64 shrink-0 bg-[#101A2E]/90 backdrop-blur-xl text-slate-200 border-r border-cyan-500/20 sticky top-0 h-screen">
        <div className="h-16 px-6 flex items-center border-b border-cyan-500/20">
          <button
            onClick={() => handleNav('/')}
            className="font-display text-xl font-bold tracking-tight text-white whitespace-nowrap shrink-0 cursor-pointer flex items-center gap-2.5"
          >
            <img src="/icon.svg" alt="" className="w-7 h-7 rounded-md shrink-0" />
            <span>POWERPLAY</span>
          </button>
        </div>

        <nav className="flex-1 px-3 py-5 space-y-1 overflow-y-auto">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = isActive(item.path);
            return (
              <button
                key={item.path}
                onClick={() => handleNav(item.path)}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  active
                    ? 'bg-gradient-to-r from-cyan-500/25 to-emerald-500/20 text-cyan-100 border border-cyan-400/40 shadow-[0_0_16px_rgba(34,211,238,0.16)]'
                    : 'text-slate-300 border border-transparent hover:bg-cyan-500/10 hover:text-white'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-cyan-500/20 space-y-3">
          <PWAInstallButton />
          {dbUser ? (
            <div className="flex items-center justify-between gap-2 pt-1">
              <div className="min-w-0">
                <p className="text-sm font-medium text-white truncate">{dbUser.displayName}</p>
                <p className="text-xs text-slate-400 truncate">{dbUser.email}</p>
              </div>
              <button
                onClick={signOutUser}
                title="Sign out"
                className="p-2 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 transition-colors shrink-0"
              >
                <LogOut className="w-4 h-4" />
              </button>
            </div>
          ) : (
            <button
              onClick={openAuthModal}
              className="w-full py-2.5 px-4 bg-[#0D6E4F] hover:bg-emerald-500 hover:text-slate-950 text-white text-sm font-semibold rounded-lg transition-colors"
            >
              Sign In
            </button>
          )}
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-black/75 backdrop-blur-sm" onClick={() => setMobileOpen(false)} />
          <aside className="relative w-64 max-w-[80vw] bg-[#101A2E] text-slate-200 border-r border-cyan-500/25 flex flex-col h-full">
            <div className="h-16 px-5 flex items-center justify-between border-b border-cyan-500/20">
              <span className="font-display text-lg font-bold text-white flex items-center gap-2">
                <img src="/icon.svg" alt="" className="w-6 h-6 rounded" />
                POWERPLAY
              </span>
              <button onClick={() => setMobileOpen(false)} className="p-2 text-slate-400 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>
            <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = isActive(item.path);
                return (
                  <button
                    key={item.path}
                    onClick={() => handleNav(item.path)}
                    className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium whitespace-nowrap ${
                      active ? 'bg-cyan-500/20 border border-cyan-400/40 text-cyan-100' : 'text-slate-300 hover:bg-cyan-500/10'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
            <div className="p-4 border-t border-cyan-500/20 space-y-2.5">
              <PWAInstallButton />
              {dbUser ? (
                <button
                  onClick={signOutUser}
                  className="w-full py-2 px-3 border border-slate-700 rounded-lg text-sm text-slate-200 hover:bg-slate-800"
                >
                  Sign Out
                </button>
              ) : (
                <button
                  onClick={() => {
                    setMobileOpen(false);
                    openAuthModal();
                  }}
                  className="w-full py-2.5 px-4 bg-[#0D6E4F] text-white text-sm font-semibold rounded-lg"
                >
                  Sign In
                </button>
              )}
            </div>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="h-14 lg:h-16 safe-top bg-[#101A2E]/90 backdrop-blur-xl border-b border-cyan-500/20 px-3 sm:px-6 lg:px-8 flex items-center justify-between gap-2 sm:gap-4 sticky top-0 z-30">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              onClick={() => setMobileOpen(true)}
              className="lg:hidden p-2 -ml-1.5 text-slate-300 hover:text-white rounded-lg active:bg-white/10"
              aria-label="Open navigation menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <img src="/icon.svg" alt="" className="lg:hidden w-6 h-6 rounded shrink-0" />
            <div className="text-sm font-medium text-slate-400 truncate">
              <span className="text-white font-semibold">{breadcrumb}</span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <PWAInstallButton compact />
            <TradeNotificationCenter onNavigate={onNavigate} />
            <div className="hidden sm:flex items-center gap-2">{primaryAction}</div>
            {!dbUser && !primaryAction && (
              <button
                onClick={openAuthModal}
                className="px-3 sm:px-4 py-1.5 sm:py-2 bg-[#0D6E4F] hover:bg-emerald-500 hover:text-slate-950 text-white text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                Sign In
              </button>
            )}
          </div>
        </header>

        <GlobalVoiceDock currentPath={currentPath} onNavigate={onNavigate} />

        <main className="flex-1 p-3 sm:p-6 lg:p-8 pb-24 lg:pb-8 max-w-[1360px] w-full mx-auto flex flex-col">
          <div className="flex-1">{children}</div>
          <footer className="mt-10 pt-4 border-t border-cyan-500/15 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
            <span>POWERPLAY · Multiplayer IPL Franchise Simulator</span>
            <span>
              Developed by <strong className="text-cyan-200 font-semibold">Pramod Kallihal</strong>
            </span>
          </footer>
        </main>
      </div>

      {/* Android-first Bottom Navigation Bar */}
      <nav
        aria-label="Mobile navigation"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-[#0F192D]/95 backdrop-blur-xl border-t border-cyan-500/25 safe-bottom shadow-[0_-10px_30px_rgba(0,0,0,0.45)]"
      >
        <div className="grid grid-cols-5 h-16 max-w-lg mx-auto px-1">
          {[
            { path: '/', label: 'Home', icon: LayoutDashboard },
            { path: '/my-tournaments', label: 'Leagues', icon: Trophy },
            { path: '/create', label: 'Create', icon: PlusCircle, accent: true },
            { path: '/players', label: 'Players', icon: Users },
          ].map((item) => {
            const Icon = item.icon;
            const active = isActive(item.path);
            return (
              <button
                key={item.path}
                type="button"
                onClick={() => handleNav(item.path)}
                className={`flex flex-col items-center justify-center gap-1 rounded-xl mx-0.5 my-1 transition-colors active:scale-95 ${
                  item.accent
                    ? active
                      ? 'bg-gradient-to-t from-cyan-500/30 to-emerald-500/25 text-cyan-200 border border-cyan-400/45'
                      : 'text-emerald-300'
                    : active
                      ? 'bg-cyan-500/18 text-cyan-200'
                      : 'text-slate-400 active:bg-white/5'
                }`}
              >
                <Icon className="w-5 h-5 shrink-0" />
                <span className="text-[10px] font-semibold leading-none">{item.label}</span>
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => setMobileOpen(true)}
            className="flex flex-col items-center justify-center gap-1 rounded-xl mx-0.5 my-1 text-slate-400 active:bg-white/5 active:scale-95 transition-colors"
          >
            <Menu className="w-5 h-5 shrink-0" />
            <span className="text-[10px] font-semibold leading-none">More</span>
          </button>
        </div>
      </nav>
    </div>
  );
}
