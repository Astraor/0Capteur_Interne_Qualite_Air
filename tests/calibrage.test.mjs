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
