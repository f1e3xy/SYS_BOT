const mongoose = require('mongoose');

const onlineStatusUpdateSchema = new mongoose.Schema({
  guildId: { type: String, required: true },
  channelId: { type: String, required: true },
  messageId: { type: String, required: true },
  expiresAt: { type: Date, required: true },
}, { timestamps: true });

onlineStatusUpdateSchema.index({ channelId: 1 }, { unique: true });

module.exports = mongoose.model('OnlineStatusUpdate', onlineStatusUpdateSchema);
