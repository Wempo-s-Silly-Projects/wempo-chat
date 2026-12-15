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
- Production needs the owner's OK. Beta is fine.
- Write the failing test first, then the fix. `pnpm test` must pass.
- Keep it lean on files: `src/core.mjs` (shared helpers), `src/accounts.mjs`,
  `src/chat.mjs`, `src/worker.mjs`, one test file. Add to an existing module
  before making a new one; a new file needs a real reason.
