import { test } from "node:test";
import assert from "node:assert/strict";
import { herkenCategorie } from "../product-categorieen.js";

test("herkent een bekend product", () => {
  assert.equal(herkenCategorie("melk"), "Zuivel");
  assert.equal(herkenCategorie("kipfilet"), "Vlees & vis");
});

test("is case-insensitive en zoekt in meerdere woorden", () => {
  assert.equal(herkenCategorie("Halfvolle MELK 1L"), "Zuivel");
});

test("matcht alleen op hele woorden", () => {
  assert.equal(herkenCategorie("melkchocolade"), null);
});

test("geeft null bij een onbekend product", () => {
  assert.equal(herkenCategorie("xyzzy"), null);
  assert.equal(herkenCategorie(""), null);
});

test("negeert apostrofs", () => {
  assert.equal(herkenCategorie("paprika's"), "Groenten & fruit");
});
