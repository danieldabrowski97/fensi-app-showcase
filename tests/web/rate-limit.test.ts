import { describe, expect, test } from "vitest";
import { decide, LIMITS } from "../../apps/web/src/lib/rate-limit";

const NOW = new Date("2026-11-12T12:00:00Z").getTime();
const minAgo = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();
const tries = (key: string, ...mins: number[]) => mins.map((minutes) => ({ key, created_at: minAgo(minutes) }));
const login = [{ key: "email:a@b.pl", max: 5, windowMin: 15 }, { key: "ip:1.2.3.4", max: 20, windowMin: 15 }];

describe("attempt limits", () => {
  test("ustawione limity: logowanie 5/15 min na e-mail, reset 3/h, rejestracja 5/h na IP", () => {
    expect(LIMITS.login.email).toEqual({ max: 5, windowMin: 15 });
    expect(LIMITS.reset.email).toEqual({ max: 3, windowMin: 60 });
    expect(LIMITS.signup.ip).toEqual({ max: 5, windowMin: 60 });
  });

  test("4 failed attempts: still allowed, the 5th blocks", () => {
    expect(decide(tries("email:a@b.pl", 1, 2, 3, 4), login, NOW).blocked).toBe(false);
    expect(decide(tries("email:a@b.pl", 1, 2, 3, 4, 5), login, NOW)).toEqual({ blocked: true, retryAfterMin: 10 });
  });

  test("unblocks when the oldest counted attempt leaves the window", () => {
    expect(decide(tries("email:a@b.pl", 14, 13, 12, 11, 10), login, NOW)).toEqual({ blocked: true, retryAfterMin: 1 });
    expect(decide(tries("email:a@b.pl", 16, 17, 18, 19, 20, 1), login, NOW).blocked).toBe(false);
  });

  test("separate counters: attempts from another e-mail do not block", () => {
    expect(decide(tries("email:inny@b.pl", 1, 2, 3, 4, 5, 6), login, NOW).blocked).toBe(false);
  });

  test("atak z jednego IP na wiele kont: blokuje limit IP", () => {
    expect(decide(tries("ip:1.2.3.4", ...Array.from({ length: 20 }, (_, index) => index * 0.5)), login, NOW).blocked).toBe(true);
  });

  test("when both keys block, we wait for the longer of the two times", () => {
    const attempts = [...tries("email:a@b.pl", 1, 2, 3, 4, 5), ...tries("ip:1.2.3.4", ...Array.from({ length: 20 }, () => 0.5))];
    expect(decide(attempts, login, NOW).retryAfterMin).toBe(15);
  });
});
