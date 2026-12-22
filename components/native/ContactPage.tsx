import type { PageContent } from "@/lib/content";
import type { SiteConfig } from "@/lib/site-config";
import { PageShell } from "./PageBody";
import { ContactForm } from "./ContactForm";
import { uiStringsFor } from "@/lib/ui-strings";

const strings = uiStringsFor("en");

export default function ContactPage({ content, config }: { content?: PageContent; config?: SiteConfig }) {
  return (
    <PageShell
      content={content}
      tool={<ContactForm strings={{ submit: strings.formSend, sending: strings.formSending, ok: strings.formSent, fail: strings.formError }} />}
    />
  );
}
