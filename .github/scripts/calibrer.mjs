// Calibrage du capteur contre la station AtmoSud où il est installé : lancé par .github/workflows/pages.yml à chaque
// publication du site, toutes les heures pendant une colocalisation et chaque nuit sinon ; il écrit calibration.json
// dans le site publié. Aucun commit.
//
//   node .github/scripts/calibrer.mjs _site/calibration.json
//   node .github/scripts/calibrer.mjs --utile      (workflow : la publication horaire est-elle utile ? -> GITHUB_OUTPUT)
//
// 1. Lit calibration/colocation.json : station, carte, périodes où le capteur était à côté de la station.
// 2. Mesures de la station : API ouverte d'AtmoSud (quart d'heure, licence ODbL), par tranches de 7 jours.
// 3. Mesures du capteur : relais Cloudflare du site (mesures brutes, tranches d'1 jour), ou AirCarto directement si le
//    secret AIRCARTO_CLE est fourni. Heure réelle de chaque mesure (x_age_s), comme le site.
// 4. Calcul : voir calibrage-calcul.mjs (appariement, modèles, régression robuste, validation croisée par jour).
// 5. Échec (réseau, API) : on republie le calibrage déjà en ligne, pour ne jamais perdre une correction valable ;
//    sinon un fichier « indisponible ». Le script ne fait jamais échouer la publication du site.
// 6. comparaison.json, à côté de calibration.json : tous les modèles de correction comparés sur la colocalisation
//    (Récap'air « Longchamp » du site, voir comparerModeles). Calculé à part : une erreur ici ne touche jamais au
//    calibrage. Échec du calcul : la comparaison déjà en ligne est republiée.
import { readFileSync, writeFileSync, appendFileSync } from "node:fs";
import { dirname, join } from "node:path";
import * as C from "./calibrage-calcul.mjs";

const SORTIE = process.argv[2] || "calibration.json";
const CONFIG = "calibration/colocation.json";
const API_ATMOSUD = "https://api.atmosud.org/observations/stations/mesures";
const API_AIRCARTO = "https://api.aircarto.fr/iut-amu/data";
const CODES = { "68": "pm1", "39": "pm25", "24": "pm10", "17": "co2", "54": "temp_ref" };   // codes ISO des polluants (AtmoSud) ; 54 = température de l'air (°C), variable T des modèles témoins decalage_t / decalage_th du CO2
const JOUR_MS = 86400000;
const QUART_MS = 900000;
const TRANCHE_REF_MS = 7 * JOUR_MS;
const TRANCHE_CAPTEUR_MS = JOUR_MS;
const REJEU_MAX_MS = 4 * JOUR_MS;   // une mesure rejouée après une coupure arrive jusqu'à ~4 j plus tard au serveur
const AGE_MAX_S = 31 * 86400;

const iso = t => new Date(t).toISOString().replace(/\.\d{3}Z$/, "Z");
const MARGE_APRES_FIN_MS = 24 * 3600000;   // après la fin d'une colocalisation, encore 24 h de recalculs horaires

// Publication horaire (cron « 17 * * * * » et « 47 * * * * ») : utile seulement pendant une colocalisation (le calibrage change à chaque
// heure de mesures communes) ; sinon le site n'est pas republié pour rien. Les autres déclenchements publient toujours.
if (process.argv[2] === "--utile") {
  let active = false;
  try {
    const cfg = JSON.parse(readFileSync(CONFIG, "utf8"));
    const maintenant = Date.now();
    active = (cfg.periodes || []).some(p => {
      const d = Date.parse(p.debut), f = p.fin ? Date.parse(p.fin) : Infinity;
      return d <= maintenant && maintenant < f + MARGE_APRES_FIN_MS;
    });
  } catch (e) { /* configuration illisible : pas de publication horaire */ }
  // créneaux horaires (« 17 * * * * » et « 47 * * * * ») : toute tâche planifiée dont l'heure est « * »
  const horaire = process.env.GITHUB_EVENT_NAME === "schedule" && /^\d+ \* \* \* \*$/.test(process.env.CRON || "");
  const publier = !horaire || active;
  console.log(horaire ? `Publication horaire : ${publier ? "colocalisation en cours" : "aucune colocalisation, rien à faire"}.`
                      : "Publication demandée.");
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `publier=${publier}\n`);
  process.exit(0);
}

async function lireJson(url, essais = 3) {
  let derniere;
  for (let i = 0; i < essais; i++) {
    try {
      const rep = await fetch(url, { signal: AbortSignal.timeout(60000), headers: { "User-Agent": "la-bonne-mair-calibrage" } });
      if (!rep.ok) throw new Error("HTTP " + rep.status + " sur " + new URL(url).host);
      return await rep.json();
    } catch (e) {
      derniere = e;
      await new Promise(r => setTimeout(r, 2000 * (i + 1)));
    }
  }
  throw derniere;
}

// Où lire les mesures du capteur : AirCarto (avec la clé du groupe) ou le relais du site (adresse lue dans js/config.js).
function sourceCapteur() {
  if (process.env.AIRCARTO_CLE) return { url: API_AIRCARTO, cle: process.env.AIRCARTO_CLE.trim() };
  const m = /const\s+URL_API\s*=\s*"(https:\/\/[^"]+)"/.exec(readFileSync("js/config.js", "utf8"));
  if (!m) throw new Error("adresse du relais introuvable dans js/config.js");
  return { url: m[1], cle: "" };
}

async function mesuresStation(station, debut, fin) {
  const sortie = [];
  for (let a = debut; a < fin; a += TRANCHE_REF_MS) {
    const params = new URLSearchParams({
      station_id: station, polluant_id: Object.keys(CODES).join(","), temporalite: "quart-horaire", format: "json",
      date_debut: iso(a).replace("Z", "+00:00"), date_fin: iso(Math.min(fin, a + TRANCHE_REF_MS)).replace("Z", "+00:00"),
    });
    const json = await lireJson(API_ATMOSUD + "?" + params);
    for (const m of json.mesures || []) {
      const champ = CODES[m.polluant_id];
      // L'API d'AtmoSud date chaque moyenne par la FIN de sa période (malgré le nom « date_debut ») : la moyenne horaire
      // « 20:00 » est celle des quarts d'heure datés 19:15 à 20:00. t = début du quart d'heure, comme les cases du capteur.
      const t = Date.parse(m.date_debut) - QUART_MS;
      // valeurs « validée » et « non encore validée » (pré-validation automatique) ; les invalidées sont écartées
      if (!champ || m.valeur === null || !Number.isFinite(t) || /invalid/i.test(m.validation || "")) continue;
      sortie.push({ t, champ, valeur: Number(m.valeur) });
    }
  }
  return sortie;
}

async function mesuresCapteur(src, carte, debut, fin) {
  const vus = new Set(), sortie = [];
  for (let a = debut; a < fin; a += TRANCHE_CAPTEUR_MS) {
    const params = new URLSearchParams({ start: iso(a), end: iso(Math.min(fin, a + TRANCHE_CAPTEUR_MS)) });
    if (carte) params.set("device_id", carte);
    if (src.cle) params.set("key", src.cle);
    const json = await lireJson(src.url + "?" + params);
    if (!json.ok) throw new Error("serveur des mesures : " + (json.message || "réponse refusée"));
    for (const p of json.points || []) {
      const cle = p.time + "|" + (p.device_id || "");
      if (vus.has(cle)) continue;
      vus.add(cle);
      const recu = Date.parse(p.time);
      const age = Number(p.x_age_s);
      const t = Number.isFinite(age) && age >= 0 && age <= AGE_MAX_S ? recu - age * 1000 : recu;
      const nb = k => (p[k] === null || p[k] === undefined || p[k] === "" ? NaN : Number(p[k]));
      const classes = C.CLASSES.map(nb);
      sortie.push({
        t, pm1: nb("pm1"), pm25: nb("pm25"), pm10: nb("pm10"), co2: nb("co2"), hum: nb("x_hum_pm"), temp: nb("x_temp_pm"),
        classes: classes.every(Number.isFinite) ? classes : undefined,
        statut: Number.isFinite(nb("npm_status")) ? nb("npm_status") : undefined,
        uptime: nb("uptime"),
      });
    }
    await new Promise(r => setTimeout(r, 1100));   // le relais accepte 60 requêtes par minute
  }
  return sortie;
}

async function calculer() {
  const cfg = JSON.parse(readFileSync(CONFIG, "utf8"));
  const maintenant = Date.now();
  const periodes = (cfg.periodes || [])
    .map(p => ({ debut: Date.parse(p.debut), fin: p.fin ? Date.parse(p.fin) : Infinity }))
    .filter(p => Number.isFinite(p.debut) && p.debut < maintenant);
  if (!periodes.length) throw new Error("aucune période de colocalisation dans " + CONFIG);
  const debut = Math.min(...periodes.map(p => p.debut));
  const finRef = Math.min(maintenant, Math.max(...periodes.map(p => p.fin)));
  const finCapteur = Math.min(maintenant, finRef + REJEU_MAX_MS);
  const carte = (cfg.carte || "").replace(/[^0-9A-Fa-f]/g, "").toUpperCase();

  const [ref, points] = [await mesuresStation(cfg.station, debut, finRef), await mesuresCapteur(sourceCapteur(), carte, debut, finCapteur)];
  console.log(`Station ${cfg.station} : ${ref.length} valeurs ; capteur : ${points.length} mesures.`);
  const { quarts, heures, episodes } = C.apparier(points, ref, periodes);
  if (episodes) console.log(`Particules : ${episodes} quart(s) d'heure avec un épisode local (pic bien au-dessus de la médiane), écartés du calibrage.`);
  // capteur de CO2 figé (valeur constante alors que la station varie) : ces heures ne disent rien de l'air, on les écarte
  heures.co2 = C.ecarterCapteurFige(heures.co2, "co2");
  const mesures = {};
  for (const champ of [...C.CHAMPS_PM, "co2"]) mesures[champ] = C.calibrerGrandeur(champ, heures[champ]);
  if (heures.co2.exclues) mesures.co2.exclues = heures.co2.exclues;
  if (heures.co2.exclues) console.log(`CO2 : capteur figé vers ${heures.co2.exclues.valeur} ppm pendant ${heures.co2.exclues.heures} h, heures écartées.`);
  const toutesHeures = Object.values(heures).flatMap(h => h.t);
  const date = iso(maintenant);
  const resultat = {
    format: 1,
    forme: "y = ax + b",   // a = pente, b = ordonnée à l'origine (le site ignore un fichier d'une autre forme)
    calcule_le: date,
    station: { id: cfg.station, nom: cfg.nom_station || cfg.station, source: "AtmoSud", licence: "ODbL" },
    capteur: carte || null,
    colocation: {
      periodes: cfg.periodes,
      premiere_heure: toutesHeures.length ? iso(Math.min(...toutesHeures)) : null,
      derniere_heure: toutesHeures.length ? iso(Math.max(...toutesHeures)) : null,
      quarts_apparies: quarts.length,
    },
    methode: {
      pas: "1h", quart_minutes_min: C.MINUTES_MIN, quarts_par_heure_min: C.QUARTS_MIN,
      heures_min: C.HEURES_MIN, heures_valide: C.HEURES_VALIDE, gain_min_pct: 100 * C.GAIN_MIN,
      regression: "Huber (IRLS)", validation: `croisée par jour (avant 3 jours : par tranches de ${C.BLOC_COURT_H} h)`,
      correction: "progressive : y = x + w·(f(x) − x), w choisi sur les prédictions validées (coefficients publiés déjà mélangés)",
      incertitude: "GUM : u_c² = gᵀΣg + s_res² + (u_ref,rel·y)², U = 2·u_c ; Σ = covariance de (a, b, c) par bootstrap des jours (200 tirages, graine fixe), s_res = RMSE validé, u_ref,rel = hypothèse (PM 12,5 %, CO2 1 %), validation Monte-Carlo (percentiles / gaussien) et couverture observée",
      co2: "candidats : decalage (y = x + b), proportionnel (y = a·x), lineaire_co2 (y = a·x + b), derive (y = x + b + g·(t − t_fin), appliqué en y = x + b), decalage_t (+ e·(T − T0)) et decalage_th (+ c·(h − h0) + e·(T − T0)), T = température de la station, h = humidité du NextPM, témoins de la comparaison, jamais appliqués ; pente bornée [0,8 ; 1,25], parcimonie stricte (3 % contre chaque modèle plus simple), plancher 350 ppm",
      experimental: "enrichi : y = ax + b + c·(h − h0) + d·x·(f − f0) + e·(T − T0), f = part des particules < 1 µm (classes de taille), T = température du NextPM",
    },
    decalage_horloge: C.diagnosticDecalage(quarts),
    mesures,
  };
  // carte : lisible par tous les programmes de la carte ; carte_etendu : calibrage complet, pour les cartes à jour (relais)
  const blocs = C.blocsCarte(mesures, date.slice(0, 10));
  resultat.carte = blocs.carte;
  if (blocs.etendu) resultat.carte_etendu = blocs.etendu;
  // heures appariées, gardées pour la comparaison des modèles (non écrites dans calibration.json)
  Object.defineProperty(resultat, "_heures", { value: heures, enumerable: false });
  return resultat;
}

function urlPubliee() {
  const depot = process.env.GITHUB_REPOSITORY || "";
  const [proprio, nom] = depot.split("/");
  return proprio && nom ? `https://${proprio.toLowerCase()}.github.io/${nom}/calibration.json` : null;
}

let resultat;
try {
  resultat = await calculer();
  for (const [k, m] of Object.entries(resultat.mesures)) {
    console.log(`${k} : ${m.etat}${m.applique ? " (appliqué à " + Math.round(100 * m.poids) + " %, " + m.modele + ", gain " + m.gain_pct + " %)" : ""} — ${m.heures} h sur ${m.jours} j${m.raison ? " — " + m.raison : ""}`);
    const x = m.experimental;
    if (x) console.log(`   expérimental : ${x.etat}, ${x.heures} h sur ${x.jours} j${x.gain_brut_pct !== undefined ? ", erreur −" + x.gain_brut_pct + " % / brut" + (x.gain_actuel_pct !== null ? ", " + (x.gain_actuel_pct >= 0 ? "−" : "+") + Math.abs(x.gain_actuel_pct) + " % / calibrage actuel" : "") : ""}${x.raison ? " — " + x.raison : ""}`);
  }
} catch (e) {
  console.log("::warning::Calibrage non recalculé : " + e.message);
  const url = urlPubliee();
  try {
    if (!url) throw new Error("adresse du site inconnue");
    resultat = await lireJson(url, 2);
    if (resultat.format !== 1) throw new Error("calibrage publié illisible");
    resultat.derniere_tentative = { date: iso(Date.now()), erreur: e.message };
    console.log("Calibrage déjà en ligne republié tel quel.");
  } catch (e2) {
    resultat = { format: 1, calcule_le: iso(Date.now()), indisponible: true, erreur: e.message, mesures: {}, carte: { v: 0 } };
  }
}
writeFileSync(SORTIE, JSON.stringify(resultat, null, 1) + "\n");
console.log("Écrit : " + SORTIE);

// ---------- Comparaison des modèles (Récap'air « Longchamp ») ----------
const SORTIE_COMPARAISON = join(dirname(SORTIE), "comparaison.json");
try {
  let comp = null;
  if (resultat._heures) {
    comp = {
      format: 1,
      calcule_le: resultat.calcule_le,
      station: resultat.station,
      capteur: resultat.capteur,
      colocation: resultat.colocation,
      mesures: {},
    };
    for (const champ of [...C.CHAMPS_PM, "co2"]) {
      const c = C.comparerModeles(champ, resultat._heures[champ], resultat.mesures[champ]);
      if (!c) continue;
      comp.mesures[champ] = c;
      const liste = Object.entries(c.modeles).map(([m, x]) => `${m} ${x.rmse}`).join(", ");
      console.log(`Comparaison ${champ} (${c.heures} h, validation par ${c.validation}) : erreur ${liste}`
        + (c.enrichi ? ` ; enrichi ${c.enrichi.enrichi.rmse} contre ${c.enrichi.base} ${c.enrichi.simple.rmse} sur ${c.enrichi.heures} h` : ""));
    }
  } else {
    // calibrage non recalculé : la comparaison déjà en ligne est republiée telle quelle
    const url = urlPubliee();
    if (url) {
      try {
        comp = await lireJson(url.replace(/calibration\.json$/, "comparaison.json"), 2);
        if (!comp || comp.format !== 1) comp = null;
        else console.log("Comparaison déjà en ligne republiée telle quelle.");
      } catch (e) { comp = null; }
    }
  }
  if (comp) {
    writeFileSync(SORTIE_COMPARAISON, JSON.stringify(comp) + "\n");
    console.log("Écrit : " + SORTIE_COMPARAISON);
  } else console.log("Comparaison des modèles : rien à publier.");
} catch (e) {
  console.log("::warning::Comparaison des modèles non publiée : " + e.message);
}
