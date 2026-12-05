const db = require('../database/db');

const ACTIVITY_DEBOUNCE_MS = 30 * 1000;
const lastTouchMap = new Map();

module.exports = {
  name: 'messageCreate',
  execute(message) {
    if (!message.guild || message.author.bot) return;
    const now = Date.now();
    const last = lastTouchMap.get(message.channel.id) || 0;
    if (now - last < ACTIVITY_DEBOUNCE_MS) return;

    lastTouchMap.set(message.channel.id, now);
    if (lastTouchMap.size > 5000) {
      lastTouchMap.clear();
    }
    db.touchTicketActivity(message.channel.id);
  },
};
