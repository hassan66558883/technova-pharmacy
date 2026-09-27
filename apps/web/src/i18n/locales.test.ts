import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Deux langues officielles : le français et l'arabe, pas une de plus. Chaque
 * fichier français a son jumeau arabe avec les mêmes clés ; une clé absente en
 * arabe afficherait du français à un lecteur arabophone — silencieusement.
 *
 * L'arabe a six formes de pluriel (zero, one, two, few, many, other) : pour
 * chaque clé `_other` française, l'arabe porte aussi `_zero`, `_two`, `_few` et
 * `_many`, sans quoi i18next retomberait sur le français pour 0, 2, 3-10, 11-99.
 */

const root = path.resolve(__dirname, "../locales");
const ARABIC_PLURALS = ["zero", "two", "few", "many"];

function flatten(obj: Record<string, unknown>, prefix = ""): Array<[string, unknown]> {
  return Object.entries(obj).flatMap(([key, value]) =>
    value && typeof value === "object" ? flatten(value as Record<string, unknown>, `${prefix}${key}.`) : [[`${prefix}${key}`, value] as [string, unknown]],
  );
}

function load(lang: string, file: string): Record<string, unknown> {
  return JSON.parse(readFileSync(path.join(root, lang, file), "utf8")) as Record<string, unknown>;
}

/** Les clés attendues en arabe : celles du français, plus les pluriels arabes. */
function expectedArabicKeys(frKeys: string[]): string[] {
  const extra = frKeys.filter((k) => k.endsWith("_other")).flatMap((k) => ARABIC_PLURALS.map((c) => `${k.slice(0, -"_other".length)}_${c}`));
  return [...frKeys, ...extra].sort();
}

describe("catalogues de traduction", () => {
  const frFiles = readdirSync(path.join(root, "fr")).filter((f) => f.endsWith(".json")).sort();
  const arFiles = readdirSync(path.join(root, "ar")).filter((f) => f.endsWith(".json")).sort();

  it("n'a que deux langues : fr et ar", () => {
    expect(readdirSync(root).sort()).toEqual(["ar", "fr"]);
  });

  it("a un fichier arabe pour chaque fichier français, et réciproquement", () => {
    expect(arFiles).toEqual(frFiles);
  });

  for (const file of frFiles) {
    it(`${file} : mêmes clés en français et en arabe`, () => {
      const expected = expectedArabicKeys(flatten(load("fr", file)).map(([k]) => k));
      const arKeys = flatten(load("ar", file)).map(([k]) => k).sort();
      expect(expected.filter((k) => !arKeys.includes(k)), "manquantes en arabe").toEqual([]);
      expect(arKeys.filter((k) => !expected.includes(k)), "absentes du français").toEqual([]);
    });

    it(`${file} : aucune valeur vide`, () => {
      for (const lang of ["fr", "ar"]) {
        const empty = flatten(load(lang, file))
          .filter(([, value]) => typeof value !== "string" || value.trim() === "")
          .map(([key]) => key);
        expect(empty, `valeurs vides en ${lang}`).toEqual([]);
      }
    });

    it(`${file} : mêmes paramètres {{…}} en français et en arabe`, () => {
      const params = (value: unknown) => [...String(value).matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map((m) => m[1]);
      const ar = new Map(flatten(load("ar", file)));
      const offenders = flatten(load("fr", file))
        .filter(([key, value]) => {
          const actual = params(ar.get(key));
          // Au singulier, l'arabe dit « يوم واحد » plutôt que « 1 يوم » : {{count}} peut y manquer.
          const expected = params(value).filter((p) => !(key.endsWith("_one") && p === "count"));
          return expected.some((p) => !actual.includes(p)) || actual.some((p) => !params(value).includes(p));
        })
        .map(([key]) => key);
      expect(offenders).toEqual([]);
    });

    it(`${file} : aucun mot anglais courant`, () => {
      const suspicious = /\b(Save|Cancel|Delete|Loading|Search|Settings|Users|Dashboard|Login|Password|Submit|Warehouse|Invoice|Customer|Supplier)\b/;
      const offenders = ["fr", "ar"].flatMap((lang) =>
        flatten(load(lang, file))
          .filter(([, value]) => typeof value === "string" && suspicious.test(value))
          .map(([key]) => `${lang}:${key}`),
      );
      expect(offenders).toEqual([]);
    });
  }

  it("ne définit pas deux fois la même clé dans deux fichiers", () => {
    const seen = new Map<string, string>();
    const duplicates: string[] = [];
    for (const file of frFiles) {
      for (const [key] of flatten(load("fr", file))) {
        const owner = seen.get(key);
        if (owner && owner !== file) duplicates.push(`${key} (${owner} et ${file})`);
        seen.set(key, file);
      }
    }
    expect(duplicates).toEqual([]);
  });
});
