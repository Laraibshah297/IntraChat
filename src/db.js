import Database from 'better-sqlite3';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import bcrypt from 'bcryptjs';

const defaultDataDir = process.env.VERCEL ? path.join(os.tmpdir(), 'intrachat-data') : './data';
const dataDir = path.resolve(process.env.DATA_DIR || defaultDataDir);
fs.mkdirSync(dataDir, { recursive: true });

export const db = new Database(path.join(dataDir, 'intrachat.db'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.pragma('busy_timeout = 5000');

// Core schema
db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'member' CHECK(role IN ('admin', 'member')),
  title TEXT NOT NULL DEFAULT '',
  department TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'online' CHECK(status IN ('online', 'away', 'busy', 'dnd')),
  status_text TEXT NOT NULL DEFAULT '',
  avatar_color TEXT NOT NULL DEFAULT '#635bff',
  active INTEGER NOT NULL DEFAULT 1,
  last_seen_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS conversations (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL CHECK(kind IN ('direct', 'group', 'channel')),
  name TEXT,
  topic TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  is_private INTEGER NOT NULL DEFAULT 1,
  archived INTEGER NOT NULL DEFAULT 0,
  created_by INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS members (
  conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'member' CHECK(role IN ('owner', 'member')),
  muted INTEGER NOT NULL DEFAULT 0,
  joined_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY(conversation_id, user_id)
);

CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY,
  conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  sender_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  body TEXT NOT NULL DEFAULT '',
  attachment_name TEXT,
  attachment_path TEXT,
  attachment_type TEXT,
  attachment_size INTEGER,
  parent_id INTEGER REFERENCES messages(id) ON DELETE SET NULL,
  pinned INTEGER NOT NULL DEFAULT 0,
  pinned_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  pinned_at TEXT,
  webhook_name TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  edited_at TEXT,
  deleted_at TEXT
);

CREATE TABLE IF NOT EXISTS reads (
  conversation_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  message_id INTEGER NOT NULL,
  read_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY(conversation_id, user_id),
  FOREIGN KEY(conversation_id, user_id) REFERENCES members(conversation_id, user_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS reactions (
  message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  emoji TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY(message_id, user_id, emoji)
);

CREATE TABLE IF NOT EXISTS webhooks (
  id INTEGER PRIMARY KEY,
  conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  token TEXT NOT NULL UNIQUE,
  created_by INTEGER NOT NULL REFERENCES users(id),
  active INTEGER NOT NULL DEFAULT 1,
  last_used_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY,
  actor_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL DEFAULT '',
  target_id TEXT NOT NULL DEFAULT '',
  meta TEXT NOT NULL DEFAULT '{}',
  ip TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_messages_conversation ON messages(conversation_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_messages_parent ON messages(parent_id, id ASC);
CREATE INDEX IF NOT EXISTS idx_messages_pinned ON messages(conversation_id, pinned) WHERE pinned = 1;
CREATE INDEX IF NOT EXISTS idx_members_user ON members(user_id, conversation_id);
CREATE INDEX IF NOT EXISTS idx_reactions_message ON reactions(message_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs(created_at DESC);
`);

// Safe additive migrations for existing v1 databases
function ensureColumn(table, column, definition) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all().map(c => c.name);
  if (!cols.includes(column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

ensureColumn('users', 'title', "TEXT NOT NULL DEFAULT ''");
ensureColumn('users', 'department', "TEXT NOT NULL DEFAULT ''");
ensureColumn('users', 'status', "TEXT NOT NULL DEFAULT 'online'");
ensureColumn('users', 'status_text', "TEXT NOT NULL DEFAULT ''");
ensureColumn('users', 'avatar_color', "TEXT NOT NULL DEFAULT '#635bff'");
ensureColumn('users', 'last_seen_at', 'TEXT');
ensureColumn('conversations', 'topic', "TEXT NOT NULL DEFAULT ''");
ensureColumn('conversations', 'description', "TEXT NOT NULL DEFAULT ''");
ensureColumn('conversations', 'is_private', 'INTEGER NOT NULL DEFAULT 1');
ensureColumn('conversations', 'archived', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('members', 'role', "TEXT NOT NULL DEFAULT 'member'");
ensureColumn('members', 'muted', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('messages', 'attachment_size', 'INTEGER');
ensureColumn('messages', 'parent_id', 'INTEGER');
ensureColumn('messages', 'pinned', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('messages', 'pinned_by', 'INTEGER');
ensureColumn('messages', 'pinned_at', 'TEXT');
ensureColumn('messages', 'webhook_name', 'TEXT');

// Full-text search index (FTS5)
db.exec(`
CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(
  body,
  attachment_name,
  content='messages',
  content_rowid='id'
);

CREATE TRIGGER IF NOT EXISTS messages_fts_ai AFTER INSERT ON messages BEGIN
  INSERT INTO messages_fts(rowid, body, attachment_name)
  VALUES (new.id, new.body, COALESCE(new.attachment_name, ''));
END;

CREATE TRIGGER IF NOT EXISTS messages_fts_ad AFTER DELETE ON messages BEGIN
  INSERT INTO messages_fts(messages_fts, rowid, body, attachment_name)
  VALUES ('delete', old.id, old.body, COALESCE(old.attachment_name, ''));
END;

CREATE TRIGGER IF NOT EXISTS messages_fts_au AFTER UPDATE ON messages BEGIN
  INSERT INTO messages_fts(messages_fts, rowid, body, attachment_name)
  VALUES ('delete', old.id, old.body, COALESCE(old.attachment_name, ''));
  INSERT INTO messages_fts(rowid, body, attachment_name)
  VALUES (new.id, CASE WHEN new.deleted_at IS NOT NULL THEN '' ELSE new.body END, COALESCE(new.attachment_name, ''));
END;
`);

const AVATAR_COLORS = ['#635bff', '#0ea5e9', '#10b981', '#f59e0b', '#ec4899', '#8b5cf6', '#ef4444', '#14b8a6'];
export const pickAvatarColor = seed => AVATAR_COLORS[Math.abs(Number(seed) || 0) % AVATAR_COLORS.length];

export function logAudit({ actorId = null, action, targetType = '', targetId = '', meta = {}, ip = '' }) {
  try {
    db.prepare(
      'INSERT INTO audit_logs(actor_id, action, target_type, target_id, meta, ip) VALUES(?,?,?,?,?,?)'
    ).run(actorId, action, targetType, String(targetId ?? ''), JSON.stringify(meta), ip);
  } catch (err) {
    console.error('Audit log error:', err.message);
  }
}

export async function seedAdmin() {
  const email = (process.env.ADMIN_EMAIL || 'admin@intrachat.local').toLowerCase();
  let adminUser = db.prepare('SELECT id FROM users WHERE email = ?').get(email);

  if (!adminUser) {
    const name = process.env.ADMIN_NAME || 'Administrator';
    const password = process.env.ADMIN_PASSWORD || 'ChangeMe123!';
    const hash = await bcrypt.hash(password, 12);
    const res = db
      .prepare(
        "INSERT INTO users(name, email, password_hash, role, title, department, avatar_color) VALUES(?,?,?,'admin','Workspace Admin','Operations','#635bff')"
      )
      .run(name, email, hash);
    adminUser = { id: Number(res.lastInsertRowid) };
    if (process.env.NODE_ENV !== 'production') {
      console.log(`Seeded admin: ${email} / ${password}`);
    }
  }

  // Seed default public channels on a fresh workspace
  const channelCount = db.prepare("SELECT COUNT(*) AS n FROM conversations WHERE kind = 'channel'").get().n;
  if (channelCount === 0) {
    const createDefaultChannels = db.transaction(() => {
      const general = db
        .prepare(
          "INSERT INTO conversations(kind, name, topic, description, is_private, created_by) VALUES('channel', 'general', 'Company-wide updates and collaboration', 'Default public channel for all workspace members.', 0, ?)"
        )
        .run(adminUser.id);
      const generalId = Number(general.lastInsertRowid);
      db.prepare("INSERT OR IGNORE INTO members(conversation_id, user_id, role) VALUES(?, ?, 'owner')").run(
        generalId,
        adminUser.id
      );
      db.prepare(
        'INSERT INTO messages(conversation_id, sender_id, body, pinned, pinned_by, pinned_at) VALUES(?, ?, ?, 1, ?, CURRENT_TIMESTAMP)'
      ).run(
        generalId,
        adminUser.id,
        'Welcome to **IntraChat v2**! Press `Ctrl+K` to jump anywhere, start threads on any message, react with emojis, or connect CI/CD webhooks from the Admin Console.',
        adminUser.id
      );

      const announcements = db
        .prepare(
          "INSERT INTO conversations(kind, name, topic, description, is_private, created_by) VALUES('channel', 'announcements', 'Official company news and releases', 'Broadcast important milestones, policies, and release notes.', 0, ?)"
        )
        .run(adminUser.id);
      const annId = Number(announcements.lastInsertRowid);
      db.prepare("INSERT OR IGNORE INTO members(conversation_id, user_id, role) VALUES(?, ?, 'owner')").run(
        annId,
        adminUser.id
      );
    });
    createDefaultChannels();
  }
}

export const isMember = (conversationId, userId) =>
  Boolean(db.prepare('SELECT 1 FROM members WHERE conversation_id = ? AND user_id = ?').get(conversationId, userId));

export function getReactionsMap(messageIds) {
  if (!messageIds.length) return new Map();
  const placeholders = messageIds.map(() => '?').join(',');
  const rows = db
    .prepare(
      `SELECT r.message_id AS messageId, r.emoji, r.user_id AS userId, u.name
       FROM reactions r
       JOIN users u ON u.id = r.user_id
       WHERE r.message_id IN (${placeholders})
       ORDER BY r.created_at ASC`
    )
    .all(...messageIds);

  const map = new Map();
  for (const row of rows) {
    if (!map.has(row.messageId)) map.set(row.messageId, []);
    const list = map.get(row.messageId);
    let entry = list.find(x => x.emoji === row.emoji);
    if (!entry) {
      entry = { emoji: row.emoji, count: 0, userIds: [], users: [] };
      list.push(entry);
    }
    entry.count += 1;
    entry.userIds.push(row.userId);
    entry.users.push(row.name);
  }
  return map;
}

export function hydrateMessages(rows) {
  if (!rows.length) return [];
  const ids = rows.map(r => r.id);
  const reactionsMap = getReactionsMap(ids);
  const placeholders = ids.map(() => '?').join(',');
  const replyRows = db
    .prepare(
      `SELECT parent_id AS parentId, COUNT(*) AS count, MAX(created_at) AS lastReplyAt
       FROM messages
       WHERE parent_id IN (${placeholders}) AND deleted_at IS NULL
       GROUP BY parent_id`
    )
    .all(...ids);
  const replyMap = new Map(replyRows.map(r => [r.parentId, { count: r.count, lastReplyAt: r.lastReplyAt }]));

  return rows.map(r => ({
    ...r,
    pinned: Boolean(r.pinned),
    reactions: reactionsMap.get(r.id) || [],
    replyCount: replyMap.get(r.id)?.count || 0,
    lastReplyAt: replyMap.get(r.id)?.lastReplyAt || null
  }));
}

export function messageView(id) {
  const row = db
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
      WHERE m.id = ?`
    )
    .get(id);
  if (!row) return null;
  return hydrateMessages([row])[0];
}
