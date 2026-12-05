const { SlashCommandBuilder, PermissionFlagsBits, ChannelType, EmbedBuilder } = require('discord.js');
const db = require('../database/db');
const config = require('../config');
const { syncGuildPanel } = require('../utils/ticketActions');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('category')
    .setDescription('Manage ticket categories')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand((sub) =>
      sub
        .setName('add')
        .setDescription('Add a new ticket category')
        .addStringOption((opt) => opt.setName('name').setDescription('Category name (e.g. Technical Support)').setRequired(true))
        .addStringOption((opt) => opt.setName('emoji').setDescription('Category emoji (e.g. 🛠️)'))
        .addStringOption((opt) => opt.setName('description').setDescription('Short description shown in panel'))
        .addChannelOption((opt) =>
          opt
            .setName('discord_category')
            .setDescription('Discord category where these tickets will be created')
            .addChannelTypes(ChannelType.GuildCategory)
        )
        .addRoleOption((opt) => opt.setName('staff_role').setDescription('Custom staff role for this category'))
        .addStringOption((opt) => opt.setName('welcome_message').setDescription('Custom welcome message inside ticket'))
        .addStringOption((opt) =>
          opt
            .setName('questions')
            .setDescription('Extra modal questions separated by | (up to 4, e.g. Server Name | Error Code)')
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName('remove')
        .setDescription('Remove a ticket category')
        .addStringOption((opt) => opt.setName('name').setDescription('Category name to remove').setRequired(true))
    )
    .addSubcommand((sub) => sub.setName('list').setDescription('List all ticket categories')),

  async execute(interaction) {
    const sub = interaction.options.getSubcommand();

    if (sub === 'add') {
      const name = interaction.options.getString('name').trim();
      const existing = db.getCategoryByName(interaction.guildId, name);
      if (existing) {
        return interaction.reply({
          content: `❌ A category named **${name}** already exists.`,
          ephemeral: true,
        });
      }

      const rawQuestions = interaction.options.getString('questions') || '';
      const questions = rawQuestions
        .split('|')
        .map((q) => q.trim())
        .filter(Boolean)
        .slice(0, 4);

      const category = db.createCategory({
        guildId: interaction.guildId,
        name,
        emoji: interaction.options.getString('emoji') || '🎫',
        description: interaction.options.getString('aciklama') || interaction.options.getString('description') || 'General support ticket',
        discordCategoryId: interaction.options.getChannel('discord_category')?.id || null,
        staffRoleId: interaction.options.getRole('staff_role')?.id || null,
        welcomeMessage: interaction.options.getString('welcome_message') || null,
        questions,
      });

      await syncGuildPanel(interaction.client, interaction.guildId);

      db.addAuditLog({
        guildId: interaction.guildId,
        actorId: interaction.user.id,
        actorName: interaction.user.tag,
        source: 'discord',
        action: 'category.create',
        target: category.name,
        details: `Emoji: ${category.emoji}`,
      });

      const embed = new EmbedBuilder()
        .setColor(config.colors.success)
        .setTitle('✅ Category Added')
        .addFields(
          { name: 'Category', value: `${category.emoji} **${category.name}**`, inline: true },
          { name: 'Description', value: category.description, inline: true },
          { name: 'Extra Questions', value: questions.length ? questions.join('\n') : 'Subject only' }
        );

      return interaction.reply({ embeds: [embed], ephemeral: true });
    }

    if (sub === 'remove') {
      const name = interaction.options.getString('name').trim();
      const existing = db.getCategoryByName(interaction.guildId, name);
      if (!existing) {
        return interaction.reply({ content: `❌ Category **${name}** not found.`, ephemeral: true });
      }
      db.deleteCategory(interaction.guildId, existing.id);
      await syncGuildPanel(interaction.client, interaction.guildId);
      db.addAuditLog({
        guildId: interaction.guildId,
        actorId: interaction.user.id,
        actorName: interaction.user.tag,
        source: 'discord',
        action: 'category.delete',
        target: existing.name,
      });
      return interaction.reply({ content: `🗑️ Category **${existing.name}** removed.`, ephemeral: true });
    }

    if (sub === 'list') {
      const categories = db.listCategories(interaction.guildId);
      if (categories.length === 0) {
        return interaction.reply({
          content: 'ℹ️ No categories configured yet. Add one with `/category add`.',
          ephemeral: true,
        });
      }

      const embed = new EmbedBuilder()
        .setColor(config.colors.primary)
        .setTitle('📂 Ticket Categories')
        .setDescription(
          categories
            .map((c) => {
              const role = c.staff_role_id ? `<@&${c.staff_role_id}>` : 'Default';
              const cat = c.discord_category_id ? `<#${c.discord_category_id}>` : 'Default';
              return `${c.emoji || '🎫'} **${c.name}** — ${c.description}\n└ Staff: ${role} • Discord Category: ${cat}`;
            })
            .join('\n\n')
        );

      return interaction.reply({ embeds: [embed], ephemeral: true });
    }
  },
};
