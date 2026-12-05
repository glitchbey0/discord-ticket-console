const { SlashCommandBuilder, PermissionFlagsBits, EmbedBuilder } = require('discord.js');
const db = require('../database/db');
const config = require('../config');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('blacklist')
    .setDescription('Manage users blocked from opening tickets')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand((sub) =>
      sub
        .setName('add')
        .setDescription('Add a user to the ticket blacklist')
        .addUserOption((opt) => opt.setName('user').setDescription('User').setRequired(true))
        .addStringOption((opt) => opt.setName('reason').setDescription('Blacklist reason'))
    )
    .addSubcommand((sub) =>
      sub
        .setName('remove')
        .setDescription('Remove a user from the ticket blacklist')
        .addUserOption((opt) => opt.setName('user').setDescription('User').setRequired(true))
    )
    .addSubcommand((sub) => sub.setName('list').setDescription('List all blacklisted users')),

  async execute(interaction) {
    const sub = interaction.options.getSubcommand();

    if (sub === 'add') {
      const user = interaction.options.getUser('user');
      const reason = interaction.options.getString('reason') || 'Not specified';
      db.addBlacklist(interaction.guildId, user.id, reason, interaction.user.id);
      db.addAuditLog({
        guildId: interaction.guildId,
        actorId: interaction.user.id,
        actorName: interaction.user.tag,
        source: 'discord',
        action: 'blacklist.add',
        target: `${user.tag} (${user.id})`,
        details: `Reason: ${reason}`,
      });
      return interaction.reply({
        content: `🚫 ${user} has been blacklisted. **Reason:** ${reason}`,
        ephemeral: true,
      });
    }

    if (sub === 'remove') {
      const user = interaction.options.getUser('user');
      const removed = db.removeBlacklist(interaction.guildId, user.id);
      if (removed) {
        db.addAuditLog({
          guildId: interaction.guildId,
          actorId: interaction.user.id,
          actorName: interaction.user.tag,
          source: 'discord',
          action: 'blacklist.remove',
          target: `${user.tag} (${user.id})`,
        });
      }
      return interaction.reply({
        content: removed ? `✅ ${user} removed from the blacklist.` : `ℹ️ ${user} is not blacklisted.`,
        ephemeral: true,
      });
    }

    if (sub === 'list') {
      const rows = db.listBlacklist(interaction.guildId);
      if (rows.length === 0) {
        return interaction.reply({ content: 'ℹ️ The blacklist is empty.', ephemeral: true });
      }
      const embed = new EmbedBuilder()
        .setColor(config.colors.danger)
        .setTitle('🚫 Ticket Blacklist')
        .setDescription(
          rows.map((r) => `• <@${r.user_id}> (\`${r.user_id}\`) — *${r.reason || 'No reason'}*`).join('\n')
        );
      return interaction.reply({ embeds: [embed], ephemeral: true });
    }
  },
};
