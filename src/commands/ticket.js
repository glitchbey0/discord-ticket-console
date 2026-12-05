const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const db = require('../database/db');
const config = require('../config');
const { isStaff } = require('../utils/permissions');
const {
  claimTicket,
  unclaimTicket,
  setTicketPriority,
  closeTicket,
  reopenTicket,
} = require('../utils/ticketActions');
const { generateTranscript } = require('../utils/transcript');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('ticket')
    .setDescription('Manage the current ticket channel')
    .addSubcommand((sub) =>
      sub
        .setName('add')
        .setDescription('Add a user to this ticket')
        .addUserOption((opt) => opt.setName('user').setDescription('User to add').setRequired(true))
    )
    .addSubcommand((sub) =>
      sub
        .setName('remove')
        .setDescription('Remove a user from this ticket')
        .addUserOption((opt) => opt.setName('user').setDescription('User to remove').setRequired(true))
    )
    .addSubcommand((sub) => sub.setName('claim').setDescription('Claim this ticket'))
    .addSubcommand((sub) => sub.setName('unclaim').setDescription('Unclaim this ticket'))
    .addSubcommand((sub) =>
      sub
        .setName('priority')
        .setDescription('Change ticket priority')
        .addStringOption((opt) =>
          opt
            .setName('level')
            .setDescription('New priority level')
            .setRequired(true)
            .addChoices(
              { name: '🟢 Low', value: 'low' },
              { name: '🟡 Normal', value: 'normal' },
              { name: '🟠 High', value: 'high' },
              { name: '🔴 Urgent', value: 'urgent' }
            )
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName('rename')
        .setDescription('Rename this ticket channel')
        .addStringOption((opt) => opt.setName('name').setDescription('New channel name').setRequired(true))
    )
    .addSubcommand((sub) =>
      sub
        .setName('close')
        .setDescription('Close this ticket')
        .addStringOption((opt) => opt.setName('reason').setDescription('Closure reason'))
    )
    .addSubcommand((sub) => sub.setName('reopen').setDescription('Reopen a closed ticket'))
    .addSubcommand((sub) => sub.setName('transcript').setDescription('Generate an HTML transcript of this ticket'))
    .addSubcommand((sub) => sub.setName('info').setDescription('Show detailed ticket information')),

  async execute(interaction) {
    const ticket = db.getTicketByChannel(interaction.channelId);
    if (!ticket) {
      return interaction.reply({ content: '❌ This command can only be used inside a ticket channel.', ephemeral: true });
    }

    const category = ticket.category_id ? db.getCategoryById(ticket.category_id) : null;
    const staff = isStaff(interaction.member, interaction.guildId, category);
    const sub = interaction.options.getSubcommand();

    const staffOnlySubs = ['add', 'remove', 'claim', 'unclaim', 'priority', 'rename', 'reopen'];
    if (staffOnlySubs.includes(sub) && !staff) {
      return interaction.reply({ content: '⛔ You must be a staff member to use this command.', ephemeral: true });
    }

    if (sub === 'close' && !staff && interaction.user.id !== ticket.user_id) {
      return interaction.reply({ content: '⛔ Only the ticket owner or staff can close this ticket.', ephemeral: true });
    }

    if (sub === 'add') {
      const target = interaction.options.getUser('user');
      await interaction.channel.permissionOverwrites.edit(target.id, {
        ViewChannel: true,
        SendMessages: true,
        ReadMessageHistory: true,
        AttachFiles: true,
      });
      db.addAuditLog({
        guildId: interaction.guildId,
        actorId: interaction.user.id,
        actorName: interaction.user.tag,
        source: 'discord',
        action: 'ticket.add_member',
        target: `Ticket #${String(ticket.ticket_number).padStart(4, '0')}`,
        details: `Added ${target.tag} (${target.id})`,
      });
      return interaction.reply({ content: `✅ ${target} has been added to the ticket.` });
    }

    if (sub === 'remove') {
      const target = interaction.options.getUser('user');
      if (target.id === ticket.user_id || target.id === interaction.client.user.id) {
        return interaction.reply({ content: '❌ You cannot remove the ticket owner or the bot.', ephemeral: true });
      }
      await interaction.channel.permissionOverwrites.delete(target.id).catch(() => {});
      db.addAuditLog({
        guildId: interaction.guildId,
        actorId: interaction.user.id,
        actorName: interaction.user.tag,
        source: 'discord',
        action: 'ticket.remove_member',
        target: `Ticket #${String(ticket.ticket_number).padStart(4, '0')}`,
        details: `Removed ${target.tag} (${target.id})`,
      });
      return interaction.reply({ content: `🗑️ ${target} has been removed from the ticket.` });
    }

    if (sub === 'claim') {
      const res = await claimTicket({ channel: interaction.channel, member: interaction.member, ticket });
      return interaction.reply({ content: res.ok ? '✅ Ticket claimed.' : `❌ ${res.error}`, ephemeral: true });
    }

    if (sub === 'unclaim') {
      const res = await unclaimTicket({ channel: interaction.channel, member: interaction.member, ticket });
      return interaction.reply({ content: res.ok ? '✅ Ticket unclaimed.' : `❌ ${res.error}`, ephemeral: true });
    }

    if (sub === 'priority') {
      const priority = interaction.options.getString('level');
      const res = await setTicketPriority({
        channel: interaction.channel,
        ticket,
        priority,
        actor: interaction.user,
      });
      return interaction.reply({ content: res.ok ? '✅ Priority updated.' : `❌ ${res.error}`, ephemeral: true });
    }

    if (sub === 'rename') {
      const sanitized = interaction.options.getString('name').toLowerCase().replace(/[^a-z0-9-_]/g, '-').replace(/^-+|-+$/g, '').slice(0, 90);
      const newName = sanitized || `ticket-${String(ticket.ticket_number).padStart(4, '0')}`;
      await interaction.channel.setName(newName);
      db.addAuditLog({
        guildId: interaction.guildId,
        actorId: interaction.user.id,
        actorName: interaction.user.tag,
        source: 'discord',
        action: 'ticket.rename',
        target: `Ticket #${String(ticket.ticket_number).padStart(4, '0')}`,
        details: `Renamed to #${newName}`,
      });
      return interaction.reply({ content: `✏️ Channel renamed to \`#${newName}\`.` });
    }

    if (sub === 'close') {
      const reason = interaction.options.getString('reason') || 'Not specified';
      await interaction.deferReply({ ephemeral: true });
      const res = await closeTicket({
        channel: interaction.channel,
        closedByUser: interaction.user,
        ticket,
        reason,
      });
      return interaction.editReply({ content: res.ok ? '🔒 Ticket closed.' : `❌ ${res.error}` });
    }

    if (sub === 'reopen') {
      const res = await reopenTicket({
        channel: interaction.channel,
        reopenedByUser: interaction.user,
        ticket,
      });
      return interaction.reply({ content: res.ok ? '🔓 Ticket reopened.' : `❌ ${res.error}`, ephemeral: true });
    }

    if (sub === 'transcript') {
      await interaction.deferReply();
      const file = await generateTranscript(interaction.channel, ticket, category ? category.name : 'General');
      return interaction.editReply({ content: '📄 HTML transcript generated:', files: [file] });
    }

    if (sub === 'info') {
      const prio = config.priorities[ticket.priority] || config.priorities.normal;
      const padded = String(ticket.ticket_number).padStart(4, '0');
      const embed = new EmbedBuilder()
        .setColor(prio.color)
        .setTitle(`ℹ️ Ticket #${padded} Info`)
        .addFields(
          { name: 'Owner', value: `<@${ticket.user_id}> (\`${ticket.user_id}\`)`, inline: true },
          { name: 'Status', value: ticket.status, inline: true },
          { name: 'Priority', value: `${prio.emoji} ${prio.label}`, inline: true },
          { name: 'Category', value: category ? category.name : 'General', inline: true },
          { name: 'Claimed By', value: ticket.claimed_by ? `<@${ticket.claimed_by}>` : 'None', inline: true },
          { name: 'Created', value: `<t:${Math.floor(ticket.created_at / 1000)}:F>`, inline: true }
        );
      return interaction.reply({ embeds: [embed], ephemeral: true });
    }
  },
};
