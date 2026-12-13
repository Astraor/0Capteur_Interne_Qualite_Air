/* js/logique/correction.mjs : correction des mesures par le calibrage et incertitude de la mesure corrigée.
   Module ES, sans accès au DOM ni à l'état de la page : le calibrage et l'interrupteur « Mesures corrigées » arrivent
   dans `etat` = { calibrage, correctionVoulue }. js/station-calibrage.js garde les fonctions d'avant (mêmes noms, mêmes
   arguments) : elles passent l'état courant de la page à celles-ci. */
import { estNombre } from "./commun.mjs?v=20261209d";

export function coefCorrectionAvec(etat, champ, p, force) {
  const { calibrage, correctionVoulue } = etat;
  if ((!correctionVoulue && !force) || !calibrage || !calibrage.mesures) return null;
  const m = calibrage.mesures[champ];
  if (!m || !m.applique || !estNombre(m.a) || !estNombre(m.b)) return null;
  // seulement la carte calibrée (une autre carte du groupe garde ses mesures brutes)
  if (calibrage.capteur && p && p.device_id && String(p.device_id).replace(/[^0-9a-f]/gi, "").toUpperCase() !== calibrage.capteur) return null;
  return m;
}
// Valeur d'un champ du point (null, absent ou vide : NaN, et non 0 comme le donnerait Number(null)).
const nombre = v => (v === null || v === undefined || v === "" ? NaN : Number(v));
// CO2 : y = a·x + b + c·(h − h0) + e·(T − T0), h et T (humidité et température internes du NextPM) ramenées dans la plage
// apprise, terme h/T plafonné à ±100 ppm, jamais sous 350 ppm (sauf si la brute y est déjà). Même formule que predireCO2
// (calibrage-calcul.mjs) et corrigerCO2 (carte). Modèle « derive » : b est déjà le décalage de la fin de la colocalisation.
const PLANCHER_CO2 = 350, TERME_TH_MAX = 100;
export function corrigerCO2(m, x, p) {
  let y = m.a * x + m.b;
  if ((estNombre(m.c) && m.c) || (estNombre(m.e) && m.e)) {
    const hum = p ? nombre(p.x_hum_pm) : NaN, tmp = p ? nombre(p.x_temp_pm) : NaN;
    const pl = m.plage || {};
    const dans = (v, ref, b) => (Array.isArray(b) && b.length === 2 ? Math.min(b[1], Math.max(b[0], v)) : v);
    const h = dans(Number.isFinite(hum) && hum >= 0 && hum <= 100 ? hum : m.h0, m.h0, pl.h);
    const T = dans(Number.isFinite(tmp) && tmp > -40 && tmp < 80 ? tmp : m.T0, m.T0, pl.T);
    const terme = (m.c || 0) * (h - m.h0) + (m.e || 0) * (T - m.T0);
    y += Math.min(TERME_TH_MAX, Math.max(-TERME_TH_MAX, terme));
  }
  return Math.max(y, Math.min(x, PLANCHER_CO2));
}
export function corrigerMesureAvec(etat, champ, x, p, force) {
  const { calibrage } = etat;
  const m = coefCorrectionAvec(etat, champ, p, force);
  if (!m) return x;
  if (champ === "co2") return corrigerCO2(m, x, p);
  const h0 = estNombre(m.h0) ? m.h0 : 50;
  const hum = p ? nombre(p.x_hum_pm) : NaN;
  const h = Number.isFinite(hum) && hum >= 0 && hum <= 100 ? hum : h0;
  let xs = x;
  if (m.k > 0) { const aw = Math.min(Math.max(h, 0), 95) / 100; xs = x / (1 + m.k * aw / (1 - aw)); }
  const q = estNombre(m.q) ? m.q : 0, dh = estNombre(m.dh) ? m.dh : 0;   // modèles étendus (termes x² et x·(h − h0)), 0 sinon
  const y = Math.max(0.2 * x, m.a * xs + q * xs * xs + m.b + (m.c || 0) * (h - h0) + dh * xs * (h - h0));   // plancher : 20 % de la brute (PLANCHER_ENRICHI, carte : PLANCHER_PM)
  return q || dh ? Math.min(5 * x, y) : y;   // modèle étendu : plafond à 5 × la brute (PLAFOND_ETENDU, carte : PLAFOND_PM)
}

export function incertitudeDisponibleAvec(etat, champ) {
  const { calibrage } = etat;
  const m = calibrage && calibrage.mesures && calibrage.mesures[champ];
  const inc = m && m.incertitude;
  return !!(inc && Array.isArray(inc.cov) && inc.cov.length === 3 && estNombre(inc.s_res) && estNombre(inc.u_ref_rel)
    && coefCorrectionAvec(etat, champ, null, true) && !(m.experimental && m.experimental.applique)
    && !m.q && !m.dh);   // modèles étendus : budget d'incertitude non étendu aux termes q et dh
}
export function incertitudeMesureAvec(etat, champ, xb, h) {
  const { calibrage } = etat;
  if (!incertitudeDisponibleAvec(etat, champ)) return null;
  const m = calibrage.mesures[champ], inc = m.incertitude;
  const y = corrigerMesureAvec(etat, champ, xb, { x_hum_pm: h }, true);
  let g;
  if (champ === "co2") g = [xb, 1, 0];
  else {
    const h0 = estNombre(m.h0) ? m.h0 : 50;
    const hh = Number.isFinite(h) && h >= 0 && h <= 100 ? h : h0;
    let xs = xb;
    if (m.k > 0) { const aw = Math.min(Math.max(hh, 0), 95) / 100; xs = xb / (1 + m.k * aw / (1 - aw)); }
    g = [xs, 1, hh - h0];
  }
  let up2 = 0;
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) up2 += g[i] * inc.cov[i][j] * g[j];
  const u = Math.sqrt(Math.max(0, up2) + inc.s_res * inc.s_res + (inc.u_ref_rel * y) ** 2);
  return { y, u, U: (inc.k || 2) * u };
}
