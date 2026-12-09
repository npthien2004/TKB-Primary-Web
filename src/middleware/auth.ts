import type { Request, Response, NextFunction } from 'express';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { adminAuth } from '../lib/firebase-admin.ts';
import { db } from '../db/index.ts';
import { users } from '../db/schema.ts';
import { count, eq } from 'drizzle-orm';

export type UserRole =
  | 'admin'
  | 'principal'
  | 'vice_principal'
  | 'scheduler'
  | 'dept_head'
  | 'teacher';

export interface AppUserRecord {
  id: number;
  uid: string;
  email: string;
  fullName: string;
  role: UserRole;
  department: string | null;
  teacherCode: string | null;
  isActive: boolean;
}

export interface AuthRequest extends Request {
  firebaseUser?: DecodedIdToken;
  appUser?: AppUserRecord;
}

export const BOOTSTRAP_ADMIN_EMAIL = 'npthien2004@gmail.com';

export function isBootstrapAdminEmail(email: string | null | undefined): boolean {
  return (email || '').trim().toLowerCase() === BOOTSTRAP_ADMIN_EMAIL;
}

async function syncUserRecord(decoded: DecodedIdToken): Promise<AppUserRecord> {
  const email = (decoded.email || '').toLowerCase();
  const displayName = decoded.name || email.split('@')[0] || 'Người dùng';

  try {
    const existing = await db.select().from(users).where(eq(users.uid, decoded.uid)).limit(1);
    if (existing.length > 0) {
      const [updated] = await db
        .update(users)
        .set({
          email: email || existing[0].email,
          lastLoginAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(users.uid, decoded.uid))
        .returning();
      return {
        ...updated,
        role: updated.role as UserRole,
      };
    }

    // Determine initial role: first account in database or owner email gets 'admin'
    const [{ value: userCount }] = await db.select({ value: count() }).from(users);
    const initialRole: UserRole =
      userCount === 0 || email === BOOTSTRAP_ADMIN_EMAIL ? 'admin' : 'teacher';

    const [inserted] = await db
      .insert(users)
      .values({
        uid: decoded.uid,
        email,
        fullName: displayName,
        role: initialRole,
        isActive: true,
        lastLoginAt: new Date(),
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: {
          email,
          lastLoginAt: new Date(),
          updatedAt: new Date(),
        },
      })
      .returning();

    return {
      ...inserted,
      role: inserted.role as UserRole,
    };
  } catch (error) {
    console.error('Database error during user sync:', error);
    throw new Error('Không thể đồng bộ hồ sơ người dùng. Vui lòng thử lại.', { cause: error });
  }
}

export const requireAuth = async (req: AuthRequest, res: Response, next: NextFunction) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Chưa đăng nhập hoặc thiếu mã xác thực.' });
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    return res.status(401).json({ error: 'Mã xác thực không hợp lệ.' });
  }

  try {
    const decodedToken = await adminAuth.verifyIdToken(token);
    req.firebaseUser = decodedToken;
    const appUser = await syncUserRecord(decodedToken);
    if (!appUser.isActive) {
      return res.status(403).json({ error: 'Tài khoản đã bị vô hiệu hóa. Liên hệ quản trị hệ thống.' });
    }
    req.appUser = appUser;
    return next();
  } catch (error) {
    console.error('Auth verification error:', error);
    return res.status(401).json({ error: 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn.' });
  }
};

export const requireRoles = (...allowedRoles: UserRole[]) => {
  return (req: AuthRequest, res: Response, next: NextFunction) => {
    if (!req.appUser) {
      return res.status(401).json({ error: 'Yêu cầu đăng nhập.' });
    }
    if (!allowedRoles.includes(req.appUser.role)) {
      return res.status(403).json({
        error: 'Bạn không có quyền thực hiện thao tác này theo phân quyền hệ thống.',
      });
    }
    return next();
  };
};
