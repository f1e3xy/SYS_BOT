const { ChannelType, PermissionFlagsBits, SlashCommandBuilder } = require('discord.js');
const { startOnlineUpdates } = require('../../utils/onlineStatus');

module.exports = {
  name: 'online',
  description: 'Post and automatically refresh live player stats',
  slash: new SlashCommandBuilder()
    .setName('online')
    .setDescription('Post live player stats in a channel for a duration')
    .addChannelOption(option => option
      .setName('channel')
      .setDescription('Channel where the status message should be posted')
      .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
      .setRequired(true))
    .addIntegerOption(option => option
      .setName('duration')
      .setDescription('How long to keep updating, in minutes (1–1440)')
      .setMinValue(1)
      .setMaxValue(1440)
      .setRequired(true)),
  async execute(message) {
    return message.reply('Use the `/online` slash command to start automatic status updates.');
  },
  async slashExecute(interaction, client) {
    if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
      return interaction.reply({ content: 'You need the Manage Server permission to use this command.', ephemeral: true });
    }

    const channel = interaction.options.getChannel('channel');
    const duration = interaction.options.getInteger('duration');
    await interaction.deferReply({ ephemeral: true });
    try {
      const statusMessage = await startOnlineUpdates(client, interaction.guild, channel, duration);
      return interaction.editReply({
        content: 'Online status will update in <#' + channel.id + '> for ' + duration + ' minute(s). ' + statusMessage.url,
      });
    } catch (error) {
      console.error('Could not start online status updates:', error);
      return interaction.editReply({
        content: 'Could not start updates. Check that I can view the channel, send messages, embed links, and read message history there.',
      });
    }
  },
};
