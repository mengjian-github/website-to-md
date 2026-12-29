import { contentFromRoute, type PageContent, type PageSection } from "@/lib/content";
import { siteConfig, type SiteConfig } from "@/lib/site-config";
import { Section, Points, Faq, Closing, inline } from "../Layout";
import { PlansGrid, type PlanEntry } from "./PlansGrid";
import { SiteHeader, SiteFooter } from "../site/SiteChrome";
import { uiStringsFor } from "@/lib/ui-strings";
import type { ReactNode } from "react";

function renderTable(s: PageSection, checkedNote: (d: string) => ReactNode) {
  const t = s.table;
  if (!t) return null;
  return (
    <div className="ss-scroll">
      <table>
        {t.caption ? <caption>{t.caption}</caption> : null}
        <thead>
          <tr>{t.columns.map((col) => <th key={col} scope="col">{col}</th>)}</tr>
        </thead>
        <tbody>
          {t.rows.map((r, i) => (
            <tr key={i}>{r.cells.map((cell, j) => <td key={j}>{cell}</td>)}</tr>
          ))}
        </tbody>
      </table>
      {t.lastCheckedAt ? <p className="table-note">{checkedNote(t.lastCheckedAt)}</p> : null}
    </div>
  );
}

function toPoint(i: { title: string; body: string }) {
  return { title: i.title, text: i.body };
}

export function renderSections(c: PageContent, opts?: { toolId?: string; checkedNote?: (d: string) => ReactNode; plans?: ReactNode }): ReactNode[] {
  const out: ReactNode[] = [];
  for (const s of c.sections ?? []) {
    if (opts?.toolId && s.id === opts.toolId) {
      if (s.body) out.push(<p key={s.id} className="tool-follow">{inline(s.body)}</p>);
      if (s.items?.length) out.push(<Points key={`${s.id}-items`} items={s.items.map(toPoint)} />);
      continue;
    }
    if (s.id === "plans" && opts?.plans) {
      out.push(
        <Section key={s.id} id={s.id} title={s.title}>
          {s.body ? <p>{inline(s.body)}</p> : null}
          {opts.plans}
        </Section>
      );
      continue;
    }
    out.push(
      <Section key={s.id} id={s.id} title={s.title}>
        {s.body ? <p>{inline(s.body)}</p> : null}
        {s.items?.length ? <Points items={s.items.map(toPoint)} /> : null}
        {s.steps?.length ? <Points ordered items={s.steps.map(toPoint)} /> : null}
        {renderTable(s, opts?.checkedNote ?? ((d) => <>Checked <time dateTime={d}>{d}</time>.</>))}
        {s.codeSample ? (
          <div className="code-sample">
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))", gap: "var(--space-3, 24px)" }}>
              <figure style={{ margin: 0, minWidth: 0 }}>
                <figcaption style={{ fontWeight: 600, marginBottom: 8 }}>{s.codeSample.inputLabel}</figcaption>
                <pre className="ss-scroll" style={{ margin: 0, maxWidth: "100%", overflowX: "auto" }}><code>{s.codeSample.input}</code></pre>
              </figure>
              <figure style={{ margin: 0, minWidth: 0 }}>
                <figcaption style={{ fontWeight: 600, marginBottom: 8 }}>{s.codeSample.outputLabel}</figcaption>
                <pre className="ss-scroll" style={{ margin: 0, maxWidth: "100%", overflowX: "auto" }}><code>{s.codeSample.output}</code></pre>
              </figure>
            </div>
            {s.codeSample.loadLabel ? (
              <p style={{ marginTop: "var(--space-3, 24px)" }}>
                <a className="btn btn--secondary" href={s.codeSample.loadHref ?? "/#tool"}>{s.codeSample.loadLabel}</a>
              </p>
            ) : null}
            {s.codeSample.note ? <p className="field-hint">{s.codeSample.note}</p> : null}
          </div>
        ) : null}
      </Section>
    );
  }
  return out;
}

export function PageShell({ content, config, tool, toolId, closeHref, closeLabel, headClass, plans }: {
  content?: PageContent;
  config?: SiteConfig;
  tool?: ReactNode;
  toolId?: string;
  closeHref?: string;
  closeLabel?: string;
  headClass?: string;
  plans?: ReactNode;
}) {
  const c: PageContent = content ?? contentFromRoute();
  const ui = uiStringsFor("en");
  const closeText = closeLabel && closeLabel in ui ? (ui as unknown as Record<string, string>)[closeLabel] : closeLabel;
  const cfg = config ?? siteConfig;
  const leads: Record<string, string> = {
    backToToolHome: "Paste HTML or enter a public URL.",
    backToToolHtml: "Paste or open an HTML file.",
    backToToolUrl: "Turn a public page into Markdown and download the file.",
    backToToolText: "Extract readable text from a public page.",
    backToToolDocs: "Enter a public docs directory or sitemap to create Markdown files.",
    backToToolLlms: "Build an index of public documentation pages for llms.txt."
  };
  const lead = toolId && closeLabel ? leads[closeLabel] : undefined;
  return (
    <div id="page">
      <SiteHeader config={cfg} />
      <main id="main">
        <div className={headClass ?? "page-head"} data-converter={lead ? "" : undefined}>
          <h1>{c.h1}</h1>
          {lead || c.heroText ? <p className="lede">{lead ?? inline(c.heroText)}</p> : null}
        </div>
        {tool}
        {lead && c.heroText ? <p className="conversion-note">{inline(c.heroText)}</p> : null}
        {renderSections(c, { toolId, plans })}
      </main>
      {c.faq && c.faq.length > 0 ? (
        <Faq items={c.faq.map((f) => ({ question: f.question, answer: f.answer }))} />
      ) : null}
      {closeHref && closeText ? (
        <Closing title={closeText} action={<a className="btn btn-primary" href={closeHref}>{closeText}</a>} />
      ) : null}
      <SiteFooter config={cfg} />
    </div>
  );
}