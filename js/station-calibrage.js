/* js/station-calibrage.js : Station de référence et calibrage : correction, incertitude, modèle expérimental, R².
   Script classique (pas un module) : il partage la portée globale avec les autres fichiers de js/, chargés dans l'ordre
   indiqué par les <script> de index.html. Ne pas changer cet ordre. */
// =====================================================================
// Station de référence et calibrage
// =====================================================================
// 1. COMPARAISON : l'interrupteur « Station Longchamp (AtmoSud) » superpose au graphe, en pointillés de la couleur de
//    chaque mesure, les mesures officielles de la station où le capteur est installé (API ouverte d'AtmoSud, sans clé,
//    licence ODbL : la source est citée sous le graphe). Quart d'heure jusqu'à 7 jours affichés, heure au-delà.
//    Les valeurs récentes sont « non encore validées » (pré-validation automatique) : AtmoSud peut les corriger ensuite.
// 2. CALIBRAGE : calibration.json est recalculé toutes les heures pendant une colocalisation (chaque nuit sinon, et à
//    chaque publication : .github/scripts/calibrer.mjs) à partir des heures où capteur et station mesuraient côte à
//    côte. Correction PROGRESSIVE : seule une part (poids) de la correction est appliquée tant qu'elle reste incertaine ;
//    les coefficients publiés l'incluent déjà. Une grandeur n'est corrigée que si la correction a fait ses preuves
//    (« applique » : erreur réduite d'au moins 10 % sur des heures non utilisées pour l'ajuster).
//    La correction est appliquée à la lecture des points (lirePoints, versMesures) : cartes, verdict, graphes et export
//    la voient tous. Le serveur garde les mesures BRUTES : un meilleur calibrage s'applique aussi à tout l'historique.
//    Interrupteur « Mesures corrigées » pour revenir aux mesures brutes (choix mémorisé).
const STATION_REF = { id: "FR03043", nom: "Marseille-Longchamp" };
const API_REF = "https://api.atmosud.org/observations/stations/mesures";
const URL_REF_STATION = "https://www.atmosud.org/";
const CODES_REF = { "68": "pm1", "39": "pm25", "24": "pm10", "17": "co2" };   // codes ISO des polluants
const REF_QUART_MAX_MS = 7 * 86400000 + 3600000;   // au-delà : moyennes horaires de la station (réponse 4 fois plus légère)
const REF_RECOMPLET_MS = 3600000;                // une fois par heure : toute la période est redemandée (AtmoSud publie parfois tard ou par morceaux)
const REF_FRAICHEUR_MS = 5 * 60000;                // la station publie au quart d'heure, avec 15 à 30 min de retard
// Nouvel essai après une panne d'AtmoSud (réponse trop lente ou absente) : rapide au début, car l'API est surtout
// capricieuse par à-coups, puis espacé (2 min) ; la page se redessine toute seule à chaque essai.
const REF_REESSAIS_MS = [5000, 15000, 40000];
const REF_REESSAI_MS = 2 * 60000;
const refReessai = n => REF_REESSAIS_MS[n - 1] || REF_REESSAI_MS;
const CALIBRAGE_FRAICHEUR_MS = 3600000;            // calibration.json est recalculé toutes les heures pendant une colocalisation
let refActive = lireMemoire("station-ref") === true;
let r2Visible = lireMemoire("station-r2") !== false;   // R² capteur / station : affiché par défaut, masquable par le bouton
let refDonnees = null;     // { debut, fin, res, quand, series: { pm25: [{ t, v }] }, derniere }
let refEnCours = null;     // requête en cours (une seule à la fois)
let refEchec = null;       // { quand, message, n } : dernière erreur et nombre d'échecs de suite (délai du nouvel essai : refReessai(n))
let refMinuterie = 0;      // redessin programmé pour le prochain essai
let refsAffichees = null;  // courbes de la station du dernier dessin (null : aucune valeur sur la période affichée)
let calibrage = null;      // contenu de calibration.json
let calibrageQuand = 0;
let correctionVoulue = lireMemoire("correction-mesures") !== false;

// Périodes où le capteur était installé à côté de la station (calibration.json, champ colocation.periodes, tiré de
// calibration/colocation.json). Hors de ces périodes (le capteur était ailleurs, ou éteint), comparer ses mesures à celles
// de la station n'a aucun sens : la courbe de la station, l'écart en % et la référence des jauges n'y sont pas affichés.
// null : périodes inconnues (calibration.json pas encore reçu ou ancien) : aucune restriction.
let colocCache = { cal: undefined, liste: null };
function periodesColoc() {
  if (colocCache.cal !== calibrage) colocCache = { cal: calibrage, liste: periodesColocation(calibrage) };
  return colocCache.liste;
}
const enColoc = t => enColocationAvec(periodesColoc(), t);

// ---------- correction des mesures ----------
// Même formule que le script de calibrage (predire) et que la carte (corrigerPM / corrigerCO2) :
//   PM  : y = a·x_sec + b + c·(h − h0), x_sec = x / (1 + k·aw/(1 − aw)), aw = h/100 (humidité interne du NextPM)
//   CO2 : y = a·x + b   (a = pente, b = ordonnée à l'origine)
// force : ignore l'interrupteur « Mesures corrigées » (les jauges montrent toujours la valeur corrigée, voir lirePoints).
// La formule vit dans js/logique/correction.mjs (module ES, testé) ; ces fonctions lui passent l'état courant de la page.
const etatCorrection = () => ({ calibrage, correctionVoulue });
const coefCorrection = (champ, p, force) => coefCorrectionAvec(etatCorrection(), champ, p, force);
const corrigerMesure = (champ, x, p, force) => corrigerMesureAvec(etatCorrection(), champ, x, p, force);
const calibrageApplique = () => !!(calibrage && calibrage.mesures
  && Object.values(calibrage.mesures).some(m => m && (m.applique || (m.experimental && m.experimental.applique))));
const correctionAppliquee = () => !!(correctionVoulue && calibrageApplique());

// ---------- incertitude de la mesure corrigée (GUM) ----------
// Même formule que le script de calibrage (incertitudeComposee) :
//   u_c² = gᵀ·Σ·g + s_res² + (u_ref,rel · y)²,  g = ∂y/∂(a, b, c) = (x_sec, 1, h − h0),  U = k·u_c (k = 2)
// Σ = covariance de (a, b, c) estimée par bootstrap des jours ; s_res = erreur validée ; u_ref = station de référence (hypothèse).
// Renvoie null si le calibrage n'est pas appliqué à cette grandeur, n'a pas d'incertitude publiée, ou si le modèle
// expérimental (non couvert par ce budget) la remplace.
const incertitudeDisponible = champ => incertitudeDisponibleAvec(etatCorrection(), champ);
const incertitudeMesure = (champ, xb, h) => incertitudeMesureAvec(etatCorrection(), champ, xb, h);

// ---------- Modèle expérimental (calibrage enrichi par les classes de taille du NextPM) ----------
// Le script de calibrage (calibrage-calcul.mjs, « 8. ») ajuste aussi, à chaque recalcul, un modèle qui tient compte de
// la taille des particules : y = ax + b + c·(h − h0) + d·x·(f − f0) + e·(T − T0), f = part des particules < 1 µm
// (classes x_n… de la carte, une mesure par minute : chaque mesure prend la part de la plus proche, à 2 min au plus),
// T = température du NextPM. Interrupteur « Modèle expérimental » : un trait pointillé par mesure montre ce que donnerait
// ce modèle si on lui faisait confiance. Sur la colocalisation, chaque tranche (jour, ou 4 h au début) est prédite avec
// les coefficients ajustés SANS elle : une vraie prédiction, qui montre les progrès du modèle jour après jour. Ailleurs :
// les coefficients complets. Quand le modèle a fait ses preuves (« applique »), il devient la correction des mesures
// qui ont des classes (les autres gardent la correction simple). La carte garde la correction simple.
let modeleExpVoulu = lireMemoire("modele-exp") === true;
const CHAMPS_CLASSES = ["x_n03_05", "x_n05_1", "x_n1_25", "x_n25_5", "x_n5_10"];
const CLASSES_PROCHE_MS = 2 * 60000;
const nombreOuNaN = v => (v === null || v === undefined || v === "" ? NaN : Number(v));
// Part des particules de moins de 1 µm (en nombre), d'après les 5 classes de taille du point ; NaN sans classes.
function partFines(p) {
  const c = CHAMPS_CLASSES.map(k => nombreOuNaN(p[k]));
  if (!c.every(v => Number.isFinite(v) && v >= 0)) return NaN;
  const total = c.reduce((s, v) => s + v, 0);
  return total > 0 ? (c[0] + c[1]) / total : NaN;
}
// Ce que le modèle enrichi utilise : particules BRUTES (avant correction), humidité et température du NextPM, part de fines.
function donneesBrutes(p) {
  const b = {};
  CHAMPS_PIC.forEach(k => { if (plausible(k, p[k])) b[k] = Number(p[k]); });
  if (plausible("co2", p.co2)) b.co2 = Number(p.co2);   // CO₂ brut : seulement pour la jauge (repère « brut »)
  // N : les 5 classes de taille (particules par litre), seulement sur la mesure qui les porte (une sur six) : pour l'export CSV
  const N = CHAMPS_CLASSES.map(k => nombreOuNaN(p[k]));
  return { b, h: nombreOuNaN(p.x_hum_pm), T: nombreOuNaN(p.x_temp_pm), f: partFines(p), N: N.every(v => Number.isFinite(v) && v >= 0) ? N : null };
}
// Une mesure sur six porte les classes : les autres prennent la part de fines de la plus proche (2 min au plus).
function completerClasses(lus) {
  const avec = [];
  lus.forEach((l, i) => { if (Number.isFinite(l.f)) avec.push(i); });
  if (!avec.length) return;
  let j = 0;
  lus.forEach(l => {
    if (Number.isFinite(l.f)) return;
    while (j + 1 < avec.length && lus[avec[j + 1]].t <= l.t) j++;
    let meilleur = null;
    [avec[j], avec[j + 1]].forEach(k => {
      if (k === undefined) return;
      const ecart = Math.abs(lus[k].t - l.t);
      if (ecart <= CLASSES_PROCHE_MS && (!meilleur || ecart < meilleur.ecart)) meilleur = { ecart, f: lus[k].f };
    });
    if (meilleur) l.f = meilleur.f;
  });
}
// Même formule que le script de calibrage (predireEnrichiBrut) : une variable absente prend sa valeur de référence, et
// chaque variable est ramenée dans la plage vue à l'apprentissage (c.plage, absente des anciens fichiers). Sans cela, un modèle
// appris sur quelques heures sortait des valeurs négatives dès que l'humidité ou la température changeait : ramenées à 0.
// corrigerEnrichiBrut : valeur AVANT le plancher.
function corrigerEnrichiBrut(c, x, h, f, T) {
  const dans = (v, ref, p) => { const w = Number.isFinite(v) ? v : ref; return (p && p.length === 2) ? Math.min(p[1], Math.max(p[0], w)) : w; };
  const pl = c.plage || {};
  const hh = dans(h, c.h0, pl.h), ff = dans(f, c.f0, pl.f), TT = dans(T, c.T0, pl.T);
  return c.a * x + c.b + c.c * (hh - c.h0) + c.d * x * (ff - c.f0) + c.e * (TT - c.T0);
}
// Plancher relatif : à faible concentration (air très propre), la droite ajustée sur des valeurs plus élevées passe sous zéro
// (ordonnée à l'origine b < 0) : le modèle donnait 0, ou aucun point. La valeur corrigée ne descend donc plus sous cette
// part de la mesure brute (à garder identique dans calibrage-calcul.mjs, PLANCHER_ENRICHI).
const PLANCHER_ENRICHI = 0.2;
const corrigerEnrichi = (c, x, h, f, T) => Math.max(PLANCHER_ENRICHI * x, corrigerEnrichiBrut(c, x, h, f, T));
const coefsEnrichiOk = c => !!c && ["a", "b", "c", "d", "e", "h0", "f0", "T0"].every(k => estNombre(c[k]));   // (plage et fiable sont facultatifs)
function experimentalDe(champ, p) {
  if (!calibrage || !calibrage.mesures) return null;
  const m = calibrage.mesures[champ];
  if (!m || !m.experimental || !coefsEnrichiOk(m.experimental.coef)) return null;
  if (calibrage.capteur && p && p.d && String(p.d).replace(/[^0-9a-f]/gi, "").toUpperCase() !== calibrage.capteur) return null;
  return m.experimental;
}
// Modèle enrichi APPLIQUÉ (il a fait ses preuves) : il remplace la correction simple des mesures qui ont des classes.
function appliquerEnrichi(lus) {
  CHAMPS_PIC.forEach(k => {
    for (const l of lus) {
      if (l.b[k] === undefined || !Number.isFinite(l.f)) continue;
      const x = experimentalDe(k, l);
      if (!x || !x.applique || !coefsEnrichiOk(x.applique_coef)) return;
      const valeur = corrigerEnrichi(x.applique_coef, l.b[k], l.h, l.f, l.T);
      if (correctionVoulue) l.v[k] = valeur;
      if (l.vc) l.vc[k] = valeur;   // (l'export n'a pas de vc)
    }
  });
}
// Coefficients du trait expérimental à l'instant t : ceux ajustés sans la tranche qui contient t, sinon les complets.
function coefExperimental(x, t) {
  if (!x._tranches) {
    Object.defineProperty(x, "_tranches", { value: (x.par_tranche || [])
      .map(c => ({ debut: Date.parse(c.debut), fin: Date.parse(c.fin), c }))
      .filter(c => Number.isFinite(c.debut) && Number.isFinite(c.fin) && coefsEnrichiOk(c.c)) });
  }
  const tr = x._tranches.find(c => t >= c.debut && t < c.fin);
  if (tr) return tr.c.fiable === false ? null : tr.c;   // null : modèle sans cette tranche trop peu fiable (trop peu d'heures, hors bornes)
  return x.coef;
}
// Prédictions du trait expérimental (l.e), seulement pour les mesures qui ont des classes (sinon rien n'est montré)
function predireExperimental(lus) {
  for (const l of lus) {
    l.e = {};
    if (!Number.isFinite(l.f)) continue;
    CHAMPS_PIC.forEach(k => {
      const x = l.b[k] !== undefined ? experimentalDe(k, l) : null;
      if (!x) return;
      const coef = coefExperimental(x, l.t);
      if (!coef) return;   // trou dans la courbe plutôt qu'un faux 0
      const y = corrigerEnrichiBrut(coef, l.b[k], l.h, l.f, l.T);
      if (Number.isFinite(y)) l.e[k] = Math.max(PLANCHER_ENRICHI * l.b[k], y);   // faible concentration : repli proche de la mesure brute, jamais 0
    });
  }
}
const experimentalDisponible = () => !!(calibrage && calibrage.mesures && CHAMPS_PIC.some(k => experimentalDe(k, null)));
function majOptionExp() {
  const visible = experimentalDisponible();
  document.querySelectorAll('[data-option="exp"]').forEach(o => { o.hidden = !visible; });
  synchroniserBascules();
}
// Ligne d'état du modèle expérimental (PM2.5, ou la première taille disponible) et sa courbe d'apprentissage
function texteExperimental() {
  const champ = ["pm25", "pm10", "pm1"].find(k => experimentalDe(k, null));
  if (!champ) return null;
  const x = experimentalDe(champ, null), nom = nomChamp(champ);
  const morceaux = [trad("exp.etat", { nom, j: x.jours, h: x.heures })];
  if (estNombre(x.gain_brut_pct)) {
    morceaux.push(trad(x.gain_brut_pct >= 0 ? "exp.gain_brut" : "exp.perte_brut", { g: Math.abs(x.gain_brut_pct) }));
    if (estNombre(x.gain_actuel_pct)) morceaux.push(trad(x.gain_actuel_pct >= 0 ? "exp.gain_actuel" : "exp.perte_actuel", { g: Math.abs(x.gain_actuel_pct) }));
  }
  morceaux.push(x.applique ? trad("exp.applique") : trad("exp.non_applique", { raison: x.raison || "" }));
  const sep = I18N.langue() === "ja" ? "" : " ";
  const apprentissage = (x.apprentissage || []).slice(-6)
    .filter(a => estNombre(a.gain_brut_pct))
    .map(a => trad("exp.jour", { date: I18N.date(Date.parse(a.jour + "T12:00:00Z"), { day: "numeric", month: "short" }),
                                  g: (a.gain_brut_pct >= 0 ? "−" : "+") + Math.abs(a.gain_brut_pct) }));
  const liste = apprentissage.join(I18N.langue() === "ja" ? "、" : ", ");
  return { texte: morceaux.join(sep), apprentissage: apprentissage.length ? trad("exp.apprentissage", { nom, liste }) : "" };
}

// Écart moyen relatif entre le capteur (valeur de chaque mesure, l => nombre) et la station, sur la période affichée :
// Σ|capteur − station| / Σ station, par intervalle de la station (quart d'heure ou heure), pics locaux exclus.
// R² (carré du coefficient de corrélation) entre les mesures du capteur et celles de la station, quart d'heure appariés.
// Même appariement que ecartStation. null si moins de 4 quarts d'heure ou aucune variation.
function r2Station(lus, d, champ, valeur) {
  const pts = d && d.series && d.series[champ];
  if (!pts || !pts.length) return null;
  const cases = new Map();
  for (const l of lus) {
    if (estPic(l, champ) || !enColoc(l.t)) continue;
    const v = valeur(l);
    if (!estNombre(v)) continue;
    const k = Math.floor(l.t / d.res) * d.res;
    const c = cases.get(k) || { s: 0, n: 0 };
    c.s += v; c.n++;
    cases.set(k, c);
  }
  const xs = [], ys = [];
  for (const p of pts) {
    const c = cases.get(p.t);
    if (!c || c.n < 3) continue;
    xs.push(c.s / c.n); ys.push(p.v);
  }
  const n = xs.length;
  if (n < 4) return null;
  const mx = xs.reduce((a, b) => a + b, 0) / n, my = ys.reduce((a, b) => a + b, 0) / n;
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) {
    sxy += (xs[i] - mx) * (ys[i] - my); sxx += (xs[i] - mx) ** 2; syy += (ys[i] - my) ** 2;
  }
  return sxx > 0 && syy > 0 ? (sxy * sxy) / (sxx * syy) : null;
}

function ecartStation(lus, d, champ, valeur) {
  const pts = d && d.series && d.series[champ];
  if (!pts || !pts.length) return null;
  const cases = new Map();
  for (const l of lus) {
    if (estPic(l, champ) || !enColoc(l.t)) continue;
    const v = valeur(l);
    if (!estNombre(v)) continue;
    const k = Math.floor(l.t / d.res) * d.res;
    const c = cases.get(k) || { s: 0, n: 0 };
    c.s += v; c.n++;
    cases.set(k, c);
  }
  let ecart = 0, somme = 0, n = 0;
  for (const p of pts) {
    const c = cases.get(p.t);
    if (!c || c.n < 3) continue;
    ecart += Math.abs(c.s / c.n - p.v); somme += p.v; n++;
  }
  return n >= 4 && somme > 0 ? 100 * ecart / somme : null;
}

// Relit les mesures déjà reçues (sans requête) : après un changement de calibrage ou de l'interrupteur.
function relireMesures() {
  if (!pointsBruts || !cache || pointsBruts.periode !== cache.periode) return;
  const r = lirePoints(pointsBruts.points, cache.periode, Date.now(), pointsBruts.freq);
  if (!r) return;
  cache = Object.assign({}, cache, { lus: r.lus, stats: statistiques(r.lus, "vc"), rejouees: r.rejouees, sansAge: r.sansAge });
  afficherTout();
}

async function chargerCalibrage() {
  if (Date.now() - calibrageQuand < CALIBRAGE_FRAICHEUR_MS) return;
  calibrageQuand = Date.now();
  let lu = null;
  try {
    const rep = await fetch("calibration.json", { cache: "no-cache" });
    if (rep.ok) lu = await rep.json();
  } catch (e) { /* pas encore publié, ou hors ligne : mesures brutes */ }
  try {
    const avant = JSON.stringify(calibrage && calibrage.mesures);
    calibrage = (lu && lu.format === 1 && lu.forme === "y = ax + b") ? lu : null;   // a = pente, b = ordonnée (ancienne forme : ignorée)
    majOptionCorrection();
    majOptionExp();
    if (JSON.stringify(calibrage && calibrage.mesures) !== avant) relireMesures();
    else if (cache) afficherTout();   // les périodes de colocation ont pu changer : interrupteur et écarts des jauges
    else ecrireEtatRef();
  } finally {
    PRE.calibrage = true;   // étape « calibrage » du préchargement (voir ETAPES_CHARGEMENT)
    chargerEvolution();     // courbe d'évolution de la correction (sans attendre, sans bruit)
  }
}

// ---------- Évolution de la correction, sous le graphe 03 ----------
// Données : comparaison.json, mesures[champ].evolution = { x_ref: [bas, médiane, haut] (valeurs brutes de référence),
// h_ref, jours: [{ jour, heures, corr: [3 écarts] }] } : ce que le calibrage ajoutait à ces trois valeurs brutes, jour après jour.
let evolutionDonnees = null, evolutionChamp = null;
async function chargerEvolution() {
  try {
    const rep = await fetch("comparaison.json", { cache: "no-cache" });
    evolutionDonnees = rep.ok ? await rep.json() : null;
  } catch (e) { evolutionDonnees = null; }
  ecrireEvolutionCorrection();
}

// Graduations « rondes » (1, 2, 5 × 10^n) couvrant [mini, maxi] : 3 à 6 repères lisibles sur l'axe vertical.
function graduationsEvolution(mini, maxi) {
  const brut = (maxi - mini) / 6, p = Math.pow(10, Math.floor(Math.log10(brut)));
  const pas = [1, 2, 5, 10].map(m => m * p).find(v => v >= brut) || 10 * p;
  const reperes = [];
  for (let v = Math.ceil(mini / pas) * pas; v <= maxi + pas * 1e-6; v += pas) reperes.push(Math.abs(v) < pas * 1e-6 ? 0 : v);
  return reperes;
}

// Stabilité : sur les derniers jours (5 au plus), de combien chaque courbe a-t-elle bougé ? Sous la tolérance = stable.
const FENETRE_STABLE = 5;
function stabiliteEvolution(jours, champ) {
  if (jours.length < 3) return null;
  const fin = jours.slice(-FENETRE_STABLE);
  const amplitude = Math.max(...[0, 1, 2].map(i => {
    const v = fin.map(j => j.corr[i]);
    return Math.max(...v) - Math.min(...v);
  }));
  const grandeur = Math.max(...fin.flatMap(j => j.corr.map(Math.abs)));
  const tolerance = Math.max(CHAMPS[champ].decimales === 0 ? 8 : 0.3, grandeur * 0.15);
  return { stable: amplitude <= tolerance, amplitude, tolerance, jours: fin.length };
}

const FORMAT_JOUR_COURT = { day: "numeric", month: "short" };
const FORMAT_JOUR_LONG = { weekday: "long", day: "numeric", month: "long" };

function ecrireEvolutionCorrection() {
  const zone = document.getElementById("evol-correction");
  if (!zone) return;
  const mesures = evolutionDonnees && evolutionDonnees.mesures;
  const champs = ["pm1", "pm25", "pm10", "co2"].filter(c => mesures && mesures[c] && mesures[c].evolution
    && Array.isArray(mesures[c].evolution.jours) && mesures[c].evolution.jours.length >= 2);
  zone.replaceChildren();
  zone.hidden = !champs.length;
  majDetailCorrection();
  if (!champs.length) return;
  if (!champs.includes(evolutionChamp)) evolutionChamp = champs.includes("pm25") ? "pm25" : champs[0];

  const champ = evolutionChamp, ev = mesures[champ].evolution, info = CHAMPS[champ];
  const dec = info.decimales === 0 ? 0 : 1, u = info.unite;
  const signe = v => (v > 0 ? "+" : v < 0 ? "−" : "±") + nb(Math.abs(v), dec);
  const jours = ev.jours.map(j => ({ t: Date.parse(j.jour + "T12:00:00Z"), corr: j.corr }));
  const COURBES = ["bas", "median", "haut"];
  // Chaque courbe est nommée par la valeur brute du capteur à laquelle elle s'applique (ex. « 17,5 µg/m³ »)
  const brutes = COURBES.map((c, i) => nb(ev.x_ref[i], dec) + " " + u);
  const noms = COURBES.map((c, i) => trad("evol.capteur", { v: nb(ev.x_ref[i], dec), u }));
  const traits = ["2 4", "", "7 3"], largeurs = [2, 3, 2], opacites = [0.65, 1, 0.65];

  // En-tête : question simple + choix de la grandeur
  const tete = el("div", "evol-tete");
  const titres = el("div", "evol-titres");
  titres.append(el("p", "evol-titre", trad("evol.titre")), el("p", "evol-sous-titre", trad("evol.sous_titre")));
  tete.append(titres);
  if (champs.length > 1) {
    const choix = el("div", "evol-choix");
    choix.setAttribute("role", "group");
    choix.setAttribute("aria-label", trad("evol.choix"));
    champs.forEach(c => {
      const b = el("button", "", nomChamp(c));
      b.type = "button";
      b.setAttribute("aria-pressed", String(c === champ));
      b.addEventListener("click", () => { evolutionChamp = c; ecrireEvolutionCorrection(); });
      choix.append(b);
    });
    tete.append(choix);
  }
  zone.append(tete, el("p", "evol-aide", trad("evol.aide", { champ: nomChamp(champ) })));

  // Verdict en une phrase : la correction est-elle stable ?
  const stab = stabiliteEvolution(jours, champ);
  const verdict = el("p", "evol-verdict " + (stab ? (stab.stable ? "stable" : "mouvement") : "recul"));
  verdict.append(el("strong", "", trad(stab ? (stab.stable ? "evol.stable_titre" : "evol.mouvement_titre") : "evol.recul_titre")));
  verdict.append(" " + (stab
    ? trad(stab.stable ? "evol.stable" : "evol.mouvement", { n: stab.jours, v: nb(stab.amplitude, dec), tol: nb(stab.tolerance, dec), u })
    : trad("evol.recul")));
  zone.append(verdict);

  // Légende / lecture : une carte par courbe (nom, valeur du capteur, valeur corrigée). Suit le jour visé sur le graphique.
  const cartes = el("div", "evol-cartes");
  cartes.setAttribute("aria-live", "polite");
  const titreJour = el("p", "evol-jour");
  const fiches = COURBES.map((c, i) => {
    const f = el("div", "evol-carte");
    const nom = el("p", "evol-carte-nom");
    const echantillon = el("i", "evol-echantillon");
    nom.append(echantillon, el("span", "", noms[i]));
    echantillon.style.borderTopStyle = i === 1 ? "solid" : "dashed";
    echantillon.style.borderTopWidth = largeurs[i] + "px";
    echantillon.style.opacity = opacites[i];
    echantillon.style.borderTopColor = info.couleur;
    const ligne = el("p", "evol-carte-ligne", trad("evol.niv_" + c));
    const valeur = el("p", "evol-carte-valeur");
    f.append(nom, ligne, valeur);
    return { f, ligne, valeur };
  });
  const remplirCartes = j => {
    titreJour.textContent = trad("evol.jour", { date: I18N.date(j.t, FORMAT_JOUR_LONG) });
    fiches.forEach((fi, i) => {
      const brute = ev.x_ref[i], c = j.corr[i];
      fi.valeur.replaceChildren(
        trad("evol.corrige") + " ", el("b", "", nb(brute + c, dec) + " " + u + " "),
        el("span", "evol-delta " + (c > 0 ? "plus" : c < 0 ? "moins" : "nul"), "(" + signe(c) + ")"));
      fi.f.title = trad("evol.niv_" + COURBES[i]) + ". " + trad(c > 0 ? "evol.sens_plus" : c < 0 ? "evol.sens_moins" : "evol.sens_nul");
    });
  };
  cartes.append(...fiches.map(fi => fi.f));

  // Dessin (SVG fait main : pas besoin de Chart.js)
  // Largeur du dessin = largeur réelle de la zone (texte à taille constante, ni étiré sur grand écran ni écrasé sur mobile)
  const L = Math.max(300, Math.min(860, Math.round(zone.clientWidth || 480)));
  largeurEvolution = zone.clientWidth;
  const H = L < 520 ? 250 : 290, g = 50, d = 82, hau = 14, bas = 30;   // marges gauche / droite / haut / bas
  const NS = "http://www.w3.org/2000/svg";
  const n = (tag, attrs, texte) => { const e = document.createElementNS(NS, tag); Object.entries(attrs || {}).forEach(([k, v]) => e.setAttribute(k, v)); if (texte !== undefined) e.textContent = texte; return e; };
  const tous = jours.flatMap(j => j.corr).concat(0);
  let mini = Math.min(...tous), maxi = Math.max(...tous);
  const marge = (maxi - mini) * 0.14 || 1;
  mini -= marge; maxi += marge;
  const reperes = graduationsEvolution(mini, maxi);
  mini = Math.min(mini, reperes[0]); maxi = Math.max(maxi, reperes[reperes.length - 1]);
  const t0 = jours[0].t, t1 = jours[jours.length - 1].t;
  const X = t => g + (t1 > t0 ? (t - t0) / (t1 - t0) : 0.5) * (L - g - d);
  const Y = v => hau + (1 - (v - mini) / (maxi - mini)) * (H - hau - bas);
  const y0 = Y(0);

  const svg = n("svg", { class: "evol-svg", viewBox: `0 0 ${L} ${H}`, role: "img", tabindex: "0",
    "aria-label": trad("evol.titre") + " : " + nomChamp(champ) + ". " + trad("evol.aria_clavier") });
  // Fonds : au-dessus de 0 (le calibrage ajoute) et sous 0 (le calibrage retire)
  svg.append(n("rect", { class: "evol-zone plus", x: g, y: hau, width: L - g - d, height: Math.max(0, y0 - hau) }));
  svg.append(n("rect", { class: "evol-zone moins", x: g, y: y0, width: L - g - d, height: Math.max(0, H - bas - y0) }));
  reperes.forEach(v => {
    if (v === 0) return;
    svg.append(n("line", { class: "evol-grille", x1: g, x2: L - d, y1: Y(v), y2: Y(v) }));
    svg.append(n("text", { x: g - 6, y: Y(v) + 4, "text-anchor": "end" }, (v > 0 ? "+" : "−") + nb(Math.abs(v))));
  });
  svg.append(n("line", { class: "evol-zero", x1: g, x2: L - d, y1: y0, y2: y0 }));
  svg.append(n("text", { class: "evol-zero-texte", x: g - 6, y: y0 + 4, "text-anchor": "end" }, "0"));
  // Annotations : ce que veut dire « au-dessus » et « sous » zéro
  if (y0 - hau > 26) svg.append(n("text", { class: "evol-sens plus", x: g + 6, y: hau + 13 }, "▲ " + trad("evol.sens_haut")));
  if (H - bas - y0 > 26) svg.append(n("text", { class: "evol-sens moins", x: g + 6, y: H - bas - 7 }, "▼ " + trad("evol.sens_bas")));
  // Titre de l'axe vertical
  svg.append(n("text", { class: "evol-axe", transform: `translate(11 ${(hau + H - bas) / 2}) rotate(-90)`, "text-anchor": "middle" }, trad("evol.axe", { u })));
  // Axe du temps : 3 à 5 dates réparties selon la largeur
  const nbDates = Math.min(L < 420 ? 3 : L < 600 ? 4 : 5, jours.length), vues = new Set();
  for (let k = 0; k < nbDates; k++) {
    const j = jours[Math.round(k * (jours.length - 1) / Math.max(1, nbDates - 1))];
    if (vues.has(j.t)) continue;
    vues.add(j.t);
    const x = X(j.t);
    svg.append(n("line", { class: "evol-repere", x1: x, x2: x, y1: H - bas, y2: H - bas + 4 }));
    svg.append(n("text", { x, y: H - bas + 16, "text-anchor": k === 0 && nbDates > 1 ? "start" : k === nbDates - 1 && nbDates > 1 ? "end" : "middle" }, I18N.date(j.t, FORMAT_JOUR_COURT)));
  }
  // Bande entre la courbe basse et la courbe haute, puis les trois courbes
  const haut = jours.map(j => `${X(j.t).toFixed(1)},${Y(j.corr[2]).toFixed(1)}`);
  const bass = jours.map(j => `${X(j.t).toFixed(1)},${Y(j.corr[0]).toFixed(1)}`).reverse();
  svg.append(n("polygon", { points: haut.concat(bass).join(" "), fill: info.couleur, opacity: 0.1 }));
  [0, 1, 2].forEach(i => {
    const points = jours.map(j => `${X(j.t).toFixed(1)},${Y(j.corr[i]).toFixed(1)}`).join(" ");
    const trait = n("polyline", { points, fill: "none", stroke: info.couleur, "stroke-width": largeurs[i], "stroke-linejoin": "round", "stroke-linecap": "round", opacity: opacites[i] });
    if (traits[i]) trait.setAttribute("stroke-dasharray", traits[i]);
    svg.append(trait);
  });
  // Étiquettes au bout des courbes (écartées l'une de l'autre si elles se touchent)
  const dernier = jours[jours.length - 1];
  const ys = [0, 1, 2].map(i => Y(dernier.corr[i]));
  const etiq = ys.slice(), ecart = 13;
  for (let i = 1; i < 3; i++) if (etiq[i - 1] - etiq[i] < ecart) etiq[i] = etiq[i - 1] - ecart;
  [0, 1, 2].forEach(i => {
    svg.append(n("circle", { cx: X(dernier.t), cy: ys[i], r: 3.5, fill: info.couleur, opacity: opacites[i] }));
    svg.append(n("text", { class: "evol-fin", x: X(dernier.t) + 8, y: etiq[i] + 4 }, brutes[i]));
  });
  // Curseur et points du jour visé
  const curseur = n("line", { class: "evol-curseur", y1: hau, y2: H - bas, visibility: "hidden" });
  const pastilles = [0, 1, 2].map(() => n("circle", { r: 4.5, fill: "var(--fond)", stroke: info.couleur, "stroke-width": 2, visibility: "hidden" }));
  svg.append(curseur, ...pastilles);

  const cadre = el("div", "evol-cadre");
  const info_bulle = el("div", "evol-bulle");
  info_bulle.hidden = true;
  info_bulle.setAttribute("aria-hidden", "true");
  cadre.append(svg, info_bulle);
  zone.append(titreJour, cartes, cadre);

  let courant = jours.length - 1;
  const montrer = (k, avecBulle) => {
    courant = k;
    const j = jours[k];
    curseur.setAttribute("x1", X(j.t)); curseur.setAttribute("x2", X(j.t));
    curseur.setAttribute("visibility", avecBulle ? "visible" : "hidden");
    pastilles.forEach((p, i) => { p.setAttribute("cx", X(j.t)); p.setAttribute("cy", Y(j.corr[i])); p.setAttribute("visibility", avecBulle ? "visible" : "hidden"); });
    remplirCartes(j);
    if (!avecBulle) { info_bulle.hidden = true; return; }
    info_bulle.replaceChildren(el("p", "evol-bulle-date", I18N.date(j.t, FORMAT_JOUR_LONG)));
    [2, 1, 0].forEach(i => {
      const l = el("p", "evol-bulle-ligne");
      const pt = el("i", "evol-echantillon");
      pt.style.borderTopColor = info.couleur; pt.style.borderTopStyle = i === 1 ? "solid" : "dashed"; pt.style.borderTopWidth = largeurs[i] + "px";
      l.append(pt, el("span", "", brutes[i] + " : "), el("b", "", signe(j.corr[i]) + " " + u));
      info_bulle.append(l);
    });
    info_bulle.hidden = false;
    // Position : près du curseur, côté gauche ou droit selon la place restante
    const r = svg.getBoundingClientRect(), echelle = r.width / L;
    const x = X(j.t) * echelle, w = info_bulle.offsetWidth;
    info_bulle.style.left = Math.max(0, Math.min(r.width - w, x + (x + w + 14 > r.width ? -w - 12 : 12))) + "px";
    info_bulle.style.top = Math.max(0, (hau + 4) * echelle) + "px";
  };
  const viser = e => {
    const r = svg.getBoundingClientRect();
    if (!r.width) return;
    const x = (e.clientX - r.left) / r.width * L;
    let k = 0, ecartMin = Infinity;
    jours.forEach((j, i) => { const dx = Math.abs(X(j.t) - x); if (dx < ecartMin) { ecartMin = dx; k = i; } });
    montrer(k, true);
  };
  const repos = () => montrer(jours.length - 1, false);
  svg.addEventListener("pointermove", viser);
  svg.addEventListener("pointerdown", viser);
  svg.addEventListener("pointerleave", repos);
  svg.addEventListener("blur", repos);
  svg.addEventListener("keydown", e => {
    const pas = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : e.key === "Home" ? -jours.length : e.key === "End" ? jours.length : 0;
    if (!pas) { if (e.key === "Escape") repos(); return; }
    e.preventDefault();
    montrer(Math.max(0, Math.min(jours.length - 1, courant + pas)), true);
  });
  repos();

  // Comment lire ce graphique, en trois phrases simples
  const lire = el("ul", "evol-lire");
  [["plus", "evol.lire_plus"], ["moins", "evol.lire_moins"], ["stable", "evol.lire_stable"]].forEach(([k, cle]) => {
    const li = el("li", "");
    li.append(el("i", "evol-puce " + k), el("span", "", trad(cle)));
    lire.append(li);
  });
  zone.append(lire);

  const h = ev.h_ref !== null && ev.h_ref !== undefined && champ !== "co2";
  zone.append(el("p", "evol-note", h ? trad("evol.note_h", { h: nb(ev.h_ref, 0) }) : trad("evol.note")));
}

// Le dessin suit la largeur de la zone : on le refait si elle change nettement (rotation du téléphone, fenêtre
// redimensionnée, chapitre qui devient visible alors que le dessin a été fait quand il était encore caché).
let largeurEvolution = 0;
(function () {
  const zone = document.getElementById("evol-correction");
  if (!zone || typeof ResizeObserver !== "function") return;
  let attente = 0;
  new ResizeObserver(() => {
    const l = zone.clientWidth;
    if (!l || zone.hidden || Math.abs(l - largeurEvolution) < 40) return;
    clearTimeout(attente);
    attente = setTimeout(ecrireEvolutionCorrection, 150);
  }).observe(zone);
})();

function majOptionCorrection() {
  const visible = !!(calibrage && calibrage.mesures && Object.values(calibrage.mesures).some(m => m && m.applique));
  document.querySelectorAll('[data-option="correction"]').forEach(o => { o.hidden = !visible; });
  synchroniserBascules();
}

// ---------- Interrupteurs communs aux jauges (02) et au graphe (03) ----------
// Chaque interrupteur existe en deux exemplaires (en tête des jauges et sous le titre du graphe) : repérés par
// data-bascule, ils partagent le même état, et changer l'un met l'autre à jour.
const BASCULES = {
  station: { lire: () => refActive, ecrire: v => { refActive = v; ecrireMemoire("station-ref", v); },
             appliquer: () => { if (cache) afficherTout(); else ecrireEtatRef(); } },
  correction: { lire: () => correctionVoulue, ecrire: v => { correctionVoulue = v; ecrireMemoire("correction-mesures", v); },
                appliquer: () => { relireMesures(); ecrireEtatRef(); } },
  exp: { lire: () => modeleExpVoulu, ecrire: v => { modeleExpVoulu = v; ecrireMemoire("modele-exp", v); },
         appliquer: () => { if (cache) afficherTout(); else ecrireEtatRef(); } },
};
function synchroniserBascules() {
  document.querySelectorAll("input[data-bascule]").forEach(c => { c.checked = !!BASCULES[c.dataset.bascule].lire(); });
}

// Position de la page : la page ne doit pas bouger quand on active ou coupe une option (on veut voir la différence).
// On repère l'interrupteur cliqué, et après chaque changement de mise en page (redessin immédiat, puis données de la
// station ou du modèle qui arrivent plus tard) on remet la page pour qu'il reste exactement où il était à l'écran. Le
// défilement ancré du navigateur est coupé pendant ce temps, pour qu'un seul mécanisme corrige. Toute action de la
// personne (molette, toucher, clavier) abandonne la correction.
let ancrePage = null;
function lacherAncre() {
  ancrePage = null;
  document.documentElement.style.overflowAnchor = "";
}
function reajusterAncre() {
  if (!ancrePage) return;
  if (Date.now() > ancrePage.fin || !ancrePage.el.isConnected) { lacherAncre(); return; }
  const ecart = ancrePage.el.getBoundingClientRect().top - ancrePage.haut;
  if (Math.abs(ecart) < 0.5) return;
  const y = window.scrollY + ecart;
  try { window.scrollTo({ top: y, behavior: "instant" }); } catch (e) { window.scrollTo(0, y); }
}
function figerPosition(element, action) {
  ancrePage = { el: element, haut: element.getBoundingClientRect().top, fin: Date.now() + 8000 };
  document.documentElement.style.overflowAnchor = "none";
  action();
  reajusterAncre();
  requestAnimationFrame(() => { reajusterAncre(); requestAnimationFrame(reajusterAncre); });
}
["wheel", "touchstart", "keydown", "pointerdown"].forEach(ev => window.addEventListener(ev, e => {
  if (ancrePage && !(e.target && e.target.closest && e.target.closest("[data-bascule], label.option"))) lacherAncre();
}, { passive: true }));
if (typeof ResizeObserver === "function") new ResizeObserver(reajusterAncre).observe(document.documentElement);

// ---------- mesures de la station ----------
const isoRef = t => new Date(t).toISOString().replace(/\.\d{3}Z$/, "+00:00");

// Délai maximal d'une requête : sans lui, une réponse qui ne venait jamais (réseau, serveur d'AtmoSud) laissait la
// requête « en cours » pour toujours, et la station n'était plus jamais rechargée jusqu'au rechargement de la page.
// Une année d'heures demande ~50 s à l'API (35 000 valeurs) : délai plus long au-delà de 30 jours. Même sur quelques
// heures, l'API met parfois plus de 30 s à répondre aux heures de pointe : 60 s avant d'abandonner (puis nouvel essai).
const refDelai = (debut, fin) => (fin - debut > 30 * 86400000 ? 120000 : 60000);
async function chargerRef(debut, fin, res) {
  const depart = Math.floor(debut / res) * res - res;
  const params = new URLSearchParams({
    station_id: STATION_REF.id, polluant_id: Object.keys(CODES_REF).join(","), format: "json",
    temporalite: res === 900000 ? "quart-horaire" : "horaire",
    date_debut: isoRef(depart), date_fin: isoRef(fin),
  });
  const arret = typeof AbortController === "function" ? new AbortController() : null;
  const minuterie = arret ? setTimeout(() => arret.abort(), refDelai(debut, fin)) : 0;
  let rep, json;
  try {
    rep = await fetch(API_REF + "?" + params, { cache: "no-cache", signal: arret ? arret.signal : undefined });
    if (!rep.ok) throw new Error("AtmoSud : HTTP " + rep.status);
    json = await rep.json();
  } catch (e) {
    throw new Error(e && e.name === "AbortError" ? "AtmoSud : pas de réponse" : (e && e.message) || "AtmoSud");
  } finally {
    clearTimeout(minuterie);
  }
  const series = {};
  let derniere = 0;
  (json.mesures || []).forEach(m => {
    const champ = CODES_REF[m.polluant_id];
    // L'API d'AtmoSud date chaque moyenne par la FIN de sa période (malgré le nom « date_debut ») : la moyenne horaire
    // « 20:00 » est celle des quarts d'heure datés 19:15 à 20:00. t = début de l'intervalle, comme les cases du capteur.
    // Sans ce décalage, la station semblait en retard d'un intervalle sur le capteur (jusqu'à +100 % d'écart en montée de pic).
    const t = Date.parse(m.date_debut) - res;
    if (!champ || m.valeur === null || m.valeur === undefined || !Number.isFinite(t) || /invalid/i.test(m.validation || "")) return;
    const v = Number(m.valeur);
    if (!plausible(champ, v)) return;
    (series[champ] = series[champ] || []).push({ t, v });
    if (t > derniere) derniere = t;
  });
  Object.values(series).forEach(s => s.sort((a, b) => a.t - b.t));
  return { debut, fin, res, quand: Date.now(), series, derniere, depart };
}

// Rafraîchissement : seules les dernières heures sont redemandées et raccordées aux données déjà reçues.
function fusionnerRef(ancien, neuf, debut) {
  const series = {};
  let derniere = 0;
  new Set([...Object.keys(ancien.series), ...Object.keys(neuf.series)]).forEach(champ => {
    // par instant : une valeur reçue de nouveau remplace l'ancienne (l'API renvoie parfois un peu avant date_debut,
    // et une valeur « non encore validée » peut avoir changé)
    const parT = new Map();
    (ancien.series[champ] || []).forEach(p => { if (p.t >= debut - ancien.res) parT.set(p.t, p); });
    (neuf.series[champ] || []).forEach(p => parT.set(p.t, p));
    const s = Array.from(parT.values()).sort((x, y) => x.t - y.t);
    if (s.length) { series[champ] = s; derniere = Math.max(derniere, s[s.length - 1].t); }
  });
  return { debut: Math.max(ancien.debut, debut - ancien.res), fin: neuf.fin, res: neuf.res, quand: neuf.quand, series, derniere, depart: ancien.depart };
}

// Données de la station pour [debut, fin] : celles en mémoire si elles couvrent la plage et sont fraîches, sinon une
// requête est lancée (le graphe est redessiné à son arrivée) et on renvoie ce qu'on a (ou null).
function donneesRef(debut, fin) {
  const res = fin - debut > REF_QUART_MAX_MS ? 3600000 : 900000;
  const d = refDonnees;
  const couvre = d && d.res === res && d.debut <= debut + 60000 && d.fin >= Math.min(fin, d.quand) - 60000;
  const frais = d && Date.now() - d.quand < REF_FRAICHEUR_MS;
  const complet = d && Date.now() - (d.complet || d.quand) < REF_RECOMPLET_MS;   // trous comblés depuis moins d'une heure
  if (couvre && frais && complet) return d;
  if (!refEnCours && !(refEchec && Date.now() - refEchec.quand < refReessai(refEchec.n))) {
    // données qui couvrent déjà la période mais un peu anciennes : on ne redemande que les 2 derniers intervalles
    // (et ce qui a suivi), raccordés au reste
    const depuis = couvre && complet && d.derniere ? Math.max(debut, d.derniere - 2 * res) : null;
    refEnCours = chargerRef(depuis || debut, fin, res)
      .then(r => { refDonnees = depuis ? Object.assign(fusionnerRef(d, r, debut), { complet: d.complet }) : Object.assign(r, { complet: Date.now() }); refEchec = null; })
      .catch(e => { refEchec = { quand: Date.now(), message: e.message, n: (refEchec ? refEchec.n : 0) + 1 }; })
      .finally(() => {
        refEnCours = null;
        if (refActive && cache) afficherTout(); else ecrireEtatRef();
        fermerChargement();   // étape « station » du préchargement
        // après un échec : le dessin est refait au moment du nouvel essai (sinon il attendrait l'actualisation suivante)
        if (refEchec) {
          clearTimeout(refMinuterie);
          refMinuterie = setTimeout(() => { if (refActive && cache && !document.hidden) afficherTout(); }, refReessai(refEchec.n) + 100);
        }
      });
    ecrireEtatRef();
  }
  return couvre ? d : null;   // anciennes données qui couvrent encore la plage : affichées en attendant
}

// Valeurs de la station alignées sur les cases du graphe (serie, pas pasMs) : { pm25: [v ou null…] } ou null.
// Case plus large que la résolution de la station : moyenne des valeurs qui commencent dans la case.
// Case plus fine (ex. pas de 1 min) : interpolation entre les milieux des intervalles de la station voisins.
function serieRef(serie, pasMs, periode) {
  if (!serie.length) return null;
  const { debut, fin } = bornesPeriode(periode, Date.now());
  const d = donneesRef(debut, fin);
  if (!d) return null;
  const res = d.res, sortie = {};
  Object.keys(d.series).forEach(champ => {
    const pts = d.series[champ];
    if (!pts.length) return;
    const vals = new Array(serie.length).fill(null);
    let j = 0, utile = false;
    for (let i = 0; i < serie.length; i++) {
      const a = serie[i].t, b = i + 1 < serie.length ? serie[i + 1].t : a + pasMs;
      if (!enColoc(a + (b - a) / 2)) continue;   // capteur pas encore (ou plus) à côté de la station : pas de comparaison
      if (pasMs >= res) {
        while (j < pts.length && pts[j].t < a) j++;
        let s = 0, n = 0;
        for (let k = j; k < pts.length && pts[k].t < b; k++) { s += pts[k].v; n++; }
        if (n) { vals[i] = s / n; utile = true; }
      } else {
        const m = a + (b - a) / 2;
        while (j + 1 < pts.length && pts[j + 1].t + res / 2 <= m) j++;
        const p0 = pts[j], p1 = pts[j + 1], c0 = p0.t + res / 2;
        if (c0 <= m && p1 && p1.t - p0.t <= res * 1.01) vals[i] = p0.v + (p1.v - p0.v) * (m - c0) / res;
        else if (m >= p0.t && m < p0.t + res) vals[i] = p0.v;   // bord : valeur de l'intervalle qui contient la case
        if (vals[i] !== null) utile = true;
      }
    }
    if (utile) sortie[champ] = vals;
  });
  return Object.keys(sortie).length ? sortie : null;
}

// Lignes d'état sous les interrupteurs : source de la courbe de référence, puis état du calibrage.
// Détail de la correction (ligne du calibrage + évolution jour après jour) : affiché d'office pendant la colocation,
// replié sinon ; le bouton le montre ou le cache, et le choix de la personne l'emporte ensuite.
let detailCorrectionVoulu = null;   // null : défaut selon la colocation ; true / false : choix manuel
function majDetailCorrection() {
  const bouton = document.getElementById("detail-correction");
  const bloc = document.getElementById("detail-correction-bloc");
  if (!bouton || !bloc) return;
  const evol = document.getElementById("evol-correction");
  const calEtat = document.getElementById("cal-etat");
  const existe = !!((calEtat && calEtat.textContent) || (evol && !evol.hidden));
  bouton.hidden = !existe;
  const ouvert = detailCorrectionVoulu === null ? !!periodesColoc() && enColoc(Date.now()) : detailCorrectionVoulu;
  bloc.classList.toggle("replie", !ouvert);
  bouton.setAttribute("aria-expanded", String(ouvert));
  bouton.textContent = trad(ouvert ? "detail.masquer" : "detail.afficher");
}
document.getElementById("detail-correction")?.addEventListener("click", () => {
  const b = document.getElementById("detail-correction");
  detailCorrectionVoulu = b.getAttribute("aria-expanded") !== "true";
  majDetailCorrection();
});

function ecrireEtatRef() {
  const ligneRef = document.getElementById("ref-etat");
  if (ligneRef) {
    ligneRef.replaceChildren();
    ligneRef.classList.remove("erreur");
    if (refActive) {
      if (refEchec && !refDonnees) {
        ligneRef.classList.add("erreur");
        ligneRef.textContent = trad("ref.erreur", { nom: STATION_REF.nom });
      } else if (refEchec && refDonnees) {
        // panne passagère : la dernière courbe reçue reste affichée, avec l'heure de sa réception
        ligneRef.classList.add("erreur");
        ligneRef.textContent = trad("ref.perimees", { nom: STATION_REF.nom, heure: I18N.date(refDonnees.quand, { hour: "2-digit", minute: "2-digit" }) });
      } else if (!refDonnees) {
        ligneRef.textContent = trad("ref.chargement", { nom: STATION_REF.nom });
      } else {
        const lien = el("a", "", "AtmoSud");
        lien.href = URL_REF_STATION;
        lien.target = "_blank";
        lien.rel = "noopener";
        const sep = I18N.langue() === "ja" ? "" : " ";   // le japonais s'écrit sans espace entre les phrases
        const morceaux = trad("ref.source", { nom: STATION_REF.nom, id: STATION_REF.id, source: "§" }).split("§");
        ligneRef.append(el("span", "trait"), morceaux[0], lien, morceaux[1] || "");
        if (refDonnees.derniere) {
          const fin = refDonnees.derniere + refDonnees.res;
          ligneRef.append(sep + trad("ref.derniere", { heure: I18N.date(fin, { hour: "2-digit", minute: "2-digit" }) }));
        }
        // Période affichée qui déborde de la colocalisation : on dit pourquoi la courbe de la station s'arrête (ou manque).
        const colocs = periodesColoc();
        const vue = cache && colocs ? bornesPeriode(cache.periode, Date.now()) : null;
        const debutColoc = colocs ? Math.min(...colocs.map(p => p.debut)) : 0, finColoc = colocs ? Math.max(...colocs.map(p => p.fin)) : Infinity;
        const horsColoc = !!vue && !colocs.some(p => vue.debut < p.fin && vue.fin > p.debut);
        if (cache && !refsAffichees && !horsColoc) ligneRef.append(sep + trad("ref.vide"));
        if (vue && (vue.debut < debutColoc || vue.fin > finColoc || horsColoc)) {
          const quand = t => I18N.date(t, { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
          ligneRef.append(sep + (Number.isFinite(finColoc) ? trad("ref.coloc_finie", { debut: quand(debutColoc), fin: quand(finColoc) })
            : trad("ref.coloc", { date: quand(debutColoc) })));
        }
        // Écart moyen capteur / station sur la période (valeurs affichées), et celui du modèle expérimental
        if (cache && refsAffichees) {
          const ordre = CHAMPS_PIC.slice().sort((a, b) => ["pm25", "pm10", "pm1"].indexOf(a) - ["pm25", "pm10", "pm1"].indexOf(b));
          const liste = valeur => ordre.map(k => ({ k, e: ecartStation(cache.lus, refDonnees, k, l => valeur(l, k)) }))
            .filter(x => x.e !== null).map(x => nomChamp(x.k) + " " + nb(x.e, 0) + (I18N.langue() === "fr" ? "\u00a0%" : "%"))
            .join(I18N.langue() === "ja" ? "、" : ", ");
          const capteur = liste((l, k) => l.v[k]);
          if (capteur) ligneRef.append(sep + trad("ref.ecart", { liste: capteur }));
          if (modeleExpVoulu && experimentalDisponible() && cache.expLus === cache.lus) {
            const exp = liste((l, k) => (l.e ? l.e[k] : undefined));
            if (exp) ligneRef.append(sep + trad("ref.ecart_exp", { liste: exp }));
          }
          // R² capteur / station par grandeur, avec un bouton pour l'afficher ou le masquer
          const r2 = ordre.map(k => ({ k, r: r2Station(cache.lus, refDonnees, k, l => l.v[k]) })).filter(x => x.r !== null);
          if (r2.length) {
            if (r2Visible) ligneRef.append(sep + trad("ref.r2", { liste: r2.map(x => nomChamp(x.k) + " " + nb(x.r, 2)).join(", ") }));
            const bouton = el("button", "ref-r2", trad(r2Visible ? "ref.r2_masquer" : "ref.r2_montrer"));
            bouton.type = "button";
            bouton.setAttribute("aria-pressed", String(r2Visible));
            bouton.addEventListener("click", () => { r2Visible = !r2Visible; ecrireMemoire("station-r2", r2Visible); ecrireEtatRef(); });
            ligneRef.append(" ", bouton);
          }
        }
      }
    }
  }
  const ligneCal = document.getElementById("cal-etat");
  if (!ligneCal) return;
  ligneCal.textContent = texteCalibrage();
  const ligneExp = document.getElementById("exp-etat");
  if (ligneExp) {
    const t = modeleExpVoulu ? texteExperimental() : null;
    ligneExp.hidden = !t;
    ligneExp.replaceChildren();
    if (t) {
      ligneExp.append(t.texte);
      if (t.apprentissage) ligneExp.append(el("span", "exp-apprentissage", t.apprentissage));
    }
  }
  majDetailCorrection();
}

function texteCalibrage() {
  if (!calibrage) return "";
  if (calibrage.indisponible) return trad("calib.indispo");
  const m = calibrage.mesures || {};
  const ordre = ["pm25", "pm10", "pm1", "co2"].filter(k => m[k]);
  const appliques = ordre.filter(k => m[k].applique);
  const date = calibrage.calcule_le
    ? I18N.date(Date.parse(calibrage.calcule_le), { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" }) : "";
  const heures = Math.max(0, ...ordre.map(k => m[k].heures || 0));
  const station = (calibrage.station && calibrage.station.nom) || STATION_REF.nom;
  if (!appliques.length) {
    const seuils = calibrage.methode || {};
    if (ordre.some(k => m[k].etat !== "insuffisant")) return trad("calib.sans_gain", { h: heures, station, date });
    return trad("calib.collecte", { h: heures, min: seuils.heures_min || 12, station });
  }
  // correction progressive : sa part appliquée est rappelée tant qu'elle n'est pas complète
  const gains = appliques.map(k => (estNombre(m[k].poids) && m[k].poids < 0.995)
    ? trad("calib.gain_partiel", { nom: nomChamp(k), g: m[k].gain_pct, p: Math.round(100 * m[k].poids) })
    : trad("calib.gain", { nom: nomChamp(k), g: m[k].gain_pct })).join(I18N.langue() === "ja" ? "、" : ", ");
  const etat = appliques.every(k => m[k].etat === "valide") ? trad("calib.valide") : trad("calib.provisoire");
  const cle = correctionVoulue ? "calib.actif" : "calib.coupe";
  const partiel = appliques.some(k => estNombre(m[k].poids) && m[k].poids < 0.995);
  return trad(cle, { etat, date, h: heures, station, gains })
    + (partiel ? (I18N.langue() === "ja" ? "" : " ") + trad("calib.progressive") : "");
}

function initStationRef() {
  document.querySelectorAll("input[data-bascule]").forEach(c => {
    c.addEventListener("change", () => {
      const b = BASCULES[c.dataset.bascule];
      figerPosition(c.closest("label") || c, () => { b.ecrire(c.checked); synchroniserBascules(); b.appliquer(); });
    });
  });
  synchroniserBascules();
  const casePics = document.getElementById("masquer-pics");
  if (casePics) {
    casePics.checked = masquerPics;
    casePics.addEventListener("change", () => {
      masquerPics = casePics.checked;
      ecrireMemoire("masquer-pics", masquerPics);
      if (cache) afficherTout();
    });
  }
  majOptionCorrection();
  majOptionExp();
  chargerCalibrage();
}

// refs (facultatif) : courbes de la station de référence, alignées sur serie : { pm25: [valeur ou null…] } (serieRef)
// exps (facultatif) : courbes du modèle expérimental, même format
// bruts (facultatif) : mesures brutes du capteur, même format ; seulement quand le graphe montre les mesures corrigées (colonne « Capteur brut » du cadre de lecture)
function dessiner(idCanvas, serie, champs, animer, refs, exps, bruts) {
  if (typeof Chart === "undefined") { detruireGraphe(idCanvas); viderPuces(idCanvas); return 0; }
  // seulement les champs réellement mesurés
  const utiles = champs.filter(c => serie.some(r => r.p && estNombre(r.p[c])));
  if (utiles.length === 0) { detruireGraphe(idCanvas); viderPuces(idCanvas); return 0; }
  construirePuces(idCanvas, utiles);
  const seul = utiles.length === 1;
  const etroit = window.innerWidth < 560;

  const longues = serie.map(r => I18N.date(r.t, OPT_DATE_LONGUE));
  const courtes = serie.map(r => I18N.date(r.t, OPT_DATE_COURTE));

  // Cases qui contiennent un pic local (particules seulement) : grisées, en tirets (voir « Pics locaux »)
  const pics = serie.some(r => r.pic) ? serie.map(r => !!r.pic) : null;
  const dense = serie.length > POINTS_DENSE;
  const jeux = utiles.map(c => {
    const couleur = CHAMPS[c].couleur;
    const avecPics = pics && CHAMPS_PIC.includes(c);
    const data = serie.map(r => (r.p && estNombre(r.p[c])) ? r.p[c] : null);
    const jeu = {
      label: nomChamp(c),
      champ: c,
      unite: CHAMPS[c].unite,
      decimales: CHAMPS[c].decimales,
      data,   // null = trou
      brut: bruts && bruts[c] ? bruts[c] : undefined,   // mesure brute du capteur (lecture seulement : pas de courbe)
      pics: avecPics ? pics : null,
      borderColor: couleur,
      backgroundColor: seul ? (contexte => degrade(contexte.chart, couleur)) : couleur,
      fill: seul ? "start" : false,
      borderWidth: 2.2,
      tension: dense ? 0 : 0.25,   // à cette densité, le lissage ne se voit pas et coûte cher
      // jeu.pics est relu à chaque dessin : la mise à jour automatique le remplace sur le même objet (Chart.js le garde)
      // segment : seulement quand il y a des pics (sinon une fonction appelée pour chaque segment, pour rien)
      segment: avecPics ? {
        borderColor: s => (picEn(jeu, s.p0DataIndex) || picEn(jeu, s.p1DataIndex) ? PIC_GRIS : undefined),
        borderDash: s => (picEn(jeu, s.p0DataIndex) || picEn(jeu, s.p1DataIndex) ? [4, 3] : undefined),
      } : undefined,
      marques: dense ? marquesPoints(data, avecPics ? pics : null, 0, couleur) : null,
      ...(dense ? { pointRadius: 0, pointBackgroundColor: couleur, pointBorderColor: couleur } : {
        pointRadius: contexte => (picEn(jeu, contexte.dataIndex) ? 2.5 : pointIsole(contexte)),
        pointBackgroundColor: contexte => (picEn(jeu, contexte.dataIndex) ? PIC_GRIS : couleur),
        pointBorderColor: contexte => (picEn(jeu, contexte.dataIndex) ? PIC_GRIS : couleur),
      }),
      pointHoverRadius: 5,
      pointHoverBorderColor: "#ffffff",
      pointHoverBorderWidth: 2,
      pointHoverBackgroundColor: couleur,
      yAxisID: CHAMPS[c].axe,
      hidden: !serieVisible(c),   // case décochée
    };
    return jeu;
  });
  // Station de référence : même couleur que la mesure du capteur, en pointillés, sans remplissage. Elle suit la case de
  // sa mesure (décocher PM2.5 cache les deux courbes PM2.5).
  utiles.filter(c => refs && refs[c]).forEach(c => {
    const couleur = CHAMPS[c].couleur;
    jeux.push({
      label: trad("ref.courbe", { nom: nomChamp(c) }),
      champ: c,
      ref: true,
      unite: CHAMPS[c].unite,
      decimales: CHAMPS[c].decimales,
      data: refs[c],
      borderColor: couleur,
      backgroundColor: couleur,
      borderDash: [6, 4],
      fill: false,
      borderWidth: 1.8,
      tension: dense ? 0 : 0.25,
      pointRadius: dense ? 0 : pointIsole,
      marques: dense ? marquesPoints(refs[c], null, 0, couleur) : null,
      pointHoverRadius: 4,
      pointHoverBorderColor: "#ffffff",
      pointHoverBorderWidth: 2,
      pointHoverBackgroundColor: couleur,
      yAxisID: CHAMPS[c].axe,
      hidden: !serieVisible(c),
    });
  });

  // Modèle expérimental : même couleur que la mesure, trait fin ponctué de RONDS CREUX (une vingtaine sur la période).
  // Les ronds se distinguent des tirets de la station comme d'un trait plein, sans dépendre de la couleur.
  utiles.filter(c => exps && exps[c]).forEach(c => {
    const couleur = CHAMPS[c].couleur;
    const perle = Math.max(1, Math.round(exps[c].length / 24));
    jeux.push({
      label: trad("exp.courbe", { nom: nomChamp(c) }),
      champ: c,
      exp: true,
      unite: CHAMPS[c].unite,
      decimales: CHAMPS[c].decimales,
      data: exps[c],
      couleur,
      borderColor: couleur,
      backgroundColor: couleur,
      fill: false,
      borderWidth: 1.6,
      tension: dense ? 0 : 0.25,
      pointStyle: "circle",
      pointRadius: dense ? 0 : (contexte => (contexte.raw != null && contexte.dataIndex % perle === 0 ? 3.2 : pointIsole(contexte))),
      marques: dense ? marquesPoints(exps[c], null, perle, couleur) : null,
      pointBackgroundColor: "#ffffff",
      pointBorderColor: couleur,
      pointBorderWidth: 1.8,
      pointHoverRadius: 5,
      pointHoverBorderColor: "#ffffff",
      pointHoverBorderWidth: 2,
      pointHoverBackgroundColor: couleur,
      yAxisID: CHAMPS[c].axe,
      hidden: !serieVisible(c),
    });
  });

  // Mise à jour automatique (toutes les minutes) : on remplace seulement les données du graphe existant.
  // (Reconstruire les 3 graphes entièrement figerait la page un instant, y compris en plein défilement.)
  const signature = utiles.join(",") + "|" + etroit + "|" + document.getElementById("afficher-seuils").checked + "|" + I18N.langue()
    + "|ref:" + jeux.filter(d => d.ref).map(d => d.champ).join(",") + "|exp:" + jeux.filter(d => d.exp).map(d => d.champ).join(",")
    + "|brut:" + jeux.filter(d => d.brut).map(d => d.champ).join(",");
  const ancien = graphes[idCanvas];
  if (ancien && !animer && ancien.__signature === signature) {
    ancien.__courtes = courtes;
    ancien.__temps = serie.map(r => r.t);
    ancien.data.labels = longues;
    ancien.data.datasets.forEach((d, i) => {
      d.data = jeux[i].data; d.pics = jeux[i].pics || null; d.brut = jeux[i].brut;
      // options qui dépendent des données (ronds à part, segments des pics, lissage selon la densité)
      ["tension", "pointRadius", "pointBackgroundColor", "pointBorderColor", "segment", "marques"].forEach(k => { d[k] = jeux[i][k]; });
    });
    appliquerVue(idCanvas, ancien.__temps, ancien.options.scales, ancien.__zeros);   // le zoom (en temps) suit les nouvelles données
    ancien.update("none");
    majNav(ancien);
    const a = ancien.tooltip ? ancien.tooltip.getActiveElements() : [];
    ancien.__idx = undefined;   // les données ont changé : on réécrit la lecture
    fixerHauteurLecture(ancien);
    ecrireLecture(ancien, a.length ? a[0].index : null);
    return utiles.length;
  }
  detruireGraphe(idCanvas);

  // Un axe vertical par unité (température à gauche, humidité à droite)
  const echelles = {
    x: {
      grid: { display: false },
      border: { color: ENCRE, width: 2 },
      ticks: { autoSkip: true, maxTicksLimit: etroit ? 4 : 7, maxRotation: 0, callback(valeur) { const c = this.chart && this.chart.__courtes; return (c || courtes)[valeur]; } },
    },
  };
  utiles.forEach(c => {
    const axe = CHAMPS[c].axe;
    if (!echelles[axe]) {
      echelles[axe] = {
        display: "auto",   // un axe dont toutes les courbes sont décochées disparaît
        position: axe === "y" ? "left" : "right",
        beginAtZero: false,
        title: { display: !etroit, text: CHAMPS[c].unite, font: { family: POLICE_MONO, size: 11 } },
        border: { display: false },
        ticks: { font: { family: POLICE_MONO, size: 11 } },
        grid: axe === "y" ? { color: "#d9ddd8" } : { drawOnChartArea: false },
      };
    }
    if (CHAMPS[c].zero) echelles[axe].beginAtZero = true;
  });

  // Seuils en pointillés (si la case est cochée)
  const lignes = [];
  if (document.getElementById("afficher-seuils").checked) {
    utiles.forEach(c => {
      const s = SEUILS[c];
      if (!s) return;
      const groupe = s.libelle || nomChamp(c);
      s.tracer.forEach(i => {
        const deja = lignes.find(l => l.groupe === groupe && l.valeur === s.limites[i]);   // PM1 et PM2.5 partagent la même ligne
        if (deja) { deja.champs.push(c); return; }
        lignes.push({ valeur: s.limites[i], couleur: NIVEAUX[i + 1].couleur, groupe, unite: CHAMPS[c].unite, atmo: !!s.atmo,
          axe: CHAMPS[c].axe, champs: [c] });
      });
    });
  }
  const seuils = outilsSeuils(lignes);
  Object.keys(echelles).forEach(axe => { if (axe !== "x") Object.assign(echelles[axe], seuils.axe); });

  const temps = serie.map(r => r.t);
  const zeros = {};
  Object.keys(echelles).forEach(axe => { zeros[axe] = !!echelles[axe].beginAtZero; });
  appliquerVue(idCanvas, temps, echelles, zeros);

  graphes[idCanvas] = new Chart(document.getElementById(idCanvas), {
    type: "line",
    data: { labels: longues, datasets: jeux },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      // « touchmove » : un doigt qui glisse horizontalement sur le graphe parcourt les points un par un.
      // Le défilement vertical de la page reste possible (touch-action: pan-y dans le CSS).
      events: ["mousemove", "mouseout", "click", "touchstart", "touchmove"],
      animation: animer && !dense && serie.length <= POINTS_SANS_ANIMATION ? { duration: 1200, easing: "easeOutQuart" } : false,
      interaction: { mode: "index", intersect: false },
      scales: echelles,
      plugins: {
        legend: { display: false },   // remplacée par les cases à cocher au-dessus du graphe
        // Plus d'info-bulle flottante : elle cachait la courbe. La valeur se lit dans un cadre au-dessus du graphe.
        tooltip: {
          enabled: false,
          external: contexte => {
            const actifs = contexte.chart.tooltip ? contexte.chart.tooltip.getActiveElements() : [];
            ecrireLecture(contexte.chart, actifs.length ? actifs[0].index : null);
          },
        },
      },
    },
    plugins: [seuils.plugin, pluginMarques, pluginCurseur],
  });
  graphes[idCanvas].__signature = signature;
  graphes[idCanvas].__courtes = courtes;
  graphes[idCanvas].__temps = temps;
  graphes[idCanvas].__zeros = zeros;
  graphes[idCanvas].__lecture = lectureDe(document.getElementById(idCanvas));
  fixerHauteurLecture(graphes[idCanvas]);
  ecrireLecture(graphes[idCanvas], null);
  majNav(graphes[idCanvas]);
  return utiles.length;
}
