const { EmbedBuilder } = require('discord.js');
const OnlineStatusUpdate = require('../database/models/OnlineStatusUpdate');

const UPDATE_INTERVAL_MS = 60_000;
const STATS_URL = 'https://jekxnostalgie.online/api/stats';
const jobs = new Map();
let nextGeneration = 0;

async function fetchOnlineStats() {
  const response = await fetch(STATS_URL, { signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error('Stats API returned HTTP ' + response.status + '.');
  const stats = await response.json();
  for (const key of ['online', 'in_match', 'in_lobby']) {
    if (!Number.isFinite(Number(stats[key]))) throw new Error('Stats API is missing a valid ' + key + ' count.');
  }
  return stats;
}

function buildOnlineEmbed(stats, expiresAt) {
  const modes = Array.isArray(stats.playing_now) && stats.playing_now.length
    ? stats.playing_now.slice(0, 8).map(item => '• **' + String(item.mode || 'Unknown mode') + '** — ' + Number(item.players || 0)).join('\n')
    : 'No active matches reported.';
  return new EmbedBuilder()
    .setColor('#5865F2')
    .setTitle('Live player status')
    .setDescription('Stats refresh automatically every minute.')
    .addFields(
      { name: '🟢 Online', value: String(stats.online), inline: true },
      { name: '⚔️ In match', value: String(stats.in_match), inline: true },
      { name: '🏠 In lobby', value: String(stats.in_lobby), inline: true },
      { name: '📈 Peak today', value: String(Number.isFinite(Number(stats.peak_today)) ? stats.peak_today : '—'), inline: true },
      { name: '🏆 All-time peak', value: String(Number.isFinite(Number(stats.peak_ever)) ? stats.peak_ever : '—'), inline: true },
      { name: '🎮 Playing now', value: modes, inline: false },
    )
    .setFooter({ text: 'API updated ' + (stats.updated_at || 'recently') + ' · Auto-updates until ' + new Date(expiresAt).toLocaleString() })
    .setTimestamp();
}

function stopTimer(channelId) {
  const job = jobs.get(channelId);
  if (!job) return;
  clearTimeout(job.timer);
  jobs.delete(channelId);
}

async function resolveChannel(client, record) {
  const guild = client.guilds.cache.get(record.guildId)
    || await client.guilds.fetch(record.guildId).catch(() => null);
  if (!guild) throw new Error('Guild ' + record.guildId + ' is not available.');
  const channel = guild.channels.cache.get(record.channelId)
    || await guild.channels.fetch(record.channelId).catch(() => null);
  if (!channel?.isTextBased() || !channel.messages) {
    throw new Error('Channel ' + record.channelId + ' is not an accessible text channel.');
  }
  return channel;
}

async function updateMessage(client, record) {
  const channel = await resolveChannel(client, record);
  const stats = await fetchOnlineStats();
  const embed = buildOnlineEmbed(stats, record.expiresAt);
  let message = await channel.messages.fetch(record.messageId).catch(() => null);
  if (message) {
    await message.edit({ embeds: [embed] });
  } else {
    message = await channel.send({ embeds: [embed] });
    record.messageId = message.id;
    await OnlineStatusUpdate.updateOne({ channelId: record.channelId }, { $set: { messageId: message.id } });
  }
  return message;
}

function scheduleNext(client, channelId, generation, delay) {
  const job = jobs.get(channelId);
  if (!job || job.generation !== generation) return;
  clearTimeout(job.timer);
  job.timer = setTimeout(() => tick(client, channelId, generation), Math.max(0, delay));
}

function schedule(client, record, firstDelay = UPDATE_INTERVAL_MS) {
  stopTimer(record.channelId);
  const generation = ++nextGeneration;
  jobs.set(record.channelId, { generation, timer: null });
  const remaining = Math.max(0, record.expiresAt.getTime() - Date.now());
  scheduleNext(client, record.channelId, generation, Math.min(firstDelay, remaining));
}

async function expireRecord(client, record) {
  await updateMessage(client, record).catch(error => {
    console.error('Final online status update failed for channel ' + record.channelId + ':', error);
  });
  stopTimer(record.channelId);
  await OnlineStatusUpdate.deleteOne({ channelId: record.channelId }).catch(error => {
    console.error('Could not remove expired online status update for channel ' + record.channelId + ':', error);
  });
}

async function tick(client, channelId, generation) {
  const job = jobs.get(channelId);
  if (!job || job.generation !== generation) return;

  try {
    const record = await OnlineStatusUpdate.findOne({ channelId });
    if (!record) {
      stopTimer(channelId);
      return;
    }

    if (Date.now() >= record.expiresAt.getTime()) {
      await expireRecord(client, record);
      return;
    }

    await updateMessage(client, record);
    const nextDelay = Math.min(UPDATE_INTERVAL_MS, Math.max(0, record.expiresAt.getTime() - Date.now()));
    scheduleNext(client, channelId, generation, nextDelay);
  } catch (error) {
    console.error('Online status update failed for channel ' + channelId + ':', error);
    const currentJob = jobs.get(channelId);
    if (currentJob && currentJob.generation === generation) {
      scheduleNext(client, channelId, generation, UPDATE_INTERVAL_MS);
    }
  }
}

async function startOnlineUpdates(client, guild, channel, durationMinutes) {
  const expiresAt = new Date(Date.now() + durationMinutes * 60_000);
  const stats = await fetchOnlineStats();
  const existing = await OnlineStatusUpdate.findOne({ channelId: channel.id });
  let message = existing && await channel.messages.fetch(existing.messageId).catch(() => null);
  const embed = buildOnlineEmbed(stats, expiresAt);
  if (message) await message.edit({ embeds: [embed] });
  else message = await channel.send({ embeds: [embed] });

  const record = await OnlineStatusUpdate.findOneAndUpdate(
    { channelId: channel.id },
    { guildId: guild.id, channelId: channel.id, messageId: message.id, expiresAt },
    { upsert: true, new: true, setDefaultsOnInsert: true },
  );
  schedule(client, record);
  return message;
}

async function restoreOnlineUpdates(client) {
  const records = await OnlineStatusUpdate.find({});
  for (const record of records) {
    if (record.expiresAt.getTime() <= Date.now()) {
      await expireRecord(client, record);
    } else {
      schedule(client, record, UPDATE_INTERVAL_MS);
    }
  }
}

module.exports = { startOnlineUpdates, restoreOnlineUpdates };
