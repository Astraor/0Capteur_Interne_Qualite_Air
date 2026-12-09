/* js/logique/mesures.mjs : mesures isolées aberrantes, durée rejouée, doublons, pics locaux, regroupement par pas de temps.
   Module ES, sans accès au DOM. Il est chargé par js/logique/pont.mjs, qui rend ses fonctions et constantes disponibles
   aux scripts classiques de js/ (même noms qu'avant) ; les tests (tests/) l'importent directement. */
import { minuit, jourDecale } from "./commun.mjs?v=20261209c";

// Durée couverte par les mesures rejouées : chaque mesure rejouée compte jusqu'à la suivante, au plus ECART_REJEU_MAX_MS
// (au-delà, c'est un vrai trou : il n'est pas compté). 2 min > 60 s, le plus long rythme de la carte (batterie, rattrapage).
export const ECART_REJEU_MAX_MS = 2 * 60000;

// ---------- Mesures isolées aberrantes (particules) ----------
// Le canal PM10 du NextPM compte peu de grosses particules par seconde : il lance de temps en temps UNE mesure très haute
// (ex. 53,7 µg/m³ entre deux séries à 14), alors que PM1 et PM2.5 ne bougent pas. Corrigée (×1,3), elle s'affichait à
// +350 % de la station. Une mesure est écartée si, pour une même grandeur de particules :
//   - elle dépasse de plus de 2 fois la médiane de ses voisines (±6 mesures, à 3 min au plus) ET de 8 µg/m³ au moins ;
//   - ses voisines immédiates ne sont pas, TOUTES DEUX, aussi hautes (un vrai pic dure plusieurs mesures : il reste).
// Les moyennes horaires comparées à la station n'en sont presque pas changées (RMSE de la validation croisée : PM10 2,40
// → 2,42, PM2.5 1,12 → 1,10) : cela nettoie les points affichés, pas le calibrage. Les 3 dernières mesures ne sont pas
// jugées (leur voisinage n'est pas complet) ; seules les mesures brutes (pas de moyenne du serveur) sont concernées.
export const ISOLE = { champs: ["pm1", "pm25", "pm10"], facteur: 2, ecartMin: 8, voisins: 6, fenetreMs: 180000, minVoisins: 8, nonJugees: 3 };
export function ecarterIsoles(lus) {
  const n = lus.length;
  let total = 0;
  const marques = [];
  ISOLE.champs.forEach(k => {
    for (let i = 0; i < n - ISOLE.nonJugees; i++) {
      const x = lus[i].b && lus[i].b[k];
      if (x === undefined) continue;
      const vois = [];
      for (let j = Math.max(0, i - ISOLE.voisins); j <= Math.min(n - 1, i + ISOLE.voisins); j++) {
        const y = j !== i && lus[j].b ? lus[j].b[k] : undefined;
        if (y !== undefined && Math.abs(lus[j].t - lus[i].t) <= ISOLE.fenetreMs) vois.push(y);
      }
      if (vois.length < ISOLE.minVoisins) continue;
      vois.sort((a, b) => a - b);
      const m = vois.length % 2 ? vois[(vois.length - 1) / 2] : (vois[vois.length / 2 - 1] + vois[vois.length / 2]) / 2;
      const haute = y => y !== undefined && y > ISOLE.facteur * m && y - m >= ISOLE.ecartMin;
      if (!haute(x)) continue;
      if (i > 0 && haute(lus[i - 1].b && lus[i - 1].b[k]) && haute(lus[i + 1].b && lus[i + 1].b[k])) continue;   // pas isolée
      marques.push([i, k, x]);
    }
  });
  // retrait seulement après avoir tout jugé sur les valeurs d'origine ; la valeur écartée reste notée (export)
  marques.forEach(([i, k, x]) => {
    const l = lus[i];
    delete l.v[k]; if (l.vc) delete l.vc[k]; delete l.b[k];
    (l.ecartes = l.ecartes || {})[k] = x;
    total++;
  });
  return total;
}

// Durée (ms) couverte par les mesures rejouées (lus trié, sans doublons) : chaque mesure rejouée vaut l'écart jusqu'à la
// mesure suivante de la même carte, au plus ECART_REJEU_MAX_MS ; la dernière d'une carte vaut l'écart précédent.
export function dureeRejouee(lus) {
  const parCarte = new Map();
  for (const l of lus) {
    if (!parCarte.has(l.d)) parCarte.set(l.d, []);
    parCarte.get(l.d).push(l);
  }
  let total = 0;
  for (const liste of parCarte.values()) {
    let ecartPrecedent = 0;
    for (let i = 0; i < liste.length; i++) {
      const ecart = i + 1 < liste.length ? Math.min(liste[i + 1].t - liste[i].t, ECART_REJEU_MAX_MS) : ecartPrecedent;
      if (liste[i].r) total += ecart;
      ecartPrecedent = ecart;
    }
  }
  return total;
}

// Une mesure peut arriver DEUX fois au serveur : il l'a enregistrée mais sa réponse s'est perdue en route, la carte
// la renvoie donc plus tard. Les deux copies ont deux heures de réception différentes, mais une fois remises à leur
// heure réelle (x_age_s), elles tombent à la même seconde (± 1 s) avec exactement les mêmes valeurs : on en garde une.
// (Deux vraies mesures d'une même carte sont espacées d'au moins 10 s.) lus doit être trié dans le temps.
export function sansDoublons(lus) {
  const garde = [];
  for (const l of lus) {
    let doublon = false;
    for (let k = garde.length - 1; k >= 0 && l.t - garde[k].t <= 5000; k--) {
      if (garde[k].d === l.d && memesValeurs(garde[k].v, l.v)) { doublon = true; break; }
    }
    if (!doublon) garde.push(l);
  }
  return garde;
}
export function memesValeurs(a, b) {
  const ka = Object.keys(a);
  return ka.length === Object.keys(b).length && ka.every(k => a[k] === b[k]);
}

// ---------- Pics locaux (fumée, aérosol près de l'entrée d'air) ----------
// Le capteur est dehors, sur la station de Longchamp : une personne qui fume ou vapote à côté, un spray… font monter
// les particules fines à plus de 100 µg/m³ pendant quelques minutes, sans que l'air du quartier change (la station
// voisine ne voit rien). Ce sont de vraies mesures, mais pas représentatives : elles sont repérées, grisées sur le
// graphe (ou masquées : interrupteur « Masquer les pics locaux »), et écartées des valeurs affichées (dernière valeur,
// minimum, maximum), de l'indice ATMO et du verdict. L'export CSV les garde (colonne pic_local). Le serveur n'est pas
// modifié : seule la page les met de côté.
// Règle, pour PM1, PM2.5 et PM10 séparément. Niveau d'avant = médiane des mesures des PIC_FENETRE_MS qui précèdent.
// Un épisode commence quand une mesure dépasse PIC_FACTEUR fois ce niveau et d'au moins PIC_ECART_MIN µg/m³ ; il
// comprend toute la sortie du niveau d'avant (mesures > 1,5 × niveau + 3, montée et descente comprises, trous de
// PIC_TROU_MS au plus). C'est un pic local s'il est revenu au niveau d'avant en PIC_DUREE_MAX_MS au plus. Une hausse qui
// dure plus longtemps (pollution réelle, ou changement durable) est gardée. Si la station de référence a des données
// chargées sur ce moment (interrupteur « Station Longchamp ») et qu'elle a vu une hausse d'au moins PIC_REF_ECART µg/m³,
// l'épisode est gardé : la pollution venait du quartier. Un épisode en cours (dernières mesures) compte comme pic tant
// qu'il ne dépasse pas PIC_DUREE_MAX_MS. Données moyennées à l'heure : aucune mesure dans les 15 min d'avant, pas de pic.
// Les petites pointes de PM10 seul (quelques grosses particules, +10 à +25 µg/m³) restent sous PIC_ECART_MIN : gardées.
export const CHAMPS_PIC = ["pm1", "pm25", "pm10"];
export const PIC_FENETRE_MS = 15 * 60000;
export const PIC_FACTEUR = 3;
export const PIC_ECART_MIN = 30;
export const PIC_TROU_MS = 3 * 60000;
export const PIC_MESURES_MIN = 2;   // mesures de l'épisode qui doivent dépasser le seuil de déclenchement (une seule : bruit du capteur)
export const PIC_DUREE_MAX_MS = 10 * 60000;
export const PIC_REF_ECART = 10;   // hausse de la station (µg/m³) qui prouve que la pollution vient du quartier (voir vuParLaStation)
export const PIC_GRIS = "#9da5a3";
export const estPic = (l, k) => !!l.pic && CHAMPS_PIC.includes(k);

// Médiane de lus[].v[k] sur [t - duree, t[ (les mesures qui PRÉCÈDENT) pour chaque mesure. null : aucune valeur.
export function medianesAvant(lus, k, duree) {
  const base = new Array(lus.length).fill(null);
  const fen = [];   // valeurs de la fenêtre, triées
  const place = x => { let a = 0, b = fen.length; while (a < b) { const m = (a + b) >> 1; if (fen[m] < x) a = m + 1; else b = m; } return a; };
  let g = 0, d = 0;
  for (let i = 0; i < lus.length; i++) {
    const t = lus[i].t;
    for (; d < lus.length && lus[d].t < t; d++) { const x = lus[d].v[k]; if (x !== undefined) fen.splice(place(x), 0, x); }
    for (; g < d && lus[g].t < t - duree; g++) { const x = lus[g].v[k]; if (x !== undefined) fen.splice(place(x), 1); }
    const n = fen.length;
    if (n) base[i] = n % 2 ? fen[n >> 1] : (fen[n / 2 - 1] + fen[n / 2]) / 2;
  }
  return base;
}

// Marque les mesures des pics locaux (l.pic = true) dans lus (trié dans le temps). ref : données de la station de
// référence déjà chargées (ou null). Renvoie le nombre de pics (un nuage qui touche PM1, PM2.5 et PM10 compte une fois).
export function marquerPics(lus, ref) {
  lus.forEach(l => { l.pic = false; });
  if (lus.length < 3) return 0;
  const episodes = [];
  CHAMPS_PIC.forEach(k => {
    const base = medianesAvant(lus, k, PIC_FENETRE_MS);
    const x = i => lus[i].v[k];
    let i = 0;
    while (i < lus.length) {
      const b0 = base[i];
      if (x(i) === undefined || b0 === null || !(x(i) > PIC_FACTEUR * b0 && x(i) - b0 >= PIC_ECART_MIN)) { i++; continue; }
      const sorti = n => x(n) !== undefined && x(n) > 1.5 * b0 + 3;   // encore au-dessus du niveau d'avant
      let a = i, b = i;
      while (a > 0 && lus[a].t - lus[a - 1].t <= PIC_TROU_MS && sorti(a - 1)) a--;
      for (let n = i + 1; n < lus.length && lus[n].t - lus[b].t <= PIC_TROU_MS; n++) if (sorti(n)) b = n;
      // Une SEULE mesure isolée très au-dessus des autres n'est pas un pic : c'est le bruit de comptage du capteur optique
      // (ex. un PM10 à 46 µg/m³ entre deux mesures à 20, sans que PM1 ni PM2.5 bougent). Un vrai pic local (fumée,
      // cuisson, aérosol) dépasse le seuil sur au moins PIC_MESURES_MIN mesures de l'épisode.
      let hautes = 0;
      for (let n = a; n <= b; n++) if (x(n) !== undefined && x(n) > PIC_FACTEUR * b0 && x(n) - b0 >= PIC_ECART_MIN) hautes++;
      if (hautes >= PIC_MESURES_MIN && lus[b].t - lus[a].t <= PIC_DUREE_MAX_MS) episodes.push({ a, b, k });
      i = b + 1;
    }
  });
  // La station a-t-elle vu une hausse pendant l'épisode ? (pas de données à ce moment : la forme seule décide)
  const vuParLaStation = e => {
    const s = ref && ref.series && (ref.series[e.k] || ref.series.pm25);
    if (!s || !s.length) return false;
    const t0 = lus[e.a].t, t1 = lus[e.b].t;
    const pendant = p => p.t <= t1 && p.t + ref.res > t0;
    const dedans = s.filter(pendant);
    const autour = s.filter(p => !pendant(p) && Math.abs(p.t - t0) <= 2 * 3600000).map(p => p.v).sort((x, y) => x - y);
    // La station publie avec 15 à 30 min de retard : un épisode récent qu'elle n'a pas encore pu voir n'est PAS un pic
    // local (c'était un faux positif : la pollution du quartier était grisée avant l'arrivée des valeurs de la station).
    if (!dedans.length) return Number.isFinite(ref.derniere) && lus[e.b].t >= ref.derniere && Date.now() - lus[e.b].t < 3 * 3600000;
    if (!autour.length) return false;
    // la hausse vue par la station compte dès 6 µg/m³, ou le quart de l'excès du capteur s'il est plus petit
    const excesCapteur = Math.max(...lus.slice(e.a, e.b + 1).map(l => (l.v[e.k] === undefined ? 0 : l.v[e.k]))) - autour[autour.length >> 1];
    return Math.max(...dedans.map(p => p.v)) - autour[autour.length >> 1] >= Math.min(PIC_REF_ECART, Math.max(3, 0.25 * excesCapteur));
  };
  episodes.forEach(e => { if (!vuParLaStation(e)) for (let i = e.a; i <= e.b; i++) lus[i].pic = true; });
  let nb = 0, avant = false;
  lus.forEach(l => { if (l.pic && !avant) nb++; avant = l.pic; });
  return nb;
}

// Place les mesures sur une grille de temps régulière (pasMs) en faisant la moyenne de chaque case.
// S'il manque des mesures, on obtient des cases vides (p = null) et donc un trou visible dans la courbe.
// Les cases sont calées sur l'heure locale (un pas de 1 jour va de minuit à minuit, pas de 1 h à 1 h).
// sansPics : les particules des pics locaux (l.pic) n'entrent pas dans les moyennes. Sinon, une case qui en contient
// est marquée (pic: true) pour être grisée sur le graphe et signalée dans l'export.
export function ajouterACase(c, l, sansPics) {
  for (const k in l.v) {
    if (sansPics && estPic(l, k)) continue;
    c.somme[k] = (c.somme[k] || 0) + l.v[k];
    c.nb[k] = (c.nb[k] || 0) + 1;
  }
  if (l.pic && !sansPics) c.pic = true;
}
export function regrouper(lus, pasMs, sansPics) {
  if (!lus.length) return [];
  // Pas d'un jour (ou plusieurs) : cases de minuit à minuit en heure locale, y compris les jours de changement d'heure
  // (23 h ou 25 h). Un décalage fixe, pris sur la première mesure, décalerait d'une heure tous les jours suivants.
  if (pasMs % 86400000 === 0) return regrouperParJours(lus, pasMs / 86400000, sansPics);
  const decalage = -new Date(lus[0].t).getTimezoneOffset() * 60000;
  const t0 = Math.floor((lus[0].t + decalage) / pasMs) * pasMs - decalage;
  const n = Math.floor((lus[lus.length - 1].t - t0) / pasMs) + 1;
  const cases = new Array(n).fill(null);
  for (let j = 0; j < lus.length; j++) {
    const i = Math.floor((lus[j].t - t0) / pasMs);
    ajouterACase(cases[i] || (cases[i] = { somme: {}, nb: {} }), lus[j], sansPics);
  }
  return cases.map((c, i) => {
    const t = t0 + i * pasMs;
    return c ? moyenneCase(t, c) : { t, p: null };
  });
}

export function regrouperParJours(lus, nbJours, sansPics) {
  const cases = [];
  let debut = minuit(lus[0].t), fin = jourDecale(debut, nbJours), c = null;
  for (let j = 0; j < lus.length; j++) {
    const { t } = lus[j];
    while (t >= fin) {
      cases.push(c ? moyenneCase(debut, c) : { t: debut, p: null });
      c = null;
      debut = fin;
      fin = jourDecale(debut, nbJours);
    }
    c = c || { somme: {}, nb: {} };
    ajouterACase(c, lus[j], sansPics);
  }
  cases.push(c ? moyenneCase(debut, c) : { t: debut, p: null });
  return cases;
}
export function moyenneCase(t, c) {
  const moyenne = {};
  for (const k in c.nb) moyenne[k] = c.somme[k] / c.nb[k];
  return c.pic ? { t, p: moyenne, pic: true } : { t, p: moyenne };
}
