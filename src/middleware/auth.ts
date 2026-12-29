import type { Request, Response, NextFunction } from 'express';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { adminAuth } from '../lib/firebase-admin.ts';
import { db } from '../db/index.ts';
import { users } from '../db/schema.ts';
import { eq } from 'drizzle-orm';

export interface DbUser {
  id: number;
  uid: string;
  email: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  bio: string;
  role: string;
}

export interface AuthRequest extends Request {
  firebaseUser?: DecodedIdToken;
  dbUser?: DbUser;
}

const INITIAL_ADMIN_EMAIL = 'pramodkallihal2@gmail.com';

export async function syncUserFromToken(decoded: DecodedIdToken): Promise<DbUser> {
  const email = (decoded.email ?? `${decoded.uid}@player.local`).toLowerCase();
  const displayName = decoded.name || email.split('@')[0] || 'Manager';
  const baseUsername = email
    .split('@')[0]
    .replace(/[^a-zA-Z0-9_]/g, '')
    .slice(0, 20) || 'manager';
  const username = `${baseUsername}_${decoded.uid.slice(0, 4)}`;
  const isInitialAdmin = email === INITIAL_ADMIN_EMAIL;

  try {
    const existing = await db.select().from(users).where(eq(users.uid, decoded.uid)).limit(1);
    if (existing.length > 0) {
      const row = existing[0];
      if (isInitialAdmin && row.role !== 'admin') {
        const updated = await db
          .update(users)
          .set({ role: 'admin', lastActiveAt: new Date(), updatedAt: new Date() })
          .where(eq(users.id, row.id))
          .returning();
        return updated[0];
      }
      if (!row.lastActiveAt || Date.now() - new Date(row.lastActiveAt).getTime() > 2 * 60 * 1000) {
        await db
          .update(users)
          .set({ lastActiveAt: new Date() })
          .where(eq(users.id, row.id));
      }
      return row;
    }

    const inserted = await db
      .insert(users)
      .values({
        uid: decoded.uid,
        email,
        username,
        displayName,
        avatarUrl: decoded.picture ?? null,
        role: isInitialAdmin ? 'admin' : 'player',
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: { email, updatedAt: new Date() },
      })
      .returning();

    return inserted[0];
  } catch (error) {
    console.error('Database user sync failed:', error);
    throw new Error('Unable to synchronize user profile.', { cause: error });
  }
}

export const requireAuth = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({ error: 'Authentication token is empty.' });
    return;
  }

  try {
    const decoded = await adminAuth.verifyIdToken(token);
    req.firebaseUser = decoded;
    req.dbUser = await syncUserFromToken(decoded);
    next();
  } catch (error) {
    console.error('Token verification failed:', error);
    res.status(401).json({ error: 'Invalid or expired session. Please sign in again.' });
  }
};

export const optionalAuth = async (
  req: AuthRequest,
  _res: Response,
  next: NextFunction,
): Promise<void> => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    next();
    return;
  }
  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    next();
    return;
  }
  try {
    const decoded = await adminAuth.verifyIdToken(token);
    req.firebaseUser = decoded;
    req.dbUser = await syncUserFromToken(decoded);
  } catch {
    // Allow unauthenticated read paths when optional
  }
  next();
};

export const requireAdmin = (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): void => {
  if (!req.dbUser || req.dbUser.role !== 'admin') {
    res.status(403).json({ error: 'Administrator privileges required.' });
    return;
  }
  next();
};
