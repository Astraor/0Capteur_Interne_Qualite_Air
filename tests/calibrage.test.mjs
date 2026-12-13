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
const blocCalibrage = new Function(srcRelais.slice(debutCal, finCal).replace("export function", "function") + "\nreturn blocCalibrage;")();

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
