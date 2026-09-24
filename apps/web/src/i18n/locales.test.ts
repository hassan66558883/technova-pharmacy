import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Deux langues : le français et l'anglais. Chaque fichier français a son
 * jumeau anglais avec exactement les mêmes clés ; une clé absente en anglais
 * afficherait du français à un lecteur anglophone — silencieusement.
 */

const root = path.resolve(__dirname, "../locales");

function flatten(obj: Record<string, unknown>, prefix = ""): Array<[string, unknown]> {
  return Object.entries(obj).flatMap(([key, value]) =>
    value && typeof value === "object" ? flatten(value as Record<string, unknown>, `${prefix}${key}.`) : [[`${prefix}${key}`, value] as [string, unknown]],
  );
}

function load(lang: string, file: string): Record<string, unknown> {
  return JSON.parse(readFileSync(path.join(root, lang, file), "utf8")) as Record<string, unknown>;
}

describe("catalogues de traduction", () => {
  const frFiles = readdirSync(path.join(root, "fr")).filter((f) => f.endsWith(".json")).sort();
  const enFiles = readdirSync(path.join(root, "en")).filter((f) => f.endsWith(".json")).sort();

  it("n'a que deux langues : fr et en", () => {
    expect(readdirSync(root).sort()).toEqual(["en", "fr"]);
  });

  it("a un fichier anglais pour chaque fichier français, et réciproquement", () => {
    expect(enFiles).toEqual(frFiles);
  });

  for (const file of frFiles) {
    it(`${file} : mêmes clés en français et en anglais`, () => {
      const frKeys = flatten(load("fr", file)).map(([k]) => k).sort();
      const enKeys = flatten(load("en", file)).map(([k]) => k).sort();
      expect(frKeys.filter((k) => !enKeys.includes(k)), "manquantes en anglais").toEqual([]);
      expect(enKeys.filter((k) => !frKeys.includes(k)), "manquantes en français").toEqual([]);
    });

    it(`${file} : aucune valeur vide`, () => {
      for (const lang of ["fr", "en"]) {
        const empty = flatten(load(lang, file))
          .filter(([, value]) => typeof value !== "string" || value.trim() === "")
          .map(([key]) => key);
        expect(empty, `valeurs vides en ${lang}`).toEqual([]);
      }
    });

    it(`${file} : aucun mot anglais courant`, () => {
      const suspicious = /\b(Save|Cancel|Delete|Loading|Search|Settings|Users|Dashboard|Login|Password|Submit|Warehouse|Invoice|Customer|Supplier)\b/;
      const offenders = flatten(load("fr", file))
        .filter(([, value]) => typeof value === "string" && suspicious.test(value))
        .map(([key]) => key);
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
