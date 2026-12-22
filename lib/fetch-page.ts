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
  | { ok: true; pages: string[]; base: string; capped: boolean }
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

function locs(xml: string, base: URL): string[] {
  const out: string[] = [];
  const re = /<loc>\s*([^<]+?)\s*<\/loc>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null) {
    const u = m[1];
    if (/\.(jpe?g|png|gif|webp|svg|pdf|zip|mp4|mp3|xml|css|js)$/i.test(u)) continue;
    if (sameSite(u, base)) out.push(u);
  }
  return out;
}

/** Discover the documentation pages of a site: a sitemap.xml when the visitor
 * gives one, otherwise the links inside the page they gave. */
export async function discoverPages(input: string): Promise<DiscoverResult> {
  let parsed: URL;
  try {
    parsed = new URL(input.trim());
  } catch {
    return { ok: false, kind: "invalid" };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return { ok: false, kind: "invalid" };
  const looksLikeSitemap = /sitemap[^/]*\.xml$/i.test(parsed.pathname) || parsed.pathname.endsWith(".xml");
  const root = looksLikeSitemap ? parsed : parsed;
  const fetched = await fetchPage(root.href);
  if (!fetched.ok) return fetched;
  let candidates: string[] = [];
  if (looksLikeSitemap || /<urlset|<sitemapindex/i.test(fetched.html)) {
    candidates = locs(fetched.html, parsed);
  } else {
    const re = /href=["']([^"'#]+)["']/gi;
    let m: RegExpExecArray | null;
    while ((m = re.exec(fetched.html)) !== null) {
      let abs: string;
      try {
        abs = new URL(m[1], fetched.finalUrl).href;
      } catch {
        continue;
      }
      if (!sameSite(abs, parsed)) continue;
      if (/\.(jpe?g|png|gif|webp|svg|pdf|zip|mp4|mp3|css|js|xml|ico|woff2?)$/i.test(abs)) continue;
      if (abs.replace(/\/$/, "") === fetched.finalUrl.replace(/\/$/, "")) continue;
      candidates.push(abs);
    }
    // Not a docs index? Fall back to the site's sitemap.
    if (candidates.length < 2 && !looksLikeSitemap) {
      const sm = await fetchPage(new URL("/sitemap.xml", parsed.origin).href);
      if (sm.ok) candidates = locs(sm.html, parsed);
    }
  }
  const seen = new Set<string>();
  const pages: string[] = [];
  let capped = false;
  for (const c of candidates) {
    if (pages.length >= DOCS_PAGE_LIMIT) {
      if (c) capped = true;
      break;
    }
    const key = c.replace(/\/$/, "");
    if (seen.has(key)) continue;
    seen.add(key);
    pages.push(c);
  }
  return { ok: true, pages, base: fetched.finalUrl, capped };
}
