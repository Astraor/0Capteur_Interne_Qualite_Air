/* js/export-controles.js : Export CSV, dates précises, raccourcis, marque-page, graphe large.
   Script classique (pas un module) : il partage la portée globale avec les autres fichiers de js/, chargés dans l'ordre
   indiqué par les <script> de index.html. Ne pas changer cet ordre. */
// =====================================================================
// EXPORT CSV (bouton « Export CSV » de la barre collante)
// =====================================================================
// Période : celle affichée, une durée prédéfinie, tout l'historique, ou des jours choisis dans le calendrier.
// Le serveur AirCarto limite chaque requête à 7 jours en mesures brutes et à 31 jours avec une moyenne (freq), mais
// accepte des dates absolues : on découpe donc la période en tranches, demandées l'une après l'autre. Rien n'empêche
// ainsi d'exporter des mois entiers. Heures réelles des mesures (x_age_s appliqué aux mesures brutes).
// Une moyenne du serveur est datée à la FIN de son intervalle (15:00 pour 14:00-15:00) : on la ramène à son début.
// Marge d'1 h sous la limite : le relais arrondit la plage (début vers le bas, fin vers le haut, au pas de 5 min),
// donc une tranche de exactement 7 j (ou 31 j) arrivait chez AirCarto un peu plus longue -> 400. Les tranches se
// suivent sans trou ; le chevauchement éventuel est retiré plus bas (ensemble « vus »).
const MARGE_TRANCHE_MS = 3600000;
const TRANCHE_BRUTE_MS = 7 * 86400000 - MARGE_TRANCHE_MS;    // mesures brutes : 7 jours par requête au plus (limite du serveur)
const TRANCHE_MOY_MS = 31 * 86400000 - MARGE_TRANCHE_MS;     // avec une moyenne : 31 jours par requête au plus (limite du serveur)
const EXPORT_BRUT_MAX_MS = 31 * 86400000;     // mesures brutes dans un fichier : 31 jours au plus (~90 000 lignes)
const EXPORT_BRUT_LOCAL_MS = 7 * 86400000;    // jusqu'à 7 jours, les moyennes sont recalculées ici (heures exactes)
const RETARD_REJEU_MS = 4 * 86400000;         // une mesure rejouée arrive jusqu'à ~4 jours après avoir été prise (autonomie hors ligne de la carte)
const HISTORIQUE_VIDES_MAX = 3;               // début de l'historique : on s'arrête après 3 tranches de 31 jours vides
const HISTORIQUE_TRANCHES_MAX = 36;           // ... et en tout cas après ~3 ans
const JOUR_MS = 86400000;

let aideExport = { cle: "export.aide", vars: null, erreur: false };
function ecrireAideExport() {
  const aide = document.getElementById("export-aide");
  if (!aide) return;
  const a = aideExport;
  aide.textContent = a.n !== undefined ? tradp(a.cle, a.n, a.vars) : trad(a.cle, a.vars);
  aide.classList.toggle("erreur", a.erreur);
}
function messageExport(cle, erreur, vars, n) {
  aideExport = { cle, erreur: !!erreur, vars: vars || null, n };
  ecrireAideExport();
  if (erreur && typeof notifier === "function") notifier(n !== undefined ? tradp(cle, n, vars) : trad(cle, vars), { type: "erreur" });   // le bandeau garde la trace
}

const deux = n => String(n).padStart(2, "0");
// Date lisible dans le fichier (heure locale) : "2026-11-19 14:05:30"
function dateLocaleCsv(t) {
  const d = new Date(t);
  return d.getFullYear() + "-" + deux(d.getMonth() + 1) + "-" + deux(d.getDate()) + " "
    + deux(d.getHours()) + ":" + deux(d.getMinutes()) + ":" + deux(d.getSeconds());
}
function horodatageFichier(t) {
  const d = new Date(t);
  return "" + d.getFullYear() + deux(d.getMonth() + 1) + deux(d.getDate()) + "-" + deux(d.getHours()) + deux(d.getMinutes());
}

// minuit, jourDecale : js/logique/commun.mjs

// Une requête du serveur qui répond par une erreur 5xx (surcharge, réponse trop lourde) est refaite sur deux moitiés de
// la plage (jusqu'à 3 h), puis réessayée. Au plus 8 échecs par export : au-delà, l'erreur est remontée telle quelle.
async function appelerPlageSure(a, b, freq, budget) {
  try {
    return await appelerApiPlage(a, b, freq);
  } catch (e) {
    if (!e || !e.serveur || !/\b5\d\d\b/.test(e.message || "") || budget.echecs >= 8) throw e;
    budget.echecs++;
    if (b - a > 3 * 3600000) {
      const m = Math.floor((a + b) / 2);
      const debutPlage = await appelerPlageSure(a, m, freq, budget);
      return debutPlage.concat(await appelerPlageSure(m, b, freq, budget));
    }
    await new Promise(r => setTimeout(r, 1500 * budget.echecs));
    return appelerPlageSure(a, b, freq, budget);
  }
}

// Points bruts du serveur sur [debut, fin], tranche par tranche. progres(i, n) avant chaque requête.
async function chargerPlage(debut, fin, freq, progres) {
  const budget = { echecs: 0 };
  const tranche = freq ? TRANCHE_MOY_MS : TRANCHE_BRUTE_MS;
  const morceaux = [];
  for (let a = debut; a < fin; a += tranche) morceaux.push([a, Math.min(fin, a + tranche)]);
  const vus = new Set();   // un point pile sur la limite de deux tranches peut revenir deux fois
  const points = [];
  for (let i = 0; i < morceaux.length; i++) {
    if (progres) progres(i, morceaux.length);
    const recus = await appelerPlageSure(morceaux[i][0], morceaux[i][1], freq, budget);
    for (const p of recus) {
      const cle = p.time + "|" + (p.device_id || "");
      if (vus.has(cle)) continue;
      vus.add(cle);
      points.push(p);
    }
  }
  return points;
}

// Points du serveur -> mesures { t, v } dans [debut, fin], triées. Brut : heure réelle (x_age_s) ;
// moyenne du serveur : début de son intervalle.
function versMesures(points, freq, debut, fin, maintenant) {
  const decalage = freq ? enMs(freq) : 0;
  const noms = Object.keys(CHAMPS);
  const lus = [];
  points.forEach(p => {
    let t;
    if (freq && !p._brut) {
      t = new Date(p.time).getTime() - decalage;
      if (!Number.isFinite(t)) return;
    } else {
      const h = heureReelle(p);
      if (!h) return;
      t = h.t;
    }
    t = Math.min(t, maintenant);
    if (t < debut || t > fin) return;
    const v = {};
    let utile = false;
    noms.forEach(k => { if (plausible(k, p[k])) { v[k] = corrigerMesure(k, p[k], p); utile = true; } });
    if (utile) lus.push(Object.assign({ t, v, d: p.device_id || "" }, donneesBrutes(p)));
  });
  lus.sort((a, b) => a.t - b.t);
  const uniques = sansDoublons(lus);
  if (!decalage) ecarterIsoles(uniques);
  completerClasses(uniques);
  appliquerEnrichi(uniques);
  return uniques;
}

// Mesures de [debut, fin] pour l'export, au pas demandé ("" = mesures brutes).
async function mesuresExport(debut, fin, pas, maintenant, progres) {
  const duree = fin - debut;
  // (+ 2 h de tolérance : 31 jours entiers du calendrier peuvent compter une heure de plus au changement d'heure)
  if (!pas && duree > EXPORT_BRUT_MAX_MS + 2 * 3600000) throw erreurI18n("export.erreur_brut");
  let lus;
  // Mesures brutes déjà chargées par la page (6 h, 24 h…) et encore fraîches : aucune requête
  const affichee = cache ? bornesPeriode(cache.periode, maintenant) : null;
  const enCache = cache && cache.lus.length && !reglagesPeriode(cache.periode).freq
    && affichee.debut <= debut && Math.min(fin, maintenant) <= affichee.fin
    && (periodeArchivee(cache.periode, maintenant) || Date.now() - derniereMaj < RAFRAICHISSEMENT_MS + 60000);
  if (enCache) {
    lus = cache.lus.filter(l => l.t >= debut && l.t <= fin);
  } else if (!pas || duree <= EXPORT_BRUT_LOCAL_MS) {
    // Mesures brutes (moyennes recalculées ici si un pas est choisi). On lit un peu au-delà de la fin :
    // une mesure prise avant la fin mais rejouée après une coupure est arrivée plus tard au serveur.
    const points = await chargerPlage(debut, Math.min(maintenant, fin + RETARD_REJEU_MS), "", progres);
    lus = versMesures(points, "", debut, fin, maintenant);
  } else {
    // Longue période avec un pas : moyennes du serveur (1 h au plus large, regroupées ensuite à minuit local pour 1 j)
    const freq = enMs(pas) >= 3600000 ? "1h" : pas;
    const { points } = await remplacerRejeus(await chargerPlage(debut, fin, freq, progres), freq);
    lus = versMesures(points, freq, debut, fin, maintenant);
  }
  if (!enCache) marquerPics(lus, refDonnees);   // (mesures de la page : déjà marquées par afficherTout)
  if (!pas) return lus;
  // Moyennes de la valeur corrigée (v), de la valeur brute (b) et de l'humidité du NextPM (h) sur les mêmes cases :
  // l'export donne le brut et l'incertitude de chaque moyenne.
  const moy = regrouper(lus, enMs(pas));
  // (idem pour la température interne du NextPM et les classes de taille, moyennées sur les mesures qui en ont)
  const brut = regrouper(lus.map(l => {
    const extra = {};
    if (Number.isFinite(l.h)) extra._h = l.h;
    if (Number.isFinite(l.T)) extra._T = l.T;
    if (l.N) l.N.forEach((n, j) => { extra["_n" + j] = n; });
    return { t: l.t, v: Object.assign({}, l.b, extra), pic: l.pic };
  }), enMs(pas));
  return moy.map((c, i) => ({ c, i })).filter(o => o.c.p).map(o => {
    const bp = Object.assign({}, brut[o.i] && brut[o.i].p), h = bp._h, T = bp._T;
    const N = bp._n0 === undefined ? null : [0, 1, 2, 3, 4].map(j => bp["_n" + j]);
    delete bp._h; delete bp._T;
    for (let j = 0; j < 5; j++) delete bp["_n" + j];
    return { t: o.c.t, v: o.c.p, pic: !!o.c.pic, b: bp, h: h === undefined ? NaN : h, T: T === undefined ? NaN : T, N };
  });
}

// Date de la toute première mesure (ms), cherchée une seule fois : tranches de 31 jours en remontant le temps
// (moyennes d'1 jour : réponses très légères), jusqu'à HISTORIQUE_VIDES_MAX tranches vides d'affilée.
let promesseHistorique = null;
function debutHistorique() {
  if (!promesseHistorique) {
    promesseHistorique = (async () => {
      let fin = Date.now(), vides = 0, premier = null;
      for (let i = 0; i < HISTORIQUE_TRANCHES_MAX && vides < HISTORIQUE_VIDES_MAX; i++) {
        const debut = fin - TRANCHE_MOY_MS;
        const points = await appelerApiPlage(debut, fin, "1d");
        if (points.length) {
          vides = 0;
          points.forEach(p => {
            const t = new Date(p.time).getTime() - JOUR_MS;   // début de la journée moyennée
            if (Number.isFinite(t) && (premier === null || t < premier)) premier = Math.max(t, debut);
          });
        } else {
          vides++;
        }
        fin = debut;
      }
      return premier;   // null : aucune mesure du tout
    })();
    promesseHistorique.catch(() => { promesseHistorique = null; });   // échec réseau : on réessaiera
  }
  return promesseHistorique;
}

// Jours (1..31) d'un mois qui ont au moins une mesure, d'après les moyennes horaires du serveur (une requête par
// mois, gardée en mémoire ; le mois en cours est redemandé au bout de 5 min).
const joursMesures = new Map();   // "2026-10" -> { quand, promesse }
function joursAvecMesures(annee, mois) {
  const cle = annee + "-" + mois;
  const maintenant = Date.now();
  const debut = new Date(annee, mois, 1).getTime();
  const finMois = new Date(annee, mois + 1, 1).getTime();
  const connu = joursMesures.get(cle);
  if (connu && (finMois <= connu.quand || maintenant - connu.quand < RAFRAICHISSEMENT_MS)) return connu.promesse;
  let promesse;
  if (debut >= maintenant) {
    promesse = Promise.resolve(new Set());
  } else {
    promesse = chargerPlage(debut, Math.min(finMois, maintenant), "1h").then(points => {
      const jours = new Set();
      points.forEach(p => {
        const d = new Date(new Date(p.time).getTime() - 1);   // datée à la fin de l'heure : 1 ms avant = dans l'heure
        if (d.getFullYear() === annee && d.getMonth() === mois) jours.add(d.getDate());
      });
      return jours;
    });
    promesse.catch(() => joursMesures.delete(cle));
  }
  joursMesures.set(cle, { quand: maintenant, promesse });
  return promesse;
}

// Station de référence pour l'export : seulement sur la colocalisation (le capteur n'est comparable à la station que
// là), à la résolution quart d'heure (horaire sur une longue période). { ref } ; { ref: null, echec: true } si AtmoSud
// ne répond pas : le fichier est alors fait sans les colonnes station.
async function stationPourExport(debut, fin) {
  const l = periodesColoc();
  if (!l) return { ref: null };
  const d0 = Math.max(debut, Math.min(...l.map(p => p.debut)));
  const d1 = Math.min(fin, Math.max(...l.map(p => p.fin)), Date.now());
  if (!(d1 > d0)) return { ref: null };
  try {
    return { ref: await chargerRef(d0, d1, d1 - d0 > REF_QUART_MAX_MS ? 3600000 : 900000) };
  } catch (e) {
    return { ref: null, echec: true };
  }
}

// Construit le texte CSV. Colonnes : seulement les mesures présentes sur la période + l'indice ATMO (PM2.5 / PM10 / PM1).
function texteCsv(lignes, format, pas, ref) {
  const sep = format === "fr" ? ";" : ",";
  const virgule = format === "fr";
  const champs = Object.keys(CHAMPS).filter(k => lignes.some(l => l.v[k] !== undefined));
  const UNITES = { pm1: "ug_m3", pm25: "ug_m3", pm10: "ug_m3", co2: "ppm", temp: "C", hum: "pct" };
  // Mesures corrigées par le calibrage (si l'interrupteur est sur « corrigées ») : une colonne le dit, ligne par ligne
  const correction = correctionAppliquee()
    ? "calibrage " + String(calibrage.calcule_le || "").slice(0, 10) + " " + ((calibrage.station && calibrage.station.id) || STATION_REF.id)
      + champs.filter(k => coefCorrection(k, null, true)).map(k => " " + k + "=" + calibrage.mesures[k].modele
        + ((calibrage.mesures[k].experimental || {}).applique ? "+enrichi" : "") + "(w=" + calibrage.mesures[k].poids + ")").join("")
    : "";
  // Colonnes de métrologie (seulement si les mesures sont corrigées) : valeur brute, incertitude-type composée u_c et
  // incertitude élargie U (k = 2) de chaque grandeur corrigée, et l'humidité interne du NextPM qui entre dans la correction.
  const champsU = correction ? champs.filter(k => incertitudeDisponible(k)) : [];
  const champsBrut = correction ? champs.filter(k => coefCorrection(k, null, true) && lignes.some(l => l.b && l.b[k] !== undefined)) : [];
  const avecHum = lignes.some(l => Number.isFinite(l.h));
  // Pour recalculer l'étalonnage hors du site (tableur) : température interne du NextPM, classes de taille (particules
  // par litre, 5 tailles) et valeurs de la station de référence appariées aux lignes (seulement sur la colocalisation).
  const avecTemp = lignes.some(l => Number.isFinite(l.T));
  const avecClasses = lignes.some(l => l.N);
  const NOMS_CLASSES = ["n_0_3-0_5um_par_L", "n_0_5-1um_par_L", "n_1-2_5um_par_L", "n_2_5-5um_par_L", "n_5-10um_par_L"];
  const champsStation = ref ? ["pm1", "pm25", "pm10", "co2"].filter(k => ref.series[k] && ref.series[k].length) : [];
  const parTStation = {};
  champsStation.forEach(k => { parTStation[k] = new Map(ref.series[k].map(p => [p.t, p.v])); });
  const pasMs = pas ? enMs(pas) : 0;
  const valeurStation = (k, i) => {
    const a = lignes[i].t;
    if (!enColoc(a)) return "";
    if (pasMs >= ref.res) {   // case plus large que la station : moyenne des intervalles qui commencent dans la case
      const b = i + 1 < lignes.length ? lignes[i + 1].t : a + pasMs;
      let s = 0, n = 0;
      ref.series[k].forEach(p => { if (p.t >= a && p.t < b) { s += p.v; n++; } });
      return n ? s / n : "";
    }
    const v = parTStation[k].get(Math.floor(a / ref.res) * ref.res);   // intervalle de la station qui contient la mesure
    return v === undefined ? "" : v;
  };
  // Mesure isolée aberrante écartée (voir ecarterIsoles) : sa case reste vide, sa valeur d'origine est notée ici
  const avecEcartees = lignes.some(l => l.ecartes);
  // Pics locaux (voir « Pics locaux ») : gardés dans l'export, signalés par une colonne (1 = mesure ou moyenne concernée)
  const avecPics = lignes.some(l => l.pic);
  const entete = ["date_locale", "horodatage_utc"].concat(champs.map(k => k + "_" + UNITES[k]),
    champsBrut.map(k => k + "_brut_" + UNITES[k]), champsU.map(k => k + "_u_c_" + UNITES[k]), champsU.map(k => k + "_U_k2_" + UNITES[k]),
    avecHum ? ["hum_nextpm_pct"] : [], avecTemp ? ["temp_nextpm_C"] : [], avecClasses ? NOMS_CLASSES : [],
    champsStation.map(k => "station_" + k + "_" + UNITES[k]), ["indice_atmo_pm", "polluant_decisif"],
    avecPics ? ["pic_local"] : [], avecEcartees ? ["valeur_ecartee"] : [], correction ? ["correction"] : []);
  const nombre = (k, x) => {
    let t = x.toFixed(CHAMPS[k].decimales + (pas ? 1 : 0));   // une décimale de plus pour une moyenne
    return virgule ? t.replace(".", ",") : t;
  };
  const libre = (x, d) => { const t = Number(x).toFixed(d); return virgule ? t.replace(".", ",") : t; };
  const sortie = [entete.join(sep)];
  lignes.forEach((l, idx) => {
    // indice ATMO partiel de la ligne : sous-indice le plus dégradé entre PM2.5, PM10 et PM1 (seuils PM2.5)
    let pire = -1, nom = "";
    CHAMPS_INDICE.forEach(k => {
      if (l.v[k] === undefined) return;
      const i = indiceNiveau(k, l.v[k]);
      if (i > pire) { pire = i; nom = CHAMPS[k].nom; }
    });
    const inc = {};
    champsU.forEach(k => { if (l.b && l.b[k] !== undefined) inc[k] = incertitudeMesure(k, l.b[k], l.h); });
    const plus = (k, x) => { const t = x.toFixed(CHAMPS[k].decimales + 1); return virgule ? t.replace(".", ",") : t; };
    const cols = [dateLocaleCsv(l.t), new Date(l.t).toISOString()]
      .concat(champs.map(k => (l.v[k] === undefined ? "" : nombre(k, l.v[k]))))
      .concat(champsBrut.map(k => (l.b && l.b[k] !== undefined ? nombre(k, l.b[k]) : "")))
      .concat(champsU.map(k => (inc[k] ? plus(k, inc[k].u) : "")), champsU.map(k => (inc[k] ? plus(k, inc[k].U) : "")))
      .concat(avecHum ? [Number.isFinite(l.h) ? (virgule ? l.h.toFixed(1).replace(".", ",") : l.h.toFixed(1)) : ""] : [])
      .concat(avecTemp ? [Number.isFinite(l.T) ? (virgule ? l.T.toFixed(1).replace(".", ",") : l.T.toFixed(1)) : ""] : [])
      .concat(avecClasses ? NOMS_CLASSES.map((_, j) => (l.N ? libre(l.N[j], pas ? 1 : 0) : "")) : [])
      .concat(champsStation.map(k => { const v = valeurStation(k, idx); return v === "" ? "" : libre(v, k === "co2" ? 1 : 2); }))
      .concat([pire < 0 ? "" : NIVEAUX[pire].nom, nom], avecPics ? [l.pic ? "1" : ""] : [],
        avecEcartees ? [l.ecartes ? Object.keys(l.ecartes).map(k => k + "=" + (virgule ? String(l.ecartes[k]).replace(".", ",") : l.ecartes[k])).join(" ") : ""] : [], correction ? [correction] : []);
    // guillemets seulement si la cellule contient le séparateur, un guillemet ou un retour à la ligne
    sortie.push(cols.map(c => ((c.includes(sep) || /["\n]/.test(c)) ? '"' + c.replace(/"/g, '""') + '"' : c)).join(sep));
  });
  return "﻿" + sortie.join("\r\n") + "\r\n";   // BOM : Excel lit les accents (µ, é) correctement
}


// Fiche de métrologie téléchargée avec l'export quand les mesures sont corrigées : modèles, lois et paramètres utilisés,
// budget d'incertitude et hypothèses, pour pouvoir refaire le calcul (tableur) et le défendre.
function ficheMetrologie() {
  const fr = I18N.langue() === "fr";
  const L = (a, b) => (fr ? a : b);
  const n = (v, d) => (estNombre(v) ? String(Number(v.toFixed(d))) : "–");
  const out = [];
  const stationId = (calibrage.station && calibrage.station.id) || STATION_REF.id;
  out.push(L("FICHE DE MÉTROLOGIE – La Bonne M'Air", "METROLOGY SHEET – La Bonne M'Air"));
  out.push(L("Calibrage du ", "Calibration of ") + String(calibrage.calcule_le || "").slice(0, 16) + " UTC – " + L("référence : station ", "reference: station ") + stationId
    + " (" + ((calibrage.station && calibrage.station.nom) || STATION_REF.nom) + ", AtmoSud, ODbL)");
  out.push("");
  out.push(L("1. LOIS DE CORRECTION (x = valeur brute du capteur, y = valeur corrigée, h = humidité interne du NextPM en %)",
    "1. CORRECTION LAWS (x = raw sensor value, y = corrected value, h = NextPM internal humidity in %)"));
  out.push("  ratio            : y = a·x");
  out.push("  lineaire         : y = a·x + b");
  out.push("  lineaire_hr      : y = a·x + b + c·(h − h0)   " + L("(régression multiple, type correction EPA)", "(multiple regression, EPA-type correction)"));
  out.push("  hygroscopique    : y = a·x_sec + b,  x_sec = x / (1 + κ·aw/(1 − aw)),  aw = min(h, 95)/100   " + L("(loi de κ-Köhler : masse sèche des particules)", "(κ-Köhler law: dry particle mass)"));
  out.push("  ratio_sec        : y = a·x_sec   |   hygro_hr : y = a·x_sec + b + c·(h − h0)   " + L("(variantes à masse sèche : règle de trois sur masse sèche ; masse sèche + écart d'humidité)", "(dry-mass variants: rule of three on dry mass; dry mass + humidity residual)"));
  out.push("  quadratique      : y = a·x + b + q·x²   |   interaction : y = a·x + b + c·(h − h0) + dh·x·(h − h0)   |   complet : y = a·x_sec + q·x_sec² + b + c·(h − h0) + dh·x_sec·(h − h0)   " + L("(modèles étendus ; y plafonné à 5 × x ; pas de budget d'incertitude)", "(extended models; y capped at 5 × x; no uncertainty budget)"));
  out.push("  decalage (CO2)   : y = x + b");
  out.push("  proportionnel    : y = a·x,  a ∈ [0,8 ; 1,25]   |   lineaire_co2 : y = a·x + b,  a ∈ [0,8 ; 1,25]");
  out.push("  derive (CO2)     : y = x + b + g·(t − t_fin)/1 j,  |g| ≤ 10 ppm/j   " + L("(dérive lente ; appliqué : y = x + b, décalage estimé à la fin de la colocalisation)", "(slow drift; applied: y = x + b, offset estimated at the end of the co-location)"));
  out.push("  decalage_t       : y = x + b + e·(T − T0)   |   decalage_th : y = x + b + c·(h − h0) + e·(T − T0)   " + L("(T : température de l'air à la station de référence ; h : humidité interne du NextPM ; témoins de la comparaison, jamais appliqués : le capteur ne connaît pas la température de la station)", "(T: air temperature at the reference station; h: NextPM internal humidity; comparison benchmarks only, never applied: the sensor does not know the station temperature)"));
  out.push(L("  CO2 : valeur corrigée jamais sous 350 ppm (sauf si la mesure brute y est déjà).", "  CO2: corrected value never below 350 ppm (unless the raw value already is)."));
  out.push(L("  Progressivité : y = x + w·(f(x) − x), w ∈ [0, 1] minimise l'erreur des prédictions validées (coefficients publiés déjà « repliés »).",
    "  Progressive correction: y = x + w·(f(x) − x), w ∈ [0, 1] minimises the error of the cross-validated predictions (published coefficients are already folded)."));
  out.push(L("  Résultat final y ramené à ≥ 0 (concentrations).", "  Final y floored at 0 (concentrations)."));
  out.push("");
  out.push(L("2. MÉTHODE D'AJUSTEMENT ET DE CHOIX", "2. FITTING AND SELECTION METHOD"));
  out.push(L("  - Appariement horaire capteur/station (≥ 3 quarts d'heure sur 4, ≥ 10 min par quart d'heure).", "  - Hourly sensor/station pairing (≥ 3 of 4 quarter-hours, ≥ 10 min per quarter-hour)."));
  out.push(L("  - Régression robuste de Huber (moindres carrés repondérés, constante 1,345, échelle MAD).", "  - Huber robust regression (iteratively reweighted least squares, constant 1.345, MAD scale)."));
  out.push(L("  - Validation croisée « une tranche laissée de côté » : un jour (4 h avant 3 jours) est prédit par le modèle ajusté sur les autres.", "  - Leave-one-slice-out cross-validation: each day (4 h before 3 days) is predicted by the model fitted on the others."));
  out.push(L("  - Parcimonie : le modèle le plus simple est gardé sauf si un modèle plus riche réduit l'erreur validée d'au moins 3 %.", "  - Parsimony: the simplest model is kept unless a richer one cuts the validated error by at least 3 %."));
  out.push(L("    CO2 : règle stricte, un modèle doit battre d'au moins 3 % le décalage ET chacun des modèles qui ont moins de paramètres que lui ; dérive et température/humidité seulement à partir de 3 jours.",
    "    CO2: strict rule, a model must beat the offset AND every model with fewer parameters by at least 3 %; drift and temperature/humidity models only from 3 days on."));
  out.push(L("  - Application seulement si le gain d'erreur validée ≥ 10 % et si les coefficients restent dans des bornes physiques.", "  - Applied only if the validated-error gain is ≥ 10 % and coefficients stay within physical bounds."));
  out.push(L("  - Particules : une mesure isolée (> 2 × la médiane de ses 12 voisines à ±3 min ET ≥ 8 µg/m³ au-dessus, voisines immédiates non toutes deux hautes) est écartée des courbes et des moyennes ; sa valeur est notée dans la colonne valeur_ecartee. Les 3 dernières mesures ne sont pas jugées.",
    "  - Particles: an isolated reading (> 2 × the median of its 12 neighbours within ±3 min AND ≥ 8 µg/m³ above it, immediate neighbours not both high) is dropped from curves and averages; its value is kept in the valeur_ecartee column. The last 3 readings are not judged."));
  out.push(L("  - CO2 : heures où le capteur est figé (≥ 8 h, étendue ≤ 4 ppm alors que la station varie d'au moins 15 ppm) écartées.", "  - CO2: frozen-sensor hours (≥ 8 h, range ≤ 4 ppm while the station varies by ≥ 15 ppm) are excluded."));
  out.push("");
  out.push(L("3. BUDGET D'INCERTITUDE (GUM, JCGM 100 ; propagation par Monte-Carlo, JCGM 101)", "3. UNCERTAINTY BUDGET (GUM, JCGM 100; Monte-Carlo propagation, JCGM 101)"));
  out.push("  u_c² = gᵀ·Σ·g + s_res² + (u_ref,rel·y)²,   g = ∂y/∂(a, b, c) = (x_sec, 1, h − h0),   U = k·u_c,  k = 2");
  out.push(L("  - gᵀΣg (type A) : incertitude des coefficients ; Σ = covariance de (a, b, c) sur des tirages bootstrap des JOURS (heures d'un même jour corrélées).",
    "  - gᵀΣg (type A): coefficient uncertainty; Σ = covariance of (a, b, c) over bootstrap draws of whole DAYS (hours of one day are correlated)."));
  out.push(L("  - s_res (type A) : écart-type résiduel = RMSE de la validation croisée.", "  - s_res (type A): residual standard deviation = cross-validation RMSE."));
  out.push(L("  - u_ref,rel (type B) : incertitude-type relative de la station. HYPOTHÈSE, non mesurée ici : PM 12,5 % (objectif européen de qualité des données, 25 % élargie) ; CO2 1 %. À remplacer par la valeur du laboratoire de référence.",
    "  - u_ref,rel (type B): relative standard uncertainty of the station. ASSUMPTION, not measured here: PM 12.5 % (EU data quality objective, 25 % expanded); CO2 1 %. Replace with the reference laboratory's value."));
  out.push(L("  - Lignes moyennées : calculées sur les moyennes du brut et de l'humidité (s_res non divisé par √n : estimation prudente).", "  - Averaged rows: computed on the averages of raw value and humidity (s_res not divided by √n: conservative)."));
  out.push(L("  - Le modèle expérimental « enrichi » n'est pas couvert par ce budget : pas d'incertitude sur les grandeurs qu'il remplace.", "  - The experimental « enrichi » model is not covered by this budget: no uncertainty on the quantities it replaces."));
  out.push("");
  out.push(L("4. PARAMÈTRES UTILISÉS", "4. PARAMETERS USED"));
  Object.keys(calibrage.mesures).forEach(k => {
    const m = calibrage.mesures[k];
    if (!m) return;
    const ok = coefCorrection(k, null, true);
    out.push("  " + nomChamp(k) + " (" + k + ") : " + (ok ? L("corrigé", "corrected") : L("NON corrigé (mesure brute)", "NOT corrected (raw value)"))
      + " – " + L("modèle ", "model ") + (m.modele || "–") + ", w = " + n(m.poids, 2) + ", " + (m.heures || 0) + " h / " + (m.jours || 0) + " " + L("jours", "days") + ", " + (m.etat || "–"));
    if (ok) {
      out.push("      a = " + n(m.a, 4) + "  b = " + n(m.b, 3) + (k === "co2"
        ? (m.c || m.e ? "  c = " + n(m.c, 4) + "  h0 = " + n(m.h0, 1) + "  e = " + n(m.e, 4) + "  T0 = " + n(m.T0, 1)
            + (m.plage && m.plage.h && m.plage.T ? "  h ∈ [" + m.plage.h.join(" ; ") + "]  T ∈ [" + m.plage.T.join(" ; ") + "]" : "") : "")
          + (estNombre(m.g) ? "  g = " + n(m.g, 3) + " ppm/j" : "") : "  c = " + n(m.c, 4) + "  κ = " + n(m.k, 3) + "  h0 = " + n(m.h0, 1) + (m.q || m.dh ? "  q = " + n(m.q, 6) + "  dh = " + n(m.dh, 5) : "")));
      if (m.avant && m.apres) out.push("      " + L("RMSE vs station : brut ", "RMSE vs station: raw ") + n(m.avant.rmse, 2) + " → " + L("corrigé (validé) ", "corrected (validated) ") + n(m.apres.rmse, 2)
        + "  (" + L("gain ", "gain ") + n(m.gain_pct, 0) + " %)");
      const inc = m.incertitude;
      if (inc) {
        out.push("      s_res = " + n(inc.s_res, 3) + "  u_ref,rel = " + n(inc.u_ref_rel, 4) + "  k = " + (inc.k || 2) + "  " + L("tirages bootstrap ", "bootstrap draws ") + inc.tirages
          + " (" + inc.groupes + " " + L("jours/tranches", "days/slices") + ")");
        out.push("      " + L("Σ(a,b,c) = ", "Σ(a,b,c) = ") + JSON.stringify(inc.cov));
        if (inc.mc) out.push("      " + L("Validation Monte-Carlo en x = ", "Monte-Carlo check at x = ") + inc.mc.x + " : " + L("percentiles 2,5–97,5 % [", "2.5–97.5 % percentiles [") + inc.mc.p025 + " ; " + inc.mc.p975
          + "] " + L("contre gaussien ±2σ [", "vs Gaussian ±2σ [") + inc.mc.gauss_inf + " ; " + inc.mc.gauss_sup + "]");
        if (estNombre(inc.couverture_pct)) out.push("      " + L("Couverture observée : ", "Observed coverage: ") + inc.couverture_pct + " % " + L("des heures de colocalisation ont la station dans y ± U (95 % attendu)", "of co-location hours have the station within y ± U (95 % expected)")
          + ", U " + L("moyen ", "mean ") + n(inc.U_moyenne, 2));
      }
    }
  });
  out.push("");
  out.push(L("5. COLONNES DU CSV", "5. CSV COLUMNS"));
  out.push(L("  <grandeur>_<unité> : valeur corrigée ; <grandeur>_brut_<unité> : valeur du capteur ; _u_c_ : incertitude-type composée ; _U_k2_ : incertitude élargie (k = 2) ;",
    "  <quantity>_<unit>: corrected value; <quantity>_brut_<unit>: sensor value; _u_c_: combined standard uncertainty; _U_k2_: expanded uncertainty (k = 2);"));
  out.push(L("  hum_nextpm_pct : humidité interne du NextPM utilisée par la correction ; correction : date du calibrage, station, modèle et poids w de chaque grandeur.",
    "  hum_nextpm_pct: NextPM internal humidity used by the correction; correction: calibration date, station, model and weight w of each quantity."));
  out.push(L("  temp_nextpm_C : température interne du NextPM ; n_<taille>um_par_L : particules par litre dans les 5 classes de taille du NextPM (une mesure sur six, moyenne des mesures qui en ont si un pas est choisi) ; station_<grandeur>_<unité> : valeur de la station de référence sur la colocalisation (intervalle qui contient la ligne, ou moyenne des intervalles de la case).",
    "  temp_nextpm_C: NextPM internal temperature; n_<size>um_par_L: particles per litre in the NextPM's 5 size classes (one reading in six; mean of the readings that have them when a step is chosen); station_<quantity>_<unit>: reference station value during the co-location (interval containing the row, or mean of the intervals in the bin)."));
  out.push(L("  Seuils de l'indice ATMO : https://www.atmo-france.org/article/lindice-atmo", "  ATMO index thresholds: https://www.atmo-france.org/article/lindice-atmo"));
  return "﻿" + out.join("\r\n") + "\r\n";
}

function telecharger(nom, texte, type) {
  const blob = new Blob([texte], { type: type || "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = nom;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

// ---------- Calendrier « Dates précises » ----------
// Grille d'un mois (semaine du lundi au dimanche). Jour blanc : des mesures existent, on peut le choisir.
// Jour noir : aucune mesure (ou jour à venir), non sélectionnable. Premier clic = premier jour, second clic = dernier
// jour ; un clic avant le premier jour le remplace. Flèches du clavier : jour voisin ; Page préc. / suiv. : mois voisin.
// Deux calendriers sur la page : celui de l'export CSV (id "cal", avec heures) et celui du bouton « Sur mesure »
// (id "perso-cal" : sans heures ; tant qu'un seul jour est choisi, la plage va jusqu'à aujourd'hui).
// options : { id, heures: [id du champ de début, id du champ de fin] ou null, ouvert, surChoix(), maxJours }
const calendriersLangue = [];
function majCalendrierLangue() { calendriersLangue.forEach(f => f()); }
function creerCalendrier(options) {
  const o = Object.assign({ id: "cal", heures: null, ouvert: false, surChoix: () => {}, maxJours: 0 }, options);
  const racine = document.getElementById(o.id);
  const grille = document.getElementById(o.id + "-grille");
  const semaine = document.getElementById(o.id + "-semaine");
  const titre = document.getElementById(o.id + "-mois");
  const prec = document.getElementById(o.id + "-prec");
  const suiv = document.getElementById(o.id + "-suiv");
  const choix = document.getElementById(o.id + "-choix");
  const hDu = o.heures ? document.getElementById(o.heures[0]) : null;
  const hAu = o.heures ? document.getElementById(o.heures[1]) : null;
  if (!racine || !grille) return null;

  const auj = new Date();
  let vue = { annee: auj.getFullYear(), mois: auj.getMonth() };
  let debut = null, fin = null, survol = null;   // minuit (ms) des jours choisis
  let premierMois = null;                        // { annee, mois } de la première mesure, une fois connu
  let jours = null;                              // Set des jours mesurés du mois affiché (null : en cours)
  let erreur = null;
  let focusJour = null;                          // jour à reprendre au clavier après un nouveau rendu
  let jeton = 0;
  let boutons = [];

  const estDispo = t => {
    const d = new Date(t);
    return jours !== null && d.getFullYear() === vue.annee && d.getMonth() === vue.mois && jours.has(d.getDate()) && t <= Date.now();
  };
  const dateLongue = t => I18N.date(t, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const dateCourte = t => I18N.date(t, { day: "numeric", month: "short", year: "numeric" });

  function ecrireChoix() {
    choix.classList.toggle("erreur", !!erreur);
    if (erreur) { choix.textContent = trad("cal.erreur", { message: texteErreur(erreur) }); return; }
    if (debut === null) { choix.textContent = trad(jours === null ? "cal.chargement" : "cal.choisir_debut"); return; }
    if (o.ouvert && fin === null) {   // un seul jour choisi : jusqu'à aujourd'hui
      const n = Math.round((minuit(Date.now()) - debut) / JOUR_MS) + 1;
      choix.textContent = trad("plage.choisir_fin") + " " + tradp("plage.resume_ouvert", n, { du: dateCourte(debut), n: nb(n, 0) });
      choix.classList.toggle("erreur", o.maxJours > 0 && n > o.maxJours);
      return;
    }
    const dernier = fin === null ? debut : fin;
    const n = Math.round((dernier - debut) / JOUR_MS) + 1;
    choix.textContent = (fin === null && n === 1 ? trad("cal.choisir_fin") + " " : "")
      + tradp("cal.resume", n, { du: dateCourte(debut), au: dateCourte(dernier), n: nb(n, 0) });
    choix.classList.toggle("erreur", o.maxJours > 0 && n > o.maxJours);
  }

  // Construit la grille du mois affiché (état de chaque jour), puis la sélection.
  function rendre() {
    const avaitFocus = racine.contains(document.activeElement) && document.activeElement.classList.contains("cal-jour");
    const premierJour = new Date(vue.annee, vue.mois, 1);
    titre.textContent = I18N.date(premierJour.getTime(), { month: "long", year: "numeric" });
    const finVue = new Date(vue.annee, vue.mois + 1, 1).getTime();
    suiv.disabled = finVue > Date.now();
    prec.disabled = !!premierMois && (vue.annee < premierMois.annee || (vue.annee === premierMois.annee && vue.mois <= premierMois.mois));
    // jours de la semaine, du lundi au dimanche (5 janvier 2026 = un lundi)
    semaine.replaceChildren(...[0, 1, 2, 3, 4, 5, 6].map(i =>
      el("span", "", I18N.date(new Date(2026, 0, 5 + i).getTime(), { weekday: "short" }).replace(/\.$/, ""))));
    const decalage = (premierJour.getDay() + 6) % 7;   // lundi = 0
    const nbJours = new Date(vue.annee, vue.mois + 1, 0).getDate();
    const cases = [];
    for (let i = 0; i < decalage; i++) cases.push(el("span", "cal-hors"));
    boutons = [];
    const aujourdhui = minuit(Date.now());
    for (let j = 1; j <= nbJours; j++) {
      const t = new Date(vue.annee, vue.mois, j).getTime();
      const b = el("button", "cal-jour", String(j));
      b.type = "button";
      b.dataset.t = String(t);
      const dispo = estDispo(t);
      let etat;
      if (erreur) { b.classList.add("vide"); etat = trad("cal.inconnu"); }
      else if (jours === null && t <= Date.now()) { b.classList.add("attente"); etat = trad("cal.chargement"); }
      else if (!dispo) { b.classList.add("vide"); etat = trad("cal.vide"); }
      else etat = trad("cal.dispo");
      if (!dispo) b.setAttribute("aria-disabled", "true");
      if (t === aujourdhui) b.classList.add("auj");
      b.setAttribute("aria-label", trad("cal.aria_jour", { date: dateLongue(t), etat }));
      b.tabIndex = -1;
      boutons.push(b);
      cases.push(b);
    }
    grille.replaceChildren(...cases);
    majSelection(avaitFocus);
  }

  // Met à jour la sélection (premier / dernier jour, jours entre les deux) sans reconstruire la grille.
  function majSelection(garderFocus) {
    // (calendrier « Sur mesure » : un seul jour choisi = jusqu'à aujourd'hui, surligné comme tel)
    const finChoix = fin !== null ? fin : (debut !== null && survol !== null && survol >= debut ? survol
      : (o.ouvert && debut !== null ? Math.max(debut, minuit(Date.now())) : debut));
    boutons.forEach(b => {
      const t = Number(b.dataset.t);
      b.classList.toggle("dans", debut !== null && t >= debut && t <= finChoix);
      b.classList.toggle("debut", t === debut);
      b.classList.toggle("fin", finChoix !== null && t === finChoix);
      b.setAttribute("aria-pressed", String(t === debut || t === fin));
      b.tabIndex = -1;
    });
    // un seul jour atteignable au Tab : celui du clavier, sinon le choisi, sinon aujourd'hui, sinon le premier jour mesuré
    const cible = boutons.find(b => Number(b.dataset.t) === focusJour)
      || boutons.find(b => b.getAttribute("aria-pressed") === "true")
      || boutons.find(b => b.classList.contains("auj") && !b.hasAttribute("aria-disabled"))
      || boutons.find(b => !b.hasAttribute("aria-disabled"))
      || boutons[0];
    if (cible) {
      cible.tabIndex = 0;
      if (garderFocus) cible.focus({ preventScroll: true });
    }
    ecrireChoix();
  }

  function charger() {
    const ici = ++jeton;
    jours = null;
    erreur = null;
    rendre();
    joursAvecMesures(vue.annee, vue.mois).then(s => {
      if (ici !== jeton) return;
      jours = s;
      rendre();
    }, e => {
      if (ici !== jeton) return;
      erreur = e;
      rendre();
      if (typeof notifier === "function") notifier(trad("cal.erreur", { message: texteErreur(e) }), { type: "erreur" });
    });
  }

  function allerMois(n) {
    const d = new Date(vue.annee, vue.mois + n, 1);
    if (d.getTime() > Date.now()) return;
    if (premierMois && (d.getFullYear() < premierMois.annee || (d.getFullYear() === premierMois.annee && d.getMonth() < premierMois.mois))) return;
    vue = { annee: d.getFullYear(), mois: d.getMonth() };
    charger();
  }

  prec.addEventListener("click", () => allerMois(-1));
  suiv.addEventListener("click", () => allerMois(1));

  grille.addEventListener("click", e => {
    const b = e.target.closest(".cal-jour");
    if (!b || b.hasAttribute("aria-disabled")) return;
    const t = Number(b.dataset.t);
    if (debut === null || fin !== null || t < debut) { debut = t; fin = null; }
    else fin = t;
    focusJour = t;
    survol = null;
    majSelection(false);
    o.surChoix();
  });
  grille.addEventListener("pointerover", e => {
    if (debut === null || fin !== null || e.pointerType === "touch") return;
    const b = e.target.closest(".cal-jour");
    const t = b ? Number(b.dataset.t) : null;
    if (t !== survol) { survol = t; majSelection(false); }
  });
  grille.addEventListener("pointerleave", () => { if (survol !== null) { survol = null; majSelection(false); } });
  grille.addEventListener("keydown", e => {
    const b = e.target.closest(".cal-jour");
    if (!b) return;
    const pas = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
    if (e.key === "PageUp" || e.key === "PageDown") { e.preventDefault(); focusJour = null; allerMois(e.key === "PageUp" ? -1 : 1); return; }
    if (!pas) return;
    e.preventDefault();
    const t = jourDecale(Number(b.dataset.t), pas);
    const d = new Date(t);
    focusJour = t;
    if (d.getMonth() !== vue.mois || d.getFullYear() !== vue.annee) { allerMois(pas > 0 ? 1 : -1); return; }
    majSelection(true);
  });

  // Heure (minutes depuis minuit) d'un champ "HH:MM", ou la valeur par défaut
  const minutesDe = (champ, defaut) => {
    const m = /^(\d{1,2}):(\d{2})/.exec(champ.value || "");
    return m ? Number(m[1]) * 60 + Number(m[2]) : defaut;
  };

  calendriersLangue.push(() => { if (!racine.hidden) rendre(); });
  // Affiche le mois d'un jour (ms), sans changer le choix
  const montrer = t => {
    const d = new Date(t);
    if (d.getFullYear() !== vue.annee || d.getMonth() !== vue.mois) { vue = { annee: d.getFullYear(), mois: d.getMonth() }; charger(); }
    else majSelection(false);
  };

  return {
    ouvrir() {
      charger();
      // le mois de la première mesure borne le bouton « mois précédent »
      debutHistorique().then(t => {
        if (t === null) return;
        const d = new Date(t);
        premierMois = { annee: d.getFullYear(), mois: d.getMonth() };
        if (!racine.hidden) rendre();
      }, () => {});
    },
    // Jours choisis : { debut, dernier } (minuits locaux ; dernier = null si un seul clic), ou null si aucun jour n'est choisi
    jours() { return debut === null ? null : { debut, dernier: fin }; },
    // Choisit une plage (raccourcis « Hier », « Ce mois-ci »…) et affiche le mois de son début
    choisir(a, b) {
      debut = a; fin = (b === null || b === undefined) ? null : b; survol = null; focusJour = a;
      montrer(a);
    },
    // { debut, fin } en ms (heures comprises), ou null si aucun jour n'est choisi
    bornes() {
      if (debut === null) return null;
      const dernier = fin === null ? debut : fin;
      const a = new Date(debut); if (hDu) a.setMinutes(minutesDe(hDu, 0));
      const b = new Date(dernier); b.setMinutes(hAu ? minutesDe(hAu, 23 * 60 + 59) : 23 * 60 + 59, 59, 999);
      if (b.getTime() <= a.getTime()) return null;
      return { debut: a.getTime(), fin: b.getTime() };
    },
    focus() { const b = boutons.find(x => x.tabIndex === 0); if (b) b.focus(); else prec.focus(); },
  };
}

function initExport() {
  const boutonBarre = document.getElementById("bouton-export");
  const panneau = document.getElementById("export");
  if (!boutonBarre || !panneau) return;
  const choix = document.getElementById("export-periode");
  const champPas = document.getElementById("export-pas");
  const ok = document.getElementById("export-ok");
  const calRacine = document.getElementById("cal");
  const calendrier = creerCalendrier({ id: "cal", heures: ["export-h-du", "export-h-au"], surChoix: () => messageExport("export.aide") });
  let ouvertPar = null;
  messageExport("export.aide");

  const boutons = [boutonBarre];
  const majBoutons = () => boutons.forEach(b => b.setAttribute("aria-expanded", String(!panneau.hidden && b === ouvertPar)));
  const fermer = rendreLeFocus => {
    if (panneau.hidden) return;
    panneau.hidden = true;
    const b = ouvertPar;
    ouvertPar = null;
    majBoutons();
    if (rendreLeFocus && b) b.focus();
  };
  const majDates = () => {
    const dates = choix.value === "dates";
    if (calRacine) calRacine.hidden = !dates;
    if (dates && calendrier) calendrier.ouvrir();
  };
  const ouvrir = declencheur => {
    if (!panneau.hidden && ouvertPar === declencheur) { fermer(false); return; }
    const etaitFerme = panneau.hidden;
    panneau.hidden = false;
    ouvertPar = declencheur;
    majBoutons();
    majDates();
    if (etaitFerme) messageExport("export.aide");
    choix.focus({ preventScroll: true });
  };
  boutons.forEach(b => b.addEventListener("click", () => ouvrir(b)));
  panneau.addEventListener("keydown", e => { if (e.key === "Escape") fermer(true); });
  choix.addEventListener("change", () => {
    majDates();
    if (choix.value === "dates" && calendrier) calendrier.focus();
  });

  panneau.addEventListener("submit", async e => {
    e.preventDefault();
    if (ok.disabled) return;
    const maintenant = Date.now();
    const pas = champPas.value;
    const format = document.getElementById("export-format").value;
    ok.disabled = true;
    try {
      let bornes;
      if (choix.value === "tout") {
        messageExport("export.recherche");
        const premier = await debutHistorique();
        if (premier === null) { messageExport("export.vide", true); return; }
        bornes = { debut: premier, fin: maintenant };
      } else if (choix.value === "dates") {
        bornes = calendrier ? calendrier.bornes() : null;
        if (!bornes) { messageExport("export.erreur_dates", true); if (calendrier) calendrier.focus(); return; }
        bornes.fin = Math.min(bornes.fin, maintenant);
      } else if (choix.value === "affichee") {
        bornes = bornesPeriode(periodeActuelle, maintenant);
      } else {
        bornes = { debut: maintenant - Number(choix.value) * 60000, fin: maintenant };
      }
      messageExport("export.chargement");
      const progres = (i, n) => { if (n > 1) messageExport("export.progression", false, { i: nb(i + 1, 0), n: nb(n, 0) }); };
      const lignes = await mesuresExport(bornes.debut, bornes.fin, pas, maintenant, progres);
      if (!lignes.length) { messageExport("export.vide", true); return; }
      const nom = "labonnemair_" + horodatageFichier(bornes.debut) + "_" + horodatageFichier(bornes.fin)
        + (pas ? "_moy" + pas : "_brut") + ".csv";
      const station = await stationPourExport(bornes.debut, bornes.fin);
      telecharger(nom, texteCsv(lignes, format, pas, station.ref));
      if (correctionAppliquee()) setTimeout(() => telecharger(nom.replace(/\.csv$/, "_metrologie.txt"), ficheMetrologie(), "text/plain;charset=utf-8"), 400);
      messageExport(station.echec ? "export.fait_sans_station" : "export.fait", false, { n: nb(lignes.length, 0) }, lignes.length);
    } catch (erreur) {
      if (erreur && erreur.i18n && erreur.i18n.cle === "export.erreur_brut") { messageExport("export.erreur_brut", true); champPas.focus(); }
      else messageExport("export.erreur", true, { message: texteErreur(erreur) });
    } finally {
      ok.disabled = false;
    }
  });
}

// ---------- Raccourci « Sauter l’introduction » ----------
// Bouton flottant, visible une fois l'écran d'entrée (plein écran) passé, tant que la barre des mesures n'est pas
// atteinte et que le lien « Voir les mesures » du bandeau n'est pas à l'écran.
// Grands chiffres des cartes des points forts (« 1 000 ppm », « 2 capteurs »…) : une même taille pour toutes les
// cartes, la plus grande possible pour que le plus large (chiffre + unité) remplisse la largeur de sa carte. Recalculée
// quand la fenêtre change de taille, quand la langue change et quand la police est chargée (jamais pendant le défilement).
function initChiffresReel() {
  const piste = document.getElementById("reel-piste");
  if (!piste || !("ResizeObserver" in window)) return;
  const chiffres = [...piste.querySelectorAll(".atout-chiffre")];
  if (!chiffres.length) return;
  let attente = 0;
  const ajuster = () => {
    attente = 0;
    const taille = parseFloat(getComputedStyle(chiffres[0]).fontSize);
    const zone = document.createRange();
    let rapport = Infinity;
    chiffres.forEach(c => {
      zone.selectNodeContents(c);
      const large = zone.getBoundingClientRect().width;
      if (large > 0 && c.clientWidth > 0) rapport = Math.min(rapport, c.clientWidth / large);
    });
    if (!isFinite(rapport)) return;
    const voulue = Math.max(48, Math.min(taille * rapport * 0.97, window.innerHeight * 0.2, 170));
    if (Math.abs(voulue - taille) > 0.5) piste.style.setProperty("--taille-chiffre", voulue.toFixed(1) + "px");
  };
  const demander = () => { if (!attente) attente = requestAnimationFrame(ajuster); };
  new ResizeObserver(demander).observe(chiffres[0].parentElement);
  new MutationObserver(demander).observe(piste, { childList: true, subtree: true, characterData: true });   // langue changée
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(demander);
  demander();
}

// ---------- Marque-page : la page se rouvre là où on l'avait laissée ----------
// La position est mémorisée (sur cet appareil) quand on quitte ou recharge la page, et toutes les 2 s. Elle est écrite
// relativement à une grande section (le contenu change de hauteur selon l'écran et les données chargées) : section +
// décalage en pixels. À l'ouverture, on y retourne dès que la section existe, puis on RESTE dessus tant que la page
// finit de se charger (mesures, graphes, polices et écran de chargement changent sa hauteur) : la position est
// recalculée toutes les 150 ms et reposée si elle a bougé. On s'arrête dès que la personne agit sur la page (molette,
// toucher, clavier, clic, barre de défilement), 8 s après la fin de l'écran de chargement, ou à 20 s au plus.
// Tant que la position n'est pas retrouvée, on n'écrase pas la mémorisée (la page est encore tout en haut).
// Section masquée (l'introduction, aux visites suivantes) : on retombe sur la première section suivante qui est affichée.
// Pas de retour si l'adresse contient un #lien.
// ---------- Graphe sur toute la largeur (ordinateur) ----------
// Le graphe du chapitre 03 grandit avec le DÉFILEMENT, comme les chiffres de l'introduction : la scène du graphe est
// épinglée en haut de la fenêtre (voir « Chapitre du graphe (03), en scène » dans css/controle.css) et, pendant que la
// piste défile derrière elle, --p (0 à 1) grandit : le graphe s'étire jusqu'aux bords de la fenêtre. En remontant, il se
// resserre. Aucun clic n'est nécessaire. La hauteur ne change jamais (la page ne saute pas). Redessiner Chart.js à chaque
// image serait lourd (texte, courbes, aperçu) : pendant le mouvement, son dessin est donc simplement étiré (transformation
// GPU) et le redessin net n'a lieu qu'une fois, quand la largeur ne bouge plus (60 ms). Les à-coups de la molette sont
// absorbés : on ne fait que suivre une valeur.
function initGrapheLarge() {
  const section = document.getElementById("chapitre-air");
  const pc = window.matchMedia ? window.matchMedia("(min-width: 900px) and (min-height: 540px)") : null;
  const main = document.querySelector("main");
  const canvas = document.getElementById("graphe-air");
  const piste = document.getElementById("air-piste");
  if (!section || !pc || !main || !canvas || !piste) return;
  const FRAC = 0.6;        // part de la course où le graphe atteint sa largeur maximale ; le reste est un palier épinglé
  const sobre = () => document.documentElement.classList.contains("mouvement-reduit");
  let p = 0, appliquee = 0, raf = 0, calme = 0, gele = false, dernierT = 0;
  let hautScene = 8;       // où la scène s'épingle (--haut-scene, CSS), relu à chaque changement de taille
  const regler = () => {   // bords de la fenêtre par rapport au contenu normal de la page (mesurés sur <main>)
    const cs = getComputedStyle(main), r = main.getBoundingClientRect();
    hautScene = parseFloat(getComputedStyle(section).getPropertyValue("--haut-scene")) || 8;
    section.style.setProperty("--elar-g", Math.max(0, r.left + parseFloat(cs.paddingLeft)) + "px");
    section.style.setProperty("--elar-d", Math.max(0, document.documentElement.clientWidth - (r.right - parseFloat(cs.paddingRight))) + "px");
  };
  // progression voulue d'après le défilement : 0 tant que la scène n'est pas épinglée, 1 aux trois quarts de la course
  // de la piste, courbe douce entre les deux
  const voulue = () => {
    if (!pc.matches || section.hidden) return 0;
    const defile = hautScene - piste.getBoundingClientRect().top;     // pixels défilés depuis l'épinglage
    const scene = piste.firstElementChild;
    const course = Math.max(1, piste.offsetHeight - (scene ? scene.offsetHeight : 0));   // longueur de défilement de la piste, scène épinglée
    const q = Math.max(0, Math.min(1, defile / (course * FRAC)));
    return q * q * (3 - 2 * q);
  };
  // Chart.js appelle chart.resize() à chaque changement de largeur : suspendu pendant le mouvement. (Le graphe est
  // détruit et recréé à chaque redessin : on s'assure à chaque image que celui en cours est bien suspendu.)
  const suspendre = chart => {
    if (!chart) return;
    if (!chart.__resizeOrigine) {
      chart.__resizeOrigine = chart.resize.bind(chart);
      chart.resize = (...a) => { if (chart.__gele) return undefined; return chart.__resizeOrigine(...a); };
    }
    chart.__gele = true;
  };
  const figer = () => {
    if (gele) return;
    gele = true;
    section.classList.add("largeur-gele");
  };
  const degeler = () => {
    if (!gele) return;
    gele = false;
    section.classList.remove("largeur-gele");
    canvas.style.transform = "";
    const chart = graphes["graphe-air"];
    if (chart && chart.__resizeOrigine) { chart.__gele = false; chart.__resizeAttente = false; chart.__resizeOrigine(); }
    window.dispatchEvent(new Event("largeur-fin"));
  };
  const etirer = () => {
    const chart = graphes["graphe-air"], zone = canvas.parentElement;
    if (!gele || !chart || !chart.width || !zone) return;
    suspendre(chart);
    canvas.style.transform = "scaleX(" + (zone.clientWidth / chart.width).toFixed(4) + ")";
  };
  // Un simple étirement devient flou si le mouvement dure : le graphe est donc redessiné net régulièrement pendant le
  // mouvement, à un rythme qui s'adapte au temps que prend un redessin (jamais plus d'un dixième de la durée), l'étirement
  // ne comblant que l'écart restant (quelques %, invisible). Le redessin final a lieu à l'arrêt.
  let dernierRedessin = 0, coutRedessin = 40;
  const redessiner = t => {
    const chart = graphes["graphe-air"];
    if (!gele || !chart || !chart.__resizeOrigine || t - dernierRedessin < Math.max(120, coutRedessin * 6)) return;
    // tant que l'étirement reste sous 2 % (invisible), inutile de redessiner : le mouvement reste fluide
    const zone = canvas.parentElement;
    if (zone && chart.width && Math.abs(zone.clientWidth / chart.width - 1) < 0.02) return;
    const debut = performance.now();
    chart.__resizeOrigine();
    coutRedessin = performance.now() - debut;
    dernierRedessin = t;
    etirer();
  };
  function image(t) {
    raf = 0;
    const v = voulue(), dt = Math.min(64, t - (dernierT || t - 16));
    dernierT = t;
    // suit la valeur voulue avec une inertie (≈ 120 ms) : absorbe les à-coups de la molette ; sans animation : tout ou rien
    p = sobre() ? Math.round(v) : p + (v - p) * (1 - Math.exp(-dt / 130));
    if (Math.abs(v - p) < 0.01) p = v;     // écart de quelques pixels : on y est, le redessin net peut venir tout de suite
    if (Math.abs(p - appliquee) > 0.0004 || (p === v && p !== appliquee)) {
      figer();
      appliquee = p;
      section.style.setProperty("--p", p.toFixed(4));
      etirer();
      redessiner(t);
    }
    if (p !== v) raf = requestAnimationFrame(image);
    else { dernierT = 0; clearTimeout(calme); calme = setTimeout(degeler, 60); }
  }
  const lancer = () => {
    clearTimeout(calme);
    calme = setTimeout(degeler, 300);     // filet de sécurité si la boucle s'arrête
    if (!raf) raf = requestAnimationFrame(image);
  };
  // ---------- Petit verrou à l'élargissement maximal ----------
  // Une fois le graphe déployé au maximum (q = 1), le défilement s'y arrête un court instant : molette, pavé tactile et
  // clavier ne dépassent pas ce point en un seul geste (et le même verrou retient aussi la remontée). Il reste bref et
  // jamais piégeant : il se relâche après une pause du geste, ou au plus ~2 s, et un nouveau geste passe toujours.
  // Au doigt ou à la barre de défilement (défilement natif), un graphe laissé à mi-largeur est ramené doucement au plus
  // proche des deux états (resserré ou déployé) quand le mouvement s'arrête.
  const reperes = () => {
    const scene = piste.firstElementChild;
    const course = Math.max(1, piste.offsetHeight - (scene ? scene.offsetHeight : 0));
    const debut = window.scrollY + piste.getBoundingClientRect().top - hautScene;
    return { debut, course, max: debut + course * FRAC, fin: debut + course };
  };
  // Point où le geste doit s'arrêter, ou null. En descendant : le déploiement maximal. En remontant (depuis les chapitres
  // suivants) : l'arrivée sur la scène épinglée, graphe déjà déployé, pour y rester avant de le resserrer.
  const arretDe = (sens, y, pas, r) => {
    // Pas de limite de distance : un geste lancé de loin qui franchirait le point (défilement rapide) s'y arrête aussi.
    if (sens > 0) return y < r.max - 2 && y + pas >= r.max - 2 ? r.max : null;
    return y > r.fin + 2 && y - pas <= r.fin + 2 ? r.fin : null;
  };
  const verrouPossible = () => {
    const r = document.documentElement.classList;
    return pc.matches && !section.hidden && !sobre() && !window.__cranAnime && !r.contains("jeu-actif") && !r.contains("gate-ouvert");
  };
  let vise = null, arretPos = null, yPrec = window.scrollY, animVerrou = 0, tenuJusqua = 0, tenuDebut = 0, tenuSens = 0, dernierWheel = 0, dernierePoussee = 0, geste = 0, doigtPose = false, boutonPose = false, minuterieSnap = 0;
  let dernierSensWheel = 0;
  const tenir = (sens, pos, t, duree) => { tenuSens = sens; tenuDebut = t; tenuJusqua = t + duree; arretPos = pos; vise = pos; };
  const arreterAnim = () => { if (animVerrou) { cancelAnimationFrame(animVerrou); animVerrou = 0; } };
  const allerDoucement = cible => {
    arreterAnim();
    const depart = window.scrollY, ecart = cible - depart;
    if (Math.abs(ecart) < 2) return;
    const duree = Math.min(380, 180 + Math.abs(ecart) * 0.35);
    let t0 = -1;
    const pas = t => {
      if (t0 < 0) t0 = t;
      const k = Math.min(1, (t - t0) / duree), e = 1 - Math.pow(1 - k, 3);
      window.scrollTo({ top: Math.round(depart + ecart * e), behavior: "instant" });
      animVerrou = k < 1 ? requestAnimationFrame(pas) : 0;
    };
    animVerrou = requestAnimationFrame(pas);
  };
  window.addEventListener("wheel", e => {
    if (e.defaultPrevented || e.ctrlKey || !e.deltaY || Math.abs(e.deltaX) > Math.abs(e.deltaY) || !verrouPossible()) return;
    arreterAnim();
    geste = performance.now();
    const t = geste, sens = e.deltaY > 0 ? 1 : -1;
    const force = Math.abs(e.deltaY) * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? window.innerHeight : 1);
    const pause = t - dernierWheel >= 160;
    const decroit = force <= dernierePoussee * 1.05;
    const enchaine = !pause && sens === dernierSensWheel;
    dernierWheel = t; dernierePoussee = force; dernierSensWheel = sens;
    // verrou en cours : retient la même direction (élan qui retombe compris), puis se relâche
    if (t < tenuJusqua && sens === tenuSens) {
      const fraiche = pause && t - tenuDebut > 800;       // nouveau geste après une vraie pause : on laisse passer
      const elan = !pause && decroit && t - tenuDebut < 2000;
      if (!fraiche && (elan || t - tenuDebut < 800)) { e.preventDefault(); return; }
      tenuJusqua = 0;
    }
    // Défilement doux du navigateur : pendant un geste rapide, window.scrollY est en retard sur la destination (les crans
    // précédents ne sont pas encore joués). On raisonne donc sur la destination visée, cumulée cran après cran.
    const yReel = window.scrollY, r = reperes();
    const y = enchaine && vise !== null ? (sens > 0 ? Math.max(yReel, vise) : Math.min(yReel, vise)) : yReel;
    const cible = arretDe(sens, y, force, r);
    if (cible !== null) {
      e.preventDefault();
      tenir(sens, cible, t, 2000);
      window.scrollTo({ top: Math.round(cible), behavior: "instant" });   // coupe aussi l'animation de défilement en cours
      return;
    }
    vise = y + sens * force;
  }, { passive: false });
  window.addEventListener("keydown", e => {
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || !verrouPossible()) return;
    const cible = e.target;
    if (cible && cible.closest && cible.closest("input, select, textarea, [contenteditable], button, a")) return;
    const espace = e.key === " " || e.key === "Spacebar";
    let sens = 0, pas = 0;
    if (e.key === "ArrowDown") { sens = 1; pas = 40; }
    else if (e.key === "ArrowUp") { sens = -1; pas = 40; }
    else if (e.key === "PageDown" || (espace && !e.shiftKey)) { sens = 1; pas = window.innerHeight * 0.9; }
    else if (e.key === "PageUp" || (espace && e.shiftKey)) { sens = -1; pas = window.innerHeight * 0.9; }
    if (!sens) return;
    geste = performance.now();
    const y = window.scrollY, r = reperes();
    if (e.repeat && geste < tenuJusqua && sens === tenuSens && geste - tenuDebut < 1000) { e.preventDefault(); return; }
    const arret = arretDe(sens, y, pas, r);
    if (arret !== null) {
      e.preventDefault();
      allerDoucement(Math.round(arret));
      tenir(sens, arret, geste, 1000);
    }
  });
  window.addEventListener("touchstart", () => { doigtPose = true; geste = performance.now(); arreterAnim(); }, { passive: true });
  ["touchend", "touchcancel"].forEach(n => window.addEventListener(n, () => { doigtPose = false; geste = performance.now(); }, { passive: true }));
  window.addEventListener("mousedown", () => { boutonPose = true; arretPos = null; geste = performance.now(); arreterAnim(); }, { passive: true });
  window.addEventListener("mouseup", () => { boutonPose = false; geste = performance.now(); }, { passive: true });
  // Filet de sécurité, au défilement : un geste très rapide qui a quand même franchi le point d'arrêt (élan, crans déjà
  // partis) est ramené dessus ; et pendant la première partie du blocage, la page n'en repart pas.
  window.addEventListener("scroll", () => {
    const y = window.scrollY, avant = yPrec;
    yPrec = y;
    if (animVerrou || doigtPose || boutonPose || !verrouPossible()) return;
    const t = performance.now();
    if (arretPos !== null && t - tenuDebut < 800 && (tenuSens > 0 ? y > arretPos + 2 : y < arretPos - 2)) {
      window.scrollTo({ top: Math.round(arretPos), behavior: "instant" });
      yPrec = Math.round(arretPos);
      return;
    }
    if (t - dernierWheel > 300 || t < tenuJusqua) return;   // seulement juste après un coup de molette, hors blocage
    const sens = y > avant ? 1 : y < avant ? -1 : 0;
    if (!sens) return;
    const arret = arretDe(sens, avant, Math.abs(y - avant), reperes());
    if (arret !== null) {
      tenir(sens, arret, t, 2000);
      window.scrollTo({ top: Math.round(arret), behavior: "instant" });
      yPrec = Math.round(arret);
    }
  }, { passive: true });
  window.addEventListener("scroll", () => {
    clearTimeout(minuterieSnap);
    minuterieSnap = setTimeout(() => {
      if (doigtPose || boutonPose || animVerrou || !verrouPossible() || performance.now() - geste > 1800) return;   // seulement après un geste de la personne
      const r = reperes(), q = (window.scrollY - r.debut) / (r.course * FRAC);
      if (q > 0.04 && q < 0.96) allerDoucement(Math.round(q < 0.5 ? r.debut : r.max));
    }, 220);
  }, { passive: true });

  regler();
  let vuePrec = -1;
  window.addEventListener("scroll", () => {
    const v = voulue();
    if (Math.abs(v - vuePrec) < 0.0005 && p === v) return;   // rien à suivre (graphe déjà en place, ou page loin de la scène)
    vuePrec = v;
    lancer();
  }, { passive: true });
  window.addEventListener("resize", () => { regler(); lancer(); });
  const change = () => lancer();
  if (pc.addEventListener) pc.addEventListener("change", change); else if (pc.addListener) pc.addListener(change);
  window.addEventListener("load", change);
  lancer();
}

// Marque-page par chapitre : on retient le numéro du chapitre en cours (01, 02…), pas la position exacte dans la page.
// À la visite suivante, la page revient au début de ce chapitre, comme un clic sur son repère du sommaire. Comme les
// mesures arrivent après l'affichage (les chapitres apparaissent et la page s'allonge), le retour est refait tant que la
// page bouge, puis s'arrête dès que la personne agit (molette, toucher, clavier, clic) ou après quelques secondes.
function initMarquePage() {
  const CLE = "chapitre-page", VALIDITE_MS = 30 * 86400000;
  const ORDRE = ["hero", "chapitre-mesures", "chapitre-air", "thum", "aller-plus-loin"];   // 00 (introduction) n'est pas mémorisé
  try { if ("scrollRestoration" in history) history.scrollRestoration = "manual"; } catch (e) { /* tant pis */ }
  try { localStorage.removeItem("position-page"); } catch (e) { /* ancien marque-page (position exacte) abandonné */ }
  const visible = el => !!el && !el.hidden && el.offsetHeight > 0;
  let enAttente = false;   // retour en cours : on ne réécrit pas la mémoire
  const noter = () => {
    if (enAttente) return;
    try {
      const id = sommaire.actif;
      if (!ORDRE.includes(id) || window.scrollY < 80) localStorage.removeItem(CLE);
      else localStorage.setItem(CLE, JSON.stringify({ id, t: Date.now() }));
    } catch (e) { /* stockage bloqué : pas de marque-page */ }
  };
  let minuteurNote = 0;
  window.addEventListener("scroll", () => { clearTimeout(minuteurNote); minuteurNote = setTimeout(noter, 500); }, { passive: true });
  window.addEventListener("pagehide", noter);
  document.addEventListener("visibilitychange", () => { if (document.hidden) noter(); });

  // Les liens du sommaire laissent « #chapitre-… » dans l'adresse : sans nettoyage, le rechargement croirait à un lien
  // partagé et ignorerait le marque-page. On retire donc ces ancres (celles de nos chapitres uniquement).
  const chapitreDeAncre = h => (h === "piste" ? "hero" : ORDRE.includes(h) ? h : null);
  const nettoyer = () => {
    if (!chapitreDeAncre(location.hash.slice(1))) return;
    try { history.replaceState(history.state, "", location.pathname + location.search); } catch (e) { /* tant pis */ }
  };
  window.addEventListener("hashchange", nettoyer);
  const ancre = chapitreDeAncre(location.hash.slice(1));
  if (location.hash && !ancre) return;   // autre ancre (#recap…) : lien précis, on le respecte
  let m = null;
  try { m = JSON.parse(localStorage.getItem(CLE)); } catch (e) { /* illisible */ }
  if (ancre) { m = { id: ancre, t: Date.now() }; nettoyer(); }   // lien vers un chapitre : on l'y ramène, adresse propre
  if (!m || !ORDRE.includes(m.id) || Date.now() - m.t > VALIDITE_MS) return;
  enAttente = true;
  const racine = document.documentElement;
  const arreter = e => {
    // un clic sur l'écran de chargement (pour le passer) n'est pas un geste sur la page
    if (racine.classList.contains("charge-led") || (e && e.target && e.target.closest && e.target.closest("#chargement-led"))) return;
    fini();
  };
  const evenements = ["wheel", "touchstart", "keydown", "pointerdown"];
  let fin = false, minuterie = 0;
  const fini = () => {
    if (fin) return;
    fin = true; enAttente = false;
    clearTimeout(minuterie);
    evenements.forEach(e => window.removeEventListener(e, arreter, true));
    noter();
  };
  evenements.forEach(e => window.addEventListener(e, arreter, { capture: true, passive: true }));
  const debut = Date.now();
  let finVoile = 0;   // instant où l'écran de chargement est parti
  // haut du chapitre : l'accueil est épinglé dans sa piste, on vise le haut de la piste (comme le repère 01)
  const hautDe = id => {
    const el = document.getElementById(id === "hero" ? "piste" : id);
    return visible(el) ? Math.round(el.getBoundingClientRect().top + window.scrollY) : null;
  };
  const cible = tard => {
    let h = hautDe(m.id);
    if (h !== null || !tard) return h;
    // chapitre toujours absent après l'attente (pas de données) : premier chapitre affiché qui suit
    for (let k = ORDRE.indexOf(m.id) + 1; k < ORDRE.length && h === null; k++) h = hautDe(ORDRE[k]);
    return h;
  };
  const essayer = () => {
    if (fin) return;
    const maintenant = Date.now();
    if (!racine.classList.contains("charge-led") && !finVoile) finVoile = maintenant;
    if (maintenant - debut > 20000 || (finVoile && maintenant - finVoile > 8000)) { fini(); return; }
    const haut = cible(finVoile && maintenant - finVoile > 5000);
    if (haut !== null) {
      const maxi = document.documentElement.scrollHeight - window.innerHeight;
      // page pas encore assez haute : on attend qu'elle grandisse (les mesures arrivent)
      if (maxi >= haut - 2 && Math.abs(window.scrollY - haut) > 2) {
        try { window.scrollTo({ top: haut, behavior: "instant" }); } catch (e) { window.scrollTo(0, haut); }
      }
    }
    minuterie = setTimeout(essayer, 150);
  };
  essayer();
}

function initAllerMesures() {
  const bouton = document.getElementById("aller-mesures");
  const cible = document.getElementById("mesures");
  if (!bouton || !cible || !("IntersectionObserver" in window)) return;
  const lienBandeau = document.querySelector(".hero .descendre");
  let avant = true;          // la barre des mesures est encore plus bas dans la page
  let lienVisible = false;
  const maj = () => { bouton.hidden = !avant || lienVisible; };
  new IntersectionObserver(([e]) => {
    avant = !e.isIntersecting && e.boundingClientRect.top > 0;
    maj();
  }, { rootMargin: "0px 0px -35% 0px" }).observe(cible);
  if (lienBandeau) new IntersectionObserver(([e]) => { lienVisible = e.isIntersecting; maj(); }).observe(lienBandeau);
  bouton.addEventListener("click", () => {
    const y = cible.getBoundingClientRect().top + window.scrollY;
    // loin (plusieurs écrans d'animations) : saut direct ; sinon défilement doux
    const direct = reduit() || Math.abs(y - window.scrollY) > window.innerHeight * 3;
    try { window.scrollTo({ top: y, behavior: direct ? "instant" : "smooth" }); }
    catch (err) { window.scrollTo(0, y); }
    const periode = cible.querySelector(".periode.actif") || cible.querySelector("button");
    if (periode) periode.focus({ preventScroll: true });
  });
}
