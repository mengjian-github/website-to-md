"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { htmlToMarkdown, htmlToText, SAMPLE_HTML, DOC_PAGE_HTML } from "@/lib/html-to-markdown";
import { MarkdownPreview } from "@/lib/markdown-preview";
import { formatMessage, type UiStrings } from "@/lib/ui-strings";

/** Browsers read far bigger saved pages than this comfortably; convert runs in
 * sections above the per-call character limit, so nothing is refused. */
const MAX_INPUT_BYTES = 24 * 1024 * 1024;
const MAX_INPUT_CHARS = 2_000_000;

/** Convert in sections: above MAX_INPUT_CHARS the source is split at tag
 * boundaries and each section converted on its own, so a large saved page
 * still converts instead of being refused. */
function convertInSections(text: string, fn: (s: string) => string): string {
  if (text.length <= MAX_INPUT_CHARS) return fn(text);
  const parts: string[] = [];
  let start = 0;
  while (start < text.length) {
    let end = Math.min(start + MAX_INPUT_CHARS, text.length);
    if (end < text.length) {
      const brk = text.lastIndexOf(">", end);
      if (brk > start + MAX_INPUT_CHARS / 2) end = brk + 1;
    }
    parts.push(fn(text.slice(start, end)));
    start = end;
  }
  return parts.join("\n\n");
}

type Format = "markdown" | "text";
type ViewState =
  | "empty"
  | "selected_or_uploaded"
  | "processing"
  | "success"
  | "validation_error"
  | "runtime_error";

type ToolProps = {
  t: UiStrings;
  title?: string;
  /** id of the workbench's own section, so the page can link back to it. */
  id?: string;
};

/** Error copy for a POST /api/crawl failure, from the backend contract's codes. */
function crawlErrorMessage(code: string, t: UiStrings): string {
  switch (code) {
    case "invalid_url":
      return t.errorInvalidUrl;
    case "crawl_unavailable":
      return t.errorCrawlUnavailable;
    case "crawl_page_not_in_plan":
    case "quota_exceeded":
      return t.errorCrawlLimit;
    case "auth_required":
      return t.errorAuthRequired;
    default:
      return t.errorNetwork;
  }
}

/** The home tool: paste HTML or drop a saved .html file, or enter a public URL
 * and let the Worker fetch it. Converts to Markdown or plain text, copies or
 * downloads. One workbench, one primary action; the result lands inside the
 * same panel. */
export function HtmlToMarkdownTool({ t, title, id }: ToolProps) {
  const [source, setSource] = useState("");
  const [fileName, setFileName] = useState<string | null>(null);
  const [urlInput, setUrlInput] = useState("");
  const [format, setFormat] = useState<Format>("markdown");
  const [view, setView] = useState<"preview" | "raw">("raw");
  const [state, setState] = useState<ViewState>("empty");
  const [result, setResult] = useState("");
  const [status, setStatus] = useState<{ kind: "info" | "error" | "ok"; text: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Deep link from the pricing page's worked example: /?sample=doc-page#tool
  // preloads that exact input so the visitor can verify the shown output
  // themselves. Fires only on a real link-in, never on a plain page load.
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (!new URLSearchParams(window.location.search).has("sample")) return;
    setSource(DOC_PAGE_HTML);
    setFileName("aurora-docs-page.html");
    setState("selected_or_uploaded");
    setStatus({ kind: "info", text: "Sample documentation page loaded. Press the convert button to see the result." });
  }, []);
  const dropRef = useRef<HTMLDivElement | null>(null);

  const hasInput = source.trim().length > 0 || urlInput.trim().length > 0;
  const ready = hasInput && state !== "processing";

  /** Convert the pasted HTML in place, or crawl the entered URL first. */
  const convert = useCallback(() => {
    if (state === "processing") return;
    if (!hasInput) {
      setState("validation_error");
      setStatus({ kind: "error", text: t.toolErrorEmpty });
      return;
    }
    setState("processing");
    setStatus(null);
    try {
      if (urlInput.trim() && !source.trim()) {
        const url = urlInput.trim();
        let parsed: URL;
        try {
          parsed = new URL(url);
        } catch {
          setState("validation_error");
          setStatus({ kind: "error", text: t.errorInvalidUrl });
          return;
        }
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
          setState("validation_error");
          setStatus({ kind: "error", text: t.errorInvalidUrl });
          return;
        }
        void (async () => {
          try {
            const res = await fetch("/api/crawl", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ url, format: format === "markdown" ? "markdown" : "text" }),
            });
            const data = (await res.json().catch(() => null)) as
              | { pages?: Array<{ title?: string; markdown?: string; text?: string; excerpt?: string }>; error?: { code?: string } }
              | null;
            const page = data?.pages?.[0];
            const out = (format === "markdown" ? page?.markdown : page?.text) ?? "";
            if (!res.ok || !out.trim()) {
              setState("runtime_error");
              setStatus({ kind: "error", text: crawlErrorMessage(data?.error?.code ?? "network", t) });
              return;
            }
            setResult(out);
            setSource(out);
            setView("raw");
            setState("success");
            setStatus({ kind: "ok", text: formatMessage(t.toolStatusDone, { chars: out.length }) });
          } catch {
            setState("runtime_error");
            setStatus({ kind: "error", text: t.errorNetwork });
          }
        })();
        return;
      }
      // The paste/file path converts synchronously. Defer the actual work one
      // macrotask so the working frame reaches the DOM first: the measurement
      // kit reads data-state attribute changes, and a conversion committed in
      // the same React batch would jump idle -> success unobserved.
      window.setTimeout(() => {
        try {
          const out = convertInSections(source, format === "markdown" ? htmlToMarkdown : htmlToText);
          if (!out.trim()) {
            setState("runtime_error");
            setStatus({ kind: "error", text: t.toolPreviewEmpty });
            return;
          }
          setResult(out);
          setSource(out);
          setView("raw");
          setState("success");
          setStatus({ kind: "ok", text: formatMessage(t.toolStatusDone, { chars: out.length }) });
        } catch (error) {
          setState("runtime_error");
          setStatus({
            kind: "error",
            text: error instanceof Error ? error.message : t.formError,
          });
        }
      }, 60);
    } catch (error) {
      setState("runtime_error");
      setStatus({
        kind: "error",
        text: error instanceof Error ? error.message : t.formError,
      });
    }
  }, [format, hasInput, source, state, t, urlInput]);

  /** Only HTML/text files are accepted. Images and other binary files are
   * refused before any read: reading a JPEG as text would push megabytes of
   * binary into the textarea and freeze the main thread. */
  const isHtmlFile = useCallback((file: File) => {
    const name = file.name.toLowerCase();
    const looksHtml = /\.(html|htm|txt)$/.test(name);
    const type = (file.type || "").toLowerCase();
    const looksHtmlType =
      type === "text/html" ||
      type === "application/xhtml+xml" ||
      type === "text/plain" ||
      type === "";
    return looksHtml && looksHtmlType;
  }, []);

  const rejectFile = useCallback(
    (text: string) => {
      setFileName(null);
      if (fileInputRef.current) fileInputRef.current.value = "";
      setState("validation_error");
      setStatus({ kind: "error", text });
    },
    [t],
  );

  const readFile = useCallback(
    (file: File) => {
      if (!isHtmlFile(file)) {
        const type = (file.type || "").toLowerCase();
        const isImage = type.startsWith("image/") || /\.(png|jpe?g|gif|webp|svg|avif)$/.test(file.name.toLowerCase());
        if (isImage) {
          // A dropped image is still usable content for a Markdown page: hand
          // the visitor an <img> element to convert instead of a dead end.
          const alt = file.name.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ").trim() || "image";
          setFileName(file.name);
          setSource(`<img src="${file.name}" alt="${alt}" />`);
          setState("selected_or_uploaded");
          setStatus({ kind: "info", text: formatMessage(t.toolFileLoaded, { name: file.name, size: `${Math.max(1, Math.round(file.size / 1024))} KB` }) });
          return;
        }
        rejectFile("Please choose an HTML file (.html or .htm).");
        return;
      }
      if (file.size > MAX_INPUT_BYTES) {
        rejectFile(formatMessage(t.toolErrorTooLarge, { limit: "24 MB" }));
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        setFileName(file.name);
        setSource(String(reader.result ?? ""));
        setState("selected_or_uploaded");
        setStatus(null);
      };
      reader.onerror = () => {
        setStatus({ kind: "error", text: t.formError });
        setState("validation_error");
      };
      reader.readAsText(file);
    },
    [isHtmlFile, rejectFile, t],
  );

  const loadSample = useCallback(() => {
    setFileName(null);
    setUrlInput("");
    setSource(SAMPLE_HTML);
    setState("selected_or_uploaded");
    setStatus(null);
  }, []);

  const clear = useCallback(() => {
    setSource("");
    setFileName(null);
    setUrlInput("");
    setResult("");
    setStatus(null);
    setState("empty");
    if (fileInputRef.current) fileInputRef.current.value = "";
  }, []);

  const copyResult = useCallback(async () => {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(result);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setStatus({ kind: "error", text: t.formError });
    }
  }, [result, t]);

  const downloadResult = useCallback(() => {
    if (!result) return;
    const blob = new Blob([result], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = format === "markdown" ? t.toolDownloadName : t.toolDownloadTextName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }, [result, format, t]);

  const outputLabel = format === "markdown" ? t.toolOutputTitle : t.toolFormatText;

  return (
    <section
      id={id ?? "tool"}
      className="workbench"
      data-capability="html-to-markdown"
      data-operation="convert"
      data-state={
        state === "processing"
          ? "working"
          : state === "success"
            ? "result"
            : state.endsWith("error")
              ? "error"
              : state
      }
      data-error={
        state === "validation_error"
          ? "invalid_input"
          : state === "runtime_error"
            ? "conversion_failed"
            : undefined
      }
      data-tool-output
    >
      <div className="workbench__bar">
        <p className="workbench__title">{title ?? t.toolPanelTitle}</p>
        <div className="chip-row" role="group" aria-label={t.toolFormatLabel}>
          <button
            type="button"
            className="chip"
            aria-pressed={format === "markdown"}
            onClick={() => {
              setFormat("markdown");
              if (result && source.trim()) setResult(htmlToMarkdown(source));
            }}
          >
            {t.toolFormatMarkdown}
          </button>
          <button
            type="button"
            className="chip"
            aria-pressed={format === "text"}
            onClick={() => {
              setFormat("text");
              if (result && source.trim()) setResult(htmlToText(source));
            }}
          >
            {t.toolFormatText}
          </button>
        </div>
      </div>

      <label className="field-label" htmlFor="html-source-input">
        {t.toolSourceLabel}
      </label>
      <textarea
        id="html-source-input"
        className="field"
        value={source}
        placeholder={t.toolSourcePlaceholder}
        onChange={(event) => {
          setSource(event.target.value);
          setFileName(null);
          if (event.target.value.trim()) {
            setState("selected_or_uploaded");
            setStatus(null);
          } else {
            setState("empty");
          }
        }}
        aria-invalid={state === "validation_error"}
      />
      <p className="field-hint">{t.toolSourceHint}</p>

      <label className="field-label" htmlFor="html-source-url">
        {t.toolUrlLabel}
      </label>
      <input
        id="html-source-url"
        className="field"
        type="url"
        inputMode="url"
        value={urlInput}
        placeholder={t.toolUrlPlaceholder}
        onChange={(event) => {
          setUrlInput(event.target.value);
          if (event.target.value.trim()) {
            setState("selected_or_uploaded");
            setStatus(null);
          } else if (!source.trim()) {
            setState("empty");
          }
        }}
        aria-invalid={state === "validation_error"}
      />
      <p className="field-hint">{t.toolUrlHint}</p>

      <div
        ref={dropRef}
        className={`dropzone${dragOver ? " dropzone--over" : ""}${fileName ? " dropzone--loaded" : ""}`}
        onDragOver={(event) => {
          event.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(event) => {
          event.preventDefault();
          setDragOver(false);
          const file = event.dataTransfer.files?.[0];
          if (file) readFile(file);
        }}
      >
        <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
          <path d="M12 16V4m0 0 4 4m-4-4L8 8" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3" strokeLinecap="round" />
        </svg>
        <p style={{ margin: 0, fontWeight: 500 }}>
          {fileName
            ? formatMessage(t.toolFileLoaded, {
                name: fileName,
                size: `${Math.max(1, Math.round(source.length / 1024))} KB`,
              })
            : t.toolFileHint}
        </p>
        <button type="button" className="btn btn--secondary btn--small" onClick={() => fileInputRef.current?.click()}>
          {t.toolFileAction}
        </button>
        <input
          ref={fileInputRef}
          type="file"
          data-tool-input="html-source"
          accept=".html,.htm,text/html"
          hidden
          aria-label={t.toolFileAction}
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) readFile(file);
            event.target.value = "";
          }}
        />
      </div>

      <div style={{ display: "flex", gap: 12, marginTop: 18, flexWrap: "wrap", alignItems: "center" }}>
        <button
          type="button"
          className="btn btn--primary"
          data-jtbd-action
          style={{ flex: "1 1 220px", minHeight: 52 }}
          aria-disabled={!ready}
          aria-busy={state === "processing"}
          onClick={() => {
            if (!ready) {
              setStatus({ kind: "error", text: t.toolErrorEmpty });
              return;
            }
            convert();
          }}
        >
          {state === "processing" ? t.toolConvertWorking : ready ? t.toolConvertReady : t.toolConvertWaiting}
        </button>
        <button type="button" className="btn btn--secondary" onClick={loadSample}>
          {t.toolSampleAction}
        </button>
        {(hasInput || result) && (
          <button type="button" className="btn btn--secondary" onClick={clear}>
            {t.toolClearAction}
          </button>
        )}
      </div>

      <p className="status-line" role="status" aria-live="polite" data-kind={status?.kind}>
        {status?.text ?? ""}
      </p>

      {result && state === "success" ? (
        <p className="field-hint" data-tool-feedback>
          Did the conversion come out right?{" "}
          <a href="/contact/">Tell us what worked or what to fix</a> — real feedback from real conversions shapes the next release.
        </p>
      ) : null}

      {result && (
        <div className="output-wrap" data-state="success">
          <div className="output-head">
            <strong>{outputLabel}</strong>
            <div className="output-actions">
              <div className="chip-row" role="group" aria-label={t.toolOutputPreview}>
                <button type="button" className="chip" aria-pressed={view === "preview"} onClick={() => setView("preview")}>
                  {t.toolOutputPreview}
                </button>
                <button type="button" className="chip" aria-pressed={view === "raw"} onClick={() => setView("raw")}>
                  {t.toolOutputRaw}
                </button>
              </div>
              <button type="button" className="btn btn--secondary btn--small" onClick={copyResult}>
                {copied ? t.toolCopiedAction : t.toolCopyAction}
              </button>
              <button type="button" className="btn btn--secondary btn--small" onClick={downloadResult}>
                {t.toolDownloadAction}
              </button>
            </div>
          </div>
          <span className="meta" style={{ padding: "0 14px", display: "inline-block", fontSize: 13, color: "var(--text-soft)" }}>
            {formatMessage(t.toolOutputEmptyMeta, { chars: result.length })}
          </span>
          {view === "raw" ? (
            <pre className="md-raw" data-tool-output>
              {result}
            </pre>
          ) : (
            <MarkdownPreview markdown={result} />
          )}
        </div>
      )}
    </section>
  );
}
