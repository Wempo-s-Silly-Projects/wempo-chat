# Wempo Chat

chat for the Wempo's Forum crowd, as its own thing :3

Wempo Chat is a Cloudflare Worker with one D1 database. It has its own
accounts; you can link one to your Wempo's Forum account, and Wempo employees
sign in with Wempo Accounts. See [docs/plan.md](docs/plan.md).

## Hacking on it

```sh
pnpm install
pnpm test        # node --test
pnpm dev         # http://localhost:8787
```

Deploy only with `pnpm run deploy` (it stamps the commit).

## License

AGPL-3.0-or-later. See [LICENSE.txt](LICENSE.txt). Every `.js`/`.mjs`/`.css`
file carries the license notice and SPDX lines.
