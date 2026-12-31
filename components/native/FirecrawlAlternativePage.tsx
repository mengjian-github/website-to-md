import type { PageContent } from "@/lib/content";
import { uiStringsFor } from "@/lib/ui-strings";
import type { SiteConfig } from "@/lib/site-config";
import { PageShell } from "./PageBody";
import { HtmlToMarkdownTool } from "./tools/HtmlToMarkdownTool";

const strings = uiStringsFor("en");

export default function FirecrawlAlternativePage({ content, config }: { content?: PageContent; config?: SiteConfig }) {
  return (
    <PageShell
      content={content}
      config={config}
      tool={<HtmlToMarkdownTool t={strings} />}
      toolId="tool"
      closeHref="#tool"
      closeLabel="backToToolHtml"
    />
  );
}
