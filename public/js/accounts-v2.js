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

// Accounts v2 (2026-12-15): the countdown banner for legacy accounts and the
// upgrade panel in Settings. The status shape comes from the server
// (api/core/accounts-v2.mjs): { version, deadline, deadlinePassed, limited },
// riding /api/session as user.accountsV2. Upgrading keeps the username,
// posts and profile; it stores a fresh password and flips the account to v2.
import { api } from "./api.js";
import { currentLocale, t } from "./i18n.js";

export const ACCOUNTS_V2_PANEL_ID = "accounts-v2";
export const ACCOUNTS_V2_BANNER_CLASS = "accounts-v2-banner";

// isLegacyAccount(status) -> true for an account that still needs to
// upgrade. A missing status (older worker, guest) is never nagged.
export function isLegacyAccount(status) {
  return Boolean(status) && Number(status.version) === 1;
}

// daysLeft(deadlineSeconds, nowMs) -> whole days until the deadline, rounded
// up (so the last afternoon still reads "1"), never below 0.
export function daysLeft(deadlineSeconds, nowMs = Date.now()) {
  const ms = Number(deadlineSeconds) * 1000 - Number(nowMs);
  if (!Number.isFinite(ms) || ms <= 0) return 0;
  return Math.ceil(ms / 86_400_000);
}

// deadlineDate(deadlineSeconds, locale) -> "February 1, 2027" in the reader's
// language, shown in US Eastern so every reader sees the same day.
export function deadlineDate(deadlineSeconds, locale = currentLocale()) {
  const date = new Date(Number(deadlineSeconds) * 1000 - 1000);
  try {
    return new Intl.DateTimeFormat(locale, { dateStyle: "long", timeZone: "America/New_York" }).format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

// bannerText(status, nowMs) -> the banner line, or "" when no banner shows.
export function bannerText(status, nowMs = Date.now()) {
  if (!isLegacyAccount(status)) return "";
  const days = daysLeft(status.deadline, nowMs);
  if (status.deadlinePassed || days === 0) return t("accountsV2.bannerLimited");
  return t("accountsV2.bannerCountdown", { date: deadlineDate(status.deadline), count: days });
}

// createAccountsV2Banner(doc, status, nowMs) -> the banner element, or null.
// The upgrade link is a same-origin path, so the SPA router takes it.
export function createAccountsV2Banner(doc, status, nowMs = Date.now()) {
  const text = bannerText(status, nowMs);
  if (!text) return null;
  const bar = doc.createElement("div");
  bar.className = ACCOUNTS_V2_BANNER_CLASS;
  bar.setAttribute("role", "status");
  const note = doc.createElement("span");
  note.textContent = text;
  const upgrade = doc.createElement("a");
  upgrade.className = "button button-primary";
  upgrade.href = "/?settings";
  upgrade.textContent = t("accountsV2.upgradeButton");
  const hide = doc.createElement("button");
  hide.type = "button";
  hide.className = "button button-secondary";
  hide.textContent = t("accountsV2.dismiss");
  hide.addEventListener("click", () => bar.remove());
  bar.append(note, upgrade, hide);
  return bar;
}

// showAccountsV2Banner(doc, status) — once per page load, at the top of the
// page (main is replaced on every route, so the banner can't live there).
export function showAccountsV2Banner(doc, status, nowMs = Date.now()) {
  if (doc.querySelector?.("." + ACCOUNTS_V2_BANNER_CLASS)) return null;
  const bar = createAccountsV2Banner(doc, status, nowMs);
  if (bar) doc.body.prepend(bar);
  return bar;
}

function passwordField(doc, id, name, label, autoComplete) {
  const wrapper = doc.createElement("div");
  wrapper.className = "form-field";
  const fieldLabel = doc.createElement("label");
  fieldLabel.htmlFor = id;
  fieldLabel.textContent = label;
  const input = doc.createElement("input");
  input.id = id;
  input.name = name;
  input.type = "password";
  input.required = true;
  input.autocomplete = autoComplete;
  input.maxLength = 128;
  if (name === "newPassword") input.minLength = 12;
  wrapper.append(fieldLabel, input);
  return wrapper;
}

// createAccountsV2Panel(doc, status, nowMs) -> the Settings panel: a done
// note for v2 accounts, the upgrade form for legacy ones.
export function createAccountsV2Panel(doc, status, nowMs = Date.now()) {
  const panel = doc.createElement("section");
  panel.className = "panel accounts-v2-panel";
  panel.id = ACCOUNTS_V2_PANEL_ID;
  const heading = doc.createElement("h2");
  heading.textContent = t("accountsV2.panelTitle");
  const note = doc.createElement("p");
  note.className = "muted";
  panel.append(heading, note);
  if (!isLegacyAccount(status)) {
    note.textContent = t("accountsV2.panelDone");
    return panel;
  }
  const late = status.deadlinePassed || daysLeft(status.deadline, nowMs) === 0;
  note.textContent = late
    ? t("accountsV2.panelNoteLate")
    : t("accountsV2.panelNote", { date: deadlineDate(status.deadline) });
  const form = doc.createElement("form");
  form.dataset.form = "accounts-v2-upgrade";
  const submit = doc.createElement("button");
  submit.type = "submit";
  submit.className = "button button-primary";
  submit.textContent = t("accountsV2.upgradeButton");
  form.append(
    passwordField(doc, "accounts-v2-current", "currentPassword", t("feed.currentPassword"), "current-password"),
    passwordField(doc, "accounts-v2-new", "newPassword", t("feed.newPassword"), "new-password"),
    submit,
  );
  panel.append(form);
  return panel;
}

// The form submit: on success the banner goes away and the caller re-renders
// so the panel flips to its done note.
export async function submitAccountsV2Upgrade(text, { rerender, setMessage, doc = globalThis.document } = {}) {
  const status = await api("/api/me/accounts-v2/upgrade", {
    method: "POST",
    body: { currentPassword: text("currentPassword"), newPassword: text("newPassword") },
  });
  doc?.querySelector?.("." + ACCOUNTS_V2_BANNER_CLASS)?.remove();
  if (rerender) await rerender();
  if (setMessage) setMessage(t("accountsV2.upgraded"));
  return status;
}
