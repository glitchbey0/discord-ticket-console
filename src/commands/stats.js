const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const db = require('../database/db');
const config = require('../config');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('stats')
    .setDescription('Show server ticket statistics and staff leaderboard'),

  async execute(interaction) {
    const stats = db.getGuildStats(interaction.guildId);

    const leaderboard =
      stats.topStaff.length > 0
        ? stats.topStaff
            .map((s, idx) => `**${idx + 1}.** <@${s.staff_id}> — \`${s.handled_count}\` tickets`)
            .join('\n')
        : '*No data yet*';

    const ratingText =
      stats.avgRating !== null
        ? `⭐ **${stats.avgRating} / 5.0** (${stats.ratingCount} ratings)`
        : '*No ratings yet*';

    const embed = new EmbedBuilder()
      .setColor(config.colors.primary)
      .setTitle(`📊 ${interaction.guild.name} — Ticket Statistics`)
      .addFields(
        { name: '🎫 Total Tickets', value: `\`${stats.total}\``, inline: true },
        { name: '🟢 Open / Claimed', value: `\`${stats.open + stats.claimed}\``, inline: true },
        { name: '🔒 Closed', value: `\`${stats.closed}\``, inline: true },
        { name: '🌟 Average Rating', value: ratingText, inline: false },
        { name: '🏆 Top Staff Members', value: leaderboard, inline: false }
      )
      .setTimestamp();

    return interaction.reply({ embeds: [embed] });
  },
};
