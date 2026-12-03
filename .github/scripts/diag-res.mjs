import { readFileSync } from "node:fs";
const c = JSON.parse(readFileSync(process.argv[2], "utf8"));
console.log("decalage_horloge", JSON.stringify(c.decalage_horloge), "colocation", JSON.stringify(c.colocation));
for (const k of ["pm1", "pm25", "pm10", "co2"]) { const m = c.mesures[k]; console.log(k, JSON.stringify({ modele: m.modele, applique: m.applique, poids: m.poids, a: m.a, b: m.b, k: m.k, c: m.c, gain: m.gain_pct, etat: m.etat, rmse: m.rmse, rmse_brut: m.rmse_brut, validation: m.validation }).slice(0, 400)); }
