const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const db = require('../src/database/db');
const { buildPanelMessage, buildTicketWelcomeEmbed } = require('../src/utils/embeds');

test('All slash commands load and serialize cleanly', () => {
  const commandsDir = path.join(__dirname, '..', 'src', 'commands');
  const files = fs.readdirSync(commandsDir).filter((f) => f.endsWith('.js'));
  assert.ok(files.length >= 6, 'Expected at least 6 command files');

  for (const file of files) {
    const cmd = require(path.join(commandsDir, file));
    assert.ok(cmd.data, `${file} must export data`);
    assert.equal(typeof cmd.execute, 'function', `${file} must export execute()`);
    const json = cmd.data.toJSON();
    assert.ok(json.name, `${file} JSON must have a name`);
    assert.ok(json.description, `${file} JSON must have a description`);
  }
});

test('SQLite database lifecycle: settings, categories, tickets, ratings, blacklist, stats', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hokas-ticket-test-'));
  const tmpDb = path.join(tmpDir, 'test.db');

  db.initDatabase(tmpDb);
  try {
    const guildId = '111111111111111111';
    const settings = db.updateGuildSettings(guildId, {
      staff_role_id: '222222222222222222',
      max_tickets_per_user: 5,
      auto_close_hours: 24,
    });
    assert.equal(settings.staff_role_id, '222222222222222222');
    assert.equal(settings.max_tickets_per_user, 5);
    assert.equal(settings.auto_close_hours, 24);

    const cat = db.createCategory({
      guildId,
      name: 'Teknik Destek',
      emoji: '🛠️',
      description: 'Sunucu ve bot sorunları',
      questions: ['Sunucu Adı', 'Hata Kodu'],
    });
    assert.equal(cat.name, 'Teknik Destek');
    assert.equal(db.listCategories(guildId).length, 1);

    const num1 = db.nextTicketNumber(guildId);
    const num2 = db.nextTicketNumber(guildId);
    assert.equal(num1, 1);
    assert.equal(num2, 2);

    const ticket = db.createTicket({
      ticketNumber: num1,
      guildId,
      channelId: '333333333333333333',
      userId: '444444444444444444',
      categoryId: cat.id,
      subject: 'Bağlantı hatası',
      answers: [{ question: 'Sunucu Adı', answer: 'TR-1' }],
    });
    assert.equal(ticket.status, 'open');
    assert.equal(db.getOpenTicketsByUser(guildId, '444444444444444444').length, 1);

    const updated = db.updateTicket(ticket.id, { claimed_by: '555555555555555555', status: 'claimed', priority: 'high' });
    assert.equal(updated.priority, 'high');
    assert.equal(updated.claimed_by, '555555555555555555');

    db.saveRating({
      ticketId: ticket.id,
      guildId,
      userId: '444444444444444444',
      staffId: '555555555555555555',
      rating: 5,
      feedback: 'Çok hızlı çözüldü!',
    });
    assert.equal(db.getRatingByTicket(ticket.id).rating, 5);

    db.addBlacklist(guildId, '666666666666666666', 'Spam', '555555555555555555');
    assert.ok(db.getBlacklistEntry(guildId, '666666666666666666'));
    assert.equal(db.removeBlacklist(guildId, '666666666666666666'), true);

    const stats = db.getGuildStats(guildId);
    assert.equal(stats.total, 1);
    assert.equal(stats.claimed, 1);
    assert.equal(stats.avgRating, 5);
  } finally {
    db.closeDatabase();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Embed and panel builders render valid components', () => {
  const fakeGuild = { name: 'Test Sunucusu', iconURL: () => null };
  const fakeSettings = { panel_title: 'Destek', panel_description: 'Açıklama' };
  const fakeCats = [
    { id: 1, name: 'Genel', emoji: '🎫', description: 'Genel destek' },
    { id: 2, name: 'Ödeme', emoji: '💳', description: 'Ödeme sorunları' },
  ];

  const btnPanel = buildPanelMessage(fakeGuild, fakeSettings, fakeCats, 'buttons');
  assert.equal(btnPanel.embeds.length, 1);
  assert.equal(btnPanel.components.length, 1);
  assert.equal(btnPanel.components[0].components[0].data.type, 2);

  const selectPanel = buildPanelMessage(fakeGuild, fakeSettings, fakeCats, 'select');
  assert.equal(selectPanel.components.length, 1);
  assert.equal(selectPanel.components[0].components[0].data.type, 3);

  const emptySelectPanel = buildPanelMessage(fakeGuild, fakeSettings, [], 'select');
  assert.equal(emptySelectPanel.components.length, 1);
  assert.equal(emptySelectPanel.components[0].components[0].data.type, 3);

  const sectionsPanel = buildPanelMessage(fakeGuild, fakeSettings, fakeCats, 'sections');
  assert.equal(sectionsPanel.embeds, undefined);
  assert.equal(sectionsPanel.components.length, 1);
  assert.equal(sectionsPanel.components[0].data.type, 17);

  const welcome = buildTicketWelcomeEmbed(
    {
      ticket_number: 7,
      priority: 'urgent',
      claimed_by: null,
      status: 'open',
      subject: 'Acil destek',
      answers_json: '[]',
      created_at: Date.now(),
    },
    { id: '123', toString: () => '<@123>' },
    fakeCats[0],
    fakeGuild
  );
  assert.ok(welcome.data.title.includes('#0007'));
});
