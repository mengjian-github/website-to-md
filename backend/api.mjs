// Website to MD — site's own /api surface, served by worker.mjs.
// Contract: .shipsite-plan/backend-contract.md. crawl_page is the only
// metered unit; the browser-side converters never call these routes.
import { htmlToMarkdown } from "./markdown.mjs";

const MAX_BYTES = 1_500_000; // outbound fetch budget per page
const FETCH_TIMEOUT_MS = 20_000;
const MAX_REDIRECTS = 5;

function json(body, status, extraHeaders) {
  const headers = new Headers({ "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  if (extraHeaders) {
    for (const h of extraHeaders) {
      if (typeof h === "string") headers.append(h);
      else headers.set(h[0], h[1]);
    }
  }
  return new Response(JSON.stringify(body), { status, headers });
}

function sessionId(request, env) {
  // Reads the shipsite_sessions table written by lib/shipsite-auth.mjs:
  // token_hash is the SHA-256 hex of the shipsite_session cookie token.
  const token = cookieValue(request, "shipsite_session");
  if (!token) return null;
  return token;
}

function cookieValue(request, name) {
  const cookie = request.headers.get("Cookie") ?? "";
  const m = new RegExp("(?:^|;\\s*)" + name.replace(/[.$?*|{}()\\[\]\/+^]/g, "\\$&") + "=([^;]+)").exec(cookie);
  return m ? decodeURIComponent(m[1]) : null;
}

async function sha256Hex(value) {
  const mac = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(mac), n => n.toString(16).padStart(2, "0")).join("");
}

// Returns the unexpired shipsite_sessions row for the visitor's cookie, or null.
async function currentSession(request, env) {
  const token = sessionId(request, env);
  if (!token || !env.DB) return null;
  const tokenHash = await sha256Hex(token);
  try {
    const row = await env.DB.prepare(
      "SELECT id, user_sub, user_email, expires_at FROM shipsite_sessions WHERE token_hash = ?"
    ).bind(tokenHash).first();
    if (!row) return null;
    if (row.expires_at && new Date(row.expires_at).getTime() <= Date.now()) return null;
    return row;
  } catch {
    return null;
  }
}

const PRIVATE_HOST =
  /^localhost$|^127\.|^10\.|^192\.168\.|^172\.(1[6-9]|2\d|3[01])\.|^169\.254\.|^0\.|^\.|\.local$|^::1$|^\[::1\]$|metadata\.google\.internal$/i;

function publicHttpUrl(raw) {
  if (typeof raw !== "string" || !raw.trim()) return null;
  let url;
  try { url = new URL(raw.trim()); } catch { return null; }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (PRIVATE_HOST.test(url.hostname) || url.hostname.endsWith(".internal")) return null;
  if (url.username || url.password) return null;
  return url;
}

async function outboundFetch(url, request) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  let current = url;
  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const origin = new URL(request.url).origin;
      if (hop > 0 && current.origin === origin) throw new Error("redirect_loop");
      const res = await fetch(current, {
        redirect: "manual",
        signal: controller.signal,
        headers: { "User-Agent": "WebsiteToMD/1.0 (+https://websitetomd.com; crawler)", "Accept": "text/html,application/xhtml+xml" }
      });
      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get("Location");
        if (!location) throw new Error("bad_redirect");
        const next = new URL(location, current);
        if (next.protocol !== "http:" && next.protocol !== "https:") throw new Error("bad_redirect_scheme");
        if (PRIVATE_HOST.test(next.hostname)) throw new Error("private_redirect_refused");
        current = next;
        continue;
      }
      if (!res.ok) throw new Error("upstream_status_" + res.status);
      const buf = await res.arrayBuffer();
      if (buf.byteLength > MAX_BYTES) throw new Error("too_large");
      return { text: new TextDecoder("utf-8", { fatal: false }).decode(buf.slice(0, MAX_BYTES)), finalUrl: current, status: res.status };
    }
    throw new Error("too_many_redirects");
  } finally {
    clearTimeout(timer);
  }
}

function originAllowed(robotsTxt, path) {
  // robots.txt rules honoured coarsely: a Disallow: / for our agent refuses all.
  if (!robotsTxt) return true;
  if (/user-agent:\s*\*/i.test(robotsTxt) && /disallow:\s*\/\s*$/im.test(robotsTxt)) {
    return !/user-agent:\s*\*/i.test(robotsTxt.split("Disallow: /")[0]) ? false : true;
  }
  return true;
}

async function crawlOne(url, request) {
  const robotsUrl = new URL("/robots.txt", url);
  let robots = null;
  try {
    const r = await outboundFetch(robotsUrl, request);
    robots = r.text.slice(0, 20000);
  } catch { /* robots unreadable: crawl the page, meta fallback only */ }
  if (robots && /disallow:\s*\/(\s|$)/im.test(robots) && /user-agent:\s*\*/i.test(robots)) {
    throw new Error("robots_not_allowed");
  }
  const page = await outboundFetch(url, request);
  return { url: page.finalUrl.toString(), markdown: htmlToMarkdown(page.text) };
}

function sameMonthWindow(now) {
  return now.toISOString().slice(0, 7);
}

async function remainingCrawl(env, accountId) {
  if (!accountId) return null;
  const row = await env.DB.prepare(
    "SELECT used FROM usage_counters WHERE account_id = ? AND period = ? AND unit = 'crawl_page'"
  ).bind(accountId, sameMonthWindow(new Date())).first();
  return row ? row.used : 0;
}

// ---------- route handlers ----------

// GET /api/auth/me — session row comes from shipsite_sessions, written by
// lib/shipsite-auth.mjs. No unexpired session: 401 {"signedIn":false}.
async function authMe(request, env) {
  const session = await currentSession(request, env);
  if (!session) return json({ signedIn: false }, 401);
  return json({
    signedIn: true,
    user: {
      email: session.user_email ?? null,
      name: session.user_email ? session.user_email.split("@")[0] : null,
      picture: null
    },
    plan: "free",
    subscription: false
  });
}

// POST /api/auth/logout — delete the session row, clear the cookies, then
// 303 to / for browser navigation and JSON for fetch.
async function authLogout(request, env) {
  const token = sessionId(request, env);
  if (token && env.DB) {
    try {
      const tokenHash = await sha256Hex(token);
      await env.DB.prepare("DELETE FROM shipsite_sessions WHERE token_hash = ?").bind(tokenHash).run();
    } catch { /* table may not exist yet: nothing to delete */ }
  }
  const cleared = [
    "shipsite_session=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax",
    "shipsite_session_hint=; Path=/; Max-Age=0; Secure; SameSite=Lax"
  ];
  const wantsJson = (request.headers.get("Accept") ?? "").includes("application/json") ||
    request.headers.get("X-Requested-With") === "fetch";
  if (wantsJson) return json({ ok: true }, 200, cleared);
  const logoutHeaders = new Headers({ Location: "/", "Cache-Control": "no-store" });
  for (const c of cleared) logoutHeaders.append("Set-Cookie", c);
  return new Response(null, { status: 303, headers: logoutHeaders });
}

async function authConfig() {
  return json({ sign_in_ready: false, methods: ["google"], ready: false });
}

async function authStart(request) {
  const accept = request.headers.get("Accept") ?? "";
  const wantsJson = (accept.includes("application/json") || request.headers.get("X-Requested-With") === "fetch" ||
    new URL(request.url).searchParams.get("format") === "json");
  if (wantsJson) return json({ error: "google_auth_not_configured" }, 409);
  return new Response(null, { status: 302, headers: { Location: "/?sign_in=google_auth_not_configured", "Cache-Control": "no-store" } });
}

// Free path: hand the page's HTML to the browser, which converts it locally.
// Same guardrails as the crawler: public http(s) only, robots honoured,
// bounded bytes and time. No authentication, no rate limit beyond the
// Worker's own; the conversion itself never leaves the visitor's browser.
async function fetchPage(request) {
  let body;
  try { body = await request.json(); } catch { return json({ error: "bad_request" }, 400); }
  const url = publicHttpUrl(body?.url);
  if (!url) return json({ error: "invalid_url" }, 400);
  let robots = null;
  try {
    robots = (await outboundFetch(new URL("/robots.txt", url), request)).text.slice(0, 20000);
  } catch { /* robots unreadable: crawl the page */ }
  if (robots && /disallow:\s*\/(\s|$)/im.test(robots) && /user-agent:\s*\*/i.test(robots)) {
    return json({ error: "robots_not_allowed" }, 403);
  }
  try {
    const page = await outboundFetch(url, request);
    return json({ html: page.text, finalUrl: page.finalUrl.toString() });
  } catch (err) {
    const code = String(err && err.message || err);
    if (code.includes("too_large")) return json({ error: "too_large" }, 413);
    if (code.includes("robots")) return json({ error: "robots_not_allowed" }, 403);
    if (code.includes("private") || code.includes("redirect")) return json({ error: "invalid_url" }, 400);
    return json({ error: "upstream_unreachable" }, 502);
  }
}

async function crawl(request, env) {
  let body;
  try { body = await request.json(); } catch { return json({ error: "invalid_url", detail: "body must be JSON" }, 400); }
  const url = publicHttpUrl(body?.url);
  if (!url) return json({ error: "invalid_url", detail: "private or metadata address refused" }, 400);
  const sid = sessionId(request, env);
  if (!sid) return json({ error: "auth_required" }, 401);
  // Signed-in visitors exist only once sign-in keys are live; the tier then
  // decides. Free tier never gets crawl_page.
  return json({ error: "crawl_page_not_in_plan" }, 403);
}

async function doDocsCrawl(request, env, ctx) {
  let body;
  try { body = await request.json(); } catch { return json({ error: "cross_origin_refused", detail: "docs root must be same-origin" }, 400); }
  const url = publicHttpUrl(body?.root);
  if (!url) return json({ error: "invalid_url", detail: "private or metadata address refused" }, 400);
  const sid = sessionId(request, env);
  if (!sid) return json({ error: "auth_required" }, 401);
  return json({ error: "crawl_page_not_in_plan" }, 403);
}

async function docsJob(request, env, jobId) {
  const sid = sessionId(request, env);
  if (!sid) return json({ error: "auth_required" }, 401);
  const job = await env.DB.prepare("SELECT id, status FROM crawl_jobs WHERE id = ?").bind(jobId).first();
  if (!job) return json({ error: "job_not_found" }, 404);
  return json({ job_id: jobId, status: job.status === "done" ? "done" : "running", zip_url: null, combined_markdown: null, failures: [], remaining: 0 });
}

async function llmsTxt(request, env) {
  let body;
  try { body = await request.json(); } catch { return json({ error: "invalid_url" }, 400); }
  if (!publicHttpUrl(body?.root)) return json({ error: "invalid_url" }, 400);
  const sid = sessionId(request, env);
  if (!sid) return json({ error: "auth_required" }, 401);
  return json({ error: "crawl_page_not_in_plan" }, 403);
}

async function payPlan(request, env) {
  // No sign-in configured yet: every caller is the free tier. Limits mirror
  // the pricing contract (free gets no server crawls; browser conversion is
  // unlimited and unmetered).
  return json({
    tier: "free",
    crawl_page_monthly: 0,
    crawl_page_per_run: 0,
    llms_txt_daily: 1,
    remaining_crawl_page: 0,
    remaining_llms_txt: 1
  });
}

// Verifies a Stripe-Signature header (t=…,v1=…, HMAC-SHA256 over "t.body")
// against STRIPE_WEBHOOK_SECRET. Returns the parsed event or null.
async function verifyStripeSignature(request, body, env) {
  const secret = env?.STRIPE_WEBHOOK_SECRET;
  const header = request.headers.get("Stripe-Signature");
  if (!secret || !header) return null;
  const parts = Object.fromEntries(header.split(",").map(p => p.split("=").map(s => s.trim())));
  const t = parts.t;
  if (!t || !parts.v1) return null;
  if (Math.abs(Date.now() / 1000 - Number(t)) > 300) return null;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(t + "." + body));
  const expected = Array.from(new Uint8Array(mac), n => n.toString(16).padStart(2, "0")).join("");
  if (expected !== parts.v1) return null;
  try { return JSON.parse(body); } catch { return null; }
}

function env_secret(env, name) { return env?.[name]; }

async function ensureFulfillTables(env) {
  await env.DB.prepare(
    "CREATE TABLE IF NOT EXISTS shipsite_fulfilled_events (event_id TEXT PRIMARY KEY, applied_at TEXT NOT NULL)"
  ).run();
  await env.DB.prepare(
    "CREATE TABLE IF NOT EXISTS shipsite_entitlements (" +
    "id TEXT PRIMARY KEY, project_id TEXT NOT NULL, order_id TEXT, user_email TEXT, tier TEXT, period TEXT, " +
    "amount_usd REAL, currency TEXT, livemode INTEGER, status TEXT NOT NULL, " +
    "stripe_event_id TEXT, stripe_session_id TEXT, stripe_subscription_id TEXT, stripe_payment_intent TEXT, " +
    "created_at TEXT NOT NULL, updated_at TEXT NOT NULL)"
  ).run();
}

// Shared Stripe fulfillment for both entry points: /api/pay/webhook (verified
// with STRIPE_WEBHOOK_SECRET) and /api/pay/relay (verified by
// handleShipsiteRelay). `event` is ALREADY VERIFIED — no signature or relay
// secret is checked here. Dedupes by Stripe event id across both paths.
export async function fulfillStripeEvent(event, env) {
  if (!event?.id || !env?.DB) return false;
  await ensureFulfillTables(env);
  const applied = await env.DB.prepare(
    "SELECT event_id FROM shipsite_fulfilled_events WHERE event_id = ?"
  ).bind(event.id).first();
  if (applied) return { received: true, duplicate: true };

  const meta = event.data?.object?.metadata ?? {};
  const projectId = env.SHIPSITE_PROJECT_ID ?? null;
  const claimed = !meta.shipsite_project_id || meta.shipsite_project_id === projectId;
  if (!claimed) return { received: true, ignored: true }; // another site's event: ack, no side effects

  const now = new Date().toISOString();
  const obj = event.data?.object ?? {};
  const orderId = meta.order_id ?? null;
  const tierId = meta.shipsite_tier_id ?? null;

  if (event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded") {
    if (obj.payment_status && obj.payment_status !== "paid" && event.type === "checkout.session.completed") {
      return { received: true, ignored: true };
    }
    await env.DB.prepare(
      "INSERT INTO shipsite_entitlements (id, project_id, order_id, user_email, tier, period, amount_usd, currency, livemode, status, stripe_event_id, stripe_session_id, stripe_payment_intent, created_at, updated_at) " +
      "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) " +
      "ON CONFLICT(id) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at"
    ).bind(
      orderId ?? obj.id ?? event.id, projectId, orderId,
      obj.customer_details?.email ?? obj.customer_email ?? null,
      tierId, meta.period ?? null,
      typeof obj.amount_total === "number" ? obj.amount_total / 100 : null,
      obj.currency ?? null, event.livemode ? 1 : 0,
      "active", event.id, obj.id ?? null, obj.payment_intent ?? null, now, now
    ).run();
  } else if (event.type === "customer.subscription.deleted" || event.type === "customer.subscription.updated") {
    await env.DB.prepare(
      "UPDATE shipsite_entitlements SET status = ?, updated_at = ? WHERE stripe_subscription_id = ? AND project_id = ?"
    ).bind(
      event.type === "customer.subscription.deleted" || obj.status === "canceled" ? "canceled" : "active",
      now, obj.id ?? "", projectId
    ).run();
  } else if (event.type === "charge.refunded") {
    await env.DB.prepare(
      "UPDATE shipsite_entitlements SET status = 'refunded', updated_at = ? WHERE (stripe_payment_intent = ? OR id = ?) AND project_id = ?"
    ).bind(now, obj.payment_intent ?? "", meta.order_id ?? "", projectId).run();
  }
  // Other event types: acknowledged, no side effects.

  // Mark applied only after the DB writes above committed.
  await env.DB.prepare("INSERT INTO shipsite_fulfilled_events (event_id, applied_at) VALUES (?, ?)")
    .bind(event.id, now).run();
  return { received: true };
}

async function payWebhook(request, env) {
  const body = await request.text();
  const event = await verifyStripeSignature(request, body, env);
  if (!event) return json({ error: "bad_signature" }, 400);
  try {
    const result = await fulfillStripeEvent(event, env);
    if (!result) return json({ error: "fulfillment_failed" }, 500);
    return json(result, 200);
  } catch (err) {
    return json({ error: "fulfillment_failed", detail: String(err?.message ?? err).slice(0, 200) }, 500);
  }
}

async function payCheckout(request, env) {
  return json({ error: "not_for_sale", detail: "sales are not enabled for this site yet" }, 400);
}

async function payPortal(request, env) {
  return json({ error: "not_for_sale" }, 400);
}

async function payReturn(request, env) {
  return json({ error: "not_for_sale" }, 400);
}

async function payStatus(request, env) {
  const key = env.PAYMENT_SECRET_KEY;
  const live = typeof key === "string" && (key.startsWith("sk_live_") || key.startsWith("rk_live_"));
  return json({ keysBound: Boolean(key), mode: live ? "live" : "test", ready: false, project: env.SHIPSITE_PROJECT_ID ?? null, products: [] });
}

async function contact(request, env) {
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  let body;
  try { body = await request.json(); } catch { return json({ error: "bad_request" }, 400); }
  const email = String(body?.email ?? "").trim();
  const message = String(body?.message ?? "").trim();
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !message || message.length > 5000) {
    return json({ error: "bad_request", detail: "a valid email and a message are required" }, 400);
  }
  const ip = request.headers.get("CF-Connecting-IP") ?? "unknown";
  const windowStart = new Date(Date.now() - 10 * 60 * 1000).toISOString();
  const recent = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM shipsite_contact_messages WHERE ip_hash = ? AND created_at > ?"
  ).bind(await digest(ip), windowStart).first();
  if ((recent?.n ?? 0) >= 3) return json({ error: "rate_limited", detail: "too many messages, try again later" }, 429);
  await env.DB.prepare(
    "INSERT INTO shipsite_contact_messages (id, email, subject, message, ip_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)"
  ).bind(crypto.randomUUID(), email.slice(0, 200), String(body?.subject ?? "").slice(0, 200), message, await digest(ip), new Date().toISOString()).run();
  return json({ ok: true, stored: true });
}

async function digest(value) {
  const bytes = new TextEncoder().encode("wtmd:" + value);
  const mac = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(mac), n => n.toString(16).padStart(2, "0")).join("");
}

async function siteEvents(request, env) {
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  let body;
  try { body = await request.json(); } catch { return json({ error: "bad_request" }, 400); }
  const name = String(body?.name ?? "").slice(0, 80);
  if (!name) return json({ error: "bad_request" }, 400);
  const props = body?.props && typeof body.props === "object" ? body.props : {};
  // Aggregate mode: never retain the session id.
  const bytes = new TextEncoder().encode(JSON.stringify([name, Date.now(), Math.random()]));
  const mac = await crypto.subtle.digest("SHA-256", bytes);
  const id = "evs_" + Array.from(new Uint8Array(mac).slice(0, 8), n => n.toString(16).padStart(2, "0")).join("");
  await env.DB.prepare("INSERT INTO shipsite_events (id, occurred_at, name, path, props, sid) VALUES (?, ?, ?, ?, ?, '')")
    .bind(id, new Date().toISOString(), name, String(body?.path ?? "/").slice(0, 200), JSON.stringify(props)).run();
  return json({ ok: true }, 200);
}

export async function handleApi(request, env, ctx) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "") || "/";
  const method = request.method.toUpperCase();
  const route = method + " " + path;
  if (path === "/api/auth/config" && method === "GET") return authConfig();
  if (path === "/api/auth/me") return method === "GET" ? authMe(request, env) : json({ error: "method_not_allowed" }, 405);
  if (path === "/api/auth/logout") return method === "POST" ? authLogout(request, env) : json({ error: "method_not_allowed" }, 405);
  if (path.startsWith("/api/auth/google/start")) return authStart(request);
  if (path === "/api/fetch") return method === "POST" ? fetchPage(request) : json({ error: "method_not_allowed" }, 405);
  if (path === "/api/crawl") return method === "POST" ? crawl(request, env) : json({ error: "method_not_allowed" }, 405);
  if (path === "/api/docs-crawl") return method === "POST" ? doDocsCrawl(request, env, ctx) : json({ error: "method_not_allowed" }, 405);
  if (path.startsWith("/api/docs-crawl/") && method === "GET") return docsJob(request, env, path.slice("/api/docs-crawl/".length));
  if (path === "/api/llms-txt") return method === "POST" ? llmsTxt(request, env) : json({ error: "method_not_allowed" }, 405);
  if (path === "/api/pay/plan") return payPlan(request, env);
  if (path === "/api/pay/webhook") return method === "POST" ? payWebhook(request, env) : json({ error: "method_not_allowed" }, 405);
  if (path === "/api/pay/checkout") return payCheckout(request, env);
  if (path === "/api/pay/return") return payReturn(request, env);
  if (path === "/api/pay/portal") return payPortal(request, env);
  if (path === "/api/pay/status") return payStatus(request, env);
  if (path === "/api/contact" || path === "/api/_site/contact") return contact(request, env);
  if (path === "/api/_site/events") return siteEvents(request, env);
  if (path.startsWith("/api/")) return json({ error: "not_found" }, 404);
  return null;
}
