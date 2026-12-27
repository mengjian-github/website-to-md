"use client";

// The site's header strip and footer (owner's site; ShipSite's starter ships this file).
//
// Chrome contract (site_chrome_contract):
//   - SiteHeader's props include `config: SiteConfig`: every page passes the
//     site's own config (PageBody does), so the chrome never guesses.
//   - SiteHeader renders config.nav as the visible header strip and calls
//     usePathname() itself, so aria-current never depends on a page passing a
//     current path.
//   - SiteHeader paints config.brandLogo as an img with class brand-logo when
//     the config carries one.
//   - SiteFooter renders config.footerGroups, so every legal route is one
//     click away from any page.
//
// The DOM is the kit's own (app/frame.css styles .ss-header-row, .ss-header-nav,
// .ss-header-actions, .ss-header-menu, .ss-footer-columns): the logo left, the
// page links grouped with a compact gap and the free-first action at the right
// end (P28); under the kit's narrow rules the links fold into .ss-header-menu's
// drawer. SiteEvents mounts here exactly as it does in the kit's Header and
// Footer, so every page reports.
//
// The site sells (publicSalesAllowed): the header's right end carries the
// account area — Sign in with Google when signed out, the plan menu when in —
// from the shared AccountArea, and the free converter beside it.

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useRef, useEffect, type ReactElement } from "react";
import { SiteEvents } from "../SiteEvents";
import { AccountArea } from "../AccountArea";
import type { SiteConfig } from "@/lib/site-config";
import { uiStringsFor } from "@/lib/ui-strings";

/** "/pricing/" and "/pricing" are one route for aria-current. */
function normalize(path: string): string {
  const trimmed = (path || "/").trim();
  const withLeading = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
  const withoutTrailing = withLeading.replace(/\/+$/, "");
  return withoutTrailing || "/";
}

/** The kit keeps at most this many links in the row; the rest fold into the group menu. */
const HEADER_LINKS_MAX = 4;

/**
 * The header strip: the brand, config.nav as visible links (the config's
 * navGroups arrive as one dropdown each), and the free converter at the right
 * end. aria-current comes from usePathname() here, so no page passes a path.
 */
export function SiteHeader({ config, currentPath }: { config: SiteConfig; currentPath?: string }): ReactElement {
  const mast = useRef<HTMLElement>(null);
  useEffect(() => {
    const header = mast.current;
    if (!header) return;
    const doc = header.ownerDocument;
    const away = (event: Event) => {
      for (const node of header.querySelectorAll<HTMLDetailsElement>("details[open]")) {
        if (!event.composedPath().includes(node)) node.open = false;
      }
    };
    doc.addEventListener("pointerdown", away, true);
    doc.addEventListener("focusin", away, true);
    return () => {
      doc.removeEventListener("pointerdown", away, true);
      doc.removeEventListener("focusin", away, true);
    };
  }, []);
  const pathname = usePathname() ?? "/";
  const current = normalize(currentPath ?? pathname);
  const t = uiStringsFor(config.language);

  const link = (label: string, href: string): ReactElement => (
    <Link key={href} href={href} aria-current={normalize(href) === current ? "page" : undefined}>
      {label}
    </Link>
  );

  const navLinks = config.nav.map((item) => link(item.label, item.href));
  const groups = config.navGroups ?? [];
  const groupLinks = groups.flatMap((group) => group.items.map((item) => link(item.label, item.href)));
  const all = [...navLinks, ...groupLinks];
  const row = navLinks.slice(0, HEADER_LINKS_MAX);

  return (
    <header ref={mast} onKeyDown={(event) => {
      if (event.key !== "Escape" || event.defaultPrevented || !(event.target instanceof Element)) return;
      const menu = event.target.closest("details[open]");
      if (!(menu instanceof HTMLDetailsElement) || event.target.closest("dialog[open]")) return;
      event.preventDefault();
      menu.open = false;
      menu.querySelector("summary")?.focus({preventScroll: true});
    }} className="ss-header ss-lines" data-chrome="site" data-shipsite-header="">
      <SiteEvents />
      <div className="ss-header-row">
        <Link href="/" className="ss-brand" aria-label={t.brandHome}>
          {config.brandLogo ? (
            <img className="brand-logo" src={config.brandLogo} alt="" width={28} height={28} />
          ) : null}
          <span className="ss-brand-name">{config.brandName}</span>
        </Link>
        {row.length || groups.length ? (
          <nav className="ss-header-nav">
            {row}
            {groups.map((group) => (
              <details key={group.label} className="ss-header-group">
                <summary>{group.label}</summary>
                <div className="ss-header-drop">
                  {group.items.map((item) => link(item.label, item.href))}
                </div>
              </details>
            ))}
          </nav>
        ) : null}
        <div className="ss-header-actions">
          <Link href="/" className="btn btn-primary" style={{ whiteSpace: "nowrap" }}>{t.convertNow}</Link>
          <div className={all.length ? "md-profile md-profile-fold" : "md-profile"}>
            <AccountArea layout="menu" />
          </div>
          {all.length ? (
            <details className="ss-header-menu">
              <summary aria-label={t.openMenu}>
                <svg aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M3 6h14M3 10h14M3 14h14" /></svg>
              </summary>
              <nav className="ss-header-drawer" aria-label={t.openMenu}>
                {all}
                <AccountArea layout="list" />
              </nav>
            </details>
          ) : null}
        </div>
      </div>
    </header>
  );
}

/**
 * The footer: one column per config.footerGroups entry (every inner page and
 * legal route is listed in one), then the small print. The group titles and
 * link words are the config's own.
 */
export function SiteFooter({ config }: { config: SiteConfig }): ReactElement {
  const year = new Date().getFullYear();
  const groups = config.footerGroups ?? [];

  return (
    <footer className="ss-footer ss-lines" data-chrome="site" data-shipsite-footer="">
      <SiteEvents />
      <div className="ss-container">
        {groups.length ? (
          <div className="ss-footer-columns">
            {groups.map((group) => (
              <div key={group.title}>
                <p>{group.title}</p>
                <ul>
                  {group.links.map((item) => (
                    <li key={item.href}>
                      <Link href={item.href}>{item.label}</Link>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        ) : null}
        <div className="ss-footer-small">
          <span>{config.brandName}</span>
          <span>{`© ${year}`}</span>
        </div>
      </div>
    </footer>
  );
}
