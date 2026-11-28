import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Isolate test database & uploads in a temporary directory
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'intrachat-test-'));
process.env.DATA_DIR = tmpDir;
process.env.UPLOAD_DIR = path.join(tmpDir, 'uploads');
process.env.NODE_ENV = 'test';
process.env.NO_LISTEN = '1';
process.env.JWT_SECRET = 'test-secret-at-least-32-characters-long-12345';
process.env.ADMIN_EMAIL = 'admin@test.local';
process.env.ADMIN_PASSWORD = 'AdminPassword123!';

const { server } = await import('../src/server.js');
const { db } = await import('../src/db.js');

let baseUrl = '';
let adminCookie = '';
let memberCookie = '';
let memberId = 0;
let generalChannelId = 0;

function extractCookie(res) {
  const raw = res.headers.get('set-cookie');
  return raw ? raw.split(';')[0] : '';
}

async function req(method, urlPath, { body, cookie } = {}) {
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(cookie ? { Cookie: cookie } : {})
    },
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  return { status: res.status, headers: res.headers, json };
}

test.before(async () => {
  await new Promise(resolve => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      baseUrl = `http://127.0.0.1:${port}`;
      resolve();
    });
  });
});

test.after(async () => {
  await new Promise(resolve => server.close(resolve));
  db.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('GET /health returns v2.0 ok payload', async () => {
  const res = await req('GET', '/health');
  assert.equal(res.status, 200);
  assert.equal(res.json.status, 'ok');
  assert.equal(res.json.version, '2.0.0');
});

test('Admin login, /api/me, and default seeded public channels', async () => {
  const login = await req('POST', '/api/auth/login', {
    body: { email: 'admin@test.local', password: 'AdminPassword123!' }
  });
  assert.equal(login.status, 200);
  assert.equal(login.json.user.role, 'admin');
  adminCookie = extractCookie(login);
  assert.ok(adminCookie.startsWith('session='));

  const me = await req('GET', '/api/me', { cookie: adminCookie });
  assert.equal(me.status, 200);
  assert.equal(me.json.email, 'admin@test.local');

  const convs = await req('GET', '/api/conversations', { cookie: adminCookie });
  assert.equal(convs.status, 200);
  const general = convs.json.find(c => c.name === 'general');
  assert.ok(general, 'Expected #general channel to be seeded');
  generalChannelId = general.id;
});

test('Admin creates member, RBAC blocks member from admin endpoints, profile updates work', async () => {
  const create = await req('POST', '/api/users', {
    cookie: adminCookie,
    body: {
      name: 'Alex Rivera',
      email: 'alex@test.local',
      password: 'MemberPassword123!',
      role: 'member',
      title: 'Staff Engineer',
      department: 'Platform'
    }
  });
  assert.equal(create.status, 201);
  memberId = create.json.id;

  const login = await req('POST', '/api/auth/login', {
    body: { email: 'alex@test.local', password: 'MemberPassword123!' }
  });
  assert.equal(login.status, 200);
  memberCookie = extractCookie(login);

  // RBAC check
  const forbidden = await req('GET', '/api/admin/stats', { cookie: memberCookie });
  assert.equal(forbidden.status, 403);

  // Member profile update
  const patch = await req('PATCH', '/api/me', {
    cookie: memberCookie,
    body: { status: 'busy', statusText: 'Shipping v2.0' }
  });
  assert.equal(patch.status, 200);
  assert.equal(patch.json.status, 'busy');
  assert.equal(patch.json.statusText, 'Shipping v2.0');
});

test('Channels, discovery, DMs with duplicate prevention, and webhooks', async () => {
  const ch = await req('POST', '/api/conversations', {
    cookie: adminCookie,
    body: { kind: 'channel', name: 'Product Launch', topic: 'GTM planning', isPrivate: false }
  });
  assert.equal(ch.status, 201);
  assert.equal(ch.json.name, 'product-launch');

  const discover = await req('GET', '/api/channels/discover', { cookie: memberCookie });
  assert.equal(discover.status, 200);
  assert.ok(discover.json.some(c => c.name === 'product-launch'));

  const join = await req('POST', `/api/conversations/${ch.json.id}/join`, { cookie: memberCookie });
  assert.equal(join.status, 204);

  // DM duplicate prevention
  const dm1 = await req('POST', '/api/conversations', {
    cookie: adminCookie,
    body: { kind: 'direct', memberIds: [memberId] }
  });
  const dm2 = await req('POST', '/api/conversations', {
    cookie: adminCookie,
    body: { kind: 'direct', memberIds: [memberId] }
  });
  assert.equal(dm1.json.id, dm2.json.id);

  // Incoming webhook creation & execution
  const hook = await req('POST', '/api/webhooks', {
    cookie: adminCookie,
    body: { name: 'CI Bot', conversationId: generalChannelId }
  });
  assert.equal(hook.status, 201);
  assert.ok(hook.json.token);

  const postHook = await req('POST', `/api/webhooks/${hook.json.token}`, {
    body: { text: 'Release v2.0.0 deployed to production 🚀' }
  });
  assert.equal(postHook.status, 201);
  assert.equal(postHook.json.ok, true);
});

test('Message reactions, pinning, FTS5 search, edit, and delete', async () => {
  // Fetch messages in #general (contains seeded welcome + webhook message)
  const msgsRes = await req('GET', `/api/conversations/${generalChannelId}/messages`, { cookie: adminCookie });
  assert.equal(msgsRes.status, 200);
  const welcome = msgsRes.json.messages[0];
  assert.ok(welcome);

  // Toggle reaction
  const react = await req('POST', `/api/messages/${welcome.id}/reactions`, {
    cookie: memberCookie,
    body: { emoji: '🚀' }
  });
  assert.equal(react.status, 200);
  assert.equal(react.json.reactions[0].emoji, '🚀');
  assert.equal(react.json.reactions[0].count, 1);

  // Edit own message (admin owns welcome)
  const edited = await req('PATCH', `/api/messages/${welcome.id}`, {
    cookie: adminCookie,
    body: { body: 'Updated IntraChat v2 welcome announcement with quantumsearchkeyword!' }
  });
  assert.equal(edited.status, 200);
  assert.ok(edited.json.editedAt);

  // FTS5 search finds updated text
  const search = await req('GET', '/api/search?q=quantumsearchkeyword', { cookie: memberCookie });
  assert.equal(search.status, 200);
  assert.equal(search.json.length, 1);
  assert.equal(search.json[0].id, welcome.id);

  // Pin toggle & pins endpoint
  const pinsBefore = await req('GET', `/api/conversations/${generalChannelId}/pins`, { cookie: memberCookie });
  assert.equal(pinsBefore.status, 200);
  assert.ok(pinsBefore.json.some(p => p.id === welcome.id));

  // Soft delete
  const del = await req('DELETE', `/api/messages/${welcome.id}`, { cookie: adminCookie });
  assert.equal(del.status, 200);
  assert.ok(del.json.deletedAt);
});

test('Admin analytics, audit logs, and compliance JSON export', async () => {
  const stats = await req('GET', '/api/admin/stats', { cookie: adminCookie });
  assert.equal(stats.status, 200);
  assert.ok(stats.json.totalUsers >= 2);
  assert.ok(stats.json.totalChannels >= 3);

  const logs = await req('GET', '/api/admin/audit-logs', { cookie: adminCookie });
  assert.equal(logs.status, 200);
  assert.ok(logs.json.some(l => l.action === 'auth.login'));
  assert.ok(logs.json.some(l => l.action === 'webhook.create'));

  const exp = await req('GET', '/api/admin/export', { cookie: adminCookie });
  assert.equal(exp.status, 200);
  assert.equal(exp.json.version, '2.0.0');
  assert.ok(Array.isArray(exp.json.users));
  assert.ok(!exp.json.users[0].password_hash, 'Export must never contain password hashes');
});
