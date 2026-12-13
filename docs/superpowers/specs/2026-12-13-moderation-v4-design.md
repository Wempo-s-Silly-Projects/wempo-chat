# Moderation v4: design

Status: approved by the owner (2026-12-13). Nothing here is built yet.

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
- Production schema/data changes only via a migration applied under the full
  NAME-PRESENCE ritual. The reset is such a migration.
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
- `outcome` TEXT CHECK IN ('warning', 'ban', 'permanent_ban')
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

Changes to existing tables
- `bans`: add `case_id` INTEGER NULL. Rows with `case_id IS NULL` created
  before launch are the **v3 archive**.
- `appeals`: allow `kind = 'case'` with a `case_id` column. Existing kinds
  stay for archive rows.

Points that count: the sum of `points` over a member's infractions in
`active` cases created in the last 90 days. Overturned cases count zero.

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
  would ask for longer, it opens a `pending_review` case with the suggested
  length and applies at most a 24-hour ban meanwhile; a staff member
  confirms or changes it from the desk. Appeals on automatic cases always go
  to a human.
- **WempoGPT / WemposClaude AI reviews:** unchanged, report-only. A finding
  shows on the desk with a "Turn into case" button that pre-fills a draft
  (reason, severity guess, content snapshot); a human submits it. No AI
  identity can open, edit or overturn a case. (A future, explicitly
  permissioned WemposClaude authority can plug into the same case API; off
  until the owner says so.)

## Member experience

- **Warning:** next page load shows a full-width notice (case ID, each
  infraction with reason, severity and saved content, the moderator note,
  "Read the rules"). Posting, replying and chatting are blocked until the
  member clicks **"I understand"**; reading is not blocked.
- **Ban:** the ban screen is rebuilt in the Polytoria shape: case ID,
  "Banned for N days" (or "Permanently banned"), each infraction, the
  moderator note, the exact date and time it ends (in the member's locale
  and time zone), "Read the rules" and "Appeal" (the existing session-less
  form, now tied to the case).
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

## Launch-day reset (migration `0101_moderation_v4_reset.sql`)

- `UPDATE bans SET revoked_at = <launch>, revocation_reason = 'v4 reset'
  WHERE revoked_at IS NULL` (applies to timed and permanent bans).
- Delete `banned_ips` rows for those bans (an IP ban without a live ban is
  meaningless; the ban rows themselves keep the record).
- Pending appeals on archived bans: `status = 'denied'` is wrong, so add a
  `'closed'` status meaning "resolved by reset".
- No notice to members about the reset.
- Applied only under the NAME-PRESENCE ritual (name checked in
  `d1_migrations` before and after).

## Builder's calls (settled during review; owner may override)

- **AutoMod runner protocol.** AutoMod's rules live in a separate local
  runner that polls `/api/automod/queue` and POSTs
  `{type, id, action: hide|ban|report, reason, ban_hours}`
  (`api/automod.mjs`). v4 extends that contract without breaking it:
  optional `category`, `severity` and `suggested_hours` fields. When they're
  missing (old runner), the worker maps: `reason` → `other` with the text as
  the moderator note, severity from `ban_hours` (none → light, ≤24h →
  moderate, longer → severe). `ban_hours > 24` → `pending_review` with a
  24-hour ban meanwhile. Updating the runner to send the new fields is the
  owner's job, outside this repo.
- **Overturn = full undo.** Overturning a case, or approving its appeal
  (same thing), revokes its `bans` row and IP rows, restores the content it
  removed, and makes its points count zero. The desk's existing Unban and
  Restore controls, used on a case-linked ban or content, go through the
  case overturn, so case and ban row never drift. They stay as they are for
  anything outside a case.
- **Amending a case.** Notes can be edited any time. On an `active` ban
  case, staff can amend the outcome or length with a required reason. The
  `bans` row updates in the same batch, and the mod log records before and
  after. `pending_review` confirmation is an amend.
- **Removing content, per kind.** Each kind uses its surface's existing staff
  removal: posts and replies are hidden (visibility `hidden`), lobby, wall
  and group-DM messages are removed the way staff remove them today, and
  profile fields (bio, status, custom CSS) are cleared. DM content can be
  snapshotted only from a reported DM, matching today's privacy rule. No
  case can pull unreported private messages.
- **Reset scope.** `0100` and `0101` ship and apply together. `0101`
  revokes only `bans` rows with `case_id IS NULL`, as a second guard.
- **Warning appeals.** Warned members appeal while signed in, from "My
  moderation history" (a signed-in route). Ban appeals keep the
  session-less form.

## Owner decisions

1. **Old content comes back.** The reset restores content that was hidden
   only because its author was banned (that's automatic: it's a read-time
   filter on active bans). Individually moderated content stays hidden.
   `0101` is a plain revoke, with no extra hide pass.
2. **Categories:** all nine as listed. `other` requires a written
   explanation (`mod_infractions.details`).

## Left to the builder

- Exact UI layout of the case form and notices (follow existing desk and
  panel styles).
- Public ID generation (random, retried on collision).
- Test plan: visibility-law sweep (`tests/wave40-cross-route-visibility`)
  must stay green; new tests for points window, ladder, AutoMod 24-hour cap,
  pending review, reset migration, appeal routing, warning acknowledgement
  gating writes.
