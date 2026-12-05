# 🎫 Advanced Discord Ticket Bot

A full-featured Discord Support Ticket Bot built with Node.js (`discord.js` v14), built-in `node:sqlite`, HTML Transcripts, and an optional **Web Admin Panel**.

## ✨ Features
- **Web Admin Panel (`.env` Toggle):** Set `ADMIN_PANEL=1` to enable or `ADMIN_PANEL=0` to disable. Configure server settings, create/delete categories, send ticket panels, manage tickets, view live HTML transcripts, and manage the blacklist directly from your browser.
- **Multi-Category & Custom Modals:** Custom emoji, description, Discord category, custom staff role, welcome message, and up to 4 custom modal form questions per category.
- **Dynamic Ticket Panel:** Automatically uses buttons (up to 5 categories) or a dropdown select menu (6+ categories), or choose manually.
- **Full Ticket Controls:** Claim/Unclaim, Priority levels (`Low`, `Normal`, `High`, `Urgent`), Add/Remove users, Rename, Reopen, Close with reason.
- **HTML Transcripts:** Dark-themed Discord-style `.html` transcript generated on close or via `/ticket transcript`, sent to the transcript channel and DM'd to the ticket owner.
- **Satisfaction Ratings:** 1–5 ⭐ rating buttons sent via DM after ticket closure.
- **Auto-Close Scheduler:** Warns and automatically closes inactive tickets after a configurable number of hours.
- **Blacklist & Analytics:** Block abusive users and track staff leaderboard + average satisfaction ratings.

## 🚀 Setup

1. Clone the repository:
   ```bash
   git clone https://github.com/glitchbey0/discord-ticket-console.git
   cd discord-ticket-console
   ```

2. Install dependencies:
   ```bash
   npm install
   ```

3. Copy `.env.example` to `.env` and configure:
   - `DISCORD_TOKEN`: Your Discord bot token
   - `CLIENT_ID`: Your Discord application ID
   - `ADMIN_PANEL`: `1` to enable Web Admin Panel, `0` to disable
   - `ADMIN_PORT`: Port for the Web Admin Panel (default `3000`)
   - `ADMIN_USERNAME` / `ADMIN_PASSWORD`: Login credentials for the Web Admin Panel

4. Deploy slash commands:
   ```bash
   npm run deploy
   ```

5. Start the bot:
   ```bash
   npm start
   ```

6. Open `http://localhost:3000` (when `ADMIN_PANEL=1`) to configure your server, or use `/setup config`, `/category add`, and `/panel` in Discord.

For the full slash command reference and step-by-step guide, see [DOCS.md](./DOCS.md).

---
Created by Discord **@glitchbey**
