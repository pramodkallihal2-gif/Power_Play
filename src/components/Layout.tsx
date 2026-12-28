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
        <header className="h-16 bg-[#101A2E]/82 backdrop-blur-xl border-b border-cyan-500/20 px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4 sticky top-0 z-30">
          <div className="flex items-center gap-3 min-w-0">
            <button
              onClick={() => setMobileOpen(true)}
              className="lg:hidden p-2 -ml-2 text-slate-300 hover:text-white rounded-lg"
              aria-label="Open navigation menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="text-sm font-medium text-slate-400 truncate">
              <span className="text-white font-semibold">{breadcrumb}</span>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <div className="hidden sm:block">
              <PWAInstallButton compact />
            </div>
            <TradeNotificationCenter onNavigate={onNavigate} />
            {primaryAction}
            {!dbUser && !primaryAction && (
              <button
                onClick={openAuthModal}
                className="px-4 py-2 bg-[#0D6E4F] hover:bg-emerald-500 hover:text-slate-950 text-white text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                Sign In
              </button>
            )}
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1360px] w-full mx-auto">
          {children}
        </main>
      </div>
    </div>
  );
}
