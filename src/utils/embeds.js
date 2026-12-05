const {
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  StringSelectMenuBuilder,
  ContainerBuilder,
  SectionBuilder,
  TextDisplayBuilder,
  SeparatorBuilder,
  SeparatorSpacingSize,
  MessageFlags,
} = require('discord.js');
const config = require('../config');

function buildPanelMessage(guild, settings, categories, mode = 'auto') {
  const title = settings.panel_title || '🎫 Support Center';
  const description =
    settings.panel_description ||
    'Select a category below to open a support ticket. Our staff team will assist you shortly.';

  if (mode === 'sections') {
    const container = new ContainerBuilder().setAccentColor(config.colors.primary);

    container.addTextDisplayComponents(
      new TextDisplayBuilder().setContent(`## ${title}\n${description}`)
    );

    const list =
      categories.length > 0
        ? categories.slice(0, 10)
        : [{ id: 'default', name: 'General Support', emoji: '🎫', description: 'Open a general support ticket' }];

    list.forEach((cat) => {
      container.addSeparatorComponents(
        new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small)
      );

      const section = new SectionBuilder()
        .addTextDisplayComponents(
          new TextDisplayBuilder().setContent(`**${cat.name}**\n${cat.description || 'General support ticket'}`)
        )
        .setButtonAccessory(
          new ButtonBuilder()
            .setCustomId(`ticket_open:${cat.id}`)
            .setLabel(cat.name.slice(0, 80))
            .setEmoji(cat.emoji || '🎫')
            .setStyle(ButtonStyle.Secondary)
        );

      container.addSectionComponents(section);
    });

    return {
      components: [container],
      flags: MessageFlags.IsComponentsV2,
    };
  }

  const embed = new EmbedBuilder()
    .setColor(config.colors.primary)
    .setTitle(title)
    .setDescription(description)
    .setFooter({
      text: settings.panel_footer || `${guild.name} • Advanced Ticket System`,
      iconURL: guild.iconURL() || undefined,
    })
    .setTimestamp();

  const showCategories = settings.show_categories === undefined || settings.show_categories === null ? 1 : Number(settings.show_categories);

  if (showCategories && categories.length > 0) {
    const listText = categories
      .map((c) => `${c.emoji || '🎫'} **${c.name}** — ${c.description || 'General support'}`)
      .join('\n');
    embed.addFields({ name: '📂 Categories', value: listText });
  }

  const useSelect = mode === 'select' || (mode === 'auto' && categories.length > 5);
  const components = [];

  if (useSelect) {
    const options =
      categories.length > 0
        ? categories.slice(0, 25).map((cat) => ({
            label: cat.name.slice(0, 100),
            description: (cat.description || 'Create a support ticket').slice(0, 100),
            value: String(cat.id),
            emoji: cat.emoji || '🎫',
          }))
        : [
            {
              label: 'General Support',
              description: 'Open a general support ticket',
              value: 'default',
              emoji: '🎫',
            },
          ];

    const select = new StringSelectMenuBuilder()
      .setCustomId('ticket_category_select')
      .setPlaceholder('Select a support category...')
      .addOptions(options);
    components.push(new ActionRowBuilder().addComponents(select));
  } else if (categories.length === 0) {
    components.push(
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId('ticket_open:default')
          .setLabel('Open Support Ticket')
          .setEmoji('🎫')
          .setStyle(ButtonStyle.Primary)
      )
    );
  } else {
    const capped = categories.slice(0, 25);
    for (let i = 0; i < capped.length; i += 5) {
      const row = new ActionRowBuilder();
      for (const cat of capped.slice(i, i + 5)) {
        row.addComponents(
          new ButtonBuilder()
            .setCustomId(`ticket_open:${cat.id}`)
            .setLabel(cat.name.slice(0, 80))
            .setEmoji(cat.emoji || '🎫')
            .setStyle(ButtonStyle.Primary)
        );
      }
      components.push(row);
    }
  }

  return { embeds: [embed], components };
}

function buildTicketWelcomeEmbed(ticket, user, category, guild) {
  const prio = config.priorities[ticket.priority] || config.priorities.normal;
  const ticketNum = String(ticket.ticket_number).padStart(4, '0');

  const embed = new EmbedBuilder()
    .setColor(prio.color)
    .setTitle(`🎫 Ticket #${ticketNum}`)
    .setDescription(
      (category && category.welcome_message) ||
        `Hello ${user}, your support ticket has been created. Our staff team will assist you shortly.`
    )
    .addFields(
      { name: '👤 Ticket Owner', value: `${user} (\`${user.id}\`)`, inline: true },
      { name: '📂 Category', value: category ? `${category.emoji || '🎫'} ${category.name}` : '🎫 General', inline: true },
      { name: '🚦 Priority', value: `${prio.emoji} ${prio.label}`, inline: true },
      {
        name: '🛡️ Claimed By',
        value: ticket.claimed_by ? `<@${ticket.claimed_by}>` : '*Unclaimed*',
        inline: true,
      },
      { name: '📌 Status', value: ticket.status === 'closed' ? '🔒 Closed' : '🟢 Open', inline: true }
    )
    .setFooter({ text: guild.name, iconURL: guild.iconURL() || undefined })
    .setTimestamp(ticket.created_at);

  if (ticket.subject) {
    embed.addFields({ name: '📝 Subject', value: ticket.subject.slice(0, 1024) });
  }

  try {
    const answers = JSON.parse(ticket.answers_json || '[]');
    for (const ans of answers) {
      if (ans.question && ans.answer) {
        embed.addFields({
          name: `❓ ${ans.question.slice(0, 250)}`,
          value: ans.answer.slice(0, 1024),
        });
      }
    }
  } catch {
  }

  return embed;
}

function buildTicketControlRow(ticket) {
  const isClaimed = Boolean(ticket.claimed_by);
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(isClaimed ? 'ticket_unclaim' : 'ticket_claim')
      .setLabel(isClaimed ? 'Unclaim' : 'Claim')
      .setEmoji(isClaimed ? '🔓' : '✋')
      .setStyle(isClaimed ? ButtonStyle.Secondary : ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId('ticket_priority_menu')
      .setLabel('Priority')
      .setEmoji('🚦')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('ticket_close_prompt')
      .setLabel('Close Ticket')
      .setEmoji('🔒')
      .setStyle(ButtonStyle.Danger)
  );
}

function buildClosedTicketRow() {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('ticket_reopen')
      .setLabel('Reopen')
      .setEmoji('🔓')
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId('ticket_transcript_now')
      .setLabel('Transcript')
      .setEmoji('📄')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('ticket_delete')
      .setLabel('Delete Channel')
      .setEmoji('🗑️')
      .setStyle(ButtonStyle.Danger)
  );
}

function buildRatingRow(ticketId) {
  const row = new ActionRowBuilder();
  for (let i = 1; i <= 5; i++) {
    row.addComponents(
      new ButtonBuilder()
        .setCustomId(`ticket_rate:${ticketId}:${i}`)
        .setLabel(`${i} ⭐`)
        .setStyle(i >= 4 ? ButtonStyle.Success : i === 3 ? ButtonStyle.Primary : ButtonStyle.Secondary)
    );
  }
  return row;
}

module.exports = {
  buildPanelMessage,
  buildTicketWelcomeEmbed,
  buildTicketControlRow,
  buildClosedTicketRow,
  buildRatingRow,
};
