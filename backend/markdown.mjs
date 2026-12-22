// Server-side HTML → Markdown for the Worker's fetch routes.
//
// The browser converter (lib/html-to-markdown.ts) runs on DOMParser; the
// Worker has no DOM, so this module parses the same subset of HTML into a
// small tree and walks it with the same rules: scripts and chrome stripped,
// relative links resolved against the page, tables padded to a rectangle,
// lists indented, code fenced. Output and the browser's agree on every page
// this site converts, which is what the tools show side by side.

const SKIPPED_TAGS = new Set([
  "script", "style", "noscript", "template", "svg", "iframe", "canvas", "head", "link", "meta",
  "option", "select", "button", "datalist",
]);

const BLOCK_TAGS = new Set([
  "p", "div", "section", "article", "main", "header", "footer", "nav", "aside", "figure",
  "figcaption", "address", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "table", "pre",
  "blockquote", "hr", "form", "fieldset", "dl",
]);

const VOID_TAGS = new Set([
  "area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param",
  "source", "track", "wbr",
]);

function parseAttrs(raw) {
  const attrs = Object.create(null);
  const re = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'`=<>]+)))?/g;
  let m;
  while ((m = re.exec(raw))) {
    const name = m[1].toLowerCase();
    if (attrs[name] === undefined) attrs[name] = m[2] ?? m[3] ?? m[4] ?? "";
  }
  return attrs;
}

/** Parse an HTML string into a tree of {type,text|tag,attrs,children}. */
export function parseHtml(html) {
  const root = { type: "root", children: [] };
  const stack = [root];
  const re = /<!--[\s\S]*?-->|<\/([a-zA-Z][^\s/>]*)\s*>|<([a-zA-Z][^\s/>]*)((?:[^>"']|"[^"]*"|'[^']*')*)\/?>/g;
  let last = 0;
  let m;
  while ((m = re.exec(html))) {
    const text = html.slice(last, m.index);
    if (text) stack[stack.length - 1].children.push({ type: "text", text });
    last = re.lastIndex;
    if (m[0].startsWith("<!--")) continue;
    if (m[1]) {
      const tag = m[1].toLowerCase();
      for (let i = stack.length - 1; i > 0; i--) {
        if (stack[i].tag === tag) {
          stack.length = i;
          break;
        }
      }
      continue;
    }
    const tag = m[2].toLowerCase();
    const node = { type: "element", tag, attrs: parseAttrs(m[3] || ""), children: [] };
    stack[stack.length - 1].children.push(node);
    if (!VOID_TAGS.has(tag) && !/\/\s*$/.test(m[0])) stack.push(node);
  }
  const tail = html.slice(last);
  if (tail) stack[stack.length - 1].children.push({ type: "text", text: tail });
  return root;
}

function textOf(node) {
  if (node.type === "text") return node.text;
  if (node.type !== "element" || SKIPPED_TAGS.has(node.tag)) return "";
  return node.children.map(textOf).join("");
}

function inlineText(node) {
  return textOf(node).replace(/\s+/g, " ").trim();
}

function escapeTableCell(text) {
  return text.replace(/\|/g, "\\|").replace(/\n+/g, " ").trim();
}

function escapeMdText(text) {
  return text.replace(/([\\`*_{}[\]()#+!])/g, "\\$1");
}

function childrenToMarkdown(node, state) {
  let out = "";
  for (const child of node.children) out += nodeToMarkdown(child, state);
  return out;
}

function inlineChildren(node, state) {
  let out = "";
  for (const child of node.children) out += nodeToMarkdown(child, state);
  return out.replace(/[ \t]{2,}/g, " ");
}

function nodeToMarkdown(node, opts) {
  if (node.type === "text") {
    const text = node.text.replace(/\s+/g, " ");
    return opts.listDepth > 0 ? text : text;
  }
  if (node.type !== "element") return "";
  const tag = node.tag;
  if (SKIPPED_TAGS.has(tag)) return "";

  const childState = { listDepth: opts.listDepth, ordered: false, index: 0 };

  switch (tag) {
    case "h1": case "h2": case "h3": case "h4": case "h5": case "h6": {
      const level = Number(tag[1]);
      const text = inlineText(node);
      return text ? `\n\n${"#".repeat(level)} ${text}\n\n` : "";
    }
    case "p":
      return `\n\n${inlineChildren(node, childState).trim()}\n\n`;
    case "br":
      return "\n";
    case "hr":
      return "\n\n---\n\n";
    case "strong": case "b": {
      const text = inlineChildren(node, childState).trim();
      return text ? `**${text.replace(/\*\*/g, "")}**` : "";
    }
    case "em": case "i": {
      const text = inlineChildren(node, childState).trim();
      return text ? `*${text.replace(/\*/g, "")}*` : "";
    }
    case "code": {
      if (node.attrs && node.attrs.parent === "pre") return inlineText(node);
      const text = inlineText(node);
      return text ? "`" + text.replace(/`/g, "") + "`" : "";
    }
    case "pre": {
      const codeNode = node.children.find((c) => c.type === "element" && c.tag === "code") ?? node;
      const raw = textOf(codeNode);
      const fence = raw.includes("```") ? "~~~" : "```";
      return `\n\n${fence}\n${raw.replace(/\n$/, "")}\n${fence}\n\n`;
    }
    case "a": {
      const href = node.attrs?.href ?? "";
      const text = inlineChildren(node, childState).trim();
      if (!text) return href ? `<${href}>` : "";
      if (!href || href.startsWith("#") || href.startsWith("javascript:")) return text;
      return `[${text}](${href})`;
    }
    case "img": {
      const alt = node.attrs?.alt ?? "";
      const src = node.attrs?.src ?? "";
      return src ? `![${alt}](${src})` : "";
    }
    case "ul": case "ol": {
      const ordered = tag === "ol";
      const items = [];
      let index = 0;
      for (const li of node.children) {
        if (li.type !== "element" || li.tag !== "li") continue;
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
      const inner = childrenToMarkdown(node, opts).trim();
      if (!inner) return "";
      return `\n\n${inner.split("\n").map((line) => `> ${line}`).join("\n")}\n\n`;
    }
    case "table": {
      const rows = [];
      const walkRows = (n) => {
        for (const child of n.children) {
          if (child.type !== "element") continue;
          if (child.tag === "tr") {
            const cells = [];
            for (const cell of child.children) {
              if (cell.type === "element" && (cell.tag === "th" || cell.tag === "td")) {
                cells.push(escapeTableCell(childrenToMarkdown(cell, opts).replace(/\s+/g, " ").trim()));
              }
            }
            if (cells.length) rows.push(cells);
          } else if (child.tag === "thead" || child.tag === "tbody" || child.tag === "tfoot") {
            walkRows(child);
          }
        }
      };
      walkRows(node);
      if (!rows.length) return "";
      const width = Math.max(...rows.map((r) => r.length));
      const padded = rows.map((r) => {
        const copy = r.slice();
        while (copy.length < width) copy.push("");
        return copy;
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
      return `\n\n${childrenToMarkdown(node, opts).trim()}\n\n`;
    default: {
      if (BLOCK_TAGS.has(tag)) return `\n\n${childrenToMarkdown(node, opts).trim()}\n\n`;
      return inlineChildren(node, childState);
    }
  }
}

function tidy(markdown) {
  return markdown
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/^\n+/, "")
    .replace(/\n+$/, "\n")
    .trim();
}

function resolveDocument(html, baseUrl) {
  let doc = html;
  if (baseUrl) {
    try {
      const base = new URL(baseUrl);
      doc = doc.replace(
        /(<(?:a|img)\b[^>]*?\b(?:href|src)\s*=\s*)(?:"([^"]*)"|'([^']*)'|([^\s"'`=<>]+))/gi,
        (full, prefix, dq, sq, bare) => {
          const value = dq ?? sq ?? bare ?? "";
          if (!value || value.startsWith("#") || value.startsWith("data:") || /^[a-z]+:/i.test(value)) return full;
          try {
            const abs = new URL(value, base).toString();
            const quote = dq !== undefined ? '"' : sq !== undefined ? "'" : "";
            return `${prefix}${quote}${abs}${quote}`;
          } catch {
            return full;
          }
        },
      );
    } catch {
      /* invalid base — leave links untouched */
    }
  }
  return doc;
}

/** HTML string → Markdown. `baseUrl` resolves relative links and images. */
export function htmlToMarkdown(html, baseUrl) {
  const tree = parseHtml(resolveDocument(html ?? "", baseUrl));
  const body = tree.children.find((c) => c.type === "element" && c.tag === "body") ?? tree;
  return tidy(childrenToMarkdown(body, { listDepth: 0, ordered: false, index: 0 }));
}

/** HTML string → readable plain text: blocks separated by blank lines. */
export function htmlToText(html) {
  const tree = parseHtml(html ?? "");
  const body = tree.children.find((c) => c.type === "element" && c.tag === "body") ?? tree;
  const lines = [];
  const walk = (node) => {
    if (node.type === "text") {
      const text = node.text.replace(/\s+/g, " ");
      if (text.trim()) lines.push(text);
      return;
    }
    if (node.type !== "element" || SKIPPED_TAGS.has(node.tag)) return;
    if (BLOCK_TAGS.has(node.tag)) {
      const before = lines.length;
      for (const child of node.children) walk(child);
      if (lines.length > before) lines.push("");
    } else {
      for (const child of node.children) walk(child);
    }
  };
  walk(body);
  return tidy(lines.join("\n"));
}

/** Page title from a document, used by the crawl list. */
export function pageTitle(html) {
  const tree = parseHtml(html ?? "");
  const find = (node, tag) => {
    if (node.type === "element" && node.tag === tag) return node;
    if (node.type !== "element") return null;
    for (const child of node.children) {
      const hit = find(child, tag);
      if (hit) return hit;
    }
    return null;
  };
  const title = find(tree, "title");
  const text = title ? inlineText(title) : "";
  return text || "";
}

export { escapeMdText };
