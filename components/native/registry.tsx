import type { ComponentType } from "react";

import type { Route, SiteConfig } from "../../lib/site-config";

import type { PageContent } from "../../lib/content";

import HomePage from "./HomePage";
import ContactPage from "./ContactPage";
import CookiesPage from "./CookiesPage";
import DocsToMarkdownPage from "./DocsToMarkdownPage";
import FirecrawlAlternativePage from "./FirecrawlAlternativePage";
import HtmlToMarkdownPage from "./HtmlToMarkdownPage";
import LlmsTxtGeneratorPage from "./LlmsTxtGeneratorPage";
import PricingPage from "./PricingPage";
import PrivacyPage from "./PrivacyPage";
import RefundPage from "./RefundPage";
import TermsPage from "./TermsPage";
import UrlToMarkdownPage from "./UrlToMarkdownPage";
import UrlToTextPage from "./UrlToTextPage";

// AUTO-COMPOSED by the per-route native authoring pass — entries are
// merged per route from each accepted patch; hand edits are overwritten.
// An unregistered route renders the deterministic composition.

export type NativeRouteProps = {
  route: Route;
  content: PageContent;
  config: SiteConfig;
};

export const nativeRoutes: Record<string, ComponentType<NativeRouteProps>> = {
  "/": HomePage,
  "/contact/": ContactPage,
  "/cookies/": CookiesPage,
  "/docs-to-markdown/": DocsToMarkdownPage,
  "/firecrawl-alternative/": FirecrawlAlternativePage,
  "/html-to-markdown/": HtmlToMarkdownPage,
  "/llms-txt-generator/": LlmsTxtGeneratorPage,
  "/pricing/": PricingPage,
  "/privacy/": PrivacyPage,
  "/refund/": RefundPage,
  "/terms/": TermsPage,
  "/url-to-markdown/": UrlToMarkdownPage,
  "/url-to-text/": UrlToTextPage,
};

