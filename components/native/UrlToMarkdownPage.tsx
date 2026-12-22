import type { PageContent } from "@/lib/content";
import { uiStringsFor } from "@/lib/ui-strings";
import type { SiteConfig } from "@/lib/site-config";
import { PageShell } from "./PageBody";
import { UrlConvertTool } from "./tools/UrlConvertTool";

const strings = uiStringsFor("en");

export default function UrlToMarkdownPage({ content, config }: { content?: PageContent; config?: SiteConfig }) {
  return (
    <PageShell
      content={content}
      config={config}
      tool={
        <section id="tool" className="ss-tool-wrap">
          <UrlConvertTool mode="markdown" strings={strings} inputId="tool" />
        </section>
      }
      toolId="tool"
      closeHref="#tool"
      closeLabel="backToToolUrl"
    />
  );
}
