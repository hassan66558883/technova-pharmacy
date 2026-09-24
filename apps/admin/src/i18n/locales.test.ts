import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/** Les catalogues de l'administration : deux langues, mêmes clés, aucun libellé vide. */

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "locales");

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
  it("n'a que le français et l'anglais", () => {
    expect(readdirSync(root).sort()).toEqual(["en", "fr"]);
  });

  for (const file of readdirSync(path.join(root, "fr"))) {
    it(`${file} : mêmes clés en français et en anglais, aucune vide`, () => {
      const fr = load("fr", file);
      const en = load("en", file);
      expect(Object.keys(en).sort()).toEqual(Object.keys(fr).sort());
      for (const [key, value] of [...Object.entries(fr), ...Object.entries(en)]) expect(value.trim(), key).not.toBe("");
    });
  }
});
