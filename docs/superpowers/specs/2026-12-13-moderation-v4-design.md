# Moderation v4: design

Status (2026-12-13):
- **Design decisions: approved by the owner.** That covers the case model,
  the builder's calls with the owner's clarifications, the `mod_holds`
  ownership model, the appeals rebuild, non-restorable deleted messages,
  the ritual-only reset armed by `0100`, and pending AutoMod cases.
- **Final specification sign-off: pending.** The owner has not yet signed
  off on this text as a whole.
- **Implementation authorisation: pending.** No implementation, merge,
  migration or deploy until the owner explicitly approves.

Kept separate from PR #61 (AI engine) and PR #68 (CAPTCHA).

## Why

Moderation grew in layers: v1 was reports and bans, v2 added features without
structure, v3 added the desk sidebar. Bans are still one free-text reason, an
optional expiry and a revoke field. There are no warnings, no categories, no
severity, no record of what was posted, and nothing that makes two moderators
treat the same behaviour the same way. v4 rewrites moderation around **cases**
(modelled loosely on Polytoria's notices) and starts every member fresh.

## Goals

- One case per moderation action, with a short public case ID (e.g.
  `#14DC35CDA7`), one or more infractions, and a clear outcome.
- Warnings as a real, first-class outcome, not just "a ban of zero length".
- Each infraction saves the offending content when it is issued, so a
  notice never shows "undefined" after the post is gone (the bug in
  Polytoria's own notice).
- Consistency without rigidity: severity points with a 90-day expiry and a
  *suggested* escalation ladder; moderators can always override.
- Rule-based AutoMod opens real v4 cases on its own, up to 24-hour bans.
- A full ban reset on launch day: everyone currently banned is unbanned; the
  old record is kept as a read-only "v3 archive".
- A member-facing notice that says exactly what happened, why, until when,
  and how to appeal.

## Non-goals

- Changing the AI assistants. WempoGPT and WemposClaude AI reviews stay
  **report-only**, exactly as PR #61 built them. That work stays in #61.
- Moving member sign-in off Wempo Accounts (Accounts is becoming staff-only
  SSO). That is its own change.
- The voice/copy rewrite (its own project). v4's new strings are written in
  the maintainer's voice from the start, though.
- Rewriting the 37 read paths that check `bans` (feeds, search, chat,
  profiles, visibility law, ...). They keep working unchanged.

## Anti-goals (a failure even if it works)

- A punishment calculator: moderators must never be forced into a duration.
- AI findings and rule-based AutoMod blurred into one mechanism. They stay
  visibly separate: AI reviews never enforce; AutoMod cases are marked
  automatic.
- Losing history. The reset revokes; it never deletes.
- Leaking moderation details publicly: case contents are visible only to the
  member concerned and staff.

## Constraints

- Cloudflare D1 only (no KV); vanilla ES modules; no `innerHTML`; every
  string translated in all locale files; AGPL headers; never touch
  `api/vendor/*`.
- The visibility law (`api/core/visibility.mjs`, `ACTIVE_BAN_SQL`) reads the
  `bans` table. An active ban hides all of that member's content at read
  time. v4 must keep `bans` as the enforcement row so that law keeps working.
- Production schema/data changes only under the full NAME-PRESENCE ritual:
  `0100` as a migration, the reset as a ritual-only script in `docs/sql/`
  (see "Launch-day reset").
- Migration numbers: PR #61 takes `0099`; v4 starts at `0100` (renumber if
  merge order changes).
- Staff = admin or owner (`api/core/roles.mjs`). Staff cannot be the target
  of a case (demote first).
- The ban screen is session-less (banned members have no session); appeals
  from it prove identity with username + password, as today.

## Approaches considered

1. **Cases on top of `bans` (chosen).** New `mod_cases` and
   `mod_infractions` tables; a ban outcome also writes a `bans` row carrying
   `case_id`. Every existing ban check keeps working; the reset is a plain
   revoke. Cost: two sources (case + ban row) must stay in step, handled in
   one write path.
2. **Replace `bans` with cases.** Cleaner model, but every one of the 37
   readers and the visibility law must be rewritten and re-proven at once:
   a large, risky diff for no member-visible gain.
3. **Extend `bans` with columns** (category, severity, content). Smallest
   diff, but warnings and multi-infraction cases don't fit a ban row, and
   the model stays the v3 one.

## Data model (new tables, migration `0100_moderation_v4.sql`)

`mod_cases`
- `id` INTEGER PK; `public_id` TEXT UNIQUE (10 uppercase hex chars, random)
- `user_id` (target), `created_by` (staff user id, NULL when automatic),
  `source` TEXT CHECK IN ('staff', 'automod')
- `outcome` TEXT CHECK IN ('removal', 'warning', 'ban', 'permanent_ban')
  - `removal` (owner-approved 2026-12-13): the offending content is
    removed in one of two ways, and every removal case has at least one of
    them per infraction with content: a **case-owned hold** (posts,
    replies, profile fields: restorable) or a **`not_restorable` effect**
    (hard-deleted lobby, wall and group-DM messages). A removal case is not
    required to have a hold. Both keep the snapshot and the same appeal.
    The infraction's points count toward the 90-day total. It never blocks
    writing and needs no acknowledgement. The member gets a notice with the
    reason and the rule it broke, and can appeal through the normal
    human-reviewed appeal (signed in, from the notice or "My moderation
    history"; `appeals.kind = 'case'`). Its points can raise the
    *suggestion* the desk shows staff later, but a removal on its own never
    imposes a write restriction or a ban. `ban_id` and `expires_at` stay
    NULL, and `removed_content = 1`.
- `removed_content` INTEGER 0/1 (content was hidden as part of the case)
- `ban_id` INTEGER NULL → `bans.id` for ban outcomes
- `expires_at` INTEGER NULL (ban end; NULL for warnings and permanent)
- `moderator_note` TEXT NULL (≤ 1000 chars, shown to the member)
- `staff_note` TEXT NULL (≤ 1000 chars, staff only)
- `points` INTEGER (sum of infraction points at issue time)
- `status` TEXT CHECK IN ('active', 'pending_review', 'overturned')
- `acknowledged_at` INTEGER NULL (warnings: when the member clicked
  "I understand")
- `created_at`, `overturned_at`, `overturned_by`, `overturn_reason`

`mod_infractions`
- `id`, `case_id` → `mod_cases.id`
- `reason` TEXT CHECK IN ('spam', 'advertising', 'harassment',
  'hate', 'nsfw', 'personal_info', 'ban_evasion', 'impersonation', 'other')
- `severity` TEXT CHECK IN ('light', 'moderate', 'severe')
- `points` INTEGER (from severity: light 1, moderate 3, severe 6)
- `content_kind` TEXT NULL CHECK IN ('post', 'reply', 'lobby', 'dm',
  'group_dm', 'wall', 'profile')
- `content_id` INTEGER NULL (link back while it exists)
- `details` TEXT NULL (≤ 500 chars; required when `reason = 'other'`,
  enforced by a CHECK and by the API)
- `content_snapshot` TEXT NULL (the text as it was, ≤ 4750 chars; images
  recorded as "[image]" plus the attachment id)

`mod_holds` (who is keeping a restriction in place; the ownership ledger)

A restriction on a piece of content (a hidden post or reply, a cleared
profile field) can be wanted by several owners at once: two cases, a manual
staff hide, an AutoMod hide outside a case, or a WemposClaude post action
that the owner has separately authorised. Each owner holds its own row; the
restriction lifts only when the last active hold is released.
- `id`; `target_kind` TEXT CHECK IN ('post', 'reply', 'profile_field');
  `target_id` INTEGER; `target_field` TEXT NULL (`bio`, `status`,
  `custom_css` for profile fields, else NULL)
- `holder_kind` TEXT CHECK IN ('case', 'staff', 'automod', 'wemposclaude',
  'legacy'); `holder_id` INTEGER NULL (case id, staff user id,
  `automod_actions.id`, the WemposClaude action's id; NULL for legacy)
- `created_at`, `released_at` NULL, `released_by` NULL,
  `release_reason` TEXT NULL
- Partial UNIQUE index on (`target_kind`, `target_id`,
  `ifnull(target_field, '')`, `holder_kind`, `ifnull(holder_id, 0)`) WHERE
  `released_at IS NULL`: one live hold per owner per target, so a repeated
  hide by the same owner is a no-op. The `ifnull` wrapping is required
  because SQLite treats NULLs as distinct in UNIQUE indexes: on the raw
  columns, legacy holds (`holder_id` NULL) and post/reply holds
  (`target_field` NULL) could be duplicated. Hold writes, including the
  `0100` legacy backfill, use `INSERT OR IGNORE` against this index, and a
  migration test runs the backfill twice and asserts one legacy hold per
  target.
- **Every** path that hides or clears content writes its hold in the same
  `db.batch` as the change: the case flow, the desk's existing Hide, the
  report-queue hide (`api/reports.mjs`), the bulk member hide
  (`api/mod-tools.mjs`), AutoMod hides (`api/automod.mjs`), and any
  WemposClaude post action authorised in #61 or later. A path that hides
  without writing a hold fails review; a test sweeps for `visibility =
  'hidden'` writes without one. Hiding something already hidden still
  writes the new owner's hold.
- **Legacy holds.** `0100` inserts one `legacy` hold for every post and
  reply that is moderation-hidden at apply time (`visibility = 'hidden' AND
  staged_at IS NULL`; scheduled drafts are the author's, not moderation).
  So no v4 reversal can ever un-hide something hidden before v4. A legacy
  hold is released only through the deliberate restoration process below.
- **Who releases which hold.**
  - `case` holds: only that case's overturn or approved appeal. Never a
    Restore.
  - The acting staff member's own `staff` hold: their Restore releases it
    by default.
  - Another moderator's `staff` hold, an `automod` hold outside a case, a
    `wemposclaude` hold, or a `legacy` hold: the **deliberate restoration
    process**. The Restore dialog lists every live hold on the target with
    its owner; each of these must be ticked individually, with a required
    reason, and the mod log records the before and after for each hold
    released. Nothing is released implicitly.
  - Content comes back only when no live hold remains (and the version check
    passes); otherwise the desk names who still holds it.
- Bans already have per-owner rows (`bans`, and `banned_ips` keyed per ban
  in `0030_ip_bans.sql`), so they need no hold: a ban's own rows are its
  hold.

`mod_case_effects` (what one case changed, with the values to put back)
- `id`, `case_id` → `mod_cases.id`; `hold_id` NULL → `mod_holds.id`
- `kind` TEXT CHECK IN ('ban', 'ip_ban', 'hide_post', 'hide_reply',
  'remove_message', 'clear_profile_field')
- `target_table`, `target_id`, `target_field` NULL
- `before_value` TEXT NULL (prior visibility or field text; for a removed
  message, the snapshot)
- `target_version` TEXT NULL (the content's version when the case acted:
  `posts.edited_at` / the reply's equivalent, or the field's text for
  profile fields)
- `applied_at`, `reverted_at` NULL, `revert_skipped_reason` TEXT NULL
  CHECK IN ('held_by_other', 'changed_since', 'not_restorable')

Ban-id watermark guarantee (verified 2026-12-13, not assumed):
- `bans.id` is `INTEGER PRIMARY KEY AUTOINCREMENT` (rebuilt that way in
  `0002_forum_v2.sql`, which copied ids and renamed in place; no later
  migration rebuilds or drops `bans`, and none touches its
  `sqlite_sequence` row; `0034` and `0036` touch other tables). With
  AUTOINCREMENT, SQLite gives each new row an id greater than every id the
  table has *ever* used, tracked in `sqlite_sequence`, so a deleted id is
  never reused (sqlite.org/autoinc.html).
- Deletes do happen: account deletion (`api/profiles.mjs`) and
  `users ON DELETE CASCADE`. Checked on a database built from every
  migration: insert ids 1 to 3, delete id 3 and its user, insert again:
  the new ban gets id 4 and `sqlite_sequence` reads 4. No reuse.
- The only insert path (`api/bans.mjs`, `applyUserBan`) never supplies an
  explicit id; v4's case write path must do the same.
- Caveat: a future migration that rebuilds `bans` without carrying its
  `sqlite_sequence` row, or a hand write to `sqlite_sequence`, would break
  the guarantee. So between `0100` and the reset no migration may rebuild
  `bans`; gate 4 checks it; and a test pins AUTOINCREMENT on `bans`,
  `sqlite_sequence.seq >= max(id)`, and no reuse after deletes.

Every case write path (staff, AutoMod, amend) records its effects and holds
in the same `db.batch` that applies them. No effect row, no reversal.

Changes to existing tables
- `bans`: add `case_id` INTEGER NULL. Rows with `case_id IS NULL` created
  before launch are the **v3 archive**.
- `appeals`: verified against the live schema. `0029_vision_auto_mod.sql`
  created it with `kind CHECK IN ('auto_image', 'auto_text', 'ban')` and
  `status CHECK IN ('pending', 'approved', 'denied')`, plus
  `UNIQUE (user_id, action_id)` and `UNIQUE (user_id, ban_id)`; no later
  migration changed it (`0039` only deleted rows) and no table references
  it. SQLite cannot widen a CHECK in place, so `0100` **rebuilds** `appeals`
  the way `0036` rebuilt `notifications`: stash the `sqlite_sequence`
  headroom, create `appeals_new` with `kind` adding `'case'`, `status`
  adding `'closed'`, a nullable `case_id` and `UNIQUE (user_id, case_id)`,
  copy every row, drop, rename, restore `idx_appeals_status` and the
  sequence. Existing kinds and statuses stay valid for archive rows. A
  migration test asserts, on a database built from every migration, that
  inserting `kind = 'case'` and setting `status = 'closed'` both succeed,
  and that row count and max id are unchanged by the rebuild.

Points that count: the sum of `points` over a member's infractions in
`active` cases created in the last 90 days. Overturned cases count zero.
A `pending_review` AutoMod case counts **zero until staff confirm it**
(its provisional 24h ban still applies); once confirmed it counts from its
original `created_at`. *(Builder's call 2026-12-13, owner may override.)*

## Suggested escalation ladder

| Active points (after this case) | Suggested outcome |
|---|---|
| 1–2 | Warning |
| 3–4 | 1-day ban |
| 5–6 | 3-day ban |
| 7–9 | 7-day ban |
| 10–14 | 30-day ban |
| 15+ | Permanent ban |

The desk shows the suggestion; the moderator can pick any outcome and
length. When they pick something other than the suggestion, the case form
asks for a staff note (one line is enough). Thresholds live in one constant
so they are easy to tune.

## Who can do what

- **Staff (admin/owner):** open, edit notes on, and overturn cases; any
  outcome, any length; decide appeals. IP bans stay owner-only, as an
  option on a ban case (reuses `banned_ips`).
- **Rule-based AutoMod:** opens cases with `source = 'automod'` for
  warnings, content removal and bans of **24 hours or less**. When its rules
  would ask for longer, it opens a `pending_review` case recording the
  suggested length. Only AutoMod's own ceiling (a ban of at most 24 hours)
  is applied meanwhile, and the desk shows it as provisional. Nothing past
  24 hours is ever enforced until a staff member confirms or changes it
  (see "Amending a case"). If nobody confirms, the provisional ban expires
  naturally at 24 hours and the case stays pending in the queue: no
  automatic extension, escalation or enforcement of the suggested length. Appeals on automatic
  cases always go to a human.
- **WempoGPT / WemposClaude AI reviews:** unchanged, report-only. A finding
  shows on the desk with a "Turn into case" button that pre-fills a draft
  (reason, severity guess, content snapshot); a human submits it. No AI
  identity can open, edit or overturn a case. (A future, explicitly
  permissioned WemposClaude authority can plug into the same case API; off
  until the owner says so.)

## Member experience

- **Warning:** next page load shows a full-width notice (case ID, each
  infraction with reason, severity and saved content, the moderator note,
  "Read the rules", "Appeal"). Until the member clicks **"I understand"**
  or an appeal on that warning is resolved in their favour, the warning
  blocks **publishing and contacting others**: posts, replies, lobby
  messages, DMs, group DMs, wall posts and profile-text edits (the full
  route inventory is in the implementation plan). Ordinary interaction
  stays **allowed** (owner decision 2026-12-13): DM reactions, poll votes
  and follows, with tests proving they still work. Reading is never
  blocked. The member can appeal before acknowledging, and an open appeal
  does not lift the block.
- **Ban:** the ban screen is rebuilt in the Polytoria shape: case ID,
  "Banned for N days" (or "Permanently banned"), each infraction, the
  moderator note, the exact date and time it ends (in the member's locale
  and time zone), "Read the rules" and "Appeal" (the existing session-less
  form, now tied to the case).
- **Removal:** a one-time notice on next page load (case ID, each
  infraction with reason, severity, the rule and the saved content, the
  moderator note, "Read the rules", "Appeal"). It's dismissible, doesn't
  block anything, and stays in "My moderation history".
- **Removed content** shows nothing new publicly; the member sees it listed
  in the notice.
- **"My moderation history"** page in settings: the member's own cases
  (active and past), statuses and appeal state. No v3 archive rows (fresh
  start).

## Desk (staff)

- **Member page → Moderation tab:** current active points, the case
  timeline, and a collapsed **v3 archive** section (old bans, reasons,
  AutoMod actions; read-only, counts toward nothing).
- **New case form** (one form replaces the separate ban and warning flows):
  pick content (pre-filled when opened from a report, an AutoMod hit or an
  AI finding) → add infractions → see the suggestion → choose the outcome →
  notes → submit.
- **Queues:** pending-review AutoMod cases, open appeals, open reports
  (reports stay as they are, gaining an "Open case" action).
- **Mod log:** every case, edit, overturn and appeal decision, with actor
  (staff name or "AutoMod").

## Launch-day reset (ritual-only script `docs/sql/moderation-v4-reset.sql`)

The reset is **not a migration**. It lives in `docs/sql/` (one-off scripts,
never read by `wrangler d1 migrations apply`), so no routine migration run
or unrelated deploy can ever apply it. `0100` stays in `migrations/`.

What it does:
- Revokes every legacy active ban: `bans` rows with
  `id <= legacy_max_ban_id` (the watermark `0100` recorded),
  `case_id IS NULL` and `revoked_at IS NULL` (timed and permanent alike),
  with `revocation_reason = 'v4 reset'`. The set is defined by ban id, not
  time: `bans.id` is AUTOINCREMENT, so ids only grow, and neither a ban made
  in the same second as `0100` nor a manual non-case ban made after `0100`
  can fall on the wrong side.
- Deletes only the `banned_ips` rows whose `ban_id` is one of those revoked
  bans. `banned_ips` is keyed per ban, so an IP still covered by any other
  live ban stays blocked.
- Closes pending appeals on those bans with the `'closed'` status
  ("resolved by reset"), not `'denied'`.
- Touches nothing else: no v4 case or `case_id` ban row, no `mod_holds`, no
  content, no thread locks, thread mutes or member blocks.
- No notice to members about the reset.

Armed by `0100`, atomic, with a completion marker:
- `0100` creates the one-row `mod_v4_reset` table (`id = 1` enforced by a
  CHECK; `legacy_max_ban_id` INTEGER NOT NULL; `cutoff` INTEGER NOT NULL;
  `armed_at`; `completed_at` NULL) and **arms** it with one row:
  `legacy_max_ban_id = (SELECT ifnull(max(id), 0) FROM bans)` and `cutoff`
  = the moment `0100` is applied. The watermark defines the legacy set; the
  cutoff time is kept for the record only. The script reads both from this
  row, never from a literal, and does nothing if the row is missing (not
  armed).
- The script runs as **one** D1 call (`wrangler d1 execute --remote
  --file`). D1 runs each request in a transaction it manages itself
  (explicit `BEGIN`/`COMMIT` are rejected), and `batch()` is documented as
  one transaction that rolls back entirely on failure
  (developers.cloudflare.com/d1/worker-api/d1-database/#batch, checked
  2026-12-13). For a remote `--file`, the only evidence is Wrangler's own
  output as shown in developers.cloudflare.com/d1/get-started/ (checked
  2026-12-13): "Note: if the execution fails to complete, your DB will
  return to its original state and you can safely retry." That is tool
  output, not a stated guarantee, so the ritual proves it before the real
  run:
  the same file with a deliberately failing last statement, run against a
  scratch remote D1 database, must leave no changes. If that can't be
  shown, the script runs instead as a single `batch()` from a one-off
  owner-run script, which is documented as atomic.
- Every statement is conditioned on the armed row existing with
  `completed_at IS NULL`, and the last statement sets `completed_at`, so
  the completion marker commits only with the rest.
- Belt and braces: each statement is also convergent on its own (revoke
  only `revoked_at IS NULL` legacy rows; delete IP rows and close appeals
  keyed on bans already carrying `revocation_reason = 'v4 reset'`). Even if
  atomicity ever failed, a retry would finish the same job instead of
  doubling it. A partial failure therefore never leaves an unsafe retry
  state.
- What the marker can and can't do: it stops a **repeat** execution once
  the first run has committed. It cannot stop an early or mistaken
  **first** run. That is what the gates below are for.

Gates (all required, in order, under the `wempos-forum-ritual` skill):
1. Explicit owner approval for this run, on this environment, in their own
   words.
2. Target database verified by name **and** id against
   `origin/release:wrangler.toml` (the production config; checked
   2026-12-13: `wempo-forum-data`, id `e648d306-2c2b-4ddc-aaf1-cef2e023a88c`),
   read with `git show origin/release:wrangler.toml` after a fresh fetch,
   never from the working tree. `main`'s `wrangler.toml` is the **beta**
   config (`wempos-forum-beta`, `wempo-forum-data-beta`) and must not be
   used for a production run.
3. v4 confirmed live: `/api/version` reports the release SHA that contains
   v4, and the case API answers.
4. NAME-PRESENCE: `0100_moderation_v4` present by name in `d1_migrations`;
   the `mod_v4_reset` row exists with its `legacy_max_ban_id`, `cutoff`
   and `completed_at IS NULL`; `sqlite_sequence.seq` for `bans` is at
   least `legacy_max_ban_id`, and no migration after `0100` touched `bans`.
5. Before snapshot: the ids of the bans, IP rows and appeals the script
   will touch (a read-only `SELECT` with the same conditions).
6. Run the script once.
7. After verification: `completed_at` set; exactly the snapshotted ban ids
   revoked with `'v4 reset'`; those IP rows gone and no others; those
   appeals `'closed'`; v4 case-linked bans unchanged. Counts are reported,
   never used as the pass check.

Beta and production are separate procedures:
- **What `0100` changes.** It is not create-only. It adds `mod_cases`,
  `mod_infractions`, `mod_holds`, `mod_case_effects`, `mod_case_events`
  (the mod log) and `mod_v4_reset`;
  adds `bans.case_id`; **rebuilds `appeals`** (widened CHECKs, `case_id`,
  rows and sequence preserved); backfills `legacy` holds; and arms
  `mod_v4_reset` with the ban-id watermark and cutoff. It revokes, hides
  or restores nothing.
- **Migration `0100`.** Reaching beta: applied to `wempo-forum-data-beta`
  through the normal `main` flow and its own ritual. Reaching production:
  only after the release gate, under the NAME-PRESENCE ritual against the
  production database. Applying `0100` anywhere **arms** that database; it
  never runs the reset.
- **Reset script.** Never part of any deploy, migration run or Workers
  Build, on either environment. A beta reset and a production reset are
  two separate runs, each needing its **own** explicit owner approval and
  all seven gates against that environment's own config (beta: `main`'s
  `wrangler.toml`; production: `origin/release:wrangler.toml`). `0100`
  reaching beta never implicitly authorises a beta reset, and a beta reset
  never authorises a production one.
- The reset script stays a separate file from the schema migration.

Recovery (written into the ritual before the run, not improvised):
- **The run fails and `completed_at` is still NULL.** The transaction
  rolled back, so nothing changed. Re-check gates 2 to 5 (the before
  snapshot must still match), fix the cause, and run once more with fresh
  owner approval. The convergent statements make this safe even if the
  rollback was somehow incomplete; the before/after comparison would show
  it.
- **`completed_at` is set but the after check fails.** Stop. Don't rerun
  (it would no-op). Report the exact mismatching ids to the owner. Any
  correction is a separate, owner-approved script under the same ritual,
  never a hand edit of production D1.
- **It ran too early** (before v4 was live). Everyone's legacy ban was
  revoked with nothing replacing it. That's the intended end state anyway,
  only sooner, and the v3 archive keeps every record. Report it; staff can
  open v4 cases where needed. No automatic re-ban.

## Builder's calls (design decisions approved 2026-12-13, with the owner's clarifications)

- **AutoMod runner protocol.** AutoMod's rules live in a separate local
  runner that polls `/api/automod/queue` and POSTs
  `{type, id, action: hide|ban|report, reason, ban_hours}`
  (`api/automod.mjs`). v4 keeps that contract working unchanged and adds
  optional `category`, `severity` and `suggested_hours` fields. Defaults
  when they're missing (old runner): category `other`; severity from
  `ban_hours` (none → light, ≤ 24h → moderate, longer → severe); length
  from `ban_hours`. When the category is `other` (sent or defaulted), the
  runner's `reason` text fills the required explanation
  (`mod_infractions.details`, trimmed to 500 chars) **and** is kept as the
  moderator note. Anything over 24 hours waits for staff review as
  described under "Who can do what": never enforced past 24h on its own.
  Action mapping: `hide` → a `removal` case (content held by the case);
  `ban` → a `ban` case of `ban_hours` (capped at 24h, longer → pending
  review); `report` → no case, a report in the queue as today; **`warn`**
  (new, optional) → a `warning` case, with the same write block and
  acknowledgement as a staff warning. An old runner that never sends `warn`
  is unaffected; an unknown action is still rejected. This is how AutoMod
  issues warnings. *(Builder's call 2026-12-13, owner may override.)*
  Updating the runner to send the new fields is the owner's job, outside
  this repo.
- **Overturn = full undo, of this case only.** Overturning a case, or
  approving its appeal (same thing), releases what that case owns and
  nothing else:
  - its `bans` row is revoked and its own `banned_ips` rows deleted. An IP
    stays blocked while any other live ban (another case, a manual staff
    ban) still has a row for it;
  - each content hold it owns is released. The content is restored only if
    **no other active hold** remains on it (another case, an independent
    staff hide, AutoMod, an authorised WemposClaude action, or a legacy
    hold) **and** its version still matches `target_version` (not edited,
    deleted or restored since). Otherwise the effect is skipped with
    `held_by_other` or `changed_since`, the restriction stays, and the desk
    lists what was skipped and who still holds it;
  - its points count zero.
  The desk's existing Unban and Restore controls, used on a case-linked ban,
  go through the case overturn, so case and ban row never drift. Restore on
  content follows "Who releases which hold" above: never a case hold, only
  the actor's own staff hold by default, anything else only by explicit
  per-hold choice with a reason.
- **Amending a case.** Notes can be edited any time. On any `active` case
  (removal, warning, ban or permanent ban), staff can amend the outcome or
  ban length; a reason is required. Moving to a ban writes the case's
  `bans` row; moving away from a ban revokes it; moving to a warning adds
  the acknowledgement gate; moving away from one lifts it. Content holds
  and effects stay with the case. The `bans` row and the case's effect rows
  update in the same batch, and the mod log keeps the before and after
  values. *(Widened from ban-only to match the plan; builder's call
  2026-12-13, owner may override.)* Confirming (or changing) a
  `pending_review` AutoMod case is an amend, with the same rules.
- **Removing content, per kind.** Each kind uses its surface's existing staff
  removal: posts and replies are hidden (visibility `hidden`) with a hold,
  profile fields (bio, status, custom CSS) are cleared with a hold, and
  lobby, wall and group-DM messages are removed the way staff remove them
  today (a hard delete, e.g. `api/chat.mjs`). A deleted message can't be
  recreated, so its effect is recorded as `not_restorable`. The case keeps
  the snapshot, visible only to staff (and to the member concerned, in their
  own notice). An overturn or approved appeal reports explicitly, on the
  desk and in the mod log, that the original message cannot be recreated;
  it never pretends to restore it. Snapshots are kept for every kind.
  DM content can be snapshotted only from a reported DM,
  matching today's privacy rule. No case can pull unreported private
  messages.
- **Reset scope.** `0100` (schema, in `migrations/`) and the reset script
  (in `docs/sql/`, ritual-only), with the atomicity and gates in
  "Launch-day reset". The reset revokes only legacy active bans
  (`case_id IS NULL`) and never touches v4 cases or other restrictions.
- **Warning appeals.** Warned members appeal while signed in, from the
  warning notice or "My moderation history" (a signed-in route), and can do
  so before clicking "I understand". Writing stays blocked until they
  acknowledge or the appeal is resolved in their favour (which overturns the
  case). Ban appeals keep the session-less form.

## Owner decisions

1. **Old content comes back.** The reset restores content that was hidden
   only because its author was banned (that's automatic: it's a read-time
   filter on active bans). Individually moderated content stays hidden.
   The reset script is a plain revoke, with no extra hide pass.
2. **Categories:** all nine as listed. `other` requires a written
   explanation (`mod_infractions.details`).

## Left to the builder

- Exact UI layout of the case form and notices (follow existing desk and
  panel styles).
- Public ID generation (random, retried on collision).
- Test plan: visibility-law sweep (`tests/wave40-cross-route-visibility`)
  must stay green; new tests for points window, ladder, AutoMod 24-hour cap,
  pending review (nothing past 24h enforced before confirmation), old-runner
  defaults (`other` gets `details` from the reason), pending case's 24h ban
  expiring with the case still pending, reset script (second run is a
  no-op; not armed = no-op; a ban with id above the watermark, or made in
  the same second as `0100`, is untouched; a forced mid-script failure leaves
  `completed_at` NULL and no changes; leaves
  v4 ban rows, other live bans' IP rows, holds, thread locks and mutes
  untouched), `0100` appeals rebuild (`'case'` and `'closed'` accepted; rows
  and sequence kept), holds (two cases on one post: overturning one keeps it
  hidden; a case plus a staff hide; a case plus a legacy hold; an edited
  post is skipped as `changed_since`; shared IP stays blocked), the sweep
  for hide paths without a hold, appeal routing, warning appeals before
  acknowledgement, and acknowledgement gating writes; the `removal`
  outcome end to end (schema CHECK accepts it; the case API creates it from
  staff and from AutoMod `hide`; points count; no write block and no
  acknowledgement on any write route; the notice shows reason and rule; an
  appeal is accepted and, when approved, overturns it through the holds
  rules; the mod log records it), run for **both** restorable content (a
  post: the hold is released and the post returns, unless another hold or a
  version change stops it) **and** hard-deleted content (a lobby message:
  the approved appeal clears the case and its points, the staff desk and
  mod log say the message can't be recreated, and the member's history
  shows the appeal approved and the removal overturned, with no claim that
  the message is back); warning-allowed interactions (DM reactions, poll
  votes and follows succeed while a warning is unacknowledged); and ban ids (AUTOINCREMENT pinned,
  `sqlite_sequence.seq >= max(id)`, no reuse after deletes).
- Test baseline: v4 is judged against the authoritative **158-failure
  baseline** (owner decision 2026-12-13): `origin/main` `3552bd9` plus a
  three-file overlay, `pnpm install --frozen-lockfile`, Node 26.15.0, with
  an identical list on Node 22. The tree, commands and failing list are in
  the implementation plan, section 9. v4 is ready when it adds zero new
  failures against that list; it does not fix baseline failures in its
  diff. The earlier 178 and 238 runs are historical context only.
