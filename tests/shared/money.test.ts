import { expect, test } from "vitest";
import { moneySummary } from "../../packages/shared/src/time";

const entry = (userId: string, clientId: string | undefined, from: string, to: string) => ({ userId, clientId, startedAt: `2026-12-01T${from}:00+01:00`, endedAt: `2026-12-01T${to}:00+01:00` });

test("payouts = rate × time; profitability = invoices without cancelled ones minus labor cost; missing rate counts as 0", () => {
  const summary = moneySummary(
    [entry("ania", "kawiarnia", "09:00", "11:00"), entry("ania", undefined, "11:00", "11:30"), entry("ola", "kawiarnia", "12:00", "13:00")],
    new Map([["ania", 60]]),
    [{ clientId: "kawiarnia", amount: 1000, status: "paid" }, { clientId: "kawiarnia", amount: 500, status: "cancelled" }, { clientId: "salon", amount: 300, status: "unpaid" }],
  );
  expect(summary.payouts).toEqual([{ userId: "ania", minutes: 150, amount: 150 }, { userId: "ola", minutes: 60, amount: 0 }]);
  expect(summary.clients).toEqual([
    { clientId: "kawiarnia", revenue: 1000, minutes: 180, cost: 120, profit: 880, margin: 88 },
    { clientId: "salon", revenue: 300, minutes: 0, cost: 0, profit: 300, margin: 100 },
    { clientId: "", revenue: 0, minutes: 30, cost: 30, profit: -30, margin: null },
  ]);
  expect(summary.noRate).toEqual(["ola"]);
});
