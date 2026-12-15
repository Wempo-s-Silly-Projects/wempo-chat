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

// v4.0 plan 4 Task 8: the moderation desk — the /admin route and its fourteen
// payloads, the desk section builders that live inside app.js's renderAdmin
// (hidden posts queue, rules editor, CSS queue), and the
// desk submits (resolve, ban/unban, role changes, avatar/attachment
// moderation, member search). Bodies moved verbatim out of app.js; bare
// renderRoute calls inside moved bodies re-read the boot state
// (state.renderRoute). The queue/form section builders moved to the desk/
// modules in plan 6 (spec step 6): appeals, bans, chat-log, media,
// reports — imported below.
import { api } from "../api.js";
import { addHeading, element, main, setMessage } from "../dom.js";
import { addText } from "../forms.js";
import { state } from "../state.js";
import { currentLocale, t, tn } from "../i18n.js";
import { createAppealQueue } from "../desk/appeals.js";
import {
  createActiveBanList,
  createMemberSearch,
  renderMemberSearchResults,
} from "../desk/bans.js";
import { createAutoModLog } from "../desk/automod.js";
import { createMemberPeek } from "../desk/member-tools.js";
import { createMemberNotes, memberNotesPath } from "../desk/staff-tools.js";
import { adminTagPath, createTagManager } from "../tags.js";
import { createFilterEditor } from "../desk/filter.js";
import { createBrandingEditor, submitBrandingSave } from "../desk/branding.js";
import { createFoolsSwitch, isOwner, submitFoolsSave } from "../desk/saturday-fools.js";
import {
  buildChatLog,
  buildMedia,
  buildReports,
  buildSiteHealth,
  deskRedirectPath,
  loadChatLog,
  loadMedia,
  loadReports,
  loadSiteHealth,
} from "../desk/merged-sections.js";
import { createModulesPanel } from "../desk/modules.js";
import { createCasesPanel, createReleaseHoldsForm } from "../desk/cases.js";
import { createStaffPickLog } from "../desk/staff-picks.js";
import { threadLockPath } from "../thread-lock.js";
import { focusPageHeading } from "../focus-utils.js";

// The desk (v4.2 redesign): /admin is a section-routed panel — a sidebar rail
// of dedicated pages (each loading exactly one desk payload) plus a dashboard
// overview that counts every queue and shows what actually needs staff eyes.
// The old single page stacked all fourteen payloads fetch-at-once; sections
// keep the same endpoint surface, just one fetch per visit. v5.92 merged
// related tabs (desk/merged-sections.js): Reports, Media, Chat & DM log, and
// Visits inside Site health; the old slugs redirect there.
const DESK_SECTIONS = [
  { slug: "dashboard", labelKey: "admin.section.dashboard" },
  { slug: "reports", labelKey: "admin.section.allReports" },
  { slug: "appeals", labelKey: "admin.section.appeals" },
  { slug: "cases", labelKey: "admin.section.cases" },
  { slug: "media", labelKey: "admin.section.media" },
  { slug: "css", labelKey: "admin.section.css" },
  { slug: "hidden", labelKey: "admin.section.hidden" },
  { slug: "bans", labelKey: "admin.section.bans" },
  { slug: "chat-log", labelKey: "admin.section.chatDmLog" },
  { slug: "automod", labelKey: "admin.section.automod" },
  { slug: "staff-picks", labelKey: "admin.section.staffPicks" },
  { slug: "tags", labelKey: "admin.section.tags" },
  { slug: "rules", labelKey: "admin.section.rules" },
  { slug: "filter", labelKey: "admin.section.filter" },
  { slug: "branding", labelKey: "admin.section.branding" },
  { slug: "site-health", labelKey: "admin.section.siteHealth" },
  // Owner only (docs/modules.md): whole features on or off for this forum.
  { slug: "modules", labelKey: "admin.section.modules", ownerOnly: true },
];

// The rail and the routes an owner (stored 'admin') or an admin may open.
const sectionAllowed = (section, user) => !section.ownerOnly || user.role === "owner";

// slug → { lede, load(view), build() }. Every build() appends the section's
// body to `main` after the shell; each loads only what it renders.
const DESK_BUILDERS = {
  // v5.92: post, profile and DM reports behind one type filter (?view=).
  "reports": {
    ledeKey: "admin.lede.allReports",
    load: (view) => loadReports(view, api),
    build: (data, user) => buildReports(data, document, user),
  },
  // Moderation v4: open, confirm, amend and overturn cases; the mod log.
  "cases": {
    ledeKey: "admin.lede.cases",
    load: async () => {
      const [pending, events] = await Promise.all([
        api("/api/admin/cases?status=pending_review"),
        api("/api/admin/case-events"),
      ]);
      return { pending: pending.cases, events: events.events };
    },
    build: (data, user) => createCasesPanel(data, document, api, user),
  },
  "appeals": {
    ledeKey: "admin.lede.appeals",
    load: () => api("/api/admin/appeals"),
    build: (data) => createAppealQueue(data.appeals, document),
  },
  // v5.92: images, avatars and GIFs as parts of one page.
  "media": {
    ledeKey: "admin.lede.media",
    load: () => loadMedia(api),
    build: (data) => buildMedia(data, document),
  },
  "css": {
    ledeKey: "admin.lede.css",
    load: () => api("/api/admin/css"),
    build: (data) => createCssQueue(data.cssSubmissions, document),
  },
  "hidden": {
    ledeKey: "admin.lede.hidden",
    load: () => api("/api/admin/hidden"),
    build: (data) => createHiddenPostsQueue(data.hidden, document),
  },
  "bans": {
    ledeKey: "admin.lede.bans",
    load: () => api("/api/admin/bans"),
    build: (data) => [
      createActiveBanList(data.bans, document),
      createMemberSearch(document),
    ],
  },
  // v5.92: the lobby log and the DM log behind a Lobby / DMs switch; the DM
  // log is fetched only on its own view (?view=dms).
  "chat-log": {
    ledeKey: "admin.lede.chatDmLog",
    load: (view) => loadChatLog(view, api),
    build: (data) => buildChatLog(data, document),
  },
  "automod": {
    ledeKey: "admin.lede.automod",
    load: () => api("/api/admin/automod"),
    build: (data) => createAutoModLog(data.actions, document),
  },
  // v5.35: the staff-pick mod log (every pick and unpick).
  "staff-picks": {
    ledeKey: "admin.lede.staffPicks",
    load: () => api("/api/admin/staff-picks"),
    build: (data) => createStaffPickLog(data.log, document),
  },
  // v5.44: thread tags — create and delete (the thread page applies them).
  "tags": {
    ledeKey: "admin.lede.tags",
    load: () => api("/api/tags"),
    build: (data) => createTagManager(document, data.tags),
  },
  "rules": {
    ledeKey: "admin.lede.rules",
    load: () => api("/api/rules"),
    build: (data) => createRulesEditor(data.rules),
  },
  "filter": {
    ledeKey: "admin.lede.filter",
    load: () => api("/api/admin/filter"),
    build: (data) => createFilterEditor(data, document),
  },
  "branding": {
    ledeKey: "admin.lede.branding",
    load: () => api("/api/branding"),
    // v5.86: plus the owner-only Saturday Fools off switch.
    build: (data, user) => [createBrandingEditor(data, document), isOwner(user) ? createFoolsSwitch(document) : null],
  },
  // Anonymous Core Web Vitals: p75 per page type, then (v5.92) the
  // aggregate-only Visits counts as a part (both staff-only on the server too).
  "site-health": {
    ledeKey: "admin.lede.siteHealth",
    load: () => loadSiteHealth(api),
    build: (data) => buildSiteHealth(data, document),
  },
  "modules": {
    ledeKey: "admin.lede.modules",
    load: () => api("/api/admin/modules"),
    build: (data) => createModulesPanel(data, document),
  },
};

async function renderAdminRoute(route, context, version) {
  // v5.92: an old desk tab's URL lands on its merged home (history replaced).
  const redirect = deskRedirectPath(route.section);
  if (redirect) {
    state.router.navigate(redirect, { replace: true });
    return;
  }
  const user = context.session.user;
  const staff = Boolean(user && (user.role === "owner" || user.role === "admin"));
  if (!staff) {
    addHeading(main, t("admin.staffOnlyTitle"), 1);
    addText(document, main, "p", t("admin.staffOnly"), "muted");
    return;
  }
  const requested = DESK_SECTIONS.find((s) => s.slug === route.section);
  const slug = DESK_BUILDERS[route.section] && sectionAllowed(requested, user) ? route.section : "dashboard";
  const content = renderAdminShell(user, slug);
  if (slug !== "dashboard") {
    const section = DESK_BUILDERS[slug];
    const data = await section.load(route.view);
    if (version !== state.renderVersion) return;
    addHeading(content, t(DESK_SECTIONS.find((s) => s.slug === slug).labelKey), 1);
    addText(document, content, "p", t(section.ledeKey), "page-lede");
    const body = section.build(data, user);
    for (const node of Array.isArray(body) ? body : [body]) {
      node && content.append(node);
    }
    return;
  }
  // Dashboard: count every work queue and surface what actually needs eyes —
  // status cards first, then the queue tiles.
  const [reports, appeals, attachments, avatars, gifs, css, profileReports, hidden, dmReports] = await Promise.all([
    api("/api/admin/reports"),
    api("/api/admin/appeals"),
    api("/api/admin/attachments"),
    api("/api/admin/avatars"),
    api("/api/admin/gifs"),
    api("/api/admin/css"),
    api("/api/admin/profile-reports"),
    api("/api/admin/hidden"),
    api("/api/admin/dm-reports"),
  ]);
  if (version !== state.renderVersion) return;
  addHeading(content, t("admin.section.dashboard"), 1);
  addText(document, content, "p",
    t("admin.overviewLede"), "page-lede");
  // v5.92: a merged tab's tile counts every queue it holds.
  const counts = {
    "reports": reports.reports.length + profileReports.profileReports.length + dmReports.dmReports.length,
    "appeals": appeals.appeals.filter((a) => a.status === "pending").length,
    "media": attachments.attachments.length + avatars.avatars.length + gifs.gifs.length,
    "css": css.cssSubmissions.length,
    "hidden": hidden.hidden.length,
  };
  content.append(createDashboardBoard(
    DESK_SECTIONS
      .filter((s) => s.slug !== "dashboard" && DESK_BUILDERS[s.slug] && sectionAllowed(s, user))
      .map((s) => ({ slug: s.slug, label: t(s.labelKey), count: counts[s.slug] })),
    document,
  ));
}

// The desk shell: sidebar rail + content column; the column is returned so
// each section renders INTO it (headings included).
function renderAdminShell(user, activeSlug) {
  const shell = document.createElement("div");
  shell.className = "desk-shell";
  const nav = document.createElement("nav");
  nav.className = "desk-nav";
  nav.setAttribute("aria-label", t("admin.navLabel"));
  const name = document.createElement("p");
  name.className = "desk-signin";
  name.textContent = t("admin.signedInAs", { username: user.username });
  nav.append(name);
  const list = document.createElement("ul");
  list.className = "desk-nav-list";
  for (const section of DESK_SECTIONS.filter((s) => sectionAllowed(s, user))) {
    const item = document.createElement("li");
    const link = document.createElement("a");
    link.className = "desk-nav-link" + (section.slug === activeSlug ? " desk-nav-active" : "");
    link.href = section.slug === "dashboard" ? "/admin" : "/admin/" + section.slug;
    link.setAttribute("data-app-link", "");
    if (section.slug === activeSlug) link.setAttribute("aria-current", "page");
    link.textContent = t(section.labelKey);
    item.append(link);
    list.append(item);
  }
  nav.append(list);
  const content = document.createElement("div");
  content.className = "desk-content";
  shell.append(nav, content);
  main.append(shell);
  return content;
}

function createDashboardBoard(tiles, document) {
  const board = document.createElement("div");
  const tilesHost = document.createElement("div");
  tilesHost.className = "desk-tiles";
  for (const tile of tiles) {
    if (tile.count === null || tile.count === undefined) continue;
    const link = document.createElement("a");
    link.className = "desk-tile" + (tile.count > 0 ? " desk-tile-waiting" : "");
    link.href = "/admin/" + tile.slug;
    link.setAttribute("data-app-link", "");
    const count = document.createElement("span");
    count.className = "desk-tile-count";
    count.textContent = String(tile.count);
    const label = document.createElement("span");
    label.className = "desk-tile-label";
    label.textContent = tile.label;
    link.append(count, label);
    tilesHost.append(link);
  }
  board.append(tilesHost);
  return board;
}

// Hidden-post card head: author — ban reason or "hidden post" — expiry.
function hiddenHeadText(item) {
  const vars = {
    author: item.author.username,
    reason: item.banReason,
    when: item.banExpiresAt ? new Date(item.banExpiresAt).toLocaleString(currentLocale()) : "",
  };
  if (item.autoModReason && !item.banReason) {
    return t("admin.hiddenByAutoMod", { author: item.author.username, reason: item.autoModReason });
  }
  if (item.banReason) {
    return item.banExpiresAt ? t("admin.hiddenBanUntil", vars) : t("admin.hiddenBanPermanent", vars);
  }
  return item.banExpiresAt ? t("admin.hiddenPostUntil", vars) : t("admin.hiddenPostPermanent", vars);
}

function createHiddenPostsQueue(items, document) {
  const container = element("div", "hidden-posts-queue");
  if (!items.length) {
    addText(document, container, "p", t("admin.nothingHidden"), "empty-state");
    return container;
  }
  for (const item of items) {
    const card = element("div", "hidden-post-item");
    const head = element("p", "hidden-post-head",
      hiddenHeadText(item));
    const body = element("p", "hidden-post-body");
    body.textContent = item.body;
    const when = element("p", "hidden-post-when", new Date(item.createdAt).toLocaleString(currentLocale()));
    const link = element("a", "button button-quiet", item.threadId === item.id ? t("admin.openPost") : t("admin.openThread"));
    link.href = "/posts/" + item.threadId;
    link.setAttribute("data-app-link", "");
    card.append(head, body, when, link);
    // Wave 2026-11-21-9: moderator-hidden posts can be restored in place
    // (banned-author rows return on unban; staged uploads publish themselves).
    if (item.visibility === "hidden" && !item.staged) {
      const restore = element("button", "button", t("admin.restore"));
      restore.type = "button";
      restore.dataset.action = "post-restore";
      restore.dataset.postId = String(item.id);
      card.append(restore);
    }
    container.append(card);
  }
  return container;
}

function createRulesEditor(rulesData) {
  const container = element("div", "rules-editor");
  const label = element("p", "accent-picker-label", t("admin.rulesLabel"));
  const textarea = element("textarea", "css-editor-input");
  textarea.id = "rules-input";
  textarea.rows = 10;
  textarea.maxLength = 1000000;
  textarea.value = typeof rulesData.rules === "string" ? rulesData.rules : "";
  const save = element("button", "button", t("admin.saveRules"));
  save.type = "button";
  save.dataset.action = "save-forum-rules";
  container.append(label, textarea, save);
  return container;
}

function createCssQueue(submissions, document) {
  const container = element("div", "css-queue");
  if (!submissions.length) {
    addText(document, container, "p", t("admin.noCss"), "empty-state");
    return container;
  }
  for (const submission of submissions) {
    const item = element("div", "css-queue-item");
    const head = element("p", "css-queue-head", t("admin.cssHead", { username: submission.username, bytes: submission.bytes }));
    const preview = element("pre", "css-queue-preview");
    preview.textContent = submission.css;
    const approve = element("button", "button", t("admin.approve"));
    approve.type = "button";
    approve.dataset.action = "css-approve";
    approve.dataset.userId = String(submission.userId);
    approve.dataset.version = String(submission.version || "");
    const reject = element("button", "button button-quiet", t("admin.reject"));
    reject.type = "button";
    reject.dataset.action = "css-reject";
    reject.dataset.userId = String(submission.userId);
    reject.dataset.version = String(submission.version || "");
    item.append(head, preview, approve, reject);
    container.append(item);
  }
  return container;
}

// Member search (v3.1): fetch and render into the section's results node.
async function submitMemberSearch(form, text) {
  const data = await api("/api/admin/users/search?q=" + encodeURIComponent(text("q").trim()));
  const results = form.parentElement?.querySelector("[data-member-search-results]");
  results?.replaceChildren(renderMemberSearchResults(data.members, document));
}

async function submitReportResolution(form) {
  await api("/api/admin/reports/" + form.dataset.reportId + "/resolve", {
    method: "POST",
    body: { action: form.dataset.action },
  });
  await state.renderRoute({ name: "admin" });
  setMessage(t("admin.msg.reportUpdated"));
}

// Hide a spam run (wave 2026-11-21-9): destructive, so it confirms first;
// every hidden post can be restored from the Hidden posts page.
async function submitHideRecent(form, text) {
  const count = Number(text("count"));
  if (!window.confirm(tn("desk.hideRecent.confirm", count, { username: form.dataset.username }))) return;
  const data = await api("/api/admin/users/" + form.dataset.userId + "/hide-recent", {
    method: "POST",
    body: { count },
  });
  await state.renderRoute(state.activeRoute);
  focusPageHeading(main);
  setMessage(tn("admin.msg.hidRecent", data.hidden));
}

async function submitBanForm(form, text) {
  // Timed bans (v3.0.2): the optional duration select carries hours; 0 or
  // absent = permanent. Hours become an absolute epoch-seconds expiresAt —
  // the server re-validates the window (a minute to a year out).
  const durationSelect = form.querySelector("select[name=\"duration\"]");
  const hours = Number(durationSelect && durationSelect.value) || 0;
  const body = { reason: text("reason") };
  if (hours > 0) body.expiresAt = Math.floor(Date.now() / 1000) + hours * 3600;
  // IP bans (v3.1): the opt-in checkbox rides the same request.
  if (text("ipBan") === "on") body.ipBan = true;
  await api("/api/admin/users/" + form.dataset.userId + "/bans", {
    method: "POST",
    body,
  });
  await state.renderRoute({ name: "admin" });
  setMessage(hours > 0
    ? t("admin.msg.bannedTimed")
    : t("admin.msg.banned"));
}

async function submitUnbanForm(form, text) {
  await api("/api/admin/users/" + form.dataset.userId + "/bans", {
    method: "DELETE",
    body: { reason: text("reason") },
  });
  await state.renderRoute({ name: "admin" });
  setMessage(t("admin.msg.unbanned"));
}

async function submitRoleChange(form, action, text) {
  const reason = text("reason").trim();
  await api("/api/admin/users/" + form.dataset.userId + "/" + action, {
    method: "POST",
    body: reason ? { reason } : {},
  });
  // Role-change forms live on the moderation desk and on member profiles;
  // re-rendering the current route refreshes whichever surface is showing.
  await state.renderRoute(state.activeRoute);
  setMessage(action === "promote"
    ? t("admin.msg.promoted")
    : t("admin.msg.demoted"));
}

async function submitAvatarModeration(form, action) {
  await api("/api/admin/avatars/" + form.dataset.userId + "/" + action, {
    method: "POST",
    // pendingVersion (CAS): the server approves only the exact upload the
    // queue showed; a 409 means the member replaced it — rerender re-fetches.
    body: form.dataset.pendingVersion ? { pendingVersion: form.dataset.pendingVersion } : {},
  });
  await state.renderRoute({ name: "admin" });
  setMessage(action === "approve" ? t("admin.msg.avatarApproved") : t("admin.msg.avatarRejected"));
}

// Attachment rows are per-post ids, not replaceable profile pairs, and an
// unknown/stale id 404s (never "already handled") — same rerender-and-report
// flow as the avatar desk above.
async function submitAttachmentModeration(form, action) {
  await api("/api/admin/attachments/" + form.dataset.attachmentId + "/" + action, {
    method: "POST",
  });
  await state.renderRoute({ name: "admin" });
  setMessage(action === "approve" ? t("admin.msg.imageApproved") : t("admin.msg.imageRejected"));
}
export const FORM_HANDLERS = {
  "admin-resolve": (form) => submitReportResolution(form),
  "admin-ban": (form, text) => submitBanForm(form, text),
  "admin-unban": (form, text) => submitUnbanForm(form, text),
  "admin-promote": (form, text) => submitRoleChange(form, "promote", text),
  "admin-demote": (form, text) => submitRoleChange(form, "demote", text),
  "admin-avatar-approve": (form) => submitAvatarModeration(form, "approve"),
  "admin-avatar-reject": (form) => submitAvatarModeration(form, "reject"),
  "admin-attachment-approve": (form) => submitAttachmentModeration(form, "approve"),
  "admin-attachment-reject": (form) => submitAttachmentModeration(form, "reject"),
  "admin-member-search": (form, text) => submitMemberSearch(form, text),
  "admin-hide-recent": (form, text) => submitHideRecent(form, text),
  "member-note-add": (form, text) => submitMemberNote(form, text),
  "tag-create": async (form, text) => {
    await api(adminTagPath(), { method: "POST", body: { slug: text("slug").trim(), label: text("label") } });
    await state.renderRoute(state.activeRoute);
    setMessage(t("tags.created"));
  },
  "filter-save": async (form, text) => submitFilterSave(form, text),
  "filter-bulk-add": async (form, text) => submitFilterBulkAdd(form, text),
  "branding-save": async (form, text) => {
    await submitBrandingSave(text);
    setMessage(t("admin.msg.brandingSaved"));
  },
  "saturday-fools-save": async (form, text, values) => {
    await submitFoolsSave(values);
    setMessage(t("admin.msg.foolsSaved"));
  },
};

// Filter store (v4.3): the desk's two writes. Save replaces the whole list
// (an empty list turns the filter off deliberately); bulk add appends and
// dedupes server-side, and the report counts both directions.
async function submitFilterSave(form, text) {
  await api("/api/admin/filter", { method: "PUT", body: { words: text("words") } });
  await state.renderRoute(state.activeRoute);
  setMessage(t("admin.msg.filterSaved"));
}

async function submitFilterBulkAdd(form, text) {
  const data = await api("/api/admin/filter/entries", {
    method: "POST",
    body: { entries: text("entries") },
  });
  await state.renderRoute(state.activeRoute);
  setMessage(
    tn("admin.msg.filterAdded", data.added) +
    (data.skipped ? tn("admin.msg.filterSkipped", data.skipped) : "."),
  );
}

// Recent-activity peek (wave 2026-11-21-9): loads once into the card's region,
// then the toggle only shows/hides it.
async function toggleMemberPeek(button) {
  const region = document.getElementById(button.getAttribute("aria-controls"));
  if (!region) return;
  const opening = button.getAttribute("aria-expanded") !== "true";
  if (opening && !region.childElementCount) {
    const [data, notes] = await Promise.all([
      api("/api/admin/users/" + encodeURIComponent(button.dataset.userId) + "/recent-posts"),
      api(memberNotesPath(button.dataset.userId)),
    ]);
    region.replaceChildren(createMemberPeek(document, data),
      createMemberNotes(document, notes.member.id, notes.member.username, notes.notes));
  }
  region.hidden = !opening;
  button.setAttribute("aria-expanded", String(opening));
  button.textContent = t(opening ? "desk.peek.hide" : "desk.peek.show");
}

// Staff notes (v5.43): re-read the member's notes into the same section.
async function refreshMemberNotes(node) {
  const section = node.closest(".member-notes");
  if (!section) return;
  const data = await api(memberNotesPath(section.dataset.memberId));
  section.replaceWith(createMemberNotes(document, data.member.id, data.member.username, data.notes));
}

async function submitMemberNote(form, text) {
  await api(memberNotesPath(form.dataset.memberId), { method: "POST", body: { body: text("body") } });
  await refreshMemberNotes(form);
  setMessage(t("desk.notes.added"));
}

// Report claiming (v5.43): claim or release, then re-render the queue.
async function changeReportClaim(button, method) {
  await api("/api/admin/reports/" + encodeURIComponent(button.dataset.reportId) + "/claim", { method });
  await state.renderRoute(state.activeRoute);
  setMessage(t(method === "POST" ? "desk.claim.claimed" : "desk.claim.released"));
}

export const ACTIONS = {
    "member-peek": (button) => toggleMemberPeek(button),
    "report-claim": (button) => changeReportClaim(button, "POST"),
    "report-release": (button) => changeReportClaim(button, "DELETE"),
    "tag-delete": async (button) => {
      await api(adminTagPath(button.dataset.tagId), { method: "DELETE" });
      await state.renderRoute(state.activeRoute);
      setMessage(t("tags.deleted"));
    },
    "member-note-delete": async (button) => {
      await api(memberNotesPath(button.dataset.memberId, button.dataset.noteId), { method: "DELETE" });
      await refreshMemberNotes(button);
      setMessage(t("desk.notes.deleted"));
    },
    "post-restore": async (button) => {
      const ids = [Number(button.dataset.postId)];
      const restored = async (data) => {
        await state.renderRoute(state.activeRoute);
        focusPageHeading(main);
        setMessage(tn("admin.msg.restored", data.restored));
      };
      try {
        await restored(await api("/api/admin/posts/unhide", { method: "POST", body: { ids } }));
      } catch (error) {
        // Moderation v4: someone else still holds it. Offer their holds.
        if (!Array.isArray(error?.stillHeld) || button.parentNode?.querySelector(".release-holds")) throw error;
        button.after(createReleaseHoldsForm(document, error.stillHeld, async ({ release, reason }) => {
          await restored(await api("/api/admin/posts/unhide", { method: "POST", body: { ids, release, reason } }));
        }));
        setMessage(error.message, true);
      }
    },
    // Pinned (C5): the mod desk's pin/unpin — POST to the admin route and
    // re-render; the payload's pinnedAt decides which control each card shows.
    "thread-pin": async (button) => {
      await api("/api/admin/threads/" + button.dataset.postId + "/pin", { method: "POST" });
      await state.renderRoute(state.activeRoute);
      setMessage(t("admin.msg.threadPinned"));
    },
    "thread-unpin": async (button) => {
      await api("/api/admin/threads/" + button.dataset.postId + "/unpin", { method: "POST" });
      await state.renderRoute(state.activeRoute);
      setMessage(t("admin.msg.threadUnpinned"));
    },
    // Thread lock (v5.51): the staff menu's Lock asks for an optional,
    // staff-only reason (Cancel aborts); Unlock removes the lock. Re-render so
    // the note, the composer and the label follow.
    "thread-lock": async (button) => {
      const reason = window.prompt(t("threadLock.reasonPrompt"), "");
      if (reason === null) return;
      await api(threadLockPath(button.dataset.postId), { method: "PUT", body: { reason } });
      await state.renderRoute(state.activeRoute);
      setMessage(t("threadLock.locked"));
    },
    "thread-unlock": async (button) => {
      await api(threadLockPath(button.dataset.postId), { method: "DELETE" });
      await state.renderRoute(state.activeRoute);
      setMessage(t("threadLock.unlocked"));
    },
    // Staff pick of the week (v5.35): the thread's staff menu — POST makes it
    // the pick, DELETE removes it; re-render so the label and the gallery follow.
    "staff-pick": async (button) => {
      await api("/api/admin/threads/" + button.dataset.postId + "/staff-pick", { method: "POST" });
      await state.renderRoute(state.activeRoute);
      setMessage(t("staffPick.picked"));
    },
    "staff-unpick": async (button) => {
      await api("/api/admin/threads/" + button.dataset.postId + "/staff-pick", { method: "DELETE" });
      await state.renderRoute(state.activeRoute);
      setMessage(t("staffPick.unpicked"));
    },
    "gif-approve": async (button) => {
      await api("/api/admin/gifs/" + encodeURIComponent(button.dataset.gifId) + "/approve", { method: "POST" });
      await state.renderRoute(state.activeRoute);
      setMessage(t("admin.msg.gifApproved"));
    },
    "gif-reject": async (button) => {
      await api("/api/admin/gifs/" + encodeURIComponent(button.dataset.gifId) + "/reject", { method: "POST" });
      await state.renderRoute(state.activeRoute);
      setMessage(t("admin.msg.gifRejected"));
    },
    "resolve-profile-report": async (button) => {
      await api("/api/admin/profile-reports/" + encodeURIComponent(button.dataset.reportId) + "/resolve", { method: "POST" });
      button.closest(".report-queue-item")?.remove();
      setMessage(t("admin.msg.reportResolved"));
    },
    "resolve-dm-report": async (button) => {
      await api("/api/admin/dm-reports/" + encodeURIComponent(button.dataset.reportId) + "/resolve", { method: "POST" });
      button.closest(".report-queue-item")?.remove();
      setMessage(t("admin.msg.reportResolved"));
    },
    "css-approve": async (button) => {
      const version = encodeURIComponent(button.dataset.version || "");
      await api("/api/admin/css/" + encodeURIComponent(button.dataset.userId) + "/approve?version=" + version, { method: "POST" });
      await state.renderRoute(state.activeRoute);
      setMessage(t("admin.msg.cssApproved"));
    },
    "css-reject": async (button) => {
      const version = encodeURIComponent(button.dataset.version || "");
      await api("/api/admin/css/" + encodeURIComponent(button.dataset.userId) + "/reject?version=" + version, { method: "POST" });
      await state.renderRoute(state.activeRoute);
      setMessage(t("admin.msg.cssRejected"));
    },
    // The desk's chat/DM log cleanup buttons (the site's chat page and DM
    // panel retired — the logs and their in-place deletes
    // stay). Both rows carry the id on chatMessageId; the routes differ.
    "chat-delete": async (button) => {
      await api("/api/chat/" + encodeURIComponent(button.dataset.chatMessageId), { method: "DELETE" });
      button.closest("[data-chat-message-id]")?.remove();
      setMessage(t("admin.msg.chatDeleted"));
    },
    "dm-delete": async (button) => {
      await api("/api/dm-messages/" + encodeURIComponent(button.dataset.chatMessageId), { method: "DELETE" });
      button.closest("[data-dm-message-id]")?.remove();
      setMessage(t("admin.msg.dmDeleted"));
    },
};

export { renderAdminRoute };
