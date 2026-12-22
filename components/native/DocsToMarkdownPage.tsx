import type { PageContent } from "@/lib/content";
import { uiStringsFor } from "@/lib/ui-strings";
import type { SiteConfig } from "@/lib/site-config";
import { PageShell } from "./PageBody";
import { DocsToMarkdownTool } from "./tools/DocsToMarkdownTool";

const strings = uiStringsFor("en");

export default function DocsToMarkdownPage({ content, config }: { content?: PageContent; config?: SiteConfig }) {
  return (
    <PageShell
      content={content}
      config={config}
      tool={<DocsToMarkdownTool strings={strings} inputId="tool" />}
      toolId="tool"
      closeHref="#tool"
      closeLabel="backToToolDocs"
    />
  );
}
