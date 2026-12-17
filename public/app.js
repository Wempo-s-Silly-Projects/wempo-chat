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

// The whole Wempo Chat client: plain ES modules, no build step, no
// framework. Every bit of user text goes into the page with textContent,
// never innerHTML. All the words live in T so they're easy to translate later.

const T = {
  lobby: "lobby",
  dms: "direct messages",
  groups: "groups",
  newDm: "+ new",
  noDms: "no DMs yet",
  noGroups: "no groups yet",
  nobodyOnline: "nobody's here right now",
  send: "send",
  typeHere: "say something…",
  signIn: "sign in",
  signUp: "make an account",
  signOut: "sign out",
  ssoSignIn: "employee? sign in with Wempo Accounts",
  doorText: "you're reading along. sign in to chat :3",
  username: "username",
  password: "password",
  passwordHint: "12 characters or more",
  usernameHint: "3-32 letters, numbers or underscores",
  welcome: (name) => `hi ${name}!`,
  settings: "settings",
  admin: "admin",
  displayName: "display name",
  save: "save",
  saved: "saved!",
  invisible: "hide me from who's online",
  forumTitle: "Wempo's Forum",
  forumLinked: (name) => `linked to ${name} on the forum.`,
  forumNotLinked: "link your forum account and your old forum chats show up here as yours. totally optional.",
  forumLink: "link my forum account",
  forumUnlink: "unlink",
  blockedTitle: "people you've blocked",
  blockedNone: "nobody. nice.",
  block: "block",
  unblock: "unblock",
  messageThem: "message them",
  report: "report",
  reportTitle: "report this conversation",
  reportHint: "an admin will be able to read this conversation until the report is sorted. what's wrong?",
  reportSent: "reported. thanks for telling us.",
  people: "people",
  leave: "leave group",
  rename: "rename",
  groupName: "group name (optional)",
  groupPeople: "who's in? usernames, separated by spaces",
  createGroup: "make the group",
  newGroupTitle: "new group",
  newDmTitle: "new message",
  addPerson: "add",
  remove: "remove",
  unnamedGroup: "group chat",
  delete: "delete",
  older: "load older messages",
  emptyRoom: "nothing here yet. say hi :3",
  paused: "chat is paused to save requests. tap or press any key to catch up :3",
  fromForum: "from the forum",
  forumSomeone: "someone from the forum",
  owner: "owner",
  adminTag: "admin",
  pictureAlt: "a picture",
  sendPicture: "send a picture",
  reportsTitle: "open reports",
  reportsNone: "no open reports. peace and quiet.",
  reportBy: (who, a, b) => `${who ?? "someone"} reported the conversation between ${a ?? "?"} and ${b ?? "?"}`,
  readIt: "read it",
  resolve: "mark as sorted",
  accountsTitle: "switch an account off or on",
  switchOff: "switch off",
  switchOn: "switch back on",
  makeAdmin: "make admin",
  removeAdmin: "remove admin",
  done: "done!",
  broke: "something broke on our side, try again in a bit",
  linkResult: {
    ok: "linked! your old forum chats are yours now.",
    taken: "that forum account is already linked to another Wempo Chat account.",
    expired: "that link attempt timed out. try again?",
    failed: "couldn't link that forum account. try again?",
    signed_out: "sign in to Wempo Chat first, then link.",
    off: "forum linking isn't set up here yet.",
    forum_signed_out: "you're not signed in on Wempo's Forum. sign in there, then come back and link again.",
    forum_refused: "the forum said no for that account (banned, or it still needs Accounts v2).",
  },
};

const $ = (id) => document.getElementById(id);

// h("button", { class: "x", onclick }, "text", childNode): the only way
// nodes get made here. Strings become text nodes.
function h(tag, props = {}, ...kids) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === false || value === null || value === undefined) continue;
    if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
    else if (key in node && key !== "list") node[key] = value;
    else node.setAttribute(key, value === true ? "" : value);
  }
  node.append(...kids.flat().filter((kid) => kid !== null && kid !== undefined && kid !== false));
  return node;
}

async function api(path, { method = "GET", body, raw } = {}) {
  const init = { method, headers: {}, credentials: "same-origin" };
  if (raw) {
    init.body = raw;
    init.headers["content-type"] = raw.type || "application/octet-stream";
  } else if (method !== "GET") {
    init.body = JSON.stringify(body ?? {});
    init.headers["content-type"] = "application/json";
  }
  const response = await fetch(path, init);
  let data = null;
  try {
    data = await response.json();
  } catch { /* not JSON: handled below */ }
  if (!response.ok) {
    const error = new Error(data?.message ?? T.broke);
    error.code = data?.error;
    error.status = response.status;
    throw error;
  }
  return data;
}

let toastTimer = 0;
function toast(text) {
  const node = $("toast");
  node.textContent = text;
  node.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { node.hidden = true; }, 4000);
}

// Runs an action and shows its error as a toast instead of dying quietly.
async function attempt(action) {
  try {
    return await action();
  } catch (error) {
    toast(error.message || T.broke);
    return undefined;
  }
}

// ---- state ----

const state = {
  me: null,
  forumLink: null,
  features: {},
  view: { kind: "lobby" },
  messages: new Map(),
  rendered: "",
  threads: [],
  groups: [],
  online: [],
  invisible: false,
  markedRead: 0,
  newestSeen: 0,
};

const isStaff = () => state.me?.role === "admin" || state.me?.role === "owner";
const personName = (person) => (person.legacy ? person.forumUsername ?? T.forumSomeone : person.displayName);
const viewPath = (view = state.view) => (view.kind === "lobby" ? "/api/lobby" : `/api/${view.kind === "dm" ? "dms" : "groups"}/${view.id}`);
const messagesPath = (view = state.view) => (view.kind === "lobby" ? "/api/lobby" : `${viewPath(view)}/messages`);

// ---- dialogs ----

function openDialog(...content) {
  $("dialog-body").replaceChildren(...content.flat().filter(Boolean));
  if (!$("dialog").open) $("dialog").showModal();
}

const closeDialog = () => $("dialog").close();

function field(label, props) {
  return h("label", {}, label, h("input", { required: true, autocomplete: "off", ...props }));
}

// A form whose submit runs `action(values)`; errors show inside the dialog.
function form(fields, submitText, action) {
  const error = h("p", { class: "error", role: "alert" });
  const node = h("form", {
    onsubmit: async (event) => {
      event.preventDefault();
      error.textContent = "";
      try {
        await action(Object.fromEntries(new FormData(node)));
      } catch (problem) {
        error.textContent = problem.message || T.broke;
      }
    },
  }, fields, error, h("button", { type: "submit" }, submitText));
  return node;
}

// ---- signing in ----

function signDialog(mode) {
  const signingUp = mode === "signup";
  openDialog(
    h("h2", {}, signingUp ? T.signUp : T.signIn),
    form([
      field(T.username, { name: "username", minLength: 3, maxLength: 32, pattern: "[a-zA-Z0-9_]+", title: T.usernameHint, autocomplete: "username" }),
      field(T.password, { name: "password", type: "password", minLength: signingUp ? 12 : 1, maxLength: 128, placeholder: signingUp ? T.passwordHint : "", autocomplete: signingUp ? "new-password" : "current-password" }),
    ], signingUp ? T.signUp : T.signIn, async (values) => {
      const { account } = await api(signingUp ? "/api/signup" : "/api/login", { method: "POST", body: values });
      closeDialog();
      toast(T.welcome(account.displayName));
      await start();
    }),
    h("button", { class: "link", type: "button", onclick: () => signDialog(signingUp ? "signin" : "signup") }, signingUp ? T.signIn : T.signUp),
    state.features.sso ? h("a", { href: state.features.sso }, T.ssoSignIn) : null,
  );
}

async function signOut() {
  await attempt(() => api("/api/logout", { method: "POST" }));
  closeDialog();
  state.view = { kind: "lobby" };
  await start();
}

// ---- header ----

function renderWho() {
  const who = $("who");
  if (!state.me) {
    who.replaceChildren(
      h("button", { type: "button", class: "primary", onclick: () => signDialog("signin") }, T.signIn),
      h("button", { type: "button", onclick: () => signDialog("signup") }, T.signUp),
    );
    return;
  }
  who.replaceChildren(...[
    isStaff() ? h("button", { type: "button", onclick: adminDialog }, T.admin) : null,
    h("button", { type: "button", onclick: settingsDialog }, state.me.displayName),
  ].filter(Boolean));
}

// ---- sidebar ----

function roomButton(view, name, unread) {
  const current = state.view.kind === view.kind && state.view.id === view.id;
  return h("li", {}, h("button", { type: "button", class: "room", "aria-current": current ? "true" : null, onclick: () => openView(view) },
    h("span", { class: "name" }, name),
    unread ? h("span", { class: "badge" }, String(unread)) : null));
}

const groupTitle = (group) => group.name || T.unnamedGroup;

function renderSide() {
  const rooms = [roomButton({ kind: "lobby" }, `# ${T.lobby}`)];
  if (state.me) {
    rooms.push(h("li", { class: "label" }, T.dms, h("button", { type: "button", onclick: newDmDialog }, T.newDm)));
    if (!state.threads.length) rooms.push(h("li", { class: "empty" }, T.noDms));
    for (const thread of state.threads) rooms.push(roomButton({ kind: "dm", id: thread.id, title: personName(thread.with), other: thread.with }, personName(thread.with), thread.unread));
    rooms.push(h("li", { class: "label" }, T.groups, h("button", { type: "button", onclick: newGroupDialog }, T.newDm)));
    if (!state.groups.length) rooms.push(h("li", { class: "empty" }, T.noGroups));
    for (const group of state.groups) rooms.push(roomButton({ kind: "group", id: group.id, title: groupTitle(group) }, groupTitle(group), group.unread));
  }
  $("rooms").replaceChildren(...rooms);
  $("online").replaceChildren(...(state.online.length
    ? state.online.map((person) => h("li", {}, h("button", { type: "button", class: "room", onclick: () => personDialog(person) },
      h("span", { class: "dot" }), h("span", { class: "name" }, personName(person)), roleTag(person))))
    : [h("li", { class: "empty" }, T.nobodyOnline)]));
}

async function refreshSide() {
  try {
    if (state.me) {
      const [beat, dms, groups] = await Promise.all([
        api("/api/presence", { method: "POST" }), api("/api/dms"), api("/api/groups"),
      ]);
      state.online = beat.online;
      state.invisible = beat.invisible;
      state.threads = dms.threads;
      state.groups = groups.groups;
    } else {
      state.online = (await api("/api/presence")).online;
    }
  } catch (error) {
    if (error.status === 401 && state.me) return start();
  }
  renderSide();
  return undefined;
}

// ---- messages ----

function roleTag(person) {
  if (person.role === "owner") return h("span", { class: "tag staff" }, T.owner);
  if (person.role === "admin") return h("span", { class: "tag staff" }, T.adminTag);
  if (person.legacy) return h("span", { class: "tag" }, T.fromForum);
  return null;
}

const timeFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

function reactionButton(message, value, emoji) {
  const mine = message.reactions.mine === value;
  return h("button", {
    type: "button", "aria-pressed": String(mine), "aria-label": value,
    onclick: () => attempt(async () => {
      await api(`/api/dms/messages/${message.id}/reaction`, mine ? { method: "DELETE" } : { method: "PUT", body: { value } });
      await poll();
    }),
  }, `${emoji} ${message.reactions[value] || ""}`.trim());
}

function messageNode(message) {
  const author = message.author;
  const name = author.legacy
    ? h("span", { class: "author" }, personName(author))
    : h("button", { type: "button", class: "link author", onclick: () => personDialog(author) }, personName(author));
  const body = message.image
    ? h("a", { href: message.image, target: "_blank", rel: "noopener" }, h("img", { src: message.image, alt: T.pictureAlt, loading: "lazy" }))
    : message.body;
  const tools = [];
  if (message.reactions && state.me) tools.push(reactionButton(message, "like", "👍"), reactionButton(message, "dislike", "👎"));
  if (state.view.kind === "lobby" && state.me && (message.mine || isStaff())) {
    tools.push(h("button", {
      type: "button", class: "danger",
      onclick: () => attempt(async () => {
        await api(`/api/lobby/${message.id}`, { method: "DELETE" });
        await poll();
      }),
    }, T.delete));
  }
  return h("li", { class: message.mine ? "msg mine" : "msg" },
    h("div", { class: "meta" }, name, roleTag(author), h("time", { dateTime: message.createdAt }, timeFormat.format(new Date(message.createdAt)))),
    h("div", { class: "bubble" }, body),
    tools.length ? h("div", { class: "tools" }, tools) : null);
}

function renderMessages({ stick = false } = {}) {
  const list = $("messages");
  const all = [...state.messages.values()].sort((a, b) => a.id - b.id);
  const snapshot = JSON.stringify([state.view, all, state.me?.id]);
  if (snapshot === state.rendered) return;
  state.rendered = snapshot;
  const nearBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 80;
  const nodes = all.map(messageNode);
  if (all.length >= 50) nodes.unshift(h("li", { class: "older" }, h("button", { type: "button", onclick: loadOlder }, T.older)));
  if (!all.length) nodes.push(h("li", { class: "hint" }, T.emptyRoom));
  list.replaceChildren(...nodes);
  if (stick || nearBottom) list.scrollTop = list.scrollHeight;
}

// Every poll refetches the newest page and folds it in: new messages show
// up, deleted ones drop out, and reaction counts stay fresh.
async function poll() {
  const view = state.view;
  let page;
  try {
    page = (await api(messagesPath(view))).messages;
  } catch (error) {
    if (state.view === view && view.kind !== "lobby" && (error.status === 404 || error.status === 401)) await openView({ kind: "lobby" });
    return;
  }
  if (state.view !== view) return;
  const firstId = page[0]?.id ?? 0;
  const fresh = new Set(page.map((message) => message.id));
  for (const id of state.messages.keys()) if (id >= firstId && !fresh.has(id)) state.messages.delete(id);
  for (const message of page) state.messages.set(message.id, message);
  renderMessages();
  const newest = page.at(-1)?.id ?? 0;
  if (newest > state.newestSeen) {
    if (state.newestSeen) lastActivity = Date.now();
    state.newestSeen = newest;
  }
  if (view.kind !== "lobby" && newest > state.markedRead && !document.hidden) {
    state.markedRead = newest;
    await attempt(() => api(`${viewPath(view)}/read`, { method: "POST", body: { lastId: newest } }));
    const row = (view.kind === "dm" ? state.threads : state.groups).find((item) => item.id === view.id);
    if (row?.unread) {
      row.unread = 0;
      renderSide();
    }
  }
}

async function loadOlder() {
  const oldest = Math.min(...state.messages.keys());
  const list = $("messages");
  const before = list.scrollHeight;
  const page = await attempt(() => api(`${messagesPath()}?before=${oldest}`));
  if (!page) return;
  for (const message of page.messages) state.messages.set(message.id, message);
  renderMessages();
  list.scrollTop = list.scrollHeight - before;
  if (!page.messages.length) list.querySelector(".older")?.remove();
}

function renderRoomHead() {
  const view = state.view;
  $("room-title").textContent = view.kind === "lobby" ? `# ${T.lobby}` : view.title;
  const actions = [];
  if (view.kind === "dm") {
    actions.push(h("button", { type: "button", onclick: reportDialog }, T.report));
    if (view.other && !view.other.legacy) actions.push(h("button", { type: "button", onclick: () => personDialog(view.other) }, T.people));
  }
  if (view.kind === "group") actions.push(h("button", { type: "button", onclick: groupDialog }, T.people));
  $("room-actions").replaceChildren(...actions);
  $("composer").hidden = !state.me;
  $("attach").hidden = view.kind === "lobby";
  $("text").maxLength = view.kind === "lobby" ? 500 : 1000;
  $("text").placeholder = T.typeHere;
  const door = $("door");
  door.hidden = Boolean(state.me);
  if (!state.me) {
    door.replaceChildren(h("span", {}, T.doorText),
      h("button", { type: "button", class: "primary", onclick: () => signDialog("signin") }, T.signIn),
      h("button", { type: "button", onclick: () => signDialog("signup") }, T.signUp));
  }
}

async function openView(view) {
  state.view = view;
  state.messages = new Map();
  state.rendered = "";
  state.markedRead = 0;
  state.newestSeen = 0;
  location.hash = view.kind === "lobby" ? "" : `${view.kind}-${view.id}`;
  $("side").classList.remove("open");
  renderRoomHead();
  renderSide();
  $("messages").replaceChildren();
  await poll();
  $("messages").scrollTop = $("messages").scrollHeight;
  if (state.me) $("text").focus();
}

// ---- sending ----

async function send(event) {
  event.preventDefault();
  const input = $("text");
  const body = input.value.trim();
  if (!body) return;
  const sent = await attempt(() => api(messagesPath(), { method: "POST", body: { body } }));
  if (!sent) return;
  input.value = "";
  input.style.height = "";
  await poll();
  $("messages").scrollTop = $("messages").scrollHeight;
}

async function sendPicture(event) {
  const file = event.target.files[0];
  event.target.value = "";
  if (!file) return;
  const sent = await attempt(() => api(`${viewPath()}/images`, { method: "POST", raw: file }));
  if (!sent) return;
  await poll();
  $("messages").scrollTop = $("messages").scrollHeight;
}

// ---- people ----

async function openDm(username) {
  const { threadId } = await api("/api/dms", { method: "POST", body: { username } });
  closeDialog();
  await refreshSide();
  const thread = state.threads.find((item) => item.id === threadId);
  await openView({ kind: "dm", id: threadId, title: thread ? personName(thread.with) : username, other: thread?.with });
}

function newDmDialog() {
  openDialog(h("h2", {}, T.newDmTitle), form([field(T.username, { name: "username", maxLength: 32 })], T.messageThem,
    (values) => openDm(values.username.trim())));
}

async function personDialog(person) {
  const content = [h("h2", {}, personName(person)), h("p", { class: "soft" }, `@${person.username}`, " ", roleTag(person))];
  if (state.me && person.id !== state.me.id) {
    const blocked = (await attempt(() => api("/api/blocks")))?.blocked ?? [];
    const isBlocked = blocked.includes(person.username);
    const row = h("div", { class: "row" });
    if (!isBlocked) row.append(h("button", { type: "button", class: "primary", onclick: () => attempt(() => openDm(person.username)) }, T.messageThem));
    row.append(h("button", {
      type: "button", class: isBlocked ? "" : "danger",
      onclick: () => attempt(async () => {
        await api("/api/blocks", { method: isBlocked ? "DELETE" : "POST", body: { username: person.username } });
        toast(T.done);
        closeDialog();
        await refreshSide();
        await poll();
      }),
    }, isBlocked ? T.unblock : T.block));
    content.push(row);
    const canSwitch = state.me.role === "owner" ? person.role !== "owner" : (state.me.role === "admin" && person.role === "member");
    if (canSwitch) {
      const adminRow = h("div", { class: "row" },
        h("button", { type: "button", class: "danger", onclick: () => switchAccount(person.username, { disabled: true }) }, T.switchOff));
      if (state.me.role === "owner") {
        adminRow.append(h("button", { type: "button", onclick: () => switchAccount(person.username, { role: person.role === "admin" ? "member" : "admin" }) },
          person.role === "admin" ? T.removeAdmin : T.makeAdmin));
      }
      content.push(adminRow);
    }
  }
  openDialog(content);
}

async function switchAccount(username, change) {
  const result = await attempt(() => api("/api/admin/accounts", { method: "POST", body: { username, ...change } }));
  if (!result) return;
  toast(T.done);
  closeDialog();
  await refreshSide();
  await poll();
}

function reportDialog() {
  const threadId = state.view.id;
  openDialog(h("h2", {}, T.reportTitle), h("p", { class: "soft" }, T.reportHint),
    form([h("textarea", { name: "reason", required: true, maxLength: 500, rows: 3, "aria-label": T.reportTitle })], T.report, async (values) => {
      await api(`/api/dms/${threadId}/report`, { method: "POST", body: values });
      closeDialog();
      toast(T.reportSent);
    }));
}

// ---- groups ----

function newGroupDialog() {
  openDialog(h("h2", {}, T.newGroupTitle), form([
    field(T.groupName, { name: "name", maxLength: 60, required: false }),
    field(T.groupPeople, { name: "usernames" }),
  ], T.createGroup, async (values) => {
    const usernames = values.usernames.split(/[\s,]+/).map((name) => name.replace(/^@/, "")).filter(Boolean);
    const { groupId } = await api("/api/groups", { method: "POST", body: { name: values.name, usernames } });
    closeDialog();
    await refreshSide();
    await openView({ kind: "group", id: groupId, title: values.name.trim() || T.unnamedGroup });
  }));
}

async function groupDialog() {
  const id = state.view.id;
  const loaded = await attempt(() => api(`/api/groups/${id}`));
  if (!loaded) return;
  const { group } = loaded;
  const again = async () => {
    await refreshSide();
    await groupDialog();
  };
  const members = group.members.map((person) => h("div", { class: "row" },
    h("span", { class: "grow" }, personName(person), " ", roleTag(person)),
    group.canManage && !person.legacy && person.id !== state.me.id
      ? h("button", { type: "button", class: "danger", onclick: () => attempt(async () => {
        await api(`/api/groups/${id}/members/${person.username}`, { method: "DELETE" });
        await again();
      }) }, T.remove)
      : null));
  const content = [h("h2", {}, groupTitle(group)), h("div", { class: "list" }, members)];
  if (group.canManage) {
    content.push(
      form([field(T.username, { name: "username", maxLength: 32 })], T.addPerson, async (values) => {
        await api(`/api/groups/${id}/members`, { method: "POST", body: { username: values.username.trim() } });
        await again();
      }),
      form([field(T.groupName, { name: "name", maxLength: 60, required: false, value: group.name })], T.rename, async (values) => {
        const { name } = await api(`/api/groups/${id}`, { method: "PATCH", body: values });
        state.view = { ...state.view, title: name || T.unnamedGroup };
        renderRoomHead();
        await again();
      }),
    );
  }
  content.push(h("button", {
    type: "button", class: "danger",
    onclick: () => attempt(async () => {
      await api(`/api/groups/${id}/leave`, { method: "POST" });
      closeDialog();
      await refreshSide();
      await openView({ kind: "lobby" });
    }),
  }, T.leave));
  openDialog(content);
}

// ---- settings ----

async function settingsDialog() {
  const blocked = (await attempt(() => api("/api/blocks")))?.blocked ?? [];
  const forum = [];
  if (state.forumLink) {
    forum.push(h("h3", {}, T.forumTitle), h("div", { class: "row" },
      h("span", { class: "grow soft" }, T.forumLinked(state.forumLink.username)),
      h("button", { type: "button", onclick: () => attempt(async () => {
        await api("/api/link/forum", { method: "DELETE" });
        await start();
        await settingsDialog();
      }) }, T.forumUnlink)));
  } else if (state.features.forumLink) {
    forum.push(h("h3", {}, T.forumTitle), h("p", { class: "soft" }, T.forumNotLinked),
      h("button", { type: "button", onclick: () => attempt(async () => {
        location.href = (await api("/api/link/forum", { method: "POST" })).url;
      }) }, T.forumLink));
  }
  openDialog(
    h("h2", {}, T.settings),
    h("p", { class: "soft" }, `@${state.me.username}`),
    form([field(T.displayName, { name: "displayName", maxLength: 64, value: state.me.displayName })], T.save, async (values) => {
      state.me = (await api("/api/me", { method: "PATCH", body: values })).account;
      renderWho();
      toast(T.saved);
    }),
    h("label", { class: "check" }, h("input", {
      type: "checkbox", checked: state.invisible,
      onchange: (event) => attempt(async () => {
        await api("/api/presence", { method: "POST", body: { invisible: event.target.checked } });
        await refreshSide();
      }),
    }), T.invisible),
    forum,
    h("h3", {}, T.blockedTitle),
    blocked.length
      ? h("div", { class: "list" }, blocked.map((username) => h("div", { class: "row" }, h("span", { class: "grow" }, `@${username}`),
        h("button", { type: "button", onclick: () => attempt(async () => {
          await api("/api/blocks", { method: "DELETE", body: { username } });
          await settingsDialog();
        }) }, T.unblock))))
      : h("p", { class: "soft" }, T.blockedNone),
    h("button", { type: "button", onclick: signOut }, T.signOut),
  );
}

// ---- admin ----

async function adminDialog() {
  const loaded = await attempt(() => api("/api/admin/reports"));
  if (!loaded) return;
  const cards = loaded.reports.map((report) => {
    const transcript = h("div", { class: "list" });
    return h("div", { class: "card" },
      h("p", {}, T.reportBy(report.reporter, report.between[0], report.between[1])),
      h("p", { class: "soft" }, report.reason),
      h("div", { class: "row" },
        h("button", { type: "button", onclick: () => attempt(async () => {
          const { messages } = await api(`/api/admin/reports/${report.id}/messages`);
          transcript.replaceChildren(...messages.map((message) => h("p", {},
            h("strong", {}, `${personName(message.author)}: `),
            message.image ? h("a", { href: message.image, target: "_blank", rel: "noopener" }, T.pictureAlt) : message.body)));
        }) }, T.readIt),
        h("button", { type: "button", class: "primary", onclick: () => attempt(async () => {
          await api(`/api/admin/reports/${report.id}/resolve`, { method: "POST" });
          await adminDialog();
        }) }, T.resolve)),
      transcript);
  });
  const account = (disabled) => async () => {
    const username = $("admin-username").value.trim();
    if (username) await switchAccount(username, { disabled });
  };
  openDialog(
    h("h2", {}, T.admin),
    h("h3", {}, T.reportsTitle),
    cards.length ? h("div", { class: "list" }, cards) : h("p", { class: "soft" }, T.reportsNone),
    h("h3", {}, T.accountsTitle),
    h("div", { class: "row" },
      h("input", { id: "admin-username", class: "grow", maxLength: 32, placeholder: T.username, "aria-label": T.username }),
      h("button", { type: "button", class: "danger", onclick: account(true) }, T.switchOff),
      h("button", { type: "button", onclick: account(false) }, T.switchOn)),
  );
}

// ---- boot ----

function viewFromHash() {
  const match = /^#(dm|group)-(\d+)$/.exec(location.hash);
  if (!match || !state.me) return { kind: "lobby" };
  const id = Number(match[2]);
  if (match[1] === "dm") {
    const thread = state.threads.find((item) => item.id === id);
    return thread ? { kind: "dm", id, title: personName(thread.with), other: thread.with } : { kind: "lobby" };
  }
  const group = state.groups.find((item) => item.id === id);
  return group ? { kind: "group", id, title: groupTitle(group) } : { kind: "lobby" };
}

// Things other sites send people back with: ?wt=<Wempo Accounts ticket> and
// ?link=<how the forum link went>. Both are used once and wiped from the URL.
async function handleReturn() {
  const params = new URLSearchParams(location.search);
  const ticket = params.get("wt");
  const link = params.get("link");
  if (!ticket && !link) return;
  history.replaceState(null, "", location.pathname + location.hash);
  if (ticket && /^[0-9a-fA-F]{64}$/.test(ticket)) {
    const signedIn = await attempt(() => api("/api/sso/redeem", { method: "POST", body: { wt: ticket } }));
    if (signedIn) toast(T.welcome(signedIn.account.displayName));
  }
  if (link) toast(T.linkResult[link] ?? T.linkResult.failed);
}

async function start() {
  const me = await api("/api/me");
  state.me = me.account;
  state.forumLink = me.forumLink;
  state.features = me.features;
  renderWho();
  await refreshSide();
  await openView(viewFromHash());
}

// ---- polling pace ----
// The free plan gives the whole Cloudflare account (forum included) 100k
// Worker requests a day, and every poll is one (a sidebar refresh is three).
// A tab polling flat out costs ~1,800 an hour, so: poll fast only while
// someone's actually chatting, ease off as it goes quiet, stop after a long
// quiet spell until they're back. Hidden tabs never poll.
const POLL_PACE = [[60_000, 4000], [120_000, 10_000], [180_000, 20_000], [300_000, 40_000], [600_000, 60_000]];
const SIDE_MIN_MS = 12_000;
// Under PRESENCE_WINDOW_SECONDS (180 s) with room to spare, so an open,
// quiet tab stays in Who's Online until the pause.
const SIDE_MAX_MS = 90_000;

// How long to wait before the next poll after quietMs without activity, or
// null once it's been quiet long enough to stop.
function pollDelay(quietMs) {
  for (const [under, delay] of POLL_PACE) if (quietMs < under) return delay;
  return null;
}

// ±10% on the slower steps so quiet tabs don't all poll in lockstep.
function jitter(delay, random = Math.random) {
  return delay < 10_000 ? delay : Math.round(delay * (0.9 + random() * 0.2));
}

// The sidebar rides along with polls, roughly every third one.
function sideDue(sinceSideMs, delay) {
  return sinceSideMs >= Math.min(SIDE_MAX_MS, Math.max(SIDE_MIN_MS, delay * 3));
}

let lastActivity = Date.now();
let lastSide = Date.now();
let pollTimer = 0;
let napping = false;
let lastCatchUp = 0;
const CATCH_UP_GAP_MS = 2000;

function setNapping(on) {
  napping = on;
  $("paused").textContent = T.paused;
  $("paused").hidden = !on;
}

function schedulePoll() {
  clearTimeout(pollTimer);
  if (document.hidden) return;
  const delay = pollDelay(Date.now() - lastActivity);
  if (delay === null) {
    setNapping(true);
    return;
  }
  pollTimer = setTimeout(async () => {
    try {
      await poll();
      if (sideDue(Date.now() - lastSide, delay)) {
        lastSide = Date.now();
        await refreshSide();
      }
    } finally {
      schedulePoll();
    }
  }, jitter(delay));
}

function catchUp() {
  setNapping(false);
  // Flicking between tabs shouldn't fire a burst of refreshes.
  if (Date.now() - lastCatchUp < CATCH_UP_GAP_MS) {
    schedulePoll();
    return;
  }
  lastCatchUp = Date.now();
  lastSide = Date.now();
  poll();
  refreshSide();
  schedulePoll();
}

function noteActivity() {
  lastActivity = Date.now();
  if (napping) catchUp();
}

for (const type of ["pointerdown", "keydown", "focus"]) window.addEventListener(type, noteActivity, { passive: true });
document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    clearTimeout(pollTimer);
    return;
  }
  lastActivity = Date.now();
  catchUp();
});

$("composer").addEventListener("submit", send);
$("file").addEventListener("change", sendPicture);
$("text").addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    $("composer").requestSubmit();
  }
});
$("text").addEventListener("input", (event) => {
  event.target.style.height = "";
  event.target.style.height = `${event.target.scrollHeight + 2}px`;
});
$("menu").addEventListener("click", () => $("side").classList.toggle("open"));

await handleReturn();
await attempt(start);
schedulePoll();
