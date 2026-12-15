# Wempo’s Forum
<picture><source media="(prefers-color-scheme: dark)" srcset="https://www.shieldcn.dev/github/ci/Wempo-s-Silly-Projects/wempos-forum.svg?variant=secondary&amp;size=sm&amp;mode=dark"><img alt="CI" src="https://www.shieldcn.dev/github/ci/Wempo-s-Silly-Projects/wempos-forum.svg?variant=secondary&amp;size=sm&amp;mode=light"></picture>
<picture><source media="(prefers-color-scheme: dark)" srcset="https://www.shieldcn.dev/badge/Hosting-Cloudflare_Workers-F38020.svg?logo=cloudflare&amp;variant=branded&amp;size=sm&amp;mode=dark"><img alt="Hosting · Cloudflare Workers" src="https://www.shieldcn.dev/badge/Hosting-Cloudflare_Workers-F38020.svg?logo=cloudflare&amp;variant=branded&amp;size=sm&amp;mode=light"></picture>

my little small forum you can self host :3 **<https://wempos-forum.com>**.

## pages

| you are... | start here |
|---|---|
| new to the forum, or just browsing | [Using the forum](docs/using-teh-forum.md) |
| an admin or self-hosting | [Admin and moderation guide](docs/admin-guide.md) |
| here to write code or translations | [CONTRIBUTING.md](CONTRIBUTING.md), then [Architecture](docs/architecture.md) |
| reporting a security problem | [SECURITY.md](SECURITY.md) (privately, please) |
| curious what changed | [CHANGELOG.md](CHANGELOG.md) |

## some features 

- **categories and posts** general, game development, showcase,
  help & bugs, suggestions, and updates (news from the
  owner and admins). post, reply, quote, like or dislike, attach a poll, add tags and a short TL;DR, and share a post or
  follow it by RSS.
- **friendly writing tools** drafts save themselves, a live preview shows your
  post before it goes out, `@` suggests users to mention, `||spoilers||` stay
  covered until clicked, and you can paste or drop images (up to three per
  post) or pick from Da GIF gallery. Edit history shows what
  changed!
- **easy reading** "new" marks on replies you haven't seen, a post
  at-a-glance strip, a "jump to" outline on long posts, folding, a reply
  filter, read aloud (on-device voices only), and j/k keyboard navigation.
- **keeping up** subscribe to or mute a post, follow users, sort saved
  posts into folders, save searches, and choose which kinds of notification
  reach you!
- **chat** a global chatroom, DMs, and GCs of up to 10 people, so you can chat with other forumers without going off-site:3
- **profiles** with avatars, bios, a custom status, a pinned post,
  custom profile styling, milestone badges, recent posts, a wall where
  friends can leave messages, and private notes only you can see, you can make your profile as good as you!
- **community traditions** QOTD posts from me, a
  this week page, a staff pick in teh showcase, an all-time leaderboard, and
  invite links for friends!
- **your language** teh whole UI comes in 74 languages, including
  five right-to-left ones (arabic, hebrew, persian, urdu and dhivehi).
- **your data, your rights** 2FA, blocking, reporting, and a "download my
  data" button along with absolute transparency and peace of mind! visits are counted as private daily totals only, and DNT and GPC are respected. See [Using the forum](docs/using-teh-forum.md) for the full list!

## running it locally

you'll need Node.js 22 or newer and [pnpm](https://pnpm.io) (this repo is npm incompatible!)

```bash
pnpm install
pnpm setup:local
pnpm dev
```

`pnpm setup:local` writes a `.dev.vars` file with random local-only secrets
(only if it doesn't exist yet) and migrates teh local databases. Then open
http://localhost:8787/setup and create teh owner account; it asks for teh
`SETUP_SECRET` value from `.dev.vars`. that file is git-ignored, please keep
it that way. if you enable optional full-text search on a local forum that already has posts,
sign in as teh owner, open `/search`, and choose **build teh search index** once.
a newly created search database starts empty; this rebuild imports existing posts.

## running the tests

```bash
pnpm test
```

the suite runs in plain node with an in-memory database, so it doesn't need
teh dev server or any network access.

## deploying (self-hosters)

deploy only with `pnpm run deploy`, never EVER a bare `wrangler deploy`, as teh script
stamps teh build with teh current commit so browsers know when to load fresh
code. database migrations are a separate step. teh full steps are in
[docs/release-checklist.md](docs/release-checklist.md) :3

## moar docs

- [using the forum](docs/using-teh-forum.md) — for users and guests
- [admin and moderation guide](docs/admin-guide.md) and teh
  [moderation desk reference](docs/moderation.md)
- [chat and who's online](docs/chat-widget.md)
- [architecture overview](docs/architecture.md)
- [public API](docs/api.md) — read endpoints
- [running your own instance](docs/self-hosting.md) — host your own instance
- [translating the forum](docs/translating.md) — help translate it into your language
- [release checklist](docs/release-checklist.md) and teh
  [versioning policy](CONTRIBUTING.md#versioning)
- [contributing](CONTRIBUTING.md) · [security](SECURITY.md) ·
  [code of conduct](CODE_OF_CONDUCT.md) · [changelog](CHANGELOG.md)
- [governance](GOVERNANCE.md) · [roadmap](ROADMAP.md) ·
  [security requirements](docs/security-requirements.md) ·
  [assurance case](docs/assurance-case.md)

## feedback & bugs

found a bug or have an suggestion? opem an issue at
<https://github.com/Wempo-s-Silly-Projects/wempos-forum/issues/new/choose>,
or post on the forum's **Help & Bugs** or **Suggestions**
boards. security problems go privately instead as described at yeh [SECURITY.md](SECURITY.md).

## license

Copyright (C) 2026 ItsWempo

This program is free software: you can redistribute it and/or modify it under the terms of the GNU Affero General Public License as published by the Free Software Foundation, either version 3 of the License, or (at your option) any later version.

This program is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License along with this program.  If not, see <https://www.gnu.org/licenses/>.

if you run a modified version that people use over a network, teh AGPL
(section 13) asks you to offer those users yeh source of teh version you're
running. teh footer's **Source code** link does this: it points at teh
repository at teh running commit, or at your own instance once you set
`SOURCE_URL` (see [self-hosting](docs/self-hosting.md#sharing-your-source-code)) :3

## Contributors
<a href="https://github.com/inttter/md-badges/graphs/contributors">
  <img src="https://contrib.rocks/image?repo=Wempo-s-Silly-Projects/wempos-forum" />
</a>
