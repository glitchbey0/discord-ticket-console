const {
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  ActionRowBuilder,
  StringSelectMenuBuilder,
  EmbedBuilder,
} = require('discord.js');
const db = require('../database/db');
const config = require('../config');
const { isStaff } = require('../utils/permissions');
const {
  openTicket,
  claimTicket,
  unclaimTicket,
  setTicketPriority,
  closeTicket,
  reopenTicket,
  deleteTicketChannel,
  sendLog,
} = require('../utils/ticketActions');
const { generateTranscript } = require('../utils/transcript');

function resolveCategoryForGuild(categoryIdRaw, guildId) {
  if (!categoryIdRaw || categoryIdRaw === 'default') return null;
  const id = Number(categoryIdRaw);
  if (!Number.isInteger(id) || id <= 0) return null;
  const cat = db.getCategoryById(id);
  if (!cat || cat.guild_id !== guildId) return null;
  return cat;
}

async function showTicketOpenModal(interaction, categoryIdRaw) {
  const category = resolveCategoryForGuild(categoryIdRaw, interaction.guildId);

  const bl = db.getBlacklistEntry(interaction.guildId, interaction.user.id);
  if (bl) {
    return interaction.reply({
      content: `🚫 You are blacklisted and cannot open support tickets.\n**Reason:** ${bl.reason || 'Not specified'}`,
      ephemeral: true,
    });
  }

  const modal = new ModalBuilder()
    .setCustomId(`ticket_modal:${category ? category.id : 'default'}`)
    .setTitle(category ? `${category.name.slice(0, 35)} Ticket` : 'Open Support Ticket');

  const subjectInput = new TextInputBuilder()
    .setCustomId('subject')
    .setLabel('Subject / How can we help?')
    .setPlaceholder('Briefly describe your issue or request...')
    .setStyle(TextInputStyle.Paragraph)
    .setRequired(true)
    .setMaxLength(1000);

  modal.addComponents(new ActionRowBuilder().addComponents(subjectInput));

  if (category) {
    let questions = [];
    try {
      questions = JSON.parse(category.questions_json || '[]');
    } catch {
      questions = [];
    }

    questions.slice(0, 4).forEach((q, idx) => {
      const input = new TextInputBuilder()
        .setCustomId(`q_${idx}`)
        .setLabel(String(q).slice(0, 45))
        .setStyle(TextInputStyle.Short)
        .setRequired(true)
        .setMaxLength(500);
      modal.addComponents(new ActionRowBuilder().addComponents(input));
    });
  }

  return interaction.showModal(modal);
}

async function handleButton(interaction) {
  const { customId } = interaction;

  if (customId.startsWith('ticket_open:')) {
    if (!interaction.guildId) return;
    const categoryIdRaw = customId.split(':')[1];
    return showTicketOpenModal(interaction, categoryIdRaw);
  }

  if (customId.startsWith('ticket_rate:')) {
    const [, ticketIdStr, starsStr] = customId.split(':');
    const ticketId = Number(ticketIdStr);
    const stars = Number(starsStr);
    if (!Number.isInteger(ticketId) || !Number.isInteger(stars) || stars < 1 || stars > 5) {
      return interaction.reply({ content: '❌ Invalid rating request.', ephemeral: true });
    }

    const ticket = db.getTicketById(ticketId);
    if (!ticket) {
      return interaction.reply({ content: '❌ Ticket record not found.', ephemeral: true });
    }
    if (ticket.user_id !== interaction.user.id) {
      return interaction.reply({ content: '⛔ Only the ticket owner can rate this ticket.', ephemeral: true });
    }

    db.saveRating({
      ticketId: ticket.id,
      guildId: ticket.guild_id,
      userId: interaction.user.id,
      staffId: ticket.claimed_by,
      rating: stars,
    });

    db.addAuditLog({
      guildId: ticket.guild_id,
      actorId: interaction.user.id,
      actorName: interaction.user.tag || interaction.user.username,
      source: 'discord',
      action: 'ticket.rate',
      target: `Ticket #${String(ticket.ticket_number).padStart(4, '0')}`,
      details: `${stars}/5 stars${ticket.claimed_by ? ` for staff ${ticket.claimed_by}` : ''}`,
    });

    await interaction.update({
      content: `✅ Thank you for your feedback! Your **${stars} ⭐** rating has been saved.`,
      components: [],
    });

    const guild = interaction.client.guilds.cache.get(ticket.guild_id);
    if (guild) {
      const padded = String(ticket.ticket_number).padStart(4, '0');
      const embed = new EmbedBuilder()
        .setColor(config.colors.warning)
        .setTitle('⭐ New Ticket Rating')
        .addFields(
          { name: 'Ticket', value: `#${padded}`, inline: true },
          { name: 'User', value: `<@${ticket.user_id}>`, inline: true },
          { name: 'Rating', value: `${'⭐'.repeat(stars)} (${stars}/5)`, inline: true },
          { name: 'Staff', value: ticket.claimed_by ? `<@${ticket.claimed_by}>` : 'None', inline: true }
        )
        .setTimestamp();
      await sendLog(guild, embed);
    }
    return;
  }

  if (!interaction.guildId) return;
  const ticket = db.getTicketByChannel(interaction.channelId);
  if (!ticket || ticket.guild_id !== interaction.guildId) {
    return interaction.reply({ content: '❌ This channel is not an active ticket.', ephemeral: true });
  }

  const category = ticket.category_id ? db.getCategoryById(ticket.category_id) : null;
  const staff = isStaff(interaction.member, interaction.guildId, category);

  if (customId === 'ticket_claim') {
    if (!staff) return interaction.reply({ content: '⛔ Only staff members can claim tickets.', ephemeral: true });
    const res = await claimTicket({ channel: interaction.channel, member: interaction.member, ticket });
    return interaction.reply({ content: res.ok ? '✅ Ticket claimed.' : `❌ ${res.error}`, ephemeral: true });
  }

  if (customId === 'ticket_unclaim') {
    if (!staff) return interaction.reply({ content: '⛔ Only staff members can unclaim tickets.', ephemeral: true });
    const res = await unclaimTicket({ channel: interaction.channel, member: interaction.member, ticket });
    return interaction.reply({ content: res.ok ? '✅ Ticket unclaimed.' : `❌ ${res.error}`, ephemeral: true });
  }

  if (customId === 'ticket_priority_menu') {
    if (!staff) return interaction.reply({ content: '⛔ Only staff members can change priority.', ephemeral: true });
    const select = new StringSelectMenuBuilder()
      .setCustomId('ticket_priority_select')
      .setPlaceholder('Select priority level...')
      .addOptions([
        { label: 'Low', value: 'low', emoji: '🟢' },
        { label: 'Normal', value: 'normal', emoji: '🟡' },
        { label: 'High', value: 'high', emoji: '🟠' },
        { label: 'Urgent', value: 'urgent', emoji: '🔴' },
      ]);
    return interaction.reply({
      content: '🚦 Choose a new priority level:',
      components: [new ActionRowBuilder().addComponents(select)],
      ephemeral: true,
    });
  }

  if (customId === 'ticket_close_prompt') {
    if (!staff && interaction.user.id !== ticket.user_id) {
      return interaction.reply({ content: '⛔ You do not have permission to close this ticket.', ephemeral: true });
    }
    const modal = new ModalBuilder().setCustomId('ticket_close_modal').setTitle('Close Ticket');
    const reasonInput = new TextInputBuilder()
      .setCustomId('close_reason')
      .setLabel('Closure Reason (Optional)')
      .setPlaceholder('Issue resolved, closing ticket...')
      .setStyle(TextInputStyle.Paragraph)
      .setRequired(false)
      .setMaxLength(500);
    modal.addComponents(new ActionRowBuilder().addComponents(reasonInput));
    return interaction.showModal(modal);
  }

  if (customId === 'ticket_reopen') {
    if (!staff) return interaction.reply({ content: '⛔ Only staff members can reopen tickets.', ephemeral: true });
    const res = await reopenTicket({ channel: interaction.channel, reopenedByUser: interaction.user, ticket });
    return interaction.reply({ content: res.ok ? '🔓 Ticket reopened.' : `❌ ${res.error}`, ephemeral: true });
  }

  if (customId === 'ticket_transcript_now') {
    if (!staff) return interaction.reply({ content: '⛔ Only staff members can generate transcripts.', ephemeral: true });
    await interaction.deferReply({ ephemeral: true });
    const file = await generateTranscript(interaction.channel, ticket, category ? category.name : 'General');
    return interaction.editReply({ content: '📄 HTML Transcript:', files: [file] });
  }

  if (customId === 'ticket_delete') {
    if (!staff) return interaction.reply({ content: '⛔ Only staff members can delete channels.', ephemeral: true });
    await interaction.reply({ content: '🗑️ Deleting channel...', ephemeral: true });
    return deleteTicketChannel({ channel: interaction.channel, deletedByUser: interaction.user, ticket });
  }
}

async function handleSelectMenu(interaction) {
  if (!interaction.guildId) return;

  if (interaction.customId === 'ticket_category_select') {
    const categoryIdRaw = interaction.values[0];
    return showTicketOpenModal(interaction, categoryIdRaw);
  }

  if (interaction.customId === 'ticket_priority_select') {
    const ticket = db.getTicketByChannel(interaction.channelId);
    if (!ticket || ticket.guild_id !== interaction.guildId) {
      return interaction.reply({ content: '❌ Active ticket not found.', ephemeral: true });
    }
    const category = ticket.category_id ? db.getCategoryById(ticket.category_id) : null;
    if (!isStaff(interaction.member, interaction.guildId, category)) {
      return interaction.reply({ content: '⛔ Only staff members can change priority.', ephemeral: true });
    }

    const priority = interaction.values[0];
    const res = await setTicketPriority({
      channel: interaction.channel,
      ticket,
      priority,
      actor: interaction.user,
    });
    return interaction.update({
      content: res.ok ? '✅ Priority updated.' : `❌ ${res.error}`,
      components: [],
    });
  }
}

async function handleModal(interaction) {
  if (!interaction.guildId) return;

  if (interaction.customId.startsWith('ticket_modal:')) {
    const categoryIdRaw = interaction.customId.split(':')[1];
    const category = resolveCategoryForGuild(categoryIdRaw, interaction.guildId);

    const subject = interaction.fields.getTextInputValue('subject');
    const answers = [];

    if (category) {
      let questions = [];
      try {
        questions = JSON.parse(category.questions_json || '[]');
      } catch {
        questions = [];
      }
      questions.slice(0, 4).forEach((q, idx) => {
        try {
          const val = interaction.fields.getTextInputValue(`q_${idx}`);
          answers.push({ question: q, answer: val });
        } catch {
        }
      });
    }

    await interaction.deferReply({ ephemeral: true });
    const res = await openTicket({
      guild: interaction.guild,
      user: interaction.user,
      category,
      subject,
      answers,
    });

    if (!res.ok) {
      return interaction.editReply({ content: res.error });
    }

    return interaction.editReply({
      content: `✅ Your support ticket has been created: ${res.channel}`,
    });
  }

  if (interaction.customId === 'ticket_close_modal') {
    const ticket = db.getTicketByChannel(interaction.channelId);
    if (!ticket || ticket.guild_id !== interaction.guildId) {
      return interaction.reply({ content: '❌ Ticket record not found.', ephemeral: true });
    }
    const category = ticket.category_id ? db.getCategoryById(ticket.category_id) : null;
    const staff = isStaff(interaction.member, interaction.guildId, category);
    if (!staff && interaction.user.id !== ticket.user_id) {
      return interaction.reply({ content: '⛔ You do not have permission to close this ticket.', ephemeral: true });
    }

    const reason = interaction.fields.getTextInputValue('close_reason') || 'Not specified';
    await interaction.deferReply({ ephemeral: true });
    const res = await closeTicket({
      channel: interaction.channel,
      closedByUser: interaction.user,
      ticket,
      reason,
    });
    return interaction.editReply({ content: res.ok ? '🔒 Ticket closed.' : `❌ ${res.error}` });
  }
}

async function handleInteraction(interaction) {
  try {
    if (interaction.isChatInputCommand()) {
      if (!interaction.guildId) {
        return interaction.reply({ content: '❌ Commands can only be used in a server.', ephemeral: true });
      }
      const command = interaction.client.commands.get(interaction.commandName);
      if (!command) return;
      await command.execute(interaction);
    } else if (interaction.isButton()) {
      await handleButton(interaction);
    } else if (interaction.isStringSelectMenu()) {
      await handleSelectMenu(interaction);
    } else if (interaction.isModalSubmit()) {
      await handleModal(interaction);
    }
  } catch (err) {
    console.error('[Interaction Error]', err);
    const msg = '❌ An unexpected error occurred while processing this action.';
    if (interaction.replied || interaction.deferred) {
      await interaction.followUp({ content: msg, ephemeral: true }).catch(() => {});
    } else {
      await interaction.reply({ content: msg, ephemeral: true }).catch(() => {});
    }
  }
}

module.exports = { handleInteraction };
