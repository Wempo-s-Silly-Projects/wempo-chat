// Copyright 2026 ItsWempo
//
// This file is part of Wempo Chat.
//
// Wempo Chat is free software: you can redistribute it and/or modify it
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

// Guards the supply-chain settings in pnpm-workspace.yaml and package.json
// (same policy as Wempo's Forum). If one of these fails, a setting was
// loosened: put it back, or change it on purpose and update this test in the
// same commit.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const workspace = read('pnpm-workspace.yaml');
const pkg = JSON.parse(read('package.json'));

// Top-level `key: value` from the YAML (no library needed for these scalars).
function scalar(key) {
  const match = workspace.match(new RegExp(`^${key}:\\s*([^#\\n]+?)\\s*(?:#.*)?$`, 'm'));
  return match ? match[1] : undefined;
}

// The `  - item  # comment` or `  key: value  # comment` lines under a block.
function block(key) {
  const lines = workspace.split('\n');
  if (lines.some((line) => line === `${key}: {}` || line === `${key}: []`)) return [];
  const start = lines.findIndex((line) => line === `${key}:`);
  if (start === -1) return [];
  const out = [];
  for (const line of lines.slice(start + 1)) {
    if (!line.startsWith('  ')) break;
    out.push(line.trim());
  }
  return out;
}

test('pnpm itself is pinned to one exact version', () => {
  assert.match(pkg.packageManager, /^pnpm@\d+\.\d+\.\d+$/);
});

test('new versions wait 7 days and missing publish times fail the install', () => {
  assert.ok(Number(scalar('minimumReleaseAge')) >= 10080);
  assert.equal(scalar('minimumReleaseAgeIgnoreMissingTime'), 'false');
  assert.equal(scalar('strictDepBuilds'), 'true');
  assert.equal(scalar('trustPolicy'), 'no-downgrade');
});

test('release-age exceptions are few and pinned to exact versions', () => {
  const entries = block('minimumReleaseAgeExclude').map((line) =>
    line.replace(/^-\s*/, '').replace(/\s*#.*$/, '').replace(/^'|'$/g, ''),
  );
  assert.ok(entries.length <= 10, `${entries.length} exceptions: prune some`);
  for (const entry of entries) {
    assert.match(entry, /^(@[\w.-]+\/)?[\w.-]+@\d+\.\d+\.\d+([-+][\w.]+)?$/, `${entry} must name one exact version`);
  }
});

test('every package allowed to run build scripts says why', () => {
  assert.match(workspace, /^allowBuilds:/m, 'allowBuilds must be declared (use {} for none)');
  const entries = block('allowBuilds');
  for (const line of entries) {
    assert.match(line, /^[@\w./-]+:\s*true\s+#\s*\S.{5,}/, `allowBuilds entry needs a reason: ${line}`);
  }
});
