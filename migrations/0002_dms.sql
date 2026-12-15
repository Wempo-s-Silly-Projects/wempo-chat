-- SPDX-FileCopyrightText: 2026 ItsWempo
-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- 1:1 DMs and blocks. Same shape as the forum's dm_threads/dm_messages, plus
-- legacy_* columns so imported forum DMs can be claimed by linking. A thread's
-- two sides are "parties": a chat account, or (for imported history) a forum
-- user id that hasn't linked yet. Canonical ordering (a < b) on the import key
-- makes re-runs idempotent.
CREATE TABLE dm_threads (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_a INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
  account_b INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
  legacy_forum_thread_id INTEGER UNIQUE,
  legacy_forum_user_a INTEGER,
  legacy_forum_user_b INTEGER,
  created_at INTEGER NOT NULL,
  UNIQUE (account_a, account_b),
  CHECK (account_a IS NULL OR account_b IS NULL OR account_a < account_b)
);

CREATE TABLE dm_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  thread_id INTEGER NOT NULL REFERENCES dm_threads(id) ON DELETE CASCADE,
  account_id INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
  legacy_forum_user_id INTEGER,
  legacy_forum_message_id INTEGER UNIQUE,
  body TEXT NOT NULL CHECK (length(trim(body)) BETWEEN 1 AND 1000),
  created_at INTEGER NOT NULL,
  deleted_at INTEGER,
  CHECK (account_id IS NOT NULL OR legacy_forum_user_id IS NOT NULL)
);
CREATE INDEX idx_dm_messages_thread ON dm_messages(thread_id, id);

CREATE TABLE blocks (
  blocker_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  blocked_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (blocker_id, blocked_id)
);
