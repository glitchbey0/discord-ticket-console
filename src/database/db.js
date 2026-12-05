const { DatabaseSync } = require('node:sqlite');
const fs = require('fs');
const path = require('path');
const config = require('../config');

let db;

function initDatabase(customPath) {
  const dbPath = customPath || config.dbPath;
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });

  db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA synchronous = NORMAL;');
  db.exec('PRAGMA foreign_keys = ON;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS guild_settings (
      guild_id TEXT PRIMARY KEY,
      staff_role_id TEXT,
      log_channel_id TEXT,
      transcript_channel_id TEXT,
      default_category_id TEXT,
      max_tickets_per_user INTEGER DEFAULT 3,
      auto_close_hours INTEGER DEFAULT 0,
      ticket_counter INTEGER DEFAULT 0,
      panel_title TEXT DEFAULT '🎫 Support Center',
      panel_description TEXT DEFAULT 'Select a category below to open a support ticket. Our staff team will assist you shortly.',
      panel_footer TEXT,
      panel_channel_id TEXT,
      panel_message_id TEXT,
      panel_style TEXT DEFAULT 'auto',
      show_categories INTEGER DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id TEXT NOT NULL,
      name TEXT NOT NULL,
      emoji TEXT DEFAULT '🎫',
      description TEXT DEFAULT 'General support ticket',
      discord_category_id TEXT,
      staff_role_id TEXT,
      welcome_message TEXT,
      questions_json TEXT DEFAULT '[]',
      is_visible INTEGER DEFAULT 1,
      created_at INTEGER NOT NULL,
      UNIQUE(guild_id, name)
    );

    CREATE TABLE IF NOT EXISTS tickets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ticket_number INTEGER NOT NULL,
      guild_id TEXT NOT NULL,
      channel_id TEXT NOT NULL UNIQUE,
      user_id TEXT NOT NULL,
      category_id INTEGER,
      status TEXT NOT NULL DEFAULT 'open',
      claimed_by TEXT,
      priority TEXT NOT NULL DEFAULT 'normal',
      subject TEXT,
      answers_json TEXT DEFAULT '[]',
      close_reason TEXT,
      closed_by TEXT,
      created_at INTEGER NOT NULL,
      closed_at INTEGER,
      last_activity_at INTEGER NOT NULL,
      warned_inactivity INTEGER DEFAULT 0,
      FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS ticket_ratings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ticket_id INTEGER NOT NULL UNIQUE,
      guild_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      staff_id TEXT,
      rating INTEGER NOT NULL,
      feedback TEXT,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (ticket_id) REFERENCES tickets(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS blacklist (
      guild_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      reason TEXT,
      added_by TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (guild_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id TEXT NOT NULL,
      actor_id TEXT,
      actor_name TEXT NOT NULL,
      source TEXT NOT NULL DEFAULT 'discord',
      action TEXT NOT NULL,
      target TEXT,
      details TEXT,
      created_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_categories_guild ON categories(guild_id);
    CREATE INDEX IF NOT EXISTS idx_tickets_guild_status ON tickets(guild_id, status);
    CREATE INDEX IF NOT EXISTS idx_tickets_guild_user ON tickets(guild_id, user_id);
    CREATE INDEX IF NOT EXISTS idx_ratings_guild_created ON ticket_ratings(guild_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_audit_logs_guild_id ON audit_logs(guild_id, id DESC);
  `);

  const migrations = [
    'ALTER TABLE guild_settings ADD COLUMN panel_channel_id TEXT',
    'ALTER TABLE guild_settings ADD COLUMN panel_message_id TEXT',
    "ALTER TABLE guild_settings ADD COLUMN panel_style TEXT DEFAULT 'auto'",
    'ALTER TABLE guild_settings ADD COLUMN show_categories INTEGER DEFAULT 1',
    'ALTER TABLE guild_settings ADD COLUMN panel_footer TEXT',
    'ALTER TABLE categories ADD COLUMN is_visible INTEGER DEFAULT 1',
  ];
  for (const sql of migrations) {
    try {
      db.exec(sql);
    } catch {
    }
  }

  db.prepare(`
    UPDATE guild_settings
    SET panel_title = '🎫 Support Center'
    WHERE panel_title = '🎫 Destek Merkezi'
  `).run();

  db.prepare(`
    UPDATE guild_settings
    SET panel_description = 'Select a category below to open a support ticket. Our staff team will assist you shortly.'
    WHERE panel_description LIKE 'Destek talebi oluşturmak için aşağıdan uygun kategoriyi seçin%'
  `).run();

  return db;
}

function getDb() {
  if (!db) {
    initDatabase();
  }
  return db;
}

function closeDatabase() {
  if (db) {
    db.close();
    db = null;
  }
}

function getGuildSettings(guildId) {
  const conn = getDb();
  let row = conn.prepare('SELECT * FROM guild_settings WHERE guild_id = ?').get(guildId);
  if (!row) {
    conn.prepare('INSERT INTO guild_settings (guild_id) VALUES (?)').run(guildId);
    row = conn.prepare('SELECT * FROM guild_settings WHERE guild_id = ?').get(guildId);
  }
  return row;
}

function updateGuildSettings(guildId, fields) {
  const conn = getDb();
  getGuildSettings(guildId);
  const allowed = [
    'staff_role_id',
    'log_channel_id',
    'transcript_channel_id',
    'default_category_id',
    'max_tickets_per_user',
    'auto_close_hours',
    'panel_title',
    'panel_description',
    'panel_footer',
    'panel_channel_id',
    'panel_message_id',
    'panel_style',
    'show_categories',
  ];
  const entries = Object.entries(fields).filter(([k, v]) => allowed.includes(k) && v !== undefined);
  if (entries.length === 0) return getGuildSettings(guildId);

  const setClause = entries.map(([k]) => `${k} = ?`).join(', ');
  const values = entries.map(([, v]) => v);
  conn.prepare(`UPDATE guild_settings SET ${setClause} WHERE guild_id = ?`).run(...values, guildId);
  return getGuildSettings(guildId);
}

function nextTicketNumber(guildId) {
  const conn = getDb();
  getGuildSettings(guildId);
  const row = conn
    .prepare('UPDATE guild_settings SET ticket_counter = ticket_counter + 1 WHERE guild_id = ? RETURNING ticket_counter')
    .get(guildId);
  return row.ticket_counter;
}

function createCategory({ guildId, name, emoji, description, discordCategoryId, staffRoleId, welcomeMessage, questions }) {
  const conn = getDb();
  const stmt = conn.prepare(`
    INSERT INTO categories (guild_id, name, emoji, description, discord_category_id, staff_role_id, welcome_message, questions_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const info = stmt.run(
    guildId,
    name.trim().slice(0, 80),
    (emoji || '🎫').slice(0, 32),
    (description || 'General support ticket').slice(0, 120),
    discordCategoryId || null,
    staffRoleId || null,
    welcomeMessage ? String(welcomeMessage).slice(0, 1000) : null,
    JSON.stringify((questions || []).slice(0, 4)),
    Date.now()
  );
  return getCategoryById(info.lastInsertRowid);
}

function getCategoryById(id) {
  return getDb().prepare('SELECT * FROM categories WHERE id = ?').get(id) || null;
}

function getCategoryByName(guildId, name) {
  return getDb().prepare('SELECT * FROM categories WHERE guild_id = ? AND LOWER(name) = LOWER(?)').get(guildId, name.trim()) || null;
}

function listCategories(guildId) {
  return getDb().prepare('SELECT * FROM categories WHERE guild_id = ? ORDER BY id ASC').all(guildId);
}

function listVisibleCategories(guildId) {
  return getDb()
    .prepare('SELECT * FROM categories WHERE guild_id = ? AND COALESCE(is_visible, 1) = 1 ORDER BY id ASC')
    .all(guildId);
}

function setCategoryVisibility(guildId, id, isVisible) {
  getDb()
    .prepare('UPDATE categories SET is_visible = ? WHERE guild_id = ? AND id = ?')
    .run(isVisible ? 1 : 0, guildId, id);
  return getDb().prepare('SELECT * FROM categories WHERE guild_id = ? AND id = ?').get(guildId, id) || null;
}

function deleteCategory(guildId, id) {
  const info = getDb().prepare('DELETE FROM categories WHERE guild_id = ? AND id = ?').run(guildId, id);
  return info.changes > 0;
}

function createTicket({ ticketNumber, guildId, channelId, userId, categoryId, subject, answers }) {
  const now = Date.now();
  const info = getDb().prepare(`
    INSERT INTO tickets (ticket_number, guild_id, channel_id, user_id, category_id, status, subject, answers_json, created_at, last_activity_at)
    VALUES (?, ?, ?, ?, ?, 'open', ?, ?, ?, ?)
  `).run(
    ticketNumber,
    guildId,
    channelId,
    userId,
    categoryId || null,
    subject ? String(subject).slice(0, 1000) : null,
    JSON.stringify(answers || []),
    now,
    now
  );
  return getTicketById(info.lastInsertRowid);
}

function getTicketById(id) {
  return getDb().prepare('SELECT * FROM tickets WHERE id = ?').get(id) || null;
}

function getTicketByChannel(channelId) {
  return getDb().prepare('SELECT * FROM tickets WHERE channel_id = ?').get(channelId) || null;
}

function getOpenTicketsByUser(guildId, userId) {
  return getDb().prepare("SELECT * FROM tickets WHERE guild_id = ? AND user_id = ? AND status != 'closed'").all(guildId, userId);
}

function listTickets(guildId, statusFilter = null, limit = 100) {
  const safeLimit = Math.min(Math.max(Number(limit) || 100, 1), 250);
  if (statusFilter && ['open', 'claimed', 'closed'].includes(statusFilter)) {
    return getDb()
      .prepare('SELECT * FROM tickets WHERE guild_id = ? AND status = ? ORDER BY id DESC LIMIT ?')
      .all(guildId, statusFilter, safeLimit);
  }
  return getDb()
    .prepare('SELECT * FROM tickets WHERE guild_id = ? ORDER BY id DESC LIMIT ?')
    .all(guildId, safeLimit);
}

function updateTicket(id, fields) {
  const allowed = [
    'status',
    'claimed_by',
    'priority',
    'subject',
    'close_reason',
    'closed_by',
    'closed_at',
    'last_activity_at',
    'warned_inactivity',
  ];
  const entries = Object.entries(fields).filter(([k, v]) => allowed.includes(k) && v !== undefined);
  if (entries.length === 0) return getTicketById(id);

  const setClause = entries.map(([k]) => `${k} = ?`).join(', ');
  const values = entries.map(([, v]) => v);
  getDb().prepare(`UPDATE tickets SET ${setClause} WHERE id = ?`).run(...values, id);
  return getTicketById(id);
}

function touchTicketActivity(channelId) {
  getDb()
    .prepare("UPDATE tickets SET last_activity_at = ?, warned_inactivity = 0 WHERE channel_id = ? AND status != 'closed'")
    .run(Date.now(), channelId);
}

function getActiveTicketsForAutoClose() {
  return getDb()
    .prepare(`
      SELECT t.*, g.auto_close_hours, g.log_channel_id, g.transcript_channel_id
      FROM tickets t
      JOIN guild_settings g ON t.guild_id = g.guild_id
      WHERE t.status != 'closed' AND g.auto_close_hours > 0
    `)
    .all();
}

function saveRating({ ticketId, guildId, userId, staffId, rating, feedback }) {
  const safeRating = Math.min(Math.max(Math.round(Number(rating)), 1), 5);
  getDb().prepare(`
    INSERT INTO ticket_ratings (ticket_id, guild_id, user_id, staff_id, rating, feedback, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(ticket_id) DO UPDATE SET rating = excluded.rating, feedback = COALESCE(excluded.feedback, ticket_ratings.feedback)
  `).run(ticketId, guildId, userId, staffId || null, safeRating, feedback || null, Date.now());
}

function getRatingByTicket(ticketId) {
  return getDb().prepare('SELECT * FROM ticket_ratings WHERE ticket_id = ?').get(ticketId) || null;
}

function listRatings(guildId, limit = 100) {
  const safeLimit = Math.min(Math.max(Number(limit) || 100, 1), 250);
  return getDb()
    .prepare(`
      SELECT r.*, t.ticket_number, t.subject
      FROM ticket_ratings r
      LEFT JOIN tickets t ON r.ticket_id = t.id
      WHERE r.guild_id = ?
      ORDER BY r.created_at DESC
      LIMIT ?
    `)
    .all(guildId, safeLimit);
}

function addAuditLog({ guildId, actorId = null, actorName = 'System', source = 'discord', action, target = null, details = null }) {
  getDb()
    .prepare(`
      INSERT INTO audit_logs (guild_id, actor_id, actor_name, source, action, target, details, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `)
    .run(
      guildId,
      actorId,
      String(actorName).slice(0, 100),
      source === 'web' ? 'web' : 'discord',
      String(action).slice(0, 64),
      target ? String(target).slice(0, 120) : null,
      details ? String(details).slice(0, 300) : null,
      Date.now()
    );
}

function escapeLike(str) {
  return str.replace(/[\\%_]/g, (m) => `\\${m}`);
}

function listAuditLogs(guildId, actionFilter = null, search = null, limit = 150) {
  const safeLimit = Math.min(Math.max(Number(limit) || 150, 1), 300);
  const clauses = ['guild_id = ?'];
  const params = [guildId];

  if (actionFilter) {
    clauses.push('action = ?');
    params.push(actionFilter);
  }

  if (search && search.trim()) {
    const q = `%${escapeLike(search.trim().slice(0, 100))}%`;
    clauses.push("(actor_name LIKE ? ESCAPE '\\' OR action LIKE ? ESCAPE '\\' OR COALESCE(target, '') LIKE ? ESCAPE '\\' OR COALESCE(details, '') LIKE ? ESCAPE '\\' OR source LIKE ? ESCAPE '\\')");
    params.push(q, q, q, q, q);
  }

  params.push(safeLimit);
  return getDb()
    .prepare(`SELECT * FROM audit_logs WHERE ${clauses.join(' AND ')} ORDER BY id DESC LIMIT ?`)
    .all(...params);
}

function deleteAuditLog(guildId, id) {
  const info = getDb().prepare('DELETE FROM audit_logs WHERE guild_id = ? AND id = ?').run(guildId, id);
  return info.changes;
}

function deleteAuditLogs(guildId, ids) {
  if (!Array.isArray(ids) || ids.length === 0) return 0;
  const cleanIds = ids.map((n) => Number(n)).filter((n) => Number.isInteger(n) && n > 0).slice(0, 300);
  if (cleanIds.length === 0) return 0;
  const placeholders = cleanIds.map(() => '?').join(', ');
  const info = getDb()
    .prepare(`DELETE FROM audit_logs WHERE guild_id = ? AND id IN (${placeholders})`)
    .run(guildId, ...cleanIds);
  return info.changes;
}

function addBlacklist(guildId, userId, reason, addedBy) {
  getDb().prepare(`
    INSERT INTO blacklist (guild_id, user_id, reason, added_by, created_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(guild_id, user_id) DO UPDATE SET reason = excluded.reason, added_by = excluded.added_by, created_at = excluded.created_at
  `).run(guildId, userId, (reason || 'Not specified').slice(0, 300), addedBy, Date.now());
}

function removeBlacklist(guildId, userId) {
  const info = getDb().prepare('DELETE FROM blacklist WHERE guild_id = ? AND user_id = ?').run(guildId, userId);
  return info.changes > 0;
}

function getBlacklistEntry(guildId, userId) {
  return getDb().prepare('SELECT * FROM blacklist WHERE guild_id = ? AND user_id = ?').get(guildId, userId) || null;
}

function listBlacklist(guildId) {
  return getDb().prepare('SELECT * FROM blacklist WHERE guild_id = ? ORDER BY created_at DESC').all(guildId);
}

function getGuildStats(guildId) {
  const conn = getDb();
  const counts = conn.prepare(`
    SELECT
      COUNT(*) as total,
      SUM(CASE WHEN status = 'open' THEN 1 ELSE 0 END) as open_count,
      SUM(CASE WHEN status = 'claimed' THEN 1 ELSE 0 END) as claimed_count,
      SUM(CASE WHEN status = 'closed' THEN 1 ELSE 0 END) as closed_count
    FROM tickets
    WHERE guild_id = ?
  `).get(guildId);

  const avgRating = conn.prepare(`
    SELECT ROUND(AVG(rating), 2) as avg_rating, COUNT(*) as rating_count
    FROM ticket_ratings
    WHERE guild_id = ?
  `).get(guildId);

  const topStaff = conn.prepare(`
    SELECT claimed_by as staff_id, COUNT(*) as handled_count
    FROM tickets
    WHERE guild_id = ? AND claimed_by IS NOT NULL
    GROUP BY claimed_by
    ORDER BY handled_count DESC
    LIMIT 5
  `).all(guildId);

  return {
    total: counts.total || 0,
    open: counts.open_count || 0,
    claimed: counts.claimed_count || 0,
    closed: counts.closed_count || 0,
    avgRating: avgRating.avg_rating || null,
    ratingCount: avgRating.rating_count || 0,
    topStaff,
  };
}

module.exports = {
  initDatabase,
  getDb,
  closeDatabase,
  getGuildSettings,
  updateGuildSettings,
  nextTicketNumber,
  createCategory,
  getCategoryById,
  getCategoryByName,
  listCategories,
  listVisibleCategories,
  setCategoryVisibility,
  deleteCategory,
  createTicket,
  getTicketById,
  getTicketByChannel,
  getOpenTicketsByUser,
  listTickets,
  updateTicket,
  touchTicketActivity,
  getActiveTicketsForAutoClose,
  saveRating,
  getRatingByTicket,
  listRatings,
  addAuditLog,
  listAuditLogs,
  deleteAuditLog,
  deleteAuditLogs,
  addBlacklist,
  removeBlacklist,
  getBlacklistEntry,
  listBlacklist,
  getGuildStats,
};
