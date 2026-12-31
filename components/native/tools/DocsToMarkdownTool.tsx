"use client";
import { useEffect, useRef, useState } from "react";
import { htmlToMarkdown } from "@/lib/html-to-markdown";
import { MarkdownPreview } from "@/lib/markdown-preview";
import { fetchPage, discoverPages, pageTitle, DOCS_PAGE_LIMIT } from "@/lib/fetch-page";
import { formatMessage, type UiStrings } from "@/lib/ui-strings";
import { TrackTask } from "@/components/TrackTask";

type Phase = "idle" | "working" | "done" | "error";

export function DocsToMarkdownTool({ strings, inputId }: { strings: UiStrings; inputId: string }) {
  const [url, setUrl] = useState("");
  const [phase, setPhase] = useState<Phase>("idle");
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [pages, setPages] = useState<{ url: string; md: string; title: string }[]>([]);
  const [failed, setFailed] = useState<string[]>([]);
  const [capped, setCapped] = useState(false);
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
    setPages([]); setFailed([]); setCapped(false);
    setUrl(value);
  }

  const ready = url.trim().length > 0;
  const working = phase === "working";

  useEffect(() => {
    if (phase === "done") resultRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [phase]);

  async function run() {
    if (!ready || working) return;

    const seq = ++edit.current;
    setProgress({done: 0, total: 0});
    setPhase("working");
    setError(null);
    setPages([]);
    setFailed([]);
    setCopied(false);
    const found = await discoverPages(url);
    if (seq !== edit.current) return;
    if (!found.ok) {
      setPhase("error");
      setError(
        found.kind === "invalid"
          ? strings.docsInvalidUrl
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
      setError(strings.docsNoPages);
      return;
    }
    setCapped(found.capped);
    setProgress({ done: 0, total: found.pages.length });
    const ok: { url: string; md: string; title: string }[] = [];
    const bad: string[] = [];
    for (const page of found.pages) {

      const res = found.seed && page === found.pages[0] ? found.seed : await fetchPage(page);
      if (seq !== edit.current) return;
      if (res.ok) {
        const md = htmlToMarkdown(res.html, res.finalUrl || page);
        if (md.trim()) ok.push({ url: page, md, title: pageTitle(res.html, page) });
        else bad.push(page);
      } else {
        bad.push(page);
      }
      setProgress({ done: ok.length + bad.length, total: found.pages.length });
    }
    if (ok.length === 0) {
      setPhase("error");
      setError(strings.docsNoPages);
      return;
    }
    setPages(ok);
    setFailed(bad);
    setPhase("done");
  }

  const combined = pages.map((p) => `<!-- ${p.url} -->\n\n${p.md}`).join("\n\n---\n\n");

  async function copyResult() {
    if (!combined) return;
    try {
      await navigator.clipboard.writeText(combined);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      /* clipboard blocked — the text is still selectable below */
    }
  }

  function saveBlob(name: string, mime: string, body: BlobPart) {
    const href = URL.createObjectURL(new Blob([body], { type: `${mime};charset=utf-8` }));
    const a = document.createElement("a");
    a.href = href;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(href);
  }

  function downloadCombined() {
    if (combined) saveBlob("docs.md", "text/markdown", combined);
  }

  async function downloadZip() {
    if (!pages.length) return;
    const active = edit.current;
    const zip = await import("fflate").catch(() => null);
    if (active !== edit.current) return;
    if (!zip) {
      setError("ZIP export could not load. Retry or download the combined Markdown file.");
      return;
    }
    setError(null);
    const { zipSync } = zip;
    const files: Record<string, Uint8Array> = {};
    const enc = new TextEncoder();
    pages.forEach((p, i) => {
      let name: string;
      try {
        const u = new URL(p.url);
        name = u.pathname.replace(/^\//, "").replace(/\/$/, "").replace(/\//g, "-") || "index";
      } catch {
        name = `page-${i + 1}`;
      }
      const stem = name.replace(/[^a-zA-Z0-9_.-]+/g, "-") || "page";
      const file = stem + ".md";
      let safe = file;
      for (let n = 2; safe.toLowerCase() === "combined.md" || Object.hasOwn(files, safe); ++n) safe = stem + "-" + n + ".md";
      files[safe] = enc.encode(p.md);
    });
    files["combined.md"] = enc.encode(combined);
    const zipped = zipSync(files);
    const href = URL.createObjectURL(new Blob([zipped], { type: "application/zip" }));
    const a = document.createElement("a");
    a.href = href;
    a.download = "docs-markdown.zip";
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(href);
  }

  function clearAll() {
    reset("");
    inputRef.current?.focus();
  }

  const pct = progress.total ? Math.round((progress.done / progress.total) * 100) : 0;
  const actionLabel = working ? strings.docsWorking : ready ? strings.docsAction : strings.toolActionWaiting;

  return (
    <>
      <TrackTask
        state={working ? "working" : phase === "done" ? "complete" : phase === "error" ? "error" : "idle"}
        operation="docs-to-markdown"
        attempt={phase === "error" ? 2 : 1}
        retry={phase === "done" || phase === "error"}
      />
      <div className="tool-block">
        <div className="field">
          <label htmlFor={inputId}>{strings.docsInputLabel}</label>
          <input
            id={inputId}
            ref={inputRef}
            type="url"
            inputMode="url"
            data-tool-input="docs-root"
            spellCheck={false}
            autoComplete="off"
            placeholder={strings.docsPlaceholder}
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
            disabled={!ready || working}
            aria-disabled={!ready || working}
            aria-busy={working}
            data-tool-start="docs-to-markdown"
            data-input={inputId}
          >
            {actionLabel}
          </button>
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
              {formatMessage(strings.docsProgress, { done: progress.done, total: progress.total })}
            </p>
          </div>
        )}

        {phase === "done" && (
          <div className="tool-result" ref={resultRef} data-tool-output="docs-to-markdown" data-tool-result="docs-to-markdown">
            <div className="result-head">
              <h2>{strings.docsResultLabel}</h2>
              <span className="meta">{formatMessage(strings.docsDoneMeta, { ok: pages.length, failed: failed.length })}</span>
            </div>
            {capped && <p className="tool-note">{strings.docsPageLimit}</p>}
            {failed.length > 0 && (
              <p className="tool-note" data-tool-failures>
                {formatMessage(strings.docsFailureHead, { n: failed.length })}
                {failed.slice(0, 5).map((f) => (
                  <span key={f} className="fail-url" title={f}>
                    {f}
                  </span>
                ))}
              </p>
            )}
            <div className="result-body">
              <MarkdownPreview markdown={pages.map(p => p.md).join("\n\n---\n\n").slice(0, 20000)} />
            </div>
            <div className="result-actions">
              <button type="button" className="primary-action" onClick={downloadCombined}>
                {strings.docsDownloadCombined}
              </button>
              <button type="button" className="primary-action secondary" onClick={() => void downloadZip()}>
                {strings.docsDownloadZip}
              </button>
              <button type="button" className="quiet-action" onClick={copyResult}>
                {copied ? strings.toolCopiedAction : strings.toolCopyAction}
              </button>
            </div>
            <p className="meta result-url">Free runs include up to {DOCS_PAGE_LIMIT} pages.</p>
          </div>
        )}
      </div>
    </>
  );
}
