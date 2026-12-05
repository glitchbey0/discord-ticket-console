const crypto = require('crypto');
const path = require('path');
const express = require('express');
const { ChannelType } = require('discord.js');
const config = require('../config');
const db = require('../database/db');
const { buildPanelMessage } = require('../utils/embeds');
const { closeTicket, reopenTicket, setTicketPriority, syncGuildPanel } = require('../utils/ticketActions');
const { generateTranscriptHtml } = require('../utils/transcript');

const SESSION_COOKIE = 'ticket_admin_session';
const SESSION_SECRET = crypto.randomBytes(32).toString('hex');
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_ATTEMPTS = 10;
const USER_CACHE_TTL_MS = 5 * 60 * 1000;

function sha256(val) {
  return crypto.createHash('sha256').update(String(val)).digest();
}

function safeEqual(a, b) {
  const bufA = sha256(a);
  const bufB = sha256(b);
  return crypto.timingSafeEqual(bufA, bufB);
}

function signToken(username) {
  const payload = Buffer.from(JSON.stringify({ u: username, exp: Date.now() + SESSION_TTL_MS })).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifyToken(token) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expected = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!parsed || typeof parsed.exp !== 'number' || Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

function parseCookies(req) {
  const header = req.headers.cookie || '';
  const cookies = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx > -1) {
      try {
        cookies[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
      } catch {
      }
    }
  }
  return cookies;
}

function requireAuth(req, res, next) {
  const cookies = parseCookies(req);
  const session = verifyToken(cookies[SESSION_COOKIE]);
  if (!session) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  req.adminUser = session.u;
  next();
}

function startWebAdmin(client) {
  if (!config.adminPanel.enabled) {
    console.log('ℹ️ Web Admin Panel is disabled (ADMIN_PANEL=0).');
    return null;
  }

  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '256kb' }));

  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    next();
  });

  app.use(express.static(path.join(__dirname, 'public')));

  const loginAttempts = new Map();
  const userTagCache = new Map();

  function requireGuild(req, res, next) {
    const guild = client.guilds.cache.get(req.params.guildId);
    if (!guild) {
      return res.status(404).json({ error: 'Server not found' });
    }
    req.targetGuild = guild;
    next();
  }

  async function resolveUserName(userId) {
    if (!userId) return null;
    const cachedEntry = userTagCache.get(userId);
    if (cachedEntry && Date.now() - cachedEntry.ts < USER_CACHE_TTL_MS) {
      return cachedEntry.tag;
    }
    const cached = client.users.cache.get(userId);
    if (cached) {
      const tag = cached.tag || cached.username;
      userTagCache.set(userId, { tag, ts: Date.now() });
      return tag;
    }
    const fetched = await client.users.fetch(userId).catch(() => null);
    const tag = fetched ? (fetched.tag || fetched.username) : null;
    if (tag) {
      if (userTagCache.size > 5000) userTagCache.clear();
      userTagCache.set(userId, { tag, ts: Date.now() });
    }
    return tag;
  }

  app.post('/api/login', (req, res) => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const now = Date.now();
    const record = loginAttempts.get(ip);
    if (record && now < record.resetAt && record.count >= LOGIN_MAX_ATTEMPTS) {
      return res.status(429).json({ ok: false, error: 'Too many login attempts. Please wait 15 minutes.' });
    }

    const { username, password } = req.body || {};
    const validUser = typeof username === 'string' && safeEqual(username, config.adminPanel.username);
    const validPass = typeof password === 'string' && safeEqual(password, config.adminPanel.password);

    if (validUser && validPass) {
      loginAttempts.delete(ip);
      const token = signToken(config.adminPanel.username);
      res.setHeader(
        'Set-Cookie',
        `${SESSION_COOKIE}=${encodeURIComponent(token)}; HttpOnly; Path=/; SameSite=Strict`
      );
      return res.json({ ok: true, username: config.adminPanel.username });
    }

    if (!record || now >= record.resetAt) {
      loginAttempts.set(ip, { count: 1, resetAt: now + LOGIN_WINDOW_MS });
    } else {
      record.count += 1;
    }
    if (loginAttempts.size > 1000) loginAttempts.clear();

    return res.status(401).json({ ok: false, error: 'Invalid username or password' });
  });

  app.post('/api/logout', (req, res) => {
    res.setHeader('Set-Cookie', `${SESSION_COOKIE}=; HttpOnly; Path=/; SameSite=Strict; Max-Age=0`);
    res.json({ ok: true });
  });

  app.get('/api/me', (req, res) => {
    const cookies = parseCookies(req);
    const session = verifyToken(cookies[SESSION_COOKIE]);
    if (!session) {
      return res.json({ authenticated: false });
    }
    return res.json({
      authenticated: true,
      username: session.u,
      bot: client.user
        ? {
            tag: client.user.tag,
            id: client.user.id,
            avatar: client.user.displayAvatarURL({ size: 64 }),
            guildsCount: client.guilds.cache.size,
          }
        : null,
    });
  });

  app.get('/api/guilds', requireAuth, (req, res) => {
    const guilds = client.guilds.cache.map((g) => ({
      id: g.id,
      name: g.name,
      icon: g.iconURL({ size: 64 }),
      memberCount: g.memberCount,
    }));
    res.json({ guilds });
  });

  app.get('/api/guilds/:guildId/resources', requireAuth, requireGuild, async (req, res) => {
    const guild = req.targetGuild;
    await guild.channels.fetch().catch(() => {});
    await guild.roles.fetch().catch(() => {});

    const textChannels = guild.channels.cache
      .filter((c) => c.type === ChannelType.GuildText)
      .sort((a, b) => a.position - b.position)
      .map((c) => ({ id: c.id, name: c.name }));

    const categoryChannels = guild.channels.cache
      .filter((c) => c.type === ChannelType.GuildCategory)
      .sort((a, b) => a.position - b.position)
      .map((c) => ({ id: c.id, name: c.name }));

    const roles = guild.roles.cache
      .filter((r) => r.id !== guild.roles.everyone.id && !r.managed)
      .sort((a, b) => b.position - a.position)
      .map((r) => ({ id: r.id, name: r.name, color: r.hexColor }));

    res.json({ textChannels, categoryChannels, roles });
  });

  app.get('/api/guilds/:guildId/overview', requireAuth, requireGuild, async (req, res) => {
    const { guildId } = req.params;
    const settings = db.getGuildSettings(guildId);
    const categories = db.listCategories(guildId);
    const stats = db.getGuildStats(guildId);
    const rawTickets = db.listTickets(guildId, req.query.status || null, 100);
    const rawRatings = db.listRatings(guildId, 100);
    const rawBlacklist = db.listBlacklist(guildId);
    const auditLogs = db.listAuditLogs(guildId, req.query.logAction || null, req.query.logQuery || null, 150);

    const userIds = new Set();
    for (const t of rawTickets) {
      if (t.user_id) userIds.add(t.user_id);
      if (t.claimed_by) userIds.add(t.claimed_by);
    }
    for (const r of rawRatings) {
      if (r.user_id) userIds.add(r.user_id);
      if (r.staff_id) userIds.add(r.staff_id);
    }
    for (const s of stats.topStaff) {
      if (s.staff_id) userIds.add(s.staff_id);
    }
    for (const b of rawBlacklist) {
      if (b.user_id) userIds.add(b.user_id);
    }

    const userMap = {};
    await Promise.all(
      [...userIds].slice(0, 100).map(async (id) => {
        userMap[id] = await resolveUserName(id);
      })
    );

    const tickets = rawTickets.map((t) => ({
      ...t,
      user_name: userMap[t.user_id] || null,
      claimed_by_name: t.claimed_by ? userMap[t.claimed_by] || null : null,
    }));

    const ratings = rawRatings.map((r) => ({
      ...r,
      user_name: userMap[r.user_id] || null,
      staff_name: r.staff_id ? userMap[r.staff_id] || null : null,
    }));

    stats.topStaff = stats.topStaff.map((s) => ({
      ...s,
      staff_name: userMap[s.staff_id] || null,
    }));

    const blacklist = rawBlacklist.map((b) => ({
      ...b,
      user_name: userMap[b.user_id] || null,
    }));

    res.json({ settings, categories, stats, tickets, ratings, blacklist, auditLogs });
  });

  app.put('/api/guilds/:guildId/settings', requireAuth, requireGuild, async (req, res) => {
    const { guildId } = req.params;
    const body = req.body || {};

    const maxTickets =
      body.max_tickets_per_user !== undefined
        ? Math.min(Math.max(Math.round(Number(body.max_tickets_per_user)) || 3, 1), 10)
        : undefined;
    const autoClose =
      body.auto_close_hours !== undefined
        ? Math.min(Math.max(Math.round(Number(body.auto_close_hours)) || 0, 0), 720)
        : undefined;

    const updated = db.updateGuildSettings(guildId, {
      staff_role_id: body.staff_role_id || null,
      log_channel_id: body.log_channel_id || null,
      transcript_channel_id: body.transcript_channel_id || null,
      default_category_id: body.default_category_id || null,
      max_tickets_per_user: maxTickets,
      auto_close_hours: autoClose,
      panel_title: typeof body.panel_title === 'string' ? body.panel_title.slice(0, 200) : undefined,
      panel_description: typeof body.panel_description === 'string' ? body.panel_description.slice(0, 2000) : undefined,
      panel_footer: typeof body.panel_footer === 'string' ? (body.panel_footer.trim() ? body.panel_footer.trim().slice(0, 200) : null) : undefined,
      show_categories: body.show_categories !== undefined ? (body.show_categories ? 1 : 0) : undefined,
    });

    const sync = await syncGuildPanel(client, guildId);
    db.addAuditLog({
      guildId,
      actorName: req.adminUser || 'Admin',
      source: 'web',
      action: 'settings.update',
      target: 'Server Config',
    });
    res.json({ ok: true, settings: updated, synced: sync.synced });
  });

  app.post('/api/guilds/:guildId/categories', requireAuth, requireGuild, async (req, res) => {
    const { guildId } = req.params;
    const body = req.body || {};
    if (!body.name || typeof body.name !== 'string' || !body.name.trim()) {
      return res.status(400).json({ error: 'Category name is required' });
    }
    if (db.getCategoryByName(guildId, body.name)) {
      return res.status(409).json({ error: 'A category with this name already exists' });
    }
    const questions = Array.isArray(body.questions)
      ? body.questions.map((q) => String(q).trim()).filter(Boolean).slice(0, 4)
      : String(body.questions || '')
          .split('|')
          .map((q) => q.trim())
          .filter(Boolean)
          .slice(0, 4);

    const category = db.createCategory({
      guildId,
      name: body.name.trim(),
      emoji: typeof body.emoji === 'string' && body.emoji.trim() ? body.emoji.trim() : '🎫',
      description: typeof body.description === 'string' ? body.description.trim() : 'General support ticket',
      discordCategoryId: body.discord_category_id || null,
      staffRoleId: body.staff_role_id || null,
      welcomeMessage: body.welcome_message || null,
      questions,
    });
    const sync = await syncGuildPanel(client, guildId);
    db.addAuditLog({
      guildId,
      actorName: req.adminUser || 'Admin',
      source: 'web',
      action: 'category.create',
      target: category.name,
      details: `Emoji: ${category.emoji}`,
    });
    res.json({ ok: true, category, synced: sync.synced });
  });

  app.patch('/api/guilds/:guildId/categories/:id/visibility', requireAuth, requireGuild, async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Invalid category ID' });
    }
    const { guildId } = req.params;
    const isVisible = Boolean(req.body?.is_visible);
    const category = db.setCategoryVisibility(guildId, id, isVisible);
    if (!category) return res.status(404).json({ error: 'Category not found' });

    const sync = await syncGuildPanel(client, guildId);
    db.addAuditLog({
      guildId,
      actorName: req.adminUser || 'Admin',
      source: 'web',
      action: 'category.visibility',
      target: category.name,
      details: isVisible ? 'Set to Visible' : 'Set to Hidden',
    });
    res.json({ ok: true, category, synced: sync.synced });
  });

  app.delete('/api/guilds/:guildId/categories/:id', requireAuth, requireGuild, async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Invalid category ID' });
    }
    const existing = db.getCategoryById(id);
    const deleted = db.deleteCategory(req.params.guildId, id);
    const sync = await syncGuildPanel(client, req.params.guildId);
    if (deleted) {
      db.addAuditLog({
        guildId: req.params.guildId,
        actorName: req.adminUser || 'Admin',
        source: 'web',
        action: 'category.delete',
        target: existing ? existing.name : `#${id}`,
      });
    }
    res.json({ ok: deleted, synced: sync.synced });
  });

  app.post('/api/guilds/:guildId/panel', requireAuth, requireGuild, async (req, res) => {
    try {
      const guild = req.targetGuild;
      const { channelId, style } = req.body || {};
      const channel =
        guild.channels.cache.get(channelId) || (await guild.channels.fetch(channelId).catch(() => null));
      if (!channel || !channel.isTextBased()) {
        return res.status(400).json({ error: 'Valid text channel is required' });
      }

      const panelStyle = ['auto', 'buttons', 'select', 'sections'].includes(style) ? style : 'auto';
      const settings = db.getGuildSettings(guild.id);
      const categories = db.listVisibleCategories(guild.id);
      const payload = buildPanelMessage(guild, settings, categories, panelStyle);
      const msg = await channel.send(payload);

      db.updateGuildSettings(guild.id, {
        panel_channel_id: channel.id,
        panel_message_id: msg.id,
        panel_style: panelStyle,
      });

      db.addAuditLog({
        guildId: guild.id,
        actorName: req.adminUser || 'Admin',
        source: 'web',
        action: 'panel.send',
        target: `#${channel.name}`,
        details: `Style: ${panelStyle}`,
      });

      res.json({ ok: true, messageId: msg.id, style: panelStyle });
    } catch (err) {
      console.error('[WebPanel Send]', err);
      res.status(500).json({ error: 'Failed to send panel to Discord. Check bot channel permissions.' });
    }
  });

  app.post('/api/guilds/:guildId/tickets/:ticketId/close', requireAuth, requireGuild, async (req, res) => {
    const ticketId = Number(req.params.ticketId);
    if (!Number.isInteger(ticketId) || ticketId <= 0) {
      return res.status(400).json({ error: 'Invalid ticket ID' });
    }
    const guild = req.targetGuild;
    const ticket = db.getTicketById(ticketId);
    if (!ticket || ticket.guild_id !== guild.id) {
      return res.status(404).json({ error: 'Ticket not found' });
    }
    const channel = guild.channels.cache.get(ticket.channel_id);
    if (!channel) {
      db.updateTicket(ticket.id, { status: 'closed', closed_at: Date.now(), close_reason: 'Closed from Admin Panel' });
      return res.json({ ok: true });
    }
    const result = await closeTicket({
      channel,
      closedByUser: client.user,
      ticket,
      reason: typeof req.body?.reason === 'string' && req.body.reason.trim() ? req.body.reason.slice(0, 500) : 'Closed via Web Admin Panel',
    });
    res.json(result);
  });

  app.post('/api/guilds/:guildId/tickets/:ticketId/reopen', requireAuth, requireGuild, async (req, res) => {
    const ticketId = Number(req.params.ticketId);
    if (!Number.isInteger(ticketId) || ticketId <= 0) {
      return res.status(400).json({ error: 'Invalid ticket ID' });
    }
    const guild = req.targetGuild;
    const ticket = db.getTicketById(ticketId);
    if (!ticket || ticket.guild_id !== guild.id) {
      return res.status(404).json({ error: 'Ticket not found' });
    }
    const channel = guild.channels.cache.get(ticket.channel_id);
    if (!channel) return res.status(400).json({ error: 'Discord channel no longer exists' });

    const result = await reopenTicket({ channel, reopenedByUser: client.user, ticket });
    res.json(result);
  });

  app.post('/api/guilds/:guildId/tickets/:ticketId/priority', requireAuth, requireGuild, async (req, res) => {
    const ticketId = Number(req.params.ticketId);
    const priority = req.body?.priority;
    if (!Number.isInteger(ticketId) || ticketId <= 0 || !['low', 'normal', 'high', 'urgent'].includes(priority)) {
      return res.status(400).json({ error: 'Invalid ticket ID or priority' });
    }
    const guild = req.targetGuild;
    const ticket = db.getTicketById(ticketId);
    if (!ticket || ticket.guild_id !== guild.id) {
      return res.status(404).json({ error: 'Ticket not found' });
    }
    const channel = guild.channels.cache.get(ticket.channel_id);
    if (!channel) return res.status(400).json({ error: 'Discord channel no longer exists' });

    const result = await setTicketPriority({ channel, ticket, priority, actor: null });
    res.json(result);
  });

  app.get('/api/guilds/:guildId/tickets/:ticketId/transcript', requireAuth, requireGuild, async (req, res) => {
    const ticketId = Number(req.params.ticketId);
    if (!Number.isInteger(ticketId) || ticketId <= 0) {
      return res.status(400).send('Invalid ticket ID');
    }
    const guild = req.targetGuild;
    const ticket = db.getTicketById(ticketId);
    if (!ticket || ticket.guild_id !== guild.id) {
      return res.status(404).send('Ticket not found');
    }
    const channel = guild.channels.cache.get(ticket.channel_id);
    if (!channel) return res.status(404).send('Discord channel no longer exists');

    const category = ticket.category_id ? db.getCategoryById(ticket.category_id) : null;
    const { html } = await generateTranscriptHtml(channel, ticket, category ? category.name : 'General');
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; img-src https: data:;");
    res.send(html);
  });

  app.post('/api/guilds/:guildId/blacklist', requireAuth, requireGuild, (req, res) => {
    const { userId, reason } = req.body || {};
    if (!userId || !/^\d{17,20}$/.test(String(userId).trim())) {
      return res.status(400).json({ error: 'Valid Discord User ID is required' });
    }
    const cleanId = String(userId).trim();
    const cleanReason = typeof reason === 'string' && reason.trim() ? reason.trim().slice(0, 300) : 'Blacklisted via Admin Panel';
    db.addBlacklist(req.params.guildId, cleanId, cleanReason, 'AdminPanel');
    db.addAuditLog({
      guildId: req.params.guildId,
      actorName: req.adminUser || 'Admin',
      source: 'web',
      action: 'blacklist.add',
      target: cleanId,
      details: `Reason: ${cleanReason}`,
    });
    res.json({ ok: true });
  });

  app.delete('/api/guilds/:guildId/blacklist/:userId', requireAuth, requireGuild, (req, res) => {
    const userId = String(req.params.userId || '').trim();
    if (!/^\d{17,20}$/.test(userId)) {
      return res.status(400).json({ error: 'Invalid user ID' });
    }
    const removed = db.removeBlacklist(req.params.guildId, userId);
    if (removed) {
      db.addAuditLog({
        guildId: req.params.guildId,
        actorName: req.adminUser || 'Admin',
        source: 'web',
        action: 'blacklist.remove',
        target: userId,
      });
    }
    res.json({ ok: removed });
  });

  app.delete('/api/guilds/:guildId/logs/:id', requireAuth, requireGuild, (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Invalid log ID' });
    }
    const deleted = db.deleteAuditLog(req.params.guildId, id);
    res.json({ ok: deleted > 0, deleted });
  });

  app.post('/api/guilds/:guildId/logs/bulk-delete', requireAuth, requireGuild, (req, res) => {
    const ids = req.body?.ids;
    if (!Array.isArray(ids)) {
      return res.status(400).json({ error: 'Invalid log ID list' });
    }
    const deleted = db.deleteAuditLogs(req.params.guildId, ids);
    res.json({ ok: true, deleted });
  });

  app.use((err, req, res, next) => {
    console.error('[WebAdmin Error]', err);
    if (err.type === 'entity.parse.failed') {
      return res.status(400).json({ error: 'Invalid JSON payload' });
    }
    res.status(500).json({ error: 'Internal server error' });
  });

  const server = app.listen(config.adminPanel.port, () => {
    console.log(`🌐 Web Admin Panel running at http://localhost:${config.adminPanel.port}`);
  });

  return server;
}

module.exports = { startWebAdmin };
