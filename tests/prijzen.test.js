import { test } from "node:test";
import assert from "node:assert/strict";
import { prijsverloopPerWinkel } from "../prijzen.js";

const dag = (iso) => new Date(iso).getTime();

test("groepeert per winkel en sorteert oud naar nieuw", () => {
  const verloop = prijsverloopPerWinkel([
    { winkel: "Colruyt", prijs: 1.2, aantal: 1, gekocht: dag("2026-01-10T10:00:00Z") },
    { winkel: "Colruyt", prijs: 1.0, aantal: 1, gekocht: dag("2026-01-03T10:00:00Z") },
    { winkel: "Aldi", prijs: 0.9, aantal: 1, gekocht: dag("2026-01-05T10:00:00Z") },
  ]);
  assert.deepEqual(verloop.get("Colruyt").map((p) => p.prijs), [1.0, 1.2]);
  assert.deepEqual(verloop.get("Aldi").map((p) => p.prijs), [0.9]);
});

test("regels van dezelfde dag tellen als één gewogen gemiddelde", () => {
  const verloop = prijsverloopPerWinkel([
    { winkel: "Colruyt", prijs: 1.0, aantal: 3, gekocht: dag("2026-01-10T10:00:00Z") },
    { winkel: "Colruyt", prijs: 2.0, aantal: 1, gekocht: dag("2026-01-10T10:05:00Z") },
  ]);
  assert.equal(verloop.get("Colruyt").length, 1);
  assert.equal(verloop.get("Colruyt")[0].prijs, 1.25);
});

test("negeert aankopen zonder winkel of prijs", () => {
  const verloop = prijsverloopPerWinkel([
    { winkel: null, prijs: 1.0, aantal: 1, gekocht: dag("2026-01-10T10:00:00Z") },
    { winkel: "Colruyt", prijs: null, aantal: 1, gekocht: dag("2026-01-10T10:00:00Z") },
  ]);
  assert.equal(verloop.size, 0);
});

test("ontbrekend of ongeldig aantal telt als 1", () => {
  const verloop = prijsverloopPerWinkel([
    { winkel: "Lidl", prijs: 2.0, gekocht: dag("2026-01-10T10:00:00Z") },
    { winkel: "Lidl", prijs: 4.0, aantal: 0, gekocht: dag("2026-01-10T11:00:00Z") },
  ]);
  assert.equal(verloop.get("Lidl")[0].prijs, 3.0);
});
