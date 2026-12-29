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

// ---------- session handlers (fallback when the platform broker is unbound) ----------
// lib/shipsite-auth.mjs serves /api/auth/me and /api/auth/logout itself when
// the unified Google broker is bound; these handlers run only when it returns
// null, and read the same shipsite_sessions rows the module writes.
function shipsiteSessionToken(request) {
  const cookie = request.headers.get("Cookie") ?? "";
  const m = /(?:^|;\s*)shipsite_session=([^;]+)/.exec(cookie);
  return m ? decodeURIComponent(m[1]) : null;
}

async function tokenHashHex(token) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return Array.from(new Uint8Array(bytes), n => n.toString(16).padStart(2, "0")).join("");
}

async function authMe(request, env) {
  const token = shipsiteSessionToken(request);
  if (!token || !env.DB) return json({ signedIn: false }, 401);
  try {
    const row = await env.DB.prepare(
      "SELECT id, user_sub, user_email, expires_at FROM shipsite_sessions WHERE token_hash = ? LIMIT 1"
    ).bind(await tokenHashHex(token)).first();
    if (!row) return json({ signedIn: false }, 401);
    let expMs = typeof row.expires_at === "number" ? row.expires_at : Date.parse(String(row.expires_at || ""));
    if (typeof row.expires_at === "number" && expMs < 1e12) expMs *= 1000;
    if (!Number.isFinite(expMs) || expMs <= Date.now()) return json({ signedIn: false }, 401);
    let name = null, picture = null;
    try {
      const identity = await env.DB.prepare(
        "SELECT name, picture FROM shipsite_bridge_identities WHERE user_sub = ? LIMIT 1"
      ).bind(row.user_sub).first();
      if (identity) { name = identity.name || null; picture = identity.picture || null; }
    } catch { /* identity table optional */ }
    let plan = "free", subscription = false;
    try {
      const ent = await env.DB.prepare(
        "SELECT tier FROM shipsite_plans WHERE client_ref = ? AND status = 'active' ORDER BY current_period_end DESC LIMIT 1"
      ).bind(row.id).first();
      if (ent && ent.tier) { plan = String(ent.tier); subscription = true; }
    } catch { /* plan table optional */ }
    return json({ signedIn: true, user: { email: row.user_email, name, picture }, plan, subscription }, 200);
  } catch {
    return json({ signedIn: false }, 401);
  }
}

async function authLogout(request, env) {
  const token = shipsiteSessionToken(request);
  if (token && env.DB) {
    try {
      await env.DB.prepare("DELETE FROM shipsite_sessions WHERE token_hash = ?").bind(await tokenHashHex(token)).run();
    } catch { /* best-effort session cleanup */ }
  }
  const headers = new Headers({ "Cache-Control": "no-store", Pragma: "no-cache" });
  headers.append("Set-Cookie", "shipsite_session=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax");
  headers.append("Set-Cookie", "shipsite_session_hint=; Path=/; Max-Age=0; SameSite=Lax");
  const accept = request.headers.get("Accept") ?? "";
  const wantsJson = accept.includes("application/json") || request.headers.get("X-Requested-With") === "fetch" ||
    (request.headers.get("sec-fetch-mode") || "").toLowerCase() !== "navigate" && request.method === "POST";
  if (wantsJson) {
    headers.set("Content-Type", "application/json; charset=utf-8");
    return new Response(JSON.stringify({ ok: true }), { status: 200, headers });
  }
  headers.set("Location", "/");
  return new Response(null, { status: 303, headers });
}

// No provider configured: sign-in is unavailable on this site, never a dead
// link. Browser navigation redirects back with the reason; fetch gets a 409.
async function authUnavailable(request) {
  const accept = request.headers.get("Accept") ?? "";
  const wantsJson = accept.includes("application/json") || request.headers.get("X-Requested-With") === "fetch" ||
    new URL(request.url).searchParams.get("format") === "json";
  if (wantsJson) return json({ error: "google_auth_not_configured" }, 409);
  return new Response(null, { status: 302, headers: { Location: "/?sign_in=google_auth_not_configured", "Cache-Control": "no-store" } });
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

function parseStripeSignatureHeader(header) {
  const out = {};
  for (const part of header.split(",")) {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}

async function verifyStripeSignature(request, body, secret) {
  if (!secret || typeof body !== "string") return false;
  const header = request.headers.get("Stripe-Signature");
  if (!header) return false;
  const parsed = parseStripeSignatureHeader(header);
  const timestamp = parsed.t;
  const signature = parsed.v1;
  if (!timestamp || !signature) return false;
  const age = Math.abs(Date.now() / 1000 - Number(timestamp));
  if (!Number.isFinite(age) || age > 600) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${timestamp}.${body}`));
  const expected = Array.from(new Uint8Array(mac), n => n.toString(16).padStart(2, "0")).join("");
  return expected === signature;
}

function stripeEventProjectOk(event, env) {
  // Only events carrying this project's tag may grant anything here.
  const metadata = event?.data?.object?.metadata ?? {};
  const tagged = metadata.shipsite_project_id;
  const expected = env.SHIPSITE_PROJECT_ID ?? "";
  if (!expected) return false;
  // Untagged legacy events from this account's own checkout are accepted;
  // a tag naming another project never is.
  return tagged == null || tagged === "" || String(tagged) === expected;
}

function entitlementPeriodEnd(seconds) {
  return typeof seconds === "number" && seconds > 0 ? seconds : null;
}

// Shared Stripe fulfillment. `event` is ALREADY VERIFIED: no signature or
// relay-secret check happens here. Both /api/pay/webhook and /api/pay/relay
// (via worker.mjs's handleShipsiteRelay mount) call it, and both dedupe on
// the Stripe event id through shipsite_fulfilled_events, so a retry on
// either path grants once. Returns true only after the DB writes commit;
// throws on failure so the caller answers with its failure status.
export async function fulfillStripeEvent(event, env) {
  if (!env?.DB) throw new Error("fulfillment_db_missing");
  const type = String(event?.type ?? "");
  const eventId = typeof event?.id === "string" ? event.id : "";
  if (!eventId) return false;
  const object = event?.data?.object ?? {};
  const metadata = object.metadata ?? {};
  const projectId = env.SHIPSITE_PROJECT_ID ?? "";
  const nowMs = Date.now();

  // Facts preserved across paths: order, buyer, tier, price/currency,
  // amount, livemode, subscription, refunds, entitlements.
  const orderId = typeof metadata.order_id === "string" && metadata.order_id ? metadata.order_id : null;
  const tierId = typeof metadata.shipsite_tier_id === "string" && metadata.shipsite_tier_id ? metadata.shipsite_tier_id : null;
  const seen = await env.DB.prepare("SELECT event_id FROM shipsite_fulfilled_events WHERE event_id = ?").bind(eventId).first();
  if (seen) return true;

  const writes = [];
  const stampOrder = (orderIdToStamp, fields) => {
    if (!orderIdToStamp) return;
    writes.push(env.DB.prepare(
      `INSERT INTO shipsite_orders (order_id, provider, provider_order_id, stripe_event_id, tier, period, buyer_email, currency, amount_paid, livemode, status, subscription_id, current_period_end, project_id, updated_at)
       VALUES (?, 'stripe', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(order_id) DO UPDATE SET
         stripe_event_id = excluded.stripe_event_id, tier = excluded.tier, status = excluded.status,
         subscription_id = COALESCE(excluded.subscription_id, shipsite_orders.subscription_id),
         current_period_end = COALESCE(excluded.current_period_end, shipsite_orders.current_period_end),
         updated_at = excluded.updated_at`
    ).bind(
      orderIdToStamp,
      object.id ?? null,
      eventId,
      fields.tier ?? null,
      fields.period ?? null,
      fields.buyerEmail ?? null,
      fields.currency ?? null,
      typeof fields.amountPaid === "number" ? fields.amountPaid : null,
      event.livemode ? 1 : 0,
      fields.status ?? null,
      fields.subscriptionId ?? null,
      fields.periodEnd ?? null,
      projectId,
      nowMs
    ));
  };

  let granted = false;

  if (type === "checkout.session.completed" || type === "checkout.session.async_payment_succeeded") {
    if (!stripeEventProjectOk(event, env)) return true; // acknowledged, no side effect
    const amountTotal = typeof object.amount_total === "number" ? object.amount_total : null;
    const currency = typeof object.currency === "string" ? object.currency.toLowerCase() : null;
    const buyerEmail = object.customer_details?.email ?? object.customer_email ?? null;
    const subscriptionId = typeof object.subscription === "string" && object.subscription ? object.subscription : null;
    // Cash paid events only: no_payment_required never counts as a paid write.
    const paid = object.payment_status === "paid";
    // A grant needs a local order this project created, matching this exact
    // session's tier, currency, amount and buyer — never inferred from the
    // event's own metadata alone.
    let order = null;
    if (orderId) {
      order = await env.DB.prepare(
        "SELECT order_id, project_id, tier, currency, amount_paid, buyer_email, status FROM shipsite_orders WHERE order_id = ? AND provider = 'stripe'"
      ).bind(orderId).first();
    }
    const orderVerified = Boolean(
      order && order.project_id === projectId &&
      tierId && order.tier === tierId &&
      currency && String(order.currency ?? "").toLowerCase() === currency &&
      typeof amountTotal === "number" && order.amount_paid === amountTotal &&
      (!buyerEmail || !order.buyer_email || String(order.buyer_email).toLowerCase() === String(buyerEmail).toLowerCase())
    );
    stampOrder(orderId, {
      tier: tierId, period: typeof metadata.period === "string" ? metadata.period : null,
      buyerEmail, currency, amountPaid: amountTotal,
      status: paid ? (orderVerified ? "paid" : "pending") : "pending",
      subscriptionId, periodEnd: null
    });
    if (paid && orderVerified) {
      // Entitlement: one active plan row per order (client_ref = order id),
      // granted idempotently in the same write batch as the order stamp and
      // the dedupe receipt.
      writes.push(env.DB.prepare(
        `INSERT INTO shipsite_plans (client_ref, tier, status, provider, provider_order_id, current_period_end, updated_at)
         VALUES (?, ?, 'active', 'stripe', ?, ?, ?)
         ON CONFLICT(client_ref) DO UPDATE SET tier = excluded.tier, status = 'active', updated_at = excluded.updated_at`
      ).bind(orderId, tierId, object.id ?? null, null, nowMs));
      granted = true;
    }
  } else if (type === "customer.subscription.created" || type === "customer.subscription.updated") {
    if (!stripeEventProjectOk(event, env)) return true;
    // Status alone never grants access: subscription.active (or trialing) is
    // not a payment. The plan only turns active when this project's own order
    // for the subscription was already verified paid — same project, same
    // livemode, matching tier — via the verified checkout.session.completed
    // path (amount, currency and buyer checked against the local order there).
    // A promised trial is preserved separately as its own 'trialing' state.
    const subStatus = object.status;
    const periodEnd = entitlementPeriodEnd(object.current_period_end);
    const buyerEmail = object.metadata?.buyer_email ?? null;
    let verifiedPaid = false;
    if (orderId) {
      const order = await env.DB.prepare(
        "SELECT order_id, project_id, tier, livemode, status FROM shipsite_orders WHERE order_id = ? AND provider = 'stripe'"
      ).bind(orderId).first();
      verifiedPaid = Boolean(
        order && order.project_id === projectId &&
        order.status === "paid" &&
        tierId && order.tier === tierId &&
        (event.livemode ? 1 : 0) === order.livemode
      );
    }
    if (orderId) {
      stampOrder(orderId, {
        tier: tierId, buyerEmail,
        status: verifiedPaid ? "paid" : subStatus,
        subscriptionId: object.id ?? null, periodEnd
      });
    }
    if (tierId) {
      const ref = orderId ?? `${projectId}:${object.id}`;
      const planStatus = verifiedPaid ? "active" : (subStatus === "trialing" ? "trialing" : "canceled");
      writes.push(env.DB.prepare(
        `INSERT INTO shipsite_plans (client_ref, tier, status, provider, provider_order_id, current_period_end, updated_at)
         VALUES (?, ?, ?, 'stripe', ?, ?, ?)
         ON CONFLICT(client_ref) DO UPDATE SET tier = excluded.tier, status = excluded.status, current_period_end = excluded.current_period_end, updated_at = excluded.updated_at`
      ).bind(ref, tierId, planStatus, object.id ?? null, periodEnd, nowMs));
      granted = verifiedPaid;
    }
  } else if (type === "customer.subscription.deleted") {
    if (!stripeEventProjectOk(event, env)) return true;
    if (orderId) {
      stampOrder(orderId, { status: "canceled", subscriptionId: object.id ?? null, tier: tierId });
    }
    if (tierId) {
      const ref = orderId ?? `${projectId}:${object.id}`;
      writes.push(env.DB.prepare(
        `UPDATE shipsite_plans SET status = 'canceled', updated_at = ? WHERE client_ref = ?`
      ).bind(nowMs, ref));
    }
    granted = true;
  } else if (type === "invoice.paid" || type === "invoice.payment_succeeded") {
    if (!stripeEventProjectOk(event, env)) return true;
    // Only a genuinely paid invoice (payment_status=paid, non-zero amount)
    // may mark its plan active; a draft/uncollectible invoice grants nothing.
    // The ref matches the row the verified checkout or subscription path
    // created (UPDATE only — this branch never stands up a new plan row).
    const invoicePaid =
      (object.status === "paid" || object.paid === true) &&
      Number(object.amount_paid ?? 0) > 0;
    const periodEnd = entitlementPeriodEnd(object.period_end ?? object.lines?.data?.[0]?.period?.end);
    const ref = typeof object.subscription === "string" ? `${projectId}:${object.subscription}` : orderId;
    if (ref && invoicePaid) {
      writes.push(env.DB.prepare(
        `UPDATE shipsite_plans SET status = 'active', current_period_end = COALESCE(?, current_period_end), updated_at = ? WHERE client_ref = ?`
      ).bind(periodEnd, nowMs, ref));
    }
    if (orderId && invoicePaid) {
      stampOrder(orderId, { status: "paid", tier: tierId, periodEnd });
    }
    granted = invoicePaid;
  } else if (type === "charge.refunded" || type === "refund.updated" || type === "refund.created") {
    if (!stripeEventProjectOk(event, env)) return true;
    const refunded = type !== "refund.created" || object.status === "succeeded";
    if (refunded) {
      if (orderId) {
        stampOrder(orderId, { status: "refunded", tier: tierId });
        writes.push(env.DB.prepare(
          `UPDATE shipsite_plans SET status = 'refunded', updated_at = ? WHERE client_ref = ?`
        ).bind(nowMs, orderId));
      } else {
        // No order reference: never grant or ungrant from a bare refund event.
        writes.push(env.DB.prepare(`SELECT 1`));
      }
      granted = true;
    }
  } else {
    // Unrelated notification: acknowledged without side effects.
    return true;
  }

  writes.push(env.DB.prepare(
    "INSERT OR IGNORE INTO shipsite_fulfilled_events (event_id, kind, processed_at) VALUES (?, ?, ?)"
  ).bind(eventId, type, nowMs));

  if (!granted && writes.length === 1) {
    // No order to record (e.g. a lifecycle event with no local reference):
    // still record the receipt so retries dedupe.
    await env.DB.prepare(
      "INSERT OR IGNORE INTO shipsite_fulfilled_events (event_id, kind, processed_at) VALUES (?, ?, ?)"
    ).bind(eventId, type, nowMs).run();
    return true;
  }

  await env.DB.batch(writes);
  return true;
}

async function payWebhook(request, env) {
  const secret = env.STRIPE_WEBHOOK_SECRET;
  const body = await request.text();
  const verified = await verifyStripeSignature(request, body, secret);
  if (!verified) return json({ error: "bad_signature" }, 400);
  let event;
  try { event = JSON.parse(body); } catch { return json({ error: "bad_payload" }, 400); }
  try {
    const ok = await fulfillStripeEvent(event, env);
    if (!ok) return json({ error: "fulfillment_unconfirmed" }, 503);
  } catch {
    return json({ error: "fulfillment_exception" }, 503);
  }
  // {received:true} only after the DB writes committed.
  return json({ received: true }, 200);
}

// --- Checkout (Stripe hosted, tagged with this project's ids) ---

// The approved pricing contract: tier id -> amount and billing interval.
const PAY_TIERS = {
  "pro": { usd: 9, interval: "month" },
  "pro-annual": { usd: 86, interval: "year" },
  "team": { usd: 29, interval: "month" },
  "team-annual": { usd: 290, interval: "year" }
};

function payKey(env) {
  if (typeof env.PAYMENT_SECRET_KEY === "string" && env.PAYMENT_SECRET_KEY) return env.PAYMENT_SECRET_KEY;
  if (typeof env.PAYMENT_TEST_SECRET_KEY === "string" && env.PAYMENT_TEST_SECRET_KEY) return env.PAYMENT_TEST_SECRET_KEY;
  return null;
}

function payMode(key) {
  return typeof key === "string" && (key.startsWith("sk_live_") || key.startsWith("rk_live_")) ? "live" : "test";
}

function isBrowserNavigation(request) {
  const accept = request.headers.get("Accept") ?? "";
  const fetchMode = request.headers.get("Sec-Fetch-Mode") ?? "";
  return accept.includes("text/html") && fetchMode === "navigate";
}

function checkoutUnavailable(request, status) {
  if (isBrowserNavigation(request)) {
    const origin = new URL(request.url).origin;
    return Response.redirect(`${origin}/pricing/?checkout=unavailable`, 303);
  }
  return json({ error: "not_for_sale", detail: status ?? "sales are not enabled for this site yet" }, 400);
}

async function stripeApi(key, path, params) {
  const headers = { Authorization: `Bearer ${key}` };
  let url = `https://api.stripe.com/v1/${path}`;
  let body;
  if (params) {
    headers["Content-Type"] = "application/x-www-form-urlencoded";
    body = new URLSearchParams(params).toString();
  }
  const res = await fetch(url, { method: params ? "POST" : "GET", headers, body });
  let data = null;
  try { data = await res.json(); } catch { /* leave null */ }
  return { ok: res.ok, data };
}

// The active price this project tagged for the tier, checked against the
// contract amount and interval; null when missing or mismatched.
async function findTierPrice(key, tier, env) {
  const spec = PAY_TIERS[tier];
  if (!spec) return null;
  const project = env.SHIPSITE_PROJECT_ID ?? "";
  const query = `metadata['shipsite_project_id']:'${project}' AND metadata['shipsite_tier_id']:'${tier}' AND active:'true'`;
  const res = await stripeApi(key, `prices/search?query=${encodeURIComponent(query)}&limit=10`);
  for (const price of res.data?.data ?? []) {
    const recurring = price.recurring ?? {};
    if (price.unit_amount === spec.usd * 100 && price.currency === "usd" &&
        recurring.interval === spec.interval && recurring.interval_count === 1) {
      return price.id;
    }
  }
  return null;
}

async function payCheckout(request, env) {
  const key = payKey(env);
  const url = new URL(request.url);
  const plan = url.searchParams.get("plan") ?? "";
  if (!PAY_TIERS[plan]) return checkoutUnavailable(request, "unknown_plan");
  if (!key || !env.DB) return checkoutUnavailable(request);
  const priceId = await findTierPrice(key, plan, env);
  if (!priceId) return checkoutUnavailable(request, "price_missing");

  const spec = PAY_TIERS[plan];
  const orderId = crypto.randomUUID();
  const origin = url.origin;
  const nowMs = Date.now();
  // The pending order is persisted BEFORE the session is created, so a
  // verified callback always finds the row it must match.
  try {
    await env.DB.prepare(
      `INSERT INTO shipsite_orders (order_id, provider, tier, period, currency, amount_paid, livemode, status, project_id, updated_at)
       VALUES (?, 'stripe', ?, ?, 'usd', ?, ?, 'pending', ?, ?)`
    ).bind(orderId, plan, spec.interval, spec.usd * 100, payMode(key) === "live" ? 1 : 0, env.SHIPSITE_PROJECT_ID ?? "", nowMs).run();
  } catch {
    return checkoutUnavailable(request, "order_storage_failed");
  }

  const metadata = {
    order_id: orderId,
    shipsite_project_id: env.SHIPSITE_PROJECT_ID ?? "",
    shipsite_tier_id: plan,
    period: spec.interval
  };
  const params = {
    mode: "subscription",
    "line_items[0][price]": priceId,
    "line_items[0][quantity]": "1",
    client_reference_id: orderId,
    success_url: `${origin}/api/pay/return?order=${orderId}&session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${origin}/pricing/?checkout=canceled`,
    "metadata[order_id]": orderId,
    "metadata[shipsite_project_id]": metadata.shipsite_project_id,
    "metadata[shipsite_tier_id]": plan,
    "metadata[period]": spec.interval,
    "subscription_data[metadata][order_id]": orderId,
    "subscription_data[metadata][shipsite_project_id]": metadata.shipsite_project_id,
    "subscription_data[metadata][shipsite_tier_id]": plan
  };
  const res = await stripeApi(key, "checkout/sessions", params);
  const sessionUrl = res.data?.url;
  if (!res.ok || typeof sessionUrl !== "string") {
    return checkoutUnavailable(request, "checkout_failed");
  }
  if (isBrowserNavigation(request)) return Response.redirect(sessionUrl, 303);
  return json({ url: sessionUrl, order_id: orderId }, 200);
}

// The hosted checkout's success landing: retrieve the exact original session
// server-side, verify it against the pending local order, then grant with the
// same idempotent write the webhook uses. Always ends in a page, never JSON.
async function payReturn(request, env) {
  const key = payKey(env);
  const url = new URL(request.url);
  const origin = url.origin;
  const back = (state) => Response.redirect(`${origin}/pricing/?checkout=${state}`, 303);
  const orderId = url.searchParams.get("order") ?? "";
  const sessionId = url.searchParams.get("session_id") ?? "";
  if (!key || !env.DB || !orderId || !sessionId || !sessionId.startsWith("cs_")) return back("canceled");
  const res = await stripeApi(key, `checkout/sessions/${encodeURIComponent(sessionId)}`);
  const session = res.data;
  if (!res.ok || !session) return back("unverified");
  const meta = session.metadata ?? {};
  if (meta.order_id !== orderId || meta.shipsite_project_id !== (env.SHIPSITE_PROJECT_ID ?? "")) return back("unverified");

  const order = await env.DB.prepare(
    "SELECT order_id, project_id, tier, currency, amount_paid, status FROM shipsite_orders WHERE order_id = ? AND provider = 'stripe'"
  ).bind(orderId).first();
  if (!order || order.project_id !== (env.SHIPSITE_PROJECT_ID ?? "")) return back("unverified");

  if (session.payment_status === "paid") {
    const paidOk = order.tier === meta.shipsite_tier_id &&
      typeof session.amount_total === "number" && order.amount_paid === session.amount_total &&
      String(order.currency ?? "") === String(session.currency ?? "").toLowerCase();
    const nowMs = Date.now();
    if (paidOk) {
      await env.DB.batch([
        env.DB.prepare(
          `UPDATE shipsite_orders SET status = 'paid', provider_order_id = ?, subscription_id = ?, updated_at = ? WHERE order_id = ?`
        ).bind(session.id ?? null, typeof session.subscription === "string" ? session.subscription : null, nowMs, orderId),
        env.DB.prepare(
          `INSERT INTO shipsite_plans (client_ref, tier, status, provider, provider_order_id, current_period_end, updated_at)
           VALUES (?, ?, 'active', 'stripe', ?, ?, ?)
           ON CONFLICT(client_ref) DO UPDATE SET tier = excluded.tier, status = 'active', updated_at = excluded.updated_at`
        ).bind(orderId, meta.shipsite_tier_id, session.id ?? null, null, nowMs)
      ]);
      return back("paid");
    }
    return back("mismatch");
  }
  if (session.payment_status === "unpaid") return back("pending");
  return back("canceled");
}

async function payPortal(request, env) {
  if (!payKey(env)) return json({ error: "not_for_sale" }, 400);
  return json({ error: "portal_unavailable" }, 400);
}

async function payStatus(request, env) {
  const key = payKey(env);
  const mode = payMode(key);
  const products = [];
  if (key) {
    const project = env.SHIPSITE_PROJECT_ID ?? "";
    const query = `metadata['shipsite_project_id']:'${project}' AND active:'true'`;
    const res = await stripeApi(key, `prices/search?query=${encodeURIComponent(query)}&limit=20`);
    for (const price of res.data?.data ?? []) {
      const tier = price.metadata?.shipsite_tier_id;
      if (tier) products.push({ tier, price: price.id, unit_amount: price.unit_amount, interval: price.recurring?.interval ?? null });
    }
  }
  return json({
    keysBound: Boolean(key),
    mode,
    ready: Boolean(key) && products.length > 0,
    project: env.SHIPSITE_PROJECT_ID ?? null,
    products
  });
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
  if (!env.DB || typeof env.DB.batch !== "function") return json({ error: "storage_unavailable" }, 503);
  // The production form has a numeric key and stores email, message and
  // Unix time. Keep the rolling limit in the existing usage buckets so
  // neither the address nor a rate-limit identifier enters the inbox.
  const now = Date.now();
  const span = 600000;
  const period = Math.floor(now / span);
  const ip = request.headers.get("CF-Connecting-IP") ?? "unknown";
  const contactKey = async at => "contact:v1:" + await digest("form:" + at + ":" + ip);
  const [current, previous] = await Promise.all([contactKey(period), contactKey(period - 1)]);
  const bucket = "form:" + crypto.randomUUID();
  try {
    // The second insert only sees a ticket from this request. The two
    // writes commit together even when multiple tabs submit at once.
    const [, ticket, stored] = await env.DB.batch([
      env.DB.prepare(
        "DELETE FROM usage_counters WHERE subject GLOB 'contact:v1:*' AND bucket GLOB 'form:*' AND updated_at <= ?"
      ).bind(now - span),
      env.DB.prepare(
        "INSERT INTO usage_counters (subject, bucket, count, updated_at) " +
        "SELECT ?, ?, 1, ? WHERE (SELECT COUNT(*) FROM usage_counters " +
        "WHERE subject IN (?, ?) AND bucket GLOB 'form:*' AND updated_at > ?) < 3"
      ).bind(current, bucket, now, current, previous, now - span),
      env.DB.prepare(
        "INSERT INTO shipsite_contact_messages (email, message, created_at) " +
        "SELECT ?, ?, ? WHERE EXISTS (SELECT 1 FROM usage_counters WHERE subject = ? AND bucket = ?)"
      ).bind(email.slice(0, 200), message, Math.floor(now / 1000), current, bucket),
    ]);
    if (!ticket?.success || !stored?.success) return json({ error: "storage_unavailable" }, 503);
    if (ticket.meta?.changes === 0 && stored.meta?.changes === 0) {
      return json({ error: "rate_limited", detail: "too many messages, try again later" }, 429);
    }
    if (ticket.meta?.changes !== 1 || stored.meta?.changes !== 1) return json({ error: "storage_unavailable" }, 503);
  } catch {
    return json({ error: "storage_unavailable" }, 503);
  }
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
  if (path === "/api/auth/me" && method === "GET") return authMe(request, env);
  if (path === "/api/auth/logout") return authLogout(request, env);
  if (path.startsWith("/api/auth/google/start")) return authStart(request);
  // The callback runs only when the platform broker is unbound
  // (handleShipsiteAuth returned null in worker.mjs); never fall back on a
  // broker error — answer "sign-in unavailable", never a dead link.
  if (path.startsWith("/api/auth/google/callback")) return authUnavailable(request);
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
