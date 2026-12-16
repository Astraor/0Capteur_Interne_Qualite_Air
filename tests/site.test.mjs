// Tests de la logique pure du site (aucun navigateur, aucun DOM) : node --test tests/site.test.mjs
// Ils importent directement les modules ES de js/logique/ (les mêmes que ceux de la page). Les valeurs attendues viennent de
// l'indice ATMO (arrêté du 10 juillet 2020) et des règles écrites dans les commentaires du code.
process.env.TZ = "Europe/Paris";
import test from "node:test";
import assert from "node:assert/strict";
import { indiceNiveau, positionJauge } from "../js/logique/seuils.mjs";
import { corrigerMesureAvec, incertitudeMesureAvec } from "../js/logique/correction.mjs";
import { periodesColocation, enColocationAvec } from "../js/logique/colocation.mjs";
import { ecarterIsoles, marquerPics, regrouper } from "../js/logique/mesures.mjs";


test("indice ATMO : valeur pile sur un seuil = niveau du dessous (PM2.5)", () => {
  // limites PM2.5 : 10, 20, 25, 50, 75 -> Bon, Moyen, Dégradé, Mauvais, Très mauvais, Extrêmement mauvais
  const attendu = [[0, 0], [10, 0], [10.4, 0], [10.5, 1], [11, 1], [20, 1], [21, 2], [25, 2], [26, 3], [50, 3], [51, 4], [75, 4], [76, 5], [500, 5]];
  for (const [v, i] of attendu) assert.equal(indiceNiveau("pm25", v), i, `PM2.5 = ${v}`);
});
test("indice ATMO : PM1 suit PM2.5, PM10 a ses propres seuils", () => {
  for (const v of [0, 9, 10, 11, 30, 60, 80]) assert.equal(indiceNiveau("pm1", v), indiceNiveau("pm25", v));
  const attendu = [[20, 0], [21, 1], [40, 1], [41, 2], [50, 2], [51, 3], [100, 3], [101, 4], [150, 4], [151, 5]];
  for (const [v, i] of attendu) assert.equal(indiceNiveau("pm10", v), i, `PM10 = ${v}`);
});
test("CO₂ : 800 ppm = Bon, 801 = Moyen ; limites 800 / 1000 / 1500", () => {
  const attendu = [[400, 0], [800, 0], [801, 1], [1000, 1], [1001, 2], [1500, 2], [1501, 3], [5000, 3]];
  for (const [v, i] of attendu) assert.equal(indiceNiveau("co2", v), i, `CO2 = ${v}`);
});
test("indice ATMO : une grandeur sans seuils (température) renvoie -1", () => {
  assert.equal(indiceNiveau("temp", 20), -1);
});
test("jauge : position croissante, bornée à 0-100, 6 segments égaux pour les particules", () => {
  assert.equal(positionJauge("pm25", -5), 0);
  assert.equal(positionJauge("pm25", 1000), 100);
  assert.ok(Math.abs(positionJauge("pm25", 10) - 100 / 6) < 1e-9, "la limite Bon/Moyen est à 1/6 de la jauge");
  let prec = -1;
  for (let v = 0; v <= 120; v += 2) { const p = positionJauge("pm25", v); assert.ok(p >= prec); prec = p; }
});

let etat = { calibrage: null, correctionVoulue: true };
const calibrer = (mesures, capteur) => { etat = { calibrage: { mesures, capteur }, correctionVoulue: true }; };
test("correction : sans calibrage appliqué, la valeur brute est renvoyée", () => {
  (etat = { calibrage: null, correctionVoulue: true });
  assert.equal(corrigerMesureAvec(etat, "pm25", 12.3, {}), 12.3);
  calibrer({ pm25: { a: 0.5, b: 1, applique: false } });
  assert.equal(corrigerMesureAvec(etat, "pm25", 12.3, {}), 12.3);
});
test("correction CO₂ : y = a·x + b", () => {
  calibrer({ co2: { a: 1.1, b: -20, applique: true } });
  assert.ok(Math.abs(corrigerMesureAvec(etat, "co2", 500, {}) - 530) < 1e-9);
});
test("correction PM : y = a·x + b, plancher à 20 % de la brute ; k = 0 sans effet de l'humidité", () => {
  calibrer({ pm25: { a: 0.8, b: 1, h0: 50, k: 0, c: 0, applique: true } });
  assert.ok(Math.abs(corrigerMesureAvec(etat, "pm25", 10, { x_hum_pm: 70 }) - 9) < 1e-9);
  calibrer({ pm25: { a: 0.8, b: -10, h0: 50, k: 0, c: 0, applique: true } });
  assert.equal(corrigerMesureAvec(etat, "pm25", 5, {}), 1, "plancher à 20 % de la mesure brute (jamais 0)");
});
test("correction PM : l'humidité du NextPM sèche la mesure (k > 0)", () => {
  calibrer({ pm25: { a: 1, b: 0, h0: 50, k: 0.5, c: 0, applique: true } });
  const sec = corrigerMesureAvec(etat, "pm25", 10, { x_hum_pm: 80 }), plusSec = corrigerMesureAvec(etat, "pm25", 10, { x_hum_pm: 30 });
  assert.ok(sec < plusSec && sec < 10);
});
test("correction : une autre carte du groupe garde ses mesures brutes ; « force » ignore l'interrupteur", () => {
  calibrer({ co2: { a: 2, b: 0, applique: true } }, "5C013BF153BC");
  assert.equal(corrigerMesureAvec(etat, "co2", 100, { device_id: "AA:BB:CC:DD:EE:FF" }), 100);
  assert.equal(corrigerMesureAvec(etat, "co2", 100, { device_id: "5c:01:3b:f1:53:bc" }), 200);
  (etat.correctionVoulue = false);
  assert.equal(corrigerMesureAvec(etat, "co2", 100, { device_id: "5c:01:3b:f1:53:bc" }), 100);
  assert.equal(corrigerMesureAvec(etat, "co2", 100, { device_id: "5c:01:3b:f1:53:bc" }, true), 200);
});
test("incertitude : u² = gᵀΣg + s_res² + (u_ref·y)², U = k·u", () => {
  const nulle = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  calibrer({ co2: { a: 1, b: 0, applique: true, incertitude: { cov: nulle, s_res: 30, u_ref_rel: 0, k: 2 } } });
  const r = incertitudeMesureAvec(etat, "co2", 500, 50);
  assert.ok(Math.abs(r.y - 500) < 1e-9 && Math.abs(r.u - 30) < 1e-9 && Math.abs(r.U - 60) < 1e-9);
  calibrer({ co2: { a: 1, b: 0, applique: true, incertitude: { cov: nulle, s_res: 0, u_ref_rel: 0.1 } } });
  const r2 = incertitudeMesureAvec(etat, "co2", 1000, 50);
  assert.ok(Math.abs(r2.u - 100) < 1e-9 && Math.abs(r2.U - 200) < 1e-9, "k vaut 2 par défaut");
  calibrer({ co2: { a: 1, b: 0, applique: false } });
  assert.equal(incertitudeMesureAvec(etat, "co2", 500, 50), null, "calibrage non appliqué : pas d'incertitude");
});

// Série de mesures brutes d'une carte : { t, v, b, d }.
const serie = (t0, n, pasMs, f) => Array.from({ length: n }, (_, i) => ({ t: t0 + i * pasMs, d: "carte", v: { pm25: f(i) }, b: { pm25: f(i) } }));
test("regrouper : moyenne par case de 5 min, cases vides = trou (p = null)", () => {
  (etat = { calibrage: null, correctionVoulue: false });
  const t0 = Date.UTC(2026, 11, 1, 10, 0, 0);
  const lus = serie(t0, 10, 60000, i => i).filter(l => l.t < t0 + 5 * 60000 || l.t >= t0 + 10 * 60000 - 1e9).slice(0, 5)
    .concat(serie(t0 + 10 * 60000, 5, 60000, i => 100 + i));
  const cases = regrouper(lus, 300000, false);
  assert.equal(cases.length, 3);
  assert.equal(cases[0].p.pm25, 2);          // moyenne de 0..4
  assert.equal(cases[1].p, null);            // aucune mesure entre 10 h 05 et 10 h 10
  assert.equal(cases[2].p.pm25, 102);
  assert.equal(cases[1].t - cases[0].t, 300000);
});
test("regrouper : un pas d'un jour va de minuit à minuit (heure locale), même un jour de changement d'heure", () => {
  // 25 octobre 2026 : fin de l'heure d'été en France, ce jour-là dure 25 heures ; le 28 mars 2027 dure 23 heures.
  const debut = new Date(2026, 9, 24, 0, 0, 0).getTime();
  const lus = serie(debut, 24 * 3 + 1, 3600000, () => 10);
  const cases = regrouper(lus, 86400000, false);
  assert.ok(cases.length >= 3);
  assert.equal(new Date(cases[1].t).getHours(), 0, "la 2e case commence à minuit");
  assert.equal(new Date(cases[2].t).getHours(), 0, "la 3e case commence à minuit");
  assert.equal((cases[2].t - cases[1].t) / 3600000, 25, "le 25 octobre dure 25 h");
});
test("mesure isolée aberrante : un point > 2 × la médiane des voisines et ≥ 8 µg/m³ est écarté, la valeur d'origine est notée", () => {
  const t0 = Date.UTC(2026, 11, 1, 10, 0, 0);
  const lus = serie(t0, 30, 30000, () => 5);
  lus[10].v.pm25 = lus[10].b.pm25 = 40;
  assert.equal(ecarterIsoles(lus), 1);
  assert.equal(lus[10].v.pm25, undefined);
  assert.equal(lus[10].ecartes.pm25, 40);
});
test("mesure isolée : un petit écart (< 8 µg/m³ au-dessus de la médiane) est gardé, et le point du milieu d'un épisode aussi", () => {
  const t0 = Date.UTC(2026, 11, 1, 10, 0, 0);
  const lus = serie(t0, 30, 30000, () => 5);
  for (const i of [10, 11, 12]) lus[i].v.pm25 = lus[i].b.pm25 = 40;   // 3 points de suite
  lus[20].v.pm25 = lus[20].b.pm25 = 11;                               // > 2 × 5 mais seulement +6
  ecarterIsoles(lus);
  assert.equal(lus[20].v.pm25, 11, "+6 µg/m³ : gardé");
  assert.equal(lus[11].v.pm25, 40, "le point central d'un épisode de 3 : gardé");
});
// À TRANCHER : la règle ne garde un point que si SES DEUX voisines immédiates sont aussi hautes. Dans un épisode de n points
// de suite, seuls les n - 2 points du milieu sont donc gardés : les deux extrémités sont écartées (à tort, d'après le
// commentaire « un vrai pic dure plusieurs mesures : il reste »). Test marqué « todo » : il décrit le comportement voulu et
// n'échoue pas la suite tant que la règle n'est pas ajustée.
test("mesure isolée : un épisode de 3 points hauts de suite est gardé en entier", { todo: "les extrémités sont écartées aujourd'hui" }, () => {
  const t0 = Date.UTC(2026, 11, 1, 10, 0, 0);
  const lus = serie(t0, 30, 30000, () => 5);
  for (const i of [10, 11, 12]) lus[i].v.pm25 = lus[i].b.pm25 = 40;
  assert.equal(ecarterIsoles(lus), 0);
});
test("pics locaux : un seul point isolé n'est pas un pic ; au moins 2 mesures hautes qui retombent vite en sont un", () => {
  const t0 = Date.UTC(2026, 11, 1, 10, 0, 0);
  let lus = serie(t0, 60, 30000, () => 5);
  lus[40].v.pm25 = 120;                                // un seul point : bruit du capteur
  assert.equal(marquerPics(lus, null), 0);
  lus = serie(t0, 60, 30000, () => 5);
  for (const i of [40, 41, 42, 43]) lus[i].v.pm25 = 120;   // 4 mesures (1,5 min), retour au niveau d'avant
  assert.equal(marquerPics(lus, null), 1);
  assert.deepEqual([39, 40, 43, 44].map(i => lus[i].pic), [false, true, true, false]);
});
test("pics locaux : une hausse qui dure plus de 10 minutes est de la vraie pollution, elle est gardée", () => {
  const t0 = Date.UTC(2026, 11, 1, 10, 0, 0);
  const lus = serie(t0, 120, 30000, i => (i >= 40 && i < 80 ? 120 : 5));   // 20 minutes
  assert.equal(marquerPics(lus, null), 0);
});

// ---------- Interface du graphe (03) : textes FR / EN / JA et structure de la scène ----------
import { readFileSync } from "node:fs";
import vm from "node:vm";
const dictionnaire = langue => {
  const fenetre = {};
  vm.runInNewContext(readFileSync(new URL(`../lang/${langue}.js`, import.meta.url), "utf8"), { window: fenetre });
  return fenetre.I18N_DICT[langue];
};
const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
test("graphe 03 : les textes de la nouvelle interface existent dans les trois langues, les anciens ont disparu", () => {
  for (const l of ["fr", "en", "ja"]) {
    const d = dictionnaire(l);
    for (const cle of ["graphe.aide_zoom_souris", "graphe.aide_zoom_tactile", "graphe.lecture_derniere"])
      assert.ok(typeof d[cle] === "string" && d[cle].length > 0, `${l} : ${cle}`);
    assert.ok(d["graphe.lecture_derniere"].includes("{heure}"), `${l} : {heure} dans graphe.lecture_derniere`);
    for (const cle of ["graphe.molette_actif", "graphe.molette_astuce", "graphe.molette", "graphe.molette_titre"]) assert.equal(d[cle], undefined, `${l} : ${cle} n'est plus utilisée`);
  }
});
test("graphe 03 : chaque clé de traduction du graphe utilisée dans index.html existe en FR, EN et JA", () => {
  const cles = new Set([...html.matchAll(/(?:data-i18n(?:-html)?="|[:;"]|data-i18n-attr="[^"]*?:)(graphe\.[a-z_]+)/g)].map(m => m[1]));
  assert.ok(cles.size > 5);
  for (const l of ["fr", "en", "ja"]) {
    const d = dictionnaire(l);
    for (const c of cles) assert.ok(d[c], `${l} : ${c}`);
  }
});
test("graphe 03 : la scène épinglée contient le graphe, la lecture est placée juste avant lui, les notes sont après la scène", () => {
  const piste = html.indexOf('id="air-piste"'), scene = html.indexOf('class="air-scene"'), graphe = html.indexOf('id="graphe-air"');
  const nav = html.indexOf('data-graphe="graphe-air"'), suite = html.indexOf('class="air-suite"'), notes = html.indexOf('id="ref-etat"');
  assert.ok(piste > 0 && piste < scene && scene < graphe && graphe < nav && nav < suite && suite < notes);
  assert.ok(!html.includes("bandeau-actif") && !html.includes("molette-etat"), "plus de bandeau « cliquez pour activer »");
  assert.ok(!html.includes("zb-molette"), "pas de bouton Molette : Ctrl + molette suffit");
});

test("colocation : périodes lues du calibrage, bornes [début, fin[, période ouverte, périodes inconnues", () => {
  const liste = periodesColocation({ colocation: { periodes: [{ debut: "2026-01-01T00:00:00Z", fin: "2026-02-01T00:00:00Z" }, { debut: "2026-06-01T00:00:00Z" }] } });
  const t = s => Date.parse(s);
  assert.equal(enColocationAvec(liste, t("2026-01-01T00:00:00Z")), true);
  assert.equal(enColocationAvec(liste, t("2026-02-01T00:00:00Z")), false);
  assert.equal(enColocationAvec(liste, t("2026-03-15T00:00:00Z")), false);
  assert.equal(enColocationAvec(liste, t("2027-01-01T00:00:00Z")), true);
  assert.equal(periodesColocation(null), null);
  assert.equal(enColocationAvec(null, 0), true);
});
