# Wempo Chat

chat for the Wempo's Forum crowd, as its own thing :3

Wempo Chat is a Cloudflare Worker with one D1 database. It has its own
accounts; you can link one to your Wempo's Forum account, and Wempo employees
sign in with Wempo Accounts. See [docs/plan.md](docs/plan.md).

## Hacking on it

```sh
pnpm install
pnpm test        # node --test
pnpm run db:migrate:local
pnpm dev         # http://localhost:8787
```

For `pnpm dev`, put a `PASSWORD_PEPPER=<32+ random characters>` line in
`.dev.vars` first (it's git-ignored; never commit it).

## What's in the box

- `src/core.mjs`: crypto, sessions, rate limits, the image sanitizer.
- `src/accounts.mjs`: accounts, forum-account linking, employee sign-in, admin.
- `src/chat.mjs`: lobby, Who's Online, DMs, groups, pictures, reactions, reports, blocks.
- `src/worker.mjs`: the Worker entry.
- `src/import.mjs` + `wrangler.import.toml`: the one-off, re-runnable import
  of the forum's chat data. It only reads the forum database and only
  `INSERT OR IGNORE`s here; the steps are at the top of `wrangler.import.toml`.
- `public/`: the web app (plain HTML, CSS and one ES module, no build step).

## Secrets

Set with `wrangler secret put <NAME>` (stdin), never committed:

- `PASSWORD_PEPPER`: Wempo Chat's own pepper, not the forum's.
- `CHAT_LINK_TOKEN`: the same value on this Worker and on the forum Worker.
  Forum-account linking stays off until both have it.
- `RELAY_TOKEN`: Wempo Accounts' relay token. Employee sign-in stays off
  until it's set, and Wempo Accounts has to know this Worker
  (`RELAY_WORKER_NAME`) and allow it as a return site.

Deploy only with `pnpm run deploy` (it stamps the commit).

## License

AGPL-3.0-or-later. See [LICENSE.txt](LICENSE.txt). Every `.js`/`.mjs`/`.css`
file carries the license notice and SPDX lines.
