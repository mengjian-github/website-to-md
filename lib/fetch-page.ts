// Shared client-side helpers for the URL tools: the Worker fetches the public
// page (it is the only origin that can, without a key or a sign-in) and hands
// the HTML back; the conversion itself runs in the browser on the visitor's
// own device.

export type FetchResult =
  | { ok: true; html: string; finalUrl: string; blocked: string | null }
  | { ok: false; kind: "invalid" | "private" | "status" | "network" };

export async function fetchPage(url: string): Promise<FetchResult> {
  let parsed: URL;
  try {
    parsed = new URL(url.trim());
  } catch {
    return { ok: false, kind: "invalid" };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return { ok: false, kind: "invalid" };
  let res: Response;
  try {
    res = await fetch("/api/fetch", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url: parsed.href }),
    });
  } catch {
    return { ok: false, kind: "network" };
  }
  if (res.status === 401 || res.status === 403) return { ok: false, kind: "private" };
  if (!res.ok) return { ok: false, kind: "status" };
  const data = (await res.json().catch(() => null)) as
    | { html?: string; finalUrl?: string; blocked?: string | null }
    | null;
  if (typeof data?.html !== "string" || !data.html) return { ok: false, kind: "status" };
  return { ok: true, html: data.html, finalUrl: data.finalUrl || parsed.href, blocked: data.blocked ?? null };
}

export function pageTitle(html: string, fallback: string): string {
  const match = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  if (!match) return fallback;
  const text = match[1].replace(/\s+/g, " ").trim();
  return text || fallback;
}

/** First visible paragraph / description line of a page, for llms.txt summaries. */
export function pageDescription(html: string, fallback: string): string {
  const metaDesc = /<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i.exec(html);
  if (metaDesc && metaDesc[1].trim()) return metaDesc[1].replace(/\s+/g, " ").trim();
  const blocks = html.replace(/<(script|style|noscript|svg|head)[\s\S]*?<\/\1>/gi, "")
    .match(/<(?:p|li|h[1-6])[^>]*>([\s\S]*?)<\/(?:p|li|h[1-6])>/i);
  if (blocks) {
    const text = blocks[1].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    if (text.length >= 20) return text.slice(0, 220);
  }
  return fallback;
}

export type DiscoverResult =
  | { ok: true; pages: string[]; base: string; capped: boolean; seed?: Extract<FetchResult, { ok: true }> }
  | { ok: false; kind: "invalid" | "private" | "status" | "network" };

/** Free runs convert up to this many pages in one run. */
export const DOCS_PAGE_LIMIT = 10;

function sameSite(url: string, base: URL): boolean {
  try {
    const u = new URL(url);
    return (u.protocol === "http:" || u.protocol === "https:") && u.hostname === base.hostname;
  } catch {
    return false;
  }
}

function pageUrl(raw: string, base: URL): string | null {
  if (!raw.trim()) return null;
  try {
    const url = new URL(raw, base);
    if (!sameSite(url.href, base)) return null;
    if (/\.(?:jpe?g|png|gif|webp|avif|svg|pdf|zip|mp[34]|css|m?js|xml|ico|woff2?|webmanifest|json|map)\/?$/i.test(url.pathname)) return null;
    url.hash = "";
    return url.href;
  } catch {
    return null;
  }
}

function locs(xml: string): string[] {
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  if (doc.documentElement.localName !== "urlset") return [];
  return Array.from(doc.getElementsByTagNameNS("*", "loc"))
    .filter((el) => el.parentElement?.localName === "url")
    .map((el) => el.textContent?.trim() || "");
}

/** Keep an explicit HTML page first. A sitemap itself is not a page. */
export async function discoverPages(input: string): Promise<DiscoverResult> {
  let parsed: URL;
  try {
    parsed = new URL(input.trim());
  } catch {
    return { ok: false, kind: "invalid" };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return { ok: false, kind: "invalid" };
  const fetched = await fetchPage(parsed.href);
  if (!fetched.ok) return fetched;
  const base = new URL(fetched.finalUrl, parsed);
  const pages: string[] = [];
  const seen = new Set<string>();
  let capped = false;
  let seed: Extract<FetchResult, { ok: true }> | undefined;
  function add(href: string) {
    const canonical = pageUrl(href, base);
    if (!canonical || !sameSite(canonical, parsed)) return;
    const normalized = new URL(canonical);
    const key = normalized.origin + normalized.pathname.replace(/\/$/, "") + normalized.search;
    if (seen.has(key)) return;
    if (pages.length === DOCS_PAGE_LIMIT) {
      capped = true;
      return;
    }
    seen.add(key);
    pages.push(canonical);
  }
  if (/\.xml$/i.test(base.pathname) || /^\s*(?:<\?xml[^>]*>\s*)?<(?:urlset|sitemapindex)\b/i.test(fetched.html)) {
    locs(fetched.html).forEach(add);
  } else {
    add(base.href);
    // Reuse the HTML fetched for discovery in this run only.
    if (pages.length) seed = fetched;
    // Parse inertly. Metadata links and quoted markup inside scripts are not navigation.
    const template = document.createElement("template");
    template.innerHTML = fetched.html;
    for (const link of Array.from(template.content.querySelectorAll("a[href]"))) {
      add(link.getAttribute("href") || "");
      if (capped) break;
    }
    if (pages.length < 3) {
      const sm = await fetchPage(new URL("/sitemap.xml", parsed.origin).href);
      if (sm.ok) locs(sm.html).forEach(add);
    }
  }
  return { ok: true, pages, base: fetched.finalUrl, capped, seed };
}
