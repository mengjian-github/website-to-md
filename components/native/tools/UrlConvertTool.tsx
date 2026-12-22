"use client";

import { useCallback, useMemo, useState, type FormEvent } from "react";
import { Field, Dropzone, PrimaryAction } from "@/components/Layout";
import { track } from "@/lib/shipsite-events";
import { fetchPage } from "@/lib/fetch-page";
import { htmlToMarkdown, htmlToText } from "@/lib/html-to-md";
import { TrackTask } from "@/components/TrackTask";

type Mode = "markdown" | "text";

type ConvertOptions = { frontMatter: boolean; stripNav: boolean };
type ConvertResult = { output: string; bytes: number; chars: number; words: number };

/** The QA harness' sample URL: a public sample domain. */
const SAMPLE_URL = "https://example.com/";

type T = Record<string, string>;

interface UrlConvertToolProps {
  mode: Mode;
  t: T;
}

export function UrlConvertTool({ mode, t }: UrlConvertToolProps) {
  const [url, setUrl] = useState("");
  const [state, setState] = useState<"idle" | "working" | "done" | "error">("idle");
  const [result, setResult] = useState<ConvertResult | null>(null);
  const [finalUrl, setFinalUrl] = useState("");
  const [error, setError] = useState("");
  const [options, setOptions] = useState<ConvertOptions>({ frontMatter: true, stripNav: true });
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number; label: string } | null>(null);
  const capability = mode === "markdown" ? "url-to-markdown" : "url-to-text";

  const trimmed = url.trim();
  const valid = trimmed.length > 0 && /^https?:\/\//i.test(trimmed);

  /** The line under the address box: the waiting state, the invalid address, or the address's own hint. */
  const inputHint =
    state === "error" && !valid
      ? error || (t.crawlInvalid ?? "Enter a full address starting with https://")
      : valid
        ? t.crawlHint ?? ""
        : t.crawlInputHint ?? "The full address, starting with https://";

  const convert = useCallback(
    async (pageUrl: string, page: { html: string; finalUrl: string }) => {
      const convertOptions = {
        ...options,
        ...(page.finalUrl && { baseUrl: page.finalUrl }),
      };
      const output =
        mode === "markdown" ? htmlToMarkdown(page.html, convertOptions) : htmlToText(page.html, convertOptions);
      const chars = output.length;
      const words = output.split(/\s+/).filter(Boolean).length;
      return { output, bytes: new Blob([output]).size, chars, words };
    },
    [mode, options],
  );

  const handleSubmit = useCallback(
    async (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      if (busy || state === "working") return;
      const target = url.trim();
      if (!target) {
        setState("error");
        setError(t.toolActionWaiting ?? "Enter a page address first");
        return;
      }
      if (!/^https?:\/\//i.test(target)) {
        setState("error");
        setError(t.errorInvalidUrl ?? "Enter a full address starting with https://");
        return;
      }
      setBusy(true);
      setState("working");
      setError("");
      setProgress({ done: 0, total: 1, label: t.crawlStep1 });
      track("task_start", { capability, operation: "convert" });
      try {
        const page = await fetchPage(target);
        if (!page.ok) {
          setError(
            page.kind === "invalid"
              ? t.errorInvalidUrl
              : page.kind === "private"
                ? t.errorAuthRequired
                : page.kind === "network"
                  ? t.errorCrawlUnavailable
                  : t.errorFetchFailed,
          );
          setState("error");
          track("task_error", {
            capability,
            operation: "convert",
            reason: page.kind === "private" ? "auth_required" : page.kind === "network" ? "crawl_unavailable" : "failed",
          });
          return;
        }
        const converted = await convert(target, page);
        setResult(converted);
        setFinalUrl(page.finalUrl || target);
        setState("done");
        track("task_complete", { capability, operation: "convert", bytes: converted.bytes });
      } catch (cause) {
        const code =
          cause instanceof Error && cause.message === "auth_required"
            ? "auth_required"
            : cause instanceof Error && cause.message === "crawl_limit"
            ? "crawl_limit"
            : cause instanceof Error && /^fetch_failed:/.test(cause.message)
            ? "crawl_unavailable"
            : "failed";
        setError(
          code === "auth_required"
            ? t.errorAuthRequired
            : code === "crawl_limit"
            ? t.errorCrawlLimit
            : code === "crawl_unavailable"
            ? t.errorCrawlUnavailable
            : t.errorFetchFailed,
        );
        setState("error");
        track("task_error", { capability, operation: "convert", reason: code });
      } finally {
        setBusy(false);
        setProgress(null);
      }
    },
    [busy, capability, convert, state, t, url],
  );

  const handleSample = useCallback(() => {
    setUrl(SAMPLE_URL);
    setState("idle");
    setError("");
    setResult(null);
    setFinalUrl("");
  }, []);

  const downloadName = useMemo(() => {
    if (!finalUrl) return mode === "markdown" ? "page.md" : "page.txt";
    try {
      const u = new URL(finalUrl);
      const seg = (u.pathname.split("/").filter(Boolean).pop() ?? "index").replace(/\.[^.]+$/, "");
      return `${u.hostname.replace(/^www\./, "")}-${seg || "index"}.${mode === "markdown" ? "md" : "txt"}`;
    } catch {
      return mode === "markdown" ? "page.md" : "page.txt";
    }
  }, [finalUrl, mode]);

  const download = useCallback(() => {
    if (!result) return;
    const blob = new Blob([result.output], { type: "text/markdown;charset=utf-8" });
    const href = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = href;
    a.download = downloadName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(href);
  }, [downloadName, result]);

  const copy = useCallback(async () => {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(result.output);
    } catch {
      /* clipboard refused: the textarea stays selectable */
    }
  }, [result]);

  return (
    <>
      <TrackTask
        capability={capability}
        operation="convert"
        state={state === "done" ? "complete" : state}
        error={state === "error" ? error : undefined}
      />
      <form className="ss-tool" onSubmit={handleSubmit} noValidate>
        <Field
          label={t.crawlInputLabel ?? "Page address"}
          htmlFor="url-input"
        >
          <input
            className="ss-input"
            type="url"
            inputMode="url"
            spellCheck={false}
            autoComplete="off"
            value={url}
            onChange={(e) => {
              setUrl(e.target.value);
              if (state === "error") {
                setState("idle");
                setError("");
              }
            }}
            id="url-input"
            aria-describedby="url-input-hint"
            placeholder={t.crawlPlaceholder ?? "https://example.com/docs/getting-started"}
          />
          <p id="url-input-hint" className="ss-hint" role={state === "error" && !valid ? "alert" : undefined}>
            {inputHint}
          </p>
        </Field>

        <div className="ss-tool-actions">
          <PrimaryAction
            type="submit"
            disabled={!valid || busy}
            aria-busy={busy}
            hint={valid ? undefined : t.crawlInputHint ?? "The full address, starting with https://"}
          >
            {busy
              ? t.crawlWorking ?? "Reading the page…"
              : mode === "markdown"
              ? t.crawlAction ?? "Convert this URL"
              : t.toolActionText ?? "Convert this URL"}
          </PrimaryAction>
          <button type="button" className="ss-link-action" data-action="sample" onClick={handleSample}>
            {t.toolSampleAction ?? "Try a sample"}
          </button>
        </div>

        <p className="ss-tool-hint">{t.toolUrlHint ?? "Public pages only — the address is sent to our server to read the page."}</p>

        {state === "error" && error ? (
          <p className="ss-tool-error" role="alert" data-error="fetch">
            {error}
          </p>
        ) : null}

        {state === "working" ? (
          <div className="ss-tool-progress">
            <div
              className="ss-progress"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={progress ? Math.round((progress.done / progress.total) * 100) : 0}
              aria-label={progress?.label}
            >
              <span
                className="ss-progress-bar"
                style={{ width: progress ? `${Math.round((progress.done / progress.total) * 100)}%` : "0%" }}
              />
            </div>
            <p className="ss-progress-label">{progress?.label ?? t.crawlWorking ?? "Reading the page…"}</p>
          </div>
        ) : null}

        {state === "done" && result ? (
          <div className="ss-result" data-result="markdown">
            <div className="ss-result-head">
              <h2 className="ss-result-title">{t.toolResultTitle ?? "Markdown output"}</h2>
              <p className="ss-result-meta">
                {t.toolResultMeta
                  ? t.toolResultMeta.replace("{chars}", String(result.chars)).replace("{words}", String(result.words))
                  : `${result.chars} characters · ${result.words} words`}
              </p>
              <div className="ss-result-actions">
                <button type="button" className="ss-btn ss-btn--primary" data-action="download" onClick={download}>
                  {mode === "markdown"
                    ? t.toolDownloadAction ?? "Download .md"
                    : t.toolDownloadTextAction ?? "Download .txt"}
                </button>
                <button type="button" className="ss-btn ss-btn--secondary" data-action="copy" onClick={copy}>
                  {t.toolCopyAction ?? "Copy"}
                </button>
              </div>
            </div>
            <pre className="ss-result-body" data-tool-output tabIndex={0}>
              {result.output}
            </pre>
          </div>
        ) : null}
      </form>
    </>
  );
}
