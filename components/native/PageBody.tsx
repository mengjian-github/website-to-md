import { contentFromRoute, type PageContent, type PageSection } from "@/lib/content";
import { siteConfig, type SiteConfig } from "@/lib/site-config";
import { Section, Points, Faq, Closing, inline } from "../Layout";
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

export function renderSections(c: PageContent, opts?: { toolId?: string; checkedNote?: (d: string) => ReactNode }): ReactNode[] {
  const out: ReactNode[] = [];
  for (const s of c.sections ?? []) {
    if (opts?.toolId && s.id === opts.toolId) {
      if (s.body) out.push(<p key={s.id} className="tool-follow">{inline(s.body)}</p>);
      continue;
    }
    out.push(
      <Section key={s.id} id={s.id} title={s.title}>
        {s.body ? <p>{inline(s.body)}</p> : null}
        {s.items?.length ? <Points items={s.items.map(toPoint)} /> : null}
        {s.steps?.length ? <Points ordered items={s.steps.map(toPoint)} /> : null}
        {renderTable(s, opts?.checkedNote ?? ((d) => <>Checked <time dateTime={d}>{d}</time>.</>))}
      </Section>
    );
  }
  return out;
}

export function PageShell({ content, config, tool, toolId, closeHref, closeLabel, headClass }: {
  content?: PageContent;
  config?: SiteConfig;
  tool?: ReactNode;
  toolId?: string;
  closeHref?: string;
  closeLabel?: string;
  headClass?: string;
}) {
  const c: PageContent = content ?? contentFromRoute();
  const ui = uiStringsFor("en");
  const closeText = closeLabel && closeLabel in ui ? (ui as unknown as Record<string, string>)[closeLabel] : closeLabel;
  const cfg = config ?? siteConfig;
  // Page shell: header, one main landmark, footer. JSX balanced.
  return (
    <div id="page">
      <SiteHeader config={cfg} />
      <main id="main">
        <div className={headClass ?? "page-head"}>
          <h1>{c.h1}</h1>
          <p className="lede">{inline(c.heroText)}</p>
        </div>
        {tool}
        {renderSections(c, { toolId })}
        {c.faq && c.faq.length > 0 ? (
          <Faq items={c.faq.map((f) => ({ question: f.question, answer: f.answer }))} />
        ) : null}
        {closeHref && closeText ? (
          <Closing title={closeText} action={<a className="btn btn-primary" href={closeHref}>{closeText}</a>} />
        ) : null}
      </main>
      <SiteFooter config={cfg} />
    </div>
  );
}