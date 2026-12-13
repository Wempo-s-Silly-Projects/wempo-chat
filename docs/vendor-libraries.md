# Browser libraries (jsDelivr)

The forum's third-party browser libraries (Prism's plugins, KaTeX, Mermaid,
DOMPurify, Plyr, the emoji data and the rest) load from
[jsDelivr](https://www.jsdelivr.com/) instead of from the forum itself. The
owner decided this on 2026-12-13. Every file is:

- **pinned** to an exact published version (never `latest` or a range), and
- **checked by Subresource Integrity**: the browser compares the file against
  a sha384 hash before it runs or applies it, and refuses a file that differs
  by a single byte.

The list lives in [`public/js/vendor-cdn.js`](../public/js/vendor-cdn.js): one
row per file with its path under `/js/vendor/`, its
`<package>@<version>/<file>` on the npm registry, its SRI hash and its SPDX
licence. Each hash was checked against the exact file in that version's
registry tarball, and every file is byte for byte the copy the forum used to
host itself.

## What visitors' browsers send to jsDelivr

This is a real change to the forum's privacy posture, so here it is plainly:

- When a page needs one of these libraries, the visitor's browser downloads it
  from `cdn.jsdelivr.net`. jsDelivr (and the networks it runs on) therefore
  sees the visitor's **IP address**, their **browser's User-Agent**, the
  **time**, and **which library file** was requested. Every page asks for at
  least the identicon library (`minidenticons`), so in practice every visit
  contacts jsDelivr.
- The request carries **no cookies and no credentials** (`crossorigin="anonymous"`,
  `credentials: "omit"`). The forum's `Referrer-Policy:
  strict-origin-when-cross-origin` means jsDelivr gets only
  `https://wempos-forum.com` as the referrer, never the page address.
- **No forum data** (posts, passwords, messages, usernames) is sent there. The
  password strength meter's library runs in the page; the password never
  leaves it.
- jsDelivr's [privacy policy](https://www.jsdelivr.com/terms/privacy-policy)
  (checked 2026-12-13) says it collects exactly that kind of usage data (IP
  address, browser type and version, referrer domain, the file URL, time) to
  run the service and build per-file download stats, and that it does not
  track individual users. Its traffic is served by
  [sub-processors](https://www.jsdelivr.com/terms/sub-processors) (Cloudflare,
  Fastly and Gcore), which also see that data.

`docs/security-requirements.md` and `docs/using-the-forum.md` say the same in
shorter form.

## How it is wired

- **ES modules** still import `./vendor/…` paths. The inline
  `<script type="importmap">` in `public/index.html` points each of those
  paths at its jsDelivr URL and lists each file's integrity hash, so static
  and dynamic `import()` are both checked. A vendor module's own relative
  imports (Altcha, SimpleWebAuthn, is-animated) resolve to their jsDelivr
  siblings, which are listed too.
- **Classic scripts and stylesheets** are created through
  `pinVendorElement()`, which sets the pinned URL, `integrity` and
  `crossorigin="anonymous"`.
- **JSON data** (emojibase, the EFF wordlist) goes through `api()`, which
  swaps in the pinned URL and passes the integrity to `fetch`.
- **CSP** (`api/core/http.mjs`): `script-src`, `style-src`, `font-src` (KaTeX's
  fonts) and `connect-src` admit `https://cdn.jsdelivr.net/npm/` only, the
  registry path, not the whole host. `script-src` also admits the import map
  by its exact sha256 hash (`VENDOR_IMPORT_MAP_HASH` in `constants.mjs`).
  There is still no `'unsafe-inline'` and no `'unsafe-eval'`.

Import-map integrity needs Chrome 127, Firefox 138 or Safari 18 or newer.
Older browsers still load the pinned version, just without the hash check on
modules. Classic scripts and stylesheets are checked everywhere.

### Self-hosted exceptions

Four files have no byte-identical copy on jsDelivr, or can't be used from
another origin, so they stay in the repo and ship with the forum
(`SELF_HOSTED_VENDOR`):

| File | Why it stays |
|---|---|
| `prism.js` | Prism's custom download build (every language plus 16 plugins); not published anywhere |
| `core-js.js` | a `core-js-builder` bundle built by `scripts/build-core-js.mjs` |
| `picmo.css` | picmo's stylesheet lifted out of its script; the published CSS lacks the class prefix |
| `plyr.svg` | Plyr draws its icons with `<use>`, which browsers refuse across origins |

## The local cache (tests)

The Node test suite imports and hashes the library files, so
`scripts/vendor-fetch.mjs` downloads them from the npm registry into
`public/js/vendor/` before every `pnpm test`. It checks each tarball against
the registry's own sha512 and each file against its pinned sha384, writes
nothing it couldn't verify, and makes no requests once the cache is warm. The
cache is git-ignored and listed in `public/.assetsignore`, so it is never
committed or deployed. (`pnpm vendor:fetch` runs it on its own.)

## Changing or adding a library

1. Pick the exact version and file on the npm registry, and check that its
   licence is compatible with AGPL-3.0-or-later.
2. Add or edit its row in `public/js/vendor-cdn.js`. Compute the hash from the
   registry file itself, e.g.
   `curl -sL https://cdn.jsdelivr.net/npm/<package>@<version>/<file> | openssl dgst -sha384 -binary | openssl base64 -A`
   and check it against the tarball.
3. Run `pnpm vendor:importmap`. It rewrites the import map in
   `public/index.html` and `VENDOR_IMPORT_MAP_HASH` in `constants.mjs`.
4. Run `pnpm test`. `tests/vendor-cdn.test.mjs` fails if the import map, the
   CSP hash, the cache or any `/js/vendor/` reference is out of step.

## Pinned libraries

| Package | Version | Licence | Files under `/js/vendor/` |
|---|---|---|---|
| [@floating-ui/core](https://www.jsdelivr.com/package/npm/@floating-ui/core?version=1.8.0) | 1.8.0 | MIT | `floating-ui.core.umd.min.js` |
| [@floating-ui/dom](https://www.jsdelivr.com/package/npm/@floating-ui/dom?version=1.8.0) | 1.8.0 | MIT | `floating-ui.dom.umd.min.js` |
| [@formkit/auto-animate](https://www.jsdelivr.com/package/npm/@formkit/auto-animate?version=0.10.3) | 0.10.3 | MIT | `auto-animate.js` |
| [@google/model-viewer](https://www.jsdelivr.com/package/npm/@google/model-viewer?version=4.4.0) | 4.4.0 | Apache-2.0 AND BSD-3-Clause AND MIT | `model-viewer.min.js` |
| [@melloware/coloris](https://www.jsdelivr.com/package/npm/@melloware/coloris?version=0.26.0) | 0.26.0 | MIT | `coloris.min.css` |
| [@melloware/coloris](https://www.jsdelivr.com/package/npm/@melloware/coloris?version=0.25.2) | 0.25.2 | MIT | `coloris.min.js` |
| [@simplewebauthn/browser](https://www.jsdelivr.com/package/npm/@simplewebauthn/browser?version=14.0.0) | 14.0.0 | MIT | `simplewebauthn-browser/` (21 files) |
| [@zxcvbn-ts/core](https://www.jsdelivr.com/package/npm/@zxcvbn-ts/core?version=4.3.0) | 4.3.0 | MIT AND ODC-By-1.0 AND CC-BY-4.0 | `zxcvbn-ts/core.js` |
| [@zxcvbn-ts/language-common](https://www.jsdelivr.com/package/npm/@zxcvbn-ts/language-common?version=4.2.0) | 4.2.0 | MIT AND ODC-By-1.0 AND CC-BY-4.0 | `zxcvbn-ts/language-common.js` |
| [@zxcvbn-ts/language-en](https://www.jsdelivr.com/package/npm/@zxcvbn-ts/language-en?version=4.1.2) | 4.1.2 | MIT AND ODC-By-1.0 AND CC-BY-4.0 | `zxcvbn-ts/language-en.js` |
| [altcha-lib](https://www.jsdelivr.com/package/npm/altcha-lib?version=2.10.0) | 2.10.0 | MIT | `altcha-lib/v1/helpers.js`, `altcha-lib/v1/index.js` |
| [ansi_up](https://www.jsdelivr.com/package/npm/ansi_up?version=6.0.6) | 6.0.6 | MIT | `ansi_up.js` |
| [bad-words-next](https://www.jsdelivr.com/package/npm/bad-words-next?version=3.2.0) | 3.2.0 | MIT | `bad-words-next/` (10 files) |
| [bidi-js](https://www.jsdelivr.com/package/npm/bidi-js?version=1.1.0) | 1.1.0 | MIT | `bidi.js` |
| [browser-image-compression](https://www.jsdelivr.com/package/npm/browser-image-compression?version=2.0.2) | 2.0.2 | MIT | `browser-image-compression.mjs` |
| [canvas-confetti](https://www.jsdelivr.com/package/npm/canvas-confetti?version=1.9.4) | 1.9.4 | ISC | `confetti.browser.js` |
| [canvas-txt](https://www.jsdelivr.com/package/npm/canvas-txt?version=5.0.2) | 5.0.2 | MIT | `canvas-txt.js` |
| [client-zip](https://www.jsdelivr.com/package/npm/client-zip?version=2.5.1) | 2.5.1 | MIT | `client-zip.js` |
| [colord](https://www.jsdelivr.com/package/npm/colord?version=2.14.0) | 2.14.0 | MIT | `colord-a11y.mjs`, `colord.mjs` |
| [countup.js](https://www.jsdelivr.com/package/npm/countup.js?version=2.10.1) | 2.10.1 | MIT | `countUp.js` |
| [cropperjs](https://www.jsdelivr.com/package/npm/cropperjs?version=1.6.2) | 1.6.2 | MIT | `cropper.esm.js`, `cropper.min.css` |
| [cursor-effects](https://www.jsdelivr.com/package/npm/cursor-effects?version=1.0.18) | 1.0.18 | MIT | `cursor-effects.browser.js` |
| [dompurify](https://www.jsdelivr.com/package/npm/dompurify?version=3.5.0) | 3.5.0 | MPL-2.0 OR Apache-2.0 | `purify.min.js` |
| [driver.js](https://www.jsdelivr.com/package/npm/driver.js?version=1.14.0) | 1.14.0 | MIT | `driver.css`, `driver.js.iife.js` |
| [eff-diceware-passphrase](https://www.jsdelivr.com/package/npm/eff-diceware-passphrase?version=3.0.0) | 3.0.0 | CC-BY-4.0 | `eff-wordlist/wordlist.json` |
| [emojibase-data](https://www.jsdelivr.com/package/npm/emojibase-data?version=18.0.0) | 18.0.0 | MIT | `emojibase/` (48 files) |
| [exifr](https://www.jsdelivr.com/package/npm/exifr?version=7.1.3) | 7.1.3 | MIT | `exifr/lite.esm.mjs` |
| [franc-min](https://www.jsdelivr.com/package/npm/franc-min?version=6.2.0) | 6.2.0 | MIT | `franc-min/data.js`, `franc-min/expressions.js` |
| [fuzzysort](https://www.jsdelivr.com/package/npm/fuzzysort?version=4.0.2) | 4.0.2 | MIT | `fuzzysort.min.js` |
| [headroom.js](https://www.jsdelivr.com/package/npm/headroom.js?version=0.12.0) | 0.12.0 | MIT | `headroom.js` |
| [hls.js](https://www.jsdelivr.com/package/npm/hls.js?version=1.7.4) | 1.7.4 | Apache-2.0 | `hls.light.min.mjs` |
| [idb-keyval](https://www.jsdelivr.com/package/npm/idb-keyval?version=6.3.0) | 6.3.0 | Apache-2.0 | `idb-keyval.js` |
| [is-animated](https://www.jsdelivr.com/package/npm/is-animated?version=3.0.22) | 3.0.22 | MIT | `is-animated/` (5 files) |
| [json-formatter-js](https://www.jsdelivr.com/package/npm/json-formatter-js?version=2.5.23) | 2.5.23 | MIT | `json-formatter.umd.js` |
| [katex](https://www.jsdelivr.com/package/npm/katex?version=0.19.1) | 0.19.1 | MIT | `katex/` (22 files) |
| [lottie-web](https://www.jsdelivr.com/package/npm/lottie-web?version=5.13.0) | 5.13.0 | MIT | `lottie_light.min.js` |
| [matter-js](https://www.jsdelivr.com/package/npm/matter-js?version=0.20.0) | 0.20.0 | MIT | `matter.min.js` |
| [mermaid](https://www.jsdelivr.com/package/npm/mermaid?version=12.3.0) | 12.3.0 | MIT | `mermaid.min.js` |
| [minidenticons](https://www.jsdelivr.com/package/npm/minidenticons?version=4.2.1) | 4.2.1 | MIT | `minidenticons.js` |
| [minisearch](https://www.jsdelivr.com/package/npm/minisearch?version=7.2.0) | 7.2.0 | MIT | `minisearch.js` |
| [nanoevents](https://www.jsdelivr.com/package/npm/nanoevents?version=10.0.0) | 10.0.0 | MIT | `nanoevents.js` |
| [node-vibrant](https://www.jsdelivr.com/package/npm/node-vibrant?version=3.1.6) | 3.1.6 | MIT | `vibrant.min.js` |
| [nosleep.js](https://www.jsdelivr.com/package/npm/nosleep.js?version=0.12.0) | 0.12.0 | MIT | `NoSleep.min.js` |
| [nprogress](https://www.jsdelivr.com/package/npm/nprogress?version=0.2.0) | 0.2.0 | MIT | `nprogress.js` |
| [picmo](https://www.jsdelivr.com/package/npm/picmo?version=5.8.5) | 5.8.5 | MIT | `picmo.js` |
| [plyr](https://www.jsdelivr.com/package/npm/plyr?version=3.8.5) | 3.8.5 | MIT | `plyr.css`, `plyr.min.mjs` |
| [prismjs](https://www.jsdelivr.com/package/npm/prismjs?version=1.30.0) | 1.30.0 | MIT | `prism-command-line.min.js` |
| [punycode](https://www.jsdelivr.com/package/npm/punycode?version=2.3.1) | 2.3.1 | MIT | `punycode/punycode.es6.js` |
| [qrcode-generator](https://www.jsdelivr.com/package/npm/qrcode-generator?version=2.0.4) | 2.0.4 | MIT | `qrcode-generator/qrcode.mjs` |
| [rough-notation](https://www.jsdelivr.com/package/npm/rough-notation?version=0.5.1) | 0.5.1 | MIT | `rough-notation.iife.js` |
| [screenfull](https://www.jsdelivr.com/package/npm/screenfull?version=6.0.2) | 6.0.2 | MIT | `screenfull.js` |
| [signature_pad](https://www.jsdelivr.com/package/npm/signature_pad?version=5.1.5) | 5.1.5 | MIT | `signature_pad.umd.min.js` |
| [split.js](https://www.jsdelivr.com/package/npm/split.js?version=1.6.5) | 1.6.5 | MIT | `split.js` |
| [splitting](https://www.jsdelivr.com/package/npm/splitting?version=1.1.0) | 1.1.0 | MIT | `splitting.min.js` |
| [svg-pan-zoom](https://www.jsdelivr.com/package/npm/svg-pan-zoom?version=3.6.2) | 3.6.2 | BSD-2-Clause | `svg-pan-zoom.min.js` |
| [tablesort](https://www.jsdelivr.com/package/npm/tablesort?version=5.7.1) | 5.7.1 | MIT | `tablesort.min.js`, `tablesort.number.min.js` |
| [text-field-edit](https://www.jsdelivr.com/package/npm/text-field-edit?version=4.1.1) | 4.1.1 | MIT | `text-field-edit.js` |
| [tinykeys](https://www.jsdelivr.com/package/npm/tinykeys?version=4.0.1) | 4.0.1 | MIT | `tinykeys.js` |
| [tldts](https://www.jsdelivr.com/package/npm/tldts?version=7.5.5) | 7.5.5 | MIT | `tldts/index.esm.min.js` |
| [turndown](https://www.jsdelivr.com/package/npm/turndown?version=7.2.5) | 7.2.5 | MIT | `turndown.js` |
| [typeit](https://www.jsdelivr.com/package/npm/typeit?version=8.8.7) | 8.8.7 | GPL-3.0-only | `typeit.umd.js` |
| [vanilla-tilt](https://www.jsdelivr.com/package/npm/vanilla-tilt?version=1.8.1) | 1.8.1 | MIT | `vanilla-tilt.min.js` |
| [wavesurfer.js](https://www.jsdelivr.com/package/npm/wavesurfer.js?version=8.1.0) | 8.1.0 | BSD-3-Clause | `wavesurfer.esm.js` |
| [web-vitals](https://www.jsdelivr.com/package/npm/web-vitals?version=6.2.3) | 6.2.3 | Apache-2.0 | `web-vitals.iife.js` |
| [zzfx](https://www.jsdelivr.com/package/npm/zzfx?version=1.4.0) | 1.4.0 | MIT | `zzfx.js` |
