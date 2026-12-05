const { SlashCommandBuilder, PermissionFlagsBits, ChannelType } = require('discord.js');
const db = require('../database/db');
const { buildPanelMessage } = require('../utils/embeds');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('panel')
    .setDescription('Send the ticket creation panel to a channel')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addChannelOption((opt) =>
      opt
        .setName('channel')
        .setDescription('Target channel (defaults to current channel)')
        .addChannelTypes(ChannelType.GuildText)
    )
    .addStringOption((opt) =>
      opt
        .setName('style')
        .setDescription('Panel component style')
        .addChoices(
          { name: 'Auto (buttons up to 5, otherwise dropdown)', value: 'auto' },
          { name: 'Buttons', value: 'buttons' },
          { name: 'Dropdown Select Menu', value: 'select' },
          { name: 'Sections (Cards + Right Buttons)', value: 'sections' }
        )
    ),

  async execute(interaction) {
    const channel = interaction.options.getChannel('channel') || interaction.channel;
    const mode = interaction.options.getString('style') || 'auto';

    const settings = db.getGuildSettings(interaction.guildId);
    const categories = db.listVisibleCategories(interaction.guildId);

    const payload = buildPanelMessage(interaction.guild, settings, categories, mode);
    const msg = await channel.send(payload);

    db.updateGuildSettings(interaction.guildId, {
      panel_channel_id: channel.id,
      panel_message_id: msg.id,
      panel_style: mode,
    });

    db.addAuditLog({
      guildId: interaction.guildId,
      actorId: interaction.user.id,
      actorName: interaction.user.tag,
      source: 'discord',
      action: 'panel.send',
      target: `#${channel.name}`,
      details: `Style: ${mode}`,
    });

    return interaction.reply({
      content: `✅ Ticket panel sent to ${channel}. Future category changes will update this panel automatically.`,
      ephemeral: true,
    });
  },
};
