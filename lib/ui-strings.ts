// The words the site's own code writes, in every language the site serves.
//
// Page copy lives in content/*.json. Everything else a visitor reads comes
// from here: a tool's labels, buttons, placeholders, progress and result
// states, error messages and their fixes, aria-labels, the header's and the
// footer's own words. A component never writes a sentence inline.
//
// How a page uses it: the page (a server component) knows its language
// (the resolved locale's code, or siteConfig.language) and passes
// `uiStringsFor(language)` to its "use client" tool as a prop; the tool
// renders `t.someKey`. This module imports nothing, so a client component
// that does import it ships only these strings, never lib/site-config.json.
// A new language is then a data change: add its entry below and its pages
// under /{code}/, and no component changes.

/** Every string the site's code uses, in the primary language. */
const primary = {
  skipToContent: "Skip to the tool",
  openMenu: "Open menu",
  closeMenu: "Close menu",
  guidesMenu: "Guides",
  convertNow: "Convert a page",
  brandHome: "Website to MD — home",

  toolPanelTitle: "Converter",
  toolFormatLabel: "Output format",
  toolFormatMarkdown: "Markdown",
  toolFormatText: "Plain text",
  toolSourceLabel: "Paste the page's HTML",
  toolSourcePlaceholder: "Paste HTML here — the full page source or a fragment both work.",
  toolSourceHint: "Everything converts on your device. Nothing is uploaded.",
  toolFileAction: "Upload an .html file",
  toolFileHint: "or drop a saved .html file here",
  toolFileLoaded: "Loaded {name} ({size}). Paste text replaces the file.",
  toolSampleAction: "Try a sample",
  toolSampleNote: "Loads a small example page into the input.",
  toolConvertReady: "Convert to Markdown",
  toolConvertWaiting: "Paste HTML to convert",
  toolConvertWorking: "Converting…",
  toolClearAction: "Clear",
  toolCopyAction: "Copy",
  toolCopiedAction: "Copied",
  toolDownloadAction: "Download .md",
  toolOutputTitle: "Markdown output",
  toolOutputPreview: "Preview",
  toolOutputRaw: "Markdown",
  toolOutputEmptyMeta: "{chars} characters",
  toolPreviewEmpty: "The preview appears here once you convert.",
  toolErrorEmpty: "There is nothing to convert yet. Paste HTML or upload a file above.",
  toolErrorTooLarge: "This input is over {limit}. Trim it or convert the page in sections.",
  toolStatusDone: "Converted in {ms} ms. Copy it, download it, or edit the input and run again.",
  toolUrlLabel: "Or paste a public page address",
  toolUrlPlaceholder: "https://example.com/docs/getting-started",
  toolUrlHint: "The Worker fetches the page and converts it. Public http(s) addresses only.",
  toolDownloadName: "converted.md",
  toolDownloadTextName: "converted.txt",
  toolDropHint: "…or drop an .html file here",
  toolDropzoneHint: "or drop an .html file here",
  toolDropzoneHintFile: "or drop an .html file here",
  toolFileReady: "Loaded {name}. Paste HTML in the box above.",
  toolAction: "Convert to Markdown",
  toolCopied: "Copied",
  toolWorking: "Converting…",
  toolEmpty: "Paste HTML or drop a file to convert.",
  toolResultLabel: "Markdown output",
  toolErrorLabel: "Could not convert that input",
  errorRetry: "Try again",
  toolRetryAction: "Try again",
  toolActionWaiting: "Enter a page address first",
  crawlErrorRobots: "That site asks crawlers not to fetch this page. Paste its HTML above instead.",

  formEmailLabel: "Your email (for the reply)",
  formMessageLabel: "Message",
  formSend: "Send message",
  formSending: "Sending…",
  formSent: "Thanks — your message was stored and will be answered.",
  formError: "The message could not be sent. Try again, or write to the address on this page.",

  toolActionText: "Convert this URL",
  toolResultMeta: "{chars} characters · {words} words",
  toolResultLabelText: "Text output",
  toolDownloadTextAction: "Download .txt",
  resultFromLabel: "Fetched from",
  crawlInputLabel: "Page address",
  crawlPlaceholder: "https://example.com/docs/getting-started",
  crawlAction: "Convert this URL",
  crawlWorking: "Fetching the page…",
  crawlErrorFailed: "That page could not be fetched. Check the address, or that the site allows fetching.",
  crawlErrorPrivate: "That address is private or local. Only public http(s) pages can be fetched.",

  errorInvalidUrl: "That is not a valid page address. Enter a full address starting with https://.",
  errorCrawlUnavailable: "The page could not be fetched right now. Check the address, or try again in a moment.",
  errorCrawlLimit: "That page is over this tool's limit. Convert a smaller section of it, or paste its HTML above.",
  errorAuthRequired: "That page needs a sign-in to read. Sign in first, or paste its HTML above.",
  crawlInputLabelText: "Page address",
  moreOptionsLabel: "More options",
  optFrontMatter: "Add front matter (title and source)",
  optStripImages: "Strip images",
  optAbsoluteLinks: "Make links absolute",
  optTextKeepLinks: "Keep link URLs",
  toolErrorMarkdown: "The page could not be converted to Markdown. Try another page, or paste its HTML above.",
  toolErrorText: "The page could not be converted to text. Try another page, or paste its HTML above.",
  errorNetwork: "The request did not go through. Check your connection and try again — your input is still here.",

  tableCheckedNote: "Checked {date}.",
  docsInputLabel: "Docs site address",
  docsPlaceholder: "https://example.com/docs/ or https://example.com/sitemap.xml",
  docsAction: "Crawl this docs site",
  docsWorking: "Crawling…",
  docsProgress: "Converted {done} of {total} pages",
  docsDoneMeta: "{ok} pages converted, {failed} failed",
  docsResultLabel: "Combined Markdown",
  docsDownloadZip: "Download ZIP",
  docsDownloadCombined: "Download combined .md",
  docsFailureHead: "{n} page(s) could not be fetched",
  docsPageLimit: "Free runs convert up to 10 pages. Pro converts up to 200 in one run.",
  docsInvalidUrl: "That is not a valid docs site address. Enter a full address starting with https://.",
  docsNoPages: "No documentation pages were found under that address. Try the sitemap.xml address instead.",
  llmsInputLabel: "Site or sitemap address",
  llmsPlaceholder: "https://example.com or https://example.com/sitemap.xml",
  llmsAction: "Generate llms.txt",
  llmsSampleAction: "Try the example",
  llmsWorking: "Reading the site…",
  llmsProgress: "Read {done} of {total} pages",
  llmsResultLabel: "llms.txt",
  llmsDownloadAction: "Download llms.txt",
  llmsInvalidUrl: "That is not a valid site address. Enter a full address starting with https://.",
  llmsNoPages: "No pages were found for that site. Try its sitemap.xml address instead.",
  backToToolHome: "Convert a page to Markdown now",
  backToToolHtml: "Paste HTML and convert it now",
  backToToolUrl: "Convert a URL now",
  backToToolText: "Extract clean text now",
  backToToolDocs: "Crawl your docs now",
  backToToolLlms: "Generate llms.txt now",
} satisfies Record<string, string>;

export type UiStringKey = keyof typeof primary;
export type UiStrings = Record<UiStringKey, string>;

/** Each secondary language, keyed by its locale code ("es", "pt"). Written
 * for that market, not translated word for word: its examples, units and
 * genres are the ones its visitors know. A key left out shows the primary
 * text, which QA reports on that locale's pages. */
const translations: Record<string, Partial<UiStrings>> = {
};

/** The strings of one language, the primary text filling any key it lacks. */
export function uiStringsFor(language: string): UiStrings {
  const code = (language || "").trim().toLowerCase();
  const own = translations[code] ?? translations[code.split("-")[0]] ?? {};
  return { ...primary, ...own } as UiStrings;
}

/** Fill "{name}" slots: formatMessage(t.toolErrorTooLarge, { limit: "50 MB" }). */
export function formatMessage(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (slot, name: string) => (name in values ? String(values[name]) : slot));
}

/** A number as this language writes it (1,234.5 or 1.234,5). */
export function formatNumber(value: number, language: string, options?: Intl.NumberFormatOptions): string {
  return new Intl.NumberFormat(language || "en", options).format(value);
}

/** A price in its own currency, as this language writes it (R$ 29,90, 9,99 €). */
export function formatPrice(amount: number, currency: string, language: string): string {
  return new Intl.NumberFormat(language || "en", { style: "currency", currency }).format(amount);
}
