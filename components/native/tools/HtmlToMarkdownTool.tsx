"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { htmlToMarkdown, htmlToText, SAMPLE_HTML, DOC_PAGE_HTML } from "@/lib/html-to-markdown";
import { MarkdownPreview } from "@/lib/markdown-preview";
import { formatMessage, type UiStrings } from "@/lib/ui-strings";
import { TrackTask } from "@/components/TrackTask";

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
  const [input, setInput] = useState<"local" | "url">("local");
  const [size, setSize] = useState(0);
  const reading = useRef(false);
  const revision = useRef(0);
  const pending = useRef<AbortController | null>(null);
  const invalidate = useCallback(() => {
    ++revision.current;
    pending.current?.abort();
    pending.current = null;
    reading.current = false;
    setStatus(null);
    setCopied(false);
    setResult("");
    setView("raw");
    setState("empty");
  }, []);
  useEffect(() => () => {
    ++revision.current;
    pending.current?.abort();
  }, []);
  const hasInput = !!(input === "url" ? urlInput : source).trim();
  function chooseInput(next: "local" | "url") {
    if (next === input) return;
    invalidate();
    setInput(next);
    if ((next === "url" ? urlInput : source).trim()) setState("selected_or_uploaded");
  }
  function chooseFormat(next: Format) {
    if (next === format) return;
    setFormat(next);
    // Reading a local file is independent of its output format.
    if (input === "local" && state === "processing" && reading.current) return;
    invalidate();
    if (hasInput) setState("selected_or_uploaded");
    if (input === "local" && result && source.trim()) {
      try {
        const out = convertInSections(source, next === "markdown" ? htmlToMarkdown : htmlToText);
        if (out.trim()) {
          setState("success");
          setResult(out);
        } else {
          setStatus({ kind: "error", text: "No readable content in this format." });
        }
      } catch {
        setStatus({ kind: "error", text: t.formError });
      }
    }
  }

  // Deep link from the pricing page's worked example: /?sample=doc-page#tool
  // preloads that exact input so the visitor can verify the shown output
  // themselves. Fires only on a real link-in, never on a plain page load.
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (!new URLSearchParams(window.location.search).has("sample")) return;
    setSource(DOC_PAGE_HTML);
    setSize(new Blob([DOC_PAGE_HTML]).size);
    setFileName("aurora-docs-page.html");
    setState("selected_or_uploaded");
    setStatus({ kind: "info", text: "Sample documentation page loaded. Press the convert button to see the result." });
  }, []);

  const ready = hasInput && state !== "processing" && state !== "validation_error";

  /** Convert the pasted HTML in place, or crawl the entered URL first. */
  const convert = useCallback(() => {
    if (state === "processing") return;
    if (!hasInput) {
      setState("validation_error");
      setStatus({ kind: "error", text: t.toolErrorEmpty });
      return;
    }
    const edit = ++revision.current;
    setResult("");
    setCopied(false);
    const started = performance.now();
    setState("processing");
    setStatus(null);
    try {
      if (input === "url") {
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
            const guard = new AbortController();
            pending.current = guard;
            const res = await fetch("/api/crawl", {
              signal: guard.signal,
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ url, format: format === "markdown" ? "markdown" : "text" }),
            });
            const data = (await res.json().catch(() => null)) as
              | { pages?: Array<{ title?: string; markdown?: string; text?: string; excerpt?: string }>; error?: { code?: string } }
              | null;
            if (edit !== revision.current) return;
            const page = data?.pages?.[0];
            const out = (format === "markdown" ? page?.markdown : page?.text) ?? "";
            if (!res.ok || !out.trim()) {
              setState("runtime_error");
              setStatus({ kind: "error", text: crawlErrorMessage(data?.error?.code ?? "network", t) });
              return;
            }
            setResult(out);
            setView("raw");
            setState("success");
            setStatus({ kind: "ok", text: formatMessage(t.toolStatusDone, { chars: out.length, ms: Math.round(performance.now() - started) }) });
          } catch {
            if (edit !== revision.current) return;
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
        if (edit !== revision.current) return;
        try {
          const out = convertInSections(source, format === "markdown" ? htmlToMarkdown : htmlToText);
          if (!out.trim()) {
            setState("runtime_error");
            setStatus({ kind: "error", text: "No readable content. Try HTML containing the main article." });
            return;
          }
          setResult(out);
          setView("raw");
          setState("success");
          setStatus({ kind: "ok", text: formatMessage(t.toolStatusDone, { chars: out.length, ms: Math.round(performance.now() - started) }) });
        } catch (error) {
          setState("runtime_error");
          setStatus({
            kind: "error",
            text: "Conversion failed. Check your HTML and try again.",
          });
        }
      }, 60);
    } catch (error) {
      setState("runtime_error");
      setStatus({
        kind: "error",
        text: "Conversion failed. Check your HTML and try again.",
      });
    }
  }, [format, hasInput, input, source, state, t, urlInput]);

  /** Never read binary images as text. Only use their file names. */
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
    [],
  );

  const readFile = useCallback(
    (file: File) => {
      invalidate();
      const edit = revision.current;
      setInput("local");
      if (fileInputRef.current) fileInputRef.current.value = "";
      setFileName(null);
      setSource("");
      if (!isHtmlFile(file)) {
        const type = (file.type || "").toLowerCase();
        const isImage = type.startsWith("image/") || /\.(png|jpe?g|gif|webp|svg|avif)$/.test(file.name.toLowerCase());
        if (isImage) {
          // A dropped image is still usable content for a Markdown page: hand
          // the visitor an <img> element to convert instead of a dead end.
          const alt = file.name.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ").trim() || "image";
          setFileName(file.name);
          setSize(file.size);
          const image = document.implementation.createHTMLDocument().createElement("img");
          image.setAttribute("src", encodeURIComponent(file.name));
          image.setAttribute("alt", alt);
          setSource(image.outerHTML);
          setState("selected_or_uploaded");
          setStatus({ kind: "info", text: "This converts the local image reference only. Keep the image beside the downloaded file." });
          return;
        }
        rejectFile("Please choose an HTML file (.html or .htm).");
        return;
      }
      if (file.size > MAX_INPUT_BYTES) {
        rejectFile(formatMessage(t.toolErrorTooLarge, { limit: "24 MB" }));
        return;
      }
      setState("processing");
      reading.current = true;
      const reader = new FileReader();
      reader.onload = () => {
        if (revision.current !== edit) return;
        reading.current = false;
        if (!String(reader.result ?? "").trim()) {
          setState("validation_error");
          setStatus({ kind: "error", text: "This file is empty. Choose a file with readable HTML." });
          return;
        }
        setResult("");
        setFileName(file.name);
        setSize(file.size);
        setSource(String(reader.result ?? ""));
        setState("selected_or_uploaded");
        setStatus(null);
      };
      reader.onerror = () => {
        if (revision.current !== edit) return;
        reading.current = false;
        setStatus({ kind: "error", text: "Could not open this file. Try a different file or paste its HTML." });
        setState("validation_error");
      };
      reader.readAsText(file);
    },
    [invalidate, isHtmlFile, rejectFile, t],
  );

  const loadSample = useCallback(() => {
    invalidate();
    setInput("local");
    setFileName(null);
    setResult("");
    setSource(SAMPLE_HTML);
    setState("selected_or_uploaded");
    setStatus(null);
  }, [invalidate]);

  const clear = useCallback(() => {
    invalidate();
    setSource("");
    setFileName(null);
    setUrlInput("");
    setResult("");
    setStatus(null);
    setState("empty");
    if (fileInputRef.current) fileInputRef.current.value = "";
  }, [invalidate]);

  const copyResult = useCallback(async () => {
    if (!result) return;
    try {
      const current = revision.current;
      await navigator.clipboard.writeText(result);
      if (current !== revision.current) return;
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setStatus({ kind: "error", text: "Copy is unavailable. Select the output below or download it." });
    }
  }, [result, t]);

  const downloadResult = useCallback(() => {
    if (!result) return;
    const blob = new Blob([result], { type: format === "markdown" ? "text/markdown;charset=utf-8" : "text/plain;charset=utf-8" });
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

  // A sample-loaded run (Try a sample, or the ?sample deep link) is reported
  // as a sample, not real usage, until the visitor replaces the input.
  const isSampleInput = input === "local" && (source === SAMPLE_HTML || source === DOC_PAGE_HTML);
  const trackState =
    state === "empty"
      ? "idle"
      : state === "selected_or_uploaded"
      ? "ready"
      : state === "processing"
      ? "working"
      : state === "success"
      ? "complete"
      : "error";

  return (
    <div data-shipsite-sample={isSampleInput ? "" : undefined}>
      <TrackTask capability="html-to-markdown" operation="convert" state={trackState} error={state === "validation_error" ? "invalid_input" : state === "runtime_error" ? "conversion_failed" : undefined} />
      <section
      id={id ?? "tool"}
      className="workbench"
      data-tool-output
    >
      <div className="workbench__bar">
        <div className="source-picker" role="group" aria-label={title ?? t.toolPanelTitle}>
          <button type="button" aria-pressed={input === "local"} onClick={() => chooseInput("local")}>HTML or file</button>
          <button type="button" aria-pressed={input === "url"} onClick={() => chooseInput("url")}>Public URL</button>
        </div>
        <div className="chip-row" role="group" aria-label={t.toolFormatLabel}>
          <button
            type="button"
            className="chip"
            aria-pressed={format === "markdown"}
            onClick={() => chooseFormat("markdown")}
          >
            {t.toolFormatMarkdown}
          </button>
          <button
            type="button"
            className="chip"
            aria-pressed={format === "text"}
            onClick={() => chooseFormat("text")}
          >
            {t.toolFormatText}
          </button>
        </div>
      </div>

      {input === "local" ? (
        <div className={dragOver ? "local-panel is-dragging" : "local-panel"}
          onDragOver={e => {
            if (e.dataTransfer.types.includes("Files")) { e.preventDefault(); setDragOver(true); }
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={e => {
            setDragOver(false);
            const file = e.dataTransfer.files?.[0];
            if (!file) return;
            e.preventDefault();
            readFile(file);
          }}>
          <div className="input-head">
            <label className="field-label" htmlFor="html-source-input"><span>Paste </span>HTML</label>
            <button type="button" className="local-file" onClick={() => fileInputRef.current?.click()}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                <path d="M12 16V4m0 0 4 4m-4-4L8 8M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              Choose file
            </button>
            <input ref={fileInputRef} type="file" data-tool-input="html-source" accept=".html,.htm,.txt,text/html,text/plain,image/*"
              hidden aria-label="Choose an HTML, text or image file" onChange={e => {
                const file = e.target.files?.[0];
                if (file) readFile(file);
                e.currentTarget.value = "";
              }} />
          </div>
          <textarea id="html-source-input" className="field" spellCheck={false} value={source}
            placeholder="Paste HTML here or drop a saved .html file"
            aria-describedby="local-hint" aria-invalid={state === "validation_error"}
            onChange={e => {
              invalidate();
              setSource(e.target.value);
              setFileName(null);
              if (e.target.value.trim()) setState("selected_or_uploaded");
            }} />
          <p className="field-hint" id="local-hint">{fileName && formatMessage(t.toolFileLoaded, {
            name: fileName,
            size: size < 1024 ? String(size) + " B" : (size / 1024).toFixed(1) + " KB",
          })} {t.toolSourceHint}</p>
        </div>
      ) : (
        <div className="url-panel">
          <label className="field-label" htmlFor="html-source-url">Public page address</label>
          <input id="html-source-url" type="url" inputMode="url" className="field" value={urlInput}
            autoComplete="off" placeholder={t.toolUrlPlaceholder} aria-describedby="address-hint"
            onChange={e => {
              invalidate();
              setUrlInput(e.target.value);
              if (e.target.value.trim()) setState("selected_or_uploaded");
            }}
            onKeyDown={e => { if (e.key === "Enter" && ready) convert(); }}
            aria-invalid={state === "validation_error"} />
          <p className="field-hint" id="address-hint">Only the public URL is sent to the server when you convert.</p>
        </div>
      )}


      <div className="convert-row">
        <button
          type="button"
          className="btn btn--primary"
          data-jtbd-action
          disabled={!ready}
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
          {state === "processing" ? t.toolConvertWorking : format === "markdown" ? t.toolConvertReady : "Convert to plain text"}
        </button>
        <button type="button" className="btn btn--secondary" onClick={loadSample}>
          {t.toolSampleAction}
        </button>
        {(source || urlInput || result || status || state === "processing") && (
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
              <div className="chip-row" hidden={format === "text"} role="group" aria-label={t.toolOutputPreview}>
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
          {view === "raw" || format === "text" ? (
            <pre className="md-raw" data-tool-output>
              {result}
            </pre>
          ) : (
            <MarkdownPreview markdown={result} />
          )}
        </div>
      )}
    </section>
    </div>
  );
}
