// The converter engine: HTML (or a saved page) to Markdown or plain text.
// Runs entirely in the browser on DOMParser — no network, no dependencies,
// works on unseen input. Shared by the home tool, /html-to-markdown/ and the
// plain-text extraction the URL tools fall back to.

const SKIPPED_TAGS = new Set([
  "script", "style", "noscript", "template", "svg", "iframe", "canvas", "head", "link", "meta", "option", "select", "button", "datalist",
]);

const BLOCK_TAGS = new Set([
  "p", "div", "section", "article", "main", "header", "footer", "nav", "aside", "figure", "figcaption", "address", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "table", "pre", "blockquote", "hr", "form", "fieldset", "dl",
]);

function inlineText(node: Node): string {
  return (node.textContent ?? "").replace(/\s+/g, " ").trim();
}

function escapeTableCell(text: string): string {
  return text.replace(/\|/g, "\\|").replace(/\n+/g, " ").trim();
}

function escapeMdText(text: string): string {
  return text.replace(/([\\`*_{}[\]()#+!])/g, "\\$1");
}

/** Convert a parsed DOM node to Markdown. */
function nodeToMarkdown(node: Node, opts: { listDepth: number; ordered: boolean; index: number }): string {
  if (node.nodeType === Node.COMMENT_NODE) return "";
  if (node.nodeType === Node.TEXT_NODE) {
    const text = (node.textContent ?? "").replace(/\s+/g, " ");
    return opts.listDepth > 0 ? text : text;
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return "";
  const el = node as Element;
  const tag = el.tagName.toLowerCase();
  if (SKIPPED_TAGS.has(tag)) return "";

  const childState = { listDepth: opts.listDepth, ordered: false, index: 0 };

  switch (tag) {
    case "h1": case "h2": case "h3": case "h4": case "h5": case "h6": {
      const level = Number(tag[1]);
      const text = inlineText(el);
      return text ? `\n\n${"#".repeat(level)} ${text}\n\n` : "";
    }
    case "p":
      return `\n\n${inlineChildren(el, childState).trim()}\n\n`;
    case "br":
      return "\n";
    case "hr":
      return "\n\n---\n\n";
    case "strong": case "b": {
      const text = inlineChildren(el, childState).trim();
      return text ? `**${text.replace(/\*\*/g, "")}**` : "";
    }
    case "em": case "i": {
      const text = inlineChildren(el, childState).trim();
      return text ? `*${text.replace(/\*/g, "")}*` : "";
    }
    case "code": {
      if (el.parentElement && el.parentElement.tagName.toLowerCase() === "pre") {
        return inlineText(el);
      }
      const text = inlineText(el);
      return text ? "`" + text.replace(/`/g, "") + "`" : "";
    }
    case "pre": {
      const codeEl = el.querySelector("code") ?? el;
      const raw = codeEl.textContent ?? "";
      const fence = raw.includes("```") ? "~~~" : "```";
      return `\n\n${fence}${fenceLang(el)}\n${raw.replace(/\n$/, "")}\n${fence}\n\n`;
    }
    case "a": {
      const href = el.getAttribute("href") ?? "";
      const text = inlineChildren(el, childState).trim();
      if (!text) return href ? `<${href}>` : "";
      if (!href || href.startsWith("#") || href.startsWith("javascript:")) return text;
      return `[${text}](${href})`;
    }
    case "img": {
      const alt = el.getAttribute("alt") ?? "";
      const src = el.getAttribute("src") ?? "";
      return src ? `![${alt}](${src})` : "";
    }
    case "ul": case "ol": {
      const ordered = tag === "ol";
      const items: string[] = [];
      let index = 0;
      for (const li of el.children) {
        if (li.tagName.toLowerCase() !== "li") continue;
        index += 1;
        const nested = { listDepth: opts.listDepth + 1, ordered, index };
        const marker = ordered ? `${index}.` : "-";
        const inner = childrenToMarkdown(li, nested).trim();
        const indent = "  ".repeat(opts.listDepth);
        const padded = inner.replace(/\n+/g, `\n${indent}  `);
        items.push(`\n${indent}${marker} ${padded}`);
      }
      return `\n\n${items.join("")}\n\n`;
    }
    case "blockquote": {
      const inner = childrenToMarkdown(el, opts).trim();
      if (!inner) return "";
      return `\n\n${inner.split("\n").map((line) => `> ${line}`).join("\n")}\n\n`;
    }
    case "table": {
      const rows: string[][] = [];
      const trs = el.querySelectorAll("tr");
      trs.forEach((tr) => {
        const cells: string[] = [];
        tr.querySelectorAll("th,td").forEach((cell) => {
          const cellMarkdown = childrenToMarkdown(cell, opts).replace(/\s+/g, " ").trim();
          cells.push(escapeTableCell(cellMarkdown));
        });
        if (cells.length) rows.push(cells);
      });
      if (!rows.length) return "";
      const width = Math.max(...rows.map((r) => r.length));
      const padded = rows.map((r) => {
        while (r.length < width) r.push("");
        return r;
      });
      const header = padded[0];
      const rest = padded.slice(1);
      const out = [
        `\n\n| ${header.join(" | ")} |`,
        `| ${header.map(() => "---").join(" | ")} |`,
        ...rest.map((r) => `| ${r.join(" | ")} |`),
      ].join("\n");
      return `${out}\n\n`;
    }
    case "figure": case "figcaption":
      return `\n\n${childrenToMarkdown(el, opts).trim()}\n\n`;
    default: {
      if (BLOCK_TAGS.has(tag)) return `\n\n${childrenToMarkdown(el, opts).trim()}\n\n`;
      return inlineChildren(el, childState);
    }
  }
}

function inlineChildren(el: Element, state: { listDepth: number; ordered: boolean; index: number }): string {
  let out = "";
  el.childNodes.forEach((child) => {
    out += nodeToMarkdown(child, state);
  });
  return out.replace(/[ \t]{2,}/g, " ");
}

function childrenToMarkdown(el: Element, state: { listDepth: number; ordered: boolean; index: number }): string {
  let out = "";
  el.childNodes.forEach((child) => {
    out += nodeToMarkdown(child, state);
  });
  return out;
}

/** Clean a finished Markdown document: collapse runs of blank lines, drop
 * leading/trailing blank space. */
function tidy(markdown: string): string {
  return markdown
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/^\n+/, "")
    .replace(/\n+$/, "\n")
    .trim();
}

function readLocalHTML(source: string): Document {
  const doc=new DOMParser().parseFromString(source.replace(/^\uFEFF/,""),"text/html")
  doc.querySelectorAll('nav,[role="navigation"],[role="contentinfo"],footer').forEach(section=>{
    if(section.tagName==="FOOTER"&&section.closest('article,section')&&!section.matches('[role="contentinfo"],[role="navigation"]'))return
    section.remove()
  })
  return doc
}
function fenceLang(pre: Element): string {
  for (const el of [pre.querySelector("code"),pre]){
    const match=el?.className?.match(/(?:^|\s)(?:language|lang)-([a-z0-9][a-z0-9_.+#-]{0,39})(?=\s|$)/i)
    if(match)return match[1]
  }
  return ""
}

/** HTML string → Markdown. `fragment` accepts a full document or a fragment. */
export function htmlToMarkdown(html: string, baseUrl?: string): string {
  const doc = readLocalHTML(html);
  // Resolve relative links and images against a base when the caller knows it.
  baseUrl ||= doc.querySelector("base[href]")?.getAttribute("href") ?? undefined;
  if (baseUrl) {
    try {
      const base = new URL(baseUrl);
      if (!/^https?:$/.test(base.protocol) || base.username || base.password) throw new Error("Unsupported base URL");
      doc.querySelectorAll("a[href]").forEach((a) => {
        const href = a.getAttribute("href");
        if (href && !href.startsWith("#") && !/^[a-z]+:/i.test(href)) {
          try { a.setAttribute("href", new URL(href, base).toString()); } catch { /* keep as-is */ }
        }
      });
      doc.querySelectorAll("img[src]").forEach((img) => {
        const src = img.getAttribute("src");
        if (src && !/^[a-z]+:/i.test(src) && !src.startsWith("data:")) {
          try { img.setAttribute("src", new URL(src, base).toString()); } catch { /* keep as-is */ }
        }
      });
    } catch { /* invalid base — leave links untouched */ }
  }
  const root = doc.body ?? doc.documentElement;
  if (!root) return "";
  return tidy(childrenToMarkdown(root, { listDepth: 0, ordered: false, index: 0 }));
}

/** HTML string → readable plain text: block elements separated by blank
 * lines, markup and scripts gone, runs of spaces collapsed. */
export function htmlToText(html: string): string {
  const doc = readLocalHTML(html);
  doc.querySelectorAll("script,style,noscript,template,svg,iframe,head").forEach((el) => el.remove());
  const root = doc.body ?? doc.documentElement;
  if (!root) return "";
  const lines: string[] = [];
  const walk = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = (node.textContent ?? "").replace(/\s+/g, " ");
      lines.push(text);
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as Element;
    const tag = el.tagName.toLowerCase();
    if (SKIPPED_TAGS.has(tag)) return;
    if (tag === "br") {
      lines.push("\n");
      return;
    }
    const block = BLOCK_TAGS.has(tag) || tag === "li" || tag === "tr";
    if (block) lines.push("\n");
    el.childNodes.forEach(walk);
    if (block) lines.push("\n");
    if (tag === "td" || tag === "th") lines.push(" ");
  };
  root.childNodes.forEach(walk);
  return tidy(lines.join("").replace(/[ \t]+/g, " ").replace(/\n +/g, "\n"));
}

/** Tiny Markdown → HTML renderer for the tool's own preview. The Markdown is
 * always this site's own output, so the small safe subset below is enough. */
export function markdownToPreviewHtml(markdown: string): string {
  const escapeHtml = (s: string) =>
    s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const inline = (s: string) =>
    escapeHtml(s)
      .replace(/`([^`]+)`/g, "<code>$1</code>")
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/\*([^*]+)\*/g, "<em>$1</em>")
      .replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, '<img alt="$1" src="$2">')
      .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, '<a href="$2" rel="noopener noreferrer">$1</a>');

  const lines = markdown.split("\n");
  let html = "";
  let inCode = false;
  let codeBuffer: string[] = [];
  let listType: "ul" | "ol" | null = null;
  const closeList = () => {
    if (listType) {
      html += `</${listType}>`;
      listType = null;
    }
  };

  for (const line of lines) {
    if (inCode) {
      if (line.trim() === "```" || line.trim() === "~~~") {
        html += `<pre><code>${escapeHtml(codeBuffer.join("\n"))}</code></pre>`;
        inCode = false;
        codeBuffer = [];
      } else {
        codeBuffer.push(line);
      }
      continue;
    }
    if (/^\s*(```|~~~)/.test(line)) {
      closeList();
      inCode = true;
      codeBuffer = [];
      continue;
    }
    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    if (heading) {
      closeList();
      const level = heading[1].length;
      html += `<h${level}>${inline(heading[2])}</h${level}>`;
      continue;
    }
    const ul = line.match(/^\s*[-*]\s+(.*)$/);
    const ol = line.match(/^\s*(\d+)[.)]\s+(.*)$/);
    if (ul || ol) {
      const want: "ul" | "ol" = ul ? "ul" : "ol";
      if (listType !== want) {
        closeList();
        html += `<${want}>`;
        listType = want;
      }
      html += `<li>${inline(ul ? ul[1] : ol![2])}</li>`;
      continue;
    }
    const quote = line.match(/^>\s?(.*)$/);
    if (quote) {
      closeList();
      html += `<blockquote>${inline(quote[1])}</blockquote>`;
      continue;
    }
    if (/^\s*(-{3,}|\*{3,})\s*$/.test(line)) {
      closeList();
      html += "<hr>";
      continue;
    }
    if (line.trim() === "") {
      closeList();
      continue;
    }
    closeList();
    html += `<p>${inline(line)}</p>`;
  }
  if (inCode && codeBuffer.length) html += `<pre><code>${escapeHtml(codeBuffer.join("\n"))}</code></pre>`;
  closeList();
  return html;
}

export const SAMPLE_HTML = `<!doctype html>
<html>
<head><title>Meridian Notebooks — Field Notes 04</title></head>
<body>
  <nav><a href="/">Home</a> <a href="/shop/">Shop</a> <a href="/about/">About</a></nav>
  <article>
    <h1>Field Notes 04: Choosing paper weight</h1>
    <p>Paper weight decides how a notebook <strong>feels on the desk</strong> and how it survives a bag. We tested 80, 100 and 120&nbsp;gsm stock with the same fountain pen.</p>
    <h2>What we measured</h2>
    <ul>
      <li>Bleed-through with a wet nib</li>
      <li>Feathering on quick strokes</li>
      <li>Ghosting when held to a lamp</li>
    </ul>
    <h2>Results</h2>
    <table>
      <tr><th>Stock</th><th>Bleed</th><th>Verdict</th></tr>
      <tr><td>80 gsm</td><td>visible</td><td>best for pencil</td></tr>
      <tr><td>100 gsm</td><td>slight</td><td>best all-round</td></tr>
      <tr><td>120 gsm</td><td>none</td><td>too stiff to fold</td></tr>
    </table>
    <blockquote><p>100 gsm is the honest choice: wet ink stays put and the book still bends.</p></blockquote>
    <pre><code>recommended = stock where bleed == "none" and pages &gt; 96</code></pre>
    <p>Read the full method in <a href="/notes/03/">Field Notes 03</a>.</p>
  </article>
  <footer>© Meridian Paper Co.</footer>
</body>
</html>`;

/** A realistic documentation page used by the pricing page's worked example (/?sample=doc-page#tool loads it). */
export const DOC_PAGE_HTML = `<!doctype html>
<html>
<head><title>Quickstart — Aurora Docs</title></head>
<body>
  <header>
    <nav><a href="/docs/">Docs home</a> <a href="/docs/api/">API reference</a></nav>
  </header>
  <main>
    <article>
      <h1>Quickstart</h1>
      <p>This guide gets the <strong>Aurora CLI</strong> running against your first project in about five minutes.</p>
      <h2>1. Install the CLI</h2>
      <pre><code>npm install -g @aurora/cli
aurora login</code></pre>
      <h2>2. Create a project</h2>
      <p>Run <code>aurora init</code> in an empty directory, then pick a region from the table below.</p>
      <table>
        <thead><tr><th>Region</th><th>Latency</th></tr></thead>
        <tbody>
          <tr><td>eu-west</td><td>~30 ms</td></tr>
          <tr><td>us-east</td><td>~60 ms</td></tr>
        </tbody>
      </table>
      <blockquote><p>Tip: keep one project per environment so quotas stay separate.</p></blockquote>
      <h2>Next steps</h2>
      <ul>
        <li>Read the <a href="/docs/concepts/projects/">projects concept</a></li>
        <li>Set up <a href="/docs/guides/deploy/">your first deploy</a></li>
      </ul>
    </article>
  </main>
  <footer><p>© Aurora Cloud. <a href="/privacy/">Privacy</a></p></footer>
</body>
</html>`;
