# 🎫 Discord Ticket Bot — Complete Setup & Management Guide

This guide explains how to install, configure, and manage the Ticket Bot using **Discord Slash Commands** (or the **Web Admin Panel**).

---

## 1. Installation & Environment Setup

1. **Install dependencies:**
   ```bash
   npm install
   ```

2. **Configure `.env`** (copy `.env.example` to `.env`):
   | Variable | Description | Default |
   | :--- | :--- | :--- |
   | `DISCORD_TOKEN` | Your Discord Bot Token | *(required)* |
   | `CLIENT_ID` | Your Discord Application ID | *(required)* |
   | `GUILD_ID` | Optional Guild ID for instant command sync | *(empty = global)* |
   | `DB_PATH` | SQLite database file path | `./data/tickets.db` |
   | `ADMIN_PANEL` | `1` to enable Web Admin Panel, `0` to disable | `1` |
   | `ADMIN_PORT` | Web Admin Panel HTTP port | `3000` |
   | `ADMIN_USERNAME` | Web Admin login username | `admin` |
   | `ADMIN_PASSWORD` | Web Admin login password | `admin` |

3. **Register Slash Commands:**
   ```bash
   npm run deploy
   ```

4. **Start the Bot:**
   ```bash
   npm start
   ```

---

## 2. Quick Start Using Slash Commands

Run these three commands in your Discord server (requires **Manage Server** permission):

1. **Configure core settings:**
   ```text
   /setup config staff_role:@Staff log_channel:#ticket-logs transcript_channel:#transcripts max_tickets:3 auto_close_hours:24
   ```
2. **Add ticket categories:**
   ```text
   /category add name:Technical Support emoji:🛠️ description:Server or account issues questions:Username | Order ID
   ```
3. **Send the ticket panel:**
   ```text
   /panel channel:#support style:sections
   ```
   > **Tip:** Once `/panel` is sent, any future `/category add`, `/category remove`, or `/setup config` automatically edits and updates that live panel message.

---

## 3. Slash Command Reference

### ⚙️ `/setup` *(Manage Server)*
Configure or inspect server-wide ticket settings.
- `/setup config`
  - `staff_role`: Primary staff role that can view and manage all tickets.
  - `log_channel`: Channel for ticket open, delete, and rating logs.
  - `transcript_channel`: Channel where HTML transcripts are archived.
  - `default_category`: Default Discord channel category for new ticket channels.
  - `max_tickets`: Maximum open tickets per user (`1`–`10`).
  - `auto_close_hours`: Hours of inactivity before auto-closing (`0` = disabled).
  - `panel_title`: Custom title for the ticket panel.
  - `panel_description`: Custom description for the ticket panel.
- `/setup view` — Displays all current server settings.

---

### 📂 `/category` *(Manage Server)*
Manage ticket categories and custom modal intake questions.
- `/category add`
  - `name` *(required)*: Category name (e.g. `Billing`).
  - `emoji`: Emoji displayed on the button/dropdown.
  - `description`: Short description shown in the panel.
  - `discord_category`: Override Discord channel category for this ticket type.
  - `staff_role`: Override staff role for this ticket type.
  - `welcome_message`: Custom welcome message sent inside newly opened tickets.
  - `questions`: Up to 4 extra modal questions separated by `|` (e.g. `Order ID | Email`).
- `/category remove name:<name>` — Deletes a category and auto-updates the live panel.
- `/category list` — Lists all configured categories.

---

### 🪪 `/panel` *(Manage Server)*
Sends the ticket creation panel to a channel and links it for live auto-updates.
- `/panel [channel] [style]`
  - `channel`: Target text channel (defaults to current channel).
  - `style`:
    - `auto`: Buttons for up to 5 categories, Dropdown for 6+.
    - `buttons`: Always render buttons.
    - `select`: Always render a dropdown select menu.
    - `sections`: Components V2 card layout with dividers and right-aligned buttons.

---

### 🎫 `/ticket` *(Inside a Ticket Channel)*
Manage an active or closed ticket directly inside its channel.
- `/ticket claim` — Claim the ticket as the assigned staff member.
- `/ticket unclaim` — Release your claim on the ticket.
- `/ticket priority level:<low|normal|high|urgent>` — Change priority level.
- `/ticket add user:<@user>` — Grant a user access to the ticket channel.
- `/ticket remove user:<@user>` — Remove a user from the ticket channel.
- `/ticket rename name:<new-name>` — Rename the ticket channel.
- `/ticket close [reason]` — Close the ticket, archive HTML transcript, and DM rating buttons.
- `/ticket reopen` — Reopen a closed ticket.
- `/ticket transcript` — Generate and send an HTML transcript on demand.
- `/ticket info` — Display ticket metadata (owner, status, priority, claimed by, created time).

---

### 📊 `/stats` *(Everyone)*
Displays total/open/closed ticket counts, average user satisfaction rating, and the top 5 staff leaderboard.

---

### 🚫 `/blacklist` *(Manage Server)*
Prevent specific users from opening support tickets.
- `/blacklist add user:<@user> [reason]` — Block a user from opening tickets.
- `/blacklist remove user:<@user>` — Unblock a user.
- `/blacklist list` — View all blacklisted users.

---

## 4. Web Admin Panel (`ADMIN_PANEL=1`)
When `ADMIN_PANEL=1` in `.env`, the Web Console runs at `http://localhost:3000` (configurable via `ADMIN_PORT`).
From the Web Console you can:
- View KPIs, top staff, and a **Live Discord Preview** of your panel.
- Configure all server settings, toggle embed category visibility, and deploy panels.
- Create, delete, and toggle **Visible / Hidden** status on categories (auto-syncs Discord).
- Manage tickets, change priorities, close/reopen tickets, and view HTML transcripts in-browser.
- View **Ratings** (who rated which ticket & staff member) and **Activity Logs** (complete Discord + Web audit trail).

---
Created by Discord **@glitchbey**
