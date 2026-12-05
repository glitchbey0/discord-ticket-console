const { AttachmentBuilder } = require('discord.js');

function escapeHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeUrl(url) {
  if (!url) return '#';
  const str = String(url).trim();
  if (str.startsWith('https://') || str.startsWith('http://')) {
    return escapeHtml(str);
  }
  return '#';
}

function sanitizeColor(color) {
  if (color && /^#[0-9a-fA-F]{6}$/.test(String(color))) {
    return String(color);
  }
  return '#5865f2';
}

function formatDate(ts) {
  return new Date(ts).toLocaleString('en-US', {
    dateStyle: 'medium',
    timeStyle: 'medium',
  });
}

async function fetchAllMessages(channel, limit = 2000) {
  const collected = [];
  let lastId;

  while (collected.length < limit) {
    const options = { limit: 100 };
    if (lastId) options.before = lastId;

    const batch = await channel.messages.fetch(options);
    if (batch.size === 0) break;

    collected.push(...batch.values());
    lastId = batch.last().id;
    if (batch.size < 100) break;
  }

  return collected.reverse();
}

function renderMessageHtml(msg) {
  const avatar = sanitizeUrl(msg.author.displayAvatarURL({ extension: 'png', size: 64 }));
  const tag = escapeHtml(msg.author.tag || msg.author.username);
  const botBadge = msg.author.bot ? '<span class="badge">BOT</span>' : '';
  const time = escapeHtml(formatDate(msg.createdTimestamp));
  const content = escapeHtml(msg.content || '').replace(/\n/g, '<br>');

  const attachmentsHtml = msg.attachments.size
    ? `<div class="attachments">${[...msg.attachments.values()]
        .map((att) => {
          const safeUrl = sanitizeUrl(att.url);
          const isImg = att.contentType && att.contentType.startsWith('image/');
          if (isImg) {
            return `<a href="${safeUrl}" target="_blank" rel="noopener noreferrer"><img src="${safeUrl}" alt="${escapeHtml(att.name)}" class="att-img" /></a>`;
          }
          return `<a class="att-file" href="${safeUrl}" target="_blank" rel="noopener noreferrer">📎 ${escapeHtml(att.name)}</a>`;
        })
        .join('')}</div>`
    : '';

  const embedsHtml = msg.embeds.length
    ? msg.embeds
        .map((emb) => {
          const border = sanitizeColor(emb.hexColor);
          const title = emb.title ? `<div class="emb-title">${escapeHtml(emb.title)}</div>` : '';
          const desc = emb.description
            ? `<div class="emb-desc">${escapeHtml(emb.description).replace(/\n/g, '<br>')}</div>`
            : '';
          const fields = emb.fields?.length
            ? `<div class="emb-fields">${emb.fields
                .map(
                  (f) =>
                    `<div class="emb-field"><div class="emb-field-name">${escapeHtml(f.name)}</div><div class="emb-field-val">${escapeHtml(f.value).replace(/\n/g, '<br>')}</div></div>`
                )
                .join('')}</div>`
            : '';
          return `<div class="embed" style="border-left-color: ${border}">${title}${desc}${fields}</div>`;
        })
        .join('')
    : '';

  return `
    <div class="msg">
      <img class="avatar" src="${avatar}" alt="${tag}" />
      <div class="msg-body">
        <div class="msg-header">
          <span class="author">${tag}</span>
          ${botBadge}
          <span class="timestamp">${time}</span>
        </div>
        ${content ? `<div class="content">${content}</div>` : ''}
        ${attachmentsHtml}
        ${embedsHtml}
      </div>
    </div>
  `;
}

async function generateTranscriptHtml(channel, ticket, categoryName = 'General') {
  const messages = await fetchAllMessages(channel);
  const ticketNum = String(ticket.ticket_number).padStart(4, '0');

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Ticket #${ticketNum} - ${escapeHtml(channel.guild.name)}</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: 'Segoe UI', system-ui, -apple-system, sans-serif;
      background: #1e1f22;
      color: #dbdee1;
      line-height: 1.45;
    }
    .header {
      background: #2b2d31;
      padding: 20px 28px;
      border-bottom: 1px solid #3f4147;
    }
    .header h1 { margin: 0 0 8px; font-size: 20px; color: #fff; }
    .meta { display: flex; flex-wrap: wrap; gap: 16px; font-size: 13px; color: #b5bac1; }
    .meta span strong { color: #f2f3f5; }
    .messages { padding: 16px 28px 40px; max-width: 1100px; }
    .msg { display: flex; gap: 14px; padding: 10px 8px; border-radius: 6px; }
    .msg:hover { background: #26282c; }
    .avatar { width: 40px; height: 40px; border-radius: 50%; flex-shrink: 0; object-fit: cover; }
    .msg-body { flex: 1; min-width: 0; }
    .msg-header { display: flex; align-items: baseline; gap: 8px; margin-bottom: 3px; }
    .author { font-weight: 600; color: #fff; font-size: 15px; }
    .badge { background: #5865f2; color: #fff; font-size: 10px; font-weight: 700; padding: 1px 5px; border-radius: 3px; }
    .timestamp { font-size: 12px; color: #949ba4; }
    .content { word-wrap: break-word; font-size: 14.5px; }
    .embed {
      margin-top: 6px;
      background: #2b2d31;
      border-left: 4px solid #5865f2;
      border-radius: 4px;
      padding: 10px 14px;
      max-width: 560px;
    }
    .emb-title { font-weight: 600; color: #fff; margin-bottom: 4px; font-size: 14px; }
    .emb-desc { font-size: 13.5px; color: #dbdee1; }
    .emb-fields { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 8px; margin-top: 8px; }
    .emb-field-name { font-weight: 600; font-size: 12px; color: #fff; }
    .emb-field-val { font-size: 12.5px; color: #b5bac1; }
    .attachments { margin-top: 6px; display: flex; flex-direction: column; gap: 6px; }
    .att-img { max-width: 360px; max-height: 260px; border-radius: 6px; }
    .att-file { color: #00a8fc; text-decoration: none; font-size: 13.5px; }
  </style>
</head>
<body>
  <div class="header">
    <h1>🎫 Ticket #${ticketNum} — ${escapeHtml(channel.guild.name)}</h1>
    <div class="meta">
      <span><strong>Channel:</strong> #${escapeHtml(channel.name)}</span>
      <span><strong>Category:</strong> ${escapeHtml(categoryName)}</span>
      <span><strong>Owner ID:</strong> ${escapeHtml(ticket.user_id)}</span>
      <span><strong>Priority:</strong> ${escapeHtml(ticket.priority)}</span>
      <span><strong>Created:</strong> ${escapeHtml(formatDate(ticket.created_at))}</span>
      <span><strong>Total Messages:</strong> ${messages.length}</span>
      <span><strong>System:</strong> Made by @glitchbey</span>
    </div>
  </div>
  <div class="messages">
    ${messages.map(renderMessageHtml).join('\n')}
  </div>
</body>
</html>`;

  return { html, ticketNum };
}

async function generateTranscript(channel, ticket, categoryName = 'General') {
  const { html, ticketNum } = await generateTranscriptHtml(channel, ticket, categoryName);
  return new AttachmentBuilder(Buffer.from(html, 'utf8'), {
    name: `transcript-ticket-${ticketNum}.html`,
  });
}

module.exports = {
  generateTranscript,
  generateTranscriptHtml,
  fetchAllMessages,
};
