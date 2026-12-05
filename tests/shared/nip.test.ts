import { expect, test } from "vitest";
import { isValidNip, normalizeNip, parseWhiteList } from "../../packages/shared/src/nip";

test("NIP: format i cyfra kontrolna", () => {
  expect(normalizeNip("PL 526-025-09-95")).toBe("5260250995");
  expect(isValidNip("526-025-09-95")).toBe(true);
  expect(isValidNip("5260250994")).toBe(false);
  expect(isValidNip("123")).toBe(false);
});

test("VAT whitelist: registered office address, and if missing, residence address; no company = null", () => {
  const whiteList = parseWhiteList({ result: { subject: { name: "FIRMA SP. Z O.O.", nip: "5260250995", regon: "012345678", statusVat: "Czynny", workingAddress: null, residenceAddress: "UL. X 1, 00-001 WARSZAWA", accountNumbers: ["12345"] } } }, "2026-12-02");
  expect(whiteList).toEqual({ nip: "5260250995", name: "FIRMA SP. Z O.O.", regon: "012345678", address: "UL. X 1, 00-001 WARSZAWA", statusVat: "Czynny", accounts: ["12345"], checkedOn: "2026-12-02" });
  expect(parseWhiteList({ result: { subject: null } }, "2026-12-02")).toBeNull();
});
