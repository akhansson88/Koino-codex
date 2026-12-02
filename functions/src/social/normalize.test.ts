import assert from "node:assert/strict";
import test from "node:test";

import {
  foldName,
  normalizeNickname,
  queryTokens,
  searchTokensFor,
  validateFullName,
} from "./normalize";

test("folds Nordic and accented names without losing letters", () => {
  assert.equal(foldName("Åsa Öberg"), "asa oberg");
  assert.equal(foldName("  Alex   Hansson "), "alex hansson");
  assert.equal(foldName("Søren Kjær"), "soren kjaer");
  assert.equal(foldName("Łukasz Żółć"), "lukasz zolc");
});

test("indexes word prefixes and the full name", () => {
  const tokens = searchTokensFor("Alexander Hansson", "alex.h");
  for (const expected of ["ale", "alex", "alexa", "han", "hans", "hansson", "alexander hansson", "alex~h"]) {
    assert.ok(tokens.includes(expected), `missing ${expected}`);
  }
  assert.ok(!tokens.includes("al"), "two-letter tokens are not indexed");
});

test("nickname dots are encoded for RTDB keys", () => {
  assert.ok(searchTokensFor("Alex Hansson", "alex.hansson").includes("alex~hansson"));
  assert.ok(queryTokens("Alex Hansson").includes("alex"));
});

test("rejects unsafe nicknames", () => {
  assert.equal(normalizeNickname(" Alex.H "), "alex.h");
  for (const value of ["ab", "1alex", "alex.", ".alex", "alex..h", "admin", "alex h"]) {
    assert.throws(() => normalizeNickname(value), /NICKNAME_INVALID/);
  }
});

test("requires a real two-word full name", () => {
  assert.equal(validateFullName("  Alexander   Hansson "), "Alexander Hansson");
  for (const value of ["Alexander", "A", "Alex1 Hansson", "Alex <Hansson>"]) {
    assert.throws(() => validateFullName(value), /NAME_INVALID/);
  }
});
