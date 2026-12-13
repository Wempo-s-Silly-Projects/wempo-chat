-- moderation-v4-reset.sql: the Moderation v4 launch-day ban reset.
--
-- RITUAL ONLY. This is not a migration and must never be run by
-- `wrangler d1 migrations apply`, a deploy or a Workers Build. It runs once
-- per environment, by hand, as ONE call:
--   wrangler d1 execute <db> --remote --file docs/sql/moderation-v4-reset.sql
-- and only after all seven gates in the spec ("Launch-day reset") pass,
-- with the owner's explicit approval for that run on that environment.
-- Beta and production are separate runs with separate approvals.
--
-- What it does: revokes every legacy active ban (bans.id <= the watermark
-- 0100 recorded, case_id IS NULL, revoked_at IS NULL), deletes only those
-- bans' banned_ips rows, closes their pending appeals as 'closed', and
-- writes the completion marker LAST. It touches nothing else.
--
-- Every statement is conditioned on the armed row existing with
-- completed_at IS NULL (no armed row = no-op; second run = no-op), and each
-- is convergent on its own, so a retry finishes the same job instead of
-- doubling it.

UPDATE bans
SET revoked_at = CAST(strftime('%s', 'now') AS INTEGER),
    revoked_by = NULL,
    revocation_reason = 'v4 reset'
WHERE case_id IS NULL
  AND revoked_at IS NULL
  AND id <= (SELECT legacy_max_ban_id FROM mod_v4_reset WHERE id = 1 AND completed_at IS NULL);

DELETE FROM banned_ips
WHERE ban_id IN (
  SELECT id FROM bans
  WHERE revocation_reason = 'v4 reset' AND case_id IS NULL
    AND id <= (SELECT legacy_max_ban_id FROM mod_v4_reset WHERE id = 1 AND completed_at IS NULL)
);

UPDATE appeals
SET status = 'closed',
    decided_at = CAST(strftime('%s', 'now') AS INTEGER),
    decided_by = NULL
WHERE status = 'pending'
  AND ban_id IN (
    SELECT id FROM bans
    WHERE revocation_reason = 'v4 reset' AND case_id IS NULL
      AND id <= (SELECT legacy_max_ban_id FROM mod_v4_reset WHERE id = 1 AND completed_at IS NULL)
  );

UPDATE mod_v4_reset
SET completed_at = CAST(strftime('%s', 'now') AS INTEGER)
WHERE id = 1 AND completed_at IS NULL;
