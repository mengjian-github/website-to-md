import type { PageContent } from "@/lib/content";
import { uiStringsFor } from "@/lib/ui-strings";
import type { SiteConfig } from "@/lib/site-config";
import { PageShell } from "./PageBody";
import { UrlConvertTool } from "./tools/UrlConvertTool";

const strings = uiStringsFor("en");

export default function UrlToTextPage({ content, config }: { content?: PageContent; config?: SiteConfig }) {
  return (
    <PageShell
      content={content}
      config={config}
      tool={<UrlConvertTool mode="text" strings={strings} inputId="tool" />}
      toolId="tool"
      closeHref="#tool"
      closeLabel="backToToolText"
    />
  );
}
