// Tests du calcul de calibrage (fonctions pures) : node --test tests/calibrage.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { calibrerGrandeur, MODELES_COMPARES, predire } from "../.github/scripts/calibrage-calcul.mjs";

// Générateur pseudo-aléatoire à graine fixe
function alea(g) { let a = g >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

// 8 jours d'heures : la station y suit une masse sèche ; le capteur x gonfle avec l'humidité.
function jeu(verite) {
  const r = alea(7), d = { x: [], y: [], h: [], f: [], T: [], jour: [], t: [] };
  const t0 = Date.parse("2026-12-01T00:00:00Z");
  for (let i = 0; i < 8 * 24; i++) {
    const t = t0 + i * 3600000, hh = i % 24;
    const sec = 6 + 10 * Math.max(0, Math.sin((hh - 6) / 24 * 2 * Math.PI)) + 8 * r();
    const h = 55 + 30 * Math.sin((hh - 3) / 24 * 2 * Math.PI) + 4 * (r() - 0.5);
    const aw = h / 100;
    d.y.push(sec + 0.4 * r());
    d.x.push(verite(sec, aw) + 0.4 * r());
    d.h.push(h); d.f.push(NaN); d.T.push(20); d.jour.push(new Date(t).toISOString().slice(0, 10)); d.t.push(t);
  }
  return d;
}

test("les modèles « masse sèche » sont candidats pour les particules", () => {
  for (const m of ["ratio_sec", "hygro_hr"]) assert.ok(MODELES_COMPARES.pm.includes(m), m);
});

test("humidité qui gonfle la mesure : un modèle à masse sèche est retenu et appliqué", () => {
  const d = jeu((sec, aw) => sec * (1 + 0.3 * aw / (1 - aw)));
  const b = calibrerGrandeur("pm25", d);
  assert.ok(b.candidats.ratio_sec && b.candidats.hygro_hr, "les deux nouveaux candidats sont évalués");
  assert.ok(["ratio_sec", "hygroscopique", "hygro_hr"].includes(b.modele), "modèle retenu : " + b.modele);
  assert.equal(b.poids, 1);
  assert.equal(b.applique, true);
  assert.ok(b.candidats[b.modele].rmse_vc < 0.5 * b.avant.rmse);
});

test("ratio_sec : pas d'ordonnée à l'origine, prédiction cohérente", () => {
  const d = jeu((sec, aw) => sec * (1 + 0.3 * aw / (1 - aw)));
  const b = calibrerGrandeur("pm25", d);
  if (b.modele !== "ratio_sec") return;
  assert.equal(b.b, 0);
  const y = predire({ modele: "ratio_sec", a: b.a, b: 0, c: 0, k: b.k, h0: b.h0 }, 20, 70);
  assert.ok(Number.isFinite(y) && y > 0);
});

import { blocCarte } from "../.github/scripts/calibrage-calcul.mjs";
import { corrigerMesureAvec } from "../js/logique/correction.mjs";
import { readFileSync } from "node:fs";
// Le relais importe des fichiers .html (Cloudflare) : on en extrait seulement la vérification du calibrage.
const srcRelais = readFileSync(new URL("../relais/src/index.js", import.meta.url), "utf8");
const debutCal = srcRelais.indexOf("const BORNES_CAL_PM"), finCal = srcRelais.indexOf("\n}\n", srcRelais.indexOf("export function blocCalibrage")) + 3;
const finPourCarte = srcRelais.indexOf("\n}\n", srcRelais.indexOf("export function calibragePourCarte")) + 3;
const { blocCalibrage, calibragePourCarte } = new Function(srcRelais.slice(debutCal, Math.max(finCal, finPourCarte)).replaceAll("export function", "function") + "\nreturn { blocCalibrage, calibragePourCarte };")();

// Capteur qui s'emballe à forte concentration (courbure) : x_brut = f(sec) avec un terme quadratique
function jeuCourbe() {
  const r = alea(11), d = { x: [], y: [], h: [], f: [], T: [], jour: [], t: [] };
  const t0 = Date.parse("2026-12-01T00:00:00Z");
  for (let i = 0; i < 8 * 24; i++) {
    const t = t0 + i * 3600000, hh = i % 24;
    const y = 4 + 40 * Math.max(0, Math.sin((hh - 5) / 24 * 2 * Math.PI)) ** 2 + 10 * r();   // 4 à 54 µg/m³
    const h = 50 + 20 * Math.sin(hh / 24 * 2 * Math.PI) + 3 * r();
    d.y.push(y); d.x.push(0.6 * y + 0.012 * y * y + 1 + 0.3 * r());   // raccourcit à forte valeur : y = x/0.6… courbe
    d.h.push(h); d.f.push(NaN); d.T.push(20); d.jour.push(new Date(t).toISOString().slice(0, 10)); d.t.push(t);
  }
  return d;
}

test("modèles étendus : candidats évalués, coefficients q/dh publiés et bornés", () => {
  const b = calibrerGrandeur("pm25", jeuCourbe());
  for (const m of ["quadratique", "interaction", "complet"]) assert.ok(b.candidats[m], m + " évalué");
  assert.ok(b.candidats.quadratique.rmse_vc < b.candidats.lineaire.rmse_vc, "la courbure bat la droite sur un capteur courbe");
  if (["quadratique", "interaction", "complet"].includes(b.modele)) {
    assert.ok(Number.isFinite(b.q) && Number.isFinite(b.dh));
    assert.equal(b.incertitude, undefined, "pas de budget d'incertitude pour un modèle étendu");
  }
});

test("blocCarte : 5 nombres sans terme étendu, 7 avec", () => {
  const simple = blocCarte({ pm25: { applique: true, b: 1, a: 0.5, c: 0, k: 0, h0: 50 } }, "2026-12-13");
  assert.equal(simple.pm25.length, 5);
  const etendu = blocCarte({ pm25: { applique: true, b: 1, a: 0.5, c: 0, k: 0, h0: 50, q: 0.002, dh: 0 } }, "2026-12-13");
  assert.deepEqual(etendu.pm25, [1, 0.5, 0, 0, 50, 0.002, 0]);
});

test("relais : accepte 5 ou 7 nombres, refuse une courbure hors bornes", () => {
  const base = { format: 1, carte: { v: 5, d: "2026-12-13" } };
  assert.ok(blocCalibrage({ ...base, carte: { ...base.carte, pm25: [1, 0.5, 0, 0, 50] } }));
  assert.ok(blocCalibrage({ ...base, carte: { ...base.carte, pm25: [1, 0.5, 0, 0, 50, 0.002, 0.001] } }));
  assert.equal(blocCalibrage({ ...base, carte: { ...base.carte, pm25: [1, 0.5, 0, 0, 50, 0.5, 0] } }), null);
  assert.equal(blocCalibrage({ ...base, carte: { ...base.carte, pm25: [1, 0.5, 0, 0, 50, 0.002] } }), null);
});

test("site et script donnent la même valeur corrigée (modèle étendu)", () => {
  const m = { applique: true, modele: "complet", a: 0.55, b: 1, c: -0.05, k: 0.1, h0: 60, q: 0.002, dh: 0.001 };
  const etat = { correctionVoulue: true, calibrage: { mesures: { pm25: m } } };
  for (const [x, h] of [[20, 70], [2, 70], [500, 40]]) {
    const site = corrigerMesureAvec(etat, "pm25", x, { x_hum_pm: h });
    const script = predire({ ...m }, x, h);
    assert.ok(Math.abs(site - script) < 1e-9, `${x} µg/m³ : ${site} contre ${script}`);
  }
  assert.ok(corrigerMesureAvec(etat, "pm25", 1000, { x_hum_pm: 70 }) <= 5000, "plafond 5 × la brute");
});

// ---------- CO2 : modèles candidats (proportionnelle, dérive lente, température / humidité) ----------
import { comparerModeles, choisirParcimonie, PARAMS_CO2, apparier, modelesCO2Disponibles } from "../.github/scripts/calibrage-calcul.mjs";

// 10 jours d'heures : station y (≈ 420-510 ppm), capteur x = f(y, T, h, jours écoulés) ; T = température de la station
function jeuCO2(capteur, { jours = 10, sansT = false } = {}) {
  const r = alea(5), d = { x: [], y: [], h: [], f: [], T: [], jour: [], t: [] };
  const t0 = Date.parse("2026-12-01T00:00:00Z");
  for (let i = 0; i < jours * 24; i++) {
    const t = t0 + i * 3600000, hh = i % 24, j = Math.floor(i / 24);
    const y = 420 + 60 * Math.max(0, Math.sin((hh - 6) / 24 * 2 * Math.PI)) + 25 * r();
    const T = 14 + 6 * Math.sin((hh - 9) / 24 * 2 * Math.PI) + 4 * Math.sin(j * 1.7) + r();
    const h = 60 + 15 * Math.sin((hh - 3) / 24 * 2 * Math.PI) + 5 * r();
    d.y.push(y); d.x.push(capteur(y, T, h, i / 24) + 6 * (r() - 0.5));
    d.h.push(h); d.f.push(NaN); d.T.push(sansT ? 20 : T); d.jour.push(new Date(t).toISOString().slice(0, 10)); d.t.push(t);
  }
  if (sansT) d.Tok = d.T.map(() => false);
  return d;
}

test("CO2 : six candidats, du plus simple au plus riche", () => {
  assert.deepEqual(MODELES_COMPARES.co2, ["decalage", "proportionnel", "lineaire_co2", "derive", "decalage_t", "decalage_th"]);
  for (const m of MODELES_COMPARES.co2) assert.ok(PARAMS_CO2[m] >= 1, m);
});

test("CO2 : simple décalage -> le décalage reste choisi (parcimonie stricte)", () => {
  const b = calibrerGrandeur("co2", jeuCO2(y => y - 40));
  assert.equal(b.modele, "decalage");
  assert.equal(b.applique, true);
  for (const m of ["decalage", "proportionnel", "lineaire_co2", "derive"]) assert.ok(b.candidats[m], m + " évalué");
  assert.ok(!b.candidats.decalage_t && !b.candidats.decalage_th, "decalage_t / decalage_th : témoins, jamais candidats au calibrage");
  assert.deepEqual(blocCarte({ co2: b }, "2026-12-13").co2, [b.b, 1]);
});

test("CO2 : gain du capteur -> correction proportionnelle bornée", () => {
  const b = calibrerGrandeur("co2", jeuCO2(y => 0.9 * y));
  assert.equal(b.modele, "proportionnel");
  assert.equal(b.b, 0);
  assert.ok(b.a > 1.05 && b.a <= 1.25);
});

test("CO2 : décalage qui dépend de la température de la station -> decalage_t en témoin, jamais appliqué", () => {
  const d = jeuCO2((y, T) => y - 40 - 3 * (T - 14));
  const b = calibrerGrandeur("co2", d);
  assert.ok(b.applique && b.modele !== "decalage_t", "modèle appliqué : " + b.modele);
  assert.ok(!b.candidats.decalage_t && !b.candidats.decalage_th);
  assert.equal(b.e, undefined, "aucun terme de température publié");
  assert.equal(blocCarte({ co2: b }, "2026-12-13").co2.length, 2, "la carte reçoit [b, a]");
  const c = comparerModeles("co2", d, b);
  const t = c.modeles.decalage_t;
  assert.ok(t && t.temoin, "decalage_t comparé, marqué témoin");
  assert.ok(Math.abs(t.coef.e - 3) < 0.3, "e = " + t.coef.e);
  assert.ok(t.rmse < 0.5 * c.modeles.decalage.rmse, "le témoin montre l'effet de la température");
  assert.equal(c.retenu, b.modele);
  assert.ok(!c.modeles.decalage.temoin);
});

test("CO2 : température de la station + humidité du NextPM -> decalage_th en témoin, jamais appliqué", () => {
  const d = jeuCO2((y, T, h) => y - 40 - 3 * (T - 14) - 1.5 * (h - 60));
  const b = calibrerGrandeur("co2", d);
  assert.ok(b.applique && !["decalage_t", "decalage_th"].includes(b.modele), "modèle appliqué : " + b.modele);
  assert.equal(blocCarte({ co2: b }, "2026-12-13").co2.length, 2, "la carte reçoit [b, a]");
  const c = comparerModeles("co2", d, b);
  const th = c.modeles.decalage_th;
  assert.ok(th && th.temoin, "decalage_th comparé, marqué témoin");
  assert.ok(Math.abs(th.coef.e - 3) < 0.3 && Math.abs(th.coef.c - 1.5) < 0.3, `e = ${th.coef.e}, c = ${th.coef.c}`);
  assert.ok(th.rmse < 0.7 * c.modeles.decalage_t.rmse, "l'humidité du NextPM apporte en plus de la température");
});

test("appariement : T du CO2 = température de la station, h = NextPM ; T des particules = NextPM", () => {
  const t0 = Date.parse("2026-12-02T00:00:00Z"), Q = 900000;
  const points = [], ref = [];
  for (let q = 0; q < 8; q++) {
    for (let m = 0; m < 15; m++) {
      points.push({ t: t0 + q * Q + m * 60000, pm1: 5, pm25: 8, pm10: 12, co2: 450, hum: 55, temp: 30, uptime: 99999, statut: 0 });
    }
    ref.push({ t: t0 + q * Q, champ: "pm25", valeur: 7 }, { t: t0 + q * Q, champ: "co2", valeur: 430 },
             { t: t0 + q * Q, champ: "temp_ref", valeur: 10 + q });
  }
  const { heures } = apparier(points, ref, [{ debut: t0, fin: Infinity }]);
  assert.deepEqual(heures.co2.T, [11.5, 15.5], "moyenne horaire de la température de la station");
  assert.deepEqual(heures.co2.Tok, [true, true]);
  assert.deepEqual(heures.pm25.T, [30, 30], "particules : température interne du NextPM");
  assert.deepEqual(heures.co2.h, [55, 55], "CO2 : humidité interne du NextPM");
  assert.deepEqual(modelesCO2Disponibles(heures.co2), MODELES_COMPARES.co2);
  // station sans température : decalage_t indisponible
  const sans = apparier(points, ref.filter(r => r.champ !== "temp_ref"), [{ debut: t0, fin: Infinity }]).heures.co2;
  assert.deepEqual(sans.Tok, [false, false]);
  assert.deepEqual(modelesCO2Disponibles(sans), ["decalage", "proportionnel", "lineaire_co2", "derive"]);
});

test("CO2 : température jamais mesurée -> pas de modèle température/humidité", () => {
  const d = jeuCO2((y, T) => y - 40 - 3 * (T - 14), { sansT: true });
  const b = calibrerGrandeur("co2", d);
  assert.ok(!b.candidats.decalage_t && !b.candidats.decalage_th);
  const c = comparerModeles("co2", d, b);
  assert.ok(!c.modeles.decalage_t && !c.modeles.decalage_th);
});

test("CO2 : dérive lente -> modèle derive, appliqué comme le décalage de fin de colocalisation", () => {
  const b = calibrerGrandeur("co2", jeuCO2((y, T, h, j) => y - 20 - 4 * j));
  assert.equal(b.modele, "derive");
  assert.ok(Math.abs(b.g - 4) < 0.5, "g = " + b.g);
  assert.ok(Math.abs(b.b - 60) < 4, "b = " + b.b + " (décalage au 10e jour ≈ 60 ppm)");
  assert.deepEqual(blocCarte({ co2: b }, "2026-12-13").co2, [b.b, 1]);
  // au-delà de la période apprise, la dérive n'est pas prolongée
  const coef = { modele: "derive", a: 1, b: 60, g: 4, t_debut: 0, t_fin: 10 * 86400000 };
  assert.equal(predire(coef, 500, NaN, NaN, NaN, 30 * 86400000), 560);
  assert.equal(predire(coef, 500, NaN, NaN, NaN, 5 * 86400000), 540);
});

test("CO2 : avant 3 jours, seulement décalage, proportionnelle et droite", () => {
  const b = calibrerGrandeur("co2", jeuCO2((y, T) => y - 40 - 3 * (T - 14), { jours: 2 }));
  assert.deepEqual(Object.keys(b.candidats).sort(), ["decalage", "lineaire_co2", "proportionnel"]);
});

test("parcimonie stricte : battre de 3 % CHAQUE modèle plus simple", () => {
  const P = { a: 1, b: 1, c: 2, d: 3 };
  const choix = err => choisirParcimonie(Object.keys(err), m => err[m], m => P[m]);
  assert.equal(choix({ a: 100, b: 98, c: 96, d: 94 }), "a", "b (−2 %) non admis ; c ne bat pas b de 3 % ; d ne bat pas c de 3 %");
  assert.equal(choix({ a: 100, b: 96, c: 95, d: 80 }), "d");
  assert.equal(choix({ a: 100, b: 96, c: 94, d: 92 }), "b", "c ne bat pas b de 3 %, d ne bat pas c de 3 %");
  assert.equal(choix({ a: 100 }), "a");
});

test("CO2 : site, script et bornes donnent la même valeur corrigée (terme température, plancher)", () => {
  const m = { applique: true, modele: "decalage_t", a: 1, b: 40, c: 0.8, h0: 60, e: 3, T0: 15, plage: { h: [40, 80], T: [5, 25] } };
  const etat = { correctionVoulue: true, calibrage: { mesures: { co2: m } } };
  for (const [x, h, T] of [[500, 70, 20], [500, 95, 35], [400, 60, 15], [900, 30, -5], [300, 60, 15], [360, 40, 5]]) {
    const site = corrigerMesureAvec(etat, "co2", x, { x_hum_pm: h, x_temp_pm: T });
    const script = predire({ ...m }, x, h, NaN, T);
    assert.ok(Math.abs(site - script) < 1e-9, `${x} ppm, ${h} %, ${T} °C : ${site} contre ${script}`);
  }
  // plafond du terme h/T à ±100 ppm et plancher de 350 ppm
  const fort = { ...m, b: -200, c: 5, e: 10, plage: { h: [0, 100], T: [-30, 70] } };
  assert.equal(predire(fort, 500, 100, NaN, 70), 400);
  assert.equal(corrigerMesureAvec({ correctionVoulue: true, calibrage: { mesures: { co2: { ...fort, c: 0, e: 0 } } } }, "co2", 500, {}), 350);
  // humidité ou température absentes (null) : valeurs de référence, pas 0
  assert.equal(corrigerMesureAvec(etat, "co2", 500, { x_hum_pm: null, x_temp_pm: null }), 540);
});

test("relais : CO2 en 2 ou 10 nombres, bornes et plages vérifiées", () => {
  const base = { format: 1, carte: { v: 5, d: "2026-12-13" } };
  const ok = [40, 1, 0.5, 60, 3, 15, 40, 80, 5, 25];
  assert.ok(blocCalibrage({ ...base, carte: { ...base.carte, co2: [40, 1] } }));
  assert.ok(blocCalibrage({ ...base, carte: { ...base.carte, co2: ok } }));
  assert.equal(blocCalibrage({ ...base, carte: { ...base.carte, co2: [40, 1, 0.5] } }), null);
  assert.equal(blocCalibrage({ ...base, carte: { ...base.carte, co2: ok.map((v, i) => (i === 4 ? 50 : v)) } }), null, "e hors bornes");
  assert.equal(blocCalibrage({ ...base, carte: { ...base.carte, co2: ok.map((v, i) => (i === 6 ? 90 : v)) } }), null, "h_min > h_max");
});

// ---------- Carte au programme ancien : calibrage refusé en entier (« illisible ou hors bornes, ignoré ») ----------
import { blocsCarte } from "../.github/scripts/calibrage-calcul.mjs";

// Ce que la carte accepte (recevoirCalibrage + calibrageValide du firmware) : longueurs selon son programme, mêmes bornes.
const BORNES_FW_PM = [[-30, 30], [0.2, 5], [-2, 2], [0, 2], [0, 100], [-0.05, 0.05], [-0.2, 0.2]];
const BORNES_FW_CO2 = [[-300, 300], [0.5, 2], [-5, 5], [0, 100], [-10, 10], [-30, 70], [0, 100], [0, 100], [-30, 70], [-30, 70]];
const f32 = Math.fround;
function carteAccepte(cal, { longueursPM = [5], longueursCO2 = [2] } = {}) {
  if (!Number.isInteger(cal.v)) return false;
  for (const champ of ["pm1", "pm25", "pm10"]) {
    const t = cal[champ];
    if (t === undefined) continue;
    if (!longueursPM.includes(t.length)) return false;
    if (!t.every((x, i) => typeof x === "number" && f32(x) >= f32(BORNES_FW_PM[i][0]) && f32(x) <= f32(BORNES_FW_PM[i][1]))) return false;
  }
  if (cal.co2 !== undefined) {
    if (!longueursCO2.includes(cal.co2.length)) return false;
    if (!cal.co2.every((x, i) => typeof x === "number" && f32(x) >= f32(BORNES_FW_CO2[i][0]) && f32(x) <= f32(BORNES_FW_CO2[i][1]))) return false;
  }
  return true;
}
const ANCIENNE = { longueursPM: [5] }, RECENTE = { longueursPM: [5, 7] };

test("capteur courbe : modèle étendu appliqué, repli à 5 nombres pour les anciennes cartes", () => {
  const b = calibrerGrandeur("pm25", jeuCourbe());
  assert.ok(["quadratique", "interaction", "complet"].includes(b.modele), "modèle retenu : " + b.modele);
  assert.equal(b.applique, true);
  assert.ok(b.repli_carte, "repli à 5 nombres calculé");
  assert.ok(!["quadratique", "interaction", "complet"].includes(b.repli_carte.modele));
  const { carte, etendu } = blocsCarte({ pm25: b }, "2026-12-13");
  assert.equal(carte.pm25.length, 5, "le bloc « carte » n'a jamais 7 nombres");
  assert.equal(etendu.pm25.length, 7);
  assert.notEqual(carte.v, etendu.v, "deux empreintes différentes");
  assert.ok(carteAccepte(carte, ANCIENNE), "une carte d'avant v2612131015 accepte le bloc « carte »");
  assert.ok(carteAccepte(etendu, RECENTE), "une carte à jour accepte le bloc complet");
  assert.ok(!carteAccepte(etendu, ANCIENNE), "(le bloc complet est bien celui que l'ancienne carte refusait)");
});

test("blocsCarte : pas de bloc étendu quand rien n'est étendu, grandeur absente sans repli", () => {
  const simple = blocsCarte({ pm25: { applique: true, b: 1, a: 0.5, c: 0, k: 0, h0: 50 }, co2: { applique: true, b: 12, a: 1 } }, "2026-12-13");
  assert.equal(simple.etendu, null);
  assert.deepEqual(simple.carte.co2, [12, 1]);
  const sansRepli = blocsCarte({ pm25: { applique: true, b: 1, a: 0.5, c: 0, k: 0, h0: 50, q: 0.002, dh: 0 },
                                 pm10: { applique: true, b: 2, a: 0.7, c: 0, k: 0, h0: 50 } }, "2026-12-13");
  assert.equal(sansRepli.carte.pm25, undefined, "étendu sans repli : absent du bloc compatible (mesure brute à l'écran)");
  assert.deepEqual(sansRepli.carte.pm10, [2, 0.7, 0, 0, 50]);
  assert.deepEqual(sansRepli.etendu.pm25, [1, 0.5, 0, 0, 50, 0.002, 0]);
  const th = blocsCarte({ co2: { applique: true, b: 5, a: 1, c: 0.5, h0: 50, e: 1, T0: 20, plage: { h: [30, 70], T: [10, 30] } } }, "2026-12-13");
  assert.equal(th.carte.co2, undefined, "CO2 à 10 nombres : jamais dans le bloc compatible");
  assert.equal(th.etendu.co2.length, 10);
});

test("relais : bloc compatible aux anciennes cartes, bloc complet aux cartes à jour", () => {
  const fichier = { format: 1,
    carte: { v: 11, d: "2026-12-13", pm25: [1, 0.6, 0, 0, 50], pm10: [2, 0.7, 0, 0, 50], co2: [10, 1] },
    carte_etendu: { v: 22, d: "2026-12-13", pm25: [1, 0.5, 0, 0, 50, 0.002, 0.001], pm10: [2, 0.7, 0, 0, 50], co2: [10, 1] } };
  const cal = blocCalibrage(fichier);
  assert.ok(cal && cal.etendu);
  assert.equal(calibragePourCarte(cal, "2612122201").v, 11, "programme d'avant v2612131015");
  assert.equal(calibragePourCarte(cal, "").v, 11, "version inconnue : bloc compatible");
  assert.equal(calibragePourCarte(cal, "2612131015").v, 22, "programme qui lit 7 nombres");
  assert.ok(carteAccepte(calibragePourCarte(cal, "2612122201"), ANCIENNE));
  assert.equal(calibragePourCarte(cal, "2612131015").etendu, undefined, "pas de champ interne envoyé à la carte");
  // CO2 à 10 nombres : aucun programme publié ne le lit, bloc compatible pour tous
  const th = blocCalibrage({ ...fichier, carte_etendu: { ...fichier.carte_etendu, co2: [5, 1, 0.5, 50, 1, 20, 30, 70, 10, 30] } });
  assert.equal(calibragePourCarte(th, "2612131015").v, 11);
  // bloc étendu invalide : ignoré, le bloc compatible reste servi
  assert.equal(blocCalibrage({ ...fichier, carte_etendu: { ...fichier.carte_etendu, pm25: [1, 0.5, 0, 0, 50, 0.5, 0] } }).etendu, undefined);
});

test("relais : ancien fichier (7 nombres dans « carte ») -> tableau retiré pour une ancienne carte, autre empreinte", () => {
  const cal = blocCalibrage({ format: 1, carte: { v: 663607569, d: "2026-12-13", pm25: [1, 0.5, 0, 0, 50, 0.002, 0.001], pm10: [2, 0.7, 0, 0, 50], co2: [10, 1] } });
  const ancienne = calibragePourCarte(cal, "2612122201");
  assert.equal(ancienne.pm25, undefined);
  assert.deepEqual(ancienne.pm10, [2, 0.7, 0, 0, 50]);
  assert.notEqual(ancienne.v, 663607569);
  assert.ok(ancienne.v > 0 && ancienne.v <= 0x7fffffff);
  assert.ok(carteAccepte(ancienne, ANCIENNE));
  assert.equal(calibragePourCarte(cal, "2612131015").v, 663607569, "carte à jour : le fichier tel quel");
  // rien de lisible : rien n'est envoyé (la carte garde son calibrage)
  assert.equal(calibragePourCarte(blocCalibrage({ format: 1, carte: { v: 7, d: "x", pm25: [1, 0.5, 0, 0, 50, 0.002, 0] } }), "1"), null);
  // aucun calibrage (v = 0) : transmis tel quel
  assert.equal(calibragePourCarte(blocCalibrage({ format: 1, carte: { v: 0, d: "x" } }), "1").v, 0);
});

// ---------- modèle expérimental (enrichi) : borne sur la pente effective, pas sur d ----------
// f = part EN NOMBRE des particules < 1 µm : elle ne varie que de ≈ 0,99 à 1, donc d (coefficient de x·(f − f0)) est grand sans être anormal.
function jeuEnrichi(pente) {
  const r = alea(11), d = { x: [], y: [], h: [], f: [], T: [], jour: [], t: [] };
  const t0 = Date.parse("2026-12-01T00:00:00Z");
  for (let i = 0; i < 6 * 24; i++) {
    const t = t0 + i * 3600000, x = 5 + 30 * r(), f = 0.990 + 0.008 * r();
    d.x.push(x); d.y.push(pente(f) * x + 1 + 0.3 * r());
    d.h.push(50 + 10 * r()); d.f.push(f); d.T.push(20 + 2 * r());
    d.jour.push(new Date(t).toISOString().slice(0, 10)); d.t.push(t);
  }
  return d;
}

test("modèle expérimental : f très serrée, d de plusieurs dizaines -> appliqué si la pente reste physique", () => {
  const b = calibrerGrandeur("pm25", jeuEnrichi(f => 0.8 + 120 * (f - 0.994)));   // pente 0,32 à 1,28 sur la plage de f
  const e = b.experimental;
  assert.ok(Math.abs(e.coef.d) > 10, "d = " + e.coef.d + " : l'ancienne borne [-10 ; 10] l'aurait refusé");
  assert.equal(e.applique, true, e.raison);
  const [f1, f2] = e.coef.plage.f;
  for (const f of [f1, f2]) { const p = e.coef.a + e.coef.d * (f - e.coef.f0); assert.ok(p >= 0.2 && p <= 5, "pente " + p); }
});

test("modèle expérimental : pente effective négative sur la plage de f -> refusé (bornes)", () => {
  const e = calibrerGrandeur("pm25", jeuEnrichi(f => 1 + 600 * (f - 0.994))).experimental;   // pente −1,4 à 3,4
  assert.equal(e.applique, false);
  assert.match(e.raison, /bornes physiques/);
});

test("modèle expérimental : plage de f = centiles 10-90 %, pas min-max (la queue ne fait pas baisser la pente)", () => {
  const d = jeuEnrichi(f => 0.8 + 120 * (f - 0.994));
  const e = calibrerGrandeur("pm25", d).experimental;
  const f = d.f.slice().sort((a, b) => a - b);
  assert.ok(e.coef.plage.f[0] > f[0] && e.coef.plage.f[1] < f[f.length - 1]);
  assert.ok(e.coef.plage.f[0] >= f[Math.floor(0.05 * f.length)] - 1e-3 && e.coef.plage.f[1] <= f[Math.floor(0.95 * f.length)] + 1e-3);
});
