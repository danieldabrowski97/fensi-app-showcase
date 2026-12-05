import { expect, test } from "vitest";
import { adMetrics, parsePeriod, periodPresets, postStats, postsInPeriod } from "../../packages/shared/src/period";

const now = new Date("2026-11-25T10:00:00");

test("presets: week from Monday and calendar months", () => {
  expect(periodPresets(now).map((preset) => preset.period)).toEqual([
    { from: "2026-11-23", to: "2026-11-29" },
    { from: "2026-11-16", to: "2026-11-22" },
    { from: "2026-11-01", to: "2026-11-30" },
    { from: "2026-10-01", to: "2026-10-31" },
  ]);
  expect(periodPresets(new Date("2026-11-29T20:00:00"))[0].period.from).toBe("2026-11-23");
});

test("range from the URL: a valid one passes, an invalid, reversed or too long one falls back to the current month", () => {
  const month = { from: "2026-11-01", to: "2026-11-30" };
  expect(parsePeriod("2026-11-03", "2026-11-09", now)).toEqual({ from: "2026-11-03", to: "2026-11-09" });
  expect(parsePeriod("2026-11-09", "2026-11-03", now)).toEqual(month);
  expect(parsePeriod("2025-01-01", "2026-11-09", now)).toEqual(month);
  expect(parsePeriod("x", undefined, now)).toEqual(month);
});

test("posts in range (both days inclusive, Polish time) and statistics by format", () => {
  const posts = [
    { date: "2026-11-02T23:30:00Z", format: "Rolka", stage: "published" }, // 3 November in Polish time
    { date: "2026-11-09T21:00:00+01:00", format: "Rolka", stage: "approved" },
    { date: "2026-11-05T10:00:00+01:00", format: "Story", stage: "published" },
    { date: "2026-11-10T09:00:00+01:00", format: "Post", stage: "published" },
  ] as const;
  const inside = postsInPeriod([...posts], { from: "2026-11-03", to: "2026-11-09" });
  expect(inside).toHaveLength(3);
  expect(postStats(inside)).toEqual({
    total: 3, published: 2,
    byFormat: [{ format: "Rolka", total: 2, published: 1 }, { format: "Story", total: 1, published: 1 }],
  });
});

test("ads: CTR in %, cost per click and per lead; no division by zero", () => {
  expect(adMetrics({ adSpend: 500, adImpressions: 20000, adClicks: 400, adLeads: 20 })).toEqual({ ctr: 2, cpc: 1.25, cpl: 25 });
  expect(adMetrics({ adSpend: 500, adImpressions: 0, adClicks: 0, adLeads: 0 })).toEqual({ ctr: undefined, cpc: undefined, cpl: undefined });
  expect(adMetrics({ adClicks: 10, adImpressions: 1000 })).toEqual({ ctr: 1, cpc: undefined, cpl: undefined });
});
