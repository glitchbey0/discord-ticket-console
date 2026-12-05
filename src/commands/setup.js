const { SlashCommandBuilder, PermissionFlagsBits, ChannelType, EmbedBuilder } = require('discord.js');
const db = require('../database/db');
const config = require('../config');
const { syncGuildPanel } = require('../utils/ticketActions');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('setup')
    .setDescription('Configure ticket bot settings for this server')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand((sub) =>
      sub
        .setName('config')
        .setDescription('Update server ticket settings')
        .addRoleOption((opt) => opt.setName('staff_role').setDescription('Primary staff role for tickets'))
        .addChannelOption((opt) =>
          opt
            .setName('log_channel')
            .setDescription('Channel for ticket open/close/rating logs')
            .addChannelTypes(ChannelType.GuildText)
        )
        .addChannelOption((opt) =>
          opt
            .setName('transcript_channel')
            .setDescription('Channel where HTML transcripts are sent')
            .addChannelTypes(ChannelType.GuildText)
        )
        .addChannelOption((opt) =>
          opt
            .setName('default_category')
            .setDescription('Default Discord category for new ticket channels')
            .addChannelTypes(ChannelType.GuildCategory)
        )
        .addIntegerOption((opt) =>
          opt
            .setName('max_tickets')
            .setDescription('Max open tickets per user (1-10)')
            .setMinValue(1)
            .setMaxValue(10)
        )
        .addIntegerOption((opt) =>
          opt
            .setName('auto_close_hours')
            .setDescription('Hours of inactivity before auto-close (0 = disabled)')
            .setMinValue(0)
            .setMaxValue(720)
        )
        .addStringOption((opt) => opt.setName('panel_title').setDescription('Ticket panel embed title'))
        .addStringOption((opt) => opt.setName('panel_description').setDescription('Ticket panel embed description'))
        .addStringOption((opt) => opt.setName('panel_footer').setDescription('Ticket panel embed footer text'))
    )
    .addSubcommand((sub) => sub.setName('view').setDescription('View current server ticket settings')),

  async execute(interaction) {
    const sub = interaction.options.getSubcommand();

    if (sub === 'config') {
      const updates = {
        staff_role_id: interaction.options.getRole('staff_role')?.id,
        log_channel_id: interaction.options.getChannel('log_channel')?.id,
        transcript_channel_id: interaction.options.getChannel('transcript_channel')?.id,
        default_category_id: interaction.options.getChannel('default_category')?.id,
        max_tickets_per_user: interaction.options.getInteger('max_tickets') ?? undefined,
        auto_close_hours: interaction.options.getInteger('auto_close_hours') ?? undefined,
        panel_title: interaction.options.getString('panel_title') ?? undefined,
        panel_description: interaction.options.getString('panel_description') ?? undefined,
        panel_footer: interaction.options.getString('panel_footer') ?? undefined,
      };

      const settings = db.updateGuildSettings(interaction.guildId, updates);
      await syncGuildPanel(interaction.client, interaction.guildId);
      db.addAuditLog({
        guildId: interaction.guildId,
        actorId: interaction.user.id,
        actorName: interaction.user.tag,
        source: 'discord',
        action: 'settings.update',
        target: 'Server Config',
      });
      const embed = buildSettingsEmbed(settings, interaction.guild);
      embed.setTitle('✅ Ticket Settings Updated').setColor(config.colors.success);
      return interaction.reply({ embeds: [embed], ephemeral: true });
    }

    if (sub === 'view') {
      const settings = db.getGuildSettings(interaction.guildId);
      const embed = buildSettingsEmbed(settings, interaction.guild);
      return interaction.reply({ embeds: [embed], ephemeral: true });
    }
  },
};

function buildSettingsEmbed(settings, guild) {
  return new EmbedBuilder()
    .setColor(config.colors.primary)
    .setTitle('⚙️ Server Ticket Settings')
    .addFields(
      {
        name: '🛡️ Staff Role',
        value: settings.staff_role_id ? `<@&${settings.staff_role_id}>` : '*Not set*',
        inline: true,
      },
      {
        name: '📋 Log Channel',
        value: settings.log_channel_id ? `<#${settings.log_channel_id}>` : '*Not set*',
        inline: true,
      },
      {
        name: '📄 Transcript Channel',
        value: settings.transcript_channel_id ? `<#${settings.transcript_channel_id}>` : '*Same as log channel*',
        inline: true,
      },
      {
        name: '📁 Default Category',
        value: settings.default_category_id ? `<#${settings.default_category_id}>` : '*None*',
        inline: true,
      },
      {
        name: '🔢 Max Open Tickets',
        value: `${settings.max_tickets_per_user || 3} per user`,
        inline: true,
      },
      {
        name: '⏱️ Auto-Close',
        value: settings.auto_close_hours > 0 ? `${settings.auto_close_hours} hours` : 'Disabled',
        inline: true,
      }
    )
    .setFooter({ text: guild.name, iconURL: guild.iconURL() || undefined })
    .setTimestamp();
}
