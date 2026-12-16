-- SPDX-FileCopyrightText: 2026 ItsWempo
-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Group DMs, DM images, reactions, reports, read marks, forum-link states,
-- and the views that let imported forum history be "claimed" by linking.
--
-- The claim rule (same as 0001): an imported row keeps the forum's user id
-- in a legacy_* column with the account column NULL. Nothing is rewritten
-- when someone links; the v_* views below resolve the owner through
-- forum_links every time they are read. Unlinking just un-resolves it.

-- What the forum hid at import time stays hidden here: a member with an
-- active forum ban gets hidden = 1 (the import refreshes it on every run).
ALTER TABLE legacy_forum_users ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0 CHECK (hidden IN (0, 1));

-- Forum blocks, by forum user id. They apply once both sides have linked.
CREATE TABLE legacy_blocks (
  blocker_forum_id INTEGER NOT NULL,
  blocked_forum_id INTEGER NOT NULL,
  -- Set when the (linked) blocker unblocks here. The row stays, so a re-run
  -- of the import can't bring the block back.
  removed_at INTEGER,
  PRIMARY KEY (blocker_forum_id, blocked_forum_id)
);

CREATE TABLE dm_groups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  creator_id INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
  legacy_forum_creator_id INTEGER,
  legacy_forum_group_id INTEGER UNIQUE,
  name TEXT NOT NULL DEFAULT '' CHECK (length(name) <= 60),
  created_at INTEGER NOT NULL
);

-- A group is never deleted when its last member leaves; the history stays.
-- Leaving (or being removed) sets left_at instead of deleting the row, so an
-- imported membership is never lost and a re-run import can't re-add it.
CREATE TABLE dm_group_members (
  group_id INTEGER NOT NULL REFERENCES dm_groups(id) ON DELETE CASCADE,
  account_id INTEGER REFERENCES accounts(id) ON DELETE CASCADE,
  legacy_forum_user_id INTEGER,
  joined_at INTEGER NOT NULL,
  left_at INTEGER,
  UNIQUE (group_id, account_id),
  UNIQUE (group_id, legacy_forum_user_id),
  CHECK ((account_id IS NULL) <> (legacy_forum_user_id IS NULL))
);
CREATE INDEX idx_dm_group_members_account ON dm_group_members(account_id);
CREATE INDEX idx_dm_group_members_legacy ON dm_group_members(legacy_forum_user_id);

CREATE TABLE dm_group_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  group_id INTEGER NOT NULL REFERENCES dm_groups(id) ON DELETE CASCADE,
  account_id INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
  legacy_forum_user_id INTEGER,
  legacy_forum_message_id INTEGER UNIQUE,
  body TEXT NOT NULL CHECK (length(trim(body)) BETWEEN 1 AND 1000),
  created_at INTEGER NOT NULL,
  deleted_at INTEGER,
  CHECK (account_id IS NOT NULL OR legacy_forum_user_id IS NOT NULL)
);
CREATE INDEX idx_dm_group_messages_group ON dm_group_messages(group_id, id);

-- Pictures in DMs. The message body is the token [img:<id>]; the bytes are
-- D1 BLOB chunks for now (R2 later). An image belongs to exactly one
-- conversation, and only that conversation's members can fetch it.
CREATE TABLE dm_images (
  id TEXT PRIMARY KEY,
  uploader_id INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
  legacy_forum_user_id INTEGER,
  thread_id INTEGER REFERENCES dm_threads(id) ON DELETE CASCADE,
  group_id INTEGER REFERENCES dm_groups(id) ON DELETE CASCADE,
  mime TEXT NOT NULL CHECK (mime IN ('image/gif', 'image/jpeg', 'image/png', 'image/webp')),
  hash TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  CHECK ((thread_id IS NULL) <> (group_id IS NULL))
);
CREATE INDEX idx_dm_images_thread ON dm_images(thread_id);
CREATE INDEX idx_dm_images_group ON dm_images(group_id);

CREATE TABLE dm_image_chunks (
  image_id TEXT NOT NULL REFERENCES dm_images(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL,
  data BLOB NOT NULL CHECK (length(data) <= 2000000),
  PRIMARY KEY (image_id, seq)
);

-- Like / dislike on 1:1 DM messages, one per person per message. 'none' is
-- "I took my reaction back": it overrides an imported reaction of the same
-- (linked) person without deleting the imported row.
CREATE TABLE dm_message_reactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  message_id INTEGER NOT NULL REFERENCES dm_messages(id) ON DELETE CASCADE,
  account_id INTEGER REFERENCES accounts(id) ON DELETE CASCADE,
  legacy_forum_user_id INTEGER,
  emoji TEXT NOT NULL CHECK (emoji IN ('like', 'dislike', 'none')),
  created_at INTEGER NOT NULL,
  UNIQUE (message_id, account_id),
  UNIQUE (message_id, legacy_forum_user_id),
  CHECK ((account_id IS NULL) <> (legacy_forum_user_id IS NULL))
);

-- "Report this conversation": the only door through which admins can read a
-- 1:1 DM thread, and only while the report is open.
CREATE TABLE dm_reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  thread_id INTEGER NOT NULL REFERENCES dm_threads(id) ON DELETE CASCADE,
  reporter_id INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
  legacy_forum_user_id INTEGER,
  legacy_forum_report_id INTEGER UNIQUE,
  reason TEXT NOT NULL CHECK (length(trim(reason)) BETWEEN 1 AND 500),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved')),
  created_at INTEGER NOT NULL,
  resolved_at INTEGER,
  resolved_by INTEGER REFERENCES accounts(id) ON DELETE SET NULL
);
CREATE UNIQUE INDEX idx_dm_reports_open ON dm_reports(thread_id, reporter_id) WHERE status = 'open';

-- Unread counts come from "newest message I've seen" per conversation, not
-- from counters, so imported and native conversations work the same way.
CREATE TABLE read_marks (
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('dm', 'group')),
  conversation_id INTEGER NOT NULL,
  last_read_id INTEGER NOT NULL,
  PRIMARY KEY (account_id, kind, conversation_id)
);

-- One-time states for "link my forum account" (stored as SHA-256).
CREATE TABLE link_states (
  state_hash TEXT PRIMARY KEY,
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);

CREATE INDEX idx_presence_active ON presence(last_seen, invisible);

-- ---- claim-by-link views ----

CREATE VIEW v_blocks AS
  SELECT blocker_id, blocked_id FROM blocks
  UNION
  SELECT a.account_id, b.account_id
    FROM legacy_blocks lb
    JOIN forum_links a ON a.forum_user_id = lb.blocker_forum_id
    JOIN forum_links b ON b.forum_user_id = lb.blocked_forum_id
   WHERE lb.removed_at IS NULL;

CREATE VIEW v_lobby AS
  SELECT m.id, 0 AS conversation_id, m.body, m.created_at, m.deleted_at,
         COALESCE(m.account_id, fl.account_id) AS author_id,
         lu.forum_username AS legacy_name, COALESCE(lu.hidden, 0) AS legacy_hidden
    FROM lobby_messages m
    LEFT JOIN forum_links fl ON m.account_id IS NULL AND fl.forum_user_id = m.legacy_forum_user_id
    LEFT JOIN legacy_forum_users lu ON lu.forum_user_id = m.legacy_forum_user_id;

CREATE VIEW v_dm_threads AS
  SELECT t.id, t.created_at,
         COALESCE(t.account_a, fa.account_id) AS a,
         COALESCE(t.account_b, fb.account_id) AS b,
         la.forum_username AS legacy_name_a, lb.forum_username AS legacy_name_b
    FROM dm_threads t
    LEFT JOIN forum_links fa ON t.account_a IS NULL AND fa.forum_user_id = t.legacy_forum_user_a
    LEFT JOIN forum_links fb ON t.account_b IS NULL AND fb.forum_user_id = t.legacy_forum_user_b
    LEFT JOIN legacy_forum_users la ON la.forum_user_id = t.legacy_forum_user_a
    LEFT JOIN legacy_forum_users lb ON lb.forum_user_id = t.legacy_forum_user_b;

CREATE VIEW v_dm_messages AS
  SELECT m.id, m.thread_id AS conversation_id, m.body, m.created_at, m.deleted_at,
         COALESCE(m.account_id, fl.account_id) AS author_id,
         lu.forum_username AS legacy_name, COALESCE(lu.hidden, 0) AS legacy_hidden
    FROM dm_messages m
    LEFT JOIN forum_links fl ON m.account_id IS NULL AND fl.forum_user_id = m.legacy_forum_user_id
    LEFT JOIN legacy_forum_users lu ON lu.forum_user_id = m.legacy_forum_user_id;

CREATE VIEW v_group_messages AS
  SELECT m.id, m.group_id AS conversation_id, m.body, m.created_at, m.deleted_at,
         COALESCE(m.account_id, fl.account_id) AS author_id,
         lu.forum_username AS legacy_name, COALESCE(lu.hidden, 0) AS legacy_hidden
    FROM dm_group_messages m
    LEFT JOIN forum_links fl ON m.account_id IS NULL AND fl.forum_user_id = m.legacy_forum_user_id
    LEFT JOIN legacy_forum_users lu ON lu.forum_user_id = m.legacy_forum_user_id;

CREATE VIEW v_group_members AS
  SELECT gm.group_id, gm.joined_at,
         COALESCE(gm.account_id, fl.account_id) AS account_id,
         lu.forum_username AS legacy_name, COALESCE(lu.hidden, 0) AS legacy_hidden
    FROM dm_group_members gm
    LEFT JOIN forum_links fl ON gm.account_id IS NULL AND fl.forum_user_id = gm.legacy_forum_user_id
    LEFT JOIN legacy_forum_users lu ON lu.forum_user_id = gm.legacy_forum_user_id
   WHERE gm.left_at IS NULL;

CREATE VIEW v_dm_reactions AS
  SELECT r.message_id, r.emoji, COALESCE(r.account_id, fl.account_id) AS account_id
    FROM dm_message_reactions r
    LEFT JOIN forum_links fl ON r.account_id IS NULL AND fl.forum_user_id = r.legacy_forum_user_id
   WHERE r.emoji <> 'none'
     AND NOT (r.account_id IS NULL AND fl.account_id IS NOT NULL AND EXISTS (
       SELECT 1 FROM dm_message_reactions n WHERE n.message_id = r.message_id AND n.account_id = fl.account_id));

CREATE VIEW v_dm_images AS
  SELECT i.id, i.thread_id, i.group_id, i.mime, i.hash,
         COALESCE(i.uploader_id, fl.account_id) AS uploader_id,
         COALESCE(lu.hidden, 0) AS legacy_hidden
    FROM dm_images i
    LEFT JOIN forum_links fl ON i.uploader_id IS NULL AND fl.forum_user_id = i.legacy_forum_user_id
    LEFT JOIN legacy_forum_users lu ON lu.forum_user_id = i.legacy_forum_user_id;
