import 'dotenv/config';
import express from 'express';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import helmet from 'helmet';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import rateLimit from 'express-rate-limit';
import multer from 'multer';
import bcrypt from 'bcryptjs';
import { Server } from 'socket.io';
import { z } from 'zod';
import {
  db,
  seedAdmin,
  isMember,
  messageView,
  hydrateMessages,
  logAudit,
  pickAvatarColor
} from './db.js';
import { auth, admin, signToken, verifyToken } from './auth.js';

if ((process.env.JWT_SECRET || '').length < 32 && process.env.NODE_ENV === 'production' && !process.env.VERCEL) {
  throw new Error('JWT_SECRET must be at least 32 characters in production');
}

await seedAdmin();

export const app = express();
export const server = http.createServer(app);
const origin = process.env.APP_ORIGIN || 'http://localhost:3000';
const workspaceName = process.env.WORKSPACE_NAME || 'IntraChat Workspace';

export const io = new Server(server, {
  cors: { origin, credentials: true },
  maxHttpBufferSize: 1e6
});

app.disable('x-powered-by');
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        'default-src': ["'self'"],
        'script-src': ["'self'"],
        'style-src': ["'self'", "'unsafe-inline'"],
        'img-src': ["'self'", 'data:', 'blob:'],
        'connect-src': ["'self'", 'ws:', 'wss:']
      }
    }
  })
);
app.use(compression());
app.use(express.json({ limit: '300kb' }));
app.use(cookieParser());

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: process.env.NODE_ENV === 'test' ? 1000 : 40,
  standardHeaders: 'draft-8',
  legacyHeaders: false
});
const webhookLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: process.env.NODE_ENV === 'test' ? 1000 : 60,
  standardHeaders: 'draft-8',
  legacyHeaders: false
});

app.use('/api/auth', authLimiter);
app.use('/api/webhooks', webhookLimiter);

const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const parse = (schema, data, res) => {
  const out = schema.safeParse(data);
  if (!out.success) {
    res.status(400).json({ error: out.error.issues[0]?.message || 'Invalid request payload' });
    return null;
  }
  return out.data;
};
const clientIp = req => String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '').slice(0, 80);

// Live presence tracker: userId -> connection count
const online = new Map();
const isOnline = userId => (online.get(userId) || 0) > 0;

// ─── Health & Metadata ────────────────────────────────────────────────────────
app.get('/health', (_req, res) => {
  res.json({
    status: 'ok',
    version: '2.0.0',
    workspaceName,
    uptime: Math.floor(process.uptime())
  });
});

// ─── Authentication & Self Profile ────────────────────────────────────────────
app.post(
  '/api/auth/login',
  wrap(async (req, res) => {
    const data = parse(
      z.object({ email: z.email(), password: z.string().min(8).max(128) }),
      req.body,
      res
    );
    if (!data) return;

    const user = db.prepare('SELECT * FROM users WHERE email = ? AND active = 1').get(data.email.toLowerCase());
    if (!user || !(await bcrypt.compare(data.password, user.password_hash))) {
      logAudit({ action: 'auth.login_failed', targetType: 'email', targetId: data.email.toLowerCase(), ip: clientIp(req) });
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    const token = signToken(user);
    logAudit({ actorId: user.id, action: 'auth.login', targetType: 'user', targetId: user.id, ip: clientIp(req) });

    res
      .cookie('session', token, {
        httpOnly: true,
        sameSite: 'strict',
        secure: process.env.NODE_ENV === 'production',
        maxAge: 12 * 3600e3,
        path: '/'
      })
      .json({
        workspaceName,
        user: {
          id: user.id,
          name: user.name,
          email: user.email,
          role: user.role,
          title: user.title,
          department: user.department,
          status: user.status,
          statusText: user.status_text,
          avatarColor: user.avatar_color
        }
      });
  })
);

app.post('/api/auth/logout', (req, res) => {
  res.clearCookie('session', { path: '/' }).status(204).end();
});

app.get('/api/me', auth, (req, res) => {
  const u = db
    .prepare(
      `SELECT id, name, email, role, title, department, status, status_text AS statusText, avatar_color AS avatarColor
       FROM users WHERE id = ? AND active = 1`
    )
    .get(req.user.id);
  if (!u) return res.status(401).json({ error: 'Authentication required' });
  res.json({ ...u, workspaceName });
});

app.patch('/api/me', auth, (req, res) => {
  const d = parse(
    z.object({
      name: z.string().trim().min(2).max(80).optional(),
      title: z.string().trim().max(80).optional(),
      department: z.string().trim().max(80).optional(),
      status: z.enum(['online', 'away', 'busy', 'dnd']).optional(),
      statusText: z.string().trim().max(120).optional(),
      avatarColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional()
    }),
    req.body,
    res
  );
  if (!d) return;

  const current = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  db.prepare(
    'UPDATE users SET name = ?, title = ?, department = ?, status = ?, status_text = ?, avatar_color = ? WHERE id = ?'
  ).run(
    d.name ?? current.name,
    d.title ?? current.title,
    d.department ?? current.department,
    d.status ?? current.status,
    d.statusText ?? current.status_text,
    d.avatarColor ?? current.avatar_color,
    req.user.id
  );

  const updated = db
    .prepare(
      `SELECT id, name, email, role, title, department, status, status_text AS statusText, avatar_color AS avatarColor
       FROM users WHERE id = ?`
    )
    .get(req.user.id);

  io.emit('user:updated', { ...updated, online: isOnline(updated.id) });
  res.json(updated);
});

app.post(
  '/api/me/password',
  auth,
  wrap(async (req, res) => {
    const d = parse(
      z.object({
        currentPassword: z.string().min(8).max(128),
        newPassword: z.string().min(10).max(128)
      }),
      req.body,
      res
    );
    if (!d) return;

    const user = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(req.user.id);
    if (!(await bcrypt.compare(d.currentPassword, user.password_hash))) {
      return res.status(400).json({ error: 'Current password is incorrect' });
    }

    const hash = await bcrypt.hash(d.newPassword, 12);
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hash, req.user.id);
    logAudit({ actorId: req.user.id, action: 'auth.password_change', targetType: 'user', targetId: req.user.id, ip: clientIp(req) });
    res.status(204).end();
  })
);

// ─── Users & Directory ────────────────────────────────────────────────────────
app.get('/api/users', auth, (req, res) => {
  const includeInactive = req.query.includeInactive === '1' && req.user.role === 'admin';
  const rows = db
    .prepare(
      `SELECT id, name, email, role, title, department, status, status_text AS statusText,
              avatar_color AS avatarColor, active, last_seen_at AS lastSeenAt, created_at AS createdAt
       FROM users
       ${includeInactive ? '' : 'WHERE active = 1'}
       ORDER BY name ASC`
    )
    .all();

  res.json(rows.map(u => ({ ...u, active: Boolean(u.active), online: isOnline(u.id) })));
});

app.post(
  '/api/users',
  auth,
  admin,
  wrap(async (req, res) => {
    const d = parse(
      z.object({
        name: z.string().trim().min(2).max(80),
        email: z.email(),
        password: z.string().min(10).max(128),
        role: z.enum(['admin', 'member']).default('member'),
        title: z.string().trim().max(80).default(''),
        department: z.string().trim().max(80).default('')
      }),
      req.body,
      res
    );
    if (!d) return;

    try {
      const hash = await bcrypt.hash(d.password, 12);
      const count = db.prepare('SELECT COUNT(*) AS n FROM users').get().n;
      const color = pickAvatarColor(count + 1);

      const userId = db.transaction(() => {
        const x = db
          .prepare(
            'INSERT INTO users(name, email, password_hash, role, title, department, avatar_color) VALUES(?,?,?,?,?,?,?)'
          )
          .run(d.name, d.email.toLowerCase(), hash, d.role, d.title, d.department, color);
        const uid = Number(x.lastInsertRowid);

        // Auto-enroll new user into all public channels
        const pubChannels = db
          .prepare("SELECT id FROM conversations WHERE kind = 'channel' AND is_private = 0 AND archived = 0")
          .all();
        const addMember = db.prepare('INSERT OR IGNORE INTO members(conversation_id, user_id) VALUES(?, ?)');
        for (const ch of pubChannels) addMember.run(ch.id, uid);

        return uid;
      })();

      logAudit({
        actorId: req.user.id,
        action: 'user.create',
        targetType: 'user',
        targetId: userId,
        meta: { email: d.email.toLowerCase(), role: d.role },
        ip: clientIp(req)
      });

      const created = {
        id: userId,
        name: d.name,
        email: d.email.toLowerCase(),
        role: d.role,
        title: d.title,
        department: d.department,
        avatarColor: color,
        active: true,
        online: false
      };
      io.emit('user:updated', created);
      res.status(201).json(created);
    } catch (e) {
      if (e.code === 'SQLITE_CONSTRAINT_UNIQUE') {
        return res.status(409).json({ error: 'Email already exists' });
      }
      throw e;
    }
  })
);

app.patch('/api/users/:id/status', auth, admin, (req, res) => {
  const d = parse(z.object({ active: z.boolean() }), req.body, res);
  if (!d) return;
  const targetId = Number(req.params.id);
  if (targetId === req.user.id && !d.active) {
    return res.status(400).json({ error: 'You cannot deactivate yourself' });
  }
  db.prepare('UPDATE users SET active = ? WHERE id = ?').run(d.active ? 1 : 0, targetId);
  logAudit({
    actorId: req.user.id,
    action: d.active ? 'user.activate' : 'user.deactivate',
    targetType: 'user',
    targetId,
    ip: clientIp(req)
  });
  if (!d.active) {
    io.in(`user:${targetId}`).disconnectSockets(true);
  }
  res.status(204).end();
});

app.patch('/api/users/:id/role', auth, admin, (req, res) => {
  const d = parse(z.object({ role: z.enum(['admin', 'member']) }), req.body, res);
  if (!d) return;
  const targetId = Number(req.params.id);
  if (targetId === req.user.id && d.role !== 'admin') {
    const adminCount = db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND active = 1").get().n;
    if (adminCount <= 1) return res.status(400).json({ error: 'Cannot demote the last active administrator' });
  }
  db.prepare('UPDATE users SET role = ? WHERE id = ?').run(d.role, targetId);
  logAudit({
    actorId: req.user.id,
    action: 'user.role_change',
    targetType: 'user',
    targetId,
    meta: { role: d.role },
    ip: clientIp(req)
  });
  res.status(204).end();
});

app.post(
  '/api/users/:id/reset-password',
  auth,
  admin,
  wrap(async (req, res) => {
    const d = parse(z.object({ password: z.string().min(10).max(128) }), req.body, res);
    if (!d) return;
    const targetId = Number(req.params.id);
    const hash = await bcrypt.hash(d.password, 12);
    const result = db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hash, targetId);
    if (!result.changes) return res.status(404).json({ error: 'User not found' });
    logAudit({ actorId: req.user.id, action: 'user.password_reset', targetType: 'user', targetId, ip: clientIp(req) });
    res.status(204).end();
  })
);

// ─── Conversations & Channels ─────────────────────────────────────────────────
app.get('/api/conversations', auth, (req, res) => {
  const rows = db
    .prepare(
      `SELECT c.id,
        c.kind,
        c.topic,
        c.description,
        c.is_private AS isPrivate,
        m.muted,
        m.role AS myRole,
        CASE
          WHEN c.kind = 'direct' THEN COALESCE(
            (SELECT u.name FROM members mm JOIN users u ON u.id = mm.user_id WHERE mm.conversation_id = c.id AND mm.user_id <> ? LIMIT 1),
            'Direct chat'
          )
          ELSE c.name
        END AS name,
        CASE
          WHEN c.kind = 'direct' THEN (
            SELECT u.id FROM members mm JOIN users u ON u.id = mm.user_id WHERE mm.conversation_id = c.id AND mm.user_id <> ? LIMIT 1
          )
          ELSE NULL
        END AS otherUserId,
        CASE
          WHEN c.kind = 'direct' THEN (
            SELECT u.avatar_color FROM members mm JOIN users u ON u.id = mm.user_id WHERE mm.conversation_id = c.id AND mm.user_id <> ? LIMIT 1
          )
          ELSE '#635bff'
        END AS avatarColor,
        (SELECT COUNT(*) FROM members mx WHERE mx.conversation_id = c.id) AS memberCount,
        (SELECT CASE WHEN deleted_at IS NOT NULL THEN 'Message deleted' WHEN body = '' AND attachment_name IS NOT NULL THEN '📎 ' || attachment_name ELSE body END
         FROM messages WHERE conversation_id = c.id AND parent_id IS NULL ORDER BY id DESC LIMIT 1) AS lastMessage,
        (SELECT created_at FROM messages WHERE conversation_id = c.id AND parent_id IS NULL ORDER BY id DESC LIMIT 1) AS lastAt,
        (SELECT COUNT(*) FROM messages mx
         WHERE mx.conversation_id = c.id
           AND mx.parent_id IS NULL
           AND mx.deleted_at IS NULL
           AND mx.id > COALESCE((SELECT message_id FROM reads WHERE conversation_id = c.id AND user_id = ?), 0)
           AND (mx.sender_id IS NULL OR mx.sender_id <> ?)) AS unread
      FROM conversations c
      JOIN members m ON m.conversation_id = c.id
      WHERE m.user_id = ? AND c.archived = 0
      ORDER BY COALESCE(lastAt, c.created_at) DESC`
    )
    .all(req.user.id, req.user.id, req.user.id, req.user.id, req.user.id, req.user.id);

  res.json(
    rows.map(r => ({
      ...r,
      isPrivate: Boolean(r.isPrivate),
      muted: Boolean(r.muted),
      otherOnline: r.otherUserId ? isOnline(r.otherUserId) : false
    }))
  );
});

app.get('/api/channels/discover', auth, (req, res) => {
  const rows = db
    .prepare(
      `SELECT c.id, c.name, c.topic, c.description, c.created_at AS createdAt,
        (SELECT COUNT(*) FROM members m WHERE m.conversation_id = c.id) AS memberCount,
        EXISTS(SELECT 1 FROM members m WHERE m.conversation_id = c.id AND m.user_id = ?) AS joined
       FROM conversations c
       WHERE c.kind = 'channel' AND c.is_private = 0 AND c.archived = 0
       ORDER BY c.name ASC`
    )
    .all(req.user.id);
  res.json(rows.map(r => ({ ...r, joined: Boolean(r.joined) })));
});

app.post('/api/conversations', auth, (req, res) => {
  const d = parse(
    z
      .object({
        kind: z.enum(['direct', 'group', 'channel']),
        name: z.string().trim().max(80).optional(),
        topic: z.string().trim().max(200).optional(),
        description: z.string().trim().max(500).optional(),
        isPrivate: z.boolean().optional(),
        memberIds: z.array(z.number().int().positive()).max(200).default([])
      })
      .refine(
        x => {
          if (x.kind === 'direct') return x.memberIds.length === 1;
          return Boolean(x.name && x.name.length >= 2);
        },
        { message: 'Channels and groups require a name (min 2 chars); direct chats require one recipient' }
      ),
    req.body,
    res
  );
  if (!d) return;

  const ids = [...new Set([req.user.id, ...d.memberIds])];

  if (d.kind === 'direct') {
    const found = db
      .prepare(
        `SELECT c.id FROM conversations c
         JOIN members a ON a.conversation_id = c.id AND a.user_id = ?
         JOIN members b ON b.conversation_id = c.id AND b.user_id = ?
         WHERE c.kind = 'direct' AND (SELECT COUNT(*) FROM members WHERE conversation_id = c.id) = 2`
      )
      .get(ids[0], ids[1]);
    if (found) return res.json(found);
  }

  const normalizedName =
    d.kind === 'channel'
      ? d.name.toLowerCase().replace(/[^a-z0-9-_]+/g, '-').replace(/^-+|-+$/g, '')
      : d.name || null;

  if (d.kind === 'channel' && !normalizedName) {
    return res.status(400).json({ error: 'Channel name must contain letters or numbers' });
  }

  const isPrivate = d.kind === 'channel' ? (d.isPrivate ? 1 : 0) : 1;

  const id = db.transaction(() => {
    const x = db
      .prepare(
        'INSERT INTO conversations(kind, name, topic, description, is_private, created_by) VALUES(?,?,?,?,?,?)'
      )
      .run(d.kind, normalizedName, d.topic || '', d.description || '', isPrivate, req.user.id);
    const convId = Number(x.lastInsertRowid);
    const add = db.prepare('INSERT OR IGNORE INTO members(conversation_id, user_id, role) VALUES(?,?,?)');
    ids.forEach(u => add.run(convId, u, u === req.user.id ? 'owner' : 'member'));
    return convId;
  })();

  if (d.kind === 'channel') {
    logAudit({
      actorId: req.user.id,
      action: 'channel.create',
      targetType: 'conversation',
      targetId: id,
      meta: { name: normalizedName, isPrivate: Boolean(isPrivate) },
      ip: clientIp(req)
    });
  }

  // Subscribe online sockets of members to the new room immediately
  for (const uid of ids) {
    io.in(`user:${uid}`).socketsJoin(`conversation:${id}`);
    io.to(`user:${uid}`).emit('conversation:new', { id });
  }
  if (d.kind === 'channel' && !isPrivate) {
    io.emit('channel:new', { id, name: normalizedName });
  }

  res.status(201).json({ id, name: normalizedName, kind: d.kind });
});

app.patch('/api/conversations/:id', auth, (req, res) => {
  const id = Number(req.params.id);
  const member = db.prepare('SELECT role FROM members WHERE conversation_id = ? AND user_id = ?').get(id, req.user.id);
  if (!member) return res.status(403).json({ error: 'Not a member' });

  const d = parse(
    z.object({
      name: z.string().trim().min(2).max(80).optional(),
      topic: z.string().trim().max(200).optional(),
      description: z.string().trim().max(500).optional(),
      muted: z.boolean().optional()
    }),
    req.body,
    res
  );
  if (!d) return;

  if (typeof d.muted === 'boolean') {
    db.prepare('UPDATE members SET muted = ? WHERE conversation_id = ? AND user_id = ?').run(
      d.muted ? 1 : 0,
      id,
      req.user.id
    );
  }

  if (d.name !== undefined || d.topic !== undefined || d.description !== undefined) {
    const conv = db.prepare('SELECT * FROM conversations WHERE id = ?').get(id);
    if (conv.kind === 'direct') return res.status(400).json({ error: 'Cannot rename a direct message' });
    if (member.role !== 'owner' && req.user.role !== 'admin') {
      return res.status(403).json({ error: 'Only channel owners or admins can update channel details' });
    }
    const nextName =
      d.name !== undefined
        ? conv.kind === 'channel'
          ? d.name.toLowerCase().replace(/[^a-z0-9-_]+/g, '-').replace(/^-+|-+$/g, '')
          : d.name
        : conv.name;
    db.prepare('UPDATE conversations SET name = ?, topic = ?, description = ? WHERE id = ?').run(
      nextName,
      d.topic ?? conv.topic,
      d.description ?? conv.description,
      id
    );
    io.to(`conversation:${id}`).emit('conversation:updated', {
      id,
      name: nextName,
      topic: d.topic ?? conv.topic,
      description: d.description ?? conv.description
    });
  }

  res.status(204).end();
});

app.post('/api/conversations/:id/join', auth, (req, res) => {
  const id = Number(req.params.id);
  const conv = db.prepare('SELECT * FROM conversations WHERE id = ? AND archived = 0').get(id);
  if (!conv || conv.kind !== 'channel' || conv.is_private) {
    return res.status(404).json({ error: 'Public channel not found' });
  }
  db.prepare('INSERT OR IGNORE INTO members(conversation_id, user_id) VALUES(?, ?)').run(id, req.user.id);
  io.in(`user:${req.user.id}`).socketsJoin(`conversation:${id}`);
  io.to(`user:${req.user.id}`).emit('conversation:new', { id });
  res.status(204).end();
});

app.post('/api/conversations/:id/leave', auth, (req, res) => {
  const id = Number(req.params.id);
  const conv = db.prepare('SELECT kind FROM conversations WHERE id = ?').get(id);
  if (!conv || conv.kind === 'direct') {
    return res.status(400).json({ error: 'Cannot leave a direct message' });
  }
  db.prepare('DELETE FROM members WHERE conversation_id = ? AND user_id = ?').run(id, req.user.id);
  io.in(`user:${req.user.id}`).socketsLeave(`conversation:${id}`);
  res.status(204).end();
});

app.get('/api/conversations/:id/members', auth, (req, res) => {
  const id = Number(req.params.id);
  if (!isMember(id, req.user.id)) return res.status(403).json({ error: 'Not a member' });
  const rows = db
    .prepare(
      `SELECT u.id, u.name, u.email, u.title, u.department, u.status, u.status_text AS statusText,
              u.avatar_color AS avatarColor, m.role AS channelRole, m.joined_at AS joinedAt
       FROM members m JOIN users u ON u.id = m.user_id
       WHERE m.conversation_id = ? AND u.active = 1
       ORDER BY m.role DESC, u.name ASC`
    )
    .all(id);
  res.json(rows.map(r => ({ ...r, online: isOnline(r.id) })));
});

app.post('/api/conversations/:id/members', auth, (req, res) => {
  const id = Number(req.params.id);
  const conv = db.prepare('SELECT kind FROM conversations WHERE id = ?').get(id);
  if (!conv || conv.kind === 'direct') return res.status(400).json({ error: 'Cannot add members to a direct message' });
  if (!isMember(id, req.user.id) && req.user.role !== 'admin') return res.status(403).json({ error: 'Not authorized' });

  const d = parse(z.object({ userIds: z.array(z.number().int().positive()).min(1).max(50) }), req.body, res);
  if (!d) return;

  const add = db.prepare('INSERT OR IGNORE INTO members(conversation_id, user_id) VALUES(?, ?)');
  for (const uid of d.userIds) {
    add.run(id, uid);
    io.in(`user:${uid}`).socketsJoin(`conversation:${id}`);
    io.to(`user:${uid}`).emit('conversation:new', { id });
  }
  res.status(204).end();
});

// ─── Messages, Threads, Reactions & Pins ──────────────────────────────────────
app.get('/api/conversations/:id/messages', auth, (req, res) => {
  const id = Number(req.params.id);
  if (!isMember(id, req.user.id)) return res.status(403).json({ error: 'Not a member' });

  const before = Math.max(1, Number(req.query.before) || Number.MAX_SAFE_INTEGER);
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));

  const rows = db
    .prepare(
      `SELECT m.id,
        m.conversation_id AS conversationId,
        m.sender_id AS senderId,
        COALESCE(m.webhook_name, u.name, 'System') AS sender,
        COALESCE(u.avatar_color, '#635bff') AS senderColor,
        COALESCE(u.title, '') AS senderTitle,
        m.webhook_name AS webhookName,
        m.body,
        m.attachment_name AS attachmentName,
        m.attachment_type AS attachmentType,
        m.attachment_size AS attachmentSize,
        CASE WHEN m.attachment_path IS NULL THEN NULL ELSE '/api/messages/' || m.id || '/attachment' END AS attachmentUrl,
        m.parent_id AS parentId,
        m.pinned,
        m.pinned_at AS pinnedAt,
        m.created_at AS createdAt,
        m.edited_at AS editedAt,
        m.deleted_at AS deletedAt
      FROM messages m
      LEFT JOIN users u ON u.id = m.sender_id
      WHERE m.conversation_id = ? AND m.parent_id IS NULL AND m.id < ?
      ORDER BY m.id DESC
      LIMIT ?`
    )
    .all(id, before, limit)
    .reverse();

  const reads = db
    .prepare(
      `SELECT r.user_id AS userId, u.name, r.message_id AS messageId, r.read_at AS readAt
       FROM reads r JOIN users u ON u.id = r.user_id
       WHERE r.conversation_id = ?`
    )
    .all(id);

  res.json({ messages: hydrateMessages(rows), reads });
});

app.post('/api/conversations/:id/messages', auth, (req, res) => {
  const id = Number(req.params.id);
  if (!isMember(id, req.user.id)) return res.status(403).json({ error: 'Not a member' });
  const d = parse(
    z.object({
      body: z.string().trim().min(1).max(4000),
      parentId: z.number().int().positive().nullable().optional()
    }),
    req.body,
    res
  );
  if (!d) return;

  const parentId = d.parentId || null;
  if (parentId) {
    const parent = db.prepare('SELECT conversation_id FROM messages WHERE id = ?').get(parentId);
    if (!parent || parent.conversation_id !== id) {
      return res.status(400).json({ error: 'Invalid thread parent' });
    }
  }

  const x = db
    .prepare('INSERT INTO messages(conversation_id, sender_id, body, parent_id) VALUES(?,?,?,?)')
    .run(id, req.user.id, d.body, parentId);
  const msg = messageView(Number(x.lastInsertRowid));

  if (parentId) {
    const parentUpdated = messageView(parentId);
    io.to(`conversation:${id}`).emit('thread:reply', { reply: msg, parent: parentUpdated });
  } else {
    io.to(`conversation:${id}`).emit('message:new', msg);
  }
  res.status(201).json(msg);
});

app.get('/api/conversations/:id/pins', auth, (req, res) => {
  const id = Number(req.params.id);
  if (!isMember(id, req.user.id)) return res.status(403).json({ error: 'Not a member' });

  const rows = db
    .prepare(
      `SELECT m.id, m.conversation_id AS conversationId, m.sender_id AS senderId,
        COALESCE(m.webhook_name, u.name, 'System') AS sender,
        COALESCE(u.avatar_color, '#635bff') AS senderColor,
        m.body, m.attachment_name AS attachmentName, m.attachment_type AS attachmentType,
        CASE WHEN m.attachment_path IS NULL THEN NULL ELSE '/api/messages/' || m.id || '/attachment' END AS attachmentUrl,
        m.pinned, m.pinned_at AS pinnedAt, m.created_at AS createdAt, m.edited_at AS editedAt, m.deleted_at AS deletedAt
      FROM messages m LEFT JOIN users u ON u.id = m.sender_id
      WHERE m.conversation_id = ? AND m.pinned = 1 AND m.deleted_at IS NULL
      ORDER BY m.pinned_at DESC`
    )
    .all(id);
  res.json(hydrateMessages(rows));
});

app.get('/api/messages/:id/thread', auth, (req, res) => {
  const parentId = Number(req.params.id);
  const parent = messageView(parentId);
  if (!parent || !isMember(parent.conversationId, req.user.id)) {
    return res.status(404).json({ error: 'Thread not found' });
  }
  const replies = db
    .prepare(
      `SELECT m.id, m.conversation_id AS conversationId, m.sender_id AS senderId,
        COALESCE(m.webhook_name, u.name, 'System') AS sender,
        COALESCE(u.avatar_color, '#635bff') AS senderColor,
        m.body, m.attachment_name AS attachmentName, m.attachment_type AS attachmentType,
        m.attachment_size AS attachmentSize,
        CASE WHEN m.attachment_path IS NULL THEN NULL ELSE '/api/messages/' || m.id || '/attachment' END AS attachmentUrl,
        m.parent_id AS parentId, m.pinned, m.created_at AS createdAt, m.edited_at AS editedAt, m.deleted_at AS deletedAt
      FROM messages m LEFT JOIN users u ON u.id = m.sender_id
      WHERE m.parent_id = ?
      ORDER BY m.id ASC`
    )
    .all(parentId);
  res.json({ parent, replies: hydrateMessages(replies) });
});

app.patch('/api/messages/:id', auth, (req, res) => {
  const id = Number(req.params.id);
  const d = parse(z.object({ body: z.string().trim().min(1).max(4000) }), req.body, res);
  if (!d) return;

  const existing = db.prepare('SELECT * FROM messages WHERE id = ?').get(id);
  if (!existing || existing.deleted_at) return res.status(404).json({ error: 'Message not found' });
  if (existing.sender_id !== req.user.id) return res.status(403).json({ error: 'You can only edit your own messages' });

  db.prepare('UPDATE messages SET body = ?, edited_at = CURRENT_TIMESTAMP WHERE id = ?').run(d.body, id);
  const updated = messageView(id);
  io.to(`conversation:${existing.conversation_id}`).emit('message:updated', updated);
  res.json(updated);
});

app.delete('/api/messages/:id', auth, (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM messages WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: 'Message not found' });
  if (existing.sender_id !== req.user.id && req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Not authorized to delete this message' });
  }

  db.prepare("UPDATE messages SET body = '', pinned = 0, deleted_at = CURRENT_TIMESTAMP WHERE id = ?").run(id);
  logAudit({
    actorId: req.user.id,
    action: 'message.delete',
    targetType: 'message',
    targetId: id,
    meta: { conversationId: existing.conversation_id },
    ip: clientIp(req)
  });

  const updated = messageView(id);
  io.to(`conversation:${existing.conversation_id}`).emit('message:deleted', updated);
  res.json(updated);
});

app.post('/api/messages/:id/pin', auth, (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM messages WHERE id = ? AND deleted_at IS NULL').get(id);
  if (!existing || !isMember(existing.conversation_id, req.user.id)) {
    return res.status(404).json({ error: 'Message not found' });
  }

  const nextPinned = existing.pinned ? 0 : 1;
  db.prepare(
    'UPDATE messages SET pinned = ?, pinned_by = ?, pinned_at = CASE WHEN ? = 1 THEN CURRENT_TIMESTAMP ELSE NULL END WHERE id = ?'
  ).run(nextPinned, nextPinned ? req.user.id : null, nextPinned, id);

  const updated = messageView(id);
  io.to(`conversation:${existing.conversation_id}`).emit('message:updated', updated);
  res.json(updated);
});

app.post('/api/messages/:id/reactions', auth, (req, res) => {
  const id = Number(req.params.id);
  const d = parse(z.object({ emoji: z.string().trim().min(1).max(16) }), req.body, res);
  if (!d) return;

  const existing = db.prepare('SELECT conversation_id FROM messages WHERE id = ? AND deleted_at IS NULL').get(id);
  if (!existing || !isMember(existing.conversation_id, req.user.id)) {
    return res.status(404).json({ error: 'Message not found' });
  }

  const has = db
    .prepare('SELECT 1 FROM reactions WHERE message_id = ? AND user_id = ? AND emoji = ?')
    .get(id, req.user.id, d.emoji);
  if (has) {
    db.prepare('DELETE FROM reactions WHERE message_id = ? AND user_id = ? AND emoji = ?').run(id, req.user.id, d.emoji);
  } else {
    db.prepare('INSERT INTO reactions(message_id, user_id, emoji) VALUES(?,?,?)').run(id, req.user.id, d.emoji);
  }

  const updated = messageView(id);
  io.to(`conversation:${existing.conversation_id}`).emit('reaction:updated', {
    messageId: id,
    conversationId: existing.conversation_id,
    parentId: updated.parentId,
    reactions: updated.reactions
  });
  res.json({ messageId: id, reactions: updated.reactions });
});

app.post('/api/conversations/:id/read', auth, (req, res) => {
  const id = Number(req.params.id);
  if (!isMember(id, req.user.id)) return res.status(403).end();
  const last = db.prepare('SELECT MAX(id) AS id FROM messages WHERE conversation_id = ?').get(id).id || 0;
  db.prepare(
    `INSERT INTO reads(conversation_id, user_id, message_id) VALUES(?,?,?)
     ON CONFLICT(conversation_id, user_id) DO UPDATE SET message_id = excluded.message_id, read_at = CURRENT_TIMESTAMP`
  ).run(id, req.user.id, last);
  io.to(`conversation:${id}`).emit('messages:read', {
    conversationId: id,
    userId: req.user.id,
    name: req.user.name,
    messageId: last
  });
  res.status(204).end();
});

// ─── Full-Text Message Search (FTS5) ──────────────────────────────────────────
app.get('/api/search', auth, (req, res) => {
  const q = String(req.query.q || '').trim();
  if (q.length < 2) return res.json([]);
  const convFilter = Number(req.query.conversationId) || null;

  const baseSelect = `
    SELECT m.id, m.conversation_id AS conversationId, m.parent_id AS parentId,
      COALESCE(m.webhook_name, u.name, 'System') AS sender,
      m.body, m.attachment_name AS attachmentName, m.created_at AS createdAt,
      c.kind AS conversationKind,
      CASE WHEN c.kind = 'direct' THEN COALESCE(
        (SELECT u2.name FROM members mm JOIN users u2 ON u2.id = mm.user_id WHERE mm.conversation_id = c.id AND mm.user_id <> ? LIMIT 1),
        'Direct chat'
      ) ELSE c.name END AS conversationName
    FROM messages m
    JOIN conversations c ON c.id = m.conversation_id
    JOIN members mem ON mem.conversation_id = c.id AND mem.user_id = ?
    LEFT JOIN users u ON u.id = m.sender_id`;

  let rows = [];
  try {
    // Sanitize for FTS5 prefix search
    const ftsQuery = q
      .replace(/["'*^:()]/g, ' ')
      .split(/\s+/)
      .filter(Boolean)
      .map(term => `"${term}"*`)
      .join(' ');
    if (ftsQuery) {
      rows = db
        .prepare(
          `${baseSelect}
           JOIN messages_fts fts ON fts.rowid = m.id
           WHERE messages_fts MATCH ?
             AND m.deleted_at IS NULL
             ${convFilter ? 'AND m.conversation_id = ?' : ''}
           ORDER BY m.id DESC
           LIMIT 30`
        )
        .all(...(convFilter ? [req.user.id, req.user.id, ftsQuery, convFilter] : [req.user.id, req.user.id, ftsQuery]));
    }
  } catch {
    const like = `%${q}%`;
    rows = db
      .prepare(
        `${baseSelect}
         WHERE (m.body LIKE ? OR m.attachment_name LIKE ?)
           AND m.deleted_at IS NULL
           ${convFilter ? 'AND m.conversation_id = ?' : ''}
         ORDER BY m.id DESC
         LIMIT 30`
      )
      .all(
        ...(convFilter
          ? [req.user.id, req.user.id, like, like, convFilter]
          : [req.user.id, req.user.id, like, like])
      );
  }
  res.json(rows);
});

// ─── Protected File Attachments ───────────────────────────────────────────────
const defaultUploadDir = process.env.VERCEL ? path.join(os.tmpdir(), 'intrachat-data', 'uploads') : './data/uploads';
const uploadDir = path.resolve(process.env.UPLOAD_DIR || defaultUploadDir);
fs.mkdirSync(uploadDir, { recursive: true });

const allowedMimeTypes = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'application/pdf',
  'text/plain',
  'text/csv',
  'text/markdown',
  'application/json',
  'application/zip',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
]);

const upload = multer({
  storage: multer.diskStorage({
    destination: uploadDir,
    filename: (_req, _file, cb) => cb(null, `${Date.now()}-${crypto.randomUUID()}`)
  }),
  limits: { fileSize: Number(process.env.MAX_UPLOAD_MB || 25) * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => cb(null, allowedMimeTypes.has(file.mimetype))
});

app.post('/api/conversations/:id/attachments', auth, upload.single('file'), (req, res) => {
  const id = Number(req.params.id);
  if (!isMember(id, req.user.id)) {
    if (req.file) fs.unlinkSync(req.file.path);
    return res.status(403).json({ error: 'Not a member' });
  }
  if (!req.file) return res.status(400).json({ error: 'Unsupported or missing file type' });

  const body = String(req.body.body || '').trim().slice(0, 4000);
  const parentId = req.body.parentId ? Number(req.body.parentId) : null;
  if (parentId) {
    const parent = db.prepare('SELECT conversation_id FROM messages WHERE id = ?').get(parentId);
    if (!parent || parent.conversation_id !== id) {
      fs.unlinkSync(req.file.path);
      return res.status(400).json({ error: 'Invalid thread parent' });
    }
  }

  const x = db
    .prepare(
      `INSERT INTO messages(conversation_id, sender_id, body, attachment_name, attachment_path, attachment_type, attachment_size, parent_id)
       VALUES(?,?,?,?,?,?,?,?)`
    )
    .run(
      id,
      req.user.id,
      body,
      path.basename(req.file.originalname).slice(0, 180),
      req.file.path,
      req.file.mimetype,
      req.file.size,
      parentId
    );
  const msg = messageView(Number(x.lastInsertRowid));
  if (parentId) {
    const parentUpdated = messageView(parentId);
    io.to(`conversation:${id}`).emit('thread:reply', { reply: msg, parent: parentUpdated });
  } else {
    io.to(`conversation:${id}`).emit('message:new', msg);
  }
  res.status(201).json(msg);
});

app.get('/api/messages/:id/attachment', auth, (req, res) => {
  const m = db.prepare('SELECT * FROM messages WHERE id = ?').get(req.params.id);
  if (!m || !m.attachment_path || !isMember(m.conversation_id, req.user.id)) {
    return res.status(404).end();
  }
  const isImage = m.attachment_type?.startsWith('image/');
  const disposition = req.query.inline === '1' && isImage ? 'inline' : 'attachment';
  res
    .type(m.attachment_type)
    .set('Content-Disposition', `${disposition}; filename*=UTF-8''${encodeURIComponent(m.attachment_name)}`)
    .sendFile(path.resolve(m.attachment_path));
});

// ─── Incoming Webhooks (DevOps / CI-CD / Bots) ────────────────────────────────
app.get('/api/webhooks', auth, admin, (_req, res) => {
  const rows = db
    .prepare(
      `SELECT w.id, w.name, w.token, w.conversation_id AS conversationId, c.name AS conversationName,
              w.active, w.last_used_at AS lastUsedAt, w.created_at AS createdAt
       FROM webhooks w
       JOIN conversations c ON c.id = w.conversation_id
       ORDER BY w.id DESC`
    )
    .all();
  res.json(rows.map(r => ({ ...r, active: Boolean(r.active) })));
});

app.post('/api/webhooks', auth, admin, (req, res) => {
  const d = parse(
    z.object({
      name: z.string().trim().min(2).max(60),
      conversationId: z.number().int().positive()
    }),
    req.body,
    res
  );
  if (!d) return;

  const conv = db.prepare('SELECT id, kind, name FROM conversations WHERE id = ?').get(d.conversationId);
  if (!conv || conv.kind === 'direct') {
    return res.status(400).json({ error: 'Webhooks can only target channels or groups' });
  }

  const token = crypto.randomBytes(24).toString('hex');
  const x = db
    .prepare('INSERT INTO webhooks(conversation_id, name, token, created_by) VALUES(?,?,?,?)')
    .run(d.conversationId, d.name, token, req.user.id);

  logAudit({
    actorId: req.user.id,
    action: 'webhook.create',
    targetType: 'webhook',
    targetId: Number(x.lastInsertRowid),
    meta: { name: d.name, conversationId: d.conversationId },
    ip: clientIp(req)
  });

  res.status(201).json({
    id: Number(x.lastInsertRowid),
    name: d.name,
    conversationId: d.conversationId,
    conversationName: conv.name,
    token,
    url: `/api/webhooks/${token}`
  });
});

app.delete('/api/webhooks/:id', auth, admin, (req, res) => {
  const id = Number(req.params.id);
  const result = db.prepare('DELETE FROM webhooks WHERE id = ?').run(id);
  if (!result.changes) return res.status(404).json({ error: 'Webhook not found' });
  logAudit({ actorId: req.user.id, action: 'webhook.delete', targetType: 'webhook', targetId: id, ip: clientIp(req) });
  res.status(204).end();
});

app.post('/api/webhooks/:token', (req, res) => {
  const hook = db.prepare('SELECT * FROM webhooks WHERE token = ? AND active = 1').get(req.params.token);
  if (!hook) return res.status(404).json({ error: 'Invalid or inactive webhook' });

  const d = parse(
    z.object({
      text: z.string().trim().min(1).max(4000),
      username: z.string().trim().min(1).max(60).optional()
    }),
    req.body,
    res
  );
  if (!d) return;

  const botName = d.username || hook.name;
  const x = db
    .prepare('INSERT INTO messages(conversation_id, sender_id, body, webhook_name) VALUES(?, NULL, ?, ?)')
    .run(hook.conversation_id, d.text, botName);
  db.prepare('UPDATE webhooks SET last_used_at = CURRENT_TIMESTAMP WHERE id = ?').run(hook.id);

  const msg = messageView(Number(x.lastInsertRowid));
  io.to(`conversation:${hook.conversation_id}`).emit('message:new', msg);
  res.status(201).json({ ok: true, id: msg.id });
});

// ─── Admin Governance, Analytics & Compliance ─────────────────────────────────
app.get('/api/admin/stats', auth, admin, (_req, res) => {
  const totalUsers = db.prepare('SELECT COUNT(*) AS n FROM users').get().n;
  const activeUsers = db.prepare('SELECT COUNT(*) AS n FROM users WHERE active = 1').get().n;
  const totalChannels = db.prepare("SELECT COUNT(*) AS n FROM conversations WHERE kind = 'channel'").get().n;
  const totalMessages = db.prepare('SELECT COUNT(*) AS n FROM messages WHERE deleted_at IS NULL').get().n;
  const attachments = db
    .prepare('SELECT COUNT(*) AS n, COALESCE(SUM(attachment_size), 0) AS bytes FROM messages WHERE attachment_path IS NOT NULL')
    .get();
  const activeWebhooks = db.prepare('SELECT COUNT(*) AS n FROM webhooks WHERE active = 1').get().n;
  const dailyMessages = db
    .prepare(
      `SELECT substr(created_at, 1, 10) AS day, COUNT(*) AS count
       FROM messages
       WHERE deleted_at IS NULL AND created_at >= datetime('now', '-7 days')
       GROUP BY day
       ORDER BY day ASC`
    )
    .all();

  res.json({
    totalUsers,
    activeUsers,
    onlineUsers: online.size,
    totalChannels,
    totalMessages,
    attachmentsCount: attachments.n,
    attachmentsBytes: attachments.bytes,
    activeWebhooks,
    dailyMessages
  });
});

app.get('/api/admin/audit-logs', auth, admin, (_req, res) => {
  const rows = db
    .prepare(
      `SELECT a.id, a.action, a.target_type AS targetType, a.target_id AS targetId,
              a.meta, a.ip, a.created_at AS createdAt,
              u.name AS actorName, u.email AS actorEmail
       FROM audit_logs a
       LEFT JOIN users u ON u.id = a.actor_id
       ORDER BY a.id DESC
       LIMIT 100`
    )
    .all();
  res.json(rows.map(r => ({ ...r, meta: JSON.parse(r.meta || '{}') })));
});

app.get('/api/admin/export', auth, admin, (req, res) => {
  logAudit({ actorId: req.user.id, action: 'export.workspace', targetType: 'workspace', ip: clientIp(req) });
  const payload = {
    exportedAt: new Date().toISOString(),
    workspaceName,
    version: '2.0.0',
    users: db
      .prepare('SELECT id, name, email, role, title, department, active, created_at FROM users ORDER BY id')
      .all(),
    conversations: db
      .prepare('SELECT id, kind, name, topic, description, is_private, created_by, created_at FROM conversations ORDER BY id')
      .all(),
    messages: db
      .prepare(
        `SELECT id, conversation_id, sender_id, webhook_name, body, attachment_name, parent_id, pinned, created_at, edited_at, deleted_at
         FROM messages ORDER BY id`
      )
      .all()
  };
  res
    .set('Content-Disposition', `attachment; filename="intrachat-export-${Date.now()}.json"`)
    .json(payload);
});

// ─── Socket.IO Real-Time Engine ───────────────────────────────────────────────
io.use((socket, next) => {
  try {
    const cookieHeader = socket.handshake.headers.cookie || '';
    const cookies = Object.fromEntries(
      cookieHeader
        .split(';')
        .map(x => x.trim())
        .filter(Boolean)
        .map(x => {
          const idx = x.indexOf('=');
          return idx === -1 ? [x, ''] : [x.slice(0, idx), decodeURIComponent(x.slice(idx + 1))];
        })
    );
    const token = socket.handshake.auth?.token || cookies.session;
    const p = verifyToken(token);
    const user = db.prepare('SELECT id, name, active FROM users WHERE id = ?').get(Number(p.sub));
    if (!user || !user.active) return next(new Error('unauthorized'));
    socket.user = { id: user.id, name: user.name };
    next();
  } catch {
    next(new Error('unauthorized'));
  }
});

io.on('connection', socket => {
  const uid = socket.user.id;
  online.set(uid, (online.get(uid) || 0) + 1);
  socket.join(`user:${uid}`);

  const convs = db.prepare('SELECT conversation_id AS id FROM members WHERE user_id = ?').all(uid);
  convs.forEach(x => socket.join(`conversation:${x.id}`));

  socket.emit('presence:list', [...online.keys()]);
  io.emit('presence', { userId: uid, online: true });

  socket.on('conversation:join', convId => {
    if (Number.isInteger(convId) && isMember(convId, uid)) {
      socket.join(`conversation:${convId}`);
    }
  });

  socket.on('message:send', (raw, ack = () => {}) => {
    const d = z
      .object({
        conversationId: z.number().int().positive(),
        body: z.string().trim().min(1).max(4000),
        parentId: z.number().int().positive().nullable().optional()
      })
      .safeParse(raw);

    if (!d.success || !isMember(d.data.conversationId, uid)) {
      return ack({ error: 'Invalid message or unauthorized conversation' });
    }

    const parentId = d.data.parentId || null;
    if (parentId) {
      const parent = db.prepare('SELECT conversation_id FROM messages WHERE id = ?').get(parentId);
      if (!parent || parent.conversation_id !== d.data.conversationId) {
        return ack({ error: 'Invalid thread parent' });
      }
    }

    const x = db
      .prepare('INSERT INTO messages(conversation_id, sender_id, body, parent_id) VALUES(?,?,?,?)')
      .run(d.data.conversationId, uid, d.data.body, parentId);
    const msg = messageView(Number(x.lastInsertRowid));

    if (parentId) {
      const parentUpdated = messageView(parentId);
      io.to(`conversation:${d.data.conversationId}`).emit('thread:reply', { reply: msg, parent: parentUpdated });
    } else {
      io.to(`conversation:${d.data.conversationId}`).emit('message:new', msg);
    }

    ack({ ok: true, id: msg.id, message: msg });
  });

  socket.on('typing', d => {
    if (Number.isInteger(d?.conversationId) && isMember(d.conversationId, uid)) {
      socket.to(`conversation:${d.conversationId}`).emit('typing', {
        conversationId: d.conversationId,
        userId: uid,
        name: socket.user.name,
        active: Boolean(d.active)
      });
    }
  });

  socket.on('disconnect', () => {
    const n = (online.get(uid) || 1) - 1;
    if (n <= 0) {
      online.delete(uid);
      db.prepare('UPDATE users SET last_seen_at = CURRENT_TIMESTAMP WHERE id = ?').run(uid);
      io.emit('presence', { userId: uid, online: false });
    } else {
      online.set(uid, n);
    }
  });
});

// ─── Static Frontend & Error Handling ─────────────────────────────────────────
app.use(express.static(path.resolve('public'), { maxAge: process.env.NODE_ENV === 'production' ? '1h' : 0 }));
app.use((req, res, next) =>
  req.method === 'GET' && !req.path.startsWith('/api/') ? res.sendFile(path.resolve('public/index.html')) : next()
);

app.use((err, _req, res, _next) => {
  console.error(err);
  if (err instanceof multer.MulterError) {
    return res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'File is too large' : err.message });
  }
  res.status(500).json({ error: 'Unexpected server error' });
});

if (process.env.NO_LISTEN !== '1' && !process.env.VERCEL) {
  const port = Number(process.env.PORT || 3000);
  server.listen(port, () => console.log(`IntraChat v2.0 listening on http://localhost:${port}`));
}

export default app;
