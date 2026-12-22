"use client";

/**
 * The site's header and footer, built on the layout kit's Header / Footer.
 *
 * Chrome contract: SiteHeader accepts { config, currentPath } (and defaults to
 * this site's own config so every page compiles against it), renders
 * config.nav as the visible header strip with aria-current, paints
 * config.brandLogo as an <img className="brand-logo"> when it is set, and
 * SiteFooter renders config.footerGroups so every legal route is linkable.
 * The kit folds the row into one drawer when the header is narrow, so the
 * phone menu is the same markup.
 *
 * This site launches free first: no sign-in control and no checkout control
 * anywhere in the chrome (owner-accounts.md). Every word comes from
 * lib/ui-strings.ts; every label from lib/site-config.json's routes.
 */
import { Header, Footer } from "@/components/Layout";
import { uiStringsFor, type UiStrings } from "@/lib/ui-strings";
import type { SiteConfig } from "@/lib/site-config";
import siteConfigJson from "@/lib/site-config.json";

/** The config as written, cast once: the JSON's routeArchetype strings widen
 * past the Route type, and every route in it is the site's own. */
const siteConfig = siteConfigJson as unknown as SiteConfig;

/** SiteHeader's props: the config every page receives, plus the page it is on. */
export type SiteHeaderProps = {
  config?: SiteConfig;
  currentPath?: string;
};

/** The paths the header row shows: the config's nav first, then the tool pages. */
const ROW_PATHS = ["/html-to-markdown/", "/url-to-markdown/", "/url-to-text/", "/docs-to-markdown/"];

/** The label a route shows, from its own navLabel (the config's copy). */
function labelOf(config: SiteConfig, path: string): string {
  const route = config.routes.find((r) => r.path === path);
  return route ? route.navLabel : path;
}

/** One nav link, marked current on the page it points at. */
function navLink(config: SiteConfig, href: string, current: string, key: string, t: UiStrings) {
  const active = current === href;
  const name = href === "/" ? t.brandHome : labelOf(config, href);
  return (
    <a key={key} href={href} aria-current={active ? "page" : undefined}>
      {name}
    </a>
  );
}

/** The site's own mark: the wordmark and its bracket glyph, drawn in code. */
function BrandMark() {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="3.5" width="18" height="17" rx="3" />
      <path d="M7.5 9h9M7.5 12.5h6" />
      <path d="M7.5 16h4" />
    </svg>
  );
}

export function SiteHeader({ config = siteConfig, currentPath }: SiteHeaderProps) {
  const t = uiStringsFor(config.language || "en");
  const current = currentPath ?? "/";
  const row = ["/", ...ROW_PATHS].map((href, i) => navLink(config, href, current, `row-${i}`, t));
  const tools = config.navGroups?.[0];
  const group = tools
    ? {
        label: t.guidesMenu,
        links: tools.items.map((item, i) => navLink(config, item.href, current, `group-${i}`, t)),
      }
    : undefined;

  return (
    <Header
      className="site-header"
      brand={
        <a className="site-brand" href="/" data-chrome="brand" aria-label={t.brandHome}>
          {config.brandLogo ? (
            <img className="brand-logo" src={config.brandLogo} alt="" width={28} height={28} />
          ) : (
            <span className="brand-mark" aria-hidden="true">
              <BrandMark />
            </span>
          )}
          <span className="brand-word">Website&nbsp;to&nbsp;MD</span>
        </a>
      }
      links={row}
      group={group}
      menuLabel={t.openMenu}
    />
  );
}

export function SiteFooter({ config = siteConfig }: { config?: SiteConfig }) {
  const t = uiStringsFor(config.language || "en");
  const groups = config.footerGroups ?? [];
  return (
    <Footer className="site-footer" smallprint={config.footerNote}>
      {groups.map((g) => (
        <nav key={g.title} aria-label={g.title} className="footer-col">
          <h2 className="footer-col__title">{g.title}</h2>
          <ul>
            {g.links.map((l) => (
              <li key={l.href}>
                <a href={l.href}>{l.label}</a>
              </li>
            ))}
          </ul>
        </nav>
      ))}
    </Footer>
  );
}
