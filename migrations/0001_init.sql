-- SPDX-FileCopyrightText: 2026 ItsWempo
-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Wempo Chat v0 schema. Wempo Chat has its OWN accounts (separate from the
-- forum). A chat account can optionally be linked to one forum account, and
-- employees can sign in through Wempo Accounts SSO (sso_subject), which gives
-- them the admin role.
--
-- Imported forum chat history keeps the forum's user id in
-- legacy_forum_user_id with account_id NULL until that forum member links a
-- chat account; the link is what "claims" their history. Nothing imported is
-- ever deleted by the link/unlink flow.

CREATE TABLE accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE
    CHECK (length(username) BETWEEN 3 AND 32),
  display_name TEXT NOT NULL CHECK (length(trim(display_name)) BETWEEN 1 AND 64),
  password_salt TEXT,
  password_hash TEXT,
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('member', 'admin', 'owner')),
  sso_subject TEXT UNIQUE,
  created_at INTEGER NOT NULL,
  disabled_at INTEGER,
  -- Every account can sign in some way: a password, or SSO.
  CHECK ((password_salt IS NOT NULL AND password_hash IS NOT NULL) OR sso_subject IS NOT NULL)
);

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX idx_sessions_account ON sessions(account_id);

-- One forum account per chat account and vice versa.
CREATE TABLE forum_links (
  account_id INTEGER PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  forum_user_id INTEGER NOT NULL UNIQUE,
  forum_username TEXT NOT NULL,
  linked_at INTEGER NOT NULL
);

-- Forum display names for imported history, so unlinked authors still show
-- a name. Filled by the one-off import; never used for sign-in.
CREATE TABLE legacy_forum_users (
  forum_user_id INTEGER PRIMARY KEY,
  forum_username TEXT NOT NULL
);

-- Lobby (the forum's chat_messages).
CREATE TABLE lobby_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
  legacy_forum_user_id INTEGER,
  legacy_forum_message_id INTEGER UNIQUE,
  body TEXT NOT NULL CHECK (length(trim(body)) BETWEEN 1 AND 500),
  created_at INTEGER NOT NULL,
  deleted_at INTEGER,
  CHECK (account_id IS NOT NULL OR legacy_forum_user_id IS NOT NULL)
);
CREATE INDEX idx_lobby_created ON lobby_messages(id);
CREATE INDEX idx_lobby_legacy_user ON lobby_messages(legacy_forum_user_id);

-- Presence heartbeat, same model as the forum (polling, no Durable Objects).
CREATE TABLE presence (
  account_id INTEGER PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  last_seen INTEGER NOT NULL,
  invisible INTEGER NOT NULL DEFAULT 0 CHECK (invisible IN (0, 1))
);
