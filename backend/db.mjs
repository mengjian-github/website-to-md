// Shared D1 helpers for the site's Worker. One statement per call, no ORM.

/** The plan's tier limits, the numbers every /api response quotes. */
export const TIERS = Object.freeze({
  free: Object.freeze({
    id: "free",
    name: "Free",
    monthlyPrice: 0,
    yearlyPrice: 0,
    crawlPagesPerMonth: 0,
    batchCrawlPagesPerRun: 0,
    apiKeys: 0,
    reCrawl: false,
    priorityProcessing: false,
    teamUsagePanel: false,
    freeDocsCrawlPagesPerRun: 10,
    freeLlmsTxtPerDay: 1,
  }),
  pro: Object.freeze({
    id: "pro",
    name: "Pro",
    monthlyPrice: 9,
    yearlyPrice: 86,
    firstMonthPrice: 5,
    crawlPagesPerMonth: 5000,
    batchCrawlPagesPerRun: 200,
    apiKeys: 1,
    reCrawl: true,
    priorityProcessing: true,
    teamUsagePanel: false,
    freeDocsCrawlPagesPerRun: 0,
    freeLlmsTxtPerDay: 0,
  }),
  pro_yearly: Object.freeze({
    id: "pro_yearly",
    name: "Pro yearly",
    monthlyPrice: 7.17,
    yearlyPrice: 86,
    firstMonthPrice: 5,
    crawlPagesPerMonth: 5000,
    batchCrawlPagesPerRun: 200,
    apiKeys: 1,
    reCrawl: true,
    priorityProcessing: true,
    teamUsagePanel: false,
    freeDocsCrawlPagesPerRun: 0,
    freeLlmsTxtPerDay: 0,
  }),
  team: Object.freeze({
    id: "team",
    name: "Team",
    monthlyPrice: 29,
    yearlyPrice: 290,
    firstMonthPrice: 0,
    crawlPagesPerMonth: 20000,
    batchCrawlPagesPerRun: 200,
    apiKeys: 5,
    reCrawl: true,
    priorityProcessing: true,
    teamUsagePanel: true,
    freeDocsCrawlPagesPerRun: 0,
    freeLlmsTxtPerDay: 0,
  }),
  team_yearly: Object.freeze({
    id: "team_yearly",
    name: "Team yearly",
    monthlyPrice: 24.17,
    yearlyPrice: 290,
    firstMonthPrice: 0,
    crawlPagesPerMonth: 20000,
    batchCrawlPagesPerRun: 200,
    apiKeys: 5,
    reCrawl: true,
    priorityProcessing: true,
    teamUsagePanel: true,
    freeDocsCrawlPagesPerRun: 0,
    freeLlmsTxtPerDay: 0,
  }),
});

/** The tier a paid plan id maps to. */
export function planTier(planId) {
  return TIERS[planId] ?? TIERS.free;
}

/** Public view of a tier: the limits the tool's paywall quotes, no internal ids. */
export function tierView(tier) {
  return {
    id: tier.id,
    name: tier.name,
    monthlyPrice: tier.monthlyPrice,
    yearlyPrice: tier.yearlyPrice,
    crawlPagesPerMonth: tier.crawlPagesPerMonth,
    batchCrawlPagesPerRun: tier.batchCrawlPagesPerRun,
    apiKeys: tier.apiKeys,
    reCrawl: tier.reCrawl,
    priorityProcessing: tier.priorityProcessing,
    teamUsagePanel: tier.teamUsagePanel,
  };
}

export const FREE_LIMITS = Object.freeze({
  crawlPagesPerMonth: 0,
  freeDocsCrawlPagesPerRun: 10,
  freeLlmsTxtPerDay: 1,
  singlePageFetchesPerDay: 30,
});

export async function query(env, sqlText, params = []) {
  const stmt = env.DB.prepare(sqlText);
  const bound = params.length ? stmt.bind(...params) : stmt;
  const out = await bound.all();
  return out.results ?? [];
}

export async function one(env, sqlText, params = []) {
  const rows = await query(env, sqlText, params);
  return rows[0] ?? null;
}

export async function run(env, sqlText, params = []) {
  const stmt = env.DB.prepare(sqlText);
  const bound = params.length ? stmt.bind(...params) : stmt;
  return bound.run();
}

/** Calendar bucket for a counter: months for pages, days for daily allowances. */
export function monthBucket(date = new Date()) {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

export function dayBucket(date = new Date()) {
  return date.toISOString().slice(0, 10);
}

/** Add `n` to a counter and return the new value. */
export async function bumpUsage(env, subject, bucket, n = 1) {
  await run(
    env,
    `INSERT INTO usage_counters (subject, bucket, count, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(subject, bucket) DO UPDATE SET count = count + excluded.count, updated_at = excluded.updated_at`,
    [subject, bucket, n, Date.now()],
  );
  const row = await one(env, `SELECT count FROM usage_counters WHERE subject = ? AND bucket = ?`, [subject, bucket]);
  return row?.count ?? n;
}

export async function getUsage(env, subject, bucket) {
  const row = await one(env, `SELECT count FROM usage_counters WHERE subject = ? AND bucket = ?`, [subject, bucket]);
  return row?.count ?? 0;
}
