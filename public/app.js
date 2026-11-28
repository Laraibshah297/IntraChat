const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];

const api = async (url, options = {}) => {
  const isForm = options.body instanceof FormData;
  const r = await fetch(url, {
    credentials: 'same-origin',
    ...options,
    headers: { ...(isForm ? {} : { 'Content-Type': 'application/json' }), ...options.headers }
  });
  if (r.status === 204) return null;
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || 'Request failed');
  return data;
};

const QUICK_EMOJIS = ['👍', '❤️', '🎉', '🚀', '👀', '✅', '🔥', '😄', '👏', '💡', '🙏', '⚡', '🎯', '📌', '🤝', '💯'];

const state = {
  me: null,
  workspaceName: 'IntraChat Workspace',
  users: [],
  onlineUsers: new Set(),
  conversations: [],
  active: null,
  messages: [],
  reads: [],
  activeThreadId: null,
  drawerMode: null, // 'thread' | 'pins' | 'members' | null
  socket: null,
  typingTimer: null,
  searchTimer: null,
  notificationsEnabled: localStorage.getItem('intrachat_notif') === '1'
};

// ─── Utilities ────────────────────────────────────────────────────────────────
const initials = n =>
  (n || '?')
    .replace(/^#/, '')
    .split(/\s+/)
    .slice(0, 2)
    .map(x => x[0] || '')
    .join('')
    .toUpperCase();

const esc = s =>
  String(s ?? '').replace(/[&<>'"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[c]));

const parseUtc = s => (s ? new Date(s.includes('T') ? s : s.replace(' ', 'T') + 'Z') : null);
const fmtTime = s => (s ? new Intl.DateTimeFormat([], { hour: '2-digit', minute: '2-digit' }).format(parseUtc(s)) : '');
const fmtDate = s =>
  s ? new Intl.DateTimeFormat([], { weekday: 'short', month: 'short', day: 'numeric' }).format(parseUtc(s)) : '';
const fmtBytes = b => {
  if (!b) return '';
  if (b < 1024) return `${b} B`;
  if (b < 1048576) return `${(b / 1024).toFixed(1)} KB`;
  return `${(b / 1048576).toFixed(1)} MB`;
};

function renderMarkdown(raw) {
  let html = esc(raw);
  // Fenced code blocks
  html = html.replace(/```([\s\S]*?)```/g, (_m, code) => `<pre><code>${code.trim()}</code></pre>`);
  // Inline code
  html = html.replace(/`([^`\n]+)`/g, '<code>$1</code>');
  // Bold & italic
  html = html.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
  html = html.replace(/\*([^*\n]+)\*/g, '<em>$1</em>');
  // Links
  html = html.replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener noreferrer">$1</a>');
  // @mentions
  html = html.replace(/(^|\s)(@[a-zA-Z0-9._-]+)/g, '$1<span class="mention">$2</span>');
  return html.replace(/\n/g, '<br>');
}

function toast(message) {
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = message;
  $('#toastStack').appendChild(el);
  setTimeout(() => el.remove(), 3200);
}

// ─── Theme & Notifications ────────────────────────────────────────────────────
function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  localStorage.setItem('intrachat_theme', theme);
}
applyTheme(localStorage.getItem('intrachat_theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));

$('#themeToggleBtn').onclick = () => {
  applyTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
};

function updateNotifBtn() {
  $('#notifToggleBtn').classList.toggle('active', state.notificationsEnabled);
  $('#notifToggleBtn').title = state.notificationsEnabled ? 'Desktop notifications: ON' : 'Desktop notifications: OFF';
}
updateNotifBtn();

$('#notifToggleBtn').onclick = async () => {
  if (!('Notification' in window)) return toast('Browser notifications are not supported');
  if (!state.notificationsEnabled) {
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') return toast('Notification permission denied');
    state.notificationsEnabled = true;
    localStorage.setItem('intrachat_notif', '1');
    toast('Desktop notifications enabled');
  } else {
    state.notificationsEnabled = false;
    localStorage.setItem('intrachat_notif', '0');
    toast('Desktop notifications muted');
  }
  updateNotifBtn();
};

function updateDocumentTitle() {
  const totalUnread = state.conversations.reduce((sum, c) => sum + (c.muted ? 0 : c.unread || 0), 0);
  document.title = totalUnread > 0 ? `(${totalUnread}) ${state.workspaceName}` : state.workspaceName;
}

// ─── Boot & Auth ──────────────────────────────────────────────────────────────
async function boot() {
  try {
    const me = await api('/api/me');
    state.me = me;
    state.workspaceName = me.workspaceName || 'IntraChat Workspace';
    $('#loginView').classList.add('hidden');
    $('#appView').classList.remove('hidden');
    $('#workspaceLabel').textContent = state.workspaceName.toUpperCase();
    renderMyAvatar();
    $('#adminRailBtn').classList.toggle('hidden', me.role !== 'admin');
    await Promise.all([loadUsers(), loadConversations()]);
    connectSocket();
    if (!state.active && state.conversations.length) {
      openChat(state.conversations[0].id);
    }
  } catch {
    // Stay on login view
  }
}

function renderMyAvatar() {
  const av = $('#myAvatar');
  av.textContent = initials(state.me.name);
  av.style.background = state.me.avatarColor || '#635bff';
  av.classList.add('solid');
  $('#myStatusDot').className = `status-dot ${state.me.status || 'online'}`;
}

$('#loginForm').addEventListener('submit', async e => {
  e.preventDefault();
  $('#loginError').textContent = '';
  const f = new FormData(e.currentTarget);
  try {
    await api('/api/auth/login', { method: 'POST', body: JSON.stringify(Object.fromEntries(f)) });
    await boot();
  } catch (err) {
    $('#loginError').textContent = err.message;
  }
});

$('#logoutBtn').onclick = async () => {
  await api('/api/auth/logout', { method: 'POST' });
  location.reload();
};

// ─── Users & Conversations ────────────────────────────────────────────────────
async function loadUsers() {
  state.users = await api('/api/users');
  for (const u of state.users) {
    if (u.online) state.onlineUsers.add(u.id);
  }
  renderPeoplePicker();
}

function renderPeoplePicker() {
  $('#peopleList').innerHTML = state.users
    .filter(u => u.id !== state.me.id)
    .map(
      u => `<label class="person">
        <input type="checkbox" value="${u.id}">
        <div class="avatar sm solid" style="background:${esc(u.avatarColor)}">${esc(initials(u.name))}</div>
        <span>${esc(u.name)}<br><small class="muted">${esc(u.title || u.email)}</small></span>
      </label>`
    )
    .join('');
}

async function loadConversations() {
  state.conversations = await api('/api/conversations');
  if (state.active) {
    const refreshed = state.conversations.find(c => c.id === state.active.id);
    if (refreshed) state.active = refreshed;
  }
  renderConversations();
  updateDocumentTitle();
}

function renderConversations() {
  const q = $('#sidebarFilter').value.trim().toLowerCase();
  const filtered = state.conversations.filter(c => c.name.toLowerCase().includes(q));
  const channels = filtered.filter(c => c.kind === 'channel');
  const dms = filtered.filter(c => c.kind === 'direct');
  const groups = filtered.filter(c => c.kind === 'group');

  const renderGroup = (title, items) => {
    if (!items.length) return '';
    return `<div class="section-label">${title}</div>` + items.map(convItemHtml).join('');
  };

  $('#conversationList').innerHTML =
    renderGroup('Channels', channels) + renderGroup('Direct Messages', dms) + renderGroup('Groups', groups) ||
    `<p class="muted" style="padding:16px;font-size:13px">No matching conversations</p>`;

  $$('.conversation').forEach(el => {
    el.onclick = () => openChat(Number(el.dataset.id));
  });
}

function convItemHtml(c) {
  const isActive = state.active?.id === c.id ? 'active' : '';
  const prefix = c.kind === 'channel' ? (c.isPrivate ? '🔒 ' : '# ') : '';
  const avatarText = c.kind === 'channel' ? (c.isPrivate ? '🔒' : '#') : initials(c.name);
  const dot =
    c.kind === 'direct'
      ? `<span class="status-dot ${state.onlineUsers.has(c.otherUserId) ? 'online' : ''}"></span>`
      : '';
  const avatarStyle = c.kind === 'direct' ? `style="background:${esc(c.avatarColor)}"` : '';
  const solidClass = c.kind === 'direct' ? 'solid' : '';
  return `<article class="conversation ${isActive}" data-id="${c.id}">
    <div class="avatar ${solidClass}" ${avatarStyle}>${esc(avatarText)}${dot}</div>
    <div style="min-width:0">
      <h4>${prefix}${esc(c.name)} ${c.muted ? '<span class="muted-icon">🔕</span>' : ''}</h4>
      <p>${esc(c.lastMessage || c.topic || 'No messages yet')}</p>
    </div>
    <div class="conv-meta">
      <time>${fmtTime(c.lastAt)}</time>
      ${c.unread ? `<span class="badge">${c.unread}</span>` : ''}
    </div>
  </article>`;
}

$('#sidebarFilter').oninput = renderConversations;

// ─── Active Conversation & Messages ───────────────────────────────────────────
async function openChat(id) {
  state.active = state.conversations.find(c => c.id === id) || { id, name: 'Conversation', kind: 'group' };
  state.socket?.emit('conversation:join', id);
  closeDrawer();
  renderConversations();

  $('#emptyState').classList.add('hidden');
  $('#chatPane').classList.remove('hidden');
  $('#chatSection').classList.add('open');

  renderChatHeader();
  const res = await api(`/api/conversations/${id}/messages`);
  state.messages = res.messages || [];
  state.reads = res.reads || [];
  renderMessageList();
  scrollDown();

  await api(`/api/conversations/${id}/read`, { method: 'POST' }).catch(() => {});
  const c = state.conversations.find(x => x.id === id);
  if (c) c.unread = 0;
  renderConversations();
  updateDocumentTitle();
}

function renderChatHeader() {
  const c = state.active;
  if (!c) return;
  const prefix = c.kind === 'channel' ? (c.isPrivate ? '🔒 ' : '#') : '';
  $('#chatTitle').textContent = `${prefix}${c.name}`;
  const av = $('#chatAvatar');
  av.textContent = c.kind === 'channel' ? (c.isPrivate ? '🔒' : '#') : initials(c.name);
  av.style.background = c.kind === 'direct' ? c.avatarColor || '#635bff' : '';
  av.classList.toggle('solid', c.kind === 'direct');

  const badge = $('#chatKindBadge');
  badge.textContent = c.kind === 'channel' ? (c.isPrivate ? 'Private' : 'Public') : c.kind === 'group' ? 'Group' : 'Direct';
  badge.classList.remove('hidden');

  if (c.kind === 'direct') {
    const u = state.users.find(x => x.id === c.otherUserId);
    const onlineTxt = state.onlineUsers.has(c.otherUserId) ? 'Online' : 'Offline';
    $('#chatStatus').textContent = u?.statusText ? `${onlineTxt} · ${u.statusText}` : onlineTxt;
  } else {
    $('#chatStatus').textContent = c.topic || `${c.memberCount || 1} members`;
  }

  $('#muteBtn').textContent = c.muted ? '🔕' : '🔔';
  $('#muteBtn').classList.toggle('active', Boolean(c.muted));
  $('#channelSettingsBtn').classList.toggle('hidden', c.kind === 'direct');
}

$('#mobileBackBtn').onclick = () => $('#chatSection').classList.remove('open');

function renderMessageList() {
  const container = $('#messageList');
  container.innerHTML = '';
  let lastDay = '';
  for (const m of state.messages) {
    const day = fmtDate(m.createdAt);
    if (day && day !== lastDay) {
      const div = document.createElement('div');
      div.className = 'date-divider';
      div.textContent = day;
      container.appendChild(div);
      lastDay = day;
    }
    container.appendChild(buildMessageEl(m));
  }
}

function buildMessageEl(m, inThread = false) {
  const isMine = m.senderId === state.me.id;
  const canDelete = isMine || state.me.role === 'admin';
  const el = document.createElement('article');
  el.className = `message ${isMine ? 'mine' : ''} ${m.pinned ? 'pinned-msg' : ''}`;
  el.dataset.id = m.id;

  const metaRow = `<div class="message-meta-row">
    ${isMine ? '' : `<span class="sender">${esc(m.sender)}</span>`}
    ${m.webhookName ? '<span class="bot-tag">WEBHOOK</span>' : ''}
    ${m.pinned ? '<span class="pin-tag">📌 Pinned</span>' : ''}
  </div>`;

  let attachHtml = '';
  if (m.attachmentUrl && !m.deletedAt) {
    if (m.attachmentType?.startsWith('image/')) {
      attachHtml = `<img class="inline-img" src="${m.attachmentUrl}?inline=1" alt="${esc(m.attachmentName)}" data-full="${m.attachmentUrl}">`;
    } else {
      attachHtml = `<a class="attachment-card" href="${m.attachmentUrl}" download>
        <span>📎</span><span>${esc(m.attachmentName)}</span>
        <small>${fmtBytes(m.attachmentSize)}</small>
      </a>`;
    }
  }

  const bodyHtml = m.deletedAt
    ? '<div class="bubble deleted">This message was deleted</div>'
    : `<div class="bubble">${m.body ? renderMarkdown(m.body) : ''}${attachHtml}</div>`;

  const actionsHtml = m.deletedAt
    ? ''
    : `<div class="msg-actions">
        ${['👍', '❤️', '🎉', '🚀'].map(e => `<button class="msg-act-btn" data-react="${e}" title="React ${e}">${e}</button>`).join('')}
        ${inThread ? '' : '<button class="msg-act-btn" data-act="thread" title="Reply in thread">💬</button>'}
        ${inThread ? '' : `<button class="msg-act-btn" data-act="pin" title="${m.pinned ? 'Unpin' : 'Pin'}">📌</button>`}
        ${isMine ? '<button class="msg-act-btn" data-act="edit" title="Edit">✏️</button>' : ''}
        ${canDelete ? '<button class="msg-act-btn" data-act="delete" title="Delete">🗑️</button>' : ''}
      </div>`;

  const reactionsHtml = (m.reactions || []).length
    ? `<div class="reactions-row">${m.reactions
        .map(
          r => `<button class="reaction-pill ${r.userIds.includes(state.me.id) ? 'active' : ''}" data-react="${esc(r.emoji)}" title="${esc(r.users.join(', '))}">${esc(r.emoji)} <span>${r.count}</span></button>`
        )
        .join('')}</div>`
    : '';

  const threadBtnHtml =
    !inThread && m.replyCount > 0
      ? `<button class="thread-btn" data-act="thread">↳ ${m.replyCount} ${m.replyCount === 1 ? 'reply' : 'replies'}</button>`
      : '';

  const seenCount = isMine
    ? state.reads.filter(r => r.userId !== state.me.id && r.messageId >= m.id).length
    : 0;

  const footHtml = `<div class="msg-foot">
    <span>${fmtTime(m.createdAt)}</span>
    ${m.editedAt && !m.deletedAt ? '<span>(edited)</span>' : ''}
    ${seenCount > 0 && !inThread ? `<span class="seen-badge">✓✓ Seen${seenCount > 1 ? ` by ${seenCount}` : ''}</span>` : ''}
  </div>`;

  el.innerHTML = `${metaRow}<div class="bubble-wrap">${bodyHtml}${actionsHtml}</div>${reactionsHtml}${threadBtnHtml}${footHtml}`;

  // Wire message actions
  el.querySelectorAll('[data-react]').forEach(btn => {
    btn.onclick = () => toggleReaction(m.id, btn.dataset.react);
  });
  el.querySelectorAll('[data-act="thread"]').forEach(btn => {
    btn.onclick = () => openThread(m.id);
  });
  el.querySelector('[data-act="pin"]')?.addEventListener('click', () => togglePin(m.id));
  el.querySelector('[data-act="edit"]')?.addEventListener('click', () => editMessage(m));
  el.querySelector('[data-act="delete"]')?.addEventListener('click', () => deleteMessage(m.id));
  el.querySelector('.inline-img')?.addEventListener('click', () => {
    $('#lightboxImg').src = `${m.attachmentUrl}?inline=1`;
    $('#lightboxCaption').textContent = m.attachmentName || 'Image';
    $('#lightboxDownload').href = m.attachmentUrl;
    $('#lightboxDialog').showModal();
  });

  return el;
}

const scrollDown = () => {
  const el = $('#messageList');
  el.scrollTop = el.scrollHeight;
};

async function toggleReaction(messageId, emoji) {
  try {
    await api(`/api/messages/${messageId}/reactions`, { method: 'POST', body: JSON.stringify({ emoji }) });
  } catch (err) {
    toast(err.message);
  }
}

async function togglePin(messageId) {
  try {
    const updated = await api(`/api/messages/${messageId}/pin`, { method: 'POST' });
    toast(updated.pinned ? 'Message pinned' : 'Message unpinned');
  } catch (err) {
    toast(err.message);
  }
}

async function editMessage(m) {
  const next = prompt('Edit message:', m.body);
  if (next === null || !next.trim() || next.trim() === m.body) return;
  try {
    await api(`/api/messages/${m.id}`, { method: 'PATCH', body: JSON.stringify({ body: next.trim() }) });
  } catch (err) {
    toast(err.message);
  }
}

async function deleteMessage(messageId) {
  if (!confirm('Delete this message?')) return;
  try {
    await api(`/api/messages/${messageId}`, { method: 'DELETE' });
  } catch (err) {
    toast(err.message);
  }
}

// ─── Composer, Drag & Drop, Mentions & Emoji Picker ───────────────────────────
const msgInput = $('#messageInput');

msgInput.addEventListener('keydown', e => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    $('#composer').requestSubmit();
  }
});

msgInput.addEventListener('input', () => {
  msgInput.style.height = 'auto';
  msgInput.style.height = `${Math.min(msgInput.scrollHeight, 130)}px`;

  if (state.active) {
    state.socket?.emit('typing', { conversationId: state.active.id, active: true });
    clearTimeout(state.typingTimer);
    state.typingTimer = setTimeout(
      () => state.socket?.emit('typing', { conversationId: state.active.id, active: false }),
      1000
    );
  }

  // @mention autocomplete
  const match = msgInput.value.slice(0, msgInput.selectionStart).match(/@([a-zA-Z0-9._-]*)$/);
  const popup = $('#mentionPopup');
  if (match) {
    const q = match[1].toLowerCase();
    const hits = state.users.filter(u => u.name.toLowerCase().includes(q)).slice(0, 6);
    if (hits.length) {
      popup.innerHTML = hits
        .map(
          u => `<div class="mention-item" data-name="${esc(u.name.replace(/\s+/g, '.').toLowerCase())}">
            <div class="avatar sm solid" style="background:${esc(u.avatarColor)}">${esc(initials(u.name))}</div>
            <span>${esc(u.name)}</span>
          </div>`
        )
        .join('');
      popup.classList.remove('hidden');
      popup.querySelectorAll('.mention-item').forEach(item => {
        item.onclick = () => {
          const before = msgInput.value.slice(0, msgInput.selectionStart).replace(/@[a-zA-Z0-9._-]*$/, `@${item.dataset.name} `);
          const after = msgInput.value.slice(msgInput.selectionStart);
          msgInput.value = before + after;
          popup.classList.add('hidden');
          msgInput.focus();
        };
      });
      return;
    }
  }
  popup.classList.add('hidden');
});

$('#composer').onsubmit = async e => {
  e.preventDefault();
  const body = msgInput.value.trim();
  if (!body || !state.active) return;
  msgInput.value = '';
  msgInput.style.height = 'auto';
  $('#mentionPopup').classList.add('hidden');
  if (state.socket?.connected) {
    state.socket.emit('message:send', { conversationId: state.active.id, body }, r => {
      if (r?.error) toast(r.error);
    });
    state.socket.emit('typing', { conversationId: state.active.id, active: false });
  } else {
    try {
      const msg = await api(`/api/conversations/${state.active.id}/messages`, {
        method: 'POST',
        body: JSON.stringify({ body })
      });
      if (!state.messages.some(x => x.id === msg.id)) {
        state.messages.push(msg);
        $('#messageList').appendChild(buildMessageEl(msg));
        scrollDown();
      }
      loadConversations();
    } catch (err) {
      toast(err.message);
    }
  }
};

// Emoji picker
$('#emojiPicker').innerHTML = QUICK_EMOJIS.map(e => `<button type="button">${e}</button>`).join('');
$('#emojiPicker').onclick = e => {
  if (e.target.tagName === 'BUTTON') {
    msgInput.value += e.target.textContent;
    msgInput.focus();
    $('#emojiPicker').classList.add('hidden');
  }
};
$('#emojiBtn').onclick = () => $('#emojiPicker').classList.toggle('hidden');

// File upload helper (picker + drag/drop + clipboard paste)
async function uploadFile(file, parentId = null) {
  if (!file || !state.active) return;
  const form = new FormData();
  form.append('file', file);
  form.append('body', msgInput.value.trim());
  if (parentId) form.append('parentId', String(parentId));
  try {
    await api(`/api/conversations/${state.active.id}/attachments`, { method: 'POST', body: form });
    msgInput.value = '';
    toast(`Uploaded ${file.name}`);
  } catch (err) {
    toast(err.message);
  }
}

$('#fileInput').onchange = e => {
  uploadFile(e.target.files[0]);
  e.target.value = '';
};

const chatPane = $('#chatPane');
chatPane.addEventListener('dragover', e => {
  e.preventDefault();
  $('#dropOverlay').classList.remove('hidden');
});
chatPane.addEventListener('dragleave', e => {
  if (e.target === chatPane || e.target === $('#dropOverlay')) $('#dropOverlay').classList.add('hidden');
});
chatPane.addEventListener('drop', e => {
  e.preventDefault();
  $('#dropOverlay').classList.add('hidden');
  const file = e.dataTransfer?.files?.[0];
  if (file) uploadFile(file);
});

msgInput.addEventListener('paste', e => {
  const file = [...(e.clipboardData?.files || [])][0];
  if (file) {
    e.preventDefault();
    uploadFile(file);
  }
});

// ─── Right Contextual Drawer (Threads / Pins / Members) ───────────────────────
function closeDrawer() {
  state.drawerMode = null;
  state.activeThreadId = null;
  $('#rightDrawer').classList.add('hidden');
  $('#threadComposer').classList.add('hidden');
}
$('#closeDrawerBtn').onclick = closeDrawer;

async function openThread(messageId) {
  state.drawerMode = 'thread';
  state.activeThreadId = messageId;
  $('#drawerEyebrow').textContent = 'THREAD';
  $('#drawerTitle').textContent = 'Replies';
  $('#rightDrawer').classList.remove('hidden');
  $('#threadComposer').classList.remove('hidden');

  const data = await api(`/api/messages/${messageId}/thread`);
  const body = $('#drawerBody');
  body.innerHTML = '';
  const parentWrap = document.createElement('div');
  parentWrap.className = 'drawer-card';
  parentWrap.appendChild(buildMessageEl(data.parent, true));
  body.appendChild(parentWrap);

  const divider = document.createElement('div');
  divider.className = 'date-divider';
  divider.textContent = `${data.replies.length} ${data.replies.length === 1 ? 'reply' : 'replies'}`;
  body.appendChild(divider);

  for (const r of data.replies) {
    body.appendChild(buildMessageEl(r, true));
  }
  body.scrollTop = body.scrollHeight;
}

$('#threadComposer').onsubmit = async e => {
  e.preventDefault();
  const input = $('#threadInput');
  const body = input.value.trim();
  if (!body || !state.active || !state.activeThreadId) return;
  input.value = '';
  if (state.socket?.connected) {
    state.socket.emit(
      'message:send',
      { conversationId: state.active.id, body, parentId: state.activeThreadId },
      r => {
        if (r?.error) toast(r.error);
      }
    );
  } else {
    try {
      await api(`/api/conversations/${state.active.id}/messages`, {
        method: 'POST',
        body: JSON.stringify({ body, parentId: state.activeThreadId })
      });
      await openThread(state.activeThreadId);
    } catch (err) {
      toast(err.message);
    }
  }
};

$('#pinsBtn').onclick = async () => {
  if (!state.active) return;
  if (state.drawerMode === 'pins') return closeDrawer();
  state.drawerMode = 'pins';
  $('#drawerEyebrow').textContent = 'CONVERSATION';
  $('#drawerTitle').textContent = 'Pinned Messages';
  $('#threadComposer').classList.add('hidden');
  $('#rightDrawer').classList.remove('hidden');

  const pins = await api(`/api/conversations/${state.active.id}/pins`);
  const body = $('#drawerBody');
  body.innerHTML = pins.length
    ? ''
    : '<p class="muted" style="font-size:13px">No pinned messages yet. Hover any message and click 📌 to pin it.</p>';
  for (const p of pins) {
    const card = document.createElement('div');
    card.className = 'drawer-card';
    card.innerHTML = `<strong>${esc(p.sender)}</strong> <small class="muted">${fmtDate(p.createdAt)} ${fmtTime(p.createdAt)}</small>
      <div style="margin-top:6px">${renderMarkdown(p.body)}</div>`;
    body.appendChild(card);
  }
};

$('#membersBtn').onclick = async () => {
  if (!state.active) return;
  if (state.drawerMode === 'members') return closeDrawer();
  state.drawerMode = 'members';
  $('#drawerEyebrow').textContent = 'DIRECTORY';
  $('#drawerTitle').textContent = 'Members';
  $('#threadComposer').classList.add('hidden');
  $('#rightDrawer').classList.remove('hidden');

  const members = await api(`/api/conversations/${state.active.id}/members`);
  const body = $('#drawerBody');
  const memberIds = new Set(members.map(m => m.id));
  const addable = state.users.filter(u => !memberIds.has(u.id));

  body.innerHTML =
    (state.active.kind !== 'direct' && addable.length
      ? `<div class="drawer-card">
          <div style="display:flex;gap:6px">
            <select id="addMemberSelect" style="flex:1;padding:7px">
              ${addable.map(u => `<option value="${u.id}">${esc(u.name)}</option>`).join('')}
            </select>
            <button id="addMemberConfirmBtn" class="primary sm" type="button">Add</button>
          </div>
        </div>`
      : '') +
    members
      .map(
        m => `<div class="drawer-card" style="display:flex;align-items:center;gap:10px">
          <div class="avatar sm solid" style="background:${esc(m.avatarColor)}">
            ${esc(initials(m.name))}
            <span class="status-dot ${m.online ? m.status || 'online' : ''}"></span>
          </div>
          <div style="min-width:0;flex:1">
            <strong>${esc(m.name)}</strong> ${m.channelRole === 'owner' ? '<span class="pill">Owner</span>' : ''}
            <div class="muted" style="font-size:12px">${esc(m.title || m.email)}</div>
          </div>
        </div>`
      )
      .join('');

  $('#addMemberConfirmBtn')?.addEventListener('click', async () => {
    const uid = Number($('#addMemberSelect').value);
    await api(`/api/conversations/${state.active.id}/members`, {
      method: 'POST',
      body: JSON.stringify({ userIds: [uid] })
    });
    toast('Member added');
    state.drawerMode = null;
    $('#membersBtn').click();
  });
};

$('#muteBtn').onclick = async () => {
  if (!state.active) return;
  const nextMuted = !state.active.muted;
  await api(`/api/conversations/${state.active.id}`, { method: 'PATCH', body: JSON.stringify({ muted: nextMuted }) });
  state.active.muted = nextMuted;
  renderChatHeader();
  renderConversations();
  toast(nextMuted ? 'Conversation muted' : 'Conversation unmuted');
};

// ─── Channel Settings ─────────────────────────────────────────────────────────
$('#channelSettingsBtn').onclick = () => {
  if (!state.active) return;
  $('#editChannelName').value = state.active.name || '';
  $('#editChannelTopic').value = state.active.topic || '';
  $('#editChannelDesc').value = state.active.description || '';
  $('#channelSettingsError').textContent = '';
  $('#channelSettingsDialog').showModal();
};

$('#saveChannelBtn').onclick = async e => {
  e.preventDefault();
  $('#channelSettingsError').textContent = '';
  try {
    await api(`/api/conversations/${state.active.id}`, {
      method: 'PATCH',
      body: JSON.stringify({
        name: $('#editChannelName').value,
        topic: $('#editChannelTopic').value,
        description: $('#editChannelDesc').value
      })
    });
    $('#channelSettingsDialog').close();
    await loadConversations();
    renderChatHeader();
    toast('Channel updated');
  } catch (err) {
    $('#channelSettingsError').textContent = err.message;
  }
};

$('#leaveChannelBtn').onclick = async () => {
  if (!confirm(`Leave ${state.active.name}?`)) return;
  await api(`/api/conversations/${state.active.id}/leave`, { method: 'POST' });
  $('#channelSettingsDialog').close();
  state.active = null;
  $('#chatPane').classList.add('hidden');
  $('#emptyState').classList.remove('hidden');
  await loadConversations();
  toast('Left conversation');
};

// ─── Command Palette & Full-Text Search (Ctrl+K) ──────────────────────────────
function openCmdPalette(prefill = '') {
  $('#cmdInput').value = prefill;
  $('#cmdDialog').showModal();
  $('#cmdInput').focus();
  runCmdSearch();
}
$('#cmdPaletteTrigger').onclick = () => openCmdPalette();
$('#searchRailBtn').onclick = () => openCmdPalette();
$('#chatSearchBtn').onclick = () => openCmdPalette();
$('#closeCmdBtn').onclick = () => $('#cmdDialog').close();

document.addEventListener('keydown', e => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    if (state.me) openCmdPalette();
  }
});

$('#cmdInput').oninput = () => {
  clearTimeout(state.searchTimer);
  state.searchTimer = setTimeout(runCmdSearch, 180);
};

async function runCmdSearch() {
  const q = $('#cmdInput').value.trim();
  const ql = q.toLowerCase();
  const convHits = state.conversations.filter(c => c.name.toLowerCase().includes(ql)).slice(0, 6);
  const userHits = state.users.filter(u => u.id !== state.me.id && u.name.toLowerCase().includes(ql)).slice(0, 5);

  let msgHits = [];
  if (q.length >= 2) {
    msgHits = await api(`/api/search?q=${encodeURIComponent(q)}`).catch(() => []);
  }

  const out = $('#cmdResults');
  let html = '';
  if (convHits.length) {
    html += `<div class="section-label">Jump to Conversation</div>` +
      convHits
        .map(
          c => `<div class="cmd-item" data-jump-conv="${c.id}">
            <div><strong>${c.kind === 'channel' ? '#' : ''}${esc(c.name)}</strong><small>${esc(c.topic || c.lastMessage || '')}</small></div>
            <span class="pill">${c.kind}</span>
          </div>`
        )
        .join('');
  }
  if (userHits.length) {
    html += `<div class="section-label">Direct Message People</div>` +
      userHits
        .map(
          u => `<div class="cmd-item" data-dm-user="${u.id}">
            <div><strong>${esc(u.name)}</strong><small>${esc(u.title || u.email)}</small></div>
            <span class="pill">${state.onlineUsers.has(u.id) ? 'Online' : 'Offline'}</span>
          </div>`
        )
        .join('');
  }
  if (msgHits.length) {
    html += `<div class="section-label">Messages (${msgHits.length})</div>` +
      msgHits
        .map(
          m => `<div class="cmd-item" data-jump-conv="${m.conversationId}">
            <div>
              <strong>${esc(m.sender)} in ${m.conversationKind === 'channel' ? '#' : ''}${esc(m.conversationName)}</strong>
              <small>${esc(m.body.slice(0, 110))}</small>
            </div>
            <time class="muted" style="font-size:11px">${fmtDate(m.createdAt)}</time>
          </div>`
        )
        .join('');
  }
  if (!html) html = '<p class="muted" style="padding:18px;text-align:center">No results found</p>';
  out.innerHTML = html;

  out.querySelectorAll('[data-jump-conv]').forEach(el => {
    el.onclick = () => {
      $('#cmdDialog').close();
      openChat(Number(el.dataset.jumpConv));
    };
  });
  out.querySelectorAll('[data-dm-user]').forEach(el => {
    el.onclick = async () => {
      $('#cmdDialog').close();
      const res = await api('/api/conversations', {
        method: 'POST',
        body: JSON.stringify({ kind: 'direct', memberIds: [Number(el.dataset.dmUser)] })
      });
      await loadConversations();
      openChat(res.id);
    };
  });
}

// ─── New Chat & Discover Channels ─────────────────────────────────────────────
const openNewChat = () => {
  $('#chatError').textContent = '';
  $('#groupName').value = '';
  $('#groupTopic').value = '';
  $('#newChatDialog').showModal();
  syncNewChatFields();
};
$('#newChatBtn').onclick = openNewChat;
$('#emptyNewChatBtn').onclick = openNewChat;

function syncNewChatFields() {
  const kind = $('#chatKind').value;
  $('#channelFields').classList.toggle('hidden', kind === 'direct');
  $('#topicWrap').classList.toggle('hidden', kind !== 'channel');
  $('#privateWrap').classList.toggle('hidden', kind !== 'channel');
}
$('#chatKind').onchange = syncNewChatFields;

$('#createChatBtn').onclick = async e => {
  e.preventDefault();
  const kind = $('#chatKind').value;
  const memberIds = $$('#peopleList input:checked').map(x => Number(x.value));
  $('#chatError').textContent = '';
  try {
    const res = await api('/api/conversations', {
      method: 'POST',
      body: JSON.stringify({
        kind,
        name: $('#groupName').value,
        topic: $('#groupTopic').value,
        isPrivate: $('#channelPrivate').checked,
        memberIds
      })
    });
    $('#newChatDialog').close();
    await loadConversations();
    openChat(res.id);
  } catch (err) {
    $('#chatError').textContent = err.message;
  }
};

async function openDiscover() {
  const channels = await api('/api/channels/discover');
  $('#discoverList').innerHTML =
    channels
      .map(
        c => `<div class="discover-item">
          <div>
            <strong>#${esc(c.name)}</strong> <span class="pill">${c.memberCount} members</span>
            <p>${esc(c.topic || c.description || 'Public workspace channel')}</p>
          </div>
          ${
            c.joined
              ? `<button class="secondary sm" data-open-ch="${c.id}">Open</button>`
              : `<button class="primary sm" data-join-ch="${c.id}">Join</button>`
          }
        </div>`
      )
      .join('') || '<p class="muted">No public channels yet.</p>';

  $$('[data-join-ch]').forEach(btn => {
    btn.onclick = async () => {
      const id = Number(btn.dataset.joinCh);
      await api(`/api/conversations/${id}/join`, { method: 'POST' });
      $('#discoverDialog').close();
      await loadConversations();
      openChat(id);
      toast('Joined channel');
    };
  });
  $$('[data-open-ch]').forEach(btn => {
    btn.onclick = () => {
      $('#discoverDialog').close();
      openChat(Number(btn.dataset.openCh));
    };
  });
  $('#discoverDialog').showModal();
}
$('#discoverRailBtn').onclick = openDiscover;
$('#emptyBrowseBtn').onclick = openDiscover;
$('#closeDiscoverBtn').onclick = () => $('#discoverDialog').close();

// ─── Profile & Security Modal ─────────────────────────────────────────────────
$('#profileRailBtn').onclick = () => {
  $('#profName').value = state.me.name || '';
  $('#profTitle').value = state.me.title || '';
  $('#profDept').value = state.me.department || '';
  $('#profStatus').value = state.me.status || 'online';
  $('#profStatusText').value = state.me.statusText || '';
  $('#profColor').value = state.me.avatarColor || '#635bff';
  $('#profileError').textContent = '';
  $('#passwordError').textContent = '';
  $('#profileDialog').showModal();
};
$('#closeProfileBtn').onclick = () => $('#profileDialog').close();

$$('[data-profile-tab]').forEach(btn => {
  btn.onclick = () => {
    $$('[data-profile-tab]').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    $('#profileForm').classList.toggle('hidden', btn.dataset.profileTab !== 'profile');
    $('#passwordForm').classList.toggle('hidden', btn.dataset.profileTab !== 'security');
  };
});

$('#profileForm').onsubmit = async e => {
  e.preventDefault();
  $('#profileError').textContent = '';
  try {
    const updated = await api('/api/me', {
      method: 'PATCH',
      body: JSON.stringify({
        name: $('#profName').value,
        title: $('#profTitle').value,
        department: $('#profDept').value,
        status: $('#profStatus').value,
        statusText: $('#profStatusText').value,
        avatarColor: $('#profColor').value
      })
    });
    state.me = { ...state.me, ...updated };
    renderMyAvatar();
    $('#profileDialog').close();
    toast('Profile updated');
  } catch (err) {
    $('#profileError').textContent = err.message;
  }
};

$('#passwordForm').onsubmit = async e => {
  e.preventDefault();
  $('#passwordError').textContent = '';
  try {
    await api('/api/me/password', {
      method: 'POST',
      body: JSON.stringify({
        currentPassword: $('#curPassword').value,
        newPassword: $('#newUserPassword').value
      })
    });
    $('#curPassword').value = '';
    $('#newUserPassword').value = '';
    $('#profileDialog').close();
    toast('Password updated');
  } catch (err) {
    $('#passwordError').textContent = err.message;
  }
};

// ─── Enterprise Admin Console ─────────────────────────────────────────────────
$('#adminRailBtn').onclick = async () => {
  $('#adminDialog').showModal();
  await loadAdminTab('overview');
};
$('#closeAdminBtn').onclick = () => $('#adminDialog').close();

$$('[data-admin-tab]').forEach(btn => {
  btn.onclick = () => loadAdminTab(btn.dataset.adminTab);
});

async function loadAdminTab(tab) {
  $$('[data-admin-tab]').forEach(b => b.classList.toggle('active', b.dataset.adminTab === tab));
  ['overview', 'users', 'webhooks', 'audit'].forEach(t => {
    $(`#adminTab-${t}`).classList.toggle('hidden', t !== tab);
  });

  if (tab === 'overview') {
    const s = await api('/api/admin/stats');
    $('#statsGrid').innerHTML = [
      ['Active Users', `${s.activeUsers}/${s.totalUsers}`],
      ['Online Now', s.onlineUsers],
      ['Channels', s.totalChannels],
      ['Messages', s.totalMessages],
      ['Attachments', `${s.attachmentsCount} (${fmtBytes(s.attachmentsBytes) || '0 B'})`],
      ['Webhooks', s.activeWebhooks]
    ]
      .map(([label, val]) => `<div class="stat-card"><strong>${esc(val)}</strong><span>${esc(label)}</span></div>`)
      .join('');

    const max = Math.max(1, ...s.dailyMessages.map(d => d.count));
    $('#activityChart').innerHTML =
      s.dailyMessages
        .map(
          d => `<div class="bar-col">
            <div class="bar-fill" style="height:${Math.max(8, Math.round((d.count / max) * 100))}%" title="${d.count} messages"></div>
            <small>${d.day.slice(5)}</small>
          </div>`
        )
        .join('') || '<p class="muted">No message activity in the last 7 days.</p>';
  }

  if (tab === 'users') {
    const users = await api('/api/users?includeInactive=1');
    $('#adminUsersList').innerHTML = `<table class="data-table">
      <thead><tr><th>User</th><th>Role</th><th>Status</th><th>Actions</th></tr></thead>
      <tbody>${users
        .map(
          u => `<tr>
            <td><strong>${esc(u.name)}</strong><br><small class="muted">${esc(u.email)}</small></td>
            <td><span class="pill">${u.role}</span></td>
            <td>${u.active ? '🟢 Active' : '⚪ Disabled'}</td>
            <td style="display:flex;gap:6px;flex-wrap:wrap">
              ${
                u.id !== state.me.id
                  ? `<button class="secondary sm" data-toggle-role="${u.id}" data-next-role="${u.role === 'admin' ? 'member' : 'admin'}">${u.role === 'admin' ? 'Make Member' : 'Make Admin'}</button>
                     <button class="secondary sm" data-toggle-active="${u.id}" data-next-active="${!u.active}">${u.active ? 'Deactivate' : 'Activate'}</button>
                     <button class="secondary sm" data-reset-pw="${u.id}">Reset PW</button>`
                  : '<span class="muted">Current session</span>'
              }
            </td>
          </tr>`
        )
        .join('')}</tbody>
    </table>`;

    $$('[data-toggle-role]').forEach(b => {
      b.onclick = async () => {
        await api(`/api/users/${b.dataset.toggleRole}/role`, {
          method: 'PATCH',
          body: JSON.stringify({ role: b.dataset.nextRole })
        });
        toast('User role updated');
        loadAdminTab('users');
      };
    });
    $$('[data-toggle-active]').forEach(b => {
      b.onclick = async () => {
        await api(`/api/users/${b.dataset.toggleActive}/status`, {
          method: 'PATCH',
          body: JSON.stringify({ active: b.dataset.nextActive === 'true' })
        });
        toast('User status updated');
        loadAdminTab('users');
        loadUsers();
      };
    });
    $$('[data-reset-pw]').forEach(b => {
      b.onclick = async () => {
        const pw = prompt('Enter new temporary password (min 10 chars):');
        if (!pw || pw.length < 10) return;
        await api(`/api/users/${b.dataset.resetPw}/reset-password`, {
          method: 'POST',
          body: JSON.stringify({ password: pw })
        });
        toast('Password reset successfully');
      };
    });
  }

  if (tab === 'webhooks') {
    const targetConvs = state.conversations.filter(c => c.kind !== 'direct');
    $('#webhookChannel').innerHTML = targetConvs
      .map(c => `<option value="${c.id}">${c.kind === 'channel' ? '#' : ''}${esc(c.name)}</option>`)
      .join('');
    const hooks = await api('/api/webhooks');
    $('#webhooksList').innerHTML = hooks.length
      ? `<table class="data-table">
          <thead><tr><th>Name</th><th>Channel</th><th>Endpoint</th><th>Action</th></tr></thead>
          <tbody>${hooks
            .map(
              h => `<tr>
                <td><strong>${esc(h.name)}</strong></td>
                <td>#${esc(h.conversationName)}</td>
                <td><span class="code-pill">/api/webhooks/${esc(h.token.slice(0, 12))}…</span>
                    <button class="secondary sm" data-copy-hook="${esc(h.token)}">Copy cURL</button></td>
                <td><button class="danger-outline" data-del-hook="${h.id}">Revoke</button></td>
              </tr>`
            )
            .join('')}</tbody>
        </table>`
      : '<p class="muted">No webhooks configured yet.</p>';

    $$('[data-copy-hook]').forEach(b => {
      b.onclick = () => {
        const cmd = `curl -X POST ${location.origin}/api/webhooks/${b.dataset.copyHook} -H "Content-Type: application/json" -d '{"text":"Deployment succeeded 🚀"}'`;
        navigator.clipboard?.writeText(cmd);
        toast('Webhook cURL command copied');
      };
    });
    $$('[data-del-hook]').forEach(b => {
      b.onclick = async () => {
        await api(`/api/webhooks/${b.dataset.delHook}`, { method: 'DELETE' });
        toast('Webhook revoked');
        loadAdminTab('webhooks');
      };
    });
  }

  if (tab === 'audit') {
    const logs = await api('/api/admin/audit-logs');
    $('#auditLogsList').innerHTML = `<table class="data-table">
      <thead><tr><th>Time</th><th>Actor</th><th>Action</th><th>Target</th><th>IP</th></tr></thead>
      <tbody>${logs
        .map(
          l => `<tr>
            <td>${fmtDate(l.createdAt)} ${fmtTime(l.createdAt)}</td>
            <td>${esc(l.actorName || 'System')}</td>
            <td><span class="code-pill">${esc(l.action)}</span></td>
            <td>${esc(l.targetType)} ${esc(l.targetId)}</td>
            <td><small class="muted">${esc(l.ip)}</small></td>
          </tr>`
        )
        .join('')}</tbody>
    </table>`;
  }
}

$('#addUserForm').onsubmit = async e => {
  e.preventDefault();
  $('#adminError').textContent = '';
  try {
    await api('/api/users', {
      method: 'POST',
      body: JSON.stringify({
        name: $('#newName').value,
        email: $('#newEmail').value,
        password: $('#newPassword').value,
        title: $('#newTitle').value,
        role: $('#newRole').value
      })
    });
    e.currentTarget.reset();
    toast('Account created');
    await Promise.all([loadUsers(), loadAdminTab('users')]);
  } catch (err) {
    $('#adminError').textContent = err.message;
  }
};

$('#addWebhookForm').onsubmit = async e => {
  e.preventDefault();
  $('#webhookError').textContent = '';
  try {
    await api('/api/webhooks', {
      method: 'POST',
      body: JSON.stringify({
        name: $('#webhookName').value,
        conversationId: Number($('#webhookChannel').value)
      })
    });
    $('#webhookName').value = '';
    toast('Webhook created');
    loadAdminTab('webhooks');
  } catch (err) {
    $('#webhookError').textContent = err.message;
  }
};

$('#closeLightboxBtn').onclick = () => $('#lightboxDialog').close();

let pollTimer = null;
function startPollingFallback() {
  if (pollTimer) return;
  pollTimer = setInterval(async () => {
    if (!state.me || state.socket?.connected) return;
    try {
      await loadConversations();
      if (state.active) {
        const res = await api(`/api/conversations/${state.active.id}/messages`);
        const nextMsgs = res.messages || [];
        if (JSON.stringify(nextMsgs) !== JSON.stringify(state.messages)) {
          state.messages = nextMsgs;
          state.reads = res.reads || [];
          renderMessageList();
          scrollDown();
        }
      }
    } catch {}
  }, 4000);
}

// ─── Socket.IO Real-Time Sync ─────────────────────────────────────────────────
function connectSocket() {
  if (typeof window.io !== 'function') {
    startPollingFallback();
    return;
  }
  if (state.socket) state.socket.disconnect();
  state.socket = window.io({ reconnectionAttempts: 3, timeout: 4000 });
  state.socket.on('connect_error', () => startPollingFallback());

  state.socket.on('presence:list', ids => {
    state.onlineUsers = new Set(ids);
    renderConversations();
    renderChatHeader();
  });

  state.socket.on('presence', ({ userId, online }) => {
    if (online) state.onlineUsers.add(userId);
    else state.onlineUsers.delete(userId);
    renderConversations();
    renderChatHeader();
  });

  state.socket.on('user:updated', u => {
    const idx = state.users.findIndex(x => x.id === u.id);
    if (idx >= 0) state.users[idx] = { ...state.users[idx], ...u };
    else state.users.push(u);
    renderPeoplePicker();
    renderChatHeader();
  });

  state.socket.on('message:new', m => {
    if (state.active?.id === m.conversationId) {
      if (!state.messages.some(x => x.id === m.id)) {
        state.messages.push(m);
        $('#messageList').appendChild(buildMessageEl(m));
        scrollDown();
      }
      api(`/api/conversations/${m.conversationId}/read`, { method: 'POST' }).catch(() => {});
    } else if (m.senderId !== state.me.id && state.notificationsEnabled && document.hidden) {
      const conv = state.conversations.find(c => c.id === m.conversationId);
      if (!conv?.muted) {
        new Notification(`${m.sender} · ${conv?.name || 'IntraChat'}`, { body: m.body || m.attachmentName || 'New message' });
      }
    }
    loadConversations();
  });

  state.socket.on('message:updated', m => {
    const idx = state.messages.findIndex(x => x.id === m.id);
    if (idx >= 0) {
      state.messages[idx] = m;
      const old = $(`#messageList [data-id="${m.id}"]`);
      if (old) old.replaceWith(buildMessageEl(m));
    }
    if (state.drawerMode === 'thread' && (m.id === state.activeThreadId || m.parentId === state.activeThreadId)) {
      openThread(state.activeThreadId);
    }
  });

  state.socket.on('message:deleted', m => {
    const idx = state.messages.findIndex(x => x.id === m.id);
    if (idx >= 0) {
      state.messages[idx] = m;
      const old = $(`#messageList [data-id="${m.id}"]`);
      if (old) old.replaceWith(buildMessageEl(m));
    }
    loadConversations();
  });

  state.socket.on('thread:reply', ({ parent }) => {
    const idx = state.messages.findIndex(x => x.id === parent.id);
    if (idx >= 0) {
      state.messages[idx] = parent;
      const old = $(`#messageList [data-id="${parent.id}"]`);
      if (old) old.replaceWith(buildMessageEl(parent));
    }
    if (state.drawerMode === 'thread' && state.activeThreadId === parent.id) {
      openThread(parent.id);
    }
  });

  state.socket.on('reaction:updated', ({ messageId, reactions }) => {
    const msg = state.messages.find(x => x.id === messageId);
    if (msg) {
      msg.reactions = reactions;
      const old = $(`#messageList [data-id="${messageId}"]`);
      if (old) old.replaceWith(buildMessageEl(msg));
    }
    if (state.drawerMode === 'thread') openThread(state.activeThreadId);
  });

  state.socket.on('messages:read', ({ conversationId, userId, name, messageId }) => {
    if (state.active?.id !== conversationId) return;
    const idx = state.reads.findIndex(r => r.userId === userId);
    if (idx >= 0) state.reads[idx].messageId = messageId;
    else state.reads.push({ userId, name, messageId });
    renderMessageList();
  });

  state.socket.on('conversation:new', loadConversations);
  state.socket.on('conversation:updated', async () => {
    await loadConversations();
    renderChatHeader();
  });
  state.socket.on('channel:new', ({ name }) => toast(`New public channel #${name} created`));

  state.socket.on('typing', d => {
    if (state.active?.id === d.conversationId) {
      $('#chatStatus').textContent = d.active ? `${d.name} is typing…` : state.active.topic || 'Organization conversation';
    }
  });
}

boot();
