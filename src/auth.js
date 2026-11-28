import jwt from 'jsonwebtoken';
import { db } from './db.js';

const secret = () => process.env.JWT_SECRET || 'development-only-secret-change-me-now';

export const signToken = user =>
  jwt.sign(
    { sub: String(user.id), role: user.role, name: user.name },
    secret(),
    { expiresIn: '12h', issuer: 'intrachat' }
  );

export const verifyToken = token => jwt.verify(token, secret(), { issuer: 'intrachat' });

export function auth(req, res, next) {
  try {
    const token = req.cookies?.session || req.headers.authorization?.replace(/^Bearer /i, '');
    if (!token) return res.status(401).json({ error: 'Authentication required' });
    const payload = verifyToken(token);
    const user = db.prepare('SELECT id, name, email, role, active FROM users WHERE id = ?').get(Number(payload.sub));
    if (!user || !user.active) return res.status(401).json({ error: 'Account inactive or invalid' });
    req.user = { id: user.id, role: user.role, name: user.name, email: user.email };
    next();
  } catch {
    res.status(401).json({ error: 'Authentication required' });
  }
}

export const admin = (req, res, next) =>
  req.user?.role === 'admin' ? next() : res.status(403).json({ error: 'Administrator access required' });
