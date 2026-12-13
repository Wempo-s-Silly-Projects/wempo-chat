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

// Moderation v4: cases. One case per moderation action, with a short public
// id, one or more infractions (each with its saved content), and one outcome:
// removal, warning, ban or permanent_ban. A ban outcome also writes a `bans`
// row carrying case_id, so every existing ban reader (and the visibility law)
// keeps working unchanged. Every case write records its effects and holds in
// the same db.batch that applies them; an overturn undoes only what this
// case owns (see api/core/holds.mjs).
import { applyWordFilter } from "./filter.mjs";
import { filterWords } from "./filterstore.mjs";
import { notifyStatement } from "./notifications.mjs";
import { syncSearchPosts } from "./search-index.mjs";
import { CASE_REASONS, LADDER, SEVERITY_POINTS, activePoints, suggestOutcome } from "./core/case-ladder.mjs";
import { assertNotBanned, requireSignedInRead, requireStaff, requireUser } from "./core/auth.mjs";
import { nowSeconds } from "./core/crypto.mjs";
import { releaseHoldStatement, restoreIfUnheldStatement } from "./core/holds.mjs";
import { HttpError, json, rateLimit, readJson, requiredText } from "./core/http.mjs";
import { publicRole } from "./core/roles.mjs";

export const CASE_OUTCOMES = Object.freeze(["removal", "warning", "ban", "permanent_ban"]);
export const AUTOMOD_CASE_MAX_HOURS = 24;
export const MAX_BAN_HOURS = 366 * 24;
export const MAX_INFRACTIONS = 10;
export const NOTE_MAX = 1000;
export const DETAILS_MAX = 500;
export const SNAPSHOT_MAX = 4750;
const SEVERITIES = Object.keys(SEVERITY_POINTS);
const CONTENT_KINDS = new Set(["post", "reply", "lobby", "dm", "group_dm", "wall", "profile"]);
const PROFILE_FIELDS = new Set(["bio", "status", "custom_css"]);
const PUBLIC_ID = /^[0-9A-F]{10}$/;
const CASE_ROUTE = /^\/api\/admin\/cases\/([0-9A-F]{10})(?:\/(amend|confirm|notes|overturn))?$/;
const MEMBER_CASE_ROUTE = /^\/api\/me\/cases\/([0-9A-F]{10})\/(acknowledge|seen|appeal)$/;
const USER_MOD_ROUTE = /^\/api\/admin\/users\/([0-9]{1,15})\/moderation$/;
const LIST_LIMIT = 100;
const EVENT_LIMIT = 200;

const iso = (seconds) => (seconds === null || seconds === undefined ? null : new Date(Number(seconds) * 1000).toISOString());
const num = (value) => (value === null || value === undefined ? null : Number(value));
const isStaffRole = (stored) => ["owner", "admin"].includes(publicRole(stored));

export function newPublicId() {
  const bytes = crypto.getRandomValues(new Uint8Array(5));
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("").toUpperCase();
}

const caseIdSql = "(SELECT id FROM mod_cases WHERE public_id = ?)";

function optionalNote(value, field, env) {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string") throw new HttpError(400, "Enter a valid " + field + ".");
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.length > NOTE_MAX) throw new HttpError(400, `The ${field} must be ${NOTE_MAX} characters or fewer.`);
  return applyWordFilter(trimmed, filterWords(env));
}

function readHours(raw, max) {
  const hours = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isInteger(hours) || hours < 1 || hours > max) {
    throw new HttpError(400, `Choose a ban length between 1 and ${max} hours.`);
  }
  return hours;
}

export function readInfractions(raw, env) {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > MAX_INFRACTIONS) {
    throw new HttpError(400, `Add between 1 and ${MAX_INFRACTIONS} infractions.`);
  }
  return raw.map((item) => {
    if (!item || typeof item !== "object") throw new HttpError(400, "Each infraction needs a reason and a severity.");
    if (!CASE_REASONS.includes(item.reason)) throw new HttpError(400, "Choose a valid infraction reason.");
    if (!SEVERITIES.includes(item.severity)) throw new HttpError(400, "Choose light, moderate or severe.");
    let details = null;
    if (item.details !== undefined && item.details !== null && String(item.details).trim() !== "") {
      if (typeof item.details !== "string") throw new HttpError(400, "Enter valid details.");
      details = applyWordFilter(item.details.trim().slice(0, DETAILS_MAX), filterWords(env));
    }
    if (item.reason === "other" && !details) throw new HttpError(400, "Explain the infraction when the reason is other.");
    let contentKind = null;
    let contentId = null;
    let field = null;
    if (item.contentKind !== undefined && item.contentKind !== null) {
      if (!CONTENT_KINDS.has(item.contentKind)) throw new HttpError(400, "Choose a valid content type.");
      if (!Number.isSafeInteger(item.contentId) || item.contentId < 1) throw new HttpError(400, "That content id is invalid.");
      contentKind = item.contentKind;
      contentId = item.contentId;
      if (contentKind === "profile") {
        field = item.field === undefined ? "bio" : item.field;
        if (!PROFILE_FIELDS.has(field)) throw new HttpError(400, "Choose bio, status or custom_css.");
      }
    }
    return { reason: item.reason, severity: item.severity, points: SEVERITY_POINTS[item.severity], details, contentKind, contentId, field };
  });
}

const snapshot = (text) => (typeof text === "string" ? text.slice(0, SNAPSHOT_MAX) : null);

// Read one infraction's content (it must belong to the target) and, when
// the case removes content, the statements that remove it plus its effect.
async function contentPlan(db, inf, targetId, publicId, remove, now) {
  if (!inf.contentKind) return { snapshot: null, statements: [], removed: false };
  const kind = inf.contentKind;
  if (kind === "post" || kind === "reply") {
    const row = await db.prepare(
      "SELECT id, author_id, parent_id, body, visibility, edited_at, created_at, staged_at FROM posts WHERE id = ? LIMIT 1",
    ).bind(inf.contentId).first();
    if (!row || Number(row.author_id) !== targetId) throw new HttpError(404, "That content is not this member's.");
    inf.contentKind = row.parent_id === null || row.parent_id === undefined ? "post" : "reply";
    if (!remove || row.staged_at !== null && row.staged_at !== undefined) {
      return { snapshot: snapshot(row.body), statements: [], removed: false };
    }
    const version = String(row.edited_at ?? row.created_at);
    return {
      snapshot: snapshot(row.body),
      removed: true,
      postId: Number(row.id),
      statements: [
        db.prepare("UPDATE posts SET visibility = 'hidden' WHERE id = ? AND staged_at IS NULL").bind(row.id),
        db.prepare(
          "INSERT OR IGNORE INTO mod_holds (target_kind, target_id, target_field, holder_kind, holder_id, created_at) " +
            `VALUES (?, ?, NULL, 'case', ${caseIdSql}, ?)`,
        ).bind(inf.contentKind, row.id, publicId, now),
        db.prepare(
          "INSERT INTO mod_case_effects (case_id, hold_id, kind, target_table, target_id, target_field, before_value, target_version, applied_at) " +
            `VALUES (${caseIdSql}, (SELECT id FROM mod_holds WHERE target_kind = ? AND target_id = ? AND holder_kind = 'case' ` +
            `AND holder_id = ${caseIdSql} AND released_at IS NULL), ?, 'posts', ?, NULL, ?, ?, ?)`,
        ).bind(publicId, inf.contentKind, row.id, publicId, inf.contentKind === "post" ? "hide_post" : "hide_reply",
          row.id, row.visibility, version, now),
        db.prepare("UPDATE reports SET status = 'actioned', resolved_at = ? WHERE post_id = ? AND status = 'open'").bind(now, row.id),
        db.prepare("DELETE FROM report_claims WHERE report_id IN (SELECT id FROM reports WHERE post_id = ? AND status <> 'open')").bind(row.id),
      ],
    };
  }
  if (kind === "lobby" || kind === "wall" || kind === "group_dm") {
    const table = { lobby: "chat_messages", wall: "wall_posts", group_dm: "dm_group_messages" }[kind];
    const owner = kind === "wall" ? "author_id" : "user_id";
    const row = await db.prepare(`SELECT id, ${owner} AS owner, body FROM ${table} WHERE id = ? LIMIT 1`).bind(inf.contentId).first();
    if (!row || Number(row.owner) !== targetId) throw new HttpError(404, "That content is not this member's.");
    if (!remove) return { snapshot: snapshot(row.body), statements: [], removed: false };
    return {
      snapshot: snapshot(row.body),
      removed: true,
      statements: [
        db.prepare(`DELETE FROM ${table} WHERE id = ?`).bind(row.id),
        db.prepare(
          "INSERT INTO mod_case_effects (case_id, hold_id, kind, target_table, target_id, target_field, before_value, target_version, applied_at) " +
            `VALUES (${caseIdSql}, NULL, 'remove_message', ?, ?, NULL, ?, NULL, ?)`,
        ).bind(publicId, table, row.id, snapshot(row.body), now),
      ],
    };
  }
  if (kind === "dm") {
    // Privacy rule: a DM is reachable only when a participant reported it.
    const row = await db.prepare(
      "SELECT m.id, m.user_id, m.body FROM dm_messages m WHERE m.id = ? " +
        "AND EXISTS (SELECT 1 FROM dm_reports r WHERE r.thread_id = m.thread_id) LIMIT 1",
    ).bind(inf.contentId).first();
    if (!row || Number(row.user_id) !== targetId) throw new HttpError(404, "Only reported messages can be attached.");
    return { snapshot: snapshot(row.body), statements: [], removed: false };
  }
  // profile field
  if (inf.contentId !== targetId) throw new HttpError(404, "That content is not this member's.");
  const field = inf.field;
  const current = field === "status"
    ? (await db.prepare("SELECT text AS value FROM user_status WHERE user_id = ?").bind(targetId).first())?.value ?? ""
    : (await db.prepare(`SELECT ${field === "bio" ? "bio" : "approved_css"} AS value FROM users WHERE id = ?`).bind(targetId).first())?.value ?? "";
  if (!remove || !current) return { snapshot: snapshot(current), statements: [], removed: false };
  const clear = field === "status"
    ? db.prepare("DELETE FROM user_status WHERE user_id = ?").bind(targetId)
    : db.prepare(`UPDATE users SET ${field === "bio" ? "bio" : "approved_css"} = '' WHERE id = ?`).bind(targetId);
  return {
    snapshot: snapshot(current),
    removed: true,
    statements: [
      clear,
      db.prepare(
        "INSERT OR IGNORE INTO mod_holds (target_kind, target_id, target_field, holder_kind, holder_id, created_at) " +
          `VALUES ('profile_field', ?, ?, 'case', ${caseIdSql}, ?)`,
      ).bind(targetId, field, publicId, now),
      db.prepare(
        "INSERT INTO mod_case_effects (case_id, hold_id, kind, target_table, target_id, target_field, before_value, target_version, applied_at) " +
          `VALUES (${caseIdSql}, (SELECT id FROM mod_holds WHERE target_kind = 'profile_field' AND target_id = ? AND target_field = ? ` +
          `AND holder_kind = 'case' AND holder_id = ${caseIdSql} AND released_at IS NULL), 'clear_profile_field', ?, ?, ?, ?, '', ?)`,
      ).bind(publicId, targetId, field, publicId, field === "status" ? "user_status" : "users", targetId, field, current, now),
    ],
  };
}

function activeBanSql() {
  return "SELECT 1 FROM bans WHERE user_id = ? AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > ?)";
}

// The statements that put a case's ban in force (a fresh bans row with
// case_id, the case's ban_id, its effect row, sessions dropped, opt-in IP rows).
function banStatements(db, { targetId, publicId, actorId, reason, expiresAt, ipBan, now }) {
  const banIdSql = `(SELECT id FROM bans WHERE case_id = ${caseIdSql} ORDER BY id DESC LIMIT 1)`;
  const statements = [
    db.prepare(
      "UPDATE bans SET revoked_at = ?, revoked_by = ?, revocation_reason = 'Expired automatically' " +
        "WHERE user_id = ? AND revoked_at IS NULL AND expires_at IS NOT NULL AND expires_at <= ?",
    ).bind(now, actorId, targetId, now),
    db.prepare(
      "INSERT INTO bans (user_id, reason, created_at, created_by, expires_at, case_id) " +
        `SELECT ?, ?, ?, ?, ?, ${caseIdSql} WHERE NOT EXISTS (${activeBanSql()})`,
    ).bind(targetId, reason, now, actorId, expiresAt, publicId, targetId, now),
    db.prepare(`UPDATE mod_cases SET ban_id = ${banIdSql} WHERE public_id = ?`).bind(publicId, publicId),
    db.prepare(
      "INSERT INTO mod_case_effects (case_id, hold_id, kind, target_table, target_id, applied_at) " +
        `SELECT ${caseIdSql}, NULL, 'ban', 'bans', ${banIdSql}, ? WHERE ${banIdSql} IS NOT NULL`,
    ).bind(publicId, publicId, now, publicId),
    db.prepare("DELETE FROM sessions WHERE user_id = ?").bind(targetId),
  ];
  if (ipBan) {
    statements.push(
      db.prepare(`INSERT OR IGNORE INTO banned_ips (ip_hash, ban_id, created_at) SELECT ip_hash, ${banIdSql}, ? FROM known_ips WHERE user_id = ?`)
        .bind(publicId, now, targetId),
      db.prepare(
        "INSERT INTO mod_case_effects (case_id, hold_id, kind, target_table, target_id, applied_at) " +
          `SELECT ${caseIdSql}, NULL, 'ip_ban', 'banned_ips', ${banIdSql}, ?`,
      ).bind(publicId, publicId, now),
    );
  }
  return statements;
}

function banReason(source, infractions, moderatorNote, publicId) {
  const base = moderatorNote || infractions.map((inf) => inf.details || inf.reason).join("; ");
  const prefix = source === "automod" ? "AutoMod: " : "";
  // The case id rides on mod_cases.ban_id / bans.case_id, not in the text.
  void publicId;
  return (prefix + base).slice(0, 500);
}

function eventStatement(db, { publicId, actorId, actorKind, action, reason = null, before = null, after = null, now }) {
  return db.prepare(
    "INSERT INTO mod_case_events (case_id, actor_id, actor_kind, action, reason, before_json, after_json, created_at) " +
      `VALUES (${caseIdSql}, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(publicId, actorId, actorKind, action, reason ? String(reason).slice(0, 500) : null,
    before ? JSON.stringify(before) : null, after ? JSON.stringify(after) : null, now);
}

const NOTICE_LABEL = {
  removal: "Some of your content was removed. Open your moderation notice for details.",
  warning: "You received a warning. Open your moderation notice for details.",
};

// Open a case. actor = { kind: 'staff' | 'automod', id }. Returns the case.
export async function openCase(env, request, input) {
  const db = env.FORUM_DB;
  const now = nowSeconds();
  const { targetId, actor, outcome, infractions } = input;
  if (!CASE_OUTCOMES.includes(outcome)) throw new HttpError(400, "Choose removal, warning, ban or permanent ban.");
  const target = await db.prepare("SELECT id, role FROM users WHERE id = ? LIMIT 1").bind(targetId).first();
  if (!target) throw new HttpError(404, "Member not found.");
  if (isStaffRole(target.role)) throw new HttpError(403, "Staff can't be the target of a case. Demote them first.");
  if (actor.kind === "staff" && Number(actor.id) === Number(targetId)) throw new HttpError(403, "You can't open a case on yourself.");
  const status = input.status === "pending_review" ? "pending_review" : "active";
  const remove = outcome === "removal" || input.removeContent === true;
  if (outcome === "removal" && !infractions.some((inf) => inf.contentKind && inf.contentKind !== "dm")) {
    throw new HttpError(400, "A removal needs at least one piece of content to remove.");
  }
  const isBan = outcome === "ban" || outcome === "permanent_ban";
  if (isBan) {
    const active = await db.prepare(activeBanSql() + " LIMIT 1").bind(targetId, now).first();
    if (active) throw new HttpError(409, "This member is already banned.");
  }
  const expiresAt = outcome === "ban" ? now + input.hours * 3600 : null;
  const points = infractions.reduce((sum, inf) => sum + inf.points, 0);
  let publicId = newPublicId();
  for (let tries = 0; tries < 5; tries += 1) {
    const clash = await db.prepare("SELECT 1 FROM mod_cases WHERE public_id = ?").bind(publicId).first();
    if (!clash) break;
    publicId = newPublicId();
  }
  const plans = [];
  for (const inf of infractions) plans.push(await contentPlan(db, inf, Number(targetId), publicId, remove, now));
  const removedAny = plans.some((plan) => plan.removed);
  if (outcome === "removal" && !removedAny) throw new HttpError(409, "That content was already removed.");
  const actorId = actor.kind === "staff" ? Number(actor.id) : null;
  const statements = [
    db.prepare(
      "INSERT INTO mod_cases (public_id, user_id, created_by, source, outcome, removed_content, expires_at, suggested_hours, " +
        "moderator_note, staff_note, points, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    ).bind(publicId, targetId, actorId, actor.kind, outcome, removedAny ? 1 : 0, expiresAt, input.suggestedHours ?? null,
      input.moderatorNote ?? null, input.staffNote ?? null, points, status, now),
  ];
  infractions.forEach((inf, index) => {
    statements.push(db.prepare(
      "INSERT INTO mod_infractions (case_id, reason, severity, points, content_kind, content_id, details, content_snapshot) " +
        `VALUES (${caseIdSql}, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(publicId, inf.reason, inf.severity, inf.points, inf.contentKind, inf.contentId, inf.details, plans[index].snapshot));
    statements.push(...plans[index].statements);
  });
  if (isBan) {
    statements.push(...banStatements(db, {
      targetId, publicId, actorId, expiresAt, now, ipBan: input.ipBan === true,
      reason: banReason(actor.kind, infractions, input.moderatorNote, publicId),
    }));
  }
  statements.push(eventStatement(db, {
    publicId, actorId, actorKind: actor.kind, action: "open", now,
    after: { outcome, status, hours: input.hours ?? null, points, suggestedHours: input.suggestedHours ?? null },
  }));
  if (NOTICE_LABEL[outcome]) statements.push(notifyStatement(db, Number(targetId), NOTICE_LABEL[outcome]));
  await db.batch(statements);
  if (isBan) {
    const row = await db.prepare("SELECT ban_id FROM mod_cases WHERE public_id = ?").bind(publicId).first();
    if (!row || row.ban_id === null) {
      // Lost a race with another ban: the case stands, but say so.
      throw new HttpError(409, "This member is already banned.");
    }
  }
  const hiddenPosts = plans.filter((plan) => plan.postId).map((plan) => plan.postId);
  if (hiddenPosts.length && request) syncSearchPosts(env, request, hiddenPosts);
  return loadCase(db, publicId, { staff: true });
}

async function caseRow(db, publicId) {
  if (!PUBLIC_ID.test(publicId)) throw new HttpError(404, "Case not found.");
  const row = await db.prepare("SELECT * FROM mod_cases WHERE public_id = ? LIMIT 1").bind(publicId).first();
  if (!row) throw new HttpError(404, "Case not found.");
  return row;
}

function shapeEffect(row) {
  return {
    kind: row.kind,
    targetId: Number(row.target_id),
    field: row.target_field || null,
    reverted: row.reverted_at !== null && row.reverted_at !== undefined,
    skipped: row.revert_skipped_reason || null,
  };
}

export async function loadCase(db, publicId, { staff }) {
  const row = await caseRow(db, publicId);
  const [infractions, effects, appeal, events, user] = await Promise.all([
    db.prepare("SELECT * FROM mod_infractions WHERE case_id = ? ORDER BY id").bind(row.id).all(),
    db.prepare("SELECT * FROM mod_case_effects WHERE case_id = ? ORDER BY id").bind(row.id).all(),
    db.prepare("SELECT id, status, created_at, decided_at FROM appeals WHERE case_id = ? ORDER BY id DESC LIMIT 1").bind(row.id).first(),
    staff
      ? db.prepare(
        "SELECT e.action, e.actor_kind, e.reason, e.before_json, e.after_json, e.created_at, u.username " +
          "FROM mod_case_events e LEFT JOIN users u ON u.id = e.actor_id WHERE e.case_id = ? ORDER BY e.id",
      ).bind(row.id).all()
      : Promise.resolve({ results: [] }),
    db.prepare("SELECT id, username FROM users WHERE id = ?").bind(row.user_id).first(),
  ]);
  const shaped = {
    id: row.public_id,
    user: user ? { id: Number(user.id), username: user.username } : null,
    source: row.source,
    outcome: row.outcome,
    status: row.status,
    removedContent: Number(row.removed_content) === 1,
    expiresAt: iso(row.expires_at),
    moderatorNote: row.moderator_note,
    points: Number(row.points),
    acknowledgedAt: iso(row.acknowledged_at),
    createdAt: iso(row.created_at),
    overturnedAt: iso(row.overturned_at),
    infractions: (infractions.results || []).map((inf) => ({
      reason: inf.reason,
      severity: inf.severity,
      points: Number(inf.points),
      contentKind: inf.content_kind,
      contentId: num(inf.content_id),
      details: inf.details,
      snapshot: inf.content_snapshot,
    })),
    effects: (effects.results || []).map(shapeEffect),
    appeal: appeal ? { status: appeal.status, createdAt: iso(appeal.created_at), decidedAt: iso(appeal.decided_at) } : null,
  };
  if (staff) {
    shaped.staffNote = row.staff_note;
    shaped.suggestedHours = num(row.suggested_hours);
    shaped.overturnReason = row.overturn_reason;
    shaped.events = (events.results || []).map((ev) => ({
      action: ev.action,
      actor: ev.actor_kind === "automod" ? "AutoMod" : ev.username || null,
      actorKind: ev.actor_kind,
      reason: ev.reason,
      before: ev.before_json ? JSON.parse(ev.before_json) : null,
      after: ev.after_json ? JSON.parse(ev.after_json) : null,
      createdAt: iso(ev.created_at),
    }));
  } else {
    shaped.noticeSeen = row.notice_seen_at !== null && row.notice_seen_at !== undefined;
  }
  return shaped;
}

// Overturn = full undo of THIS case only. Used by staff overturn, an
// approved appeal, and the desk's Unban on a case-linked ban.
export async function overturnCase(env, publicId, { actorId, reason, viaAppeal = null, request = null }) {
  const db = env.FORUM_DB;
  const now = nowSeconds();
  const row = await caseRow(db, publicId);
  if (row.status === "overturned") throw new HttpError(409, "This case was already overturned.");
  const effects = (await db.prepare("SELECT * FROM mod_case_effects WHERE case_id = ? AND reverted_at IS NULL ORDER BY id")
    .bind(row.id).all()).results || [];
  const statements = [
    db.prepare(
      "UPDATE mod_cases SET status = 'overturned', overturned_at = ?, overturned_by = ?, overturn_reason = ? " +
        "WHERE id = ? AND status <> 'overturned'",
    ).bind(now, actorId, String(reason).slice(0, 500), row.id),
  ];
  const restoredPosts = [];
  const skipped = [];
  for (const effect of effects) {
    const effectId = Number(effect.id);
    const mark = (skip) => statements.push(db.prepare(
      "UPDATE mod_case_effects SET reverted_at = ?, revert_skipped_reason = ? WHERE id = ?",
    ).bind(now, skip, effectId));
    if (effect.kind === "ban") {
      statements.push(db.prepare(
        "UPDATE bans SET revoked_at = ?, revoked_by = ?, revocation_reason = ? WHERE id = ? AND revoked_at IS NULL",
      ).bind(now, actorId, ("Case overturned: " + reason).slice(0, 500), effect.target_id));
      mark(null);
    } else if (effect.kind === "ip_ban") {
      // Only this ban's rows; an IP another live ban covers keeps its own row.
      statements.push(db.prepare("DELETE FROM banned_ips WHERE ban_id = ?").bind(effect.target_id));
      mark(null);
    } else if (effect.kind === "remove_message") {
      mark("not_restorable");
      skipped.push({ kind: effect.kind, targetId: Number(effect.target_id), reason: "not_restorable" });
    } else if (effect.kind === "hide_post" || effect.kind === "hide_reply") {
      if (effect.hold_id !== null) statements.push(releaseHoldStatement(db, Number(effect.hold_id), actorId, "case overturned", now));
      const post = await db.prepare("SELECT id, edited_at, created_at, visibility FROM posts WHERE id = ?").bind(effect.target_id).first();
      const others = await db.prepare(
        "SELECT count(*) AS n FROM mod_holds WHERE target_kind IN ('post', 'reply') AND target_id = ? AND released_at IS NULL AND id <> ?",
      ).bind(effect.target_id, effect.hold_id ?? 0).first();
      if (!post || String(post.edited_at ?? post.created_at) !== effect.target_version || post.visibility !== "hidden") {
        mark("changed_since");
        skipped.push({ kind: effect.kind, targetId: Number(effect.target_id), reason: "changed_since" });
      } else if (Number(others?.n) > 0) {
        mark("held_by_other");
        skipped.push({ kind: effect.kind, targetId: Number(effect.target_id), reason: "held_by_other" });
      } else {
        if (effect.before_value === "public") {
          statements.push(restoreIfUnheldStatement(db, Number(effect.target_id)));
          restoredPosts.push(Number(effect.target_id));
        }
        mark(null);
      }
    } else if (effect.kind === "clear_profile_field") {
      if (effect.hold_id !== null) statements.push(releaseHoldStatement(db, Number(effect.hold_id), actorId, "case overturned", now));
      const field = effect.target_field;
      const others = await db.prepare(
        "SELECT count(*) AS n FROM mod_holds WHERE target_kind = 'profile_field' AND target_id = ? AND target_field = ? " +
          "AND released_at IS NULL AND id <> ?",
      ).bind(effect.target_id, field, effect.hold_id ?? 0).first();
      const current = field === "status"
        ? (await db.prepare("SELECT text AS value FROM user_status WHERE user_id = ?").bind(effect.target_id).first())?.value ?? ""
        : (await db.prepare(`SELECT ${field === "bio" ? "bio" : "approved_css"} AS value FROM users WHERE id = ?`)
          .bind(effect.target_id).first())?.value ?? "";
      if (current !== "") {
        mark("changed_since");
        skipped.push({ kind: effect.kind, targetId: Number(effect.target_id), reason: "changed_since" });
      } else if (Number(others?.n) > 0) {
        mark("held_by_other");
        skipped.push({ kind: effect.kind, targetId: Number(effect.target_id), reason: "held_by_other" });
      } else {
        if (field === "status") {
          statements.push(db.prepare(
            "INSERT OR REPLACE INTO user_status (user_id, text, emoji, expires_at, updated_at) VALUES (?, ?, '', NULL, ?)",
          ).bind(effect.target_id, effect.before_value ?? "", now));
        } else {
          statements.push(db.prepare(`UPDATE users SET ${field === "bio" ? "bio" : "approved_css"} = ? WHERE id = ?`)
            .bind(effect.before_value ?? "", effect.target_id));
        }
        mark(null);
      }
    }
  }
  statements.push(eventStatement(db, {
    publicId, actorId, actorKind: "staff", action: viaAppeal ? "appeal_approve" : "overturn", reason, now,
    before: { status: row.status, outcome: row.outcome },
    after: { status: "overturned", skipped },
  }));
  const label = skipped.some((item) => item.reason === "not_restorable")
    ? "Your moderation case was overturned. We can't bring back a deleted message, but it no longer counts against you."
    : "Your moderation case was overturned and no longer counts against you.";
  statements.push(notifyStatement(db, Number(row.user_id), label));
  const results = await db.batch(statements);
  if (Number(results[0]?.meta?.changes) !== 1) throw new HttpError(409, "This case was already overturned.");
  if (restoredPosts.length && request) syncSearchPosts(env, request, restoredPosts);
  return { skipped };
}

// Amend any active (or pending) case: outcome and/or ban length, reason required.
export async function amendCase(env, publicId, { actorId, outcome, hours, reason, confirm = false }) {
  const db = env.FORUM_DB;
  const now = nowSeconds();
  const row = await caseRow(db, publicId);
  if (row.status === "overturned") throw new HttpError(409, "An overturned case can't be changed.");
  if (confirm && row.status !== "pending_review") throw new HttpError(409, "This case isn't waiting for review.");
  if (!confirm && row.status !== "active") throw new HttpError(409, "Confirm this case before changing it.");
  const nextOutcome = outcome ?? row.outcome;
  if (!CASE_OUTCOMES.includes(nextOutcome)) throw new HttpError(400, "Choose removal, warning, ban or permanent ban.");
  if (nextOutcome === "removal" && Number(row.removed_content) !== 1) {
    throw new HttpError(400, "A removal needs removed content. Pick another outcome.");
  }
  let nextExpires = null;
  if (nextOutcome === "ban") {
    const lengthHours = hours ?? (confirm && row.suggested_hours ? Number(row.suggested_hours) : null);
    if (lengthHours === null) {
      if (row.outcome !== "ban") throw new HttpError(400, "Choose a ban length.");
      nextExpires = Number(row.expires_at);
    } else {
      nextExpires = Number(row.created_at) + readHours(lengthHours, MAX_BAN_HOURS) * 3600;
      if (nextExpires <= now) throw new HttpError(400, "That ban would already be over. Choose a longer one.");
    }
  }
  const wasBan = row.outcome === "ban" || row.outcome === "permanent_ban";
  const isBan = nextOutcome === "ban" || nextOutcome === "permanent_ban";
  const statements = [
    db.prepare(
      "UPDATE mod_cases SET outcome = ?, expires_at = ?, status = 'active', " +
        "acknowledged_at = CASE WHEN ? = 'warning' AND outcome <> 'warning' THEN NULL ELSE acknowledged_at END " +
        "WHERE id = ? AND status = ?",
    ).bind(nextOutcome, nextExpires, nextOutcome, row.id, row.status),
  ];
  const currentBan = row.ban_id === null ? null : await db.prepare(
    "SELECT id FROM bans WHERE id = ? AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > ?)",
  ).bind(row.ban_id, now).first();
  if (wasBan && !isBan && row.ban_id !== null) {
    statements.push(db.prepare(
      "UPDATE bans SET revoked_at = ?, revoked_by = ?, revocation_reason = 'Case amended' WHERE id = ? AND revoked_at IS NULL",
    ).bind(now, actorId, row.ban_id));
    statements.push(db.prepare("DELETE FROM banned_ips WHERE ban_id = ?").bind(row.ban_id));
    statements.push(db.prepare(
      "UPDATE mod_case_effects SET reverted_at = ? WHERE case_id = ? AND kind IN ('ban', 'ip_ban') AND reverted_at IS NULL",
    ).bind(now, row.id));
  } else if (isBan && currentBan) {
    statements.push(db.prepare("UPDATE bans SET expires_at = ? WHERE id = ?").bind(nextExpires, currentBan.id));
  } else if (isBan) {
    const other = await db.prepare(activeBanSql() + " LIMIT 1").bind(row.user_id, now).first();
    if (other) throw new HttpError(409, "This member is already banned.");
    const infractions = (await db.prepare("SELECT reason, details FROM mod_infractions WHERE case_id = ?").bind(row.id).all()).results || [];
    statements.push(...banStatements(db, {
      targetId: Number(row.user_id), publicId, actorId, expiresAt: nextExpires, now, ipBan: false,
      reason: banReason(row.source, infractions, row.moderator_note, publicId),
    }));
  }
  statements.push(eventStatement(db, {
    publicId, actorId, actorKind: "staff", action: confirm ? "confirm" : "amend", reason, now,
    before: { outcome: row.outcome, status: row.status, expiresAt: num(row.expires_at) },
    after: { outcome: nextOutcome, status: "active", expiresAt: nextExpires },
  }));
  if (nextOutcome === "warning" && row.outcome !== "warning") {
    statements.push(notifyStatement(db, Number(row.user_id), NOTICE_LABEL.warning));
  }
  const results = await db.batch(statements);
  if (Number(results[0]?.meta?.changes) !== 1) throw new HttpError(409, "This case changed while you were editing it.");
  return loadCase(db, publicId, { staff: true });
}

// ---- staff routes ----------------------------------------------------------

// The desk names a member by username; API callers may pass userId.
async function readTarget(db, body) {
  if (typeof body?.username === "string" && body.username.trim()) {
    const row = await db.prepare("SELECT id FROM users WHERE username = ? COLLATE NOCASE LIMIT 1")
      .bind(body.username.trim()).first();
    if (!row) throw new HttpError(404, "Member not found.");
    return Number(row.id);
  }
  const targetId = Number(body?.userId);
  if (!Number.isSafeInteger(targetId) || targetId < 1) throw new HttpError(404, "Member not found.");
  return targetId;
}

async function handleOpenRoute(request, env) {
  const session = await requireStaff(request, env);
  await assertNotBanned(env, session.user.id);
  await rateLimit(request, env, "write", String(session.user.id));
  const body = await readJson(request);
  const targetId = await readTarget(env.FORUM_DB, body);
  const outcome = body.outcome;
  if (!CASE_OUTCOMES.includes(outcome)) throw new HttpError(400, "Choose removal, warning, ban or permanent ban.");
  const infractions = readInfractions(body.infractions, env);
  const hours = outcome === "ban" ? readHours(body.hours, MAX_BAN_HOURS) : null;
  const moderatorNote = optionalNote(body.moderatorNote, "moderator note", env);
  const staffNote = optionalNote(body.staffNote, "staff note", env);
  const ipBan = body.ipBan === true;
  if (ipBan && session.user.role !== "owner") throw new HttpError(403, "Only the owner can do that.");
  // Off-ladder picks need one line of staff note.
  const now = nowSeconds();
  const points = (await activePoints(env.FORUM_DB, targetId, now)) + infractions.reduce((sum, inf) => sum + inf.points, 0);
  const suggestion = suggestOutcome(points);
  const matches = outcome === suggestion.outcome && (outcome !== "ban" || hours === suggestion.hours);
  if (!matches && outcome !== "removal" && !staffNote) {
    throw new HttpError(400, "You picked something other than the suggestion. Add a staff note saying why.");
  }
  const shaped = await openCase(env, request, {
    targetId, actor: { kind: "staff", id: session.user.id }, outcome, infractions, hours,
    moderatorNote, staffNote, ipBan, removeContent: body.removeContent === true,
  });
  return json({ case: shaped, suggestion }, 201);
}

async function handleListRoute(request, env, url) {
  await requireStaff(request, env, false);
  const status = url.searchParams.get("status") || "pending_review";
  if (!["active", "pending_review", "overturned"].includes(status)) throw new HttpError(400, "Choose a valid case status.");
  const rows = (await env.FORUM_DB.prepare(
    "SELECT c.public_id, c.outcome, c.status, c.source, c.points, c.expires_at, c.suggested_hours, c.created_at, u.id AS uid, u.username " +
      "FROM mod_cases c JOIN users u ON u.id = c.user_id WHERE c.status = ? ORDER BY c.created_at DESC LIMIT " + LIST_LIMIT,
  ).bind(status).all()).results || [];
  return json({
    cases: rows.map((row) => ({
      id: row.public_id,
      outcome: row.outcome,
      status: row.status,
      source: row.source,
      points: Number(row.points),
      expiresAt: iso(row.expires_at),
      suggestedHours: num(row.suggested_hours),
      createdAt: iso(row.created_at),
      user: { id: Number(row.uid), username: row.username },
    })),
  });
}

function readReason(body, label = "reason") {
  return requiredText(body?.reason, label, 500);
}

async function handleCaseRoute(request, env, path, method) {
  const match = path.match(CASE_ROUTE);
  if (!match) return null;
  const publicId = match[1];
  const action = match[2];
  const db = env.FORUM_DB;
  if (!action && method === "GET") {
    await requireStaff(request, env, false);
    return json({ case: await loadCase(db, publicId, { staff: true }) });
  }
  if (!action) throw new HttpError(405, "That method is not supported.");
  const expected = action === "notes" ? "PATCH" : "POST";
  if (method !== expected) throw new HttpError(405, "That method is not supported.");
  const session = await requireStaff(request, env);
  await assertNotBanned(env, session.user.id);
  await rateLimit(request, env, "write", String(session.user.id));
  const body = await readJson(request);
  const actorId = session.user.id;
  if (action === "notes") {
    const row = await caseRow(db, publicId);
    const moderatorNote = body.moderatorNote === undefined ? row.moderator_note : optionalNote(body.moderatorNote, "moderator note", env);
    const staffNote = body.staffNote === undefined ? row.staff_note : optionalNote(body.staffNote, "staff note", env);
    const now = nowSeconds();
    await db.batch([
      db.prepare("UPDATE mod_cases SET moderator_note = ?, staff_note = ? WHERE id = ?").bind(moderatorNote, staffNote, row.id),
      eventStatement(db, {
        publicId, actorId, actorKind: "staff", action: "notes", now,
        before: { moderatorNote: row.moderator_note, staffNote: row.staff_note },
        after: { moderatorNote, staffNote },
      }),
    ]);
    return json({ case: await loadCase(db, publicId, { staff: true }) });
  }
  if (action === "overturn") {
    const result = await overturnCase(env, publicId, { actorId, reason: readReason(body), request });
    return json({ case: await loadCase(db, publicId, { staff: true }), skipped: result.skipped });
  }
  const outcome = body.outcome === undefined ? undefined : body.outcome;
  const hours = body.hours === undefined || body.hours === null ? undefined : body.hours;
  const shaped = await amendCase(env, publicId, {
    actorId, outcome, hours, reason: readReason(body), confirm: action === "confirm",
  });
  return json({ case: shaped });
}

async function handleUserModerationRoute(request, env, path, method) {
  const match = path.match(USER_MOD_ROUTE);
  const byName = path === "/api/admin/moderation/member";
  if ((!match && !byName) || method !== "GET") return null;
  await requireStaff(request, env, false);
  const db = env.FORUM_DB;
  const userId = match ? Number(match[1]) : await readTarget(db, { username: new URL(request.url).searchParams.get("username") || "" });
  const user = await db.prepare("SELECT id, username, role FROM users WHERE id = ?").bind(userId).first();
  if (!user) throw new HttpError(404, "Member not found.");
  const now = nowSeconds();
  const [points, cases, archiveBans, archiveAutomod] = await Promise.all([
    activePoints(db, userId, now),
    db.prepare("SELECT public_id FROM mod_cases WHERE user_id = ? ORDER BY created_at DESC LIMIT 100").bind(userId).all(),
    db.prepare(
      "SELECT id, reason, created_at, expires_at, revoked_at, revocation_reason FROM bans WHERE user_id = ? AND case_id IS NULL " +
        "ORDER BY id DESC LIMIT 100",
    ).bind(userId).all(),
    db.prepare(
      "SELECT action, target_type, target_id, reason, ban_hours, created_at FROM automod_actions WHERE target_user_id = ? " +
        "ORDER BY id DESC LIMIT 100",
    ).bind(userId).all(),
  ]);
  const timeline = [];
  for (const row of cases.results || []) timeline.push(await loadCase(db, row.public_id, { staff: true }));
  return json({
    user: { id: Number(user.id), username: user.username, role: publicRole(user.role) },
    activePoints: points,
    ladder: LADDER.map(([min, outcome, hours]) => ({ min, outcome, hours })),
    cases: timeline,
    archive: {
      bans: (archiveBans.results || []).map((row) => ({
        id: Number(row.id), reason: row.reason, createdAt: iso(row.created_at), expiresAt: iso(row.expires_at),
        revokedAt: iso(row.revoked_at), revocationReason: row.revocation_reason,
      })),
      automod: (archiveAutomod.results || []).map((row) => ({
        action: row.action, type: row.target_type, targetId: Number(row.target_id), reason: row.reason,
        banHours: num(row.ban_hours), createdAt: iso(row.created_at),
      })),
    },
  });
}

async function handleEventsRoute(request, env) {
  await requireStaff(request, env, false);
  const rows = (await env.FORUM_DB.prepare(
    "SELECT e.action, e.actor_kind, e.reason, e.before_json, e.after_json, e.created_at, c.public_id, u.username AS actor, t.username AS target " +
      "FROM mod_case_events e LEFT JOIN mod_cases c ON c.id = e.case_id LEFT JOIN users u ON u.id = e.actor_id " +
      "LEFT JOIN users t ON t.id = c.user_id ORDER BY e.id DESC LIMIT " + EVENT_LIMIT,
  ).all()).results || [];
  return json({
    events: rows.map((row) => ({
      caseId: row.public_id,
      action: row.action,
      actor: row.actor_kind === "automod" ? "AutoMod" : row.actor || null,
      actorKind: row.actor_kind,
      target: row.target || null,
      reason: row.reason,
      before: row.before_json ? JSON.parse(row.before_json) : null,
      after: row.after_json ? JSON.parse(row.after_json) : null,
      createdAt: iso(row.created_at),
    })),
  });
}

// ---- member routes ---------------------------------------------------------

async function memberCases(db, userId) {
  const rows = (await db.prepare("SELECT public_id FROM mod_cases WHERE user_id = ? ORDER BY created_at DESC LIMIT 100")
    .bind(userId).all()).results || [];
  const cases = [];
  for (const row of rows) cases.push(await loadCase(db, row.public_id, { staff: false }));
  return cases;
}

async function memberCaseRow(db, publicId, userId) {
  const row = await caseRow(db, publicId);
  if (Number(row.user_id) !== Number(userId)) throw new HttpError(404, "Case not found.");
  return row;
}

async function handleMemberRoutes(request, env, path, method) {
  const db = env.FORUM_DB;
  if (path === "/api/me/cases" && method === "GET") {
    const session = await requireSignedInRead(request, env);
    const cases = await memberCases(db, session.user.id);
    const blockingWarning = cases.find((item) => item.outcome === "warning" && item.status === "active" && !item.acknowledgedAt) || null;
    const notices = cases.filter((item) => item.status === "active" && item.outcome === "removal" && !item.noticeSeen);
    return json({ cases, blockingWarning: blockingWarning ? blockingWarning.id : null, notices: notices.map((item) => item.id) });
  }
  const match = path.match(MEMBER_CASE_ROUTE);
  if (!match) return null;
  if (method !== "POST") throw new HttpError(405, "That method is not supported.");
  const session = await requireUser(request, env);
  await rateLimit(request, env, "write", String(session.user.id));
  const row = await memberCaseRow(db, match[1], session.user.id);
  const now = nowSeconds();
  const publicId = row.public_id;
  if (match[2] === "acknowledge") {
    if (row.outcome !== "warning" || row.status !== "active") throw new HttpError(409, "There's nothing to acknowledge on this case.");
    if (row.acknowledged_at === null || row.acknowledged_at === undefined) {
      await db.batch([
        db.prepare("UPDATE mod_cases SET acknowledged_at = ?, notice_seen_at = ? WHERE id = ? AND acknowledged_at IS NULL")
          .bind(now, now, row.id),
        eventStatement(db, { publicId, actorId: session.user.id, actorKind: "member", action: "acknowledge", now }),
      ]);
    }
    return json({ ok: true });
  }
  if (match[2] === "seen") {
    await db.prepare("UPDATE mod_cases SET notice_seen_at = ? WHERE id = ? AND notice_seen_at IS NULL").bind(now, row.id).run();
    return json({ ok: true });
  }
  // Signed-in appeal (warnings and removals; ban appeals use the ban screen).
  if (row.status !== "active") throw new HttpError(409, "Only an active case can be appealed.");
  const body = await readJson(request);
  const text = applyWordFilter(requiredText(body.body, "appeal", 1000), filterWords(env));
  const existing = await db.prepare("SELECT status FROM appeals WHERE user_id = ? AND case_id = ? LIMIT 1")
    .bind(session.user.id, row.id).first();
  if (existing) {
    throw new HttpError(409, existing.status === "pending"
      ? "An appeal for this case is already waiting for review."
      : "This case was already appealed and reviewed.");
  }
  await db.batch([
    db.prepare(
      "INSERT INTO appeals (user_id, action_id, ban_id, case_id, kind, body, status, created_at) VALUES (?, NULL, ?, ?, 'case', ?, 'pending', ?)",
    ).bind(session.user.id, row.ban_id, row.id, text, now),
    eventStatement(db, { publicId, actorId: session.user.id, actorKind: "member", action: "appeal", now }),
  ]);
  return json({ appeal: { status: "pending" } }, 201);
}

export async function handleCaseRoutes(request, env, url, path, method) {
  if (path === "/api/admin/cases") {
    if (method === "POST") return handleOpenRoute(request, env);
    if (method === "GET") return handleListRoute(request, env, url);
    throw new HttpError(405, "That method is not supported.");
  }
  if (path === "/api/admin/case-events" && method === "GET") return handleEventsRoute(request, env);
  return (await handleCaseRoute(request, env, path, method))
    ?? (await handleUserModerationRoute(request, env, path, method))
    ?? (await handleMemberRoutes(request, env, path, method));
}
