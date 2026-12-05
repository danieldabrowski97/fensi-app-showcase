import { describe, expect, test } from "vitest";
import { leadsCsv, leadsFromCsv, parseCsv } from "../../packages/shared/src/csv";
import { buildTodayList } from "../../packages/shared/src/today";
import type { Lead } from "../../packages/shared/src/types";

describe("CSV (Z6)", () => {
  test("parsing: semicolon or comma, quotes, newlines in a cell, BOM, empty rows", () => {
    expect(parseCsv('﻿Firma;Osoba\r\n"Kawa; i ciastko";"Ola ""Ziarno"""\r\n\r\nBella;Kasia')).toEqual([["Firma", "Osoba"], ["Kawa; i ciastko", 'Ola "Ziarno"'], ["Bella", "Kasia"]]);
    expect(parseCsv('Firma,Notatka\nZiarno,"linia 1\nlinia 2"')).toEqual([["Firma", "Notatka"], ["Ziarno", "linia 1\nlinia 2"]]);
  });

  test('leads from CSV: headers from the sheet, price with "zł", a row without a company skipped with its number, unknown columns reported', () => {
    const result = leadsFromCsv("Nazwa firmy;Imię i nazwisko;E-mail;Telefon;Cena pakietu;Kolor\nZiarno;Marek;m@z.pl;600 100 200;2 500 zł;niebieski\n;Bez firmy;x@y.pl;;;\nBella;;;;abc;");
    expect(result.leads).toEqual([
      expect.objectContaining({ company: "Ziarno", contactName: "Marek", email: "m@z.pl", phone: "600 100 200", value: 2500 }),
      expect.objectContaining({ company: "Bella" }),
    ]);
    expect(result.leads[1].value).toBeUndefined();
    expect(result.skipped).toEqual([3]);
    expect(result.unknownHeaders).toEqual(["Kolor"]);
  });

  test("export: stage in Polish, formulas neutralized", () => {
    const lead = { company: "=HYPERLINK()", contactName: "Ola", email: "", phone: "", stage: "lost", source: "", industry: "", value: 0, createdAt: "2026-11-18T10:00:00Z", nextStep: "" } as unknown as Lead;
    const csv = leadsCsv([lead]);
    expect(csv.split("\r\n")[1]).toBe("'=HYPERLINK();Ola;;;Przegrany;;;;;2026-11-18;;");
  });

  test('follow-up in "To do today": today and overdue (red), future not', () => {
    const base = { stage: "lost", contactName: "", company: "" } as unknown as Lead;
    const leads = [{ ...base, id: "a", company: "Dziś", followUp: "2026-12-01" }, { ...base, id: "b", company: "Zaległy", followUp: "2026-11-20" }, { ...base, id: "c", company: "Później", followUp: "2026-12-20" }];
    const items = buildTodayList({ me: "u", now: new Date("2026-12-01T10:00:00"), tasks: [], postsToday: [], changes: [], leads, shoots: [], clientName: () => "" });
    expect(items.map((item) => [item.title, item.overdue ?? false])).toEqual([["Dziś", false], ["Zaległy", true]]);
    expect(items[0].detail).toBe("Follow-up na dziś: zadzwoń albo napisz");
  });
});
