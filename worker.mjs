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

import { HttpError, json, secureResponse, securityHeaders, unconditional } from "./api/core/http.mjs";
import { CAPTCHA_MODES, STATIC_HTML_PAGES } from "./constants.mjs";
import { dispatch, errorReply } from "./api/vendor/http.mjs";
import { codedErrorReply } from "./api/core/error-codes.mjs";
import { handleAuthRoutes } from "./api/session.mjs";
import { handlePostRoutes } from "./api/posts.mjs";
import { handleProfileRoutes } from "./api/profiles.mjs";
import { handleModerationRoutes } from "./api/moderation.mjs";
import { handleNotificationsRoutes } from "./api/notifications.mjs";
import { handleSubscriptionsRoutes } from "./api/subscriptions.mjs";
import { handleThreadMuteRoutes } from "./api/thread-mutes.mjs";
import { handlePrivateNoteRoutes } from "./api/private-notes.mjs";
import { handleSavedSearchRoutes } from "./api/saved-searches.mjs";
import { handleThreadSummaryRoutes } from "./api/thread-summaries.mjs";
import { handleThreadLockRoutes } from "./api/thread-locks.mjs";
import { handleAltchaRoutes } from "./api/altcha.mjs";
import { handlePasskeyRoutes } from "./api/passkeys.mjs";
import { captchaMeta, captchaMode } from "./api/core/captcha.mjs";
import { anubisApiGate, anubisGate, anubisProxy } from "./api/core/anubis-gate.mjs";
import { handlePollRoutes } from "./api/polls.mjs";
import { handleBookmarkRoutes } from "./api/bookmarks.mjs";
import { handleArchiveRoutes } from "./api/archive.mjs";
import { handleGifRoutes } from "./api/gifs.mjs";
import { handleLeaderboardRoutes } from "./api/leaderboard.mjs";
import { handleRulesRoutes } from "./api/rules.mjs";
import { handleAttachmentRoutes } from "./api/attachments.mjs";
import { handleAppealRoutes } from "./api/appeals.mjs";
import { handleWallRoutes } from "./api/wall.mjs";
import { handleModLogRoutes } from "./api/modlogs.mjs";
import { handleBlockRoutes } from "./api/blocks.mjs";
import { handleTotpRoutes } from "./api/twofa.mjs";
import { handleAccountSecurityRoutes } from "./api/account-security.mjs";
import { handleAccountsRoutes } from "./api/accounts.mjs";
import { handleAccountsV2Routes } from "./api/accounts-v2.mjs";
import { ensureFilterWords, handleFilterAdminRoutes } from "./api/filterstore.mjs";
import { handleChatRoutes } from "./api/chat.mjs";
import { handleDmGroupRoutes } from "./api/dm-groups.mjs";
import { handleConversationSearchRoutes } from "./api/conversation-search.mjs";
import { handleDmImageRoutes } from "./api/dm-images.mjs";
import { handleRelayRoutes } from "./api/relay.mjs";
import { handleTraditionRoutes } from "./api/traditions.mjs";
import { handleExportRoutes } from "./api/export.mjs";
import { handleAutoModRoutes } from "./api/automod.mjs";
import { handleCaseRoutes } from "./api/cases.mjs";
import { handleDmReportRoutes } from "./api/dm-reports.mjs";
import { handleBrandingRoutes, readStoredBranding } from "./api/branding.mjs";
import { handleSaturdayFoolsRoutes, saturdayFoolsMeta } from "./api/saturday-fools.mjs";
import { handleAnalyticsRoutes, scheduleCount } from "./api/analytics.mjs";
import { handleVitalsRoutes } from "./api/vitals.mjs";
import { handleClientErrorRoutes, pruneClientErrors } from "./api/client-errors.mjs";
import { handleMaintenanceRoutes, maintenanceEnabled } from "./api/maintenance.mjs";
import { readSession } from "./api/core/auth.mjs";
import { handleDiscovery, withDiscoveryHeaders } from "./api/discovery.mjs";
import { handleFeeds } from "./api/feeds.mjs";
import { handleInviteRoutes } from "./api/invites.mjs";
import { handleWeekRoutes } from "./api/week.mjs";
import { handleNewcomerRoutes } from "./api/newcomers.mjs";
import { handleStaffPickRoutes } from "./api/staff-picks.mjs";
import { handleAdminToolRoutes } from "./api/admin-tools.mjs";
import { handleBookmarkFolderRoutes } from "./api/bookmark-folders.mjs";
import { handleFollowRoutes } from "./api/follows.mjs";
import { handleDmReactionRoutes } from "./api/dm-reactions.mjs";
import { handleTagRoutes } from "./api/tags.mjs";
import { handleMcp } from "./api/mcp.mjs";
import { handleLinkPreviewRoutes } from "./api/link-preview.mjs";
import { handleModuleRoutes } from "./api/modules.mjs";
import { handleFullSearchRoutes } from "./api/full-search.mjs";
import { rememberExecutionContext } from "./api/search-index.mjs";
import { gateModulePath, offClientModuleIds } from "./api/core/modules.mjs";
import { attributeEscape, withPageHead } from "./api/seo.mjs";
import { accountsOrigin, configuredOrigin } from "./api/core/site.mjs";
import { sourceUrl } from "./api/core/source-url.mjs";
import { isAutoMaintenanceActive, recordMaintenanceHealth } from "./api/core/maintenance.mjs";
import { routeForPath, routeModuleId } from "./public/js/router.js";

export { canViewPost } from "./api/core/visibility.mjs";
export { isValidUsername } from "./api/core/shapers.mjs";
export { createSession } from "./api/core/auth.mjs";
export {
  hashPassword,
  isValidPassword,
  isValidPasswordPepper,
  isValidSetupSecret,
  verifyPassword,
} from "./api/core/passwords.mjs";
export {
  createAvatarVersion,
  imageResponse,
  sanitizeImage,
  sniffImageMime,
  blobToUint8Array,
} from "./api/core/images.mjs";
export { rateLimit } from "./api/core/http.mjs";
export { requireCAPTCHA as requireCaptcha } from "./api/core/captcha.mjs";
export { createUserBan } from "./api/moderation.mjs";
export { fanOutStatements, notificationBatchStatements, unreadCount } from "./api/notifications.mjs";
function notFound(request, env, url, path) {
  if (path.startsWith("/api/")) throw new HttpError(404, "that API endpoint does not exist!");
  throw new HttpError(404, "not found");
}

const API_HANDLERS = [handleAuthRoutes, handlePostRoutes, handleProfileRoutes, handleModerationRoutes, handleNotificationsRoutes, handleSubscriptionsRoutes, handleThreadMuteRoutes, handlePollRoutes, handleBookmarkRoutes, handleAttachmentRoutes, handleArchiveRoutes, handleGifRoutes, handleLeaderboardRoutes, handleRulesRoutes, handleAppealRoutes, handleWallRoutes, handleModLogRoutes, handleBlockRoutes, handleTotpRoutes, handleAccountSecurityRoutes, handleAccountsRoutes, handleAccountsV2Routes, handleFilterAdminRoutes, handleRelayRoutes, handleChatRoutes, handleDmGroupRoutes, handleConversationSearchRoutes, handleDmImageRoutes, handleTraditionRoutes, handleExportRoutes, handleAutoModRoutes, handleCaseRoutes, handleDmReportRoutes, handleBrandingRoutes, handleSaturdayFoolsRoutes, handleAnalyticsRoutes, handleVitalsRoutes, handleClientErrorRoutes, handleMaintenanceRoutes, handleInviteRoutes, handleWeekRoutes, handleNewcomerRoutes, handleStaffPickRoutes, handleBookmarkFolderRoutes, handleFollowRoutes, handleAdminToolRoutes, handleDmReactionRoutes, handleTagRoutes, handlePrivateNoteRoutes, handleSavedSearchRoutes, handleThreadSummaryRoutes, handleThreadLockRoutes, handleAltchaRoutes, handlePasskeyRoutes, handleLinkPreviewRoutes, handleModuleRoutes, handleFullSearchRoutes];
const answerApiRoute = dispatch(API_HANDLERS, notFound);

function shellMetas(env, branding, captcha, fools = "", offModules = []) {
  const build = env.VERSION ? [env.VERSION, env.COMMIT_SHA].filter(Boolean).join("@") : "";
  const accounts = accountsOrigin(env);
  return [
    ["app-build", build], ["accounts-origin", accounts], ["captcha", captcha],
    ["site-name", branding.name], ["site-tagline", branding.tagline], ["site-footer", branding.footer],
    ["source-url", sourceUrl(env)], ["saturday-fools", fools], ["site-modules-off", offModules.join(",")],
  ]
    .filter(([, content]) => content)
    .map(([name, content]) => `<meta name="${name}" content="${attributeEscape(content)}">`)
    .join("");
}

async function stampedAssetResponse(assetResponse, env, request, url) {
  const type = assetResponse.headers.get("Content-Type") || "";
  if (!type.includes("text/html")) return assetResponse;
  const brandingRead = readStoredBranding(env);
  const [branding, offModules, captcha, fools, html] = await Promise.all([
    brandingRead,
    offClientModuleIds(env, request),
    captchaMeta(request, env),
    saturdayFoolsMeta(env),
    assetResponse.text().then((shell) => withPageHead(shell, request, env, url, brandingRead)),
  ]);
  const stamp = shellMetas(env, branding, captcha, fools, offModules);
  const headers = new Headers(assetResponse.headers);
  headers.delete("Content-Length");
  headers.delete("ETag");
  headers.delete("Last-Modified");
  headers.set("Cache-Control", "no-store");
  const pageModule = routeModuleId(routeForPath(url.pathname, url.search).name);
  const moduleOff = assetResponse.status === 200 && pageModule !== null && offModules.includes(pageModule);
  return new Response(html.includes("</head>") ? html.replace("</head>", () => stamp + "</head>") : html, {
    status: moduleOff ? 404 : assetResponse.status,
    statusText: moduleOff ? "not found" : assetResponse.statusText,
    headers,
  });
}

const PLAIN_404_PREFIXES = ["/.well-known/", "/locales/"];
const PLAIN_404_CACHE = "public, max-age=60";

function honestAssetResponse(assetResponse, url) {
  const type = assetResponse.headers.get("Content-Type") || "";
  if (assetResponse.status !== 200 || !type.includes("text/html")) return assetResponse;
  if (STATIC_HTML_PAGES.some((page) => url.pathname === page || url.pathname === page.replace(/\.html$/, ""))) {
    return assetResponse;
  }
  if (PLAIN_404_PREFIXES.some((prefix) => url.pathname.startsWith(prefix))) {
    return new Response("not found\n", {
      status: 404,
      headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": PLAIN_404_CACHE },
    });
  }
  if (routeForPath(url.pathname, url.search).name !== "not-found") return assetResponse;
  return new Response(assetResponse.body, { status: 404, statusText: "not found", headers: assetResponse.headers });
}

const MAINTENANCE_API_EXEMPT = new Set([
  "/api/admin/maintenance",
  "/api/admin/client-errors",
  "/api/client-errors",
  "/api/vitals",
  "/api/version",
]);

const MAINTENANCE_AUTH_EXEMPT = new Set([
  "/api/auth/login",
  "/api/auth/totp",
  "/api/auth/passkey/options",
  "/api/auth/passkey",
  "/api/auth/sso/redeem",
  "/api/relay/password-verify",
  "/api/altcha/challenge",
]);

async function maintenanceApiResponse(request, env, path) {
  if (MAINTENANCE_API_EXEMPT.has(path) || !(await maintenanceEnabled(env))) return null;
  let session = null;
  try { session = await readSession(request, env); } catch { /* fail closed for this request */ }
  if (["owner", "admin"].includes(session?.user?.role)) return null;
  if (MAINTENANCE_AUTH_EXEMPT.has(path) || (path === "/api/session" && !session?.user)) return null;
  return json(
    { error: "the forum is temporarily unavailable for maintenance", code: "maintenance_mode" },
    503,
    { "Cache-Control": "no-store", "Retry-After": "60" },
  );
}



async function maintenancePublicResponse(request, env, path) {
  const isAgentSurface = path === "/mcp" || path === "/feed.xml" || path === "/llms.txt" ||
    /^\/c\/[a-z0-9-]+\/feed\.xml$/.test(path);
  if (!isAgentSurface || !(await maintenanceEnabled(env))) return null;
  let session = null;
  try { session = await readSession(request, env); } catch { /* fail closed for this request */ }
  if (["owner"], ["admin"].includes(session?.user?.role)) return null;
  return json(
    { error: "the forum is temporarily unavailable for maintenance", code: "maintenance_mode" },
    503,
    { "Cache-Control": "no-store", "Retry-After": "60" },
  );
}

async function routeApi(request, env, ctx) {
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method.toUpperCase();
  if (!env.FORUM_DB) throw new HttpError(503, "the forum database is not configured");

  await ensureFilterWords(env);
  await gateModulePath(request, env, path);

  return answerApiRoute(request, env, url, path, method, ctx);
}

async function applicationHealthCheck(env) {
  if (!env.FORUM_DB || !env.ASSETS) return false;
  try {
    const db = await env.FORUM_DB.prepare("SELECT 1 AS ok").first();
    if (Number(db?.ok) !== 1) return false;

    await env.FORUM_DB.prepare("SELECT key, value FROM site_settings LIMIT 1").first();
    await env.FORUM_DB.prepare("SELECT id FROM users LIMIT 1").first();

    const checkAsset = async (path, expectedType) => {
      const response = await env.ASSETS.fetch(new Request(new URL(path, "https://health.internal")));
      const type = (response.headers.get("Content-Type") || "").toLowerCase();
      await response.body?.cancel();
      return response.status === 200 && type.includes(expectedType);
    };
    if (!(await checkAsset("/", "text/html"))) return false;
    if (!(await checkAsset("/js/app.js", "javascript"))) return false;

    const version = await routeApi(new Request("https://health.internal/api/version"), env, undefined);
    const ready = version?.status === 200;
    await version?.body?.cancel();
    return ready;
  } catch (error) {
    console.error("automatic maintenance health check failed:", error instanceof Error ? error.name : "unknown");
    return false;
  }
}

const MAINTENANCE_ASSETS = new Set([
  "/maintenance.css",
  "/maintenance.js",
  "/Gentle%20Stories.mp3",
]);


async function maintenanceResponse(request, env) {
  const url = new URL(request.url);
  const isAsset = MAINTENANCE_ASSETS.has(url.pathname);

  if (!isAsset && url.pathname.startsWith("/api/")) {
    return json(
      { error: "the forum is temporarily unavailable for maintenance...", code: "maintenance_mode" },
      503,
      { "Retry-After": "300" },
    );
  }
  if (!isAsset && url.pathname === "/mcp") {
    return json(
      {
        jsonrpc: "2.0",
        error: { code: -32000, message: "the forum is temporarily unavailable for maintenance..." },
        id: null,
      },
      503,
      { "Retry-After": "300" },
    );
  }

  const path = isAsset ? url.pathname : "/maintenance.html";
  let asset;
  try {
    if (env.ASSETS) {
      asset = await env.ASSETS.fetch(new Request(new URL(path, url), { method: "GET" }));
    }
  } catch {
    // The static asset binding is optional; use the inline maintenance page below.
  }

  const headers = securityHeaders(new Headers(asset?.headers));
  headers.set("Cache-Control", "no-store");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  headers.set("X-Frame-Options", "DENY");
  headers.set("X-Robots-Tag", "noindex, nofollow");
    headers.set(
    "Content-Security-Policy",
    "default-src 'none'; style-src 'self'; script-src 'self'; media-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  );
  if (!isAsset) headers.set("Retry-After", "300");

  const body = asset?.ok
    ? asset.body
    : "<!doctype html><html lang=\"en\"><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>Maintenance · Wempo's Forum</title><main><h1>We're down for maintenance</h1><p>Wempo's Forum is temporarily unavailable. Please try again soon.</p><p><a href=\"/\">Try again</a></p></main></html>";
  if (!asset?.ok) headers.set("Content-Type", "text/html; charset=utf-8");

  return new Response(request.method === "HEAD" ? null : body, {
    status: isAsset && asset?.ok ? asset.status : 503,
    statusText: isAsset && asset?.ok ? asset.statusText : "service unavailable:(",
    headers,
  });
}

export default {
  async scheduled(_controller, env) {
    try {
      await pruneClientErrors(env);
    } catch (error) {
      console.error("scheduled client-error retention cleanup failed:", error);
    }
    try {
      const healthy = await applicationHealthCheck(env);
      await recordMaintenanceHealth(env, healthy);
    } catch (error) {
      console.error("automatic maintenance monitor could not update state:", error instanceof Error ? error.name : "unknown");
    }
  },
  async fetch(request, env, ctx) {
    rememberExecutionContext(request, ctx);
    const url = new URL(request.url);
    const canonicalOrigin = configuredOrigin(env && env.SITE_ORIGIN);
    if (canonicalOrigin && url.hostname.endsWith(".workers.dev") && url.origin !== canonicalOrigin) {
      return Response.redirect(`${canonicalOrigin}${url.pathname}${url.search}`, 301);
    }
    if (env.MAINTENANCE_MODE === "on" || env.MAINTENANCE_MODE === "true" || await isAutoMaintenanceActive(env)) {
      return maintenanceResponse(request, env);
    }
    if (url.pathname.startsWith("/api/")) {
      try {
        const maintenance = await maintenanceApiResponse(request, env, url.pathname);
        if (maintenance) return maintenance;
        if (captchaMode(env) === CAPTCHA_MODES.ANUBIS) {
          const refused = await anubisApiGate(request, env);
          if (refused) return refused;
        }
        return await routeApi(request, env, ctx);
      } catch (error) {
        return codedErrorReply(error, "forum request failed:");
      }
    }
    const maintenanceSurface = await maintenancePublicResponse(request, env, url.pathname);
    if (maintenanceSurface) return maintenanceSurface;
    if (url.pathname === "/mcp") {
      try {
        return await handleMcp(request, env);
      } catch (error) {
        return errorReply(error, "MCP request failed:");
      }
    }
    try {
      const feed = await handleFeeds(request, env, url.pathname);
      if (feed) return feed;
      const discovery = await handleDiscovery(request, env, url.pathname);
      if (discovery) return discovery;
    } catch (error) {
      return errorReply(error, "discovery request failed:");
    }
    if (captchaMode(env) === CAPTCHA_MODES.ANUBIS) {
      const proxied = await anubisProxy(request, env);
      if (proxied) return proxied;
      const gated = await anubisGate(request, env);
      if (gated) return gated;
    }
    if (!env.ASSETS) return json({ error: "static assets are not configured." }, 503);
    try {
      const page = withDiscoveryHeaders(
        secureResponse(await stampedAssetResponse(honestAssetResponse(await env.ASSETS.fetch(unconditional(request)), url), env, request, url)),
        url.pathname,
      );
      scheduleCount(ctx, request, env, url, page);
      return page;
    } catch (error) {
      console.error("static asset request failed:", error);
      return json({ error: "the requested page could not be loaded:(" }, 500);
    }
  },

};
