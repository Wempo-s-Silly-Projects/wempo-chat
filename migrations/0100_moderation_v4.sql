-- 0100_moderation_v4.sql: Moderation v4 (cases).
--
-- What this migration changes (it is NOT create-only):
--   * creates mod_cases, mod_infractions, mod_holds, mod_case_effects,
--     mod_case_events (the mod log) and mod_v4_reset;
--   * adds bans.case_id (existing rows stay NULL: the v3 archive);
--   * rebuilds appeals to widen its CHECKs (kind 'case', status 'closed')
--     and add case_id; every row, id and the AUTOINCREMENT headroom survive;
--   * backfills one 'legacy' hold for every post/reply that is
--     moderation-hidden right now, so no v4 reversal can un-hide it;
--   * arms the launch reset with the ban-id watermark.
-- It revokes, hides, restores or deletes nothing. The reset itself is the
-- ritual-only script docs/sql/moderation-v4-reset.sql, never a migration.
--
-- Never rebuild `bans` after this migration without carrying its
-- sqlite_sequence row: the reset's legacy set is bans.id <= legacy_max_ban_id.

CREATE TABLE IF NOT EXISTS mod_cases (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  public_id TEXT NOT NULL UNIQUE CHECK (length(public_id) = 10),
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  source TEXT NOT NULL CHECK (source IN ('staff', 'automod')),
  outcome TEXT NOT NULL CHECK (outcome IN ('removal', 'warning', 'ban', 'permanent_ban')),
  removed_content INTEGER NOT NULL DEFAULT 0 CHECK (removed_content IN (0, 1)),
  ban_id INTEGER,
  expires_at INTEGER,
  suggested_hours INTEGER,
  moderator_note TEXT CHECK (moderator_note IS NULL OR length(moderator_note) <= 1000),
  staff_note TEXT CHECK (staff_note IS NULL OR length(staff_note) <= 1000),
  points INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'pending_review', 'overturned')),
  acknowledged_at INTEGER,
  notice_seen_at INTEGER,
  created_at INTEGER NOT NULL,
  overturned_at INTEGER,
  overturned_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  overturn_reason TEXT CHECK (overturn_reason IS NULL OR length(overturn_reason) <= 500)
);
CREATE INDEX IF NOT EXISTS idx_mod_cases_user ON mod_cases (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_mod_cases_status ON mod_cases (status, created_at);

CREATE TABLE IF NOT EXISTS mod_infractions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  case_id INTEGER NOT NULL REFERENCES mod_cases(id) ON DELETE CASCADE,
  reason TEXT NOT NULL CHECK (reason IN ('spam', 'advertising', 'harassment', 'hate', 'nsfw',
    'personal_info', 'ban_evasion', 'impersonation', 'other')),
  severity TEXT NOT NULL CHECK (severity IN ('light', 'moderate', 'severe')),
  points INTEGER NOT NULL CHECK (points IN (1, 3, 6)),
  content_kind TEXT CHECK (content_kind IS NULL OR content_kind IN
    ('post', 'reply', 'lobby', 'dm', 'group_dm', 'wall', 'profile')),
  content_id INTEGER,
  details TEXT CHECK (details IS NULL OR length(details) <= 500),
  content_snapshot TEXT CHECK (content_snapshot IS NULL OR length(content_snapshot) <= 4750),
  CHECK (reason <> 'other' OR (details IS NOT NULL AND length(trim(details)) > 0))
);
CREATE INDEX IF NOT EXISTS idx_mod_infractions_case ON mod_infractions (case_id);

CREATE TABLE IF NOT EXISTS mod_holds (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  target_kind TEXT NOT NULL CHECK (target_kind IN ('post', 'reply', 'profile_field')),
  target_id INTEGER NOT NULL,
  target_field TEXT CHECK (target_field IS NULL OR target_field IN ('bio', 'status', 'custom_css')),
  holder_kind TEXT NOT NULL CHECK (holder_kind IN ('case', 'staff', 'automod', 'wemposclaude', 'legacy')),
  holder_id INTEGER,
  created_at INTEGER NOT NULL,
  released_at INTEGER,
  released_by INTEGER,
  release_reason TEXT CHECK (release_reason IS NULL OR length(release_reason) <= 500)
);
-- One live hold per owner per target. ifnull() because SQLite treats NULLs
-- as distinct inside UNIQUE indexes; writes use INSERT OR IGNORE.
CREATE UNIQUE INDEX IF NOT EXISTS idx_mod_holds_live ON mod_holds
  (target_kind, target_id, ifnull(target_field, ''), holder_kind, ifnull(holder_id, 0))
  WHERE released_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_mod_holds_target ON mod_holds (target_kind, target_id);

CREATE TABLE IF NOT EXISTS mod_case_effects (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  case_id INTEGER NOT NULL REFERENCES mod_cases(id) ON DELETE CASCADE,
  hold_id INTEGER REFERENCES mod_holds(id),
  kind TEXT NOT NULL CHECK (kind IN ('ban', 'ip_ban', 'hide_post', 'hide_reply',
    'remove_message', 'clear_profile_field')),
  target_table TEXT NOT NULL,
  target_id INTEGER NOT NULL,
  target_field TEXT,
  before_value TEXT,
  target_version TEXT,
  applied_at INTEGER NOT NULL,
  reverted_at INTEGER,
  revert_skipped_reason TEXT CHECK (revert_skipped_reason IS NULL OR
    revert_skipped_reason IN ('held_by_other', 'changed_since', 'not_restorable'))
);
CREATE INDEX IF NOT EXISTS idx_mod_case_effects_case ON mod_case_effects (case_id);

-- The mod log: every case open, amend, note edit, overturn, acknowledgement
-- and appeal decision, with before/after JSON.
CREATE TABLE IF NOT EXISTS mod_case_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  case_id INTEGER REFERENCES mod_cases(id) ON DELETE CASCADE,
  actor_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  actor_kind TEXT NOT NULL CHECK (actor_kind IN ('staff', 'automod', 'member')),
  action TEXT NOT NULL CHECK (action IN ('open', 'amend', 'confirm', 'notes', 'overturn',
    'acknowledge', 'appeal', 'appeal_approve', 'appeal_deny', 'restore')),
  reason TEXT CHECK (reason IS NULL OR length(reason) <= 500),
  before_json TEXT,
  after_json TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_mod_case_events_case ON mod_case_events (case_id, id);
CREATE INDEX IF NOT EXISTS idx_mod_case_events_recent ON mod_case_events (id DESC);

ALTER TABLE bans ADD COLUMN case_id INTEGER;

-- appeals rebuild (the 0036 pattern): stash the sequence headroom, copy,
-- swap, restore the index and the sequence.
UPDATE sqlite_sequence SET name = '__appeals_keep__' WHERE name = 'appeals';
CREATE TABLE appeals_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  action_id INTEGER,
  ban_id INTEGER,
  case_id INTEGER,
  kind TEXT NOT NULL CHECK (kind IN ('auto_image', 'auto_text', 'ban', 'case')),
  body TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'denied', 'closed')),
  created_at INTEGER NOT NULL,
  decided_at INTEGER,
  decided_by INTEGER,
  UNIQUE (user_id, action_id),
  UNIQUE (user_id, ban_id),
  UNIQUE (user_id, case_id)
);
INSERT INTO appeals_new (id, user_id, action_id, ban_id, case_id, kind, body, status, created_at, decided_at, decided_by)
  SELECT id, user_id, action_id, ban_id, NULL, kind, body, status, created_at, decided_at, decided_by FROM appeals;
DROP TABLE appeals;
ALTER TABLE appeals_new RENAME TO appeals;
CREATE INDEX idx_appeals_status ON appeals (status, created_at);
UPDATE sqlite_sequence SET seq = max(seq, (SELECT seq FROM sqlite_sequence WHERE name = '__appeals_keep__'))
  WHERE name = 'appeals' AND EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = '__appeals_keep__');
INSERT INTO sqlite_sequence (name, seq)
  SELECT 'appeals', seq FROM sqlite_sequence WHERE name = '__appeals_keep__'
  AND NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'appeals');
DELETE FROM sqlite_sequence WHERE name = '__appeals_keep__';

-- Legacy holds: everything moderation-hidden right now (scheduled drafts
-- are the author's, not moderation).
INSERT OR IGNORE INTO mod_holds (target_kind, target_id, target_field, holder_kind, holder_id, created_at)
  SELECT CASE WHEN parent_id IS NULL THEN 'post' ELSE 'reply' END, id, NULL, 'legacy', NULL,
    CAST(strftime('%s', 'now') AS INTEGER)
  FROM posts WHERE visibility = 'hidden' AND staged_at IS NULL;

-- Arm the launch reset (one row, id = 1).
CREATE TABLE IF NOT EXISTS mod_v4_reset (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  legacy_max_ban_id INTEGER NOT NULL,
  cutoff INTEGER NOT NULL,
  armed_at INTEGER NOT NULL,
  completed_at INTEGER
);
INSERT OR IGNORE INTO mod_v4_reset (id, legacy_max_ban_id, cutoff, armed_at, completed_at)
  VALUES (1, (SELECT ifnull(max(id), 0) FROM bans), CAST(strftime('%s', 'now') AS INTEGER),
    CAST(strftime('%s', 'now') AS INTEGER), NULL);
