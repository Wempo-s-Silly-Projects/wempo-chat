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

// `node scripts/vendor-fetch.mjs`: fills the git-ignored public/js/vendor/
// cache with the exact files public/js/vendor-cdn.js pins, so the Node test
// suite (which imports and hashes them) works without the CDN. Production
// never serves these copies: browsers load jsDelivr, and public/.assetsignore
// keeps the cache out of every deploy.
//
// Each package tarball comes from the public registry and must match the
// registry's own sha512 integrity; each file taken from it must then match
// the sha384 pinned in vendor-cdn.js. Any mismatch stops the run with a
// non-zero exit, and nothing unverified is written. Files already present
// with the right hash are left alone, so a warm run makes no requests.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { VENDOR_PINS } from "../public/js/vendor-cdn.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const CACHE = join(ROOT, "public", "js", "vendor");
const REGISTRY = "https://registry.npmjs.org/";

export const sriOf = (bytes, algorithm = "sha384") =>
  algorithm + "-" + createHash(algorithm).update(bytes).digest("base64");

// "@scope/name@1.2.3/dist/x.js" -> { name, version, file }
export function parseSpec(spec) {
  const match = /^((?:@[^/]+\/)?[^@/]+)@([^/]+)\/(.+)$/.exec(spec);
  if (!match) throw new Error("bad vendor spec: " + spec);
  return { name: match[1], version: match[2], file: match[3] };
}

// Regular files of a .tar, keyed by path with the leading "package/" removed.
export function untar(buffer) {
  const files = new Map();
  const text = (from, to) => buffer.subarray(from, to).toString("utf8").replace(/\0.*$/s, "");
  let offset = 0;
  while (offset + 512 <= buffer.length) {
    const header = buffer.subarray(offset, offset + 512);
    if (header.every((byte) => byte === 0)) break;
    const prefix = text(offset + 345, offset + 500);
    const name = (prefix ? prefix + "/" : "") + text(offset, offset + 100);
    const size = parseInt(text(offset + 124, offset + 136).trim() || "0", 8);
    const type = String.fromCharCode(header[156]);
    offset += 512;
    if (type === "0" || type === "\0") files.set(name.replace(/^[^/]+\//, ""), buffer.subarray(offset, offset + size));
    offset += Math.ceil(size / 512) * 512;
  }
  return files;
}

async function getBytes(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(url + " answered " + response.status);
  return Buffer.from(await response.arrayBuffer());
}

async function fetchPackage(name, version) {
  const metadata = JSON.parse((await getBytes(REGISTRY + name.replace("/", "%2f") + "/" + version)).toString("utf8"));
  // Only ever download from the registry itself, whatever the metadata says.
  const tarballUrl = String(metadata.dist?.tarball ?? "");
  if (!tarballUrl.startsWith(REGISTRY)) throw new Error(`${name}@${version}: tarball is not on ${REGISTRY}`);
  const tarball = await getBytes(tarballUrl);
  const expected = metadata.dist.integrity;
  const algorithm = String(expected).split("-")[0];
  if (sriOf(tarball, algorithm) !== expected) throw new Error(`${name}@${version}: tarball integrity mismatch`);
  return untar(gunzipSync(tarball));
}

export async function fetchVendor({ log = console.log } = {}) {
  const packages = new Map();
  for (const [path, spec, integrity] of VENDOR_PINS) {
    const target = resolve(CACHE, path);
    // Pins are repo data, but never let one write outside the vendor cache.
    if (!target.startsWith(CACHE + sep)) throw new Error(`${path}: outside public/js/vendor/`);
    if (existsSync(target) && sriOf(readFileSync(target)) === integrity) continue;
    const { name, version, file } = parseSpec(spec);
    const key = name + "@" + version;
    if (!packages.has(key)) packages.set(key, { name, version, files: [] });
    packages.get(key).files.push({ path, file, integrity, target });
  }
  for (const { name, version, files } of packages.values()) {
    const tar = await fetchPackage(name, version);
    for (const { path, file, integrity, target } of files) {
      const bytes = tar.get(file);
      if (!bytes) throw new Error(`${name}@${version} has no ${file}`);
      if (sriOf(bytes) !== integrity) throw new Error(`${path}: ${name}@${version}/${file} does not match its pinned integrity`);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, bytes);
    }
    log(`vendor: ${name}@${version} (${files.length} file${files.length === 1 ? "" : "s"})`);
  }
  return packages.size;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  fetchVendor().catch((error) => {
    console.error("vendor-fetch:", error.message);
    process.exit(1);
  });
}
