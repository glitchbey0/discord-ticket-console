const { ChannelType, EmbedBuilder } = require('discord.js');
const db = require('../database/db');
const config = require('../config');
const { getEffectiveStaffRoleId, buildTicketOverwrites } = require('./permissions');
const {
  buildTicketWelcomeEmbed,
  buildTicketControlRow,
  buildClosedTicketRow,
  buildRatingRow,
  buildPanelMessage,
} = require('./embeds');
const { generateTranscript } = require('./transcript');

async function sendLog(guild, embed, files = []) {
  const settings = db.getGuildSettings(guild.id);
  if (!settings.log_channel_id) return;
  const ch = guild.channels.cache.get(settings.log_channel_id) || (await guild.channels.fetch(settings.log_channel_id).catch(() => null));
  if (ch && ch.isTextBased()) {
    await ch.send({ embeds: [embed], files }).catch(() => {});
  }
}

async function sendTranscriptLog(guild, embed, attachment) {
  const settings = db.getGuildSettings(guild.id);
  const targetId = settings.transcript_channel_id || settings.log_channel_id;
  if (!targetId) return;
  const ch = guild.channels.cache.get(targetId) || (await guild.channels.fetch(targetId).catch(() => null));
  if (ch && ch.isTextBased()) {
    await ch.send({ embeds: [embed], files: attachment ? [attachment] : [] }).catch(() => {});
  }
}

async function updateWelcomeMessage(channel, ticket) {
  try {
    const messages = await channel.messages.fetch({ limit: 15, after: '0' });
    const botMsg = messages.find(
      (m) => m.author.id === channel.client.user.id && m.embeds.length > 0 && m.embeds[0].title?.startsWith('🎫 Ticket #')
    );
    if (!botMsg) return;

    const user = await channel.client.users.fetch(ticket.user_id).catch(() => null);
    const category = ticket.category_id ? db.getCategoryById(ticket.category_id) : null;
    if (!user) return;

    const embed = buildTicketWelcomeEmbed(ticket, user, category, channel.guild);
    const components = ticket.status === 'closed' ? [] : [buildTicketControlRow(ticket)];
    await botMsg.edit({ embeds: [embed], components }).catch(() => {});
  } catch {
  }
}

async function openTicket({ guild, user, category = null, subject = null, answers = [] }) {
  const bl = db.getBlacklistEntry(guild.id, user.id);
  if (bl) {
    return {
      ok: false,
      error: `🚫 You are blacklisted and cannot open support tickets.\n**Reason:** ${bl.reason || 'Not specified'}`,
    };
  }

  const settings = db.getGuildSettings(guild.id);
  const openTickets = db.getOpenTicketsByUser(guild.id, user.id);
  const maxTickets = settings.max_tickets_per_user || 3;

  if (openTickets.length >= maxTickets) {
    const list = openTickets.map((t) => `<#${t.channel_id}>`).join(', ');
    return {
      ok: false,
      error: `⚠️ You can only have **${maxTickets}** open tickets at a time.\nYour open tickets: ${list}`,
    };
  }

  const ticketNumber = db.nextTicketNumber(guild.id);
  const padded = String(ticketNumber).padStart(4, '0');
  const safeUser = user.username.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 12) || 'user';
  const channelName = `ticket-${padded}-${safeUser}`;

  const staffRoleId = getEffectiveStaffRoleId(guild.id, category);
  const parentId = (category && category.discord_category_id) || settings.default_category_id || null;

  let channel;
  try {
    channel = await guild.channels.create({
      name: channelName,
      type: ChannelType.GuildText,
      parent: parentId || undefined,
      topic: `Ticket #${padded} | Owner: ${user.tag} (${user.id})`,
      permissionOverwrites: buildTicketOverwrites(guild, user.id, staffRoleId),
    });
  } catch (err) {
    console.error('[OpenTicket]', err);
    return {
      ok: false,
      error: '❌ Could not create ticket channel. Please ask an administrator to check bot permissions.',
    };
  }

  const ticket = db.createTicket({
    ticketNumber,
    guildId: guild.id,
    channelId: channel.id,
    userId: user.id,
    categoryId: category ? category.id : null,
    subject,
    answers,
  });

  const welcomeEmbed = buildTicketWelcomeEmbed(ticket, user, category, guild);
  const controlRow = buildTicketControlRow(ticket);

  const mentionParts = [`${user}`];
  if (staffRoleId) mentionParts.push(`<@&${staffRoleId}>`);

  await channel.send({
    content: mentionParts.join(' '),
    embeds: [welcomeEmbed],
    components: [controlRow],
  });

  const logEmbed = new EmbedBuilder()
    .setColor(config.colors.success)
    .setTitle('🎫 New Ticket Opened')
    .addFields(
      { name: 'Ticket', value: `#${padded} (${channel})`, inline: true },
      { name: 'User', value: `${user} (\`${user.id}\`)`, inline: true },
      { name: 'Category', value: category ? category.name : 'General', inline: true }
    )
    .setTimestamp();

  if (subject) {
    logEmbed.addFields({ name: 'Subject', value: subject.slice(0, 500) });
  }

  await sendLog(guild, logEmbed);

  db.addAuditLog({
    guildId: guild.id,
    actorId: user.id,
    actorName: user.tag || user.username,
    source: 'discord',
    action: 'ticket.open',
    target: `Ticket #${padded}`,
    details: `Category: ${category ? category.name : 'General'}${subject ? ` | Subject: ${subject.slice(0, 120)}` : ''}`,
  });

  return { ok: true, ticket, channel };
}

async function claimTicket({ channel, member, ticket }) {
  if (ticket.status === 'closed') {
    return { ok: false, error: 'Cannot claim a closed ticket.' };
  }
  if (ticket.claimed_by) {
    return { ok: false, error: `This ticket is already claimed by <@${ticket.claimed_by}>.` };
  }

  const updated = db.updateTicket(ticket.id, {
    claimed_by: member.id,
    status: 'claimed',
  });

  await updateWelcomeMessage(channel, updated);

  const embed = new EmbedBuilder()
    .setColor(config.colors.success)
    .setDescription(`✋ This ticket has been claimed by **${member}**.`);
  await channel.send({ embeds: [embed] });

  db.addAuditLog({
    guildId: ticket.guild_id,
    actorId: member.id,
    actorName: member.user?.tag || member.displayName || member.id,
    source: 'discord',
    action: 'ticket.claim',
    target: `Ticket #${String(ticket.ticket_number).padStart(4, '0')}`,
    details: `Claimed by ${member.user?.tag || member.id}`,
  });

  return { ok: true, ticket: updated };
}

async function unclaimTicket({ channel, member, ticket }) {
  if (ticket.status === 'closed') {
    return { ok: false, error: 'Cannot modify a closed ticket.' };
  }
  if (!ticket.claimed_by) {
    return { ok: false, error: 'This ticket is not currently claimed.' };
  }

  const updated = db.updateTicket(ticket.id, {
    claimed_by: null,
    status: 'open',
  });

  await updateWelcomeMessage(channel, updated);

  const embed = new EmbedBuilder()
    .setColor(config.colors.warning)
    .setDescription(`🔓 **${member}** unclaimed this ticket.`);
  await channel.send({ embeds: [embed] });

  db.addAuditLog({
    guildId: ticket.guild_id,
    actorId: member.id,
    actorName: member.user?.tag || member.displayName || member.id,
    source: 'discord',
    action: 'ticket.unclaim',
    target: `Ticket #${String(ticket.ticket_number).padStart(4, '0')}`,
    details: `Unclaimed by ${member.user?.tag || member.id}`,
  });

  return { ok: true, ticket: updated };
}

async function setTicketPriority({ channel, ticket, priority, actor }) {
  const prio = config.priorities[priority];
  if (!prio) {
    return { ok: false, error: 'Invalid priority level.' };
  }

  const updated = db.updateTicket(ticket.id, { priority });
  await updateWelcomeMessage(channel, updated);

  const actorText = actor ? `**${actor}**` : '**Admin Panel**';
  const embed = new EmbedBuilder()
    .setColor(prio.color)
    .setDescription(`${prio.emoji} Ticket priority updated to **${prio.label}** by ${actorText}.`);
  await channel.send({ embeds: [embed] });

  db.addAuditLog({
    guildId: ticket.guild_id,
    actorId: actor ? actor.id : null,
    actorName: actor ? (actor.tag || actor.username) : 'Admin Panel',
    source: actor ? 'discord' : 'web',
    action: 'ticket.priority',
    target: `Ticket #${String(ticket.ticket_number).padStart(4, '0')}`,
    details: `Priority changed to ${prio.label}`,
  });

  return { ok: true, ticket: updated };
}

async function closeTicket({ channel, closedByUser, ticket, reason = 'Not specified' }) {
  if (ticket.status === 'closed') {
    return { ok: false, error: 'This ticket is already closed.' };
  }

  const category = ticket.category_id ? db.getCategoryById(ticket.category_id) : null;
  const transcript = await generateTranscript(channel, ticket, category ? category.name : 'General');

  const updated = db.updateTicket(ticket.id, {
    status: 'closed',
    close_reason: reason,
    closed_by: closedByUser.id,
    closed_at: Date.now(),
  });

  await channel.permissionOverwrites
    .edit(ticket.user_id, {
      ViewChannel: false,
      SendMessages: false,
    })
    .catch(() => {});

  const padded = String(ticket.ticket_number).padStart(4, '0');
  if (!channel.name.startsWith('closed-')) {
    await channel.setName(`closed-${padded}`).catch(() => {});
  }

  await updateWelcomeMessage(channel, updated);

  const closeEmbed = new EmbedBuilder()
    .setColor(config.colors.danger)
    .setTitle(`🔒 Ticket #${padded} Closed`)
    .addFields(
      { name: 'Closed By', value: `${closedByUser}`, inline: true },
      { name: 'Reason', value: reason || 'Not specified', inline: true }
    )
    .setTimestamp();

  await channel.send({
    embeds: [closeEmbed],
    components: [buildClosedTicketRow()],
  });

  const logEmbed = new EmbedBuilder()
    .setColor(config.colors.danger)
    .setTitle(`📄 Ticket #${padded} Transcript & Closure Log`)
    .addFields(
      { name: 'Ticket Owner', value: `<@${ticket.user_id}> (\`${ticket.user_id}\`)`, inline: true },
      { name: 'Closed By', value: `${closedByUser} (\`${closedByUser.id}\`)`, inline: true },
      { name: 'Claimed By', value: ticket.claimed_by ? `<@${ticket.claimed_by}>` : 'None', inline: true },
      { name: 'Category', value: category ? category.name : 'General', inline: true },
      { name: 'Reason', value: reason || 'Not specified', inline: false }
    )
    .setTimestamp();

  await sendTranscriptLog(channel.guild, logEmbed, transcript);

  try {
    const owner = await channel.client.users.fetch(ticket.user_id);
    if (owner) {
      const dmEmbed = new EmbedBuilder()
        .setColor(config.colors.primary)
        .setTitle(`🔒 Ticket #${padded} Closed`)
        .setDescription(
          `Your support ticket in **${channel.guild.name}** has been closed.\n**Reason:** ${reason || 'Not specified'}\n\nPlease rate the quality of support you received below:`
        )
        .setTimestamp();

      await owner.send({
        embeds: [dmEmbed],
        files: [transcript],
        components: [buildRatingRow(ticket.id)],
      });
    }
  } catch {
  }

  db.addAuditLog({
    guildId: ticket.guild_id,
    actorId: closedByUser.id,
    actorName: closedByUser.tag || closedByUser.username,
    source: closedByUser.id === channel.client.user.id ? 'web' : 'discord',
    action: 'ticket.close',
    target: `Ticket #${padded}`,
    details: `Reason: ${reason || 'Not specified'}`,
  });

  return { ok: true, ticket: updated };
}

async function reopenTicket({ channel, reopenedByUser, ticket }) {
  if (ticket.status !== 'closed') {
    return { ok: false, error: 'This ticket is already open.' };
  }

  const updated = db.updateTicket(ticket.id, {
    status: ticket.claimed_by ? 'claimed' : 'open',
    closed_at: null,
    closed_by: null,
    close_reason: null,
    last_activity_at: Date.now(),
    warned_inactivity: 0,
  });

  await channel.permissionOverwrites
    .edit(ticket.user_id, {
      ViewChannel: true,
      SendMessages: true,
      ReadMessageHistory: true,
      AttachFiles: true,
      EmbedLinks: true,
    })
    .catch(() => {});

  const padded = String(ticket.ticket_number).padStart(4, '0');
  await channel.setName(`ticket-${padded}`).catch(() => {});
  await updateWelcomeMessage(channel, updated);

  const embed = new EmbedBuilder()
    .setColor(config.colors.success)
    .setDescription(`🔓 Ticket reopened by **${reopenedByUser}**. (<@${ticket.user_id}>)`);
  await channel.send({ embeds: [embed] });

  db.addAuditLog({
    guildId: ticket.guild_id,
    actorId: reopenedByUser.id,
    actorName: reopenedByUser.tag || reopenedByUser.username,
    source: reopenedByUser.id === channel.client.user.id ? 'web' : 'discord',
    action: 'ticket.reopen',
    target: `Ticket #${padded}`,
    details: `Reopened for user ${ticket.user_id}`,
  });

  return { ok: true, ticket: updated };
}

async function deleteTicketChannel({ channel, deletedByUser, ticket }) {
  const padded = String(ticket.ticket_number).padStart(4, '0');
  const logEmbed = new EmbedBuilder()
    .setColor(config.colors.neutral)
    .setTitle(`🗑️ Ticket #${padded} Channel Deleted`)
    .addFields(
      { name: 'Deleted By', value: `${deletedByUser} (\`${deletedByUser.id}\`)`, inline: true },
      { name: 'Ticket Owner', value: `<@${ticket.user_id}>`, inline: true }
    )
    .setTimestamp();

  db.addAuditLog({
    guildId: ticket.guild_id,
    actorId: deletedByUser.id,
    actorName: deletedByUser.tag || deletedByUser.username,
    source: 'discord',
    action: 'ticket.delete',
    target: `Ticket #${padded}`,
    details: `Channel deleted`,
  });

  await sendLog(channel.guild, logEmbed);
  await channel.delete(`Ticket #${padded} deleted (${deletedByUser.tag})`).catch(() => {});
}

async function syncGuildPanel(client, guildId) {
  try {
    const settings = db.getGuildSettings(guildId);
    if (!settings.panel_channel_id || !settings.panel_message_id) {
      return { synced: false, reason: 'No active panel registered' };
    }
    const guild = client.guilds.cache.get(guildId);
    if (!guild) return { synced: false, reason: 'Guild not found' };

    const channel =
      guild.channels.cache.get(settings.panel_channel_id) ||
      (await guild.channels.fetch(settings.panel_channel_id).catch(() => null));
    if (!channel || !channel.isTextBased()) {
      return { synced: false, reason: 'Panel channel not found' };
    }

    const msg = await channel.messages.fetch(settings.panel_message_id).catch(() => null);
    if (!msg) {
      return { synced: false, reason: 'Panel message no longer exists' };
    }

    const categories = db.listVisibleCategories(guildId);
    const payload = buildPanelMessage(guild, settings, categories, settings.panel_style || 'auto');
    await msg.edit(payload);
    return { synced: true };
  } catch (err) {
    return { synced: false, reason: err.message };
  }
}

module.exports = {
  openTicket,
  claimTicket,
  unclaimTicket,
  setTicketPriority,
  closeTicket,
  reopenTicket,
  deleteTicketChannel,
  sendLog,
  sendTranscriptLog,
  updateWelcomeMessage,
  syncGuildPanel,
};
