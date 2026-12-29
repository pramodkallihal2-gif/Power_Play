import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { onAuthStateChanged, type User as FirebaseUser } from 'firebase/auth';
import { apiJson, auth, logOut } from '../lib/firebase.ts';
import type { DbUser } from '../types/app.ts';

interface AuthContextValue {
  firebaseUser: FirebaseUser | null;
  dbUser: DbUser | null;
  loading: boolean;
  authModalOpen: boolean;
  openAuthModal: () => void;
  closeAuthModal: () => void;
  refreshUser: () => Promise<void>;
  signOutUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [dbUser, setDbUser] = useState<DbUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const lastPingRef = useRef<number>(Date.now());

  const fetchDbUser = async (user: FirebaseUser | null) => {
    if (!user) {
      setDbUser(null);
      return;
    }
    try {
      const res = await apiJson<{ user: DbUser }>('/api/me');
      setDbUser(res.user);
    } catch (err) {
      console.error('Failed to sync profile:', err);
      setDbUser(null);
    }
  };

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
      await fetchDbUser(user);
      setLoading(false);
    });
    return () => unsub();
  }, []);

  // Track active play time while signed in and tab is visible
  useEffect(() => {
    if (!dbUser) return;
    lastPingRef.current = Date.now();

    const sendHeartbeat = (force = false) => {
      if (!force && document.visibilityState !== 'visible') return;
      const now = Date.now();
      const elapsedSeconds = Math.max(0, Math.min(90, Math.round((now - lastPingRef.current) / 1000)));
      lastPingRef.current = now;
      if (!force && elapsedSeconds < 10) return;
      apiJson('/api/me/heartbeat', {
        method: 'POST',
        body: JSON.stringify({ elapsedSeconds }),
      }).catch(() => {});
    };

    // Initial ping so lastActiveAt marks user online right away
    sendHeartbeat(true);

    const intervalId = window.setInterval(() => sendHeartbeat(false), 30000);
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        sendHeartbeat(true);
      } else {
        lastPingRef.current = Date.now();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [dbUser?.id]);

  const refreshUser = async () => {
    await fetchDbUser(auth.currentUser);
  };

  const signOutUser = async () => {
    await logOut();
    setDbUser(null);
    setFirebaseUser(null);
  };

  return (
    <AuthContext.Provider
      value={{
        firebaseUser,
        dbUser,
        loading,
        authModalOpen,
        openAuthModal: () => setAuthModalOpen(true),
        closeAuthModal: () => setAuthModalOpen(false),
        refreshUser,
        signOutUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
