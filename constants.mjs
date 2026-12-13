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

export const PBKDF2_ITERATIONS = 100000;

export const BROWSER_FLOOR = Object.freeze({
  chrome: "85",
  edge: "85",
  firefox: "79",
  safari: "14",
  ios: "14",
  samsung: "14",
  opera: "71",
});

export const SESSION_INSERT_IF_UNBANNED_SQL =
  "INSERT INTO sessions (token_hash, user_id, csrf_token, created_at, expires_at) " +
    "SELECT ?, ?, ?, ?, ? WHERE NOT EXISTS (" +
    "SELECT 1 FROM bans WHERE user_id = ? AND revoked_at IS NULL " +
    "AND (expires_at IS NULL OR expires_at > ?))";

export const UNBAN_ACTIVE_UPDATE_SQL =
  "UPDATE bans SET revoked_at = ?, revoked_by = ?, revocation_reason = ? " +
    "WHERE id = ? AND user_id = ? AND revoked_at IS NULL " +
    "AND (expires_at IS NULL OR expires_at > ?)";

export const POST_REPLY_INSERT_SQL =
  "INSERT INTO posts (author_id, parent_id, body, visibility, created_at, last_activity_at, board, idempotency_key, idempotency_fingerprint, staged_at) " +
    "SELECT ?, ?, ?, 'public', ?, ?, ?, ?, ?, ? WHERE EXISTS (" +
    "SELECT 1 FROM posts WHERE id = ? AND visibility = 'public' AND (" +
    "parent_id IS NULL OR EXISTS (" +
    "SELECT 1 FROM posts root WHERE root.id = posts.parent_id " +
    "AND root.parent_id IS NULL AND root.visibility = 'public'))) " +
    "AND NOT EXISTS (SELECT 1 FROM bans WHERE user_id = ? AND revoked_at IS NULL " +
    "AND (expires_at IS NULL OR expires_at > ?)) " +
    "AND (? IS NULL OR NOT EXISTS (SELECT 1 FROM post_archive archived " +
    "WHERE archived.author_id = ? AND archived.idempotency_key = ?))";

export const POST_REPLY_INSERT_STAGED_SQL = POST_REPLY_INSERT_SQL.replace(
  "SELECT ?, ?, ?, 'public', ?, ?, ?, ?, ?, ? WHERE EXISTS (",
  "SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE EXISTS (",
);

// Compatibility names used by thread reply, MCP and bot routes.
export const THREAD_REPLY_INSERT_SQL = POST_REPLY_INSERT_SQL;
export const THREAD_REPLY_INSERT_STAGED_SQL = POST_REPLY_INSERT_STAGED_SQL;

export const REPLY_BUMP_SQL =
  "UPDATE posts SET last_activity_at = MAX(COALESCE(last_activity_at, 0), ?) " +
  "WHERE id = ? AND visibility = 'public' AND EXISTS (" +
  "SELECT 1 FROM posts reply LEFT JOIN posts target ON target.id = reply.parent_id " +
  "WHERE reply.id = ? AND reply.visibility = 'public' " +
  "AND (reply.parent_id = posts.id OR target.parent_id = posts.id))";

export const STAGED_REPLY_BUMP_SQL = REPLY_BUMP_SQL;

export const RATE_LIMIT_BINDINGS = Object.freeze({
  read: "READ_RATE_LIMITER",
  write: "WRITE_RATE_LIMITER",
  "guest-session": "GUEST_SESSION_RATE_LIMITER",
  register: "REGISTER_RATE_LIMITER",
  login: "LOGIN_RATE_LIMITER",
  appeal: "LOGIN_RATE_LIMITER",
  totp: "TOTP_RATE_LIMITER",
  setup: "SETUP_RATE_LIMITER",
  "post-write": "POST_WRITE_RATE_LIMITER",
  "password-change": "PASSWORD_CHANGE_RATE_LIMITER",
  report: "REPORT_RATE_LIMITER",
  "avatar-upload": "AVATAR_UPLOAD_RATE_LIMITER",
  "image-upload": "IMAGE_UPLOAD_RATE_LIMITER",
  reaction: "REACTION_RATE_LIMITER",
  vitals: "READ_RATE_LIMITER",

  "link-preview": "WRITE_RATE_LIMITER",
  "full-search": "READ_RATE_LIMITER",
  wemposclaude: "WRITE_RATE_LIMITER",
});

export const REACTION_VALUES = Object.freeze(["like", "dislike"]);

export const SEARCH_USERS_SQL =
  "SELECT id, username, role, bio, avatar_mime, avatar_updated_at, avatar_version FROM users " +
  "WHERE (instr(username_key, ?) > 0 OR instr(lower(bio), ?) > 0) ORDER BY username_key LIMIT 20";

export const ALTCHA_MAX_NUMBER = 100_000;
export const ALTCHA_TTL_SECONDS = 10 * 60;
export const ALTCHA_PAYLOAD_MAX_LENGTH = 2048;

export const CAPTCHA_MODES = Object.freeze({ ANUBIS: "anubis", ALTCHA: "altcha", OFF: "off" });
export const DEFAULT_CAPTCHA_MODE = CAPTCHA_MODES.ANUBIS;
export const ANUBIS_RESERVED_PREFIX = "/.within.website/";
export const ANUBIS_CHECK_PATH = "/.within.website/x/cmd/anubis/api/check";
export const ANUBIS_CHECK_TIMEOUT_MS = 1500;
export const ANUBIS_PROXY_TIMEOUT_MS = 8000;
export const ANUBIS_CLIENT_IP_HEADER = "X-Wempo-Client-Ip";
export const ANUBIS_API_CHALLENGE_ERROR = "captcha required";
export const ANUBIS_TRUSTED_CRAWLERS = Object.freeze([
  Object.freeze({ name: "internet-archive", ua: /\b(?:archive\.org_bot|ia_archiver)\b/i, asns: Object.freeze([7941]) }),
  Object.freeze({ name: "google", ua: /\b(?:Googlebot|Google-InspectionTool|GoogleOther|Storebot-Google)\b/i, asns: Object.freeze([15169]) }),
  Object.freeze({ name: "bing", ua: /\b(?:bingbot|BingPreview|msnbot)\b/i, asns: Object.freeze([8075]) }),
  Object.freeze({ name: "apple", ua: /\bApplebot\b/i, asns: Object.freeze([714]) }),
]);
export const ANUBIS_PASS_ACTION = "CHALLENGE";
export const ANUBIS_AUTH_COOKIE_PATTERN = /^[\w.-]+-auth(?:-[0-9a-f]{8})?$/;
export const ANUBIS_COOKIE_PATTERN = /^[\w.-]+-(?:auth|cookie-verification|original-referer)(?:-[0-9a-f]{8})?$/;
export const ANUBIS_COOKIE_MAX_LENGTH = 4096;
export const ANUBIS_PROXY_MAX_BODY_BYTES = 64 * 1024;
export const ANUBIS_API_EXEMPT_EXACT = Object.freeze([
  "/api/version", "/api/altcha/challenge", "/api/session", "/api/setup/status",
]);
export const ANUBIS_API_EXEMPT_PREFIXES = Object.freeze(["/api/automod/", "/api/relay/"]);
export const ANUBIS_COOKIE_MAX_CANDIDATES = 4;
export const ACCESS_COOKIE_NAME = "CF_Authorization";
export const ANUBIS_PAGE_CSP = "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; " +
  "img-src 'self' data:; connect-src 'self'; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; " +
  "form-action 'self'; frame-ancestors 'none'";

export const PASSKEY_CHALLENGE_TTL_SECONDS = 5 * 60;
export const PASSKEY_MAX_PER_USER = 10;
export const PASSKEY_NAME_MAX_LENGTH = 64;

export const FEED_PAGE_SIZE = 20;
export const D1_MAX_BOUND_PARAMS = 100;

export const WEEK_WINDOW_SECONDS = 7 * 24 * 60 * 60;
export const NEW_MEMBER_WINDOW_SECONDS = 7 * 24 * 60 * 60;
export const NEWEST_MEMBERS_LIMIT = 5;

export const DM_GROUP_MAX_MEMBERS = 10;
export const DM_GROUP_NAME_MAX_CHARS = 60;

export const DM_CHAT_LIST_LIMIT = 50;
export const DM_THREAD_LIST_LIMIT = 50;
export const DM_GROUP_LIST_LIMIT = 50;
export const DM_IMAGE_TOKEN_PATTERN = /^\[img:[0-9a-f-]{36}\]$/;

export const PRIVATE_NOTE_MAX_CHARS = 280;
export const PRIVATE_NOTES_MAX = 1000;

export const SAVED_SEARCH_NAME_MAX_CHARS = 40;
export const SAVED_SEARCHES_MAX = 20;

export const POST_SUMMARY_MAX_CHARS = 280;
export const THREAD_SUMMARY_MAX_CHARS = 280;
export const THREAD_LOCK_REASON_MAX_CHARS = 200;

export const POST_LOCK_REASON_MAX_CHARS = 200;

export const EXPORT_SECTION_CAPS = Object.freeze({
  posts: 2000,
  bookmarks: 1000,
  followedThreads: 1000,
  blocks: 1000,
  wallPosts: 1000,
  directMessages: 2000,
  dmReactions: 2000,
  privateNotes: PRIVATE_NOTES_MAX,
  savedSearches: SAVED_SEARCHES_MAX,
  threadSummaries: 2000,
  uploads: 500,
});

export const CODE_LINE_NUMBERS_MIN_LINES = 5;
export const CODE_HIGHLIGHT_MAX_CHARS = 20000;

export const UPLOAD_MAX_LONG_SIDE = 2560;
export const UPLOAD_TARGET_MAX_MB = 2;
export const UPLOAD_AVATAR_TARGET_MAX_MB = 1;

export const VITALS_METRICS = Object.freeze(["LCP", "INP", "CLS", "FCP", "TTFB"]);
export const VITALS_THRESHOLDS = Object.freeze({
  LCP: Object.freeze([2500, 4000]),
  INP: Object.freeze([200, 500]),
  CLS: Object.freeze([0.1, 0.25]),
  FCP: Object.freeze([1800, 3000]),
  TTFB: Object.freeze([800, 1800]),
});
export const VITALS_METRIC_MAX = Object.freeze({ LCP: 60000, INP: 60000, CLS: 50, FCP: 60000, TTFB: 60000 });
const VITALS_MS_EDGES = Object.freeze([
  100, 200, 300, 400, 500, 600, 800, 1000, 1200, 1500,
  1800, 2000, 2500, 3000, 3500, 4000, 5000, 6000, 8000, 10000,
]);
const VITALS_CLS_EDGES = Object.freeze([
  0.01, 0.02, 0.03, 0.05, 0.075, 0.1, 0.125, 0.15, 0.2, 0.25,
  0.3, 0.35, 0.4, 0.5, 0.6, 0.75, 1, 1.5, 2, 3,
]);
export const VITALS_BUCKET_COUNT = VITALS_MS_EDGES.length + 1;
export const vitalsBucketEdges = (metric) => (metric === "CLS" ? VITALS_CLS_EDGES : VITALS_MS_EDGES);
export const VITALS_MAX_BODY_BYTES = 512;
export const VITALS_RETENTION_DAYS = 90;
export const VITALS_RETENTION_DELETE_LIMIT = 100;
export const VITALS_WINDOWS = Object.freeze({ week: 7, month: 28 });
export const QUOTE_CARD_WIDTH = 1200;
export const QUOTE_CARD_HEIGHT = 630;
export const QUOTE_CARD_MAX_CHARS = 500;
export const QUOTE_CARD_FONT_MAX = 64;
export const QUOTE_CARD_FONT_MIN = 24;

export const API_RETRY_ATTEMPTS = 2;
export const API_RETRY_BASE_DELAY_MS = 300;
export const API_RETRY_FACTOR = 3;
export const API_BATCH_CONCURRENCY = 4;
export const DRAFT_HYDRATE_TIMEOUT_MS = 1500;

export const FUN_CONFETTI_PARTICLES = 120;
export const FUN_GRAVITY_BODIES_MAX = 24;
export const FUN_SKETCH_SIZE_PX = 480;
export const FUN_SOUND_MIN_GAP_MS = 4000;

export const MATH_MAX_CHARS = 2000;
export const MERMAID_MAX_CHARS = 20000;
export const MERMAID_PAN_MIN_WIDTH = 800;
export const JSON_TREE_MIN_LINES = 20;

export const EMBED_URL_MAX_CHARS = 2048;
export const YOUTUBE_EMBED_ORIGIN = "https://www.youtube-nocookie.com";
export const WAVESURFER_STYLE_HASH = "sha256-/wNXXQM7c2ofBcjrAABoSS5Ibbo1K6dLnomtT2ZNGIA=";
// The vendor libraries' jsDelivr origin (public/js/vendor-cdn.js), limited to
// its /npm/ path, and the hash of the inline import map in public/index.html
// (rewritten by scripts/vendor-importmap.mjs, pinned by tests/vendor-cdn.test.mjs).
export const VENDOR_CDN_SOURCE = "https://cdn.jsdelivr.net/npm/";
export const VENDOR_IMPORT_MAP_HASH = "sha256-wsWlxK9g5h1jzFT8plDx+RSbY9AJdlTDOMbpxBLSwuI=";

export const STATIC_HTML_PAGES = Object.freeze(["/offline.html", "/maintenance.html"]);

export const PROFILE_CONTRAST_MIN = 4.5;
export const AVATAR_CROP_SIZE = 512;
export const PROFILE_HEADER_STYLES = Object.freeze(["", "tint", "dots", "stripes", "grid"]);

export const LINK_PREVIEW_MAX_REDIRECTS = 3;
export const LINK_PREVIEW_TIMEOUT_MS = 5000;
export const LINK_PREVIEW_MAX_BYTES = 512 * 1024;
export const LINK_PREVIEW_URL_MAX_CHARS = 2048;
export const LINK_PREVIEW_TITLE_MAX_CHARS = 200;
export const LINK_PREVIEW_DESCRIPTION_MAX_CHARS = 300;
export const LINK_PREVIEW_SITE_MAX_CHARS = 100;
export const LINK_PREVIEW_TTL_SECONDS = 24 * 60 * 60;
export const LINK_PREVIEW_FAILURE_TTL_SECONDS = 60 * 60;
export const LINK_PREVIEW_PRUNE_AFTER_SECONDS = 7 * 24 * 60 * 60;
export const LINK_PREVIEW_DOH_ENDPOINT = "https://cloudflare-dns.com/dns-query";
export const LANG_DETECT_MIN_CHARS = 40;

export const RICH_PASTE_MAX_HTML_CHARS = 200000;
export const COMPOSER_AUTOGROW_MAX_PX = 480;

export const SATURDAY_FOOLS_MODES = Object.freeze({ ON: "on", OFF: "off" });
export const DEFAULT_SATURDAY_FOOLS = SATURDAY_FOOLS_MODES.OFF;
export const SATURDAY_FOOLS_OFF_SETTING = "saturday_fools_off";

export const SEARCH_FTS_CANDIDATES = 60;
export const SEARCH_FTS_INSERT_CHUNK = 50;
export const SEARCH_SYNC_MAX_IDS = 100;
export const SEARCH_FTS_QUERY_MAX_CHARS = 100;
export const SEARCH_FTS_MAX_TERMS = 8;
export const SEARCH_FTS_TERM_MAX_CHARS = 40;
export const SEARCH_FTS_EXCERPT_CHARS = 200;
export const SEARCH_FTS_EXCERPT_LEAD = 40;
export const SEARCH_FTS_BACKFILL_BATCH = 500;

export const WEMPOSCLAUDE_USERNAME = "WemposClaude";
export const WEMPOSCLAUDE_MODEL = "@cf/ibm-granite/granite-4.0-h-micro";
export const WEMPOSCLAUDE_FREE_NEURONS_PER_DAY = 10000;
export const WEMPOSCLAUDE_WORST_CASE_NEURONS_PER_CALL = 6;
export const WEMPOSCLAUDE_MAX_TOKENS = 200;
export const WEMPOSCLAUDE_TEMPERATURE = 0.4;
export const WEMPOSCLAUDE_MAX_INPUT_CHARS = 1500;
export const WEMPOSCLAUDE_MAX_REPLY_CHARS = 1000;
export const WEMPOSCLAUDE_DAILY_GLOBAL_CAP = 300;
export const WEMPOSCLAUDE_DAILY_MEMBER_CAP = 10;
