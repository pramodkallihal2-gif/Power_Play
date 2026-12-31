import { useState, type FormEvent } from 'react';
import { X } from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { registerEmail, resetPassword, signInEmail, signInWithGoogle } from '../lib/firebase.ts';

type Mode = 'login' | 'register' | 'reset';

export function AuthModal() {
  const { authModalOpen, closeAuthModal, refreshUser } = useAuth();
  const [mode, setMode] = useState<Mode>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (!authModalOpen) return null;

  const handleGoogle = async () => {
    setError(null);
    setInfo(null);
    setBusy(true);
    try {
      await signInWithGoogle();
      await refreshUser();
      closeAuthModal();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Google sign-in failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfo(null);
    setBusy(true);
    try {
      if (mode === 'login') {
        await signInEmail(email, password);
        await refreshUser();
        closeAuthModal();
      } else if (mode === 'register') {
        await registerEmail(email, password, displayName);
        await refreshUser();
        closeAuthModal();
      } else {
        await resetPassword(email);
        setInfo('Password recovery email sent if an account exists for that address.');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Authentication failed.';
      if (msg.includes('operation-not-allowed')) {
        setError('Email/Password sign-in is not yet enabled in Firebase Console. Use Google Sign-In or enable Email/Password under Authentication → Sign-in method.');
      } else {
        setError(msg);
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm backdrop-blur-[2px] p-4">
      <div className="w-full max-w-md bg-[#142038] border border-cyan-500/20 rounded-xl p-6 shadow-xl relative">
        <button
          onClick={closeAuthModal}
          className="absolute right-4 top-4 p-2 text-slate-400 hover:text-slate-700 rounded-lg transition-colors"
          aria-label="Close sign in dialog"
        >
          <X className="w-4 h-4" />
        </button>

        <h2 className="text-xl font-bold text-slate-100">
          {mode === 'login' ? 'Sign in to POWERPLAY' : mode === 'register' ? 'Create your manager account' : 'Reset password'}
        </h2>
        <p className="text-sm text-slate-400 mt-1">
          {mode === 'login'
            ? 'Manage your franchises, bid in Mega Auctions, and compete live.'
            : mode === 'register'
              ? 'One account lets you play across multiple independent IPL tournaments.'
              : 'Enter your registered email to receive a password recovery link.'}
        </p>

        <div className="mt-5">
          <button
            type="button"
            disabled={busy}
            onClick={handleGoogle}
            className="w-full flex items-center justify-center gap-2.5 py-2.5 px-4 border border-slate-700 rounded-lg text-sm font-semibold text-slate-200 hover:bg-slate-800/80 transition-colors disabled:opacity-50"
          >
            <svg className="w-4 h-4" viewBox="0 0 24 24" aria-hidden="true">
              <path fill="#4285F4" d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z" />
              <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z" />
              <path fill="#FBBC05" d="M5.27 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.98-3.09z" />
              <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z" />
            </svg>
            Continue with Google
          </button>
        </div>

        <div className="my-5 flex items-center gap-3">
          <div className="flex-1 h-px bg-slate-700" />
          <span className="text-xs text-slate-400">or with email</span>
          <div className="flex-1 h-px bg-slate-700" />
        </div>

        {error && (
          <div className="mb-4 p-3 rounded-lg bg-red-500/12 border border-red-500/35 text-xs text-red-400">
            {error}
          </div>
        )}
        {info && (
          <div className="mb-4 p-3 rounded-lg bg-emerald-500/12 border border-emerald-500/35 text-xs text-emerald-300">
            {info}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-3.5">
          {mode === 'register' && (
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">Display Name</label>
              <input
                type="text"
                required
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="e.g. Aarav Sharma"
                className="w-full px-3 py-2 text-sm border border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-cyan-400/35 focus:border-cyan-400"
              />
            </div>
          )}
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">Email Address</label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="manager@example.com"
              className="w-full px-3 py-2 text-sm border border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-cyan-400/35 focus:border-cyan-400"
            />
          </div>
          {mode !== 'reset' && (
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">Password</label>
              <input
                type="password"
                required
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="At least 6 characters"
                className="w-full px-3 py-2 text-sm border border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-cyan-400/35 focus:border-cyan-400"
              />
            </div>
          )}

          <button
            type="submit"
            disabled={busy}
            className="w-full py-2.5 px-4 bg-[#0D6E4F] hover:bg-[#09573E] text-white text-sm font-semibold rounded-lg transition-colors disabled:opacity-50"
          >
            {busy ? 'Please wait...' : mode === 'login' ? 'Sign In' : mode === 'register' ? 'Create Account' : 'Send Reset Link'}
          </button>
        </form>

        <div className="mt-4 flex items-center justify-between text-xs text-slate-400">
          {mode === 'login' ? (
            <>
              <button onClick={() => { setMode('register'); setError(null); }} className="hover:text-white underline">
                Need an account?
              </button>
              <button onClick={() => { setMode('reset'); setError(null); }} className="hover:text-white">
                Forgot password?
              </button>
            </>
          ) : (
            <button onClick={() => { setMode('login'); setError(null); }} className="hover:text-white underline">
              Back to Sign In
            </button>
          )}
        </div>
        <div className="mt-4 pt-3 border-t border-cyan-500/15 text-center text-[11px] text-slate-400">
          POWERPLAY · Developed by <strong className="text-cyan-200 font-semibold">Pramod Kallihal</strong>
        </div>
      </div>
    </div>
  );
}
