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

/** Each paid tier's own checkout link; the Worker's /api/pay/checkout charges the plan's page amount. */
function checkoutAction(entry: PlanEntry): ReactNode {
  return (
    <a
      className={`btn ${entry.featured ? "btn-primary" : "btn"}`}
      href={`/api/pay/checkout?plan=${encodeURIComponent(entry.product ?? "")}`}
      data-shipsite-checkout
      data-product={entry.product}
    >
      {entry.cta}
    </a>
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
