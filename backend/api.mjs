// Website to MD — site's own /api surface, served by worker.mjs.
// Contract: .shipsite-plan/backend-contract.md. crawl_page is the only
// metered unit; the browser-side converters never call these routes.
import { htmlToMarkdown } from "./markdown.mjs";

const MAX_BYTES = 1_500_000; // outbound fetch budget per page
const FETCH_TIMEOUT_MS = 20_000;
const MAX_REDIRECTS = 5;

function json(body, status, extraHeaders) {
  const headers = new Headers({ "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  if (extraHeaders) for (const [k, v] of extraHeaders) headers.set(k, v);
  return new Response(JSON.stringify(body), { status, headers });
}

function sessionId(request, env) {
  const cookie = request.headers.get("Cookie") ?? "";
  const m = /(?:^|;\s*)wtmd_session=([^;]+)/.exec(cookie);
  if (!m) return null;
  // Sessions are minted only by the Google sign-in flow. No keys yet means
  // no valid session value can exist; treat anything unsigned as absent.
  return null;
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

async function payWebhook(request, env) {
  const secret = env.PAYMENT_SECRET_KEY;
  const signature = request.headers.get("X-Webhook-Signature") ?? request.headers.get("Stripe-Signature");
  if (!secret || !signature) return json({ error: "bad_signature" }, 400);
  const body = await request.text();
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body));
  const expected = Array.from(new Uint8Array(mac), n => n.toString(16).padStart(2, "0")).join("");
  if (expected !== signature) return json({ error: "bad_signature" }, 400);
  // Verified webhooks are only produced by this site's own checkout, which
  // does not exist while sales are paused; nothing to grant.
  return json({ ok: true, ignored: true }, 200);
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
