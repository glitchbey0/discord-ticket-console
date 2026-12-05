const { PermissionFlagsBits } = require('discord.js');
const db = require('../database/db');

function isStaff(member, guildId, category = null) {
  if (!member) return false;
  if (
    member.permissions.has(PermissionFlagsBits.Administrator) ||
    member.permissions.has(PermissionFlagsBits.ManageGuild)
  ) {
    return true;
  }

  const settings = db.getGuildSettings(guildId);
  if (settings.staff_role_id && member.roles.cache.has(settings.staff_role_id)) {
    return true;
  }

  if (category && category.staff_role_id && member.roles.cache.has(category.staff_role_id)) {
    return true;
  }

  return false;
}

function getEffectiveStaffRoleId(guildId, category = null) {
  if (category && category.staff_role_id) {
    return category.staff_role_id;
  }
  const settings = db.getGuildSettings(guildId);
  return settings.staff_role_id || null;
}

function buildTicketOverwrites(guild, userId, staffRoleId) {
  const overwrites = [
    {
      id: guild.roles.everyone.id,
      deny: [PermissionFlagsBits.ViewChannel],
    },
    {
      id: userId,
      allow: [
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.SendMessages,
        PermissionFlagsBits.ReadMessageHistory,
        PermissionFlagsBits.AttachFiles,
        PermissionFlagsBits.EmbedLinks,
      ],
    },
    {
      id: guild.members.me.id,
      allow: [
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.SendMessages,
        PermissionFlagsBits.ManageChannels,
        PermissionFlagsBits.ManageMessages,
        PermissionFlagsBits.ReadMessageHistory,
        PermissionFlagsBits.AttachFiles,
        PermissionFlagsBits.EmbedLinks,
      ],
    },
  ];

  if (staffRoleId) {
    overwrites.push({
      id: staffRoleId,
      allow: [
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.SendMessages,
        PermissionFlagsBits.ReadMessageHistory,
        PermissionFlagsBits.AttachFiles,
        PermissionFlagsBits.EmbedLinks,
        PermissionFlagsBits.ManageMessages,
      ],
    });
  }

  return overwrites;
}

module.exports = {
  isStaff,
  getEffectiveStaffRoleId,
  buildTicketOverwrites,
};
