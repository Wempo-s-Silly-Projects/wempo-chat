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

import { handleAccountRoutes } from "./accounts.mjs";
import { handleDmRoutes, handleLobbyRoutes } from "./chat.mjs";
import { errorResponse, json } from "./core.mjs";
// Wempo Chat Worker entry: /api/* goes to the route modules, everything else
// is served from public/ by the ASSETS binding.

const ROUTES = [handleAccountRoutes, handleLobbyRoutes, handleDmRoutes];

export async function handleApi(request, env) {
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method;
  try {
    if (path === "/api/health" && method === "GET") {
      return json({ ok: true, product: "wempo-chat", build: env.COMMIT_SHA ?? "" });
    }
    for (const route of ROUTES) {
      const response = await route(request, env, url, path, method);
      if (response) return response;
    }
    return json({ error: "not_found", message: "nothing here" }, 404);
  } catch (error) {
    return errorResponse(error);
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) return handleApi(request, env);
    return env.ASSETS ? env.ASSETS.fetch(request) : new Response("Wempo Chat", { status: 200 });
  },
};
