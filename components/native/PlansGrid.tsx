"use client";

import { Plans, PlanCard } from "../Layout";
import type { ReactNode } from "react";

export type PlanEntry = {
  title: string;
  body: string;
  product?: string;
  price?: string;
  period?: string;
  terms?: string;
  cta?: string;
  billing?: "month" | "year";
  featured?: boolean;
};

/** Free-first launch: paid tiers stay on the page as a coming-soon note — no checkout control until sign-in and payments are on. */
function checkoutAction(entry: PlanEntry): ReactNode {
  return (
    <span className="plan-coming-soon" data-coming-soon="true">
      {entry.cta} — coming soon
    </span>
  );
}

/**
 * The pricing page's plan grid, over the shared Plans kit: a Monthly/Yearly radio pair and one
 * PlanCard per tier, both periods always in the HTML — the radios only switch which set shows.
 */
export function PlansGrid({ entries, freeCta }: { entries: PlanEntry[]; freeCta?: string }) {
  return (
    <Plans periods={{ label: "Billing period", month: "Monthly", year: "Yearly" }} defaultPeriod="month">
      {entries.map((entry) => (
        <PlanCard
          key={entry.title}
          name={entry.title}
          price={entry.price}
          period={entry.period}
          terms={entry.terms}
          features={entry.body ? [entry.body] : undefined}
          featured={entry.featured}
          billing={entry.billing}
          action={entry.product ? checkoutAction(entry) : freeCta ? <a className="btn" href="/">{freeCta}</a> : undefined}
        >
          {entry.product ? null : null}
        </PlanCard>
      ))}
    </Plans>
  );
}
