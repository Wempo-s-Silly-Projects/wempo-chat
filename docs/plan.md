# Wempo Chat: the plan

Wempo Chat is the forum's chat panel, moved out into its own product.
Owner decisions (2026-12-15): own repo, own Worker, own D1 database; public
and AGPLv3 like everything else.

## What moves

Everything in the forum's chat panel: the lobby, Who's Online, 1:1 DMs, group
DMs, DM images, DM reactions and DM reports.

## Accounts

- Wempo Chat has its **own** accounts: username + password (12–128 chars,
  HMAC-peppered PBKDF2, same pipeline as the forum but its **own** pepper).
- Roles: `member`, `admin`, `owner` (the new names from the forum's role
  rename; no `moderator`).
- 2FA/passkeys follow Accounts v2 once that lands on the forum.

## Linking a forum account

One chat account ↔ one forum account, both sides optional, unlink any time.

1. In chat settings: **link my forum account** → chat makes a random `state`,
   stores its hash, redirects to `https://wempos-forum.com/link/wempo-chat?state=…`.
2. The forum page (signed in) asks "link this forum account to Wempo Chat?".
   On yes, the forum issues a one-time code (60 s, single use, bound to the
   state and the forum user id) and redirects back to
   `chat…/link/forum/callback?code=…&state=…`.
3. The chat Worker redeems the code server-to-server
   (`POST /api/integrations/wempo-chat/redeem` on the forum, authenticated
   with a shared secret held as a Wrangler secret on both sides, or a service
   binding), gets `{ forumUserId, username }`, and writes `forum_links`.

This mirrors the forum's existing Wempo Accounts redeem flow. Forum-side work:
one page, one redeem route, one table for codes. Linked users show their forum
name/avatar on request; the forum can show "on Wempo Chat" on profiles later.

## Employees: Wempo Accounts SSO

- "Sign in with Wempo Accounts" button, shown to everyone but only works for
  employees (Wempo Accounts is becoming employee-only).
- Same code-redeem pattern against accounts.wempos-forum.com. On first sign-in
  the chat Worker creates an account with `sso_subject` set and role `admin`
  (or `owner` for the owner). Later sign-ins find it by `sso_subject`.
- Losing employee status in Wempo Accounts → next sign-in drops the role back
  to `member` (or disables the SSO-only account).
- Needs a small change in the Wempo Accounts repo (separate repo).

## Moving existing chat data

Nothing in the forum is deleted. The import is a one-off, re-runnable script:

| Forum table | Wempo Chat table | Notes |
|---|---|---|
| `users` (only chat participants) | `legacy_forum_users` | id + username, for display only |
| `chat_messages` | `lobby_messages` | `legacy_forum_user_id`, `legacy_forum_message_id` (UNIQUE → re-runs are idempotent) |
| `dm_threads`, `dm_messages` | `dm_threads`, `dm_messages` | phase 2 |
| `dm_groups`, `dm_group_members`, `dm_group_messages` | same names | phase 2 |
| `dm_images`, `dm_image_chunks` | same / R2 later | phase 2 |
| `dm_message_reactions`, `dm_reports` | same names | phase 2 |
| `presence` | not imported | it's a 3-minute heartbeat |

- Imported rows keep `account_id = NULL`. When a forum member links a chat
  account, their history shows under it automatically (the link **is** the
  claim). No row is rewritten.
- Forum read-time hiding (active bans, blocks, deleted content) must carry
  over: hidden/deleted rows import as hidden, and blocks import too, so the
  import never makes something visible that the forum hides.
- DMs stay private: only participants (and admins under the report flow) see
  them, exactly as on the forum.

## Rollout

1. Scaffold (this commit): accounts + lobby + tests.
2. DMs + groups + images, admin tools, Who's Online, the web UI.
3. Forum-account linking (needs a forum change) and employee SSO (needs a
   Wempo Accounts change).
4. Import into the **beta** database; click through on beta.
5. The forum's chat panel becomes a link to Wempo Chat (forum change, beta).
6. Production for both, and turning off/archiving the forum's chat code,
   only with the owner's OK. Forum chat data is never deleted without it.
