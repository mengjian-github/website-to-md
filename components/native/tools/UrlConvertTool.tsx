"use client";
import { useCallback, useRef, useState } from "react";
import { htmlToMarkdown, type ConvertOptions } from "@/lib/html-to-md";
import { htmlToText } from "@/lib/html-to-md";
import { fetchPageHtml } from "@/lib/fetch-page";
import { track } from "@/lib/shipsite-events";
import { TrackTask } from "@/components/TrackTask";
import { PrimaryAction } from "@/components/Layout";
import type { UiStrings } from "@/lib/ui-strings";

export interface UrlConvertProps {
  mode: "markdown" | "text";
  strings: UiStrings;
  inputId: string;
}

type Phase = "idle" | "working" | "done" | "error";

interface UrlResult {
  html: string;
  title: string;
  markdown: string;
  finalUrl: string;
  bytes: number;
}

interface ProgressState {
  done: number;
  total: number;
  label: string;
}

/** The sample the QA harness feeds the URL tools, with a known Markdown answer. */
const SAMPLE_URL = "https://example.com/";
const SAMPLE_PAGE = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="description" content="Example page used by the converter sample." />
    <title>Example Page</title>
  </head>
  <body>
    <article>
      <h1 id="top">Welcome</h1>
      <p id="intro">A simple paragraph for the sample run.</p>
      <ul>
        <li>First</li>
        <li>Second</li>
      </ul>
    </article>
  </body>
</html>`;

export function UrlConvertTool({ mode, strings: t, inputId }: UrlConvertProps) {
  const [url, setUrl] = useState("");
  const [phase, setPhase] = useState<Phase>("idle");
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<ProgressState | null>(null);
  const [result, setResult] = useState<UrlResult | null>(null);
  const resultRef = useRef<HTMLDivElement>(null);

  const capability = mode === "markdown" ? "url-to-markdown" : "url-to-text";

  const convert = useCallback(
    async (target: string, page: { html: string; finalUrl: string; title: string }) => {
      const options: ConvertOptions = {
        baseUrl: page.finalUrl,
        keepNav: true,
        anchorPrefix: true,
      };
      const markdown = htmlToMarkdown(page.html, options);
      const plain = htmlToText(page.html, options);
      const text = mode === "markdown" ? markdown : plain;
      const blob = new Blob([text], {
        type: mode === "markdown" ? "text/markdown;charset=utf-8" : "text/plain;charset=utf-8",
      });
      const output = URL.createObjectURL(blob);
      const bytes = new TextEncoder().encode(text).length;
      return { html: page.html, title: page.title, markdown: text, finalUrl: page.finalUrl, bytes, output };
    },
    [mode]
  );

  const run = useCallback(async () => {
    const target = url.trim();
    if (!target) {
      setPhase("error");
      setError(t.toolActionWaiting);
      track("task_error", { capability, operation: "convert", reason: "missing-url" });
      return;
    }
    setPhase("working");
    setError(null);
    setResult(null);
    setProgress({ done: 0, total: 1, label: t.crawlStep1 });
    track("task_start", { capability, operation: "convert" });
    try {
      const page = await fetchPageHtml(target);
      setProgress({ done: 1, total: 1, label: t.crawlStep1 });
      const converted = await convert(target, page);
      setResult(converted);
      setPhase("done");
      track("task_complete", { capability, operation: "convert", bytes: converted.bytes });
      requestAnimationFrame(() => resultRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }));
    } catch (err) {
      setError(err instanceof Error ? err.message : t.crawlErrorFetch);
      setPhase("error");
      track("task_error", { capability, operation: "convert", reason: "fetch-failed" });
    }
  }, [url, convert, capability, t]);

  const runSample = useCallback(async () => {
    setUrl(SAMPLE_URL);
    setPhase("working");
    setError(null);
    setResult(null);
    setProgress({ done: 0, total: 1, label: t.crawlStep1 });
    track("task_start", { capability, operation: "convert", sample: true });
    try {
      const converted = await convert(SAMPLE_URL, {
        html: SAMPLE_PAGE,
        finalUrl: SAMPLE_URL,
        title: "Example Page",
      });
      setResult(converted);
      setPhase("done");
      track("task_complete", { capability, operation: "convert", sample: true, bytes: converted.bytes });
      requestAnimationFrame(() => resultRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }));
    } catch {
      setError(t.crawlErrorFetch);
      setPhase("error");
      track("task_error", { capability, operation: "convert", reason: "sample-failed" });
    }
  }, [convert, capability, t]);

  const busy = phase === "working";
  const actionLabel = busy
    ? t.toolActionWorking
    : mode === "markdown"
      ? t.urlMarkdownAction
      : t.urlTextAction;

  return (
    <TrackTask capability={capability} operation="convert" state={phase === "working" ? "working" : phase === "done" ? "success" : phase === "error" ? "error" : "idle"}>
      <section className="tool-frame" aria-label={capability === "url-to-markdown" ? t.pageUrlLabel : t.pageUrlLabel}>
        <div className="tool-card-inputs">
          <div className="field">
            <label htmlFor={`${inputId}-url`}>
              {t.pageUrlLabel}
              <button type="button" className="tool-link" onClick={() => runSample()}>
                {t.sampleAction}
              </button>
            </label>
            <input
              id={`${inputId}-url`}
              data-tool-input="page-url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://example.com"
              autoComplete="url"
              spellCheck={false}
              aria-describedby={`${inputId}-url-hint`}
              className="text-input"
            />
            <p className="tool-hint" id={`${inputId}-url-hint`}>
              {t.toolDropHint}
            </p>
          </div>

          <div className="capability-actions">
            <PrimaryAction onClick={run} disabled={busy} data-tool-start={capability} data-input="page-url">
              {actionLabel}
            </PrimaryAction>
          </div>
        </div>

        {phase === "error" && error && (
          <p className="tool-error" role="alert">
            {error}
            <button type="button" className="tool-link" onClick={() => run()} disabled={busy}>
              {t.toolRetryAction}
            </button>
          </p>
        )}

        {busy && progress && (
          <div className="crawl-progress" role="progressbar" aria-valuenow={progress.done} aria-valuemin={0} aria-valuemax={progress.total} aria-label={progress.label}>
            <div className="crawl-progress-bar" style={{ width: `${(progress.done / progress.total) * 100}%` }} />
            <span className="crawl-progress-text">
              {progress.label} · {progress.done}/{progress.total}
            </span>
          </div>
        )}

        {phase === "done" && result && (
          <div className="tool-result" ref={resultRef} data-tool-result={mode === "markdown" ? "url-to-markdown" : "url-to-text"}>
            <div className="result-head">
              <h2>{mode === "markdown" ? t.resultMarkdownLabel : t.resultTextLabel}</h2>
              <span className="result-meta">{t.resultChars.replace("{chars}", String(result.markdown.length))}</span>
              <div className="result-actions">
                <a
                  className="tool-link"
                  href={result.output}
                  download={mode === "markdown" ? "page.md" : "page.txt"}
                >
                  {mode === "markdown" ? t.downloadMarkdownAction : t.downloadTextAction}
                </a>
              </div>
            </div>
            <pre className="md-raw" data-tool-output>
              {result.markdown}
            </pre>
          </div>
        )}
      </section>
    </TrackTask>
  );
}
