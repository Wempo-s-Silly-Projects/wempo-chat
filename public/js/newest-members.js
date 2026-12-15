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

// Newest members (v5.35.0): the home page's short "Newest members" list. A pure
// DOM builder — the caller (routes/feed.js) does the fetch of
// /api/members/newest; nothing here touches storage or the network. Returns
// null for an empty list so the caller can leave the part out.
import { t } from "./i18n.js";

const make = (document, tag, className, text) => {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

export function createNewestMembers(document, members) {
  if (!Array.isArray(members) || !members.length) return null;
  const panel = make(document, "section", "newest-members");
  panel.append(make(document, "h3", "newest-members-title", t("newestMembers.title")));
  const list = make(document, "ul", "newest-members-list");
  for (const member of members) {
    const row = make(document, "li", "newest-member");
    const link = make(document, "a", "newest-member-link", "");
    link.href = "/users/" + encodeURIComponent(member.username);
    link.setAttribute("data-app-link", "");
    if (member.avatarUrl) {
      const avatar = make(document, "img", "avatar newest-member-avatar");
      avatar.src = member.avatarUrl;
      avatar.alt = "";
      link.append(avatar);
    }
    link.append(make(document, "span", "newest-member-name", member.username));
    row.append(link);
    list.append(row);
  }
  panel.append(list);
  return panel;
}
