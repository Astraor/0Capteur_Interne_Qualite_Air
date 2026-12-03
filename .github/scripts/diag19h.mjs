// Diagnostic temporaire (branche jetable) : quarts d'heure station / capteur brut / capteur corrigé autour de 19 h.
import { readFileSync } from "node:fs";
import * as C from "./calibrage-calcul.mjs";
const API = "https://api.atmosud.org/observations/stations/mesures";
const CODES = { "68": "pm1", "39": "pm25", "24": "pm10", "17": "co2" };
const J = 86400000, iso = t => new Date(t).toISOString().replace(/\.\d{3}Z$/, "Z");
const fin = Date.now(), debut = fin - 2 * J;
const lire = async u => { for (let i = 0; i < 3; i++) { try { const r = await fetch(u, { signal: AbortSignal.timeout(60000) }); if (!r.ok) throw new Error("HTTP " + r.status); return await r.json(); } catch (e) { if (i == 2) throw e; await new Promise(r => setTimeout(r, 2000)); } } };
const paris = t => new Date(t).toLocaleString("fr-FR", { timeZone: "Europe/Paris", day: "2-digit", hour: "2-digit", minute: "2-digit" });
const ref = [];
for (const temp of ["quart-horaire", "horaire"]) {
  const p = new URLSearchParams({ station_id: "FR03043", polluant_id: Object.keys(CODES).join(","), temporalite: temp, format: "json", date_debut: iso(debut).replace("Z", "+00:00"), date_fin: iso(fin).replace("Z", "+00:00") });
  const j = await lire(API + "?" + p);
  for (const m of j.mesures || []) ref.push({ temp, t: Date.parse(m.date_debut), champ: CODES[m.polluant_id], v: m.valeur, val: m.validation });
}
const url = /const\s+URL_API\s*=\s*"(https:\/\/[^"]+)"/.exec(readFileSync("index.html", "utf8"))[1];
const pts = [];
for (let a = debut; a < fin; a += J) {
  const p = new URLSearchParams({ start: iso(a), end: iso(Math.min(fin, a + J)), device_id: "5C013BF153BC" });
  const j = await lire(url + "?" + p);
  for (const q of j.points || []) { const age = Number(q.x_age_s); const t = Number.isFinite(age) && age >= 0 && age <= 2678400 ? Date.parse(q.time) - age * 1000 : Date.parse(q.time); pts.push({ t, pm1: +q.pm1, pm25: +q.pm25, pm10: +q.pm10, hum: +q.x_hum_pm, temp: +q.x_temp_pm, st: q.npm_status, up: +q.uptime, f: C.partFines(C.CLASSES.map(k => (q[k] == null || q[k] === "" ? NaN : +q[k]))) }); }
  await new Promise(r => setTimeout(r, 1200));
}
let cal = null;
try { cal = await lire("https://astraor.github.io/0Capteur_Interne_Qualite_Air/calibration.json"); } catch (e) { console.log("calibration.json illisible : " + e.message); }
if (cal) console.log("decalage_horloge publié :", JSON.stringify(cal.decalage_horloge), JSON.stringify(cal.colocation));
console.log("points capteur:", pts.length, "valeurs station:", ref.length);
if (cal) for (const k of ["pm1", "pm25", "pm10"]) { const m = cal.mesures[k]; console.log(k, JSON.stringify({ modele: m.modele, applique: m.applique, poids: m.poids, a: m.a, b: m.b, c: m.c, k: m.k, h0: m.h0, etat: m.etat })); }
for (const champ of ["pm25", "pm10", "pm1"]) {
  console.log(`\n=== ${champ} : quarts d'heure (heure de Paris) — station | brut | humidité | T | corrigé (modèle publié, poids 1) | écart corrigé/station`);
  for (let q = Math.floor(debut / 900000) * 900000; q < fin; q += 900000) {
    const h = new Date(q).getUTCHours();
    if (![14, 15, 16, 17, 18, 19, 20].includes(h) || q < fin - 30 * 3600000) continue;   // 15 h–22 h Paris (hiver), dernières 30 h
    const r = ref.find(x => x.temp === "quart-horaire" && x.t === q && x.champ === champ);
    const ps = pts.filter(p => p.t >= q && p.t < q + 900000 && Number.isFinite(p[champ]));
    const moy = k => ps.length ? ps.reduce((s, p) => s + (Number.isFinite(p[k]) ? p[k] : 0), 0) / ps.length : NaN;
    const x = moy(champ), hum = moy("hum"), T = moy("temp");
    const m = cal && cal.mesures[champ];
    const y = m && Number.isFinite(x) ? C.predire({ modele: m.modele, a: m.a, b: m.b, c: m.c, k: m.k, h0: m.h0 }, x, hum, NaN, T) : NaN;
    const ecart = r && r.v > 0 && Number.isFinite(y) ? Math.round(100 * (y - r.v) / r.v) + " %" : "-";
    console.log(`${paris(q)} | st=${r ? r.v + " (" + r.val + ")" : "—"} | brut=${x.toFixed(1)} (n=${ps.length}) | H=${hum.toFixed(0)} | T=${T.toFixed(1)} | corr=${Number.isFinite(y) ? y.toFixed(1) : "-"} | ${ecart}`);
  }
  console.log(`--- ${champ} : moyennes horaires de la station`);
  for (const r of ref.filter(x => x.temp === "horaire" && x.champ === champ && x.t >= fin - 30 * 3600000).sort((a, b) => a.t - b.t)) console.log(paris(r.t), r.v, r.val);
}

// Effet d'un décalage d'horloge : sur les 2 jours, corrigé(t) comparé à station(t + L) pour L de -60 à +60 min
for (const champ of ["pm25", "pm10", "pm1"]) {
  const m = cal.mesures[champ], Q = new Map();
  for (let q = Math.floor(debut / 900000) * 900000; q < fin; q += 900000) {
    const ps = pts.filter(p => p.t >= q && p.t < q + 900000 && Number.isFinite(p[champ]) && p.st == 0);
    if (ps.length < 30) continue;
    const mo = k => ps.reduce((s, p) => s + (Number.isFinite(p[k]) ? p[k] : 0), 0) / ps.length;
    Q.set(q, C.predire({ modele: m.modele, a: m.a, b: m.b, c: m.c, k: m.k, h0: m.h0 }, mo(champ), mo("hum"), NaN, mo("temp")));
  }
  const R = new Map(ref.filter(x => x.temp === "quart-horaire" && x.champ === champ && x.v !== null).map(x => [x.t, x.v]));
  console.log(`\n--- ${champ} : erreur selon le décalage L (station à t+L, minutes) : n, RMSE, écart relatif médian |%|`);
  for (let L = -4; L <= 4; L++) {
    const e = [], r = [];
    for (const [t, y] of Q) { const v = R.get(t + L * 900000); if (v === undefined) continue; e.push((y - v) ** 2); if (v > 3) r.push(Math.abs(100 * (y - v) / v)); }
    r.sort((a, b) => a - b);
    console.log(`L=${L * 15} min : n=${e.length} RMSE=${Math.sqrt(e.reduce((a, b) => a + b, 0) / e.length).toFixed(2)} médian|%|=${r[Math.floor(r.length / 2)]?.toFixed(1)} part>50 %=${(100 * r.filter(v => v > 50).length / r.length).toFixed(1)} %`);
  }
  const gros = [];
  for (const [t, y] of Q) { const v = R.get(t); if (v > 0) gros.push({ t, y, v, e: Math.round(100 * (y - v) / v) }); }
  gros.sort((a, b) => Math.abs(b.e) - Math.abs(a.e));
  console.log("plus gros écarts relatifs :", gros.slice(0, 8).map(g => `${paris(g.t)} st=${g.v} corr=${g.y.toFixed(1)} ${g.e}%`).join(" ; "));
}
