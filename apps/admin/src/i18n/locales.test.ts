import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * Les catalogues de l'administration : le français et l'arabe, mêmes clés,
 * aucun libellé vide. L'arabe porte en plus ses formes de pluriel (zero, two,
 * few, many) pour chaque clé `_other`.
 */

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "locales");
const ARABIC_PLURALS = ["zero", "two", "few", "many"];

function flatten(value: unknown, prefix = ""): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    if (child && typeof child === "object") Object.assign(out, flatten(child, `${prefix}${key}.`));
    else out[`${prefix}${key}`] = String(child);
  }
  return out;
}

const load = (lang: string, file: string) => flatten(JSON.parse(readFileSync(path.join(root, lang, file), "utf8")));

describe("catalogues de l'administration", () => {
  it("n'a que le français et l'arabe", () => {
    expect(readdirSync(root).sort()).toEqual(["ar", "fr"]);
  });

  for (const file of readdirSync(path.join(root, "fr"))) {
    it(`${file} : mêmes clés en français et en arabe, aucune vide`, () => {
      const fr = load("fr", file);
      const ar = load("ar", file);
      const plurals = Object.keys(fr)
        .filter((k) => k.endsWith("_other"))
        .flatMap((k) => ARABIC_PLURALS.map((c) => `${k.slice(0, -"_other".length)}_${c}`));
      expect(Object.keys(ar).sort()).toEqual([...Object.keys(fr), ...plurals].sort());
      for (const [key, value] of [...Object.entries(fr), ...Object.entries(ar)]) expect(value.trim(), key).not.toBe("");
    });
  }
});
