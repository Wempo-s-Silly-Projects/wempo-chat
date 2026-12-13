// Copyright 2026 ItsWempo
//
// This file is part of Wempo's Forum.
//
// Wempo's Forum is free software: you can redistribute it and/or modify it
// under the terms of the GNU Affero General Public License as published by
// the Free Software Foundation, either version 3 of the License, or
// (at your option) any later version.
//
// This program is distributed in the hope that it will be useful, but
// WITHOUT ANY WARRANTY; without even the implied warranty of
// MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
// GNU Affero General Public License for more details.
//
// You should have received a copy of the
// GNU Affero General Public License along with this program.  If not,
// see <https://www.gnu.org/licenses/>.
// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 ItsWempo

// Where the vendored browser libraries come from (owner decision
// 2026-12-13): every library that the npm registry publishes byte for byte is
// served from jsDelivr at an exact, pinned version, and every file carries a
// Subresource Integrity hash, so the browser refuses a file that differs by a
// single byte from the copy we reviewed. Nothing here is "latest": a new
// version means a new row (and a new hash).
//
// Each row is [path under /js/vendor/, "<package>@<version>/<file>", SRI,
// SPDX licence]. Every licence is compatible with AGPL-3.0-or-later; since
// the files no longer live in the repo, this column (not REUSE.toml) records
// them, and docs/vendor-libraries.md lists them per library.
// The sha384 is of the exact file in that package's registry tarball, which
// jsDelivr serves unchanged at https://cdn.jsdelivr.net/npm/<package>@<version>/<file>.
//
// How the rows are used:
//  - ES modules keep importing "./vendor/…": the import map in index.html
//    (built from these rows by vendorImportMap(), pinned equal by
//    tests/vendor-cdn.test.mjs) points those URLs at jsDelivr and lists each
//    file's integrity, so static and dynamic imports are both checked. A
//    vendor module's own relative imports resolve to its jsDelivr siblings,
//    which are listed too.
//  - Classic scripts, stylesheets and the modulepreload hint go through
//    pinVendorElement(): pinned URL, integrity, crossorigin="anonymous" (so
//    no cookies or credentials ever go to the CDN).
//  - JSON data (emojibase, the EFF wordlist) is fetched with its integrity.
// SELF_HOSTED_VENDOR stays same-origin and committed: three files no
// registry tarball has a byte-identical copy of (Prism's custom download
// build, the core-js-builder bundle, and picmo's stylesheet lifted out of its
// script), plus Plyr's icon sprite, which Plyr inlines with <use> and which
// browsers refuse to reference across origins.
//
// scripts/vendor-fetch.mjs downloads the pinned files from the registry into
// public/js/vendor/ (git-ignored, never deployed) and checks every hash, so
// the Node test suite can still import and inspect them.

export const VENDOR_CDN_ORIGIN = "https://cdn.jsdelivr.net";
export const VENDOR_CDN_BASE = VENDOR_CDN_ORIGIN + "/npm/";
export const VENDOR_PATH = "/js/vendor/";

export const SELF_HOSTED_VENDOR = Object.freeze(["core-js.js", "picmo.css", "plyr.svg", "prism.js"]);

export const VENDOR_PINS = Object.freeze([
  ["altcha-lib/v1/helpers.js", "altcha-lib@2.10.0/dist/esm/v1/helpers.js", "sha384-E8AuaCBtuR1j3yOexbu18DFR9Ucf5hMy8JjhVOJqHhK98GFfLLwEWFQjQOtq8CrH", "MIT"],
  ["altcha-lib/v1/index.js", "altcha-lib@2.10.0/dist/esm/v1/index.js", "sha384-ReZH/sDiYVtXuGVs58W5pL7D63mwlBLzvQvrYSi7zIsHhCe8Y6Uu8VB7UoznUzsL", "MIT"],
  ["ansi_up.js", "ansi_up@6.0.6/ansi_up.js", "sha384-UqO5igYqtn31vMYkehbRHvHt4IjXnVP23CXozLpc755+milvKv//67GdhmweFyEF", "MIT"],
  ["auto-animate.js", "@formkit/auto-animate@0.10.3/index.mjs", "sha384-BN/oIso+vBcAV/YFcFCaiAtmVR/uB9CuPP+rPJvk5IU+R0DoSguzjKr0Nbk2mbEN", "MIT"],
  ["bad-words-next/ch.mjs", "bad-words-next@3.2.0/lib/ch.mjs", "sha384-fLXJ01Zjb+QDIFwC93ejp6j7PDyhWY4bsPzoLY6cCNk9wZbfsGAYb3ROz3nOUuTr", "MIT"],
  ["bad-words-next/de.mjs", "bad-words-next@3.2.0/lib/de.mjs", "sha384-YXQrm/LIadewwkdzArLZR6qXcg54QVhK3E1XLT9DZ6O6tYZqw2qq2D/p8mBgkyrf", "MIT"],
  ["bad-words-next/decode.mjs", "bad-words-next@3.2.0/lib/decode.mjs", "sha384-rA1Q5Qa5srdJhvKv0dWQRULq6TZsGJoMeoqXtDCXkt/w1iRsT6C7l5fg+1hFvwzV", "MIT"],
  ["bad-words-next/en.mjs", "bad-words-next@3.2.0/lib/en.mjs", "sha384-LqfrL4zHDAJZWVJSCLGLNL4oEeke1JsyrG/mcE7tFWZMp0XlrWOqElR4QdgSg2Es", "MIT"],
  ["bad-words-next/es.mjs", "bad-words-next@3.2.0/lib/es.mjs", "sha384-gT07esp7vHZpl5rNcW81FYikTg6pbSs/xEDNIcsdHFMnSJFTe0AT2brGiRuVRgXg", "MIT"],
  ["bad-words-next/fr.mjs", "bad-words-next@3.2.0/lib/fr.mjs", "sha384-x6wLt66jETKN0qrCbVnEI4TL/f+7ljdNyW/cpIWgORm1uYdmUuLvqv+XvujlJGU/", "MIT"],
  ["bad-words-next/pl.mjs", "bad-words-next@3.2.0/lib/pl.mjs", "sha384-I89wSsXHYvP0VXJMC/PD0jMm/d65ufKX2s8jcRnFcDcpIWPIswC8KgvhSJa9CpTO", "MIT"],
  ["bad-words-next/ru_lat.mjs", "bad-words-next@3.2.0/lib/ru_lat.mjs", "sha384-vVnxTlwUde/O5f8chK3zVdnON1TAeKOmd6cyA0urHR/Ajai/uyfX91qFC/6LyyXr", "MIT"],
  ["bad-words-next/ru.mjs", "bad-words-next@3.2.0/lib/ru.mjs", "sha384-uySYJgLhBHlSNFN4povWfVOYhcqLz1wvKOJDlAoU4K2nHe4g/B7bzGDy7PqMoPYH", "MIT"],
  ["bad-words-next/ua.mjs", "bad-words-next@3.2.0/lib/ua.mjs", "sha384-+4oiMQa+G2sKKEiX3R0Vu1szHeaWNdt4VvWshl3GI08Aj8PpHDEPSIOaeC7dyDk4", "MIT"],
  ["bidi.js", "bidi-js@1.1.0/dist/bidi.mjs", "sha384-r5TNx/2kBQ5P5Kxri6VzIW2NzcH0dpMpFaU4g6OVZj8fWNja7SXBrkpiTePFdVpO", "MIT"],
  ["browser-image-compression.mjs", "browser-image-compression@2.0.2/dist/browser-image-compression.mjs", "sha384-V6+Yi25UbnX320LeJ7icQIu8QiRj5Nh89e3MlSW/6G/HFIAfhyLEOOy12dlXsUq/", "MIT"],
  ["canvas-txt.js", "canvas-txt@5.0.2/dist/index.js", "sha384-7Tmlu7teD2zOFbvDHIUez50umB1ZFMOpac774xM//rIN1/rdnIevGigiQQoBEhtF", "MIT"],
  ["client-zip.js", "client-zip@2.5.1/index.js", "sha384-N2b5Iwe+/N/0a3k+gkP3At3IgaLXhiOFfUuBoCNJnpbprct+Qb3ciMKwqmbkcB1L", "MIT"],
  ["colord-a11y.mjs", "colord@2.14.0/plugins/a11y.mjs", "sha384-iK3ezprd8VYN/1nKy6gMEA2FdknZUVN03zsEnUdjBF5Py/PDGLJSzRPBQ1l/GgHW", "MIT"],
  ["colord.mjs", "colord@2.14.0/index.mjs", "sha384-R96jheOY9VU6Bh+vlsQc2YpwBbUl6BG3msxEgVmqxIEZmynFrex+uY5oJnuq+BOt", "MIT"],
  ["coloris.min.css", "@melloware/coloris@0.26.0/dist/coloris.min.css", "sha384-DY3umZptOgjUNshBFbvu1+3RVFPoD1/CgGcc1yyJ77/aFOJ7jtN4BORnz/D/xF0n", "MIT"],
  ["coloris.min.js", "@melloware/coloris@0.25.2/dist/esm/coloris.min.js", "sha384-M/j3c60hpL4fH0RDCAcdGZcgqWiLgKRyvxVO3QE4WQGK6P4pg1AYi8nRFGCK7/Xj", "MIT"],
  ["confetti.browser.js", "canvas-confetti@1.9.4/dist/confetti.browser.js", "sha384-bopE5cbMjKUprmGnIRk2UdvCnHImrRLCtNW2uR6oDYqO+o3XWJeuIrWWxDzeDgNW", "ISC"],
  ["countUp.js", "countup.js@2.10.1/dist/countUp.js", "sha384-8wVK8LaBmA1tNvA42omWA4r8pGtDgkGEbDEk1MpBoqpc57LIjratTuSuL/Xxk8F7", "MIT"],
  ["cropper.esm.js", "cropperjs@1.6.2/dist/cropper.esm.js", "sha384-wGjZOvKnL9JWxMY59NPk+NqPOzE99IQINJQ/BMG3eKO5/fHvWf0+nfyTSUnaKuKm", "MIT"],
  ["cropper.min.css", "cropperjs@1.6.2/dist/cropper.min.css", "sha384-6LFfkTKLRlzFtgx8xsWyBdKGpcMMQTkv+dB7rAbugeJAu1Ym2q1Aji1cjHBG12Xh", "MIT"],
  ["cursor-effects.browser.js", "cursor-effects@1.0.18/dist/browser.js", "sha384-FMINDQUdC3urm7GrtpM8jjwMf+IaoB4aRmEclDNrRhm3xXKvXq2xt7AgG83Thpk8", "MIT"],
  ["driver.css", "driver.js@1.14.0/dist/driver.css", "sha384-BJfO5/tOobs3YQKlK7AV19ilZxd21Hf8EaBcHREEzsJqlntNPqPWP27BSUqHQ45G", "MIT"],
  ["driver.js.iife.js", "driver.js@1.14.0/dist/driver.js.iife.js", "sha384-0fSBYDd+zN+yo/szH/rAT0tN30dPGCDcfyS9XXEQtz/tXLMqBh/ewu0KDMlZQKjQ", "MIT"],
  ["eff-wordlist/wordlist.json", "eff-diceware-passphrase@3.0.0/wordlist.json", "sha384-JqR/13RC3T0PaDa+CvMS0Cq10DeK7uc1ge0KFlXTO5N3Ys/Hz1NR9Lei/ggHWrnE", "CC-BY-4.0"],
  ["emojibase/bn/data.json", "emojibase-data@18.0.0/bn/data.json", "sha384-k+ITzWgjq19UvWhEnd1VnOMi92RfCtxGs6e3P86jin8HSJus2Y9LBjkiCA3AwbYb", "MIT"],
  ["emojibase/bn/messages.json", "emojibase-data@18.0.0/bn/messages.json", "sha384-NZW2HOtmY5VxUNxh2veNj9ZrvQEx1GScxJsjCgWoQduphhVTVw6Z41/2FMPee1pA", "MIT"],
  ["emojibase/da/data.json", "emojibase-data@18.0.0/da/data.json", "sha384-eSC1NMBf5vwmmdPJBLHt5BYQVGIqEra+hwZJbRmGVjgdVy3qEANTfANCcOkEyB6t", "MIT"],
  ["emojibase/da/messages.json", "emojibase-data@18.0.0/da/messages.json", "sha384-18v7AP6XcV32n9JfT7E4pmpSVeYzg0F8vYsOjQ5SKEGyahry4uvpiXNHqtZaVsky", "MIT"],
  ["emojibase/de/data.json", "emojibase-data@18.0.0/de/data.json", "sha384-7KdnDH3K+NAZXdceaSF53nl/cYqGAxGT15C/tNy9kt+OigFXjFnatG2EknHGrxRH", "MIT"],
  ["emojibase/de/messages.json", "emojibase-data@18.0.0/de/messages.json", "sha384-kKVAkrLHKGa6EzOF11J6U7C7+dPss+XWZVrKDsobEeP3DdJl4JJJWgyMP856benu", "MIT"],
  ["emojibase/en/data.json", "emojibase-data@18.0.0/en/data.json", "sha384-bMl0jkZvAzog28B9Asx5CsXlRXR5iVq4cQqvU4rjaHWLF1m636mhszikJSDnEdzE", "MIT"],
  ["emojibase/en/messages.json", "emojibase-data@18.0.0/en/messages.json", "sha384-rlQXGDC/SiB5mI2oQjIW98GfhzcdmqKNlB2EnXVHMZKqhP3Ln/Ko5SvqHoywxtyO", "MIT"],
  ["emojibase/es/data.json", "emojibase-data@18.0.0/es/data.json", "sha384-H1Iwce7P+GnhQYmRaQhK57rKxHy49pz3eNwkSTncGGxlPzNucv0fD9JgnpBZo+ob", "MIT"],
  ["emojibase/es/messages.json", "emojibase-data@18.0.0/es/messages.json", "sha384-qxUCV6U9Wu3EHNU7JQIt8o541Op6wxWH29QDUWHstJDMw4d2wifyp4mjdiJsj7nR", "MIT"],
  ["emojibase/fi/data.json", "emojibase-data@18.0.0/fi/data.json", "sha384-iVo0gMv6H7S/h4y2Ib93SFO7dCfbfY0fhuxhaudQABs62FscHvsM6ibk5x6BiVeF", "MIT"],
  ["emojibase/fi/messages.json", "emojibase-data@18.0.0/fi/messages.json", "sha384-2ox/8osZwGAPDnlFgdmosE7WVR05LaVv2soJmqVMsx/TSync/DIzjZB+P/nO+QW2", "MIT"],
  ["emojibase/fr/data.json", "emojibase-data@18.0.0/fr/data.json", "sha384-BIMlN9N7cjVkNRfYy8UY0Y3eAg4PjbtLXuL1ekVKR5q9saZfStCUdTesILLD3Edp", "MIT"],
  ["emojibase/fr/messages.json", "emojibase-data@18.0.0/fr/messages.json", "sha384-pUsXxOcASVpWLMIJrgEvymfw6/3qO5/4xCxjmR/gh7H2nf3sJ+9gfdwIr2VFwAXd", "MIT"],
  ["emojibase/hi/data.json", "emojibase-data@18.0.0/hi/data.json", "sha384-XI9QB2nRsbMAK7WQxwmouyXJrHSzs/EJbKJGANuPDX0ucf8YuEkblpxQKNYFOWr4", "MIT"],
  ["emojibase/hi/messages.json", "emojibase-data@18.0.0/hi/messages.json", "sha384-NTpgKOBQIGIYoC6J8KcdohVVKJQbWMYEfqR0IGL8xVTcVKkzxNTc/1sYkU3JBnUb", "MIT"],
  ["emojibase/hu/data.json", "emojibase-data@18.0.0/hu/data.json", "sha384-J7nMHPPih78KfjOZc9dgN3vpnLGl30dNG85IHXpvS7XQrcWlJbX0PdMyGoEDjtfe", "MIT"],
  ["emojibase/hu/messages.json", "emojibase-data@18.0.0/hu/messages.json", "sha384-pjpNoNnEg7T0pQTzTetKIi+qZYLz2Z8iOCTWuJQ4Wf/JCuXNLfrIPdTDm5lE3PuK", "MIT"],
  ["emojibase/it/data.json", "emojibase-data@18.0.0/it/data.json", "sha384-1VhRXgRFDfb/KRkpQNZX1zk1W2xvAdzrqHPMGi+EVMqw5ggRuPNfmVbcXp2IiRB/", "MIT"],
  ["emojibase/it/messages.json", "emojibase-data@18.0.0/it/messages.json", "sha384-0MHlVwnp8zF97pqngcAgj1wA/vER0YoqdO0MODMQNGjsjSO7swfh8nTW9kYLFPYh", "MIT"],
  ["emojibase/ja/data.json", "emojibase-data@18.0.0/ja/data.json", "sha384-myXO6UrvAy4KctXp75qkDGjpuYyFy6QR4yt4p8lLS04/7qbfZcy3xuWxY3XFx88H", "MIT"],
  ["emojibase/ja/messages.json", "emojibase-data@18.0.0/ja/messages.json", "sha384-GZAoJvarrgtdpmRfxwZiauYIdJpTUYAyc6IRxE7VeufMyGMwKHey5G96uq1uS3uD", "MIT"],
  ["emojibase/ko/data.json", "emojibase-data@18.0.0/ko/data.json", "sha384-O+MMy1bo4lpWo7T9JuFV8Mz5WKlgkaWRzoMPbEaAiSBWNK57HYNTQ97W6IdSNgOq", "MIT"],
  ["emojibase/ko/messages.json", "emojibase-data@18.0.0/ko/messages.json", "sha384-1/DGF4eeNJG9QUwtAgdFcu9HrvFLB5659xuo5XwbudqqNiDsGxm9ZYapHVIyWgN/", "MIT"],
  ["emojibase/ms/data.json", "emojibase-data@18.0.0/ms/data.json", "sha384-ZWkycCEUoCIY0nybCSHbCtLC9j+tzSKt3b7Wy8yfXkELwNmKVIRdNvukxlZ0prEh", "MIT"],
  ["emojibase/ms/messages.json", "emojibase-data@18.0.0/ms/messages.json", "sha384-3AEaHxtd7YntxQOSXHt4slCwPQIY468xisEI6G+ux5VzIGlC5onPi+hYT4hkizKE", "MIT"],
  ["emojibase/nb/data.json", "emojibase-data@18.0.0/nb/data.json", "sha384-aYakSgz5jqhler0DswPTD2jizfZeqP1vHGtyq2PQujJerPO4q2rnX+vw4T/LBpTc", "MIT"],
  ["emojibase/nb/messages.json", "emojibase-data@18.0.0/nb/messages.json", "sha384-FzwGBLFlLzbFdFoiR70LyV7b7iqJU2zJb5gIKkKBYEQJHPxIukYG7opgvioYBjIZ", "MIT"],
  ["emojibase/nl/data.json", "emojibase-data@18.0.0/nl/data.json", "sha384-XJkn8Xje2XtFdNAbrZ53ETPX5bCAvYaI39f2a5f6kTOPnyrRyq8QyLJu1xqWaImW", "MIT"],
  ["emojibase/nl/messages.json", "emojibase-data@18.0.0/nl/messages.json", "sha384-xgWOKyn9Zw/kCjPVOordSRFp6FctDuLisGikfQiATzzOxhUFBs0jDL3TNe8SI74q", "MIT"],
  ["emojibase/pl/data.json", "emojibase-data@18.0.0/pl/data.json", "sha384-qhb2HyMFBN5FnxNio1GgDQ/HLcTvaEt2N2elTiRF21c53wRyPlbpW/NAwK9ZX0Ye", "MIT"],
  ["emojibase/pl/messages.json", "emojibase-data@18.0.0/pl/messages.json", "sha384-Z7XruPP6bfbwyXXeFFv0nW81/TUiHvv2rHq/mjH0hOVw9bwjljexiJcDBEY7wT4c", "MIT"],
  ["emojibase/pt/data.json", "emojibase-data@18.0.0/pt/data.json", "sha384-u6+q+SbTo+g3jmkHI9niGXJ2uSER3vSJxmmn8btOHgECO//Z6L5py7AMXqL3vy7M", "MIT"],
  ["emojibase/pt/messages.json", "emojibase-data@18.0.0/pt/messages.json", "sha384-yXWIaVliBsQnMRSVgXvPBnsHadMDTB8VXDdNYnwHKMAF2W6Ou8K9wRKE54Jw3nPG", "MIT"],
  ["emojibase/ru/data.json", "emojibase-data@18.0.0/ru/data.json", "sha384-RD7Fn1eJDcWBXdjO33Gcd1Gd3sUNvs61eiNFHAgpW0cGRp05jxmCznfLafVEs233", "MIT"],
  ["emojibase/ru/messages.json", "emojibase-data@18.0.0/ru/messages.json", "sha384-KOa0ZhRoxFqFGr2xI8lbNRwzEU7mgllqhy2W/ZIqIxrOc/vHcEqng5GrubDpkNDk", "MIT"],
  ["emojibase/sv/data.json", "emojibase-data@18.0.0/sv/data.json", "sha384-r6cRVDtAF/cNJ2wJ1nfnq7F3PzsH4rryWnA64KPmOhwnjDiFjzR/2hZPvZh5gJ5t", "MIT"],
  ["emojibase/sv/messages.json", "emojibase-data@18.0.0/sv/messages.json", "sha384-rKyeqScmBNiEynUT+F70MZL5lMxr0DByv+2xU+JmH0tJ51YzSuelA1rUKeOy9umi", "MIT"],
  ["emojibase/th/data.json", "emojibase-data@18.0.0/th/data.json", "sha384-yCl/NpLDKVVobvnT0gK+XOJeWMHBDsxoxs35zrexyhRf4batymbzUB+fJoSdf8Di", "MIT"],
  ["emojibase/th/messages.json", "emojibase-data@18.0.0/th/messages.json", "sha384-0euOTq0Em7zzPsza075b46CaYfe/cVXs8MAmxFqO1pEQOxxYDs4K1AexzGrVwH8T", "MIT"],
  ["emojibase/uk/data.json", "emojibase-data@18.0.0/uk/data.json", "sha384-MLC/7cK5+SBXdXvU2ThwOFf6+SLIbuIzRnyF+piIxDjKUKGbT2y8/C0sTekpkB49", "MIT"],
  ["emojibase/uk/messages.json", "emojibase-data@18.0.0/uk/messages.json", "sha384-dfpWBOpEhIdMOWqeTBfFLkxV6sxJVMQ6wV2MgYCrqlQH8QMTBRVvRIgggbjqAJp0", "MIT"],
  ["emojibase/vi/data.json", "emojibase-data@18.0.0/vi/data.json", "sha384-DYjgL9sLJ1qEHqWsFAuf8A08vO/s0Vr1dqjB3eedpIHIC6b9tyTCvyl6p8guOgWJ", "MIT"],
  ["emojibase/vi/messages.json", "emojibase-data@18.0.0/vi/messages.json", "sha384-u+pf6395UbmvlPEXgftt3V5bmDa4lByUUM50lfcLUnEQMpTx/qnp9nOAhjKCX8RP", "MIT"],
  ["emojibase/zh-hant/data.json", "emojibase-data@18.0.0/zh-hant/data.json", "sha384-vSRr+9/10OTgkrVkgHkJKECow5a/aKD0rkSGiEc2VYREKtLOH8w2IdhAdHsFLN0l", "MIT"],
  ["emojibase/zh-hant/messages.json", "emojibase-data@18.0.0/zh-hant/messages.json", "sha384-SuQXM6uC7f+MGN25ZKLerT55bNB+wvY8m9EOF+fWxZIQ7ZXqu5enSA+S8JtJmHpk", "MIT"],
  ["emojibase/zh/data.json", "emojibase-data@18.0.0/zh/data.json", "sha384-wQuPinS5oDf03QcY7buQ07z4W2pEuhifpP8l6AzLDSyPKBPKI/R+IsrCpWRu1chK", "MIT"],
  ["emojibase/zh/messages.json", "emojibase-data@18.0.0/zh/messages.json", "sha384-8fOQBuVdkLXrXgLYesDub/yPibkQSZm1p0C3aD+wprnSM6FFvmlhB4wbWoA1MeJI", "MIT"],
  ["exifr/lite.esm.mjs", "exifr@7.1.3/dist/lite.esm.mjs", "sha384-4e0vIbisXOAFazhk8Xdn14QYn27tXbiJYqPQ9Fal+LvwHqLfCo0C6PFuJMK5wFRy", "MIT"],
  ["floating-ui.core.umd.min.js", "@floating-ui/core@1.8.0/dist/floating-ui.core.umd.min.js", "sha384-HNCdK6HYLs4EKIDg2Ml3NdfNMVD/LcFbGXnagRABpWmpJjiEuhrtSIckScRnqDOD", "MIT"],
  ["floating-ui.dom.umd.min.js", "@floating-ui/dom@1.8.0/dist/floating-ui.dom.umd.min.js", "sha384-h02fHnOrZRtL8NvKyMkr2vfTxUr0lTnQdZexzrbPfME4nd74qGfOZ97tbiroJo1Y", "MIT"],
  ["franc-min/data.js", "franc-min@6.2.0/data.js", "sha384-Q2vnUqQT2HtHGwtQezlyQx068ox+kgtQQOFHY7Ab7rZrxYJIEQCf9yoAqvEX/3yu", "MIT"],
  ["franc-min/expressions.js", "franc-min@6.2.0/expressions.js", "sha384-nbg2luLJBzBbFfgtNiAlP7kOqzDv3x8olTy8aSScwyGqvZbqg2UX7swjnk85hvMz", "MIT"],
  ["fuzzysort.min.js", "fuzzysort@4.0.2/fuzzysort.min.js", "sha384-n1hy/lLjSF/qXTpy24Av02QUNkFiKJpOgmt1ldmhYnctDlNPS9xZ/hY9nd9o4vZC", "MIT"],
  ["headroom.js", "headroom.js@0.12.0/dist/headroom.js", "sha384-CfdwAX1FglbMjCO9wZ43yKmy0nL9+GXJeoPHCdqDHpbFVAUDmTSGN1Sx4fUWIqx0", "MIT"],
  ["hls.light.min.mjs", "hls.js@1.7.4/dist/hls.light.min.mjs", "sha384-W49W5wy9EUqtfRYRw+LdWpzx9DLToshkf8FLAOxCZmPqHAPt7PlaaJeu+hG1LaiN", "Apache-2.0"],
  ["idb-keyval.js", "idb-keyval@6.3.0/dist/index.js", "sha384-6MX9HxdUFDE8aDbEiWuYu16jm4jmhhQJFItTZky0FKFaPevnCGHxI5UlG+Mc2Qd3", "Apache-2.0"],
  ["is-animated/index.mjs", "is-animated@3.0.22/src/index.mjs", "sha384-RL/KcarQdwr8op4D8eCbuefp2eHhed0mItGBQ/DQBOwJ2rcHlVJ2QboaHK8yue+N", "MIT"],
  ["is-animated/utils/avif.mjs", "is-animated@3.0.22/src/utils/avif.mjs", "sha384-OyLL9K76a0RIf9BmHX3JErYjIyODXy7mZk5ZQMSXsVpBxU4H66xRaFtMHijo0c49", "MIT"],
  ["is-animated/utils/gif.mjs", "is-animated@3.0.22/src/utils/gif.mjs", "sha384-rAHd2jHeUJFF8EUcEN/8ji2nDCLFBgpmRGR0EASX5WftKkxsKoZQp5p5hKjcLKtY", "MIT"],
  ["is-animated/utils/png.mjs", "is-animated@3.0.22/src/utils/png.mjs", "sha384-2O1Pq8NiNc0Ti/qBOyyDpZS0KgEQdHbo4Sgi0xvVVkvFs/0VKDd2UElP3uYMfVTw", "MIT"],
  ["is-animated/utils/webp.mjs", "is-animated@3.0.22/src/utils/webp.mjs", "sha384-J3NwpnlZ/bYroUDb7h8XlziCE7cpi20nsc8OJO6U9zvotyJfnld0FjuZzn3h4S+A", "MIT"],
  ["json-formatter.umd.js", "json-formatter-js@2.5.23/dist/json-formatter.umd.js", "sha384-8KRpy01QTg6FnhY7eTFnfxqfnEVhp+w02DwpW3625yhjkAPKT0zlJ278BBTdsjm5", "MIT"],
  ["katex/fonts/KaTeX_AMS-Regular.woff2", "katex@0.19.1/dist/fonts/KaTeX_AMS-Regular.woff2", "sha384-PY9KakbvJJoGRFr9TsImY6e9PzVmMRFtphQ0xTPhQj7VgIR9nnPXP2nA4P49sNux", "MIT"],
  ["katex/fonts/KaTeX_Caligraphic-Bold.woff2", "katex@0.19.1/dist/fonts/KaTeX_Caligraphic-Bold.woff2", "sha384-GhFwF3Lk94gRRX3fKvK8qVRIaPRKBawaOWoLpTeJCC1rYaTrY7A8sjVjyaJCdvb0", "MIT"],
  ["katex/fonts/KaTeX_Caligraphic-Regular.woff2", "katex@0.19.1/dist/fonts/KaTeX_Caligraphic-Regular.woff2", "sha384-0LpsQdZ8FRkW+0vIhMl+kNMsgYPhTA7pbCJDt43k6AHTpq7dv67sLl+bIaMuOiON", "MIT"],
  ["katex/fonts/KaTeX_Fraktur-Bold.woff2", "katex@0.19.1/dist/fonts/KaTeX_Fraktur-Bold.woff2", "sha384-23N9yDc6628Shv+2pdeDIDYIXemJPKfZaANtneHGjhBoaxqeQsZQFBRLj+0/drG9", "MIT"],
  ["katex/fonts/KaTeX_Fraktur-Regular.woff2", "katex@0.19.1/dist/fonts/KaTeX_Fraktur-Regular.woff2", "sha384-N4B5/o3aSwC8EE7MIGghu2mB6cSIwYHNyiY9bhuVnozyLoHpYT+VEEjdYqJ+7mN7", "MIT"],
  ["katex/fonts/KaTeX_Main-Bold.woff2", "katex@0.19.1/dist/fonts/KaTeX_Main-Bold.woff2", "sha384-MnzwPa3V5+Sly78huHTxfNszB+vQQmvhX4O4+m3UZ7LzQoA9wxEhsgxQsvW1y8dV", "MIT"],
  ["katex/fonts/KaTeX_Main-BoldItalic.woff2", "katex@0.19.1/dist/fonts/KaTeX_Main-BoldItalic.woff2", "sha384-XtHiL6YLLShFl6oq2ZOcqTQBsloU+AvJDaGE7Xz/76bt4BWZuJn8tsj7dHnKndKi", "MIT"],
  ["katex/fonts/KaTeX_Main-Italic.woff2", "katex@0.19.1/dist/fonts/KaTeX_Main-Italic.woff2", "sha384-pZ+saBD2/qiUjsKqk1z1NqixWQMZGxYCRcit0Dqfscp5Mj2xUX8bxMm8iKOYsAsQ", "MIT"],
  ["katex/fonts/KaTeX_Main-Regular.woff2", "katex@0.19.1/dist/fonts/KaTeX_Main-Regular.woff2", "sha384-K4rU/m6R4ygdFA2s4iphVuNOm4ksiQlo7BPut2DKbuGQFsmOTsh1vie2QdS8+qD/", "MIT"],
  ["katex/fonts/KaTeX_Math-BoldItalic.woff2", "katex@0.19.1/dist/fonts/KaTeX_Math-BoldItalic.woff2", "sha384-/bG/IuB65SsDidFgz28e7vwT1pxHih+EkPgQpjqmDVtOaSsPi/CXI7uT4nJnozAI", "MIT"],
  ["katex/fonts/KaTeX_Math-Italic.woff2", "katex@0.19.1/dist/fonts/KaTeX_Math-Italic.woff2", "sha384-ahAgpD3waV7F+QiHuM0WaQnVF/FMS0RXhS0dsThbGBuwv3RPHoxvT/8UGwzyOATH", "MIT"],
  ["katex/fonts/KaTeX_SansSerif-Bold.woff2", "katex@0.19.1/dist/fonts/KaTeX_SansSerif-Bold.woff2", "sha384-FWRmzdMUcxpbgWzOqA1THk/7QOuMshS6cTUeprW3TVnzjVrGnO9oCvWhE9lEwgGX", "MIT"],
  ["katex/fonts/KaTeX_SansSerif-Italic.woff2", "katex@0.19.1/dist/fonts/KaTeX_SansSerif-Italic.woff2", "sha384-cIAn4buHZvRkXL5LFuK8pAPVzxv0niY78zTOBRHvRmalHZh9IYFAzZQPwNnHj05g", "MIT"],
  ["katex/fonts/KaTeX_SansSerif-Regular.woff2", "katex@0.19.1/dist/fonts/KaTeX_SansSerif-Regular.woff2", "sha384-hFb2fFUxKsM3r80syP3hRUPdmRjMS09eYDF7almTU926xWabYjc1wdbrC7CaV5N/", "MIT"],
  ["katex/fonts/KaTeX_Script-Regular.woff2", "katex@0.19.1/dist/fonts/KaTeX_Script-Regular.woff2", "sha384-A6AdZ/mywRJao07EiGdwk4swWZyx+X1pi9aYMAdEYNUcIzbZzbrOlEnIBFn2tUvI", "MIT"],
  ["katex/fonts/KaTeX_Size1-Regular.woff2", "katex@0.19.1/dist/fonts/KaTeX_Size1-Regular.woff2", "sha384-vXXP3yBdT6+htUbz5gNLFqA/PE6AUmW++GDGZTnxOaHX2IFPIG1ie1qo3Ra6QXHy", "MIT"],
  ["katex/fonts/KaTeX_Size2-Regular.woff2", "katex@0.19.1/dist/fonts/KaTeX_Size2-Regular.woff2", "sha384-hCKAtKJzh4FhbOKEWInGgZoaS+sek0VFv7B866K51w2+KRZ5E6GJcpWQHbEPGPZz", "MIT"],
  ["katex/fonts/KaTeX_Size3-Regular.woff2", "katex@0.19.1/dist/fonts/KaTeX_Size3-Regular.woff2", "sha384-dJES0vnXQqt06SV8gVM87Qsddvp2jjMCSjJ/jfADNWOP1feq4AqxkHeo/HZRTeya", "MIT"],
  ["katex/fonts/KaTeX_Size4-Regular.woff2", "katex@0.19.1/dist/fonts/KaTeX_Size4-Regular.woff2", "sha384-N0i7aW7M3/ioHKtRjR78Td+YATjbmUh0waMuUQOjBtv/bp4qTWd58I4etzZ71USy", "MIT"],
  ["katex/fonts/KaTeX_Typewriter-Regular.woff2", "katex@0.19.1/dist/fonts/KaTeX_Typewriter-Regular.woff2", "sha384-EwGF1si4JOX2592vVUMe7CnToRBlq2lo+w+8tVWLrJW5ZiwBuSry7Ozgs+cGHjmB", "MIT"],
  ["katex/katex.min.css", "katex@0.19.1/dist/katex.min.css", "sha384-WwGtaC6ywCHxA5cstpj/3+xIZvTez8dq2IcBQaXRkenHZ7FVVq1ZROtURwfbtTlG", "MIT"],
  ["katex/katex.min.js", "katex@0.19.1/dist/katex.min.js", "sha384-a1WQdjRj162i159OYq041X6I4K8NenkrI09LlPmiHg0YOb7CR+wJOraXwK9abpnE", "MIT"],
  ["lottie_light.min.js", "lottie-web@5.13.0/build/player/lottie_light.min.js", "sha384-Gr3FGWSrOz4fzm9bvrWwhuQH87JMUCLlOTaHhpddbnlHHWCZPxMeQ3KUPsomzIii", "MIT"],
  ["matter.min.js", "matter-js@0.20.0/build/matter.min.js", "sha384-ZRKYEXtLBVeqs9z1WxyeKutCqnkqolS/r1EUWuoUpG4ZKbnRAIXnHhHdnNuiB6CL", "MIT"],
  ["mermaid.min.js", "mermaid@12.3.0/dist/mermaid.min.js", "sha384-HHW54r639fK42Ip0coGF3mz8oSiGn0eEoWNTLs75X7H63pLSDBa0Tqs0RwGmLlXE", "MIT"],
  ["minidenticons.js", "minidenticons@4.2.1/minidenticons.js", "sha384-BH2lO7xa7heN2Q1h4goJgo4DRT744++4acM5okyZrSrFAB82NVJZxapvYnIJ1NwF", "MIT"],
  ["minisearch.js", "minisearch@7.2.0/dist/es/index.js", "sha384-73HZTDlk7Y+UQIKw2IbvMYEHyfu9QsDMUO3RA4L+Gfjl2p/nCUJxmKvGNx9jf+Z+", "MIT"],
  ["model-viewer.min.js", "@google/model-viewer@4.4.0/dist/model-viewer.min.js", "sha384-wjsPzEO+lXOf7d9csIDfAQpPt2OKuUU3m0K9qsdKIuzX4N8czSF6hdh23eAbZa3p", "Apache-2.0 AND BSD-3-Clause AND MIT"],
  ["nanoevents.js", "nanoevents@10.0.0/index.js", "sha384-GFmlVWvhQtcAvaqc47uOL6vnIGn5EV4doUARyKgkjqwcpiTgRskPvbRAOTW7ZL33", "MIT"],
  ["NoSleep.min.js", "nosleep.js@0.12.0/dist/NoSleep.min.js", "sha384-lp0XiAMtqqqjyVLBYjAcDQzxc2XyGj3sGESoiWbccHdpXjNUPUjWrq5GMqaGHGp9", "MIT"],
  ["nprogress.js", "nprogress@0.2.0/nprogress.js", "sha384-Khp+WGU135XsFuEWvnA1WVJNvQ7T6CI9uxs+8RZes7B2JOmM5kjifb3AJ6V3JxY8", "MIT"],
  ["picmo.js", "picmo@5.8.5/dist/index.js", "sha384-Dj6UCVms13WQDvANJu1jwVCBtYWnMsiiiqmiiG0z4olLVDSw8VkuCGdCdrMz6kpU", "MIT"],
  ["plyr.css", "plyr@3.8.5/dist/plyr.css", "sha384-p0YVfjKTNwLVaOGiWwKhfEDyw4UgjInvxOpaqAyiSXGO4isZ8rwBkISLMxXR6ji/", "MIT"],
  ["plyr.min.mjs", "plyr@3.8.5/dist/plyr.min.mjs", "sha384-RZYup73eWO2/CidNVWfK6Gm1umdxVHwktlxNgY4XZ42VTHUXpIoNHpKPHPN7B0aq", "MIT"],
  ["prism-command-line.min.js", "prismjs@1.30.0/plugins/command-line/prism-command-line.min.js", "sha384-K/vQpJPxyIZDo6iKd0MMLPWmfEn4XkfqpDUbDvl2vlPfBszmLmDCpOPh0i5bvHpi", "MIT"],
  ["punycode/punycode.es6.js", "punycode@2.3.1/punycode.es6.js", "sha384-PFc26wvBRRy6a4xfJ9oTzm3i3yklyXvLykadL6eLk0UhW2jVTtV7QfZqtC0AEoEl", "MIT"],
  ["purify.min.js", "dompurify@3.5.0/dist/purify.min.js", "sha384-DOUwTXbuiiQxlONuue5N42674XXDfjIJ/LTPtJMZ2ZV1Ir4NRQ3OnM/yM505YQAc", "MPL-2.0 OR Apache-2.0"],
  ["qrcode-generator/qrcode.mjs", "qrcode-generator@2.0.4/dist/qrcode.mjs", "sha384-xHtsZTi0cOhTiha4kloGDUR5e5A8ixkKsF1Mmpqq3tkDpAhkA4YOKIDua/Tc0Ecd", "MIT"],
  ["rough-notation.iife.js", "rough-notation@0.5.1/lib/rough-notation.iife.js", "sha384-IW2mAEaBUcGJfuKi7uhlzpZGhnDDnjI9NLtADxl9xKV6VJPzuuIqhIKyLwiAuRmu", "MIT"],
  ["screenfull.js", "screenfull@6.0.2/index.js", "sha384-EKMEd0IdeETu9GGRB11UiL4h2UkGpi9TZjjroyWonqXcdDVZ2/59WCtoY2cMxzwl", "MIT"],
  ["signature_pad.umd.min.js", "signature_pad@5.1.5/dist/signature_pad.umd.min.js", "sha384-uQF/wqZ25wRTMSLxdkgnjM/tifSkibu02bUM2GsUk5i8t/SXexmj/JoGblEi/2di", "MIT"],
  ["simplewebauthn-browser/helpers/base64URLStringToBuffer.js", "@simplewebauthn/browser@14.0.0/esm/helpers/base64URLStringToBuffer.js", "sha384-uCisaYDRTuWK5mwDpdnDjxV+On03gURa62SJA4hxiFlnXU0envV6XZKMovcQixIi", "MIT"],
  ["simplewebauthn-browser/helpers/browserSupportsPasskeys.js", "@simplewebauthn/browser@14.0.0/esm/helpers/browserSupportsPasskeys.js", "sha384-zd+RZSbUDyvp3tRL30Y6xSTboGtzKMyPn/S1vvmsGwHq8vU/FkK/kVjgj8XlQGbY", "MIT"],
  ["simplewebauthn-browser/helpers/browserSupportsWebAuthn.js", "@simplewebauthn/browser@14.0.0/esm/helpers/browserSupportsWebAuthn.js", "sha384-/oaJxdzi3EgIwwANkcD195pVysstE0CizAcZ1CjKqz7Ml0rPrFoI2iZr5/tMoXPA", "MIT"],
  ["simplewebauthn-browser/helpers/browserSupportsWebAuthnAutofill.js", "@simplewebauthn/browser@14.0.0/esm/helpers/browserSupportsWebAuthnAutofill.js", "sha384-NLk15bSsrJHXs/p+zIlacNu/gE3b72pjROTDokXPoyfmM69koUlXOzRV+PsrYTxi", "MIT"],
  ["simplewebauthn-browser/helpers/bufferToBase64URLString.js", "@simplewebauthn/browser@14.0.0/esm/helpers/bufferToBase64URLString.js", "sha384-gRrhIB0Kygm98ttGhnbeAtqxKNYDgyoBUBMGp0+W/llZOglKxaywx5ejcJXfRcvZ", "MIT"],
  ["simplewebauthn-browser/helpers/getBrowserCapabilities.js", "@simplewebauthn/browser@14.0.0/esm/helpers/getBrowserCapabilities.js", "sha384-XpclpV1JcTjP4HPoqqbrz0n4cUwT4NBWdaiMfQE0DdBc9dpEDusb1EuIIg9dZMFf", "MIT"],
  ["simplewebauthn-browser/helpers/identifyAuthenticationError.js", "@simplewebauthn/browser@14.0.0/esm/helpers/identifyAuthenticationError.js", "sha384-jmwJ3WQwg6wSxPyoIlqFxKiq5SqT1zPjcoIlZlhkQSMeAf4wrdGpYPyG+p6vbw8/", "MIT"],
  ["simplewebauthn-browser/helpers/identifyRegistrationError.js", "@simplewebauthn/browser@14.0.0/esm/helpers/identifyRegistrationError.js", "sha384-CzXE/D3ROEM81+MbTLHgUNpsgWGA1RCzXRXrnfx4tqZYl2TnQKpx4xTvELvJqhqK", "MIT"],
  ["simplewebauthn-browser/helpers/identifySignalError.js", "@simplewebauthn/browser@14.0.0/esm/helpers/identifySignalError.js", "sha384-K7JR/G1WG3cTM7Sbv7Px5QNCouViVvy2U5iKONGvu7qIYs/JAggGN236zSu8FJOO", "MIT"],
  ["simplewebauthn-browser/helpers/isValidDomain.js", "@simplewebauthn/browser@14.0.0/esm/helpers/isValidDomain.js", "sha384-1XVD6ucAg42/VppESqqRpgoBjYkXIkHa5Y58Xp43sQ97jMadiuQnE2Owp7vEyKEa", "MIT"],
  ["simplewebauthn-browser/helpers/platformAuthenticatorIsAvailable.js", "@simplewebauthn/browser@14.0.0/esm/helpers/platformAuthenticatorIsAvailable.js", "sha384-8P+d/A/mENo7lBV/E9ixJPPpecibfc/lJvhU1rRqpRpQtC+fgy/DGReQ0/8GiOeT", "MIT"],
  ["simplewebauthn-browser/helpers/toAuthenticatorAttachment.js", "@simplewebauthn/browser@14.0.0/esm/helpers/toAuthenticatorAttachment.js", "sha384-DGqk9ew9705UktZpGlLFeL02+gJJnxynhZii8AHtqkyHnB4YPo2wIxA0nOtccZWl", "MIT"],
  ["simplewebauthn-browser/helpers/toPublicKeyCredentialDescriptor.js", "@simplewebauthn/browser@14.0.0/esm/helpers/toPublicKeyCredentialDescriptor.js", "sha384-cQcAqnhlK+PzFv+NLiPilGNVjCiHNTk9+bcIrNX/VPTZtOtsTP03oBcoJg0yF7FQ", "MIT"],
  ["simplewebauthn-browser/helpers/webAuthnAbortService.js", "@simplewebauthn/browser@14.0.0/esm/helpers/webAuthnAbortService.js", "sha384-tX/DsyvqoPlLLN8Zj3ECbeM9oEFln9o1Eibo2fgDSjf6V0bJp+mayXZr8C10Z7GK", "MIT"],
  ["simplewebauthn-browser/helpers/webAuthnError.js", "@simplewebauthn/browser@14.0.0/esm/helpers/webAuthnError.js", "sha384-Ee63ov4bi8l7TDjVxphaveZEpfhlllSQcEdGZ9U+f5Yz9swnNFsFaf0T1EenCeFr", "MIT"],
  ["simplewebauthn-browser/index.js", "@simplewebauthn/browser@14.0.0/esm/index.js", "sha384-cJvDidDB/bZ4GXnFN/rQDZ4TiWFBhvjXA7bxj2jIBP/nswXOo9N9u9HGJ60ap4nr", "MIT"],
  ["simplewebauthn-browser/methods/sendSignal.js", "@simplewebauthn/browser@14.0.0/esm/methods/sendSignal.js", "sha384-vabTy0DxCnpyqcFF/7GntpulCTesfaFAh2sfarJiURxglQbLaleVoqYiW58vrqc/", "MIT"],
  ["simplewebauthn-browser/methods/startAuthentication.js", "@simplewebauthn/browser@14.0.0/esm/methods/startAuthentication.js", "sha384-pCgdoWwsBk1FWfS7xD+6tiuMwkS3SFiacQm9T2imW7aGHXUY3XCk5rCyzCHdaCK6", "MIT"],
  ["simplewebauthn-browser/methods/startRegistration.js", "@simplewebauthn/browser@14.0.0/esm/methods/startRegistration.js", "sha384-YOE/t7rnbCJfeZWc/mHoNgOSw6ZfhOreiej4swq4BWJZc/0leDyQvdD0gorfEIHf", "MIT"],
  ["simplewebauthn-browser/types/dom.js", "@simplewebauthn/browser@14.0.0/esm/types/dom.js", "sha384-z0dQZuTpVhlJhRpzBVjQTCgdq+BUSh89DMD4c8ea5gn4XTF+416jeLVKPWSl2O8q", "MIT"],
  ["simplewebauthn-browser/types/index.js", "@simplewebauthn/browser@14.0.0/esm/types/index.js", "sha384-z0dQZuTpVhlJhRpzBVjQTCgdq+BUSh89DMD4c8ea5gn4XTF+416jeLVKPWSl2O8q", "MIT"],
  ["split.js", "split.js@1.6.5/dist/split.es.js", "sha384-I81k5cyqt19uxytNdpUOKIdnod8IDVHe6UX+HlnX1nzhjeeLkbtjLkKVJaKKeFdM", "MIT"],
  ["splitting.min.js", "splitting@1.1.0/dist/splitting.min.js", "sha384-4xKCEoe7sOCJeUwo9HheqN+yYVNglF+fjekGEZx4DcdgbJWToC2k5MgQ+6T9sfUT", "MIT"],
  ["svg-pan-zoom.min.js", "svg-pan-zoom@3.6.2/dist/svg-pan-zoom.min.js", "sha384-GGX4llYprEPGp9w5caepn95YWAEflHnsA5ewt+Y+cBEb95og5cXKllnWKSELlzbx", "BSD-2-Clause"],
  ["tablesort.min.js", "tablesort@5.7.1/dist/tablesort.min.js", "sha384-beENgmGAXe2heHwpOiRWeaGw802FMb4hqyUR0AmGa5DNA/33A5n/xQf/wEe6hteL", "MIT"],
  ["tablesort.number.min.js", "tablesort@5.7.1/dist/sorts/tablesort.number.min.js", "sha384-v//AuY2OX4Ug0FzBLfYV2SvhCkelhSlxN1FEcJiLvQVymxjkkhgElT3hpWYLIH11", "MIT"],
  ["text-field-edit.js", "text-field-edit@4.1.1/index.js", "sha384-vuIGRkmWiSRHQHgwr99KxwMQSXFMsyireI1T4+GnCy3l3+T8Oy5I8AkVkEUaVS4r", "MIT"],
  ["tinykeys.js", "tinykeys@4.0.1/dist/tinykeys.mjs", "sha384-UbfUyCc14HWE2wy1RWv+W7PsEUauzvmV1+NqdyCxbhGn/Iay40sJnLOeA688rpYd", "MIT"],
  ["tldts/index.esm.min.js", "tldts@7.5.5/dist/index.esm.min.js", "sha384-au4yjzKP0k6RQgT8XQ4yuNgwBHrvsO+q5MSdkOlhebHfPwEfw9ipTE/w0ft+wfjN", "MIT"],
  ["turndown.js", "turndown@7.2.5/lib/turndown.browser.es.js", "sha384-1JMk1vWH6WlOjPJeF+OpGNtROjUnT9hTmKLuJdcLEgBE+jhbL8rjPYjIxc0KMl9K", "MIT"],
  ["typeit.umd.js", "typeit@8.8.7/dist/index.umd.js", "sha384-2L9OliLp4tUH/cD1PH+CJLEGUabJ8W7Hh9p5R6pewFVqCNOEyYmMJDWX/yBFByV2", "GPL-3.0-only"],
  ["vanilla-tilt.min.js", "vanilla-tilt@1.8.1/dist/vanilla-tilt.min.js", "sha384-0k1dj5tm+KUH/4vkNk/i90XsjDA8Ltmt+ybcrFoH4t0dgv/WZsPpVBnkhcroX8UL", "MIT"],
  ["vibrant.min.js", "node-vibrant@3.1.6/dist/vibrant.min.js", "sha384-xglTO/8Oa3fXW5xzsGkQbc0ofkFDkEwusRGEKsNk+DHlAeoH6cbU8Pu/1KhMAVqz", "MIT"],
  ["wavesurfer.esm.js", "wavesurfer.js@8.1.0/dist/wavesurfer.esm.js", "sha384-lo3tuHt0vkIKSW662Ctxd5/3z/MMkGQglRxkI0bdJBN0V8SuZDdDyo73Ky/V2Lu+", "BSD-3-Clause"],
  ["web-vitals.iife.js", "web-vitals@6.2.3/dist/web-vitals.iife.js", "sha384-sKh//42d8+X4ztiyB4ChMShr0tmbWDWrkHfy9pLz9napB81dM74xVylUQVmZ94PE", "Apache-2.0"],
  ["zxcvbn-ts/core.js", "@zxcvbn-ts/core@4.3.0/dist/zxcvbn-ts.js", "sha384-gftE2ILWcRhJFJdEJDshTU5/RawMV1fOTezhwmC0fyyCcCLxhPzW/xVkCZfgq+J/", "MIT AND ODC-By-1.0 AND CC-BY-4.0"],
  ["zxcvbn-ts/language-common.js", "@zxcvbn-ts/language-common@4.2.0/dist/zxcvbn-ts.js", "sha384-nD7SZFHjTpCHbjwaWu3C+/xepQnNKNDgOBgj8fFfRmGk1bOYqVucxxAkQTXpGOtw", "MIT AND ODC-By-1.0 AND CC-BY-4.0"],
  ["zxcvbn-ts/language-en.js", "@zxcvbn-ts/language-en@4.1.2/dist/zxcvbn-ts.js", "sha384-Lnk2I6AHeqDi+LYjblWTCKHvdA3616L8NjiQdr6bm3cnCOaQxx0wCR5UwE9X72BL", "MIT AND ODC-By-1.0 AND CC-BY-4.0"],
  ["zzfx.js", "zzfx@1.4.0/ZzFX.js", "sha384-7omgSSUFk2Nuv2eU4MnH5VjEOOFJJNaylmF/hBspk72oz0B/EgZneqe/nNTpuoxw", "MIT"],
].map((row) => Object.freeze(row)));

const PINS = new Map(VENDOR_PINS.map(([path, spec, integrity]) => [
  VENDOR_PATH + path,
  Object.freeze({ url: VENDOR_CDN_BASE + spec, integrity }),
]));

const LICENSES = new Map(VENDOR_PINS.map(([path, , , license]) => [VENDOR_PATH + path, license]));

// "./vendor/x.js", "/js/vendor/x.js" and "js/vendor/x.js" all name one file.
function vendorKey(path) {
  const text = String(path ?? "");
  if (text.startsWith("./vendor/")) return VENDOR_PATH + text.slice("./vendor/".length);
  if (text.startsWith("js/vendor/")) return "/" + text;
  if (text.startsWith("public/js/vendor/")) return text.slice("public".length);
  return text;
}

// { url, integrity } for a pinned file; null for a self-hosted or unknown one.
export function vendorPin(path) {
  return PINS.get(vendorKey(path)) ?? null;
}

// The SPDX licence expression of a pinned file, or null.
export function vendorLicense(path) {
  return LICENSES.get(vendorKey(path)) ?? null;
}

export function vendorUrl(path) {
  return vendorPin(path)?.url ?? path;
}

// Points a <script src> or <link href> at the pinned copy with its SRI hash.
// A self-hosted file keeps its same-origin path and needs neither.
export function pinVendorElement(element, attribute, path) {
  const pin = vendorPin(path);
  if (!pin) {
    element.setAttribute(attribute, path);
    return element;
  }
  element.setAttribute("crossorigin", "anonymous");
  element.setAttribute("integrity", pin.integrity);
  element.setAttribute(attribute, pin.url);
  return element;
}

// The import map index.html carries: every pinned script remapped from its
// /js/vendor/ path, with its integrity keyed by the jsDelivr URL.
export function vendorImportMap() {
  const imports = {};
  const integrity = {};
  for (const [path, spec, hash] of VENDOR_PINS) {
    if (!/\.m?js$/.test(path)) continue;
    imports[VENDOR_PATH + path] = VENDOR_CDN_BASE + spec;
    integrity[VENDOR_CDN_BASE + spec] = hash;
  }
  return { imports, integrity };
}
