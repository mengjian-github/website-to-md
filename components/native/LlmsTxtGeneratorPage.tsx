import type { PageContent } from "@/lib/content";
import type { SiteConfig } from "@/lib/site-config";
import { PageShell } from "./PageBody";

export default function LlmsTxtGeneratorPage({ content, config }: { content?: PageContent; config?: SiteConfig }) {
  return <PageShell content={content} config={config} closeHref="#tool" closeLabel="backToToolLlms" />;
}
