require('dotenv').config();
const path = require('path');

module.exports = {
  token: process.env.DISCORD_TOKEN || '',
  clientId: process.env.CLIENT_ID || '',
  guildId: process.env.GUILD_ID || '',
  dbPath: process.env.DB_PATH
    ? path.resolve(process.env.DB_PATH)
    : path.resolve(__dirname, '..', 'data', 'tickets.db'),

  adminPanel: {
    enabled: process.env.ADMIN_PANEL === '1',
    port: Number(process.env.ADMIN_PORT) || 3000,
    username: process.env.ADMIN_USERNAME || 'admin',
    password: process.env.ADMIN_PASSWORD || 'admin',
  },

  colors: {
    primary: 0x5865f2,
    success: 0x57f287,
    warning: 0xfee75c,
    danger: 0xed4245,
    info: 0x3498db,
    neutral: 0x2b2d31,
  },

  priorities: {
    low: { label: 'Low', emoji: '🟢', color: 0x57f287, prefix: 'low' },
    normal: { label: 'Normal', emoji: '🟡', color: 0xfee75c, prefix: 'normal' },
    high: { label: 'High', emoji: '🟠', color: 0xe67e22, prefix: 'high' },
    urgent: { label: 'Urgent', emoji: '🔴', color: 0xed4245, prefix: 'urgent' },
  },
};
