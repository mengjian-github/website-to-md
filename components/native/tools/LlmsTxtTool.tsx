"use client";
import { useEffect, useRef, useState } from "react";
import { fetchPage, discoverPages, DOCS_PAGE_LIMIT } from "@/lib/fetch-page";
import { formatMessage, type UiStrings } from "@/lib/ui-strings";
import { TrackTask } from "@/components/TrackTask";

type Phase = "idle" | "working" | "done" | "error";
type Entry = { url: string; title: string; desc: string };

const LLMS_EXAMPLE_URL = "https://markdoc.dev/docs/overview";

function firstString(html: string, re: RegExp): string {
  const m = re.exec(html);
  return m ? m[1].replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim() : "";
}

function describe(html: string, url: string): { title: string; desc: string } {
  const title =
    firstString(html, /<h1[^>]*>([\s\S]*?)<\/h1>/i) ||
    firstString(html, /<title[^>]*>([\s\S]*?)<\/title>/i) ||
    url;
  const metaDesc = firstString(html, /<meta[^>]*name=["']description["'][^>]*content=["']([^"']*)["']/i);
  const para = firstString(html, /<p[^>]*>([\s\S]*?)<\/p>/i);
  const desc = (metaDesc || para).slice(0, 160);
  return { title: title.slice(0, 120) || url, desc };
}

function siteName(urls: string[]): string {
  try {
    const host = new URL(urls[0]).hostname.replace(/^www\./, "");
    return host.split(".")[0].replace(/^\w/, (c) => c.toUpperCase());
  } catch {
    return "Site";
  }
}

export function LlmsTxtTool({ strings, inputId }: { strings: UiStrings; inputId: string }) {
  const [url, setUrl] = useState("");
  const [phase, setPhase] = useState<Phase>("idle");
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [entries, setEntries] = useState<Entry[]>([]);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const resultRef = useRef<HTMLDivElement>(null);

  const edit = useRef(0);
  useEffect(() => () => { ++edit.current; }, []);
  function reset(value: string) {
    ++edit.current;
    setPhase("idle");
    setProgress({done: 0, total: 0});
    setError(null);
    setCopied(false);
    setEntries([]);
    setUrl(value);
  }

  const ready = url.trim().length > 0;
  const working = phase === "working";

  useEffect(() => {
    if (phase === "done") resultRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [phase]);

  async function run() {
    if (working) return;
    if (!ready) {
      setPhase("error");
      setError(strings.llmsInvalidUrl);
      inputRef.current?.focus();
      return;
    }
    const seq = ++edit.current;
    setPhase("working");
    setError(null);
    setEntries([]);
    setCopied(false);
    const found = await discoverPages(url);
    if (seq !== edit.current) return;
    if (!found.ok) {
      setPhase("error");
      setError(
        found.kind === "invalid"
          ? strings.llmsInvalidUrl
          : found.kind === "private"
            ? strings.crawlErrorPrivate
            : found.kind === "network"
              ? strings.errorNetwork
              : strings.errorCrawlUnavailable,
      );
      return;
    }
    if (!found.pages.length) {
      setPhase("error");
      setError(strings.llmsNoPages);
      return;
    }
    setProgress({ done: 0, total: found.pages.length });
    const list: Entry[] = [];
    let visited = 0;
    for (const page of found.pages) {
      const res = await fetchPage(page);
      if (seq !== edit.current) return;
      if (res.ok) {
        const d = describe(res.html, page);
        if (d.title || d.desc) list.push({ url: page, ...d });
      }
      setProgress({ done: ++visited, total: found.pages.length });
    }
    if (!list.length) {
      setPhase("error");
      setError(strings.llmsNoPages);
      return;
    }
    setEntries(list);
    setPhase("done");
  }

  const output = buildLlmsTxt(entries);

  async function copyResult() {
    if (!output) return;
    try {
      await navigator.clipboard.writeText(output);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      /* clipboard blocked — the text is still selectable below */
    }
  }

  function download() {
    if (!output) return;
    const href = URL.createObjectURL(new Blob([output], { type: "text/plain;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = href;
    a.download = "llms.txt";
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(href);
  }

  function clearAll() {
    reset("");
    inputRef.current?.focus();
  }

  function loadSample() {
    reset(LLMS_EXAMPLE_URL);
    inputRef.current?.focus();
  }

  const pct = progress.total ? Math.round((progress.done / progress.total) * 100) : 0;
  const actionLabel = working ? strings.llmsWorking : strings.llmsAction;

  return (
    <>
      <TrackTask
        state={working ? "working" : phase === "done" ? "complete" : phase === "error" ? "error" : "idle"}
        operation="llms-txt-generator"
        attempt={phase === "error" ? 2 : 1}
        retry={phase === "done" || phase === "error"}
      />
      <div className="tool-block">
        <div className="field">
          <label htmlFor={inputId}>{strings.llmsInputLabel}</label>
          <input
            id={inputId}
          ref={inputRef}
          type="url"
          inputMode="url"
          data-tool-input="site-root"
            spellCheck={false}
            autoComplete="off"
            placeholder={strings.llmsPlaceholder}
            value={url}
            onChange={(e) => reset(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") run();
            }}
            aria-invalid={phase === "error" && !!error}
          />
        </div>

        <div className="tool-actions">
          <button
            type="button"
            className="primary-action"
            data-jtbd-action
            onClick={run}
            disabled={working}
            aria-busy={working}
            data-tool-start="llms-txt-generator"
            data-input={inputId}
          >
            {actionLabel}
          </button>
          {phase === "idle" && (
            <button type="button" className="quiet-action" onClick={loadSample}>
              {strings.llmsSampleAction}
            </button>
          )}
          {(phase === "done" || working) && (
            <button type="button" className="quiet-action" onClick={clearAll}>
              {strings.toolClearAction}
            </button>
          )}
        </div>

        {error && (
          <p className="tool-error" role="alert">
            {error}
          </p>
        )}

        {working && progress.total > 0 && (
          <div className="tool-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
            <div className="tool-progress-bar">
              <div className="tool-progress-fill" style={{ width: `${pct}%` }} />
            </div>
            <p className="meta" role="status" aria-live="polite">
              {formatMessage(strings.llmsProgress, { done: progress.done, total: progress.total })}
            </p>
          </div>
        )}

        {phase === "done" && output && (
          <div className="tool-result" ref={resultRef} data-tool-output="llms-txt-generator" data-tool-result="llms-txt-generator">
            <div className="result-head">
              <h2>{strings.llmsResultLabel}</h2>
              <span className="meta">
                {entries.length} pages · {output.length.toLocaleString()} characters
              </span>
            </div>
            <div className="result-body">
              <pre className="result-pre">{output}</pre>
            </div>
            <div className="result-actions">
              <button type="button" className="primary-action" onClick={download}>
                {strings.llmsDownloadAction}
              </button>
              <button type="button" className="quiet-action" onClick={copyResult}>
                {copied ? strings.toolCopiedAction : strings.toolCopyAction}
              </button>
            </div>
          </div>
        )}
      </div>
    </>
  );
}

function buildLlmsTxt(entries: Entry[]): string {
  if (!entries.length) return "";
  const name = siteName(entries.map((e) => e.url));
  const lines: string[] = [];
  lines.push(`# ${name}`);
  lines.push("");
  lines.push(`> ${entries.length} pages of ${name}, listed for large language models.`);
  lines.push("");
  for (const e of entries) {
    lines.push(`- [${e.title}](${e.url})${e.desc ? `: ${e.desc}` : ""}`);
  }
  lines.push("");
  return lines.join("\n");
}
