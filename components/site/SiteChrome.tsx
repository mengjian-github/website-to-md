"use client";

/**
 * The site's header and footer, built on the layout kit's Header / Footer.
 *
 * The header keeps the logo on the left, the page links grouped close together
 * and the account at the right end of one row (chrome contract: SiteHeader /
 * SiteFooter, config.nav with aria-current, config.brandLogo, config.footerGroups,
 * named links and buttons, no duplicate nav). The kit folds the row into one
 * drawer when the header is narrow, so the phone menu is the same markup.
 *
 * Every word here comes from lib/ui-strings.ts (this module never writes a
 * sentence inline) and every label from lib/site-config.json's routes.
 */
import { usePathname } from "next/navigation";
import { Header, Footer } from "@/components/Layout";
import { AccountArea } from "@/components/AccountArea";
import { uiStringsFor, type UiStrings } from "@/lib/ui-strings";
import siteConfig from "@/lib/site-config.json";

type Config = typeof siteConfig;

/** The nav row: the home link first, then the four top-level tool pages. */
const ROW_PATHS = ["/", "/html-to-markdown/", "/url-to-markdown/", "/url-to-text/", "/docs-to-markdown/"];

/** The label a route shows, from its own navLabel (the config's copy). */
function labelOf(path: string): string {
  const route = siteConfig.routes.find((r) => r.path === path);
  return route ? route.navLabel : path;
}

/** One nav link, marked current on the page it points at. */
function navLink(href: string, current: string, key: string, t: UiStrings) {
  const active = current === href;
  const name = href === "/" ? t.brandHome : labelOf(href);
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

export function SiteHeader() {
  const t = uiStringsFor(siteConfig.language);
  const current = usePathname() || "/";
  const row = ROW_PATHS.map((href, i) => navLink(href, current, `row-${i}`, t));
  const tools = siteConfig.navGroups?.[0];
  const group = tools
    ? {
        label: t.guidesMenu,
        links: tools.items.map((item, i) => navLink(item.href, current, `group-${i}`, t)),
      }
    : undefined;

  return (
    <Header
      className="site-header"
      brand={
        <a className="site-brand" href="/" data-chrome="brand" aria-label={t.brandHome}>
          <span className="brand-mark" aria-hidden="true">
            <BrandMark />
          </span>
          <span className="brand-word">Website&nbsp;to&nbsp;MD</span>
        </a>
      }
      links={row}
      group={group}
      actions={<AccountArea />}
      menuLabel={t.openMenu}
    />
  );
}

export function SiteFooter() {
  const t = uiStringsFor(siteConfig.language);
  const groups = siteConfig.footerGroups ?? [];
  return (
    <Footer
      className="site-footer"
      smallprint={siteConfig.footerNote ?? ""}
    >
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
