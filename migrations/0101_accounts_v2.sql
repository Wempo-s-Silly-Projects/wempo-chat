-- 0101_accounts_v2.sql: Accounts v2 (members and staff sign in on the forum
-- itself; Wempo Accounts becomes employee-only).
--
-- Additive only: two new columns on users, nothing dropped, nothing rewritten.
--   * account_version: 1 = a legacy account that hasn't upgraded yet,
--     2 = upgraded to Accounts v2. Every existing row starts at 1; new
--     sign-ups are written as 2 by api/session.mjs.
--   * accounts_v2_at: unix seconds of the upgrade (NULL until then).
-- Legacy accounts keep everything they have. After the deadline
-- (api/core/accounts-v2.mjs) they only lose features gated behind v2.
ALTER TABLE users ADD COLUMN account_version INTEGER NOT NULL DEFAULT 1
  CHECK (account_version IN (1, 2));
ALTER TABLE users ADD COLUMN accounts_v2_at INTEGER;
