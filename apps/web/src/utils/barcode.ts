/**
 * Code 128, jeu B — le strict nécessaire pour une étiquette d'emplacement.
 *
 * Chaque symbole est une suite de 6 largeurs (barre, espace, barre, espace,
 * barre, espace) totalisant 11 modules ; le symbole d'arrêt en compte 13. Le
 * caractère de contrôle est la somme pondérée des valeurs modulo 103. Le
 * résultat est une liste de barres à dessiner, pas une image : le composant
 * d'impression choisit l'échelle.
 */

export const CODE128_PATTERNS: readonly string[] = [
  "212222", "222122", "222221", "121223", "121322", "131222", "122213", "122312", "132212", "221213",
  "221312", "231212", "112232", "122132", "122231", "113222", "123122", "123221", "223211", "221132",
  "221231", "213212", "223112", "312131", "311222", "321122", "321221", "312212", "322112", "322211",
  "212123", "212321", "232121", "111323", "131123", "131321", "112313", "132113", "132311", "211313",
  "231113", "231311", "112133", "112331", "132131", "113123", "113321", "133121", "313121", "211331",
  "231131", "213113", "213311", "213131", "311123", "311321", "331121", "312113", "312311", "332111",
  "314111", "221411", "431111", "111224", "111422", "121124", "121421", "141122", "141221", "112214",
  "112412", "122114", "122411", "142112", "142211", "241211", "221114", "413111", "241112", "134111",
  "111242", "121142", "121241", "114212", "124112", "124211", "411212", "421112", "421211", "212141",
  "214121", "412121", "111143", "111341", "131141", "114113", "114311", "411113", "411311", "113141",
  "114131", "311141", "411131", "211412", "211214", "211232", "2331112",
];

const START_B = 104;
const STOP = 106;
/** Marge blanche de chaque côté, en modules (norme : 10). */
export const QUIET_ZONE = 10;

export interface BarcodeBar {
  /** Position en modules depuis le bord gauche, marge comprise. */
  x: number;
  /** Largeur en modules. */
  width: number;
}

export interface EncodedBarcode {
  bars: BarcodeBar[];
  /** Largeur totale en modules, marges comprises. */
  width: number;
}

/** Valeurs des symboles du jeu B pour un texte, avec le caractère de contrôle. */
export function code128BValues(text: string): number[] {
  const values = [START_B];
  for (const character of text) {
    const code = character.charCodeAt(0);
    if (code < 32 || code > 126) throw new RangeError(`Caractère hors du jeu Code 128 B : ${JSON.stringify(character)}`);
    values.push(code - 32);
  }
  let checksum = START_B;
  for (let index = 1; index < values.length; index += 1) checksum += values[index]! * index;
  values.push(checksum % 103);
  values.push(STOP);
  return values;
}

/** Les barres à dessiner pour un texte, en modules. */
export function encodeCode128B(text: string): EncodedBarcode {
  if (text.length === 0) throw new RangeError("Un code-barres vide n'existe pas");
  const bars: BarcodeBar[] = [];
  let x = QUIET_ZONE;
  for (const value of code128BValues(text)) {
    const pattern = CODE128_PATTERNS[value]!;
    for (let index = 0; index < pattern.length; index += 1) {
      const width = Number(pattern[index]);
      if (index % 2 === 0) bars.push({ x, width });
      x += width;
    }
  }
  return { bars, width: x + QUIET_ZONE };
}

/** Un fragment SVG autonome, pour un aperçu ou une exportation. */
export function code128Svg(text: string, options: { height?: number; moduleWidth?: number } = {}): string {
  const { bars, width } = encodeCode128B(text);
  const module = options.moduleWidth ?? 2;
  const height = options.height ?? 48;
  const rects = bars.map((bar) => `<rect x="${bar.x * module}" y="0" width="${bar.width * module}" height="${height}" />`).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width * module} ${height}" width="${width * module}" height="${height}" shape-rendering="crispEdges" fill="#000">${rects}</svg>`;
}
