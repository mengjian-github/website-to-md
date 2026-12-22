/**
 * Client-side HTML → Markdown converter.
 *
 * Used both as the site's own `lib/markdown.ts` server module is used by the
 * Worker, and by the browser tools, so the free path never touches a network.
 * Everything the page's copy promises is kept here: headings, nested lists,
 * fenced code with language, tables, image alt text and absolute links, with
 * nav / ads / scripts / unsafe markup dropped.
 */

const SKIP_TAGS = new Set([
  "script", "style", "noscript", "template", "svg", "math", "iframe",
  "object", "embed", "canvas", "audio", "video", "form", "input", "button",
  "select", "textarea", "dialog", "canvas", "link", "meta", "base", "nav",
  "footer", "header", "aside", "form", "button",
]);

const BLOCK_TAGS = new Set([
  "p", "div", "section", "article", "main", "blockquote", "pre", "table",
  "ul", "ol", "dl", "figure", "figcaption", "h1", "h2", "h3", "h4", "h5",
  "h6", "hr", "address", "details", "summary", "form",
]);

export type ToMarkdownOptions = {
  /** Absolute base for resolving relative links and images. */
  baseUrl?: string;
  /** Keep the page's own navigation lists (off by default). */
  keepNav?: boolean;
};

/** HTML → Markdown. Runs in the browser on the visitor's own file. */
export function htmlToMarkdown(html: string, options: ToMarkdownOptions = {}): string {
  const doc = parseHtml(html, options.baseUrl);
  const out = renderChildren(doc.body ?? doc.documentElement, options);
  return tidy(out);
}

/** The plain-text view of the same document, for `url-to-text`. */
export function htmlToText(html: string, options: ToMarkdownOptions = {}): string {
  const doc = parseHtml(html, options.baseUrl);
  const out = renderChildren(doc.body ?? doc.documentElement, { ...options, plain: true });
  return tidyPlain(out);
}

type RenderOptions = ToMarkdownOptions & { plain?: boolean };

function parseHtml(html: string, baseUrl?: string): Document {
  if (typeof DOMParser !== "undefined") {
    const doc = new DOMParser().parseFromString(html, "text/html");
    if (baseUrl) applyBase(doc, baseUrl);
    return doc;
  }
  // Node (tests, server render): a minimal document the renderer can walk.
  const wrapped = `<!doctype html><html><head></head><body>${html}</body></html>`;
  const doc = new DOMParserStub(wrapped) as unknown as Document;
  if (baseUrl) applyBase(doc, baseUrl);
  return doc;
}

function applyBase(doc: Document, baseUrl: string): void {
  const base = doc.createElement("base");
  base.setAttribute("href", baseUrl);
  doc.head?.appendChild(base);
}

/** A tiny HTML parser for non-browser hosts: tag-aware enough for our output. */
class DOMParserStub {
  documentElement: any;
  head: any;
  body: any;
  constructor(html: string) {
    const tree = parseTags(html);
    this.documentElement = tree;
    this.head = { appendChild() {}, children: [] };
    this.body = tree;
  }
  createElement(tag: string) {
    return { tagName: tag.toUpperCase(), setAttribute() {}, appendChild() {} };
  }
}

type StubNode = {
  tagName: string;
  attrs: Record<string, string>;
  childNodes: StubNode[];
  text?: string;
};

const VOID_TAGS = new Set([
  "area", "base", "br", "col", "embed", "hr", "img", "input", "link",
  "meta", "param", "source", "track", "wbr",
]);

function parseTags(html: string): StubNode {
  const root: StubNode = { tagName: "#root", attrs: {}, childNodes: [] };
  const stack: StubNode[] = [root];
  const re = /<!--[\s\S]*?-->|<\/([a-zA-Z][\w:-]*)\s*>|<([a-zA-Z][\w:-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    if (m.index > last) pushText(stack[stack.length - 1], html.slice(last, m.index));
    last = re.lastIndex;
    if (m[0].startsWith("<!--")) continue;
    if (m[1]) {
      for (let i = stack.length - 1; i > 0; i--) {
        if (stack[i].tagName === m[1].toLowerCase()) { stack.length = i; break; }
      }
      continue;
    }
    const tag = m[2].toLowerCase();
    const node: StubNode = { tagName: tag, attrs: parseAttrs(m[3] ?? ""), childNodes: [] };
    stack[stack.length - 1].childNodes.push(node);
    if (!VOID_TAGS.has(tag) && !m[0].endsWith("/>")) stack.push(node);
  }
  if (last < html.length) pushText(stack[stack.length - 1], html.slice(last));
  return root;
}

function pushText(node: StubNode, text: string): void {
  if (!text.trim() && !/\s/.test(text)) return;
  node.childNodes.push({ tagName: "#text", attrs: {}, childNodes: [], text });
}

function parseAttrs(raw: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const re = /([a-zA-Z_:][-\w:.]*)\s*(?:=\s*("([^"]*)"|'([^']*)'|[^\s"'>]+))?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw))) {
    attrs[m[1].toLowerCase()] = m[3] ?? m[4] ?? m[5] ?? "";
  }
  return attrs;
}

/* ------------------------------------------------------------------ */
/* Rendering                                                           */
/* ------------------------------------------------------------------ */

function isElement(n: any): boolean {
  return Boolean(n && typeof n.tagName === "string" && n.tagName !== "#text");
}

function childrenOf(n: any): any[] {
  return Array.isArray(n?.childNodes) ? n.childNodes : [];
}

function textOf(n: any): string {
  if (!n) return "";
  if (n.tagName === "#text") return n.text ?? "";
  return childrenOf(n).map(textOf).join("");
}

function renderChildren(node: any, opts: RenderOptions): string {
  return childrenOf(node).map((c) => renderNode(c, opts)).join("");
}

function renderNode(node: any, opts: RenderOptions): string {
  if (!isElement(node)) {
    return opts.plain ? collapseWs(textOf(node)) : escapeText(textOf(node));
  }
  const tag: string = node.tagName;
  const attrs: Record<string, string> = node.attrs ?? {};

  if (SKIP_TAGS.has(tag) && !(tag === "nav" && opts.keepNav)) return "";
  if (tag === "br") return opts.plain ? "\n" : "  \n";
  if (tag === "hr") return "\n\n---\n\n";

  if (/^h[1-6]$/.test(tag)) {
    const level = Number(tag[1]);
    const inner = inline(node, opts).trim();
    if (!inner) return "";
    return `\n\n${"#".repeat(level)} ${inner}\n\n`;
  }

  if (tag === "p" || tag === "div" || tag === "section" || tag === "article" ||
      tag === "main" || tag === "figure" || tag === "figcaption" ||
      tag === "address" || tag === "details" || tag === "summary") {
    const inner = renderChildren(node, opts).trim();
    return inner ? `\n\n${inner}\n\n` : "";
  }

  if (tag === "blockquote") {
    const inner = renderChildren(node, opts).trim();
    if (!inner) return "";
    const quoted = inner.split("\n").map((l) => (l ? `> ${l}` : ">")).join("\n");
    return `\n\n${quoted}\n\n`;
  }

  if (tag === "pre") {
    const code = textOf(node).replace(/\n+$/, "");
    const lang = detectLanguage(node);
    if (opts.plain) return `\n\n${code}\n\n`;
    return `\n\n\`\`\`${lang}\n${code}\n\`\`\`\n\n`;
  }

  if (tag === "ul" || tag === "ol") return renderList(node, opts, 0);

  if (tag === "dl") {
    const parts: string[] = [];
    for (const c of childrenOf(node)) {
      if (!isElement(c)) continue;
      if (c.tagName === "dt") parts.push(`**${inline(c, opts).trim()}**`);
      else if (c.tagName === "dd") parts.push(`: ${renderChildren(c, opts).trim().replace(/\n+/g, " ")}`);
    }
    return parts.length ? `\n\n${parts.join("\n")}\n\n` : "";
  }

  if (tag === "table") return renderTable(node, opts);

  if (tag === "a") {
    const href = resolve(attrs.href ?? "", opts.baseUrl);
    const label = inline(node, opts).trim() || href;
    if (opts.plain) return label;
    if (!href || href.startsWith("javascript:") || href.startsWith("#")) return label;
    return `[${label}](${href})`;
  }

  if (tag === "img") {
    const src = resolve(attrs.src ?? "", opts.baseUrl);
    const alt = (attrs.alt ?? "").trim();
    if (opts.plain) return alt;
    if (!src || src.startsWith("data:")) return alt ? `![${alt}]()` : "";
    return `![${alt}](${src})`;
  }

  if (tag === "strong" || tag === "b") {
    const inner = inline(node, opts).trim();
    return inner ? `**${inner}**` : "";
  }
  if (tag === "em" || tag === "i") {
    const inner = inline(node, opts).trim();
    return inner ? `*${inner}*` : "";
  }
  if (tag === "code" && !isInside(node, "pre")) {
    const inner = textOf(node).trim();
    if (!inner) return "";
    return opts.plain ? inner : `\`${inner.replace(/`/g, "\\`")}\``;
  }
  if (tag === "kbd") {
    const inner = textOf(node).trim();
    return inner ? (opts.plain ? inner : `\`${inner}\``) : "";
  }
  if (tag === "del" || tag === "s" || tag === "strike") {
    const inner = inline(node, opts).trim();
    return inner ? `~~${inner}~~` : "";
  }
  if (BLOCK_TAGS.has(tag)) {
    const inner = renderChildren(node, opts).trim();
    return inner ? `\n\n${inner}\n\n` : "";
  }

  return inline(node, opts);
}

/** Inline content: text with emphasis and links, no block breaks. */
function inline(node: any, opts: RenderOptions): string {
  if (!isElement(node)) return opts.plain ? collapseWs(textOf(node)) : escapeText(textOf(node));
  const tag = node.tagName;
  if (SKIP_TAGS.has(tag) && !(tag === "nav" && opts.keepNav)) return "";
  if (tag === "br") return opts.plain ? " " : "  \n";
  if (tag === "a") {
    const href = resolve(node.attrs?.href ?? "", opts.baseUrl);
    const label = inlineChildren(node, opts).trim() || href;
    if (opts.plain || !href || href.startsWith("javascript:")) return label;
    return `[${label}](${href})`;
  }
  if (tag === "img") {
    const src = resolve(node.attrs?.src ?? "", opts.baseUrl);
    const alt = (node.attrs?.alt ?? "").trim();
    if (opts.plain) return alt;
    return src && !src.startsWith("data:") ? `![${alt}](${src})` : alt;
  }
  if (tag === "strong" || tag === "b") {
    const inner = inlineChildren(node, opts).trim();
    return inner ? `**${inner}**` : "";
  }
  if (tag === "em" || tag === "i") {
    const inner = inlineChildren(node, opts).trim();
    return inner ? `*${inner}*` : "";
  }
  if (tag === "code" && !isInside(node, "pre")) {
    const inner = textOf(node).trim();
    return inner ? (opts.plain ? inner : `\`${inner.replace(/`/g, "\\`")}\``) : "";
  }
  if (tag === "del" || tag === "s") {
    const inner = inlineChildren(node, opts).trim();
    return inner ? `~~${inner}~~` : "";
  }
  if (/^h[1-6]$/.test(tag) || tag === "li" || tag === "p" || tag === "div") {
    const inner = renderChildren(node, opts);
    return opts.plain ? collapseWs(inner) : inner.replace(/\n{2,}/g, " ").trim();
  }
  if (BLOCK_TAGS.has(tag)) {
    return renderChildren(node, opts).replace(/\n{2,}/g, " ").trim();
  }
  return inlineChildren(node, opts);
}

function inlineChildren(node: any, opts: RenderOptions): string {
  return childrenOf(node).map((c) => inline(c, opts)).join("");
}

function renderList(node: any, opts: RenderOptions, depth: number): string {
  const ordered = node.tagName === "ol";
  const start = Number(node.attrs?.start ?? 1) || 1;
  const items = childrenOf(node).filter((c) => isElement(c) && c.tagName === "li");
  const lines: string[] = [];
  items.forEach((li, i) => {
    const marker = ordered ? `${start + i}.` : "-";
    const inner = childrenOf(li)
      .map((c) => (isElement(c) && (c.tagName === "ul" || c.tagName === "ol")
        ? renderList(c, opts, depth + 1)
        : renderNode(c, opts)))
      .join("")
      .trim();
    if (!inner) return;
    const padded = " ".repeat(marker.length + 1);
    const body = inner.split("\n").map((l, idx) => (idx === 0 ? l : `${padded}${l}`)).join("\n");
    lines.push(`${marker} ${body}`);
  });
  if (!lines.length) return "";
  const indent = "  ".repeat(depth);
  return `\n\n${lines.map((l) => indent + l).join("\n")}\n\n`;
}

function renderTable(node: any, opts: RenderOptions): string {
  const rows: string[][] = [];
  let header: string[] | null = null;
  for (const section of childrenOf(node)) {
    if (!isElement(section)) continue;
    const sections = section.tagName === "thead" || section.tagName === "tbody" || section.tagName === "tfoot"
      ? [section]
      : [section];
    for (const s of sections) {
      for (const row of childrenOf(s)) {
        if (!isElement(row) || row.tagName !== "tr") continue;
        const cells = childrenOf(row).filter((c) => isElement(c) && (c.tagName === "td" || c.tagName === "th"));
        const values = cells.map((c) => cellText(c, opts));
        const isHeader = cells.length > 0 && cells.every((c) => c.tagName === "th");
        if (isHeader && !header && rows.length === 0) header = values;
        else rows.push(values);
      }
    }
  }
  if (!header && rows.length === 0) return "";
  const all = [header ?? [], ...rows];
  const width = Math.max(...all.map((r) => r.length));
  const norm = all.map((r) => Array.from({ length: width }, (_, i) => (r[i] ?? "").replace(/\|/g, "\\|")));
  const head = header ?? norm[0];
  const body = header ? norm.slice(1) : norm;
  const rule = Array.from({ length: width }, () => "---");
  const lines = [
    `| ${head.join(" | ")} |`,
    `| ${rule.join(" | ")} |`,
    ...body.map((r) => `| ${r.join(" | ")} |`),
  ];
  return `\n\n${lines.join("\n")}\n\n`;
}

function cellText(cell: any, opts: RenderOptions): string {
  return inline(cell, opts).replace(/\n+/g, " ").trim();
}

function detectLanguage(node: any): string {
  const code = childrenOf(node).find((c) => isElement(c) && c.tagName === "code");
  const cls = String(code?.attrs?.class ?? node?.attrs?.class ?? "");
  const m = /(?:language|lang)-([\w+#-]+)/.exec(cls);
  return m ? m[1] : "";
}

function isInside(node: any, tag: string): boolean {
  // The stub parser keeps no parent pointers; a pre's code child is detected
  // by the renderer walking into <pre> directly, so this only guards the
  // browser path where DOMParser gives real parents.
  let p = (node as any)?.parentElement;
  while (p) {
    if (String(p.tagName).toLowerCase() === tag) return true;
    p = p.parentElement;
  }
  return false;
}

function resolve(href: string, baseUrl?: string): string {
  const raw = (href ?? "").trim();
  if (!raw) return "";
  if (/^(https?:)?\/\//i.test(raw) || /^(mailto|tel):/i.test(raw)) return raw;
  if (raw.startsWith("#") || raw.startsWith("data:")) return raw;
  if (!baseUrl) return raw;
  try {
    return new URL(raw, baseUrl).toString();
  } catch {
    return raw;
  }
}

function escapeText(text: string): string {
  return text
    .replace(/([\\`*_[\]<>])/g, "\\$1")
    .replace(/\s+/g, " ");
}

function collapseWs(text: string): string {
  return text.replace(/\s+/g, " ");
}

function tidy(markdown: string): string {
  return markdown
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/^\s+|\s+$/g, "")
    .concat("\n");
}

function tidyPlain(text: string): string {
  return text
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/^\s+|\s+$/g, "")
    .concat("\n");
}
