/* js/logique/seuils.mjs : seuils de l'indice ATMO, incertitudes des capteurs, niveau d'une valeur, position sur la jauge.
   Module ES, sans accès au DOM. Il est chargé par js/logique/pont.mjs, qui rend ses fonctions et constantes disponibles
   aux scripts classiques de js/ (même noms qu'avant) ; les tests (tests/) l'importent directement. */
// Limites hautes de chaque niveau : une valeur ≤ limites[0] est « Bon », ≤ limites[1] « Moyen », etc.
//  - PM2.5 et PM10 : indice ATMO national (Atmo France, arrêté du 10 juillet 2020), 6 niveaux :
//      Bon | Moyen | Dégradé | Mauvais | Très mauvais | Extrêmement mauvais
//      PM2.5 : 0-10 | 11-20 | 21-25 | 26-50 | 51-75 | > 75 µg/m³
//      PM10  : 0-20 | 21-40 | 41-50 | 51-100 | 101-150 | > 150 µg/m³
//  - PM1 : pas de seuil ATMO, on réutilise les limites de PM2.5.
//  - CO2 (inchangé) : 800 ppm (objectif HCSP), 1000 et 1500 ppm (repères usuels) : 4 niveaux, de Bon à Mauvais.
// tracer : indices des limites dessinées en pointillés sur le graphe.
// plancher et plafond : bornes de la jauge « dernière mesure » (un segment de même largeur par niveau).
export const SEUILS = {
  pm1:  { limites: [10, 20, 25, 50, 75],   tracer: [1, 3], atmo: true,  plancher: 0,   plafond: 100, libelle: "PM1 / PM2.5" },   // mêmes limites que PM2.5
  pm25: { limites: [10, 20, 25, 50, 75],   tracer: [1, 3], atmo: true,  plancher: 0,   plafond: 100, libelle: "PM1 / PM2.5" },
  pm10: { limites: [20, 40, 50, 100, 150], tracer: [1, 3], atmo: true,  plancher: 0,   plafond: 200 },
  co2:  { limites: [800, 1000, 1500],      tracer: [0, 1], atmo: false, plancher: 400, plafond: 2500 },
};

// Incertitude de chaque mesure, d'après la fiche technique du capteur : u = abs + rel × valeur.
//  - CO₂ : MH-Z19C (Winsen) : ±(50 ppm + 5 % de la valeur lue).
//  - Particules : NextPM (Tera Sensor) : limite de détection < 1 µg/m³, erreur de linéarité < 5 %, répétabilité < 3 % ;
//    le distributeur (RS) annonce ±10 %. On retient ±(1 µg/m³ + 10 % de la valeur).
export const INCERTITUDES = {
  pm1:  { abs: 1,  rel: 0.10, cle: "pm" },
  pm25: { abs: 1,  rel: 0.10, cle: "pm" },
  pm10: { abs: 1,  rel: 0.10, cle: "pm" },
  co2:  { abs: 50, rel: 0.05, cle: "co2" },
};
export const incertitude = (champ, v) => (INCERTITUDES[champ] ? INCERTITUDES[champ].abs + INCERTITUDES[champ].rel * Math.abs(v) : 0);

// Indice du niveau (0 = Bon … 5 = Extrêmement mauvais) d'une valeur, ou -1 si le champ n'a pas de seuils.
// Même règle que la carte : une valeur PILE sur un seuil reste dans le niveau le plus bas (PM2.5 = 10 -> Bon,
// CO₂ = 800 -> Bon), et l'on compare la valeur arrondie à l'unité (10,4 -> 10 -> Bon ; 10,5 -> 11 -> Moyen).
export function indiceNiveau(champ, valeur) {
  const s = SEUILS[champ];
  if (!s) return -1;
  const v = Math.round(valeur);
  const i = s.limites.findIndex(limite => v <= limite);
  return i === -1 ? s.limites.length : i;
}

// Position (0 à 100) d'une valeur sur la jauge : un segment de même largeur par niveau, chacun étalé
// sur son propre intervalle de valeurs, pour que les petites valeurs restent lisibles.
export function positionJauge(champ, valeur) {
  const s = SEUILS[champ];
  const bornes = [s.plancher].concat(s.limites, [s.plafond]);
  const n = bornes.length - 1;   // nombre de segments
  const v = Math.min(Math.max(valeur, bornes[0]), bornes[n]);
  let i = 0;
  while (i < n - 1 && v > bornes[i + 1]) i++;
  return (i + (v - bornes[i]) / (bornes[i + 1] - bornes[i])) * 100 / n;
}
