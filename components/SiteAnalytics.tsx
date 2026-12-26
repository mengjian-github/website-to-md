"use client";

// Production analytics loader (owner's site).
//
// Renders nothing. On a production build only, reads siteConfig.analyticsTags
// and appends each configured vendor's tag to document.head once. Preview
// builds load no analytics at all. Vendors not present in the config are
// skipped; every script is guarded by data-shipsite-analytics so a remount
// never appends a duplicate.

import { useEffect } from "react";
import { siteConfig } from "@/lib/site-config";

type AnalyticsTags = {
  ga4?: string;
  clarity?: string;
  gtm?: string;
  cloudflare?: string;
  plausible?: { src?: string; domain?: string } | null;
};

function appendScript(vendor: string, src: string, attrs: Record<string, string>, async: boolean, defer: boolean): void {
  if (typeof document === "undefined") return;
  if (document.querySelector(`script[data-shipsite-analytics="${vendor}"]`)) return;
  const script = document.createElement("script");
  script.setAttribute("data-shipsite-analytics", vendor);
  script.src = src;
  if (async) script.async = true;
  if (defer) script.defer = true;
  for (const [name, value] of Object.entries(attrs)) script.setAttribute(name, value);
  document.head.appendChild(script);
}

export function SiteAnalytics(): null {
  useEffect(() => {
    if (process.env.NEXT_PUBLIC_BUILD_ENV !== "production") return;
    const tags = siteConfig.analyticsTags;
    if (!tags) return;
    const w = window as unknown as {
      dataLayer?: unknown[];
      gtag?: (...args: unknown[]) => void;
      clarity?: unknown;
    };

    if (typeof tags.ga4 === "string" && tags.ga4) {
      w.dataLayer = w.dataLayer || [];
      w.gtag =
        w.gtag ||
        function gtag() {
          w.dataLayer!.push(arguments);
        };
      w.gtag("js", new Date());
      w.gtag("config", tags.ga4);
      appendScript("ga4", `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(tags.ga4)}`, {}, true, false);
    }

    if (typeof tags.clarity === "string" && tags.clarity) {
      w.clarity =
        w.clarity ||
        function clarity() {
          const self = w.clarity as unknown as { q?: unknown[] };
          (self.q = self.q || []).push(arguments);
        };
      appendScript("clarity", `https://www.clarity.ms/tag/${encodeURIComponent(tags.clarity)}`, {}, true, false);
    }

    if (typeof tags.gtm === "string" && tags.gtm) {
      w.dataLayer = w.dataLayer || [];
      w.dataLayer.push({ "gtm.start": Date.now(), event: "gtm.js" });
      appendScript("gtm", `https://www.googletagmanager.com/gtm.js?id=${encodeURIComponent(tags.gtm)}`, {}, true, false);
    }

    if (typeof tags.cloudflare === "string" && tags.cloudflare) {
      appendScript(
        "cloudflare",
        "https://static.cloudflareinsights.com/beacon.min.js",
        { "data-cf-beacon": JSON.stringify({ token: tags.cloudflare }) },
        false,
        true,
      );
    }

    const plausible = tags.plausible;
    if (plausible && typeof plausible.src === "string" && plausible.src) {
      let secure = false;
      try {
        secure = new URL(plausible.src).protocol === "https:";
      } catch {
        secure = false;
      }
      if (secure) {
        const attrs: Record<string, string> = {};
        if (typeof plausible.domain === "string" && plausible.domain) attrs["data-domain"] = plausible.domain;
        appendScript("plausible", plausible.src, attrs, false, true);
      }
    }
  }, []);

  return null;
}

export default SiteAnalytics;
