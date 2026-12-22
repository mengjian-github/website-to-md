import type { PageContent } from "@/lib/content";
import { uiStringsFor } from "@/lib/ui-strings";
import type { SiteConfig } from "@/lib/site-config";
import { PageShell } from "./PageBody";
import { LlmsTxtTool } from "./tools/LlmsTxtTool";

const strings = uiStringsFor("en");

export default function LlmsTxtGeneratorPage({ content, config }: { content?: PageContent; config?: SiteConfig }) {
  return (
    <PageShell
      content={content}
      config={config}
      tool={<LlmsTxtTool strings={strings} inputId="tool" />}
      toolId="tool"
      closeHref="#tool"
      closeLabel="backToToolLlms"
    />
  );
}
