const { ActivityType } = require('discord.js');
const { startAutoCloseScheduler } = require('../utils/autoClose');

module.exports = {
  name: 'clientReady',
  once: true,
  execute(client) {
    console.log(`✅ Bot online: ${client.user.tag} (${client.guilds.cache.size} server(s))`);
    client.user.setActivity('Support Tickets', { type: ActivityType.Watching });
    startAutoCloseScheduler(client);
  },
};
