// Calcul du calibrage des capteurs contre une station de référence (fonctions pures, sans réseau).
// Utilisé par calibrer.mjs (publication du site). Testable seul : aucune dépendance.
//
// MÉTHODE (choisie pour un capteur optique de particules et un capteur NDIR de CO2 placés à côté d'une station) :
//  1. Appariement au QUART D'HEURE : moyenne des mesures du capteur sur le même quart d'heure que la station
//     (au moins MINUTES_MIN minutes différentes couvertes), puis moyennes HORAIRES (au moins 3 quarts d'heure appariés
//     sur 4). L'heure lisse le bruit de comptage des deux appareils, comme dans les protocoles de colocalisation.
//  2. Quatre modèles candidats pour chaque taille de particules (y = station, x = capteur, h = humidité interne du NextPM) :
//       - ratio         : y = ax                          (règle de trois : le plus simple, c'est le point de départ)
//       - lineaire      : y = ax + b                      (a = pente, b = ordonnée à l'origine)
//       - lineaire_hr   : y = ax + b + c·(h − h0)                 (régression multiple, type correction EPA)
//       - hygroscopique : y = a·x / (1 + k·aw/(1 − aw)) + b, aw = h/100   (grossissement des particules humides,
//                         loi de κ-Köhler ; k est cherché sur une grille)
//       - quadratique / interaction / complet : modèles ÉTENDUS (y = ax + b + q·x², + dh·x·(h − h0), et les deux avec masse sèche), voir MODELES_ETENDUS
//       - ratio_sec / hygro_hr : variantes à masse sèche (y = a·x_sec ; y = a·x_sec + b + c·(h − h0)), mêmes coefficients (a, b, c, k, h0)
//         que les autres : le site et la carte les appliquent sans changement (voir MODELES_SECS : pleine confiance seulement).
//     CO2 (x = MH-Z19C, T = température de l'air mesurée par la STATION, h = humidité interne du NextPM, t = heure) :
//     six candidats, voir MODELES_CO2 :
//       - decalage      : y = x + b                                   (1 paramètre : le point de départ)
//       - proportionnel : y = a·x, a ∈ [0,8 ; 1,25]                    (1 paramètre : gain du capteur seul)
//       - lineaire_co2  : y = a·x + b, a ∈ [0,8 ; 1,25]                (2 paramètres)
//       - derive        : y = x + b + g·(t − t_fin), t ramené dans la période apprise, |g| ≤ DERIVE_MAX ppm/jour
//                         (dérive lente du capteur, auto-calibrage ABC du MH-Z19C) ; APPLIQUÉ comme y = x + b : le décalage
//                         estimé à la fin de la colocalisation, jamais une pente prolongée dans le futur (2 paramètres)
//       - decalage_t    : y = x + b + e·(T − T0), T = température de la station (code 54 d'AtmoSud, au quart d'heure)
//                         (2 paramètres : le NDIR dépend de la température). TÉMOIN SEULEMENT (MODELES_CO2_TEMOINS) : il
//                         figure dans la comparaison (Récap'air) mais n'est jamais appliqué, car ni la carte ni le site ne
//                         connaissent la température de la station au moment de corriger, et hors colocalisation le capteur
//                         est dans une pièce (la température extérieure ne dit rien de celle du MH-Z19C).
//       - decalage_th   : y = x + b + c·(h − h0) + e·(T − T0), T = température de la station, h = humidité interne du NextPM
//                         (la station ne mesure pas l'humidité) (3 paramètres). TÉMOIN SEULEMENT, pour la même raison.
//       La température interne du NextPM (air chauffé dans le capteur, peu fiable) ne sert plus au CO2 ; elle reste utilisée
//       pour les particules.
//       h et T ramenées dans la plage apprise, terme h/T plafonné à ±TERME_TH_MAX ppm ; valeur corrigée jamais sous PLANCHER_CO2
//       (sauf si la mesure brute y est déjà). derive, decalage_t et decalage_th : seulement à partir de 3 jours (calibrage) ;
//       decalage_t / decalage_th seulement si la température de la station (et l'humidité du NextPM) sont connues sur au moins
//       PART_TH_MIN des heures.
//     Choix du CO2 par PARCIMONIE STRICTE (choisirParcimonie) : un modèle n'est admis que s'il bat d'au moins GAIN_COMPLEXITE
//     le modèle de départ ET chacun des modèles qui ont moins de paramètres que lui ; parmi les admis, la plus petite erreur
//     validée. Un candidat dont les coefficients sortent des bornes physiques n'entre pas en compétition.
//     La gamme extérieure (≈ 420-550 ppm) est trop étroite pour estimer une pente libre qu'on appliquerait ensuite à 1500 ppm
//     en intérieur : la pente reste bornée. Les heures où le capteur de CO2 est FIGÉ (même valeur à
//     quelques ppm près pendant au moins HEURES_FIGE h alors que la station varie : il ne mesurait pas) sont écartées avant
//     tout calcul, voir ecarterCapteurFige : elles faussaient le décalage de plus de 30 ppm.
//  3. Ajustement ROBUSTE (M-estimateur de Huber, moindres carrés repondérés) : un panache local (fumeur, travaux)
//     ou une valeur aberrante de l'un des deux appareils pèse moins qu'en moindres carrés ordinaires.
//  4. Choix du modèle par VALIDATION CROISÉE : chaque jour (avant 3 jours : chaque tranche de 4 h) est prédit par un
//     modèle ajusté sur les AUTRES. Un modèle plus complexe n'est retenu que s'il réduit l'erreur validée d'au moins
//     GAIN_COMPLEXITE.
//  5. Correction PROGRESSIVE (recalculée toutes les heures pendant la colocalisation) : on n'applique qu'une part w de la
//     correction, y = x + w·(f(x) − x), avec w ∈ [0, 1] choisi pour minimiser l'erreur des prédictions VALIDÉES
//     (w = Σ(y − x)(p − x) / Σ(p − x)², p = prédiction validée). Peu de données ou correction instable : w petit, on reste
//     près de la mesure brute ; avec les heures, w monte vers 1. Pour les modèles linéaires, le mélange reste une droite :
//     les coefficients publiés sont déjà « repliés » (a' = 1 − w + w·a, b' = w·b, c' = w·c), le site et la carte n'ont
//     rien à savoir de w. Le modèle hygroscopique (non repliable) n'est pris qu'à pleine confiance (w ≥ W_HYGRO).
//  6. La correction n'est APPLIQUÉE que si elle réduit l'erreur validée d'au moins GAIN_MIN par rapport à la mesure brute
//     (sinon elle ferait plus de mal que de bien), avec des coefficients dans des bornes physiques.
//  7. Indicateurs : R², RMSE, biais, droite orthogonale corrigé/station et incertitude élargie relative au seuil
//     (formule du guide européen d'équivalence GDE, reprise par la CEN/TS 17660), avant et après correction.
//  8. MODÈLE EXPÉRIMENTAL « enrichi » (PM), calculé à chaque recalcul sur les heures où la carte envoyait les classes de
//     taille du NextPM : y = ax + b + c·(h − h0) + d·x·(f − f0) + e·(T − T0), f = part des particules de moins de 1 µm
//     (en nombre), T = température interne du NextPM. Le terme x·f traduit l'erreur d'un capteur optique qui dépend de
//     la taille des particules (fumée fine, poussière grosse). Publié pour être VU sur le site (trait « expérimental »)
//     avec, pour chaque tranche de validation (jour, ou 4 h au début), les coefficients ajustés SANS cette tranche : la
//     courbe affichée sur la colocalisation est donc une vraie prédiction. Courbe d'apprentissage : erreur sur le jour
//     suivant d'un modèle appris sur les jours précédents. Appliqué seulement s'il bat le calibrage retenu (même
//     validation, mêmes heures) d'au moins GAIN_COMPLEXITE, avec au moins JOURS_ENRICHI jours de classes.
//  9. COMPARAISON (comparaison.json, lu par le Récap'air « Longchamp ») : tous les modèles côte à côte, à pleine
//     confiance, chacun noté par la même validation croisée (chaque jour prédit par un modèle qui ne l'a jamais vu),
//     plus une « règle de trois » (y = ax) comme modèle le plus naïf. Série horaire station / capteur brut /
//     prédictions validées, duel du modèle enrichi sur les heures qui ont les classes de taille, et apprentissage jour
//     après jour du modèle retenu. Rien de tout cela ne change le calibrage appliqué.
// 10. INCERTITUDE (GUM, Supplément 1) : u_c² = gᵀΣg + s_res² + (u_ref,rel·y)², U = 2·u_c. Σ = covariance de (a, b, c) par
//     bootstrap des JOURS (200 tirages, graine fixe) ; s_res = RMSE validé ; u_ref,rel = hypothèse (U_REF_REL). Validée par
//     Monte-Carlo (percentiles contre ±2σ) et par la couverture observée (station dans y ± U). Publiée dans bilan.incertitude.
//     Approximation : pour le modèle hygroscopique, κ est tiré à chaque bootstrap mais sa variance n'entre pas dans gᵀΣg.

export const MINUTES_MIN = 10;        // minutes couvertes sur 15 pour qu'un quart d'heure du capteur compte
export const QUARTS_MIN = 3;          // quarts d'heure appariés sur 4 pour qu'une heure compte
export const HEURES_MIN = 12;         // en dessous : pas de calibrage (trop peu de données)
export const BLOCS_MIN = 3;           // tranches de validation croisée au minimum
export const BLOC_COURT_H = 4;        // avant 3 jours de mesures : validation croisée par tranches de 4 h (sinon par jour)
// Candidats du calibrage (et de la comparaison du Récap'air), du plus simple au plus riche. Particules : avant 3 jours, seulement les deux premiers.
export const MODELES_COMPARES = { pm: ["ratio", "lineaire", "lineaire_hr", "ratio_sec", "hygroscopique", "hygro_hr", "quadratique", "interaction", "complet"], co2: ["decalage", "proportionnel", "lineaire_co2", "derive", "decalage_t", "decalage_th"] };
// CO2 : nombre de paramètres ajustés de chaque modèle (règle de parcimonie stricte, voir choisirParcimonie)
export const PARAMS_CO2 = { decalage: 1, proportionnel: 1, lineaire_co2: 2, derive: 2, decalage_t: 2, decalage_th: 3 };
export const MODELES_CO2 = new Set(Object.keys(PARAMS_CO2));
export const MODELES_CO2_TH = new Set(["decalage_t", "decalage_th"]);          // termes de température (station) et d'humidité (NextPM)
export const MODELES_CO2_LONGS = new Set(["derive", "decalage_t", "decalage_th"]);   // seulement à partir de 3 jours
// Témoins : comparés (Récap'air) mais jamais candidats au calibrage appliqué (température de la station inconnue de la carte et du site)
export const MODELES_CO2_TEMOINS = new Set(["decalage_t", "decalage_th"]);
export const DERIVE_MAX = 10;        // ppm/jour : dérive plus rapide = panne ou recalibrage brutal, pas une dérive lente
export const TERME_TH_MAX = 100;     // ppm : le terme température/humidité ne corrige jamais plus que ça
export const PLANCHER_CO2 = 350;     // ppm : la correction ne fait jamais descendre sous 350 ppm (l'air extérieur est à ≈ 420)
export const PART_TH_MIN = 0.8;      // part des heures avec T (station) et h (NextPM) réellement mesurées pour essayer decalage_t / decalage_th
const JOUR_MS = 86400000;
// Modèles ÉTENDUS (termes en plus : q·x² et dh·x·(h − h0)) : mêmes coefficients de base (a, b, c, k, h0) plus q et dh, transmis à la carte seulement quand ils sont non nuls.
export const MODELES_ETENDUS = new Set(["quadratique", "interaction", "complet"]);
export const PLAFOND_ETENDU = 5;   // un modèle étendu ne dépasse jamais 5 × la mesure brute (le terme x² ne doit pas s'emballer hors de la gamme d'apprentissage)
export const HEURES_VALIDE = 168;     // une semaine : calibrage « valide » (avant : « provisoire »)
export const JOURS_VALIDE = 7;
export const GAIN_MIN = 0.10;         // la correction doit réduire l'erreur validée d'au moins 10 %
export const GAIN_COMPLEXITE = 0.03;  // un modèle à paramètre en plus doit faire gagner au moins 3 %
// Modèles à terme de masse sèche (k > 0) : non repliables en droite (x_sec dépend de h), donc seulement à pleine confiance.
export const MODELES_SECS = new Set(["hygroscopique", "hygro_hr", "ratio_sec", "complet"]);
export const W_HYGRO = 0.98;          // modèle hygroscopique seulement à pleine confiance (il ne se « replie » pas)
export const UPTIME_MIN_S = 300;      // 5 min après un démarrage : capteurs pas encore stabilisés
export const JOURS_ENRICHI = 3;       // jours de classes de taille avant que le modèle enrichi puisse être appliqué
export const HEURES_MIN_TRANCHE_ENRICHI = 24;   // en dessous, le modèle enrichi (5 coefficients) d'une tranche n'est pas fiable : pas de courbe
export const CLASSES = ["x_n03_05", "x_n05_1", "x_n1_25", "x_n25_5", "x_n5_10"];   // champs envoyés par la carte
const HUBER_C = 1.345;                // réglage classique (95 % d'efficacité si les erreurs sont normales)
const GRILLE_K = Array.from({ length: 50 }, (_, i) => +(0.02 * (i + 1)).toFixed(2));   // 0,02 … 1,00
export const TIRAGES_INCERTITUDE = 200;   // tirages bootstrap (par jours) pour la covariance des coefficients
export const K_COUVERTURE = 2;            // facteur d'élargissement : U = k·u_c (≈ 95 % pour une loi normale)
// Incertitude-type RELATIVE de la station de référence (type B). HYPOTHÈSES, à remplacer par les valeurs du laboratoire :
// PM : objectif de qualité des données européen (25 % élargie, k = 2 → 12,5 %) ; CO2 : 1 % (≈ 4 ppm à 420 ppm).
export const U_REF_REL = { pm1: 0.125, pm25: 0.125, pm10: 0.125, co2: 0.01 };
const H_MAX = 95;                     // humidité plafonnée (aw → 1 ferait exploser la correction)

export const CHAMPS_PM = ["pm1", "pm25", "pm10"];
// Seuils où l'incertitude élargie est évaluée : passage « Dégradé » → « Mauvais » de l'indice ATMO (PM1 : seuils PM2.5)
export const SEUILS_INCERTITUDE = { pm1: 25, pm25: 25, pm10: 50, co2: 1000 };
// Bornes physiques des coefficients (les mêmes sont vérifiées par le relais et par la carte)
export const PENTE_CO2 = [0.8, 1.25];   // pente permise au CO2 (la gamme extérieure, ≈ 420-550 ppm, ne dit rien d'une pente à 1500 ppm)
export const BORNES = {
  pm: { a: [0.2, 5], b: [-30, 30], c: [-2, 2], k: [0, 2], h0: [0, 100], q: [-0.05, 0.05], dh: [-0.2, 0.2] },   // q (terme x²) et dh (terme x·(h − h0)) : modèles étendus, 0 sinon
  // d (terme x·(f − f0)) n'est plus borné lui-même : f ne varie que de ≈ 0,99 à 1 (part EN NOMBRE de particules < 1 µm, dominée par
  // les plus petites), donc un d de plusieurs centaines est normal. On borne l'effet : la PENTE EFFECTIVE a + d·(f − f0) doit rester dans
  // « pente » (comme a) sur toute la plage de f apprise (plage.f). d_sans_plage : ancienne borne, pour un fichier sans plage.
  enrichi: { a: [0.2, 5], b: [-30, 30], c: [-2, 2], e: [-2, 2], h0: [0, 100], f0: [0, 1], T0: [-30, 70], pente: [0.2, 5], d_sans_plage: [-10, 10] },
  co2: { a: [0.5, 2], b: [-300, 300], c: [-5, 5], e: [-10, 10], h0: [0, 100], T0: [-30, 70], g: [-DERIVE_MAX, DERIVE_MAX] },
};

const QUART_MS = 900000, HEURE_MS = 3600000;

// ---------- petits outils ----------
export function mediane(t) {
  if (!t.length) return NaN;
  const s = [...t].sort((x, y) => x - y), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
function quantile(t, q) {
  if (!t.length) return NaN;
  const s = [...t].sort((x, y) => x - y), p = (s.length - 1) * q, i = Math.floor(p);
  return i + 1 < s.length ? s[i] + (s[i + 1] - s[i]) * (p - i) : s[i];
}
const moyenne = t => t.reduce((s, v) => s + v, 0) / t.length;
const arrondi = (v, d) => (Number.isFinite(v) ? Number(v.toFixed(d)) : null);
const dansBornes = (v, [lo, hi]) => Number.isFinite(v) && v >= lo && v <= hi;

// Système linéaire A·x = b (pivot de Gauss partiel) ; null si singulier.
function resoudre(A, b) {
  const n = b.length, M = A.map((l, i) => [...l, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let l = c + 1; l < n; l++) if (Math.abs(M[l][c]) > Math.abs(M[p][c])) p = l;
    if (Math.abs(M[p][c]) < 1e-12) return null;
    [M[c], M[p]] = [M[p], M[c]];
    for (let l = 0; l < n; l++) {
      if (l === c) continue;
      const f = M[l][c] / M[c][c];
      for (let k = c; k <= n; k++) M[l][k] -= f * M[c][k];
    }
  }
  return M.map((l, i) => l[n] / l[i]);
}

// Moindres carrés pondérés : lignes X (avec la colonne 1), cibles y, poids w (facultatifs).
function moindresCarres(X, y, w) {
  const p = X[0].length, A = Array.from({ length: p }, () => new Array(p).fill(0)), B = new Array(p).fill(0);
  for (let i = 0; i < X.length; i++) {
    const wi = w ? w[i] : 1;
    for (let j = 0; j < p; j++) {
      B[j] += wi * X[i][j] * y[i];
      for (let k = j; k < p; k++) A[j][k] += wi * X[i][j] * X[i][k];
    }
  }
  for (let j = 0; j < p; j++) for (let k = 0; k < j; k++) A[j][k] = A[k][j];
  return resoudre(A, B);
}

const produit = (l, beta) => l.reduce((s, v, j) => s + v * beta[j], 0);

// M-estimateur de Huber par moindres carrés repondérés. Échelle : MAD des résidus (robuste).
// echelleFixe : impose l'échelle (pour comparer plusieurs transformations de x sur la même base).
export function huber(X, y, echelleFixe) {
  let beta = moindresCarres(X, y);
  if (!beta) return null;
  let echelle = echelleFixe || 0;
  for (let it = 0; it < 60; it++) {
    const r = y.map((yi, i) => yi - produit(X[i], beta));
    if (!echelleFixe) {
      const mr = mediane(r);
      echelle = 1.4826 * mediane(r.map(v => Math.abs(v - mr)));
    }
    if (!(echelle > 1e-9)) break;
    const w = r.map(ri => { const u = Math.abs(ri) / (HUBER_C * echelle); return u <= 1 ? 1 : 1 / u; });
    const nouveau = moindresCarres(X, y, w);
    if (!nouveau) break;
    const ecart = Math.max(...nouveau.map((v, j) => Math.abs(v - beta[j]) / (Math.abs(beta[j]) + 1e-6)));
    beta = nouveau;
    if (ecart < 1e-8) break;
  }
  // perte de Huber totale (pour choisir k du modèle hygroscopique à échelle commune)
  let perte = 0;
  if (echelle > 1e-9) {
    for (let i = 0; i < y.length; i++) {
      const u = Math.abs(y[i] - produit(X[i], beta)) / echelle;
      perte += u <= HUBER_C ? 0.5 * u * u : HUBER_C * (u - 0.5 * HUBER_C);
    }
  }
  return { beta, echelle, perte };
}

// ---------- modèles ----------
// Coefficients de y = ax + b + … : { a (pente), b (ordonnée à l'origine), c, k, h0 } (PM) ou { a, b [, c, h0, e, T0, plage, g] } (CO2, voir predireCO2). La même formule est codée dans le site (js/logique/correction.mjs)
// et dans la carte (corrigerPM / corrigerCO2 du firmware) : à garder identique.
export function sec(x, h, k) {
  if (!(k > 0) || !Number.isFinite(h)) return x;
  const aw = Math.min(Math.max(h, 0), H_MAX) / 100;
  return x / (1 + k * aw / (1 - aw));
}
export function predire(coef, x, h, f, T, t) {
  if (MODELES_CO2.has(coef.modele)) return predireCO2(coef, x, h, T, t);
  if (coef.modele === "enrichi") return predireEnrichi(coef, x, h, f, T);
  const hh = Number.isFinite(h) ? h : coef.h0;
  const xs = sec(x, hh, coef.k || 0);
  const q = coef.q || 0, dh = coef.dh || 0;
  const y = coef.a * xs + q * xs * xs + coef.b + (coef.c || 0) * (hh - coef.h0) + dh * xs * (hh - coef.h0);
  const borne = Math.max(PLANCHER_ENRICHI * x, y);   // plancher relatif (voir PLANCHER_ENRICHI)
  return q || dh ? Math.min(PLAFOND_ETENDU * x, borne) : borne;
}

// CO2 (voir 2.) : y = a·x + b [+ g·(t − t_fin)] [+ c·(h − h0) + e·(T − T0)], plancher PLANCHER_CO2.
// t absent (ce que font le site et la carte) : t = t_fin, le terme de dérive vaut 0 et b est le décalage de la fin de la
// colocalisation. h et T ramenés dans la plage apprise (coef.plage), terme h/T plafonné à ±TERME_TH_MAX.
// La même formule est codée dans le site (corrigerCO2, js/logique/correction.mjs) et la carte (corrigerCO2) : à garder identique.
export function termeTH(coef, h, T) {
  if (!coef.c && !coef.e) return 0;
  const dans = (v, ref, p) => { const w = Number.isFinite(v) ? v : ref; return p ? Math.min(p[1], Math.max(p[0], w)) : w; };
  const pl = coef.plage || {};
  const hh = dans(h, coef.h0, pl.h), TT = dans(T, coef.T0, pl.T);
  const terme = (coef.c || 0) * (hh - coef.h0) + (coef.e || 0) * (TT - coef.T0);
  return Math.min(TERME_TH_MAX, Math.max(-TERME_TH_MAX, terme));
}
export function predireCO2(coef, x, h, T, t) {
  let y = (coef.a ?? 1) * x + coef.b + termeTH(coef, h, T);
  if (coef.g && Number.isFinite(coef.t_fin)) {
    const tt = Number.isFinite(t) ? Math.min(coef.t_fin, Math.max(Number.isFinite(coef.t_debut) ? coef.t_debut : coef.t_fin, t)) : coef.t_fin;
    y += coef.g * (tt - coef.t_fin) / JOUR_MS;
  }
  return Math.max(y, Math.min(x, PLANCHER_CO2));
}

// Modèle enrichi (voir 8.) : une variable manquante prend sa valeur de référence (son terme vaut alors 0).
// La même formule est codée dans le site (corrigerEnrichi, js/station-calibrage.js ; corrigerMesure, js/logique/correction.mjs) : à garder identique.
// Les variables h, f et T sont ramenées dans la plage vue à l'apprentissage (coef.plage) : un modèle appris sur quelques
// heures d'air sec ne doit pas extrapoler de façon linéaire quand l'humidité ou la température change (c'est ce qui
// donnait des valeurs négatives, ramenées à 0). predireEnrichiBrut renvoie la valeur AVANT le plancher à 0.
export function predireEnrichiBrut(coef, x, h, f, T) {
  const dans = (v, ref, p) => { const w = Number.isFinite(v) ? v : ref; return p ? Math.min(p[1], Math.max(p[0], w)) : w; };
  const pl = coef.plage || {};
  const hh = dans(h, coef.h0, pl.h), ff = dans(f, coef.f0, pl.f), TT = dans(T, coef.T0, pl.T);
  return coef.a * x + coef.b + coef.c * (hh - coef.h0) + coef.d * x * (ff - coef.f0) + coef.e * (TT - coef.T0);
}
// Plancher relatif (air très propre : la droite ajustée passe sous zéro à faible concentration) : identique au site (PLANCHER_ENRICHI).
export const PLANCHER_ENRICHI = 0.2;
const PLAGE_F = [0.1, 0.9];   // centiles de f gardés comme plage d'apprentissage du modèle enrichi (voir ajusterEnrichi)
export function predireEnrichi(coef, x, h, f, T) {
  return Math.max(PLANCHER_ENRICHI * x, predireEnrichiBrut(coef, x, h, f, T));
}
function ajusterEnrichi(d) {
  const h0 = moyenne(d.h), f0 = moyenne(d.f), T0 = moyenne(d.T);
  const r = huber(d.x.map((x, i) => [1, x, d.h[i] - h0, x * (d.f[i] - f0), d.T[i] - T0]), d.y);
  if (!r || !r.beta.every(Number.isFinite)) return null;
  const [b, a, c, dd, e] = r.beta;   // colonnes : 1 (ordonnée b), x (pente a), h, x·f, T
  const etendue = v => { const w = v.filter(Number.isFinite); return w.length ? [Math.min(...w), Math.max(...w)] : undefined; };
  // f : centiles 10-90 % et non min-max. f a une queue (quelques heures très grossières) où la pente a + d·(f − f0) deviendrait
  // négative (la valeur corrigée baisserait quand la mesure monte) ; le site et la carte ramènent f dans cette plage, sans changer leur code.
  const centrale = v => { const w = v.filter(Number.isFinite); return w.length ? [quantile(w, PLAGE_F[0]), quantile(w, PLAGE_F[1])] : undefined; };
  return { modele: "enrichi", a, b, c, d: dd, e, h0, f0, T0, plage: { h: etendue(d.h), f: centrale(d.f), T: etendue(d.T) } };
}

// Modèles « masse sèche » : y = a·x_sec [+ b] [+ c·(h − h0)], x_sec = x / (1 + k·aw/(1 − aw)). k est cherché sur une grille, à échelle
// d'erreur commune (celle de la droite sans humidité), pour que les pertes de Huber soient comparables.
//   hygroscopique : avecB, sans c ; hygro_hr : avecB et c (l'humidité agit deux fois : grossissement ET écart résiduel) ;
//   ratio_sec     : ni b ni c (règle de trois sur la masse sèche, 2 paramètres : a et k).
// Même forme de coefficients (a, b, c, k, h0) que les autres : le site et la carte les appliquent sans changement.
function ajusterHygro(modele, d, h0, avecB, avecC) {
  const ligne = (v, i) => [...(avecB ? [1] : []), v, ...(avecC ? [d.h[i] - h0] : [])];
  const base = huber(d.x.map((x, i) => ligne(x, i)), d.y);
  if (!base) return null;
  let meilleur = null;
  for (const k of GRILLE_K) {
    const r = huber(d.x.map((x, i) => ligne(sec(x, d.h[i], k), i)), d.y, base.echelle);
    if (r && (!meilleur || r.perte < meilleur.perte)) meilleur = { ...r, k };
  }
  if (!meilleur) return null;
  const [b, a, c] = avecB ? [meilleur.beta[0], meilleur.beta[1], meilleur.beta[2]] : [0, meilleur.beta[0], meilleur.beta[1]];
  return { modele, a, b, c: avecC ? c : 0, k: meilleur.k, h0 };
}

function ajusterModele(modele, d) {
  if (modele === "enrichi") return ajusterEnrichi(d);
  const h0 = moyenne(d.h);
  if (modele === "decalage") {
    const r = huber(d.x.map(() => [1]), d.y.map((v, i) => v - d.x[i]));
    return r && { modele, a: 1, b: r.beta[0] };
  }
  if (modele === "ratio") {   // règle de trois, sans ordonnée à l'origine
    const r = huber(d.x.map(x => [x]), d.y);
    return r && { modele, a: r.beta[0], b: 0, c: 0, k: 0, h0 };
  }
  if (modele === "proportionnel") {   // y = a·x : gain du capteur seul, pente bornée comme lineaire_co2
    const r = huber(d.x.map(x => [x]), d.y);
    if (!r) return null;
    return { modele, a: Math.min(PENTE_CO2[1], Math.max(PENTE_CO2[0], r.beta[0])), b: 0 };
  }
  if (modele === "derive") {   // y = x + b + g·(t − t_fin) : décalage qui glisse lentement (b = décalage à la fin)
    const tFin = Math.max(...d.t), tDeb = Math.min(...d.t);
    const z = d.y.map((v, i) => v - d.x[i]), u = d.t.map(t => (t - tFin) / JOUR_MS);
    const r = huber(u.map(v => [1, v]), z);
    if (!r) return null;
    let b = r.beta[0], g = r.beta[1];
    if (Math.abs(g) > DERIVE_MAX) {   // dérive bornée : on garde la pente permise la plus proche et on réajuste b
      g = Math.sign(g) * DERIVE_MAX;
      const r2 = huber(u.map(() => [1]), z.map((v, i) => v - g * u[i]));
      if (!r2) return null;
      b = r2.beta[0];
    }
    return { modele, a: 1, b, g, t_debut: tDeb, t_fin: tFin };
  }
  if (modele === "decalage_t" || modele === "decalage_th") {   // décalage selon la température de la station (et l'humidité du NextPM)
    const avecH = modele === "decalage_th", T0 = moyenne(d.T);
    const r = huber(d.x.map((_, i) => [1, ...(avecH ? [d.h[i] - h0] : []), d.T[i] - T0]), d.y.map((v, i) => v - d.x[i]));
    if (!r || !r.beta.every(Number.isFinite)) return null;
    const [b, c, e] = avecH ? r.beta : [r.beta[0], 0, r.beta[1]];
    const etendue = v => [Math.min(...v), Math.max(...v)];
    return { modele, a: 1, b, c, h0, e, T0, plage: { h: etendue(d.h), T: etendue(d.T) } };
  }
  if (modele === "lineaire_co2") {   // droite dont la pente reste physique (±20-25 % : gain d'un capteur NDIR), jamais la pente que donnerait une gamme étroite
    const r = huber(d.x.map(x => [1, x]), d.y);
    if (!r) return null;
    let a = r.beta[1], b = r.beta[0];
    if (a < PENTE_CO2[0] || a > PENTE_CO2[1]) {
      a = Math.min(PENTE_CO2[1], Math.max(PENTE_CO2[0], a));
      const r2 = huber(d.x.map(() => [1]), d.y.map((v, i) => v - a * d.x[i]));
      if (!r2) return null;
      b = r2.beta[0];
    }
    return { modele, a, b, c: 0, k: 0, h0 };
  }
  if (modele === "lineaire") {
    const r = huber(d.x.map(x => [1, x]), d.y);
    return r && { modele, a: r.beta[1], b: r.beta[0], c: 0, k: 0, h0 };
  }
  if (modele === "lineaire_hr") {
    const r = huber(d.x.map((x, i) => [1, x, d.h[i] - h0]), d.y);
    return r && { modele, a: r.beta[1], b: r.beta[0], c: r.beta[2], k: 0, h0 };
  }
  if (modele === "quadratique") {   // y = ax + b + q·x² : courbure (le capteur sature ou s'emballe à forte concentration)
    const r = huber(d.x.map(x => [1, x, x * x]), d.y);
    return r && { modele, a: r.beta[1], b: r.beta[0], c: 0, k: 0, h0, q: r.beta[2], dh: 0 };
  }
  if (modele === "interaction") {   // y = ax + b + c·(h − h0) + dh·x·(h − h0) : l'effet de l'humidité dépend du niveau
    const r = huber(d.x.map((x, i) => [1, x, d.h[i] - h0, x * (d.h[i] - h0)]), d.y);
    return r && { modele, a: r.beta[1], b: r.beta[0], c: r.beta[2], k: 0, h0, q: 0, dh: r.beta[3] };
  }
  if (modele === "complet") {   // masse sèche + courbure + humidité + interaction ; κ cherché sur la grille
    const ligne = (x, i) => [1, x, x * x, d.h[i] - h0, x * (d.h[i] - h0)];
    const base = huber(d.x.map((x, i) => ligne(x, i)), d.y);
    if (!base) return null;
    let meilleur = null;
    for (const k of GRILLE_K) {
      const r = huber(d.x.map((x, i) => ligne(sec(x, d.h[i], k), i)), d.y, base.echelle);
      if (r && (!meilleur || r.perte < meilleur.perte)) meilleur = { ...r, k };
    }
    return meilleur && { modele, a: meilleur.beta[1], b: meilleur.beta[0], c: meilleur.beta[3], k: meilleur.k, h0, q: meilleur.beta[2], dh: meilleur.beta[4] };
  }
  if (modele === "hygroscopique") return ajusterHygro(modele, d, h0, true, false);
  if (modele === "hygro_hr") return ajusterHygro(modele, d, h0, true, true);
  if (modele === "ratio_sec") return ajusterHygro(modele, d, h0, false, false);
  throw new Error("modèle inconnu : " + modele);
}

// ---------- indicateurs ----------
// p = valeurs comparées (capteur brut ou corrigé), r = station
export function indicateurs(p, r, seuil) {
  const n = p.length;
  if (n < 3) return null;
  const mp = moyenne(p), mr = moyenne(r);
  let sse = 0, sst = 0, sae = 0, spp = 0, srr = 0, spr = 0;
  for (let i = 0; i < n; i++) {
    const e = p[i] - r[i];
    sse += e * e; sae += Math.abs(e);
    sst += (r[i] - mr) ** 2;
    spp += (p[i] - mp) ** 2; srr += (r[i] - mr) ** 2; spr += (p[i] - mp) * (r[i] - mr);
  }
  // droite orthogonale p = a·r + b (régression de Deming à variances égales, comme le guide GDE)
  const a = spr !== 0 ? (spp - srr + Math.sqrt((spp - srr) ** 2 + 4 * spr * spr)) / (2 * spr) : NaN;
  const b = mp - a * mr;
  let incertitude = null;
  if (Number.isFinite(a) && seuil && n > 2) {
    let rss = 0;
    for (let i = 0; i < n; i++) rss += (p[i] - a * r[i] - b) ** 2;
    // u²(seuil) = RSS/(n−2) + (b + (a − 1)·seuil)²  (incertitude de la référence négligée : estimation prudente)
    const u = Math.sqrt(rss / (n - 2) + (b + (a - 1) * seuil) ** 2);
    incertitude = 200 * u / seuil;
  }
  return {
    n,
    r2: arrondi(sst > 0 ? 1 - sse / sst : NaN, 3),
    r: arrondi(spp > 0 && srr > 0 ? spr / Math.sqrt(spp * srr) : NaN, 3),
    rmse: arrondi(Math.sqrt(sse / n), 2),
    mae: arrondi(sae / n, 2),
    biais: arrondi(mp - mr, 2),
    pente: arrondi(a, 3),
    ordonnee: arrondi(b, 2),
    incertitude_pct: arrondi(incertitude, 0),
  };
}

// Tranches de validation croisée : les jours dès qu'il y en a 3, sinon des tranches de BLOC_COURT_H heures.
function tranches(d) {
  if (new Set(d.jour).size >= 3) return d.jour;
  return d.t.map(t => Math.floor(t / (BLOC_COURT_H * 3600000)));
}

// Validation croisée : chaque tranche est prédite par le modèle ajusté sur les autres tranches.
// parTranche (facultatif) reçoit, pour chaque tranche, ses coefficients ajustés SANS elle (modèle enrichi).
const champsDonnees = d => ["x", "y", "h", "f", "T", "t"].filter(k => d[k]);
function validationCroisee(modele, d, blocs, parTranche) {
  const pred = new Array(d.y.length).fill(NaN);
  const cles = champsDonnees(d);
  for (const j of new Set(blocs)) {
    const app = Object.fromEntries(cles.map(k => [k, []])), test = [];
    blocs.forEach((dj, i) => {
      if (dj === j) test.push(i);
      else cles.forEach(k => app[k].push(d[k][i]));
    });
    if (app.x.length < 8) return null;
    const coef = ajusterModele(modele, app);
    if (!coef) return null;
    test.forEach(i => { pred[i] = predire(coef, d.x[i], d.h[i], d.f && d.f[i], d.T && d.T[i], d.t && d.t[i]); });
    if (parTranche) parTranche.push({ ...bornesTranche(j), coef, n: app.x.length });
  }
  return pred;
}
// Début et fin (ms) d'une tranche de validation : un jour UTC (« 2026-12-03 ») ou un bloc de BLOC_COURT_H heures.
function bornesTranche(j) {
  if (typeof j === "string") { const debut = Date.parse(j + "T00:00:00Z"); return { debut, fin: debut + 86400000 }; }
  const duree = BLOC_COURT_H * 3600000;
  return { debut: j * duree, fin: (j + 1) * duree };
}

const coefficientsFinis = coef => ["a", "b", "c", "d", "e", "h0", "f0", "T0"].every(k => Number.isFinite(coef[k]));

function coefficientsPlausibles(coef) {
  if (MODELES_CO2.has(coef.modele)) {
    const B = BORNES.co2, th = !!(coef.c || coef.e);
    return dansBornes(coef.a, B.a) && dansBornes(coef.b, B.b) && dansBornes(coef.c || 0, B.c) && dansBornes(coef.e || 0, B.e)
      && dansBornes(coef.g || 0, B.g) && (!th || (dansBornes(coef.h0, B.h0) && dansBornes(coef.T0, B.T0)));
  }
  if (coef.modele === "enrichi") {
    const { pente, d_sans_plage: bd, ...directes } = BORNES.enrichi;
    if (!Object.entries(directes).every(([k, b]) => dansBornes(coef[k], b))) return false;
    const pf = coef.plage && coef.plage.f;
    if (!pf || pf.length !== 2) return dansBornes(coef.d, bd);
    return Number.isFinite(coef.d) && pf.every(f => dansBornes(coef.a + coef.d * (f - coef.f0), pente));
  }
  const B = BORNES.pm;
  return dansBornes(coef.a, B.a) && dansBornes(coef.b, B.b) && dansBornes(coef.c, B.c) && dansBornes(coef.k, B.k)
    && dansBornes(coef.h0, B.h0) && dansBornes(coef.q || 0, B.q) && dansBornes(coef.dh || 0, B.dh);
}

// Part de la correction à appliquer (0 = mesure brute, 1 = correction complète) : celle qui minimise l'erreur des
// prédictions VALIDÉES p (jamais vues par l'ajustement) : min Σ (y − x − w·(p − x))², bornée à [0, 1].
export function poidsCorrection(x, y, p) {
  let num = 0, den = 0;
  for (let i = 0; i < x.length; i++) { const e = p[i] - x[i]; num += (y[i] - x[i]) * e; den += e * e; }
  return den > 0 ? Math.min(1, Math.max(0, num / den)) : 0;
}
const melanger = (x, p, w) => x.map((xi, i) => xi + w * (p[i] - xi));

// Coefficients « repliés » : y = x + w·(f(x) − x) écrit avec la même formule que f (modèles linéaires et décalage).
function replier(coef, w) {
  if (MODELES_CO2.has(coef.modele)) return { ...coef, a: 1 - w + w * coef.a, b: w * coef.b, c: w * (coef.c || 0), e: w * (coef.e || 0), g: w * (coef.g || 0) };
  if (coef.modele === "enrichi") return { ...coef, a: 1 - w + w * coef.a, b: w * coef.b, c: w * coef.c, d: w * coef.d, e: w * coef.e };
  return { ...coef, a: 1 - w + w * coef.a, b: w * coef.b, c: w * (coef.c || 0), q: w * (coef.q || 0), dh: w * (coef.dh || 0) };
}

// Calibre une grandeur. d = { x: [], y: [], h: [], f: [], T: [], jour: [], t: [] } (heures appariées). Renvoie le bilan
// complet ; pour les particules, avec le modèle expérimental enrichi (bilan.experimental).
export function calibrerGrandeur(champ, d) {
  const bilan = calibrerStandard(champ, d);
  if (champ !== "co2") bilan.experimental = calibrerEnrichi(champ, d, bilan);
  return bilan;
}

function calibrerStandard(champ, d) {
  const co2 = champ === "co2";
  const seuil = SEUILS_INCERTITUDE[champ];
  const heures = d.y.length;
  const jours = new Set(d.jour).size;
  const blocs = heures ? tranches(d) : [];
  const nbBlocs = new Set(blocs).size;
  const bilan = {
    etat: "insuffisant", applique: false, modele: null, heures, jours,
    plage_ref: heures ? [arrondi(quantile(d.y, 0.05), 1), arrondi(quantile(d.y, 0.95), 1)] : null,
    avant: indicateurs(d.x, d.y, seuil),
  };
  if (heures < HEURES_MIN || nbBlocs < BLOCS_MIN) {
    bilan.raison = `il faut au moins ${HEURES_MIN} h de mesures communes (${heures} h pour l'instant)`;
    bilan.refus = "donnees";
    return bilan;
  }
  // Avant 3 jours, droite seule : un terme d'humidité ajusté sur quelques heures capterait surtout une coïncidence
  // (l'humidité et la pollution suivent toutes deux le rythme de la journée).
  // « ratio » (y = ax, un seul paramètre) est le modèle de départ : un modèle plus riche ne le remplace que s'il gagne
  // GAIN_COMPLEXITE. Avant, il n'était que dans la comparaison : il pouvait gagner le tournoi sans jamais être appliqué.
  const candidats = co2 ? modelesCO2Disponibles(d).filter(m => !MODELES_CO2_TEMOINS.has(m) && (jours >= 3 || !MODELES_CO2_LONGS.has(m)))
                        : (jours >= 3 ? MODELES_COMPARES.pm : ["ratio", "lineaire"]);
  const evals = {};
  for (const m of candidats) {
    const pred = validationCroisee(m, d, blocs);
    if (!pred || !pred.every(Number.isFinite)) continue;
    // CO2 : un candidat dont les coefficients (ajustés sur toutes les heures) sortent des bornes n'entre pas en compétition
    if (co2) { const c = ajusterModele(m, d); if (!c || !coefficientsPlausibles(c)) continue; }
    const w = poidsCorrection(d.x, d.y, pred);
    evals[m] = { pred, w, vc: indicateurs(melanger(d.x, pred, w), d.y, seuil) };
  }
  bilan.candidats = Object.fromEntries(Object.entries(evals).map(([m, e]) => [m, { rmse_vc: e.vc.rmse, r2_vc: e.vc.r2, poids: arrondi(e.w, 2) }]));
  // choix : le plus simple, sauf si un modèle plus riche fait gagner au moins GAIN_COMPLEXITE en erreur validée ;
  // le modèle hygroscopique seulement à pleine confiance (sinon on ne pourrait pas l'appliquer en partie)
  const utilisable = m => evals[m] && (!MODELES_SECS.has(m) || evals[m].w >= W_HYGRO);
  const base = candidats.find(utilisable);
  if (!base) { bilan.raison = "validation croisée impossible"; return bilan; }
  let choix = base;
  if (co2) choix = choisirParcimonie(candidats.filter(utilisable), m => evals[m].vc.rmse, m => PARAMS_CO2[m]);
  else for (const m of candidats) {
    if (m === base || !utilisable(m)) continue;
    if (evals[m].vc.rmse <= evals[base].vc.rmse * (1 - GAIN_COMPLEXITE) && evals[m].vc.rmse < evals[choix].vc.rmse) choix = m;
  }
  const complet = ajusterModele(choix, d);
  if (!complet) { bilan.raison = "ajustement impossible"; return bilan; }
  const w = MODELES_SECS.has(choix) ? 1 : Number(evals[choix].w.toFixed(2));
  // prédictions validées du modèle retenu, telles qu'appliquées (part w) : comparaison avec le modèle enrichi
  Object.defineProperty(bilan, "_vc", { value: { pred: melanger(d.x, evals[choix].pred, w), choix }, enumerable: false });
  const coef = MODELES_SECS.has(choix) ? complet : replier(complet, w);
  Object.assign(bilan, {
    modele: choix,
    poids: w,
    a: arrondi(coef.a, 4), b: arrondi(coef.b, 3),
    ...(co2 ? {} : { c: arrondi(coef.c, 4), k: arrondi(coef.k, 3), h0: arrondi(coef.h0, 1),
      ...(MODELES_ETENDUS.has(choix) ? { q: arrondi(coef.q, 6), dh: arrondi(coef.dh, 5) } : {}) }),
    ...(co2 ? extrasCO2(coef) : {}),
    complet: co2 ? { a: arrondi(complet.a, 4), b: arrondi(complet.b, 3), ...extrasCO2(complet) }
                 : { a: arrondi(complet.a, 4), b: arrondi(complet.b, 3), c: arrondi(complet.c, 4), k: arrondi(complet.k, 3),
                     ...(MODELES_ETENDUS.has(choix) ? { q: arrondi(complet.q, 6), dh: arrondi(complet.dh, 5) } : {}) },
    apres: evals[choix].vc,   // erreur VALIDÉE (tranches non vues par l'ajustement), part w de la correction
    apres_ajuste: indicateurs(d.x.map((x, i) => predire(coef, x, d.h[i], undefined, d.T && d.T[i], d.t && d.t[i])), d.y, seuil),
  });
  bilan.etat = heures >= HEURES_VALIDE && jours >= JOURS_VALIDE ? "valide" : "provisoire";
  const gain = bilan.avant.rmse > 0 ? 1 - bilan.apres.rmse / bilan.avant.rmse : 0;
  bilan.gain_pct = arrondi(100 * gain, 0);
  try { bilan.incertitude = incertitudeModele(champ, d, choix, w, blocs, coef, bilan.apres.rmse) || undefined; } catch { /* sans incertitude */ }
  if (!coefficientsPlausibles(coef)) { bilan.raison = "coefficients hors des bornes physiques : correction non appliquée"; bilan.refus = "bornes"; }
  else if (w <= 0 || gain < GAIN_MIN) { bilan.raison = `gain insuffisant (${bilan.gain_pct} % < ${100 * GAIN_MIN} %) : la mesure brute est gardée`; bilan.refus = "gain"; }
  else bilan.applique = true;
  if (bilan.applique && MODELES_ETENDUS.has(choix)) bilan.repli_carte = repliCarte(d, candidats, evals, utilisable, bilan.avant.rmse);
  return bilan;
}

// Modèle étendu appliqué : meilleur modèle NON étendu (5 nombres), choisi avec la même règle, pour les cartes dont le
// programme ne lit que 5 nombres par particule (avant la version 2612131015, CAL_FORMAT 1 : elles refusaient tout le
// calibrage). Mêmes garde-fous que le modèle appliqué (bornes, gain) ; undefined = aucun : la carte garde la mesure brute.
function repliCarte(d, candidats, evals, utilisable, rmseAvant) {
  const simples = candidats.filter(m => !MODELES_ETENDUS.has(m) && utilisable(m));
  if (!simples.length) return undefined;
  const base = simples[0];
  let choix = base;
  for (const m of simples) {
    if (m !== base && evals[m].vc.rmse <= evals[base].vc.rmse * (1 - GAIN_COMPLEXITE) && evals[m].vc.rmse < evals[choix].vc.rmse) choix = m;
  }
  const complet = ajusterModele(choix, d);
  if (!complet) return undefined;
  const w = MODELES_SECS.has(choix) ? 1 : Number(evals[choix].w.toFixed(2));
  const coef = MODELES_SECS.has(choix) ? complet : replier(complet, w);
  const gain = rmseAvant > 0 ? 1 - evals[choix].vc.rmse / rmseAvant : 0;
  if (!coefficientsPlausibles({ ...coef, q: 0, dh: 0 }) || w <= 0 || gain < GAIN_MIN) return undefined;
  return { modele: choix, poids: w, a: arrondi(coef.a, 4), b: arrondi(coef.b, 3), c: arrondi(coef.c, 4), k: arrondi(coef.k, 3), h0: arrondi(coef.h0, 1) };
}

// CO2 : modèles disponibles (decalage_t seulement si la température de la station est connue sur assez d'heures,
// decalage_th si en plus l'humidité du NextPM l'est). d.Tok / d.hok : heure avec la grandeur réellement mesurée (apparier) ;
// absents, on regarde si les valeurs sont des nombres.
export function modelesCO2Disponibles(d) {
  const part = (ok, v) => { const t = ok || v; return t && t.length ? t.filter(ok ? Boolean : Number.isFinite).length / t.length : 0; };
  const avecT = part(d.Tok, d.T) >= PART_TH_MIN, avecH = part(d.hok, d.h) >= PART_TH_MIN;
  return MODELES_COMPARES.co2.filter(m => (m !== "decalage_t" || avecT) && (m !== "decalage_th" || (avecT && avecH)));
}
// Parcimonie stricte : modeles = candidats utilisables, du plus simple au plus riche (le premier est le modèle de départ).
// Un modèle est ADMIS s'il bat d'au moins GAIN_COMPLEXITE le modèle de départ et CHACUN des modèles à moins de paramètres ;
// parmi les admis, la plus petite erreur validée (à égalité, le premier de la liste, donc le plus simple).
export function choisirParcimonie(modeles, erreur, nbParams) {
  if (!modeles.length) return null;
  const base = modeles[0];
  const admis = modeles.filter(m => m === base || modeles.every(k => k === m
    || !(k === base || nbParams(k) < nbParams(m)) || erreur(m) <= erreur(k) * (1 - GAIN_COMPLEXITE)));
  return admis.reduce((meilleur, m) => (erreur(m) < erreur(meilleur) ? m : meilleur), admis[0]);
}
// Coefficients CO2 en plus de a et b, publiés seulement quand ils servent : termes h/T (c, h0, e, T0, plage) et dérive
// (g en ppm/jour et fin de la période apprise, pour information : le site et la carte appliquent y = a·x + b + terme h/T).
function extrasCO2(c) {
  const o = {};
  if (c.c || c.e) Object.assign(o, { c: arrondi(c.c || 0, 4), h0: arrondi(c.h0, 1), e: arrondi(c.e || 0, 4), T0: arrondi(c.T0, 1),
    plage: { h: c.plage.h.map(v => arrondi(v, 1)), T: c.plage.T.map(v => arrondi(v, 1)) } });
  if (c.modele === "derive") Object.assign(o, { g: arrondi(c.g || 0, 3), t_fin: new Date(c.t_fin).toISOString() });
  return o;
}

// ---------- incertitude (GUM + Monte-Carlo, voir 10.) ----------
// Générateur pseudo-aléatoire à graine fixe (mulberry32) : le résultat est reproductible d'une exécution à l'autre.
function aleatoire(graine) {
  let a = graine >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const quantileTri = (t, q) => { const i = (t.length - 1) * q, j = Math.floor(i); return t[j] + (t[Math.min(j + 1, t.length - 1)] - t[j]) * (i - j); };
// Gradient de y par rapport à (a, b, c) : (x_sec, 1, h − h0). Même formule que predire.
export function gradientCoef(coef, x, h) {
  const hh = Number.isFinite(h) ? h : coef.h0;
  return [sec(x, hh, coef.k || 0), 1, (coef.c || coef.modele === "lineaire_hr" || coef.modele === "hygro_hr") ? hh - coef.h0 : 0];
}
// u_param² = gᵀ Σ g (loi de propagation des incertitudes, coefficients corrélés)
export function varianceParametres(cov, g) {
  let v = 0;
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) v += g[i] * cov[i][j] * g[j];
  return Math.max(0, v);
}
// u_c² = u_param² + s_res² + (u_ref,rel · y)²   (le site utilise la même formule pour chaque ligne de l'export)
export function incertitudeComposee(inc, coef, x, h, y) {
  const up2 = varianceParametres(inc.cov, gradientCoef(coef, x, h));
  return Math.sqrt(up2 + inc.s_res ** 2 + (inc.u_ref_rel * y) ** 2);
}
// Bootstrap PAR JOURS (les heures d'un même jour sont corrélées : on rééchantillonne des tranches entières) du modèle
// retenu, puis repliement par le poids w. Renvoie la covariance de (a, b, c) et la validation Monte-Carlo.
function incertitudeModele(champ, d, choix, w, blocs, coef, srmse) {
  if (MODELES_ETENDUS.has(choix) || MODELES_CO2_TH.has(choix)) return null;   // budget (a, b, c) non étendu aux termes q et dh : pas d'incertitude affichée pour ces modèles
  const groupes = [...new Set(blocs)];
  if (groupes.length < 2) return null;
  const parGroupe = new Map(groupes.map(g => [g, []]));
  blocs.forEach((g, i) => parGroupe.get(g).push(i));
  const alea = aleatoire(20261205);
  const tirages = [];
  for (let t = 0; t < TIRAGES_INCERTITUDE; t++) {
    const idx = [];
    for (let n = 0; n < groupes.length; n++) idx.push(...parGroupe.get(groupes[Math.floor(alea() * groupes.length)]));
    const c = ajusterModele(choix, sousEnsemble(d, idx));
    if (!c) continue;
    const f = MODELES_SECS.has(choix) ? c : replier(c, w);
    // b dépend de h0 (moyenne de l'échantillon tiré) : on le ramène au h0 du modèle complet, sinon sa variance mélangerait
    // un simple changement d'origine de l'humidité avec l'incertitude réelle de l'ordonnée à l'origine.
    // Dérive : b est le décalage à la fin de l'échantillon tiré ; ramené à la fin de la vraie période (même droite).
    const bRef = f.modele === "derive" ? f.b + (f.g || 0) * (coef.t_fin - f.t_fin) / JOUR_MS
      : Number.isFinite(f.c) && Number.isFinite(f.h0) && Number.isFinite(coef.h0) ? f.b + f.c * (coef.h0 - f.h0) : f.b;
    if ([f.a, bRef].every(Number.isFinite)) tirages.push([f.a, bRef, f.c || 0]);
  }
  if (tirages.length < 30) return null;
  const m = [0, 1, 2].map(j => moyenne(tirages.map(r => r[j])));
  const cov = [0, 1, 2].map(i => [0, 1, 2].map(j => tirages.reduce((s, r) => s + (r[i] - m[i]) * (r[j] - m[j]), 0) / (tirages.length - 1)));
  const inc = { methode: "bootstrap_par_jours", tirages: tirages.length, groupes: groupes.length, graine: 20261205,
    cov: cov.map(l => l.map(v => Number(v.toPrecision(6)))), s_res: arrondi(srmse, 3),
    u_ref_rel: U_REF_REL[champ], k: K_COUVERTURE, hypothese_ref: true };
  // Validation Monte-Carlo 1 : à la valeur médiane du capteur, intervalle à 95 % par percentiles des tirages (loi réelle)
  // contre l'intervalle gaussien ±2σ (loi de propagation du GUM). Un écart important = hypothèse de normalité douteuse.
  const xm = mediane(d.x), hm = d.h && d.h.length ? mediane(d.h.filter(Number.isFinite)) : NaN;
  const preds = tirages.map(r => {
    const f = { ...coef, a: r[0], b: r[1], c: r[2] };
    return predire(f, xm, hm);
  }).sort((p, q) => p - q);
  const sig = Math.sqrt(varianceParametres(cov, gradientCoef(coef, xm, hm)));
  const y0 = predire(coef, xm, hm);
  inc.mc = { x: arrondi(xm, 1), y: arrondi(y0, 2), p025: arrondi(quantileTri(preds, 0.025), 2), p975: arrondi(quantileTri(preds, 0.975), 2),
    gauss_inf: arrondi(y0 - 2 * sig, 2), gauss_sup: arrondi(y0 + 2 * sig, 2) };
  // Validation 2 : part des heures où la station tombe dans y ± U (U avec k = 2) ; 95 % attendu si le budget est juste
  let dedans = 0, n = 0, somU = 0;
  for (let i = 0; i < d.x.length; i++) {
    const y = predire(coef, d.x[i], d.h && d.h[i]);
    const u = incertitudeComposee(inc, coef, d.x[i], d.h && d.h[i], y);
    if (!Number.isFinite(u)) continue;
    n++; somU += K_COUVERTURE * u;
    if (Math.abs(d.y[i] - y) <= K_COUVERTURE * u) dedans++;
  }
  inc.couverture_pct = n ? arrondi(100 * dedans / n, 0) : null;
  inc.U_moyenne = n ? arrondi(somU / n, 2) : null;
  return inc;
}

// ---------- modèle expérimental enrichi (voir 8.) ----------
const rmse = (p, r) => (p.length ? Math.sqrt(p.reduce((s, v, i) => s + (v - r[i]) ** 2, 0) / p.length) : NaN);
const sousEnsemble = (d, idx) => Object.fromEntries(Object.entries(d).filter(([, v]) => Array.isArray(v)).map(([k, v]) => [k, idx.map(i => v[i])]));
const arrondiCoef = c => ({ a: arrondi(c.a, 4), b: arrondi(c.b, 3), c: arrondi(c.c, 4), d: arrondi(c.d, 4), e: arrondi(c.e, 4),
  h0: arrondi(c.h0, 1), f0: arrondi(c.f0, 4), T0: arrondi(c.T0, 1),
  // plage d'apprentissage (humidité, part de fines, température) : le site y ramène les variables, comme predireEnrichi
  plage: c.plage ? { h: c.plage.h && c.plage.h.map(v => arrondi(v, 1)), f: c.plage.f && c.plage.f.map(v => arrondi(v, 4)), T: c.plage.T && c.plage.T.map(v => arrondi(v, 1)) } : undefined });

function calibrerEnrichi(champ, d, standard) {
  const idx = d.y.map((_, i) => i).filter(i => Number.isFinite(d.f && d.f[i]));
  const s = sousEnsemble(d, idx);
  const heures = idx.length, jours = new Set(s.jour).size;
  const exp = { modele: "enrichi", etat: "collecte", applique: false, heures, jours, jours_min: JOURS_ENRICHI };
  if (heures < HEURES_MIN) {
    exp.raison = `${heures} h de mesures avec les classes de taille (il en faut ${HEURES_MIN} pour un premier essai)`;
    return exp;
  }
  const blocs = tranches(s);
  if (new Set(blocs).size < BLOCS_MIN) { exp.raison = "pas encore assez de tranches de validation"; return exp; }
  const parTranche = [];
  const pred = validationCroisee("enrichi", s, blocs, parTranche);
  const complet = ajusterEnrichi(s);
  if (!pred || !complet) { exp.raison = "ajustement impossible pour l'instant"; return exp; }
  const seuil = SEUILS_INCERTITUDE[champ];
  const w = poidsCorrection(s.x, s.y, pred);
  const vc = melanger(s.x, pred, w);
  const rmseBrut = rmse(s.x, s.y), rmseExp = rmse(vc, s.y), rmseExpComplet = rmse(pred, s.y);
  // calibrage retenu, sur les MÊMES heures et avec la même validation (s'il existe)
  const actuel = standard._vc ? rmse(idx.map(i => standard._vc.pred[i]), s.y) : null;
  Object.assign(exp, {
    etat: "apprentissage",
    tranche: typeof blocs[0] === "string" ? "jour" : `${BLOC_COURT_H} h`,
    coef: arrondiCoef(complet),   // confiance complète (trait expérimental hors des tranches validées)
    // fiable : faux si le modèle ajusté sans cette tranche repose sur trop peu d'heures ou a des coefficients invalides ;
    // le site ne trace alors aucune courbe expérimentale pour la tranche (un trou, jamais un faux 0). Les bornes
    // physiques ne sont pas testées ici : le site borne les entrées (h, f, T) à la plage apprise (plage), donc un
    // coefficient élevé (d est grand quand f varie très peu) ne peut plus faire diverger la prédiction.
    par_tranche: parTranche.map(p => ({ debut: new Date(p.debut).toISOString(), fin: new Date(p.fin).toISOString(),
      fiable: p.n >= HEURES_MIN_TRANCHE_ENRICHI && coefficientsFinis(p.coef), ...arrondiCoef(p.coef) })),
    poids: arrondi(w, 2),
    rmse_brut: arrondi(rmseBrut, 2),
    rmse_actuel: actuel === null ? null : arrondi(actuel, 2),
    rmse_experimental: arrondi(rmseExpComplet, 2),          // confiance complète (ce que montre le trait)
    rmse_experimental_pondere: arrondi(rmseExp, 2),         // part w (ce qui serait appliqué)
    gain_brut_pct: arrondi(100 * (1 - rmseExpComplet / rmseBrut), 0),
    gain_actuel_pct: actuel ? arrondi(100 * (1 - rmseExpComplet / actuel), 0) : null,
    vc: indicateurs(pred, s.y, seuil),
    apprentissage: courbeApprentissage(s, standard._vc ? standard._vc.choix : "lineaire"),
  });
  // Application : assez de jours, meilleur que le calibrage retenu (ou que la mesure brute s'il n'y en a pas)
  const reference = Number.isFinite(actuel) && standard.applique ? actuel : rmseBrut;
  const coefApplique = replier(complet, Number(w.toFixed(2)));
  if (jours < JOURS_ENRICHI) exp.raison = `${jours} jour(s) de classes sur ${JOURS_ENRICHI} avant de pouvoir l'appliquer`;
  else if (!coefficientsPlausibles(complet)) exp.raison = "coefficients hors des bornes physiques";
  else if (!(w > 0) || rmseBrut <= 0 || 1 - rmseExp / rmseBrut < GAIN_MIN) exp.raison = "pas assez meilleur que la mesure brute";
  else if (rmseExp > reference * (1 - GAIN_COMPLEXITE)) exp.raison = "pas encore meilleur que le calibrage actuel";
  else { exp.applique = true; exp.etat = "applique"; exp.applique_coef = arrondiCoef(coefApplique); }
  return exp;
}

// Courbe d'apprentissage : pour chaque jour (sauf le premier), erreur sur CE jour d'un modèle appris sur les jours
// précédents seulement (comme le jour suivant de la vraie vie). Comparé à la mesure brute et au modèle du calibrage.
function courbeApprentissage(s, modeleActuel) {
  const jours = [...new Set(s.jour)].sort();
  const sortie = [];
  for (let k = 1; k < jours.length; k++) {
    const avant = s.jour.map((j, i) => (j < jours[k] ? i : -1)).filter(i => i >= 0);
    const ce = s.jour.map((j, i) => (j === jours[k] ? i : -1)).filter(i => i >= 0);
    if (avant.length < HEURES_MIN || ce.length < 6) continue;
    const app = sousEnsemble(s, avant), test = sousEnsemble(s, ce);
    const exp = ajusterEnrichi(app), std = ajusterModele(modeleActuel, app);
    if (!exp) continue;
    const pe = test.x.map((x, i) => predireEnrichi(exp, x, test.h[i], test.f[i], test.T[i]));
    const ps = std ? test.x.map((x, i) => predire(std, x, test.h[i])) : null;
    const rb = rmse(test.x, test.y), re = rmse(pe, test.y), rs = ps ? rmse(ps, test.y) : null;
    sortie.push({ jour: jours[k], jours_appris: k, heures: ce.length, rmse_brut: arrondi(rb, 2), rmse_actuel: rs === null ? null : arrondi(rs, 2),
      rmse_experimental: arrondi(re, 2), gain_brut_pct: rb > 0 ? arrondi(100 * (1 - re / rb), 0) : null });
  }
  return sortie;
}

// ---------- appariement ----------
// Part des particules de moins de 1 µm (en nombre) d'après les 5 classes de taille ; NaN sans classes valables.
export function partFines(classes) {
  if (!Array.isArray(classes) || classes.length !== 5 || !classes.every(v => Number.isFinite(v) && v >= 0)) return NaN;
  const total = classes.reduce((s, v) => s + v, 0);
  return total > 0 ? (classes[0] + classes[1]) / total : NaN;
}

// Épisode local : une source toute proche du capteur (cuisson, aérosol, fumée, bougie…) fait monter les particules pendant
// quelques minutes, ce que la station, à des centaines de mètres, ne voit pas. Ce sont de vraies mesures (courbe lisse,
// capteur en état), mais elles n'apprennent rien sur l'écart capteur / station : un quart d'heure où le pic dépasse
// EPISODE.facteur fois la médiane ET la médiane de EPISODE.ecartMin µg/m³ (sur au moins EPISODE.nMin mesures) est écarté du
// calibrage, pour les trois tailles de particules. Elles restent affichées, sans changement, sur le site.
export const EPISODE = { facteur: 4, ecartMin: 20, nMin: 8 };

// pointsCapteur : [{ t (ms, heure réelle), pm1, pm25, pm10, co2, hum, temp, classes: [5] ou undefined, statut, uptime }]
// ref : [{ t (début du quart d'heure, ms), champ, valeur }] ; periodes : [{ debut, fin }] (ms, fin = Infinity si ouverte)
// champ « temp_ref » de ref : température de l'air à la station (°C), variable T des heures de CO2.
// Renvoie { quarts, heures } : heures[champ] = { x, y, h, f, T, jour, t } ; T = température interne du NextPM pour les
// particules, température de la STATION pour le CO2 (celle du NextPM, air chauffé dans le capteur, n'y sert plus) ;
// h = humidité interne du NextPM pour toutes les grandeurs (la station ne la mesure pas).
export function apparier(pointsCapteur, ref, periodes) {
  const dedans = t => periodes.some(p => t >= p.debut && t < p.fin);
  const cases = new Map();
  for (const p of pointsCapteur) {
    if (!Number.isFinite(p.t) || !dedans(p.t)) continue;
    if (Number.isFinite(p.uptime) && p.uptime < UPTIME_MIN_S) continue;
    const q = Math.floor(p.t / QUART_MS) * QUART_MS;
    let c = cases.get(q);
    if (!c) cases.set(q, c = { pm: { pm1: 0, pm25: 0, pm10: 0, n: 0, min: new Set(), v25: [] }, co2: { s: 0, n: 0, min: new Set() }, h: [], T: [], fines: [] });
    const minute = Math.floor(p.t / 60000);
    const pmOk = (p.statut === undefined || p.statut === 0)
      && CHAMPS_PM.every(k => Number.isFinite(p[k]) && p[k] >= 0 && p[k] < 1000);
    if (pmOk) {
      CHAMPS_PM.forEach(k => { c.pm[k] += p[k]; });
      c.pm.n++; c.pm.min.add(minute); c.pm.v25.push(p.pm25);
      if (Number.isFinite(p.hum) && p.hum >= 0 && p.hum <= 100) c.h.push(p.hum);
      if (Number.isFinite(p.temp) && p.temp > -40 && p.temp < 80) c.T.push(p.temp);
      const f = partFines(p.classes);
      if (Number.isFinite(f)) c.fines.push(f);
    }
    if (Number.isFinite(p.co2) && p.co2 >= 300 && p.co2 <= 5000) { c.co2.s += p.co2; c.co2.n++; c.co2.min.add(minute); }
  }
  const refs = new Map();
  for (const r of ref) {
    if (!Number.isFinite(r.valeur) || !dedans(r.t)) continue;
    if (!refs.has(r.t)) refs.set(r.t, {});
    refs.get(r.t)[r.champ] = r.valeur;
  }
  // quarts d'heure appariés
  const quarts = [];
  let episodes = 0;
  for (const [t, c] of cases) {
    const r = refs.get(t);
    if (!r) continue;
    const v = c.pm.v25;
    const local = v.length >= EPISODE.nMin && (() => { const m = mediane(v), mx = Math.max(...v); return mx > EPISODE.facteur * m && mx - m >= EPISODE.ecartMin; })();
    if (local) { episodes++; c.pm.min.clear(); }   // plus assez de minutes valables : ce quart d'heure ne compte pas pour les particules
    const q = { t, x: {}, y: {}, h: c.h.length ? moyenne(c.h) : NaN, T: c.T.length ? moyenne(c.T) : NaN,
                Tref: Number.isFinite(r.temp_ref) && r.temp_ref > -40 && r.temp_ref < 60 ? r.temp_ref : NaN,
                f: c.fines.length ? moyenne(c.fines) : NaN };
    if (c.pm.min.size >= MINUTES_MIN) CHAMPS_PM.forEach(k => { if (Number.isFinite(r[k])) { q.x[k] = c.pm[k] / c.pm.n; q.y[k] = r[k]; } });
    if (c.co2.min.size >= MINUTES_MIN && Number.isFinite(r.co2)) { q.x.co2 = c.co2.s / c.co2.n; q.y.co2 = r.co2; }
    if (Object.keys(q.x).length) quarts.push(q);
  }
  quarts.sort((a, b) => a.t - b.t);
  // heures : moyenne des quarts appariés (au moins QUARTS_MIN)
  const parHeure = new Map();
  for (const q of quarts) {
    const hT = Math.floor(q.t / HEURE_MS) * HEURE_MS;
    if (!parHeure.has(hT)) parHeure.set(hT, []);
    parHeure.get(hT).push(q);
  }
  const heures = {};
  for (const champ of [...CHAMPS_PM, "co2"]) heures[champ] = { x: [], y: [], h: [], f: [], T: [], jour: [], t: [] };
  for (const [hT, qs] of [...parHeure].sort((a, b) => a[0] - b[0])) {
    for (const champ of Object.keys(heures)) {
      const ok = qs.filter(q => q.x[champ] !== undefined);
      if (ok.length < QUARTS_MIN) continue;
      const hs = ok.map(q => q.h).filter(Number.isFinite);
      const H = heures[champ];
      H.x.push(moyenne(ok.map(q => q.x[champ])));
      H.y.push(moyenne(ok.map(q => q.y[champ])));
      H.h.push(hs.length ? moyenne(hs) : NaN);
      const fs = ok.map(q => q.f).filter(Number.isFinite), Ts = ok.map(q => (champ === "co2" ? q.Tref : q.T)).filter(Number.isFinite);
      H.f.push(fs.length ? moyenne(fs) : NaN);   // pas de classes sur cette heure : le modèle enrichi l'ignore
      H.T.push(Ts.length ? moyenne(Ts) : NaN);
      H.jour.push(new Date(hT).toISOString().slice(0, 10));
      H.t.push(hT);
    }
  }
  // humidité (et température) manquante sur une heure : moyenne de la grandeur (les modèles en ont besoin)
  for (const H of Object.values(heures)) {
    H.hok = H.h.map(Number.isFinite);   // humidité réellement mesurée sur l'heure (comparaison : effet de l'humidité)
    H.Tok = H.T.map(Number.isFinite);   // température réellement mesurée (CO2 : decalage_t / decalage_th seulement si assez d'heures)
    const hs = H.h.filter(Number.isFinite), hm = hs.length ? moyenne(hs) : 50;
    H.h = H.h.map(v => (Number.isFinite(v) ? v : hm));
    const Ts = H.T.filter(Number.isFinite), Tm = Ts.length ? moyenne(Ts) : 20;
    H.T = H.T.map(v => (Number.isFinite(v) ? v : Tm));
  }
  return { quarts, heures, episodes };
}

// ---------- capteur figé ----------
// Un capteur dont la valeur ne bouge plus (câble débranché, capteur en préchauffage, valeur par défaut renvoyée par la carte)
// n'a rien à dire de l'air : le comparer à la station donnait un décalage de +36 ppm au CO2, appliqué ensuite à toutes les mesures.
// Une heure est « figée » quand elle appartient à une suite d'au moins HEURES_FIGE heures consécutives dont la valeur du
// capteur ne varie que de AMPLITUDE_FIGE au plus, alors que la station varie d'au moins VARIATION_REF_FIGE sur la même suite
// (sinon c'est peut-être l'air qui est stable). d : heures appariées ; renvoie le même objet SANS ces heures, avec
// d.exclues = { heures, valeur, debut, fin } (propriété non tableau, ignorée par les calculs) quand il y en avait.
export const HEURES_FIGE = 8, AMPLITUDE_FIGE = { co2: 4 }, VARIATION_REF_FIGE = { co2: 15 };
export function ecarterCapteurFige(d, champ = "co2") {
  const amp = AMPLITUDE_FIGE[champ], varRef = VARIATION_REF_FIGE[champ];
  const n = d && d.x ? d.x.length : 0;
  if (!amp || n < HEURES_FIGE) return d;
  const fige = new Array(n).fill(false);
  for (let i = 0; i < n;) {
    let j = i, lo = d.x[i], hi = d.x[i];
    while (j + 1 < n && d.t[j + 1] - d.t[j] === HEURE_MS && Math.max(hi, d.x[j + 1]) - Math.min(lo, d.x[j + 1]) <= amp) {
      lo = Math.min(lo, d.x[j + 1]); hi = Math.max(hi, d.x[j + 1]); j++;
    }
    const ref = d.y.slice(i, j + 1);
    if (j - i + 1 >= HEURES_FIGE && Math.max(...ref) - Math.min(...ref) >= varRef) { for (let k = i; k <= j; k++) fige[k] = true; i = j + 1; }
    else i++;
  }
  const nbFige = fige.filter(Boolean).length;
  if (!nbFige) return d;
  const garde = fige.map((f, i) => (f ? -1 : i)).filter(i => i >= 0);
  const sortie = sousEnsemble(d, garde);
  const valeurs = d.x.filter((_, i) => fige[i]);
  const ts = d.t.filter((_, i) => fige[i]);
  sortie.exclues = {
    raison: "fige", heures: nbFige, valeur: arrondi(mediane(valeurs), 0),
    debut: new Date(Math.min(...ts)).toISOString(), fin: new Date(Math.max(...ts) + HEURE_MS).toISOString(),
  };
  return sortie;
}

// ---------- comparaison des modèles (voir 9.) ----------
const coefCompact = c => Object.fromEntries(Object.entries(c).filter(([k, v]) => k !== "modele" && Number.isFinite(v)).map(([k, v]) => [k, Number(v.toPrecision(6))]));

// d : heures appariées d'une grandeur (apparier) ; bilan : son calibrage (calibrerGrandeur), pour savoir quel modèle
// le site applique. Renvoie null s'il n'y a pas assez d'heures pour une validation croisée.
export function comparerModeles(champ, d, bilan) {
  const co2 = champ === "co2";
  const seuil = SEUILS_INCERTITUDE[champ];
  const heures = d.y.length, jours = new Set(d.jour).size;
  if (heures < HEURES_MIN) return null;
  const blocs = tranches(d);
  if (new Set(blocs).size < BLOCS_MIN) return null;
  const dec = co2 ? 0 : 1;
  const r = v => arrondi(v, dec);
  const retenu = bilan && bilan.applique ? bilan.modele : null;
  const sortie = {
    heures, jours,
    validation: typeof blocs[0] === "string" ? "jour" : `${BLOC_COURT_H} h`,
    retenu, poids: retenu ? bilan.poids : null,
    // pourquoi rien n'est appliqué, et les heures écartées (capteur figé) : le Récap'air en fait ses phrases
    ...(!retenu && bilan && bilan.refus ? { refus: bilan.refus } : {}),
    ...(bilan && Number.isFinite(bilan.gain_pct) ? { gain_pct: bilan.gain_pct } : {}),
    ...(d.exclues ? { exclues: d.exclues } : {}),
    serie: {
      t0: new Date(d.t[0]).toISOString(),
      t: d.t.map(t => Math.round((t - d.t[0]) / HEURE_MS)),   // heures depuis t0
      y: d.y.map(r), x: d.x.map(r),
      ...(co2 ? {} : {
        h: d.h.map((v, i) => (d.hok && !d.hok[i] ? null : arrondi(v, 0))),
        f: d.f.map(v => (Number.isFinite(v) ? arrondi(v, 3) : null)),
      }),
    },
    modeles: { brut: indicateurs(d.x, d.y, seuil) },
  };
  for (const m of co2 ? modelesCO2Disponibles(d) : MODELES_COMPARES.pm) {
    const pred = validationCroisee(m, d, blocs);
    const coef = ajusterModele(m, d);
    if (!pred || !coef || !pred.every(Number.isFinite)) continue;
    sortie.modeles[m] = { ...indicateurs(pred, d.y, seuil), coef: coefCompact(coef), pred: pred.map(r),
      ...(co2 && MODELES_CO2_TEMOINS.has(m) ? { temoin: true } : {}) };   // comparé, jamais appliqué (voir 2.)
  }
  const base = retenu && sortie.modeles[retenu] ? retenu : (co2 ? "decalage" : "lineaire");

  // Duel du modèle enrichi (taille des particules), sur les seules heures qui ont les classes : même validation pour
  // le modèle enrichi, le modèle de base et la mesure brute.
  if (!co2) {
    const idx = d.y.map((_, i) => i).filter(i => Number.isFinite(d.f && d.f[i]));
    if (idx.length >= HEURES_MIN) {
      const s = sousEnsemble(d, idx), bl = tranches(s);
      if (new Set(bl).size >= BLOCS_MIN) {
        const pe = validationCroisee("enrichi", s, bl), pb = validationCroisee(base, s, bl);
        if (pe && pb && pe.every(Number.isFinite) && pb.every(Number.isFinite)) {
          sortie.enrichi = {
            heures: idx.length, jours: new Set(s.jour).size, base, idx,
            applique: !!(bilan && bilan.experimental && bilan.experimental.applique),
            brut: indicateurs(s.x, s.y, seuil), simple: indicateurs(pb, s.y, seuil), enrichi: indicateurs(pe, s.y, seuil),
            pred: pe.map(r),
          };
        }
      }
    }
  }

  // Apprentissage jour après jour : chaque jour prédit par le modèle de base appris sur les jours d'AVANT seulement.
  const listeJours = [...new Set(d.jour)].sort();
  sortie.apprentissage = [];
  for (let k = 1; k < listeJours.length; k++) {
    const avant = d.jour.map((j, i) => (j < listeJours[k] ? i : -1)).filter(i => i >= 0);
    const ce = d.jour.map((j, i) => (j === listeJours[k] ? i : -1)).filter(i => i >= 0);
    if (avant.length < HEURES_MIN || ce.length < 6) continue;
    const coef = ajusterModele(base, sousEnsemble(d, avant));
    if (!coef) continue;
    const test = sousEnsemble(d, ce);
    const p = test.x.map((x, i) => predire(coef, x, test.h[i], undefined, test.T && test.T[i], test.t[i]));
    const rb = rmse(test.x, test.y), rm = rmse(p, test.y);
    sortie.apprentissage.push({ jour: listeJours[k], jours_appris: k, heures: ce.length, modele: base,
      rmse_brut: arrondi(rb, 2), rmse_modele: arrondi(rm, 2), gain_pct: rb > 0 ? arrondi(100 * (1 - rm / rb), 0) : null });
  }

  // Évolution de la correction : pour chaque jour, le modèle de base appris sur TOUT ce qui précède (jusqu'à la fin de ce
  // jour) = la correction telle qu'elle aurait été calculée ce soir-là. On la donne en écart (µg/m³ ou ppm) pour trois
  // valeurs brutes fixes (bas / médiane / haut des mesures) et à l'humidité médiane : une courbe plate = correction
  // stable, une courbe qui bouge = correction encore en train de se chercher. (Correction COMPLÈTE du modèle : la part
  // appliquée w, connue seulement pour le calibrage du jour, n'y est pas mélangée.)
  {
    const xr = [0.1, 0.5, 0.9].map(q => quantile(d.x.filter(Number.isFinite), q));
    const hv = co2 ? [] : d.h.filter(Number.isFinite);
    const hr = hv.length ? mediane(hv) : undefined;
    const dd = co2 ? 1 : 2;
    sortie.evolution = { x_ref: xr.map(v => arrondi(v, dd)), h_ref: hr === undefined ? null : arrondi(hr, 0), jours: [] };
    for (let k = 0; k < listeJours.length; k++) {
      const jusque = d.jour.map((j, i) => (j <= listeJours[k] ? i : -1)).filter(i => i >= 0);
      if (jusque.length < HEURES_MIN) continue;
      const coef = ajusterModele(base, sousEnsemble(d, jusque));
      if (!coef) continue;
      const corr = xr.map(x => arrondi(predire(coef, x, hr) - x, dd));
      if (corr.some(v => v === null)) continue;
      sortie.evolution.jours.push({ jour: listeJours[k], heures: jusque.length, corr });
    }
    if (sortie.evolution.jours.length < 2) delete sortie.evolution;
    else sortie.evolution.modele = base;
  }
  return sortie;
}

// Décalage d'horloge entre capteur et station : corrélation des PM2.5 au quart d'heure pour des décalages de
// −60 à +60 min. Diagnostic seulement (0 attendu) : un meilleur décalage non nul signalerait un problème d'horodatage.
export function diagnosticDecalage(quarts, champ = "pm25") {
  const x = new Map(), y = new Map();
  quarts.forEach(q => { if (q.x[champ] !== undefined) { x.set(q.t, q.x[champ]); y.set(q.t, q.y[champ]); } });
  const res = {};
  let meilleur = null;
  for (let L = -4; L <= 4; L++) {
    const a = [], b = [];
    for (const [t, v] of x) { const w = y.get(t + L * QUART_MS); if (w !== undefined) { a.push(v); b.push(w); } }
    if (a.length < 24) continue;
    const r = indicateurs(a, b).r;
    res[L * 15] = r;
    if (r !== null && (!meilleur || r > meilleur.r)) meilleur = { minutes: L * 15, r };
  }
  return { meilleur_min: meilleur ? meilleur.minutes : null, correlation: res };
}

// Blocs compacts envoyés à la carte (par le relais) : seulement les grandeurs dont la correction est appliquée.
// Ordre des tableaux = celui que la carte sait lire : [b (ordonnée), a (pente), c, k, h0] et [b, a] pour le CO2.
//  - « carte » : lisible par TOUS les programmes de la carte (5 nombres par particule, 2 pour le CO2). Un modèle étendu
//    (7 nombres) y est remplacé par son repli à 5 nombres (repli_carte), ou absent s'il n'y en a pas. Un programme
//    d'avant la version 2612131015 refuse en effet TOUT le calibrage dès qu'un tableau a 7 nombres (« illisible ou hors
//    bornes, ignoré »), et un relais d'avant ce changement ne lit que ce bloc.
//  - « etendu » : le calibrage complet (7 nombres pour un modèle étendu ; 10 pour un CO2 à terme température/humidité,
//    qu'aucun modèle appliqué ne produit plus : decalage_t et decalage_th
//    ne sont que des témoins de la comparaison) ; null quand il est identique à « carte ». Le relais ne le remet qu'aux
//    cartes qui savent le lire (voir calibragePourCarte dans relais/src/index.js).
// v : empreinte des coefficients sur 31 bits (change seulement quand ils changent ; entier positif que la carte lit sans
// perte), 0 = aucune correction. Chaque bloc a la sienne.
function empreinte(bloc) {
  const texte = JSON.stringify(bloc);
  if (texte === "{}") return 0;
  let v = 0x811c9dc5;                                    // empreinte FNV-1a 32 bits
  for (let i = 0; i < texte.length; i++) { v ^= texte.charCodeAt(i); v = Math.imul(v, 0x01000193) >>> 0; }
  return (v >>> 1) || 1;
}
export function blocsCarte(mesures, date) {
  const compatible = {}, etendu = {};
  for (const champ of CHAMPS_PM) {
    const m = mesures[champ];
    if (!m || !m.applique) continue;
    if (m.q || m.dh) {
      etendu[champ] = [m.b, m.a, m.c, m.k, m.h0, m.q || 0, m.dh || 0];
      const r = m.repli_carte;
      if (r) compatible[champ] = [r.b, r.a, r.c, r.k, r.h0];
    } else compatible[champ] = etendu[champ] = [m.b, m.a, m.c, m.k, m.h0];
  }
  const k = mesures.co2;
  if (k && k.applique) {
    if ((k.c || k.e) && k.plage) etendu.co2 = [k.b, k.a, k.c || 0, k.h0, k.e || 0, k.T0, k.plage.h[0], k.plage.h[1], k.plage.T[0], k.plage.T[1]];
    else compatible.co2 = etendu.co2 = [k.b, k.a];
  }
  const carte = { v: empreinte(compatible), d: date, ...compatible };
  const vEtendu = empreinte(etendu);
  return { carte, etendu: vEtendu === carte.v ? null : { v: vEtendu, d: date, ...etendu } };
}
// Bloc complet seul (tests, comparaison) : le calibrage tel que le site l'applique.
export function blocCarte(mesures, date) {
  const { carte, etendu } = blocsCarte(mesures, date);
  return etendu || carte;
}
