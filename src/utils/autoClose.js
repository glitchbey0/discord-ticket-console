const { EmbedBuilder } = require('discord.js');
const db = require('../database/db');
const config = require('../config');
const { closeTicket } = require('./ticketActions');

const CHECK_INTERVAL_MS = 5 * 60 * 1000;

function startAutoCloseScheduler(client) {
  let isRunning = false;

  const timer = setInterval(async () => {
    if (isRunning) return;
    isRunning = true;

    try {
      const tickets = db.getActiveTicketsForAutoClose();
      const now = Date.now();

      for (const ticket of tickets) {
        const limitMs = ticket.auto_close_hours * 60 * 60 * 1000;
        const warnMs = Math.max(limitMs - 60 * 60 * 1000, limitMs * 0.75);
        const idleMs = now - ticket.last_activity_at;

        const guild = client.guilds.cache.get(ticket.guild_id);
        if (!guild) continue;

        const channel = guild.channels.cache.get(ticket.channel_id);
        if (!channel) {
          db.updateTicket(ticket.id, { status: 'closed', closed_at: now, close_reason: 'Channel deleted' });
          continue;
        }

        if (idleMs >= limitMs) {
          await closeTicket({
            channel,
            closedByUser: client.user,
            ticket,
            reason: `Auto-closed after ${ticket.auto_close_hours}h of inactivity`,
          }).catch(() => {});
        } else if (idleMs >= warnMs && !ticket.warned_inactivity) {
          db.updateTicket(ticket.id, { warned_inactivity: 1 });
          const warnEmbed = new EmbedBuilder()
            .setColor(config.colors.warning)
            .setTitle('⏳ Inactivity Warning')
            .setDescription(
              'This support ticket has been inactive for a while. It will be automatically closed soon if there is no response.'
            );
          await channel.send({ embeds: [warnEmbed] }).catch(() => {});
        }
      }
    } catch (err) {
      console.error('[AutoClose]', err);
    } finally {
      isRunning = false;
    }
  }, CHECK_INTERVAL_MS);

  timer.unref();
  return timer;
}

module.exports = { startAutoCloseScheduler };
