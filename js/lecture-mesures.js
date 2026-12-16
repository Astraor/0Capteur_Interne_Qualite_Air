/* js/lecture-mesures.js : 3) Lecture des mesures : appel de l'API, séries, pics, mesures isolées, pas de la moyenne.
   Script classique (pas un module) : il partage la portée globale avec les autres fichiers de js/, chargés dans l'ordre
   indiqué par les <script> de index.html. Ne pas changer cet ordre. */
// =====================================================================
// 3) LECTURE DES MESURES
// =====================================================================
let brutPossible = true;   // passe à false si le serveur refuse la requête sans "freq"

// Les erreurs de la page retiennent leur clé de traduction : le message se réécrit si la langue change.
// (Le message d'une erreur renvoyée par le serveur, lui, reste tel qu'il est écrit par le serveur.)
function erreurI18n(cle, vars) {
  const e = new Error(cle);
  e.i18n = { cle, vars };
  return e;
}
function texteErreur(erreur) {
  return (erreur && erreur.i18n) ? trad(erreur.i18n.cle, erreur.i18n.vars) : String((erreur && erreur.message) || erreur);
}

// Un appel à l'API. freq = "" : pas de moyenne côté serveur.
async function appelerApi(periode, freq) {
  if (lirePlage(periode)) {   // plage de dates : dates absolues
    const b = bornesPeriode(periode, Date.now());
    return appelerApiPlage(b.debut, b.fin, freq);
  }
  const params = new URLSearchParams({ start: periode });
  if (freq) params.set("freq", freq);
  return interrogerApi(params);
}

// Même appel, sur des dates absolues (ms). Le serveur accepte start / end au format ISO (sans millisecondes).
// Ses limites : 7 jours par requête en mesures brutes (sans freq), 31 jours avec une moyenne (freq).
const isoServeur = t => new Date(t).toISOString().replace(/\.\d{3}Z$/, "Z");
async function appelerApiPlage(debut, fin, freq) {
  if (!relaisRenseigne()) throw erreurI18n("err.cle");
  const params = new URLSearchParams({ start: isoServeur(debut), end: isoServeur(fin) });
  if (freq) params.set("freq", freq);
  return interrogerApi(params);
}

const relaisRenseigne = () => !URL_API.includes("A-REMPLACER");

// Adresse MAC réduite à ses 12 chiffres hexadécimaux en majuscules (le serveur l'enregistre ainsi : 5C013BF153BC)
const idCarte = id => String(id || "").replace(/[^0-9a-f]/gi, "").toUpperCase();
const ID_CARTE = idCarte(DEVICE_ID);
// Le serveur filtre par device_id. Si une réponse filtrée revient vide, on vérifie UNE fois sans le filtre : si la
// carte y figure, le serveur n'a pas reconnu l'adresse, et la page filtre alors elle-même.
let filtreServeur = !!ID_CARTE, filtreVerifie = false;
async function interrogerApi(params) {
  if (filtreServeur) params.set("device_id", ID_CARTE);
  let points = await lireApi(params);
  if (filtreServeur && !filtreVerifie && points.length === 0) {
    filtreVerifie = true;
    params.delete("device_id");
    const tous = await lireApi(params);
    if (tous.some(p => idCarte(p.device_id) === ID_CARTE)) {
      filtreServeur = false;
      points = tous;
    }
  } else if (points.length > 0) filtreVerifie = true;
  // filtre de la page, en plus : les mesures d'une autre carte du groupe (essais…) ne se mélangent jamais aux siennes
  return ID_CARTE ? points.filter(p => !p.device_id || idCarte(p.device_id) === ID_CARTE) : points;
}
async function lireApi(params) {
  let reponse;
  try {
    reponse = await fetch(URL_API + "?" + params);
  } catch (e) {
    throw erreurI18n("err.reseau");
  }
  let json;
  try {
    json = await reponse.json();
  } catch (e) {
    throw erreurI18n("err.illisible", { code: reponse.status });
  }
  if (!json.ok) {
    // Le serveur explique toujours l'erreur dans "message"
    const erreur = json.message ? new Error(json.message) : erreurI18n("err.serveur");
    erreur.serveur = true;
    throw erreur;
  }
  return json.points || [];
}

// ---- Rafraîchissement incrémental ----
// Toutes les 5 min, on ne redemande que ce qui est arrivé depuis la requête précédente (avec 2 min de recouvrement),
// au lieu de toute la période : quelques Ko au lieu de ~1,5 Mo pour 24 h de mesures brutes (l'API n'est pas compressée).
// Les mesures rejouées une par une après une coupure sont datées à leur RÉCEPTION : elles sont donc bien dans ce
// complément. Celles qui arrivent PAR LOTS sont datées à leur heure RÉELLE, donc avant le complément : tant que le
// complément en contient (champ x_retard_s, porté aussi par la mesure fraîche du lot), toute la période est rechargée.
// Une moyenne du serveur est datée à la fin de son intervalle : on repart du début de l'avant-dernier intervalle
// (aligné sur la grille du serveur), et la version complète d'un intervalle remplace sa version partielle.
let pointsBruts = null;   // { periode, freq, fin, points } : réponse brute du serveur, complétée à chaque passage
const RECOUVREMENT_MS = 2 * 60000;
const INCREMENTAL_MAX_MS = 30 * 60000;   // au-delà (onglet en veille longtemps…), on recharge tout
const clePoint = p => p.time + "|" + (p.device_id || "");

// freq réellement demandée au serveur pour la période ("" : points bruts)
function freqVoulue(periode) {
  const r = reglagesPeriode(periode);
  return (r.freq === "" && brutPossible) ? "" : (r.freq || r.secours);
}

async function chargerPoints(periode) {
  const debutRequete = Date.now();
  const p = pointsBruts;
  // plage de dates passée, déjà reçue (avec la même moyenne) : ses mesures ne changent plus, aucune requête
  if (p && p.periode === periode && p.freq === freqVoulue(periode) && periodeArchivee(periode, p.fin)) return p.points;
  if (p && p.periode === periode && p.freq === freqVoulue(periode) && debutRequete - p.fin < INCREMENTAL_MAX_MS) {
    const fms = p.freq ? enMs(p.freq) : 0;
    const depuis = p.freq ? Math.floor((p.fin - 2 * fms) / fms) * fms : p.fin - RECOUVREMENT_MS;
    const complement = await appelerApiPlage(depuis, debutRequete, p.freq);
    if (!complement.some(arriveParLot)) {
      const { points: nouveaux, fenetres } = await remplacerRejeus(complement, p.freq);
      // on oublie ce qui a été REÇU avant le début de la période (une mesure est toujours prise avant d'être reçue)
      const limite = bornesPeriode(periode, debutRequete).debut - fms;
      const tous = new Map();
      for (const x of p.points) {
        if (Date.parse(x.time) < limite) continue;
        if (!x._brut && dansFenetres(x, fenetres)) continue;   // moyenne remplacée par les mesures brutes de sa tranche
        tous.set(clePoint(x), x);
      }
      for (const x of nouveaux) tous.set(clePoint(x), x);
      pointsBruts = { periode, freq: p.freq, fin: debutRequete, points: [...tous.values()] };
      return pointsBruts.points;
    }
    // rattrapage par lots en cours : on recharge toute la période (ci-dessous)
  }
  const recus = await chargerMesures(periode);
  const freq = freqVoulue(periode);   // après : brutPossible et pasFinRefuse ont pu changer
  const { points } = await remplacerRejeus(recus, freq);
  pointsBruts = { periode, freq, fin: debutRequete, points };
  return points;
}

// ---- Moyennes du serveur pendant un rattrapage ----
// Le serveur fait ses moyennes (freq) par heure de RÉCEPTION, x_age_s compris. Pendant le rattrapage d'une coupure,
// une tranche mélange donc des mesures rejouées (prises des heures plus tôt) et des mesures fraîches : impossible de
// les remettre à leur heure. On repère ces tranches à leur x_age_s moyen (une mesure envoyée en direct a 0 à 12 s
// d'âge) et on redemande, pour elles seules, les mesures brutes, que heureReelle remet chacune à sa place.
// Les mesures brutes portent _brut: true ; les fenêtres remplacées sont renvoyées pour écarter les anciennes moyennes.
const AGE_MOYEN_REJEU_S = 30;
const dansFenetres = (x, fenetres) => {
  const t = Date.parse(x.time);
  return fenetres.some(f => t > f.debut && t <= f.fin);
};
async function remplacerRejeus(points, freq) {
  if (!freq) return { points, fenetres: [] };
  const pas = enMs(freq);
  const fenetres = [];
  points
    .filter(x => !x._brut && Number(x[CHAMP_AGE]) > AGE_MOYEN_REJEU_S)
    .map(x => Date.parse(x.time))
    .filter(Number.isFinite)
    .sort((a, b) => a - b)
    .forEach(fin => {   // une moyenne est datée à la FIN de sa tranche
      const der = fenetres[fenetres.length - 1];
      if (der && fin - pas <= der.fin) der.fin = fin;
      else fenetres.push({ debut: fin - pas, fin });
    });
  if (!fenetres.length) return { points, fenetres };
  const bruts = [];
  for (const f of fenetres) {
    // tranche > 7 jours (rattrapage interminable) : on s'en tient aux moyennes (limite du serveur en brut)
    if (f.fin - f.debut > TRANCHE_BRUTE_MS) continue;
    const recus = await appelerApiPlage(f.debut, Math.min(f.fin, Date.now()), "");
    recus.forEach(x => { if (dansFenetres(x, [f])) { x._brut = true; bruts.push(x); } });
  }
  const remplacees = fenetres.filter(f => f.fin - f.debut <= TRANCHE_BRUTE_MS);
  return { points: points.filter(x => x._brut || !dansFenetres(x, remplacees)).concat(bruts), fenetres: remplacees };
}

async function chargerMesures(periode) {
  if (!relaisRenseigne()) {
    throw erreurI18n("err.cle");
  }
  const reglages = reglagesPeriode(periode);
  const voulue = reglages.freq;
  const ordinaire = reglagesPeriodeBase(periode).freq;
  if (voulue !== "" && voulue !== ordinaire) {
    try {
      return await appelerApi(periode, voulue);
    } catch (e) {
      if (!e.serveur) throw e;
      pasFinRefuse = true;            // moyenne fine refusée (trop de points ?) : retour à la moyenne ordinaire du serveur
      console.warn("Moyenne " + voulue + " refusée par le serveur (" + e.message + ") : moyenne " + ordinaire + " à la place.");
      majMenuPas();
      return appelerApi(periode, ordinaire);
    }
  }
  if (voulue === "" && brutPossible) {
    try {
      return await appelerApi(periode, "");
    } catch (e) {
      if (!e.serveur) throw e;        // problème réseau : inutile de réessayer autrement
      brutPossible = false;           // le serveur veut un "freq" : on bascule sur la moyenne fine
      console.warn("Points bruts refusés par le serveur (" + e.message + ") : moyenne fine à la place.");
    }
  }
  return appelerApi(periode, voulue === "" ? reglages.secours : voulue);
}

// Une durée en secondes (x_age_s, x_retard_s) : null si absente ou invalide
function lireDuree(brut) {
  const v = (brut === null || brut === undefined || brut === "") ? NaN : Number(brut);
  return (Number.isFinite(v) && v >= 0 && v <= AGE_MAX_S) ? v : null;
}
// Le point est-il arrivé dans un lot ? (le serveur l'a alors enregistré à son heure réelle)
const arriveParLot = p => p[CHAMP_RETARD] !== undefined && p[CHAMP_RETARD] !== null && p[CHAMP_RETARD] !== "";

// Heure réelle d'un point : heure de réception (champ "time") moins x_age_s. Un point arrivé dans un lot est déjà à
// son heure réelle : son x_retard_s sert seulement à le compter comme rejoué.
// age = null si le point n'a ni l'un ni l'autre (la page garde alors l'heure du serveur).
function heureReelle(p) {
  const recu = new Date(p.time).getTime();
  if (!Number.isFinite(recu)) return null;
  const age = lireDuree(p[CHAMP_AGE]);
  if (age !== null) return { t: recu - age * 1000, age };
  return { t: recu, age: lireDuree(p[CHAMP_RETARD]) };
}

// Corrige l'heure de chaque point et ne garde que les mesures de la période, triées dans le temps.
// Renvoie { lus: [{ t, v: { pm25: 12.3… } }], rejouees, sansAge } ou null s'il ne reste rien.
// rejouees = DURÉE (ms) couverte par les mesures rejouées, pas un nombre : sur 7 jours, une moyenne de 5 min du serveur
// (un « point ») vaut une trentaine de mesures, alors que les mesures rejouées arrivent une par une (le serveur les
// moyenne avec les fraîches, donc la page redemande leurs mesures brutes). Leur NOMBRE n'était donc pas comparable au
// nombre de points affiché (une coupure d'un jour : ~8 600 mesures rejouées pour ~2 000 points sur la semaine).
// Une durée ne dépend pas du pas : « 14 h de mesures rejouées » veut dire la même chose sur 6 h, 24 h ou 7 jours.
// Elle est calculée APRÈS le filtre de période et le dédoublonnage (avant, les mesures prises avant la période et les
// copies d'une même mesure envoyée deux fois étaient comptées aussi).
// Ce travail n'est fait qu'une fois par requête : changer de pas ne fait ensuite que regrouper « lus ».
function lirePoints(points, periode, maintenant, freq) {
  const { debut, fin } = bornesPeriode(periode, maintenant);
  const noms = Object.keys(CHAMPS);
  const decalage = freq ? enMs(freq) : 0;
  const lus = [];
  let sansAge = 0;
  points.forEach(p => {
    // Moyenne du serveur : datée à la FIN de sa tranche, ramenée à son début (comme l'export CSV).
    // Mesure brute : heure de réception - x_age_s.
    const h = (decalage && !p._brut) ? { t: new Date(p.time).getTime() - decalage, age: 0 } : heureReelle(p);
    if (!h || !Number.isFinite(h.t)) return;
    if (h.age === null) sansAge++;
    const t = Math.min(h.t, maintenant);   // une horloge en avance ne crée pas de mesure « dans le futur »
    if (t < debut) return;                 // mesurée avant la période affichée
    if (fin < maintenant && t >= fin) return;   // plage de dates passée : mesurée après son dernier jour
    // v : valeurs affichées sur le graphe (corrigées si l'interrupteur « Mesures corrigées » est actif) ;
    // vc : valeurs corrigées dans tous les cas, pour les jauges, le verdict et l'indice (même objet que v quand l'interrupteur est actif)
    const v = {}, vc = correctionVoulue ? v : {};
    let utile = false;
    noms.forEach(k => {
      if (plausible(k, p[k])) {
        v[k] = corrigerMesure(k, p[k], p);
        if (!correctionVoulue) vc[k] = corrigerMesure(k, p[k], p, true);
        utile = true;
      }
    });
    if (utile) lus.push(Object.assign({ t, v, vc, d: p.device_id || "", r: h.age !== null && h.age > SEUIL_REJOUE_S }, donneesBrutes(p)));
  });
  if (lus.length === 0) return null;
  lus.sort((a, b) => a.t - b.t);
  const uniques = sansDoublons(lus);
  if (!decalage) ecarterIsoles(uniques);
  completerClasses(uniques);
  appliquerEnrichi(uniques);
  return { lus: uniques, rejouees: dureeRejouee(uniques), sansAge };
}

// ecarterIsoles, dureeRejouee, sansDoublons, marquerPics, regrouper… : js/logique/mesures.mjs (module ES)
let masquerPics = lireMemoire("masquer-pics") === true;

// Pour chaque champ : minimum et maximum sur la période (mesures non moyennées, donc indépendants du pas choisi)
// et « dernière mesure » = moyenne des mesures des FENETRE_DERNIERE_MS dernières minutes, datée de la plus récente.
// Les particules des pics locaux (marquerPics) n'y entrent pas : ni dans la dernière valeur, ni dans l'indice.
// cle : "v" (valeurs du graphe) ou "vc" (toujours corrigées : jauges, verdict). Sans vc, v.
function statistiques(lus, cle) {
  const stats = {};
  const val = (l, k) => ((cle === "vc" && l.vc) ? l.vc : l.v)[k];
  Object.keys(CHAMPS).forEach(k => {
    let min = Infinity, max = -Infinity, tDer = 0;
    for (let i = 0; i < lus.length; i++) {
      const x = estPic(lus[i], k) ? undefined : val(lus[i], k);
      if (x === undefined) continue;
      if (x < min) min = x;
      if (x > max) max = x;
      tDer = lus[i].t;
    }
    if (!tDer) return;
    let somme = 0, nb = 0;
    for (let i = lus.length - 1; i >= 0 && lus[i].t >= tDer - FENETRE_DERNIERE_MS; i--) {
      const x = estPic(lus[i], k) ? undefined : val(lus[i], k);
      if (x !== undefined) { somme += x; nb++; }
    }
    stats[k] = { min, max, derniere: { valeur: somme / nb, t: tDer } };
  });
  return stats;
}

// Pour chaque jauge (toujours, quel que soit l'interrupteur « Mesures corrigées » du graphe) : la mesure brute (dernière moyenne, min et max de la période, pics
// locaux exclus, comme statistiques()) et la valeur du modèle expérimental sur les mêmes dernières minutes.
// null quand rien n'est corrigé et que le modèle expérimental n'est pas disponible (la jauge a alors un seul repère).
function variantesDerniere(lus, stats) {
  if (!calibrageApplique() && !experimentalDisponible()) return null;
  const out = {};
  Object.keys(stats).forEach(k => {
    if (!SEUILS[k]) return;
    let min = Infinity, max = -Infinity, tDer = 0;
    for (const l of lus) {
      const x = estPic(l, k) ? undefined : l.b[k];
      if (x === undefined) continue;
      if (x < min) min = x;
      if (x > max) max = x;
      tDer = l.t;
    }
    if (!tDer) return;
    let sb = 0, nbB = 0, se = 0, nbE = 0;
    for (let i = lus.length - 1; i >= 0 && lus[i].t >= tDer - FENETRE_DERNIERE_MS; i--) {
      const l = lus[i];
      if (estPic(l, k)) continue;
      if (l.b[k] !== undefined) { sb += l.b[k]; nbB++; }
      if (l.e && estNombre(l.e[k])) { se += l.e[k]; nbE++; }
    }
    const brut = sb / nbB, cor = stats[k].derniere.valeur;
    // rien de corrigé pour cette mesure (autre carte, pas de calibrage) : pas de variante
    if (!nbB || Math.abs(brut - cor) < 1e-9 && !nbE) return;
    out[k] = { brut: { valeur: brut, min, max }, exp: nbE ? se / nbE : null };
  });
  return Object.keys(out).length ? out : null;
}

// ---------- Pas de la moyenne (menu « Pas ») ----------
// Pas proposés pour une période : pas plus fins que les données reçues, et un nombre de points raisonnable.
function pasPossibles(periode) {
  const r = reglagesPeriodeBase(periode);
  // points bruts (~30 s) : 1 min au plus fin ; sinon 1 min aussi (moyenne fine demandée au serveur), sauf refus du serveur
  const resolution = pasFinRefuse ? enMs(r.freq || "1m") : 60000;
  return PAS_CHOIX.filter(p => {
    const ms = enMs(p), n = r.duree / ms;
    return ms >= resolution && n >= POINTS_MIN_PAS && n <= POINTS_MAX_PAS;
  });
}
// Le pas réellement utilisé : celui choisi s'il convient à la période, sinon le pas automatique.
function pasEffectif(periode) {
  // tant que les mesures reçues sont plus grosses que le pas choisi (rechargement en cours), on garde le pas automatique
  const recu = cache && cache.periode === periode && cache.freq ? enMs(cache.freq) : 0;
  return (pasChoisi !== "auto" && pasPossibles(periode).includes(pasChoisi) && enMs(pasChoisi) >= recu) ? pasChoisi : reglagesPeriode(periode).moyenne;
}
function majMenuPas() {
  const menu = document.getElementById("pas");
  if (!menu) return;
  const possibles = pasPossibles(periodeActuelle);
  const options = [["auto", trad("pas.auto", { duree: libelleDuree(reglagesPeriode(periodeActuelle).moyenne) })]]
    .concat(possibles.map(p => {
      const n = Math.round(reglagesPeriodeBase(periodeActuelle).duree / enMs(p));
      return [p, n >= POINTS_ANNONCES ? trad("pas.avec_points", { duree: libelleDuree(p), n: nb(n) }) : libelleDuree(p)];
    }));
  menu.replaceChildren(...options.map(([valeur, texte]) => {
    const o = el("option", "", texte);
    o.value = valeur;
    return o;
  }));
  menu.value = possibles.includes(pasChoisi) ? pasChoisi : "auto";
}
