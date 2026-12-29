import type { PageContent } from "@/lib/content";
import type { SiteConfig } from "@/lib/site-config";
import { PageShell } from "./PageBody";
import { PlansGrid } from "./PlansGrid";
import type { PlanEntry } from "./PlansGrid";

/** Which paid plan item each checkout product charges, and the CTA it shows. */
const PRODUCTS: Record<string, { product: string; price: string; period: string; cta: string; billing: "month" | "year"; featured?: boolean }> = {
  Pro: { product: "pro", price: "$9", period: "/mo", cta: "Start Pro", billing: "month", featured: true },
  "Pro yearly": { product: "pro-annual", price: "$86", period: "/yr", cta: "Start Pro yearly", billing: "year" },
  Team: { product: "team", price: "$29", period: "/mo", cta: "Start Team", billing: "month" },
  "Team yearly": { product: "team-yearly", price: "$290", period: "/yr", cta: "Start Team yearly", billing: "year" },
};

export default function PricingPage({ content, config }: { content?: PageContent; config?: SiteConfig }) {
  const plansSection = (content ?? undefined)?.sections?.find((s) => s.id === "plans");
  const entries: PlanEntry[] = (plansSection?.items ?? []).map((item) => {
    const p = PRODUCTS[item.title];
    return p
      ? { ...item, ...p }
      : { title: item.title, body: item.body };
  });
  return (
    <PageShell
      content={content}
      config={config}
      plans={<PlansGrid entries={entries} freeCta="Convert a page free" />}
    />
  );
}
