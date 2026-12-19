# Wempo Chat: rules for AI agents

Same house rules as Wempo's Forum (see its AGENTS.md), in short:

- pnpm/pnpx only, never npm/npx. Deploy only with `pnpm run deploy`.
- The repo is public. Never commit `.dev.vars`, `.env` or `.env.*`. Secrets
  go in through `wrangler secret put` on stdin, never printed or committed.
- AGPLv3-or-later everywhere. Every `.js`/`.mjs`/`.css` file starts with the
  license notice + SPDX lines (copy from `src/worker.mjs`);
  `tests/chat.test.mjs` enforces it.
- Cloudflare D1 (and R2 for images later) only, no KV.
- Free-software browsers only for testing (Firefox, Chromium, WebKit).
- Never delete or rewrite imported forum chat data without the owner's OK.
- Wempo Chat is out of beta (2026-12-19): a push to `main` deploys the live
  chat at chat.wempos-forum.com, so treat it as a production push (owner's OK).
- Moderation happens in the forum's admin panel (admin.wempos-forum.com),
  through the `/api/forum-mod/*` door in `src/chat.mjs` (token-gated, forum
  service binding only). Keep chat's own `/api/admin/*` routes working too.
- Write the failing test first, then the fix. `pnpm test` must pass.
- Keep it lean on files: `src/core.mjs` (shared helpers), `src/accounts.mjs`,
  `src/chat.mjs`, `src/worker.mjs`, `src/import.mjs` (the one-off forum
  import, its own Worker), one test file, and `public/` (`index.html`,
  `app.js`, `styles.css`). Add to an existing module before making a new one;
  a new file needs a real reason.
- Imported forum rows are read through the `v_*` views (migration 0003), which
  resolve owners through `forum_links` at read time. Query the views, not the
  base tables, and never UPDATE or DELETE a row that has a `legacy_*` id
  except to set a soft marker (`left_at`, `removed_at`).
- User text goes into the page with `textContent`, never `innerHTML`.
