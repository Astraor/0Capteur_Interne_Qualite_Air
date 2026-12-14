/* =====================================================================================================================
   Récap'air : le bilan de l'air de l'année (ou des 7 derniers jours), raconté en « story » plein écran, comme un récap
   musical de fin d'année. Ouvert par les boutons « Récap'air » de la page (voir initRecap dans js/demarrage.js), qui chargent
   ce fichier et js/recap.css au premier clic seulement : la page principale ne s'alourdit pas.

   Données : les mêmes que le reste du site, par les mêmes fonctions (js/*.js, chargées par index.html) :
     - année : moyennes horaires du serveur (chargerPlage, tranches de 31 jours), mesures rejouées remises à leur heure
       (remplacerRejeus), calibrage appliqué (versMesures) ;
     - 7 derniers jours : moyennes de 5 min sur 14 jours (la semaine d'avant sert à la comparaison), pics locaux
       repérés et écartés (marquerPics), comme sur les graphes.
   Niveaux : ceux de l'indice ATMO (Atmo France) déjà utilisés par la page (SEUILS, NIVEAUX, CHAMPS_INDICE, indiceNiveau) :
   le polluant le plus dégradé décide. Année : un indice par JOUR (moyennes journalières, comme l'indice officiel) ;
   semaine : un indice par HEURE (7 jours seulement), avec les mêmes seuils.

   Période « station » (puce au nom de la station, ex. Longchamp) : le capteur installé à côté de la station officielle
   AtmoSud (colocalisation). Données : comparaison.json, calculé par le workflow de publication en même temps que le
   calibrage (.github/scripts/calibrage-calcul.mjs, comparerModeles) : moyennes horaires appariées station / capteur
   brut et prédictions VALIDÉES de chaque modèle de correction (chaque jour prédit par un modèle qui ne l'a jamais vu).
   Aucune requête au relais pour cette période.

   Lecture : barres de progression, avance automatique, toucher à droite / à gauche, glisser, appui long = pause, boutons
   ‹ ❚❚ › en bas, flèches et Échap au clavier. Bouton « Animations : réduites » du site respecté (simples fondus).
   Dernier écran : résumé, image à partager (PNG 1080 x 1920 dessinée ici), revoir, autre période.
   ===================================================================================================================== */
(function () {
  "use strict";
  if (window.Recap) return;

  // ---------- Réglages ----------
  const H = 3600000;
  const JOUR = 86400000;
  const MEMOIRE_MS = 10 * 60000;             // un récap déjà calculé est réutilisé pendant 10 min
  const LITRES_PAR_HEURE = 11000 / 24;       // un adulte au repos respire environ 11 000 L d'air par jour
  const SEUIL_JOUR_ANNEE = 12;               // année : un jour compte dans les statistiques s'il a au moins 12 h de mesures
  const SEUIL_JOUR_SEMAINE = 6;              // semaine : 6 h
  const COULEURS = {
    encre: "#0e1b24", papier: "#f2f4f0", cobalt: "#2347a8", orange: "#e2530f", violet: "#7a4fd6",
    cyan: "#50f0e6", vert: "#50ccaa", jaune: "#f0e641", rouge: "#ff5050", lilas: "#c9b8ff",
  };
  // Auras : couleurs des halos (écran « Ton aura » et image de partage)
  const AURAS = {
    sommet:    [COULEURS.cyan, "#8ff5c8", "#ffffff"],
    cocon:     [COULEURS.violet, "#ff7ac8", COULEURS.lilas],
    tempete:   [COULEURS.rouge, COULEURS.orange, "#872181"],
    citadin:   [COULEURS.jaune, COULEURS.vert, COULEURS.cobalt],
    aube:      ["#ffb347", "#ff7a7a", COULEURS.jaune],
    nuit:      [COULEURS.cobalt, COULEURS.violet, COULEURS.cyan],
    equilibre: [COULEURS.vert, COULEURS.cyan, COULEURS.cobalt],
  };
  const SVGNS = "http://www.w3.org/2000/svg";
  // Couleurs des niveaux, éclaircies pour rester lisibles sur un fond sombre (les deux derniers niveaux sont foncés)
  const VIFS = ["#50f0e6", "#50ccaa", "#f0e641", "#ff5050", "#ff4f8b", "#c77dff"];

  // ---------- Petits outils ----------
  const t = (cle, vars) => trad("recap." + cle, vars);
  const tpl = (cle, n, vars) => tradp("recap." + cle, n, Object.assign({ n: nb(n, 0) }, vars || {}));
  const nomDe = c => (CHAMPS[c] ? CHAMPS[c].nom : c);
  const heureTexte = hh => t("h", { h: hh });
  const pct = v => t("pct", { v: nb(v, 0) });
  const ug = v => nb(v, 1) + "\u00a0µg/m³";
  // français : « 1er décembre », pas « 1 décembre »
  const premier = (ts, txt) => (I18N.langue() === "fr" && new Date(ts).getDate() === 1 ? txt.replace(/(^|\s)1(?=\s)/, (m, avant) => avant + "1er") : txt);
  const dateCourte = ts => premier(ts, I18N.date(ts, { weekday: "short", day: "numeric", month: "short" }));
  const dateLongue = ts => premier(ts, I18N.date(ts, { weekday: "long", day: "numeric", month: "long" }));
  const dateSimple = ts => premier(ts, I18N.date(ts, { day: "numeric", month: "long" }));
  const heureMinute = ts => I18N.date(ts, { hour: "2-digit", minute: "2-digit" });
  const nomMois = (an, m, forme) => I18N.date(new Date(an, m, 1).getTime(), { month: forme || "long" });
  const nomJourSemaine = (k, forme) => I18N.date(new Date(2024, 0, 1 + k).getTime(), { weekday: forme || "long" });   // 1er janv. 2024 : un lundi
  const borne = (x, a, b) => Math.min(b, Math.max(a, x));
  const hasard = (a, b) => a + Math.random() * (b - a);

  function h(balise, classe, texte, attrs) {
    const e = document.createElement(balise);
    if (classe) e.className = classe;
    if (texte !== undefined && texte !== null) e.textContent = texte;
    if (attrs) Object.keys(attrs).forEach(k => { if (attrs[k] !== undefined && attrs[k] !== null) e.setAttribute(k, attrs[k]); });
    return e;
  }
  function s(balise, attrs) {
    const e = document.createElementNS(SVGNS, balise);
    if (attrs) Object.keys(attrs).forEach(k => e.setAttribute(k, attrs[k]));
    return e;
  }
  // Élément animé à l'entrée de l'écran : type d'animation (voir recap.css, [data-a]) et rang dans la cascade.
  function a(e, type, rang) {
    e.dataset.a = type;
    e.style.setProperty("--d", rang || 0);
    return e;
  }
  // Grand mot écrit lettre par lettre ; ajusté à la largeur de l'écran à son affichage (voir ajuster).
  function motGeant(texte, classe, rang) {
    const p = h("p", "rc-geant " + (classe || ""));
    p.dataset.ajuste = "";
    p.style.setProperty("--d", rang || 0);
    const vu = h("span", "rc-vh", texte);
    const lettres = h("span", null, null, { "aria-hidden": "true" });
    let i = 0;
    texte.split(/\s+/).filter(Boolean).forEach((mot, k) => {
      if (k) lettres.append(" ");
      const m = h("span", "rc-mot");
      Array.from(mot).forEach(ch => {
        const l = h("span", "rc-l", ch);
        l.style.setProperty("--i", i++);
        m.append(l);
      });
      lettres.append(m);
    });
    p.append(vu, lettres);
    return p;
  }
  // Nombre qui défile de 0 jusqu'à sa valeur quand l'écran s'affiche (lancerCompteurs).
  function compteur(valeur, decimales, classe) {
    const e = h("span", "rc-compte " + (classe || ""), nb(valeur, decimales));
    e.dataset.v = valeur;
    e.dataset.dec = decimales;
    return e;
  }
  const moyenne = liste => (liste.length ? liste.reduce((x, y) => x + y, 0) / liste.length : null);
  // Moyenne de chaque grandeur sur une liste de { pm25: …, co2: … }
  function moyennesDe(liste) {
    const somme = {}, n = {};
    liste.forEach(p => { for (const k in p) { somme[k] = (somme[k] || 0) + p[k]; n[k] = (n[k] || 0) + 1; } });
    const m = {};
    for (const k in somme) m[k] = somme[k] / n[k];
    return m;
  }
  // Indice (0 à 5) d'un ensemble de moyennes : le polluant le plus dégradé décide (règle ATMO). -1 : aucun polluant.
  function indiceDe(p) {
    let i = -1;
    CHAMPS_INDICE.forEach(k => { if (p[k] !== undefined) i = Math.max(i, indiceNiveau(k, p[k])); });
    return i;
  }
  const valeurPm = p => (p.pm25 !== undefined ? p.pm25 : p.pm10);
  // Moyenne d'une grandeur sur des mesures, sans les pics locaux
  function moyenneLus(lus, k) {
    let somme = 0, n = 0;
    lus.forEach(l => { const x = l.v[k]; if (x === undefined || estPic(l, k)) return; somme += x; n++; });
    return n ? { v: somme / n, n } : null;
  }
  // Plus grande valeur d'une grandeur (sans les pics locaux) : { v, t } ou null
  function maxLus(lus, k) {
    let m = null;
    lus.forEach(l => { const x = l.v[k]; if (x === undefined || estPic(l, k)) return; if (!m || x > m.v) m = { v: x, t: l.t }; });
    return m;
  }

  // ---------- Périodes proposées ----------
  function periodes() {
    const maintenant = new Date();
    const an = maintenant.getFullYear();
    const liste = [{ type: "annee", annee: an, cle: "annee-" + an }];
    // en janvier et février, l'année qui vient de finir reste proposée
    if (maintenant.getMonth() <= 1) liste.push({ type: "annee", annee: an - 1, cle: "annee-" + (an - 1) });
    liste.push({ type: "semaine", cle: "semaine" });
    liste.push({ type: "station", cle: "station" });   // colocalisation à côté de la station officielle
    return liste;
  }
  // Nom court de la station de référence (« Marseille-Longchamp » -> « Longchamp »), lu dans la page (STATION_REF)
  function nomStationCourt(nom) {
    const complet = nom || (typeof STATION_REF !== "undefined" && STATION_REF && STATION_REF.nom) || "Longchamp";
    return String(complet).split("-").pop().trim();
  }
  const libellePeriode = p => (p.type === "annee" ? t("choix.annee", { annee: p.annee }) : p.type === "station" ? nomStationCourt() : t("choix.semaine"));
  const etiquettePeriode = p => (p.type === "annee" ? String(p.annee) : p.type === "station" ? nomStationCourt() : t("periode.semaine"));

  // ---------- Chargement des mesures ----------
  // Le relais accepte 60 requêtes par minute et par adresse IP, pour TOUT le site (sur eduroam, des centaines d'appareils
  // partagent la même adresse) : le récap en fait le moins possible pour ne jamais priver la page de ses mesures.
  //   - année : une requête par mois (moyennes horaires), du plus récent au plus ancien ; on s'arrête après
  //     MOIS_VIDES_MAX mois sans aucune mesure (avant la mise en service du capteur, inutile de tout parcourir) ;
  //   - semaine : une seule requête (moyennes de 5 min sur 14 jours).
  // Les mesures rejouées après une coupure ne sont PAS redemandées en brut (remplacerRejeus) : sur une année, cela
  // ajoutait une requête par coupure (des dizaines) pour déplacer quelques mesures de moins d'une heure.
  // Chaque requête a un délai maximal (le serveur AirCarto peut ne jamais répondre) et une seconde chance.
  // Année : on remonte les mois un par un et on s'arrête au premier mois sans mesure, ou à un trou de plus de TROU_MAX_JOURS
  // jours entre deux mesures : le récap ne couvre que la période mesurée sans interruption (« disponible pour N mois »).
  const MOIS_VIDES_MAX = 1;
  const TROU_MAX_JOURS = 7;
  const DELAI_REQUETE_MS = 30000;
  const memoire = new Map();   // cle -> { quand, promesse }
  const attendre = ms => new Promise(ok => setTimeout(ok, ms));
  function erreurRecap(type, cause) { const e = new Error(type); e.type = type; e.cause = cause; return e; }
  async function demander(debut, fin, freq, continuer) {
    for (let essai = 0; ; essai++) {
      if (!continuer()) throw erreurRecap("annule");
      try {
        return await Promise.race([appelerApiPlage(debut, fin, freq), attendre(DELAI_REQUETE_MS).then(() => { throw erreurRecap("delai"); })]);
      } catch (e) {
        if (/requ[eê]tes/i.test((e && e.message) || "")) throw erreurRecap("trop", e);   // limite du relais : inutile d'insister
        if (essai >= 1) throw e.type ? e : erreurRecap("reseau", e);
        await attendre(1500);
      }
    }
  }
  function charger(periode, progres, continuer) {
    const connu = memoire.get(periode.cle);
    if (connu && Date.now() - connu.quand < MEMOIRE_MS) { connu.progres = progres; return connu.promesse; }
    const entree = { quand: Date.now(), progres };
    const suivre = (texte, part) => entree.progres(texte, part);   // l'avancement va au dernier qui a demandé cette période
    entree.promesse = (periode.type === "annee" ? chargerAnnee(periode, suivre, continuer)
      : periode.type === "station" ? chargerStation(suivre, continuer) : chargerSemaine(suivre, continuer))
      .then(d => Object.assign(d, { periode, stats: calculer(Object.assign(d, { periode })) }));
    memoire.set(periode.cle, entree);
    entree.promesse.catch(() => { if (memoire.get(periode.cle) === entree) memoire.delete(periode.cle); });
    return entree.promesse;
  }
  async function chargerAnnee(periode, progres, continuer) {
    const maintenant = Date.now();
    const debut = new Date(periode.annee, 0, 1).getTime();
    const fin = Math.min(new Date(periode.annee + 1, 0, 1).getTime(), maintenant);
    if (debut >= fin) return { lus: [], debut, fin };
    const freq = "1h", points = [], vus = new Set();
    let b = fin, vides = 0;
    while (b > debut) {
      const m = new Date(b - 1);
      const a = Math.max(debut, new Date(m.getFullYear(), m.getMonth(), 1).getTime());   // début du mois (≤ 31 jours)
      progres(t("acc.chargement_mois", { mois: nomMois(m.getFullYear(), m.getMonth()) }), (fin - a) / (fin - debut));
      const recus = await demander(a, b, freq, continuer);
      recus.forEach(p => { const cle = p.time + "|" + (p.device_id || ""); if (!vus.has(cle)) { vus.add(cle); points.push(p); } });
      if (recus.length) vides = 0;
      else if (++vides >= MOIS_VIDES_MAX) break;
      // trou entre ce mois et le plus récent déjà lu : les mois plus anciens ne comptent plus, on s'arrête là
      if (recus.length && points.length > recus.length) {
        const plusRecentRecus = Math.max(...recus.map(p => new Date(p.time).getTime()));
        const plusAncienDejaLu = Math.min(...points.filter(p => !recus.includes(p)).map(p => new Date(p.time).getTime()));
        if (plusAncienDejaLu - plusRecentRecus > TROU_MAX_JOURS * 86400000) break;
      }
      b = a;
    }
    // trous à l'intérieur des mois lus : on ne garde que la période continue la plus récente
    const heures = points.map(p => new Date(p.time).getTime()).filter(Number.isFinite).sort((x, y) => x - y);
    let coupe = 0;
    for (let i = heures.length - 1; i > 0; i--) {
      if (heures[i] - heures[i - 1] > TROU_MAX_JOURS * 86400000) { coupe = heures[i]; break; }
    }
    const gardes = coupe ? points.filter(p => new Date(p.time).getTime() >= coupe) : points;
    const premier = gardes.length ? Math.min(...gardes.map(p => new Date(p.time).getTime())) : debut;
    // début de la période couverte : le 1er du mois de la première mesure (le 1er janvier si l'année est entière)
    const d0 = new Date(Math.max(debut, premier));
    const debutReel = Math.max(debut, new Date(d0.getFullYear(), d0.getMonth(), 1).getTime());
    const complet = debutReel <= debut && !coupe;
    const aujourdhui = new Date(fin - 1);
    const d1 = new Date(debutReel);
    const moisDispo = (aujourdhui.getFullYear() - d1.getFullYear()) * 12 + aujourdhui.getMonth() - d1.getMonth() + 1;
    progres(t("acc.calcul"), 1);
    await attendre(30);   // laisse le navigateur afficher le message avant le calcul
    return { lus: versMesures(gardes, freq, debutReel, fin, maintenant), debut: debutReel, fin, partiel: !complet, moisDispo };
  }
  async function chargerSemaine(progres, continuer) {
    const maintenant = Date.now();
    const debut = jourDecale(minuit(maintenant), -6);   // aujourd'hui et les 6 jours d'avant : 7 lignes de calendrier
    const debutAvant = jourDecale(debut, -7);
    const freq = "5m";
    progres(t("acc.chargement"), 0.3);
    const points = await demander(debutAvant, maintenant, freq, continuer);
    progres(t("acc.calcul"), 1);
    await attendre(30);
    const tous = versMesures(points, freq, debutAvant, maintenant, maintenant);
    marquerPics(tous, null);
    return { lus: tous.filter(l => l.t >= debut), avant: tous.filter(l => l.t < debut), debut, fin: maintenant };
  }
  // Station : un seul petit fichier publié avec le site (aucune requête au relais). Absent : pas encore de comparaison.
  async function chargerStation(progres, continuer) {
    progres(t("acc.chargement_station"), 0.35);
    let rep;
    for (let essai = 0; ; essai++) {
      if (!continuer()) throw erreurRecap("annule");
      try {
        rep = await Promise.race([fetch("comparaison.json", { cache: "no-cache" }), attendre(DELAI_REQUETE_MS).then(() => { throw erreurRecap("delai"); })]);
        break;
      } catch (e) {
        if (essai >= 1) throw e && e.type ? e : erreurRecap("reseau", e);
        await attendre(1500);
      }
    }
    if (rep.status === 404) return { comparaison: null };
    if (!rep.ok) throw erreurRecap("reseau");
    const comparaison = await rep.json();
    progres(t("acc.calcul"), 1);
    await attendre(30);
    return { comparaison };
  }

  // ---------- Calcul du récap ----------
  function calculer(d) {
    if (d.periode && d.periode.type === "station") {
      const S = calculerStation(d);
      if (!S) return null;
      // une analyse complète par grandeur (PM2.5, PM10, PM1, CO₂) : les écrans « par grandeur » se refont au choix de la puce
      S.parChamp = {};
      GRANDEURS_STATION.forEach(k => { const Sk = k === S.champ ? S : calculerStation(d, k); if (Sk) S.parChamp[k] = Sk; });
      S.champs = GRANDEURS_STATION.filter(k => S.parChamp[k]);
      return S;
    }
    const { lus, debut, fin, periode } = d;
    const annee = periode.type === "annee";
    if (!lus || !lus.length) return null;
    const heures = regrouper(lus, H, true).filter(c => c.p && Object.keys(c.p).length);
    if (!heures.length) return null;
    heures.forEach(c => { c.i = indiceDe(c.p); });

    // Jours (de minuit à minuit, heure locale) : moyennes des heures mesurées
    const parJour = new Map();
    heures.forEach(c => { const j = minuit(c.t); if (!parJour.has(j)) parJour.set(j, []); parJour.get(j).push(c); });
    const jours = [...parJour.entries()].map(([tj, hs]) => {
      const p = moyennesDe(hs.map(c => c.p));
      return { t: tj, p, i: indiceDe(p), nbPm: hs.filter(c => c.i >= 0).length };
    });
    const seuilJour = annee ? SEUIL_JOUR_ANNEE : SEUIL_JOUR_SEMAINE;
    let joursOk = jours.filter(j => j.i >= 0 && j.nbPm >= seuilJour);
    if (!joursOk.length) joursOk = jours.filter(j => j.i >= 0);

    // Couverture
    const premier = heures[0].t;
    const depuis = Math.max(debut, premier);   // depuis la première heure mesurée
    const totalH = Math.max(1, Math.round((Math.min(fin, Date.now()) - depuis) / H));
    const couverture = {
      heures: heures.length, jours: jours.length, depuis: premier,
      tardif: premier - debut > 2 * JOUR,
      pct: borne(heures.length / totalH * 100, 0, 100),
      litres: heures.length * LITRES_PAR_HEURE,
    };

    // Répartition par niveau : jours (année) ou heures (semaine)
    const base = annee ? joursOk : heures.filter(c => c.i >= 0);
    const rep = [0, 0, 0, 0, 0, 0];
    base.forEach(x => rep[x.i]++);
    const repH = [0, 0, 0, 0, 0, 0];
    heures.forEach(c => { if (c.i >= 0) repH[c.i]++; });
    const totalHPm = repH.reduce((x, y) => x + y, 0);
    const repartition = base.length ? {
      rep, total: base.length, unite: annee ? "jours" : "heures",
      dominant: rep.indexOf(Math.max(...rep)),
    } : null;

    // Meilleur et pire jour
    const valJour = j => valeurPm(j.p);
    const tries = joursOk.slice().sort((x, y) => x.i - y.i || valJour(x) - valJour(y));
    const jourMeilleur = tries[0] || null;
    const jourPire = tries.length > 1 ? tries[tries.length - 1] : null;
    const champJour = jourMeilleur && jourMeilleur.p.pm25 !== undefined ? "pm25" : "pm10";

    // Record de particules
    const champPic = lus.some(l => l.v.pm25 !== undefined) ? "pm25" : lus.some(l => l.v.pm10 !== undefined) ? "pm10" : null;
    let pic = null;
    if (champPic) {
      const m = maxLus(lus, champPic);
      if (m) {
        pic = Object.assign(m, { champ: champPic, i: indiceNiveau(champPic, m.v) });
        pic.autour = heures.filter(c => Math.abs(c.t - m.t) <= 24 * H && c.p[champPic] !== undefined)
          .map(c => ({ t: c.t, v: c.p[champPic] }));
        if (champPic === "pm25") pic.pm10 = maxLus(lus, "pm10");
        let n = 0, avant = false;
        lus.forEach(l => { if (l.pic && !avant) n++; avant = !!l.pic; });
        pic.locaux = n;
      }
    }

    // CO₂ (indicateur d'aération, hors indice)
    let co2 = null;
    const hc = heures.filter(c => c.p.co2 !== undefined);
    if (hc.length >= 3) {
      let episodes = 0, avant = false, tAvant = 0;
      hc.forEach(c => {
        const haut = Math.round(c.p.co2) > 1000;
        if (haut && (!avant || c.t - tAvant > H)) episodes++;
        avant = haut; tAvant = c.t;
      });
      co2 = {
        n: hc.length,
        sous800: hc.filter(c => Math.round(c.p.co2) <= 800).length,
        plus1000: hc.filter(c => Math.round(c.p.co2) > 1000).length,
        episodes, moyenne: moyenne(hc.map(c => c.p.co2)), max: maxLus(lus, "co2"),
      };
    }

    // Profil de la journée : moyenne des particules par heure (0 h à 23 h)
    const somme = new Array(24).fill(0), nbh = new Array(24).fill(0);
    heures.forEach(c => { const x = valeurPm(c.p); if (x === undefined) return; const hh = new Date(c.t).getHours(); somme[hh] += x; nbh[hh]++; });
    const profil = somme.map((x, k) => (nbh[k] ? x / nbh[k] : null));
    let horloge = null;
    const valides = profil.map((v, k) => [v, k]).filter(([v]) => v !== null);
    if (valides.length >= 12) {
      const tri = valides.slice().sort((x, y) => x[0] - y[0]);
      horloge = {
        profil, champ: champPic || "pm25",
        meilleure: { h: tri[0][1], v: tri[0][0] },
        pire: { h: tri[tri.length - 1][1], v: tri[tri.length - 1][0] },
      };
    }

    // Année : jour de la semaine le plus pur et mois
    let jourSemaine = null, mois = null;
    if (annee) {
      const parJs = Array.from({ length: 7 }, () => []);
      joursOk.forEach(j => { const x = valJour(j); if (x !== undefined) parJs[(new Date(j.t).getDay() + 6) % 7].push(x); });
      if (parJs.every(l => l.length >= 2)) {
        const moy = parJs.map(moyenne);
        const k = moy.indexOf(Math.min(...moy));
        jourSemaine = { k, v: moy[k] };
      }
      const parMois = Array.from({ length: 12 }, () => []);
      joursOk.forEach(j => parMois[new Date(j.t).getMonth()].push(j.p));
      const liste = parMois.map((ps, m) => {
        if (ps.length < 3) return { m, v: null };
        const p = moyennesDe(ps);
        return { m, v: valeurPm(p), i: indiceDe(p), n: ps.length };
      });
      const ok = liste.filter(x => x.v !== null && x.v !== undefined);
      if (ok.length >= 2) {
        const tri = ok.slice().sort((x, y) => x.v - y.v);
        mois = { liste, meilleur: tri[0], pire: tri[tri.length - 1], annee: periode.annee };
      }
    }

    // Semaine : comparaison avec les 7 jours d'avant
    let compare = null;
    if (!annee && d.avant && d.avant.length >= 60) {
      const lignes = ["pm25", "pm10", "co2"].map(k => {
        const x = moyenneLus(d.avant, k), y = moyenneLus(lus, k);
        return x && y && x.n >= 24 && x.v > 0 ? { k, avant: x.v, apres: y.v, pct: (y.v - x.v) / x.v * 100 } : null;
      }).filter(Boolean);
      if (lignes.length && lignes[0].k !== "co2") compare = { lignes };
    }

    // Confort
    let confort = null;
    const ht = heures.filter(c => c.p.temp !== undefined);
    if (ht.length >= 3) {
      let min = null, max = null;
      ht.forEach(c => {
        if (!min || c.p.temp < min.v) min = { v: c.p.temp, t: c.t };
        if (!max || c.p.temp > max.v) max = { v: c.p.temp, t: c.t };
      });
      const hh = heures.filter(c => c.p.hum !== undefined);
      confort = {
        min, max, moyenne: moyenne(ht.map(c => c.p.temp)),
        hum: hh.length ? moyenne(hh.map(c => c.p.hum)) : null,
        zone: hh.length ? hh.filter(c => c.p.hum >= 40 && c.p.hum <= 60).length / hh.length * 100 : null,
      };
    }

    // Aura : un portrait de l'air en un mot, d'après des règles simples
    const pctBonH = totalHPm ? repH[0] / totalHPm : 0;
    const dominantH = totalHPm ? repH.indexOf(Math.max(...repH)) : -1;
    const valsPm = heures.map(c => valeurPm(c.p)).filter(x => x !== undefined);
    const moyPm = moyenne(valsPm);
    const ecart = valsPm.length > 1 ? Math.sqrt(moyenne(valsPm.map(x => (x - moyPm) * (x - moyPm)))) : 0;
    const cv = moyPm ? ecart / moyPm : 0;
    const hb = horloge ? horloge.meilleure.h : 12;
    let type;
    if (pctBonH >= 0.75) type = "sommet";
    else if (co2 && co2.plus1000 / co2.n >= 0.10) type = "cocon";
    else if (pic && pic.i >= 3) type = "tempete";
    else if (dominantH >= 1) type = "citadin";
    else if (horloge && hb >= 5 && hb <= 10) type = "aube";
    else if (horloge && (hb >= 21 || hb <= 4)) type = "nuit";
    else type = "equilibre";
    const traits = [
      hb >= 5 && hb <= 11 ? "matin" : hb >= 12 && hb <= 17 ? "aprem" : hb >= 18 && hb <= 21 ? "soir" : "nuit",
      cv < 0.5 ? "stable" : cv < 1 ? "vivant" : "imprevisible",
      co2 ? (co2.sous800 / co2.n >= 0.9 ? "aere" : co2.plus1000 / co2.n >= 0.1 ? "confine" : "correct") : (pctBonH >= 0.6 ? "pur" : "urbain"),
    ];
    const aura = { type, traits, couleurs: AURAS[type] };

    return {
      annee, periode, debut, fin, partiel: !!d.partiel, moisDispo: d.moisDispo || 0, heures, jours, couverture, repartition, pctBonH,
      jourMeilleur, jourPire, champJour, pic, co2, horloge, jourSemaine, mois, compare, confort, aura,
      moyennePm: moyPm, champPm: champPic,
    };
  }

  // ---------- Calcul du récap « station » ----------
  // Grandeur principale : PM2.5 (sinon PM10, PM1). « Corrigé » = le modèle que le site applique (calibrage retenu),
  // sinon le meilleur du tournoi. Toutes les valeurs « corrigées » sont des prédictions validées (jour jamais vu).
  const uniteDe = k => (k === "co2" ? "ppm" : "µg/m³");
  const decDe = k => (k === "co2" ? 0 : 1);
  const nomModele = id => t("st.m." + id);
  const GRANDEURS_STATION = ["pm25", "pm10", "pm1", "co2"];   // ordre des puces de choix de la grandeur
  function calculerStation(d, forcer) {
    const C = d.comparaison;
    if (!C || C.format !== 1 || !C.mesures) return null;
    const champ = forcer ? (C.mesures[forcer] && C.mesures[forcer].serie && C.mesures[forcer].modeles ? forcer : null)
      : ["pm25", "pm10", "pm1"].find(k => C.mesures[k] && C.mesures[k].serie && C.mesures[k].modeles);
    if (!champ) return null;
    const M = C.mesures[champ], ser = M.serie;
    const t0 = Date.parse(ser.t0), n = ser.y ? ser.y.length : 0;
    if (!n || !Number.isFinite(t0) || ser.x.length !== n || ser.t.length !== n) return null;
    const T = ser.t.map(k => t0 + k * H);
    const brut = M.modeles.brut && Object.assign({ id: "brut" }, M.modeles.brut);
    const candidats = Object.keys(M.modeles)
      .filter(id => id !== "brut" && M.modeles[id] && Number.isFinite(M.modeles[id].rmse) && Array.isArray(M.modeles[id].pred) && M.modeles[id].pred.length === n)
      .map(id => Object.assign({ id }, M.modeles[id]))
      .sort((x, y) => x.rmse - y.rmse);
    if (!brut || !candidats.length) return null;
    const meilleur = candidats[0];
    // témoin (CO2 « decalage_t », température de la station) : comparé, jamais appliqué ; « corrigé » n'en est jamais un
    const meilleurApplicable = candidats.find(m => !m.temoin) || null;
    const retenu = (M.retenu && candidats.find(m => m.id === M.retenu)) || null;
    const corr = retenu || meilleurApplicable || meilleur;
    const moyY = moyenne(ser.y), moyX = moyenne(ser.x);

    // Indice ATMO heure par heure (même seuils que la page), station / brut / corrigé
    const niv = v => indiceNiveau(champ, v);
    const nY = ser.y.map(niv), nX = ser.x.map(niv), nC = corr.pred.map(niv);
    let okX = 0, okC = 0, hautX = 0, basX = 0;
    for (let i = 0; i < n; i++) { if (nX[i] === nY[i]) okX++; if (nC[i] === nY[i]) okC++; if (nX[i] > nY[i]) hautX++; if (nX[i] < nY[i]) basX++; }

    // Effet de l'humidité (mesurée dans le capteur de particules) : capteur brut / station par tranche d'humidité
    let humidite = null;
    if (Array.isArray(ser.h) && ser.h.length === n) {
      const bandes = [[0, 50], [50, 65], [65, 80], [80, 101]].map(([de, a]) => ({ de, a, sx: 0, sy: 0, n: 0 }));
      ser.h.forEach((hh, i) => {
        if (hh === null || hh === undefined) return;
        const B = bandes.find(x => hh >= x.de && hh < x.a);
        if (B) { B.sx += ser.x[i]; B.sy += ser.y[i]; B.n++; }
      });
      const ok = bandes.filter(B => B.n >= 4 && B.sy > 0).map(B => Object.assign(B, { r: B.sx / B.sy }));
      if (ok.length >= 2 && ok[ok.length - 1].r >= ok[0].r * 1.1) humidite = { bandes: ok, sec: ok[0], humide: ok[ok.length - 1] };
    }

    // Plus forte heure de la station
    let iPic = 0;
    ser.y.forEach((v, i) => { if (v > ser.y[iPic]) iPic = i; });

    // Les autres grandeurs : erreur brute -> erreur corrigée
    const autres = ["pm1", "pm25", "pm10", "co2"].filter(k => k !== champ && C.mesures[k] && C.mesures[k].modeles).map(k => {
      const m = C.mesures[k], b = m.modeles.brut;
      const ids = Object.keys(m.modeles).filter(id => id !== "brut" && m.modeles[id] && Number.isFinite(m.modeles[id].rmse) && !m.modeles[id].temoin);
      if (!b || !Number.isFinite(b.rmse) || !ids.length) return null;
      const id = m.retenu && m.modeles[m.retenu] ? m.retenu : ids.sort((x, y) => m.modeles[x].rmse - m.modeles[y].rmse)[0];
      const c = m.modeles[id];
      return { k, id, brut: b.rmse, corr: c.rmse, biais: b.biais, rmseDecalage: m.modeles.decalage && Number.isFinite(m.modeles.decalage.rmse) ? m.modeles.decalage.rmse : null, gain: b.rmse > 0 ? (1 - c.rmse / b.rmse) * 100 : 0,
        applique: !!(m.retenu && m.modeles[m.retenu]), refus: m.refus || null, exclues: m.exclues || null, heures: m.heures };
    }).filter(Boolean);

    // Colocalisation : dates (fin absente ou à venir : en cours)
    const per = (C.colocation && Array.isArray(C.colocation.periodes)) ? C.colocation.periodes : [];
    const debut = per.length && Number.isFinite(Date.parse(per[0].debut)) ? Date.parse(per[0].debut) : T[0];
    const finTexte = per.length ? per[per.length - 1].fin : null;
    const fin = finTexte && Number.isFinite(Date.parse(finTexte)) ? Date.parse(finTexte) : null;
    const E = M.enrichi && M.enrichi.enrichi && M.enrichi.simple && M.enrichi.brut ? M.enrichi : null;
    return {
      station: true, periode: d.periode, champ, unite: uniteDe(champ),
      nom: (C.station && C.station.nom) || nomStationCourt(), court: nomStationCourt(C.station && C.station.nom),
      heures: n, jours: M.jours || new Set(T.map(minuit)).size, T, ser, brut, candidats, meilleur, meilleurApplicable, retenu, corr,
      poids: M.poids, validation: M.validation, refus: M.refus || null, moyY, moyX,
      surplus: moyY > 0 ? (moyX / moyY - 1) * 100 : null,
      gain: brut.rmse > 0 ? (1 - corr.rmse / brut.rmse) * 100 : 0,
      accord: { brut: okX / n * 100, corr: okC / n * 100, haut: hautX / n * 100, bas: basX / n * 100, nY, nX, nC },
      humidite, pic: { t: T[iPic], y: ser.y[iPic], x: ser.x[iPic], c: corr.pred[iPic] },
      enrichi: E,
      apprentissage: (M.apprentissage || []).filter(x => Number.isFinite(x.rmse_brut) && Number.isFinite(x.rmse_modele) && x.rmse_brut > 0),
      autres, debut, fin, enCours: !fin || fin > Date.now(),
    };
  }

  // =====================================================================================================================
  // ÉCRANS : chacun dit s'il a de quoi s'afficher (si) et se construit (faire). L'ordre est celui de la story.
  // =====================================================================================================================
  function ecran(id, o) {
    const el = h("section", "rc-ecran rc-e-" + id, null, { "aria-roledescription": t("diapo") });
    el.style.setProperty("--f", o.fond);
    el.style.setProperty("--e", o.encre);
    el.style.setProperty("--x", o.accent || o.encre);
    el.hidden = true;
    return { id, el, fond: o.fond, encre: o.encre, transition: o.transition || "volet", duree: o.duree || 8000, entrer: o.entrer || null, resume: "" };
  }
  function corps(e, classe) {
    const c = h("div", "rc-corps " + (classe || ""));
    e.el.append(c);
    return c;
  }
  // Rangées de texte qui défilent en fond (mot répété, en contour)
  function defile(mot, n) {
    const d = h("div", "rc-deco rc-defile", null, { "aria-hidden": "true" });
    // juste assez de répétitions pour dépasser la largeur de l'écran (chaque ligne est une image en mémoire graphique)
    const fois = Math.max(2, Math.ceil(18 / (Array.from(mot).length + 3)));
    for (let k = 0; k < (n || 4); k++) {
      const r = h("div", "rc-defile-ligne" + (k % 2 ? " inverse" : ""));
      const txt = (mot + " · ").repeat(fois);
      r.append(h("span", null, txt), h("span", null, txt));
      d.append(r);
    }
    return d;
  }

  const ECRANS = [
    // ---- 1. Ouverture ----
    {
      si: () => true,
      faire(S) {
        const e = ecran("intro", { fond: COULEURS.encre, encre: COULEURS.papier, accent: COULEURS.cyan, transition: "cercle", duree: 6500 });
        e.el.append(defile(t("intro.defile"), 4));
        const bandes = h("div", "rc-deco rc-bandes", null, { "aria-hidden": "true" });
        NIVEAUX.forEach((n, k) => { const b = h("span"); b.style.setProperty("--c", n.ciel); b.style.setProperty("--k", k); b.style.setProperty("--hb", (16 + ((k * 23) % 30)) + "%"); bandes.append(b); });
        e.el.append(bandes);
        const c = corps(e, "rc-haut-gauche");
        c.append(motGeant(S.annee ? String(S.periode.annee) : t("intro.geant_semaine"), "rc-accent rc-tres-grand", 1));
        c.append(a(h("p", "rc-titre", t(S.annee ? "intro.titre_annee" : "intro.titre_semaine")), "monte", 4));
        const fin = S.annee ? Math.min(S.fin, Date.now()) : S.fin;
        c.append(a(h("p", "rc-sous", t("intro.plage", { debut: dateSimple(S.annee ? S.debut : S.debut), fin: dateSimple(fin) })), "monte", 5));
        // année sans un an de mesures continues : on dit combien de mois le récap couvre
        if (S.annee && S.partiel && S.moisDispo > 0) {
          c.append(a(h("p", "rc-sous rc-accent", t(S.moisDispo === 1 ? "intro.mois_dispo_un" : "intro.mois_dispo", { n: S.moisDispo })), "monte", 5));
        }
        c.append(a(h("p", "rc-note", t("intro.lieu")), "monte", 6));
        e.resume = t(S.annee ? "intro.titre_annee" : "intro.titre_semaine");
        return e;
      },
    },
    // ---- 2. Le capteur a veillé ----
    {
      si: S => S.couverture.heures > 0,
      faire(S) {
        const C = S.couverture;
        const e = ecran("veille", { fond: COULEURS.cobalt, encre: COULEURS.papier, accent: COULEURS.jaune, transition: "volet", duree: 7500 });
        const ondes = h("div", "rc-deco rc-ondes", null, { "aria-hidden": "true" });
        for (let k = 0; k < 5; k++) { const o = h("span"); o.style.setProperty("--k", k); ondes.append(o); }
        e.el.append(ondes);
        const c = corps(e);
        c.append(a(h("p", "rc-titre", t("veille.sur")), "monte", 0));
        const chiffre = a(h("p", "rc-chiffre", null, { "data-ajuste": "" }), "zoom", 2);
        chiffre.append(compteur(C.heures, 0));
        c.append(chiffre);
        c.append(a(h("p", "rc-unite", tpl("veille.unite", C.heures)), "monte", 3));
        c.append(a(h("p", "rc-sous", tpl("veille.sous", C.jours, { pct: nb(C.pct, 0) })), "monte", 5));
        if (C.tardif) c.append(a(h("p", "rc-note", t("veille.depuis", { date: dateSimple(C.depuis) })), "monte", 6));
        c.append(a(h("p", "rc-bulle-info", t("veille.litres", { litres: nb(Math.round(C.litres / 1000) * 1000, 0) })), "pop", 8));
        e.resume = t("veille.sur") + " " + nb(C.heures, 0) + " " + tpl("veille.unite", C.heures);
        return e;
      },
    },
    // ---- 3. Le verdict : niveau dominant et répartition ----
    {
      si: S => !!S.repartition,
      faire(S) {
        const R = S.repartition, N = NIVEAUX[R.dominant];
        const e = ecran("verdict", { fond: N.ciel, encre: N.texte, transition: "cercle", duree: 8500 });
        e.el.append(defile(N.mot.toUpperCase(), 4));
        const c = corps(e);
        c.append(a(h("p", "rc-titre", t("verdict.sur")), "monte", 0));
        c.append(motGeant(N.mot.toUpperCase(), "", 2));
        // 100 cases : une par pour cent (méthode du plus fort reste ; un niveau présent a toujours au moins une case)
        const parts = R.rep.map(n => n / R.total * 100);
        const cases = parts.map(Math.floor);
        let reste = 100 - cases.reduce((x, y) => x + y, 0);
        parts.map((x, k) => [x - Math.floor(x), k]).sort((x, y) => y[0] - x[0]).forEach(([, k]) => { if (reste > 0 && R.rep[k]) { cases[k]++; reste--; } });
        R.rep.forEach((n, k) => { if (n && !cases[k]) { cases[k] = 1; cases[R.dominant]--; } });
        const gaufre = a(h("div", "rc-gaufre", null, { "aria-hidden": "true" }), "monte", 5);
        let rang = 0, ligne = null;
        cases.forEach((n, k) => {
          for (let j = 0; j < n; j++) {
            if (rang % 20 === 0) { ligne = h("div", "rc-gaufre-ligne"); ligne.style.setProperty("--k", rang / 20); gaufre.append(ligne); }
            const i = h("i");
            i.style.setProperty("--c", NIVEAUX[k].ciel);
            ligne.append(i);
            rang++;
          }
        });
        c.append(gaufre);
        const legende = h("ul", "rc-legende");
        R.rep.forEach((n, k) => {
          if (!n) return;
          const li = a(h("li"), "monte", 6 + k * 0.5);
          const pastille = h("i");
          pastille.style.setProperty("--c", NIVEAUX[k].ciel);
          li.append(pastille, h("span", null, NIVEAUX[k].nom), h("b", null, pct(n / R.total * 100)));
          legende.append(li);
        });
        c.append(legende);
        const n = R.rep[R.dominant];
        const phrase = R.unite === "jours"
          ? tpl("verdict.jours", n, { total: nb(R.total, 0), nom: N.nom })
          : t("verdict.heures", { pct: nb(n / R.total * 100, 0), nom: N.nom });
        c.append(a(h("p", "rc-sous", phrase), "monte", 9));
        c.append(a(h("p", "rc-note", t(S.annee ? "verdict.note_annee" : "verdict.note_semaine")), "monte", 10));
        e.resume = t("verdict.sur") + " " + N.mot + ". " + phrase;
        return e;
      },
    },
    // ---- 4. Le jour le plus pur, le jour le plus chargé ----
    {
      si: S => !!S.jourMeilleur,
      faire(S) {
        const e = ecran("jours", { fond: COULEURS.encre, encre: COULEURS.papier, transition: "rideau", duree: 8500 });
        const moitie = (j, cle, sens, rang) => {
          const N = NIVEAUX[j.i];
          const m = a(h("div", "rc-moitie " + sens), sens === "haut" ? "gauche" : "droite", rang);
          m.style.setProperty("--f", N.ciel);
          m.style.setProperty("--e", N.texte);
          m.append(h("p", "rc-sur", t(cle)));
          const d = h("p", "rc-date");
          d.append(h("span", "rc-date-j", I18N.date(j.t, { weekday: "long" })), h("span", "rc-date-n", I18N.date(j.t, { day: "numeric", month: "short" })));
          m.append(d);
          const v = valeurPm(j.p);
          const ligne = h("p", "rc-valeur");
          ligne.append(h("b", null, nb(v, 1)), "\u00a0µg/m³ · " + nomDe(j.p.pm25 !== undefined ? "pm25" : "pm10"));
          m.append(ligne, h("p", "rc-etiquette", N.nom));
          return m;
        };
        const c = corps(e, "rc-plein");
        c.append(moitie(S.jourMeilleur, "jours.meilleur", "haut", 0));
        if (S.jourPire) c.append(moitie(S.jourPire, "jours.pire", "bas", 3));
        e.resume = t("jours.meilleur") + " : " + dateLongue(S.jourMeilleur.t) + (S.jourPire ? ". " + t("jours.pire") + " : " + dateLongue(S.jourPire.t) : "");
        return e;
      },
    },
    // ---- 5. Le record de particules ----
    {
      si: S => !!S.pic,
      faire(S) {
        const P = S.pic, N = NIVEAUX[P.i];
        const e = ecran("pic", { fond: COULEURS.encre, encre: COULEURS.papier, accent: VIFS[P.i], transition: "zoom", duree: 9000 });
        const eclats = h("div", "rc-deco rc-eclats", null, { "aria-hidden": "true" });
        for (let k = 0; k < 24; k++) {
          const g = h("span");
          const ang = hasard(0, Math.PI * 2), dist = hasard(30, 75);
          g.style.setProperty("--dx", (Math.cos(ang) * dist).toFixed(1) + "cqmin");
          g.style.setProperty("--dy", (Math.sin(ang) * dist).toFixed(1) + "cqmin");
          g.style.setProperty("--t", hasard(0.6, 2.4).toFixed(2));
          g.style.setProperty("--c", VIFS[Math.min(5, Math.max(0, P.i - 1 + (k % 3)))]);
          g.style.setProperty("--r", (k % 5) * 0.09 + "s");
          eclats.append(g);
        }
        e.el.append(eclats);
        const c = corps(e);
        c.append(a(h("p", "rc-titre", t("pic.sur")), "monte", 0));
        const chiffre = a(h("p", "rc-chiffre rc-accent", null, { "data-ajuste": "" }), "zoom", 2);
        chiffre.append(compteur(P.v, 1));
        c.append(chiffre);
        c.append(a(h("p", "rc-unite", "µg/m³ · " + nomDe(P.champ)), "monte", 3));
        const quand = S.annee ? dateLongue(P.t) + " · " + heureTexte(new Date(P.t).getHours())
          : dateLongue(P.t) + " · " + heureMinute(P.t);
        c.append(a(h("p", "rc-sous", quand), "monte", 4));
        const etiquette = a(h("p", "rc-etiquette", t("pic.niveau", { nom: N.nom })), "pop", 5);
        etiquette.style.setProperty("--c", N.ciel);
        etiquette.style.setProperty("--ct", N.texte);
        c.append(etiquette);
        if (P.autour.length >= 3) c.append(a(courbe(P.autour, P.t, VIFS[P.i]), "monte", 6));
        const notes = [t(S.annee ? "pic.note_annee" : "pic.note_semaine")];
        if (P.locaux) notes.push(tpl("pic.locaux", P.locaux));
        if (P.pm10 && P.champ === "pm25") notes.push(t("pic.pm10", { v: nb(P.pm10.v, 1) }));
        c.append(a(h("p", "rc-note", notes.join(" · ")), "monte", 8));
        e.resume = t("pic.sur") + " : " + ug(P.v) + ", " + quand;
        return e;
      },
    },
    // ---- 6. CO₂ et aération ----
    {
      si: S => !!S.co2,
      faire(S) {
        const C = S.co2;
        const e = ecran("co2", { fond: COULEURS.violet, encre: COULEURS.papier, accent: COULEURS.cyan, transition: "volet", duree: 8000 });
        const bulles = h("div", "rc-deco rc-bulles", null, { "aria-hidden": "true" });
        for (let k = 0; k < 10; k++) {
          const b = h("span");
          b.style.setProperty("--x", hasard(2, 94).toFixed(1) + "%");
          b.style.setProperty("--s", hasard(10, 46).toFixed(0) + "px");
          b.style.setProperty("--t", hasard(5, 11).toFixed(1) + "s");
          b.style.setProperty("--r", (-hasard(0, 10)).toFixed(1) + "s");
          bulles.append(b);
        }
        e.el.append(bulles);
        const c = corps(e);
        let resume;
        if (C.plus1000 > 0) {
          c.append(a(h("p", "rc-titre", t("co2.sur_haut")), "monte", 0));
          const chiffre = a(h("p", "rc-chiffre", null, { "data-ajuste": "" }), "zoom", 2);
          chiffre.append(compteur(C.plus1000, 0));
          c.append(chiffre);
          c.append(a(h("p", "rc-unite", tpl("co2.plus1000", C.plus1000)), "monte", 3));
          c.append(a(h("p", "rc-sous", tpl("co2.episodes", C.episodes)), "monte", 5));
          resume = nb(C.plus1000, 0) + " " + tpl("co2.plus1000", C.plus1000);
        } else {
          c.append(a(h("p", "rc-titre", t("co2.sur_bas")), "monte", 0));
          const chiffre = a(h("p", "rc-chiffre", null, { "data-ajuste": "" }), "zoom", 2);
          chiffre.append(compteur(C.sous800 / C.n * 100, 0), h("span", "rc-petit", t("pct_suffixe")));
          c.append(chiffre);
          c.append(a(h("p", "rc-unite", t("co2.du_temps")), "monte", 3));
          c.append(a(h("p", "rc-sous", t("co2.jamais")), "monte", 5));
          resume = t("co2.sur_bas") + " " + pct(C.sous800 / C.n * 100) + " " + t("co2.du_temps");
        }
        if (C.max) c.append(a(h("p", "rc-sous rc-fort", t("co2.record", { v: nb(C.max.v, 0), date: dateLongue(C.max.t) })), "monte", 6));
        c.append(a(h("p", "rc-note", t("co2.note")), "monte", 7));
        e.resume = resume;
        return e;
      },
    },
    // ---- 7. Le calendrier en couleurs ----
    {
      si: S => S.heures.length >= 6,
      faire(S) {
        const e = ecran("carte", { fond: COULEURS.papier, encre: COULEURS.encre, transition: "rideau", duree: 9500 });
        const c = corps(e);
        c.append(a(h("p", "rc-sur", t(S.annee ? "carte.sur_annee" : "carte.sur_semaine")), "monte", 0));
        c.append(a(h("p", "rc-titre rc-grand", t(S.annee ? "carte.titre_annee" : "carte.titre_semaine")), "monte", 1));
        c.append(a(S.annee ? grilleAnnee(S) : grilleSemaine(S), "monte", 2));
        const legende = h("ul", "rc-legende rc-legende-ligne");
        NIVEAUX.forEach((n, k) => {
          const li = a(h("li"), "monte", 4 + k * 0.3);
          const pastille = h("i");
          pastille.style.setProperty("--c", n.ciel);
          li.append(pastille, h("span", null, n.nom));
          legende.append(li);
        });
        const vide = a(h("li", "rc-sans"), "monte", 6);
        vide.append(h("i"), h("span", null, t("carte.vide")));
        legende.append(vide);
        c.append(legende);
        e.resume = t(S.annee ? "carte.sur_annee" : "carte.sur_semaine");
        return e;
      },
    },
    // ---- 8. L'heure la plus pure ----
    {
      si: S => !!S.horloge,
      faire(S) {
        const Ho = S.horloge;
        const e = ecran("horloge", { fond: COULEURS.lilas, encre: COULEURS.encre, transition: "cercle", duree: 9000 });
        const c = corps(e);
        c.append(a(h("p", "rc-titre", t("horloge.sur")), "monte", 0));
        c.append(motGeant(heureTexte(Ho.meilleure.h), "rc-moyen rc-sans-maj", 1));
        c.append(a(cadran(Ho), "tourne", 2));
        c.append(a(h("p", "rc-sous", t("horloge.sous", { champ: nomDe(Ho.champ), v: nb(Ho.meilleure.v, 1) })), "monte", 5));
        c.append(a(h("p", "rc-sous rc-fort", t("horloge.pire", { h: heureTexte(Ho.pire.h), v: nb(Ho.pire.v, 1) })), "monte", 6));
        if (S.jourSemaine) c.append(a(h("p", "rc-note", t("horloge.jour", { jour: nomJourSemaine(S.jourSemaine.k) })), "monte", 7));
        e.resume = t("horloge.sur") + " : " + heureTexte(Ho.meilleure.h);
        return e;
      },
    },
    // ---- 9a. Année : les mois ----
    {
      si: S => S.annee && !!S.mois,
      faire(S) {
        const M = S.mois;
        const e = ecran("mois", { fond: COULEURS.jaune, encre: COULEURS.encre, transition: "volet", duree: 8500 });
        e.el.append(h("div", "rc-deco rc-tache", null, { "aria-hidden": "true" }));
        const c = corps(e);
        c.append(a(h("p", "rc-titre", t("mois.sur")), "monte", 0));
        c.append(motGeant(nomMois(M.annee, M.meilleur.m).toUpperCase(), "rc-moyen", 1));
        const max = Math.max(...M.liste.map(x => x.v || 0)) || 1;
        const barres = a(h("div", "rc-barres-mois", null, { "aria-hidden": "true" }), "monte", 3);
        M.liste.forEach((x, k) => {
          const col = h("div", "rc-col" + (x.m === M.meilleur.m ? " rc-elu" : ""));
          const b = h("span", "rc-barre");
          if (x.v !== null && x.v !== undefined) {
            b.style.setProperty("--hb", Math.max(4, x.v / max * 100) + "%");
            b.style.setProperty("--c", NIVEAUX[Math.max(0, x.i)].ciel);
          } else b.classList.add("vide");
          b.style.setProperty("--k", k);
          const court = nomMois(M.annee, k, "narrow");
          col.append(b, h("span", "rc-col-nom", court.length > 2 ? String(k + 1) : court));   // japonais : « 10月 » trop large
          barres.append(col);
        });
        c.append(barres);
        c.append(a(h("p", "rc-sous", t("mois.valeur", { champ: nomDe(S.champPm || "pm25"), v: nb(M.meilleur.v, 1) })), "monte", 6));
        c.append(a(h("p", "rc-sous rc-fort", t("mois.pire", { mois: nomMois(M.annee, M.pire.m), v: nb(M.pire.v, 1) })), "monte", 7));
        e.resume = t("mois.sur") + " : " + nomMois(M.annee, M.meilleur.m);
        return e;
      },
    },
    // ---- 9b. Semaine : comparaison avec la semaine d'avant ----
    {
      si: S => !S.annee && !!S.compare,
      faire(S) {
        const L = S.compare.lignes, p = L[0];
        const e = ecran("compare", { fond: COULEURS.jaune, encre: COULEURS.encre, transition: "volet", duree: 8500 });
        const fleche = h("div", "rc-deco rc-fleche" + (p.pct > 0 ? " monte" : ""), null, { "aria-hidden": "true" });
        e.el.append(fleche);
        const c = corps(e);
        c.append(a(h("p", "rc-titre", t("compare.sur")), "monte", 0));
        const stable = Math.abs(p.pct) < 3;
        const signe = stable ? "≈ " : p.pct > 0 ? "+" : "−";
        const chiffre = a(h("p", "rc-chiffre", null, { "data-ajuste": "" }), "zoom", 2);
        chiffre.append(h("span", "rc-petit", signe), compteur(Math.abs(p.pct), 0), h("span", "rc-petit", t("pct_suffixe")));
        c.append(chiffre);
        c.append(a(h("p", "rc-unite", t(stable ? "compare.stable" : p.pct > 0 ? "compare.plus" : "compare.moins", { champ: nomDe(p.k) })), "monte", 3));
        const table = h("ul", "rc-lignes");
        L.forEach((l, k) => {
          const li = a(h("li"), "gauche", 5 + k);
          const u = l.k === "co2" ? "ppm" : "µg/m³", dec = l.k === "co2" ? 0 : 1;
          const fl = Math.abs(l.pct) < 3 ? "→" : l.pct > 0 ? "↗" : "↘";
          li.append(h("span", "rc-l-nom", nomDe(l.k)), h("span", "rc-l-val", nb(l.avant, dec) + " → " + nb(l.apres, dec) + "\u00a0" + u), h("b", "rc-l-fl", fl));
          table.append(li);
        });
        c.append(table);
        e.resume = t("compare.sur") + " : " + signe + pct(Math.abs(p.pct));
        return e;
      },
    },
    // ---- 10. Confort (température, humidité) ----
    {
      si: S => !!S.confort,
      faire(S) {
        const K = S.confort;
        const e = ecran("confort", { fond: COULEURS.orange, encre: COULEURS.encre, transition: "zoom", duree: 8000 });
        e.el.append(h("div", "rc-deco rc-soleil", null, { "aria-hidden": "true" }));
        const c = corps(e);
        c.append(a(h("p", "rc-titre", t("confort.sur")), "monte", 0));
        const chiffre = a(h("p", "rc-chiffre rc-moyen-chiffre", null, { "data-ajuste": "" }), "zoom", 2);
        chiffre.append(compteur(K.min.v, 1), h("span", "rc-petit", "° → "), compteur(K.max.v, 1), h("span", "rc-petit", "°"));
        c.append(chiffre);
        const bas = Math.floor(K.min.v) - 2, haut = Math.ceil(K.max.v) + 2;
        const pos = v => ((v - bas) / (haut - bas) * 100).toFixed(1) + "%";
        const thermo = a(h("div", "rc-thermo", null, { "aria-hidden": "true" }), "pousse-x", 3);
        [["min", K.min.v], ["moy", K.moyenne], ["max", K.max.v]].forEach(([cl, v]) => {
          const m = h("span", "rc-repere " + cl, nb(v, 1) + "°");
          m.style.setProperty("--p", pos(v));
          thermo.append(m);
        });
        c.append(thermo);
        c.append(a(h("p", "rc-sous", t("confort.extremes", { froid: dateCourte(K.min.t), chaud: dateCourte(K.max.t) })), "monte", 5));
        if (K.hum !== null) c.append(a(h("p", "rc-sous rc-fort", t("confort.hum", { v: nb(K.hum, 0) })), "monte", 6));
        if (K.zone !== null) c.append(a(h("p", "rc-note", t("confort.zone", { pct: nb(K.zone, 0) })), "monte", 7));
        e.resume = t("confort.sur") + " : " + nb(K.min.v, 1) + " → " + nb(K.max.v, 1) + "\u00a0°C";
        return e;
      },
    },
    // ---- 11. L'aura ----
    {
      si: S => !!S.repartition,
      faire(S) {
        const A = S.aura;
        const e = ecran("aura", { fond: COULEURS.encre, encre: COULEURS.papier, transition: "cercle", duree: 9500 });
        const halo = h("div", "rc-deco rc-halo", null, { "aria-hidden": "true" });
        A.couleurs.forEach((col, k) => { const b = h("span"); b.style.setProperty("--c", col); b.style.setProperty("--k", k); halo.append(b); });
        e.el.append(halo);
        const c = corps(e, "rc-bas");
        c.append(a(h("p", "rc-sur", t("aura.sur")), "monte", 0));
        c.append(motGeant(t("aura." + A.type + ".nom").toUpperCase(), "", 1));
        c.append(a(h("p", "rc-sous", t("aura." + A.type + ".texte")), "monte", 4));
        const tags = h("ul", "rc-tags");
        A.traits.forEach((tr, k) => tags.append(a(h("li", null, t("trait." + tr)), "pop", 6 + k)));
        c.append(tags);
        e.resume = t("aura.sur") + " : " + t("aura." + A.type + ".nom");
        return e;
      },
    },
    // ---- 12. Résumé et partage ----
    {
      si: () => true,
      faire(S) {
        const e = ecran("resume", { fond: COULEURS.papier, encre: COULEURS.encre, transition: "rideau", duree: 6000 });
        const c = corps(e);
        c.append(a(h("p", "rc-titre rc-grand", t("resume.titre")), "monte", 1));
        const grille = h("div", "rc-tuiles");
        tuilesResume(S).forEach((tu, k) => {
          const d = a(h("div", "rc-tuile" + (tu.large ? " large" : "") + (tu.sansMaj ? " sans-maj" : "")), "pop", 2 + k * 0.6);
          if (tu.fond) { d.style.setProperty("--tf", tu.fond); d.style.setProperty("--te", tu.encre); }
          d.append(h("span", "rc-tuile-nom", tu.nom), h("b", "rc-tuile-val", tu.val));
          if (tu.plus) d.append(h("span", "rc-tuile-plus", tu.plus));
          grille.append(d);
        });
        c.append(grille);
        const actions = a(h("div", "rc-actions"), "monte", 7);
        const bouton = (cle, classe, action) => {
          const b = h("button", "rc-action " + (classe || ""), t(cle), { type: "button" });
          b.addEventListener("click", action);
          actions.append(b);
          return b;
        };
        bouton("resume.partager", "principal", () => partager(S));
        bouton("resume.revoir", "", () => aller(0, 1));
        bouton("resume.autre", "", () => revenirAccueil());
        c.append(actions);
        c.append(h("p", "rc-message", "", { role: "status", "aria-live": "polite" }));
        e.resume = t("resume.titre");
        return e;
      },
    },
  ];

  // =====================================================================================================================
  // ÉCRANS DE LA PÉRIODE « STATION » : le capteur face à la station officielle, puis les modèles de correction
  // =====================================================================================================================
  const COUL_BRUT = "#ff5050", COUL_BRUT_CLAIR = "#e2530f";   // capteur brut (sur fond sombre / sur fond clair)
  const COUL_CORR = COULEURS.cyan, COUL_CORR_CLAIR = COULEURS.cobalt;
  const valeurU = (S, v, k) => nb(v, decDe(k || S.champ)) + "\u00a0" + uniteDe(k || S.champ);
  // Erreur typique (RMSE) : une décimale de plus que la mesure sous 10, pour départager des modèles proches
  // (ex. 1,45 et 1,49 µg/m³ s'affichaient tous deux « ± 1,5 »)
  const erreurU = (v, k) => "±\u00a0" + nb(v, decDe(k) === 0 ? (v < 100 ? 1 : 0) : (v < 10 ? 2 : 1)) + "\u00a0" + uniteDe(k);
  // Six bandes aux couleurs de l'indice ATMO (décor)
  function bandesAtmo(base) {
    const bandes = h("div", "rc-deco rc-bandes", null, { "aria-hidden": "true" });
    NIVEAUX.forEach((n, k) => { const b = h("span"); b.style.setProperty("--c", n.ciel); b.style.setProperty("--k", k); b.style.setProperty("--hb", (base + ((k * 23) % 30)) + "%"); bandes.append(b); });
    return bandes;
  }
  // Ligne d'un classement : rang, nom (et précision), valeur, barre proportionnelle (part de la plus grande)
  function ligneClassement(o, rang) {
    const li = a(h("li", "rc-cl" + (o.classe ? " " + o.classe : "")), "gauche", rang);
    li.style.setProperty("--l", borne(o.part, 0.02, 1).toFixed(3));
    if (o.couleur) li.style.setProperty("--c", o.couleur);
    li.append(h("span", "rc-cl-rang", o.rang === undefined ? "" : String(o.rang)));
    const nom = h("span", "rc-cl-nom");
    nom.append(h("b", null, o.nom));
    if (o.badge) nom.append(h("span", "rc-badge", o.badge));
    if (o.desc) nom.append(h("small", null, o.desc));
    li.append(nom, h("span", "rc-cl-val", o.val), h("i", "rc-cl-barre", null, { "aria-hidden": "true" }));
    return li;
  }

  const ECRANS_STATION = [
    // ---- 1. En stage à la station ----
    {
      si: () => true,
      faire(S) {
        const e = ecran("st-intro", { fond: COULEURS.encre, encre: COULEURS.papier, accent: COULEURS.cyan, transition: "cercle", duree: 6500 });
        e.el.append(defile(S.court.toUpperCase(), 4));
        e.el.append(bandesAtmo(14));
        const c = corps(e, "rc-haut-gauche");
        c.append(a(h("p", "rc-sur", t("st.intro.sur")), "monte", 0));
        c.append(motGeant(S.court.toUpperCase(), "rc-accent", 1));
        c.append(a(h("p", "rc-titre", t("st.intro.titre")), "monte", 4));
        const plage = S.enCours
          ? t("st.intro.depuis", { debut: dateSimple(S.debut), nom: S.nom })
          : t("st.intro.plage", { debut: dateSimple(S.debut), fin: dateSimple(S.fin), nom: S.nom });
        c.append(a(h("p", "rc-sous", plage), "monte", 5));
        c.append(a(h("p", "rc-note", t(S.enCours ? "st.intro.en_cours" : "st.intro.note")), "monte", 6));
        e.resume = t("st.intro.titre") + " " + plage;
        return e;
      },
    },
    // ---- 2. Côte à côte ----
    {
      si: () => true,
      faire(S) {
        const e = ecran("st-heures", { fond: COULEURS.cobalt, encre: COULEURS.papier, accent: COULEURS.jaune, transition: "volet", duree: 7000 });
        const ondes = h("div", "rc-deco rc-ondes", null, { "aria-hidden": "true" });
        for (let k = 0; k < 5; k++) { const o = h("span"); o.style.setProperty("--k", k); ondes.append(o); }
        e.el.append(ondes);
        const c = corps(e);
        c.append(a(h("p", "rc-titre", t("st.heures.sur")), "monte", 0));
        const chiffre = a(h("p", "rc-chiffre", null, { "data-ajuste": "" }), "zoom", 2);
        chiffre.append(compteur(S.heures, 0));
        c.append(chiffre);
        c.append(a(h("p", "rc-unite", tpl("st.heures.unite", S.heures)), "monte", 3));
        c.append(a(h("p", "rc-sous", tpl("st.heures.sous", S.jours)), "monte", 5));
        c.append(a(h("p", "rc-bulle-info", t("st.heures.bulle")), "pop", 7));
        e.resume = nb(S.heures, 0) + " " + tpl("st.heures.unite", S.heures);
        return e;
      },
    },
    // ---- 3. Premier face-à-face : moyennes brutes ----
    {
      parMesure: true,
      si: S => S.surplus !== null,
      faire(S) {
        const e = ecran("st-face", { fond: COULEURS.orange, encre: COULEURS.encre, transition: "zoom", duree: 9000 });
        const c = corps(e);
        c.append(a(h("p", "rc-titre", t("st.face.sur")), "monte", 0));
        const p = S.surplus, juste = Math.abs(p) < 5;
        const chiffre = a(h("p", "rc-chiffre rc-moyen-chiffre", null, { "data-ajuste": "" }), "zoom", 2);
        chiffre.append(h("span", "rc-petit", juste ? "≈ " : p > 0 ? "+" : "−"), compteur(Math.abs(p), 0), h("span", "rc-petit", t("pct_suffixe")));
        c.append(chiffre);
        c.append(a(h("p", "rc-unite", t(juste ? "st.face.juste" : p > 0 ? "st.face.plus" : "st.face.moins", { champ: nomDe(S.champ) })), "monte", 3));
        // deux colonnes : station et capteur brut
        const max = Math.max(S.moyY, S.moyX) || 1;
        const duel = a(h("div", "rc-duel", null, { "aria-hidden": "true" }), "monte", 4);
        [["st.face.station", S.moyY, COULEURS.papier], ["st.face.capteur", S.moyX, COULEURS.encre]].forEach(([cle, v, coul], k) => {
          const col = h("div", "rc-duel-col");
          col.style.setProperty("--hb", Math.max(6, v / max * 100).toFixed(1) + "%");
          col.style.setProperty("--c", coul);
          col.style.setProperty("--k", k);
          col.append(h("b", "rc-duel-val", nb(v, 1)), h("span", "rc-duel-barre"), h("span", "rc-duel-nom", t(cle)));
          duel.append(col);
        });
        c.append(duel);
        if (Number.isFinite(S.brut.r)) c.append(a(h("p", "rc-sous rc-fort", t(S.brut.r >= 0.9 ? "st.face.correlation" : "st.face.correlation_faible", { r: nb(S.brut.r, 2) })), "monte", 6));
        c.append(a(h("p", "rc-note", t(S.champ === "co2" ? "st.face.note_gaz" : "st.face.note", { champ: nomDe(S.champ), u: S.unite })), "monte", 7));
        e.resume = t("st.face.sur") + " : " + valeurU(S, S.moyY) + " / " + valeurU(S, S.moyX);
        return e;
      },
    },
    // ---- 4. Heure par heure : les trois courbes ----
    {
      parMesure: true,
      si: S => S.heures >= 6,
      faire(S) {
        const e = ecran("st-courbe", { fond: COULEURS.papier, encre: COULEURS.encre, transition: "rideau", duree: 10000 });
        const c = corps(e);
        c.append(a(h("p", "rc-sur", t("st.courbe.sur", { champ: nomDe(S.champ) })), "monte", 0));
        c.append(a(h("p", "rc-titre rc-grand", t("st.courbe.titre")), "monte", 1));
        const legende = a(h("ul", "rc-traits"), "monte", 2);
        [["st.courbe.station", COULEURS.encre, ""], ["st.courbe.brut", COUL_BRUT_CLAIR, ""], ["st.courbe.corrige", COUL_CORR_CLAIR, nomModele(S.corr.id)]].forEach(([cle, coul, plus]) => {
          const li = h("li");
          li.style.setProperty("--c", coul);
          li.append(h("i"), h("span", null, t(cle, { modele: plus })));
          legende.append(li);
        });
        c.append(legende);
        c.append(a(courbesStation(S), "monte", 3));
        const hh = new Date(S.pic.t).getHours();
        c.append(a(h("p", "rc-sous", t("st.courbe.pic", { date: dateCourte(S.pic.t), h: heureTexte(hh) })), "monte", 5));
        const chiffres = a(h("p", "rc-sous rc-fort rc-trio"), "monte", 6);
        [[t("st.courbe.station"), S.pic.y, COULEURS.encre], [t("st.courbe.brut"), S.pic.x, COUL_BRUT_CLAIR], [t("st.courbe.corrige_court"), S.pic.c, COUL_CORR_CLAIR]].forEach(([nom, v, coul]) => {
          const sp = h("span");
          sp.style.setProperty("--c", coul);
          sp.append(h("i"), nom + " ", h("b", null, nb(v, 1)));
          chiffres.append(sp);
        });
        chiffres.append(h("span", "rc-trio-u", S.unite));
        c.append(chiffres);
        c.append(a(h("p", "rc-note", t("st.courbe.note", { modele: nomModele(S.corr.id) })), "monte", 7));
        e.resume = t("st.courbe.titre") + ". " + t("st.courbe.pic", { date: dateCourte(S.pic.t), h: heureTexte(hh) });
        return e;
      },
    },
    // ---- 5. Le grand rangement : nuage de points brut -> corrigé ----
    {
      parMesure: true,
      si: S => S.heures >= 6,
      faire(S) {
        const e = ecran("st-nuage", { fond: COULEURS.encre, encre: COULEURS.papier, accent: COULEURS.cyan, transition: "zoom", duree: 9500 });
        const c = corps(e);
        c.append(a(h("p", "rc-titre", t("st.nuage.sur")), "monte", 0));
        const boite = a(h("div", "rc-nuage", null, { "aria-hidden": "true" }), "zoom", 1);
        const cv = h("canvas");
        boite.append(cv, h("span", "rc-nuage-ax x", t("st.nuage.ax_station")), h("span", "rc-nuage-ax y", t("st.nuage.ax_capteur")),
          h("span", "rc-nuage-diag", t("st.nuage.diagonale")));
        c.append(boite);
        const legende = a(h("ul", "rc-traits rc-points"), "monte", 3);
        [["st.nuage.brut", COUL_BRUT], ["st.nuage.corrige", COUL_CORR]].forEach(([cle, coul]) => {
          const li = h("li"); li.style.setProperty("--c", coul); li.append(h("i"), h("span", null, t(cle))); legende.append(li);
        });
        c.append(legende);
        c.append(a(h("p", "rc-sous", t("st.nuage.sous")), "monte", 4));
        c.append(a(h("p", "rc-sous rc-fort", t("st.nuage.ecart", { a: nb(S.brut.mae, decDe(S.champ)), b: nb(S.corr.mae, decDe(S.champ)), u: S.unite })), "monte", 5));
        e.entrer = () => animerNuage(cv, S, e.el);
        e.resume = t("st.nuage.sur") + ". " + t("st.nuage.ecart", { a: nb(S.brut.mae, 1), b: nb(S.corr.mae, 1), u: S.unite });
        return e;
      },
    },
    // ---- 6. L'humidité qui gonfle ----
    {
      parMesure: true,
      si: S => !!S.humidite,
      faire(S) {
        const Hu = S.humidite;
        const e = ecran("st-humidite", { fond: COULEURS.cyan, encre: COULEURS.encre, transition: "volet", duree: 9000 });
        const gouttes = h("div", "rc-deco rc-bulles rc-gouttes", null, { "aria-hidden": "true" });
        for (let k = 0; k < 9; k++) {
          const b = h("span");
          b.style.setProperty("--x", hasard(4, 92).toFixed(1) + "%");
          b.style.setProperty("--s", hasard(12, 40).toFixed(0) + "px");
          b.style.setProperty("--t", hasard(6, 12).toFixed(1) + "s");
          b.style.setProperty("--r", (-hasard(0, 10)).toFixed(1) + "s");
          gouttes.append(b);
        }
        e.el.append(gouttes);
        const c = corps(e);
        c.append(a(h("p", "rc-titre", t("st.hum.sur")), "monte", 0));
        const chiffre = a(h("p", "rc-chiffre rc-moyen-chiffre", null, { "data-ajuste": "" }), "zoom", 2);
        chiffre.append(h("span", "rc-petit", "×"), compteur(Hu.humide.r, 1));
        c.append(chiffre);
        const bande = B => (B.de === 0 ? t("st.hum.moins", { v: B.a }) : B.a > 100 ? t("st.hum.plus", { v: B.de }) : t("st.hum.entre", { de: B.de, a: B.a }));
        c.append(a(h("p", "rc-unite", t("st.hum.unite", { bande: bande(Hu.humide), champ: nomDe(S.champ) })), "monte", 3));
        const max = Math.max(...Hu.bandes.map(B => B.r));
        const barres = a(h("div", "rc-barres", null, { "aria-hidden": "true" }), "monte", 4);
        barres.style.setProperty("--n", Hu.bandes.length);
        Hu.bandes.forEach((B, k) => {
          const col = h("div", "rc-col" + (B === Hu.humide ? " rc-elu" : ""));
          const b = h("span", "rc-barre");
          b.style.setProperty("--hb", Math.max(6, B.r / max * 100).toFixed(1) + "%");
          b.style.setProperty("--c", k === Hu.bandes.length - 1 ? COULEURS.cobalt : COULEURS.papier);
          b.style.setProperty("--k", k);
          col.append(h("span", "rc-col-val", "×" + nb(B.r, 1)), b, h("span", "rc-col-nom", bande(B)));
          barres.append(col);
        });
        c.append(barres);
        c.append(a(h("p", "rc-sous", t("st.hum.sous", { sec: "×" + nb(Hu.sec.r, 1), bande: bande(Hu.sec) })), "monte", 6));
        c.append(a(h("p", "rc-note", t("st.hum.note")), "monte", 7));
        e.resume = t("st.hum.sur") + " : ×" + nb(Hu.humide.r, 1);
        return e;
      },
    },
    // ---- 7. Le tournoi des corrections ----
    {
      parMesure: true,
      si: S => S.candidats.length >= 1,
      faire(S) {
        const e = ecran("st-tournoi", { fond: COULEURS.jaune, encre: COULEURS.encre, transition: "rideau", duree: 11000 });
        e.el.append(h("div", "rc-deco rc-tache", null, { "aria-hidden": "true" }));
        const c = corps(e);
        c.append(a(h("p", "rc-sur", t("st.tournoi.sur", { champ: nomDe(S.champ) })), "monte", 0));
        c.append(a(h("p", "rc-titre rc-grand", t("st.tournoi.titre")), "monte", 1));
        const liste = h("ol", "rc-classement");
        const k = S.champ;
        // au plus 6 formules (les meilleures, plus celle du site) : l'écran n'a pas la place pour toutes
        const montres = S.candidats.filter((m, i) => i < 6 || (S.retenu && m.id === S.retenu.id));
        montres.forEach((m, i) => {
          const li = liste.appendChild(ligneClassement({
            rang: S.candidats.indexOf(m) + 1, nom: nomModele(m.id), desc: t("st.m." + m.id + "_d"), val: erreurU(m.rmse, k),
            part: m.rmse / S.brut.rmse, classe: i === 0 ? "gagnant" : "",
            badge: S.retenu && m.id === S.retenu.id ? t("st.tournoi.site") : m.temoin ? t("st.tournoi.temoin") : "",
          }, 2 + i * 0.6));
          // écran peu haut : au-delà du podium, seule la formule du site reste (voir ajuster)
          if (i >= 3 && !(S.retenu && m.id === S.retenu.id)) li.dataset.secondaire = "1";
        });
        liste.append(ligneClassement({ nom: nomModele("brut"), desc: t("st.m.brut_d"), val: erreurU(S.brut.rmse, k), part: 1, classe: "brut" }, 2 + montres.length * 0.6));
        c.append(liste);
        const g = S.brut.rmse > 0 ? (1 - S.meilleur.rmse / S.brut.rmse) * 100 : 0;
        c.append(a(h("p", "rc-sous rc-fort", t("st.tournoi.gagnant", { nom: nomModele(S.meilleur.id), g: nb(g, 0) })), "monte", 6));
        const notes = [t(S.validation === "jour" ? "st.tournoi.note_jour" : "st.tournoi.note_tranche")];
        // Une phrase selon le scénario (elle explique ce que le site fait de ce classement) :
        //  - rien d'appliqué : on dit pourquoi (gain sous le seuil, coefficients hors bornes, pas assez d'heures) ;
        //  - corrections au coude à coude (écart relatif entre la meilleure et la moins bonne sous 5 %) : on le dit, à la
        //    place de la note sur la validation (l'écran n'a pas la place pour les deux) ;
        //  - le vainqueur est le modèle du site ;
        //  - le site garde un modèle plus simple : le vainqueur ne le bat pas d'au moins 3 % (règle de parcimonie) ;
        //  - sinon : le site ne change de modèle qu'après une victoire nette.
        const pire = montres[montres.length - 1];
        const egalite = S.candidats.length >= 2 && S.meilleur.rmse > 0 && (pire.rmse - S.meilleur.rmse) / S.meilleur.rmse < 0.05;
        const ORDRE = ["decalage", "proportionnel", "ratio", "lineaire", "lineaire_co2", "derive", "decalage_t", "decalage_th", "lineaire_hr", "ratio_sec", "hygroscopique", "hygro_hr", "quadratique", "interaction", "complet"];
        // vainqueur témoin (température de la station, inconnue de la carte) : le site se compare au meilleur modèle applicable
        const rival = S.meilleur.temoin ? (S.meilleurApplicable || S.meilleur) : S.meilleur;
        const plusSimple = S.retenu && ORDRE.indexOf(S.retenu.id) >= 0 && ORDRE.indexOf(S.retenu.id) < ORDRE.indexOf(rival.id);
        let phrase;
        if (!S.retenu) phrase = t(S.refus === "gain" ? "st.tournoi.aucun_gain" : S.refus === "bornes" ? "st.tournoi.aucun_bornes" : S.refus === "donnees" ? "st.tournoi.aucun_donnees" : "st.tournoi.aucun", { g: nb(Math.max(0, S.gain), 0), seuil: 10 });
        else if (egalite) phrase = t("st.tournoi.egalite_site", { p: 5, nom: nomModele(S.retenu.id) });
        else if (S.retenu.id === rival.id) phrase = t(S.meilleur.temoin ? "st.tournoi.applique_temoin" : "st.tournoi.applique");
        else if (plusSimple) phrase = t("st.tournoi.simple", { nom: nomModele(S.retenu.id), gagnant: nomModele(rival.id), p: 3 });
        else phrase = t("st.tournoi.prudence", { nom: nomModele(S.retenu.id) });
        if (S.meilleur.temoin) phrase = t("st.tournoi.temoin_gagne", { nom: nomModele(S.meilleur.id) }) + " " + phrase;
        if (!S.retenu && egalite) notes.splice(0, notes.length, t("st.tournoi.egalite", { p: 5 }), phrase);
        else if (egalite && S.retenu) notes.splice(0, notes.length, phrase);
        else notes.push(phrase);
        const note = h("p", "rc-note", notes.join(" "));
        const autres = h("span", "rc-autres", null, { "data-n": String(S.candidats.length - montres.length) });
        note.append(autres);
        compterAutres(note);
        c.append(a(note, "monte", 7));
        e.resume = t("st.tournoi.titre") + " : " + t("st.tournoi.gagnant", { nom: nomModele(S.meilleur.id), g: nb(g, 0) });
        return e;
      },
    },
    // ---- 8. Le modèle expérimental (taille des particules) ----
    {
      parMesure: true,
      si: S => !!S.enrichi,
      faire(S) {
        const E = S.enrichi, k = S.champ;
        const e = ecran("st-exp", { fond: COULEURS.violet, encre: COULEURS.papier, accent: COULEURS.cyan, transition: "zoom", duree: 9500 });
        const eclats = h("div", "rc-deco rc-grains", null, { "aria-hidden": "true" });
        for (let j = 0; j < 14; j++) {
          const g = h("span");
          g.style.setProperty("--x", hasard(2, 96).toFixed(1) + "%");
          g.style.setProperty("--y", hasard(4, 94).toFixed(1) + "%");
          g.style.setProperty("--s", (j % 3 === 0 ? hasard(18, 30) : hasard(5, 12)).toFixed(0) + "px");
          g.style.setProperty("--r", (-hasard(0, 6)).toFixed(1) + "s");
          eclats.append(g);
        }
        e.el.append(eclats);
        const c = corps(e);
        c.append(a(h("p", "rc-sur", t("st.exp.sur")), "monte", 0));
        c.append(a(h("p", "rc-titre", t("st.exp.titre")), "monte", 1));
        const liste = h("ol", "rc-classement");
        // classés du meilleur au moins bon ; le modèle expérimental reste en couleur, la mesure brute en dernier
        const lignes = [
          { nom: nomModele("enrichi"), desc: t("st.m.enrichi_d"), r: E.enrichi.rmse, classe: "exp" },
          { nom: nomModele(E.base), desc: t("st.m." + E.base + "_d"), r: E.simple.rmse, classe: "" },
        ].sort((x, y) => x.r - y.r);
        lignes.push({ nom: nomModele("brut"), desc: t("st.m.brut_d"), r: E.brut.rmse, classe: "brut" });
        lignes.forEach((l, i) => liste.append(ligneClassement({ nom: l.nom, desc: l.desc, val: erreurU(l.r, k), part: l.r / E.brut.rmse, classe: l.classe }, 2 + i * 0.6)));
        c.append(liste);
        const g = E.simple.rmse > 0 ? (1 - E.enrichi.rmse / E.simple.rmse) * 100 : 0;
        const cle = g >= 3 ? "st.exp.gagne" : g > -3 ? "st.exp.egalite" : "st.exp.perd";
        c.append(a(h("p", "rc-sous rc-fort", t(cle, { g: nb(Math.abs(g), 0), base: nomModele(E.base) })), "monte", 5));
        c.append(a(h("p", "rc-note", t("st.exp.note", { h: nb(E.heures, 0) }) + (E.applique ? " " + t("st.exp.applique") : "")), "monte", 6));
        e.resume = t("st.exp.titre") + " " + t(cle, { g: nb(Math.abs(g), 0), base: nomModele(E.base) });
        return e;
      },
    },
    // ---- 9. Le capteur apprend, jour après jour ----
    {
      parMesure: true,
      si: S => S.apprentissage.length >= 2,
      faire(S) {
        const A = S.apprentissage, dernier = A[A.length - 1];
        const e = ecran("st-apprend", { fond: COULEURS.vert, encre: COULEURS.encre, transition: "volet", duree: 9000 });
        const c = corps(e);
        c.append(a(h("p", "rc-titre", t("st.apprend.sur")), "monte", 0));
        const g = Number.isFinite(dernier.gain_pct) ? dernier.gain_pct : (1 - dernier.rmse_modele / dernier.rmse_brut) * 100;
        const chiffre = a(h("p", "rc-chiffre rc-moyen-chiffre", null, { "data-ajuste": "" }), "zoom", 2);
        chiffre.append(h("span", "rc-petit", g >= 0 ? "−" : "+"), compteur(Math.abs(g), 0), h("span", "rc-petit", t("pct_suffixe")));
        c.append(chiffre);
        const jour = Date.parse(dernier.jour + "T12:00:00Z");
        c.append(a(h("p", "rc-unite", tpl("st.apprend.unite", dernier.jours_appris, { date: dateSimple(jour) })), "monte", 3));
        const max = Math.max(...A.map(x => x.rmse_brut)) || 1;
        const barres = a(h("div", "rc-barres rc-barres-duo", null, { "aria-hidden": "true" }), "monte", 4);
        barres.style.setProperty("--n", A.length);
        A.forEach((x, i) => {
          const col = h("div", "rc-col");
          const pile = h("span", "rc-pile");
          const fantome = h("span", "rc-barre fantome");
          fantome.style.setProperty("--hb", Math.max(4, x.rmse_brut / max * 100).toFixed(1) + "%");
          fantome.style.setProperty("--k", i);
          const plein = h("span", "rc-barre");
          plein.style.setProperty("--hb", Math.max(3, x.rmse_modele / max * 100).toFixed(1) + "%");
          plein.style.setProperty("--k", i + 0.5);
          plein.style.setProperty("--c", COULEURS.encre);
          pile.append(fantome, plein);
          col.append(pile, h("span", "rc-col-nom", I18N.date(Date.parse(x.jour + "T12:00:00Z"), { day: "numeric" })));
          barres.append(col);
        });
        c.append(barres);
        c.append(a(h("p", "rc-sous", t("st.apprend.sous")), "monte", 6));
        c.append(a(h("p", "rc-note", t("st.apprend.note", { modele: nomModele(dernier.modele || S.corr.id) })), "monte", 7));
        e.resume = t("st.apprend.sur") + " : " + (g >= 0 ? "−" : "+") + pct(Math.abs(g));
        return e;
      },
    },
    // ---- 10. Même couleur ATMO que la station ? ----
    {
      parMesure: true,
      si: S => S.heures >= 6 && CHAMPS_INDICE.includes(S.champ),
      faire(S) {
        const A = S.accord;
        const e = ecran("st-couleurs", { fond: COULEURS.papier, encre: COULEURS.encre, transition: "cercle", duree: 9500 });
        const c = corps(e);
        c.append(a(h("p", "rc-sur", t("st.couleurs.sur", { champ: nomDe(S.champ) })), "monte", 0));
        c.append(a(h("p", "rc-titre", t("st.couleurs.titre")), "monte", 1));
        const chiffre = a(h("p", "rc-chiffre rc-moyen-chiffre", null, { "data-ajuste": "" }), "zoom", 2);
        chiffre.append(compteur(A.corr, 0), h("span", "rc-petit", t("pct_suffixe")));
        c.append(chiffre);
        c.append(a(h("p", "rc-unite", t("st.couleurs.unite")), "monte", 3));
        const codes = h("div", "rc-codes");
        [["st.couleurs.station", A.nY], ["st.couleurs.brut", A.nX], ["st.couleurs.corrige", A.nC]].forEach(([cle, niv], k) => {
          const ligne = a(h("div", "rc-code-ligne"), "monte", 4 + k * 0.5);
          const barre = h("span", "rc-code", null, { "aria-hidden": "true" });
          barre.style.background = codeBarre(S.T, niv);
          barre.style.setProperty("--k", k);
          ligne.append(h("span", "rc-code-nom", t(cle)), barre);
          codes.append(ligne);
        });
        c.append(codes);
        c.append(a(h("p", "rc-sous rc-fort", t("st.couleurs.brut_pct", { pct: nb(A.brut, 0), haut: nb(A.haut, 0), bas: nb(A.bas, 0) })), "monte", 6));
        const presents = new Set([...A.nY, ...A.nX, ...A.nC].filter(i => i >= 0));
        const legende = h("ul", "rc-legende rc-legende-ligne");
        NIVEAUX.forEach((n, k) => {
          if (!presents.has(k)) return;
          const li = a(h("li"), "monte", 7);
          const pastille = h("i");
          pastille.style.setProperty("--c", n.ciel);
          li.append(pastille, h("span", null, n.nom));
          legende.append(li);
        });
        c.append(legende);
        c.append(a(h("p", "rc-note", t("st.couleurs.note", { champ: nomDe(S.champ) })), "monte", 8));
        e.resume = t("st.couleurs.titre") + " " + pct(A.corr) + " " + t("st.couleurs.unite");
        return e;
      },
    },
    // ---- 11. Les autres mesures ----
    {
      si: S => S.autres.length > 0,
      faire(S) {
        const e = ecran("st-autres", { fond: COULEURS.cobalt, encre: COULEURS.papier, accent: COULEURS.jaune, transition: "volet", duree: 8500 });
        e.el.append(defile(S.autres.map(x => nomDe(x.k)).join(" · "), 3));
        const c = corps(e);
        c.append(a(h("p", "rc-titre rc-grand", t("st.autres.sur")), "monte", 0));
        c.append(a(h("p", "rc-sous", t("st.autres.sous")), "monte", 1));
        const table = h("ul", "rc-lignes rc-lignes-st");
        S.autres.forEach((x, k) => {
          const li = a(h("li"), "gauche", 2 + k);
          const nom = h("span", "rc-l-nom");
          nom.append(nomDe(x.k), h("small", null, nomModele(x.id)));
          const dec = decDe(x.k);
          li.append(nom, h("span", "rc-l-val", "±\u00a0" + nb(x.brut, dec) + " → " + nb(x.corr, dec) + "\u00a0" + uniteDe(x.k)), h("b", "rc-l-fl", (x.gain >= 0 ? "−" : "+") + pct(Math.abs(x.gain))));
          table.append(li);
        });
        c.append(table);
        // Phrases selon le scénario (au plus deux, les plus utiles d'abord) :
        //  CO₂ : capteur figé (heures écartées) > déjà proche de la station, rien d'appliqué > simple décalage appliqué ;
        //  particules : celles dont la correction n'est pas encore appliquée.
        const phrases = [];
        const co2 = S.autres.find(x => x.k === "co2");
        if (co2) {
          if (co2.exclues && co2.exclues.heures > 0) phrases.push(t("st.autres.co2_fige", { v: nb(co2.exclues.valeur, 0), h: nb(co2.exclues.heures, 0) }));
          if (!co2.applique && co2.refus === "gain") phrases.push(t("st.autres.co2_proche", { e: nb(co2.brut, 0) }));
          else if (!co2.applique && co2.refus === "donnees") phrases.push(t("st.autres.co2_donnees", { h: nb(co2.heures || 0, 0) }));
          else if (co2.applique && Number.isFinite(co2.biais) && Math.abs(co2.biais) >= 5) {
            // Le texte suit le modèle réellement retenu : « simple décalage » seulement si c'est lui, sinon le modèle et, quand
            // on l'a, ce qu'un décalage seul aurait donné (une pente et un décalage ne corrigent pas comme un décalage).
            const v = (co2.biais > 0 ? "+" : "−") + nb(Math.abs(co2.biais), 0);
            if (co2.id === "decalage") phrases.push(t("st.autres.co2", { v }));
            else if (Number.isFinite(co2.rmseDecalage) && co2.rmseDecalage > co2.corr * 1.05) phrases.push(t("st.autres.co2_modele_decalage", { v, modele: nomModele(co2.id), d: nb(co2.rmseDecalage, 0), c: nb(co2.corr, 0) }));
            else phrases.push(t("st.autres.co2_modele", { v, modele: nomModele(co2.id), c: nb(co2.corr, 0) }));
          }
        }
        const pmSans = S.autres.filter(x => x.k !== "co2" && !x.applique);
        if (pmSans.length) phrases.push(t("st.autres.pm_non", { liste: pmSans.map(x => nomDe(x.k)).join(", "), seuil: 10 }));
        phrases.slice(0, 2).forEach((txt, i) => c.append(a(h("p", "rc-sous rc-fort", txt), "monte", 6 + i * 0.5)));
        c.append(a(h("p", "rc-note", t("st.autres.note")), "monte", 7.5));
        e.resume = t("st.autres.sur");
        return e;
      },
    },
  ];
  ECRANS_STATION.push(ECRANS[ECRANS.length - 1]);   // 12. résumé et partage (tuiles : tuilesStation)

  function tuilesStation(S) {
    const tuiles = [];
    tuiles.push({ nom: t("st.res.heures"), val: nb(S.heures, 0), plus: t("st.res.heures_plus", { nom: S.court }) });
    if (S.surplus !== null) tuiles.push({ nom: t("st.res.brut", { champ: nomDe(S.champ) }), val: (Math.abs(S.surplus) < 5 ? "≈ " : S.surplus > 0 ? "+" : "−") + pct(Math.abs(S.surplus)), plus: t("st.res.brut_plus") });
    tuiles.push({ nom: t("st.res.champion"), val: nomModele(S.meilleur.id), plus: t("st.res.champion_plus", { e: erreurU(S.meilleur.rmse, S.champ), b: erreurU(S.brut.rmse, S.champ) }),
      fond: COULEURS.cyan, encre: COULEURS.encre, large: true, sansMaj: true });
    tuiles.push({ nom: t("st.res.erreur"), val: (S.gain >= 0 ? "−" : "+") + pct(Math.abs(S.gain)), plus: t(S.retenu ? "st.res.erreur_site" : "st.res.erreur_meilleur") });
    tuiles.push({ nom: t("st.res.atmo"), val: pct(S.accord.corr), plus: t("st.res.atmo_plus", { pct: nb(S.accord.brut, 0) }) });
    if (Number.isFinite(S.brut.r)) tuiles.push({ nom: t("st.res.correlation"), val: nb(S.brut.r, 2), plus: t("st.res.correlation_plus") });
    if (S.enrichi) {
      const g = S.enrichi.simple.rmse > 0 ? (1 - S.enrichi.enrichi.rmse / S.enrichi.simple.rmse) * 100 : 0;
      tuiles.push({ nom: t("st.res.exp"), val: (g >= 0 ? "−" : "+") + pct(Math.abs(g)), plus: t("st.res.exp_plus", { base: nomModele(S.enrichi.base) }) });
    }
    const petites = tuiles.filter(x => !x.large);
    if (petites.length % 2) petites[petites.length - 1].large = true;
    return tuiles;
  }

  // Tuiles du résumé (écran et image de partage)
  function tuilesResume(S) {
    if (S.station) return tuilesStation(S);
    const tuiles = [];
    if (S.repartition) {
      const N = NIVEAUX[S.repartition.dominant];
      tuiles.push({ nom: t("resume.niveau"), val: N.nom, fond: N.ciel, encre: N.texte, large: true,
        plus: t("resume.bon", { pct: nb(S.repartition.rep[0] / S.repartition.total * 100, 0) }) });
    }
    tuiles.push({ nom: t("resume.heures"), val: nb(S.couverture.heures, 0), plus: tpl("veille.unite", S.couverture.heures) });
    if (S.pic) tuiles.push({ nom: t("resume.record", { champ: nomDe(S.pic.champ) }), val: nb(S.pic.v, 1), plus: dateCourte(S.pic.t) });
    if (S.horloge) tuiles.push({ nom: t("resume.heure"), val: heureTexte(S.horloge.meilleure.h), plus: ug(S.horloge.meilleure.v), sansMaj: true });
    if (S.annee && S.mois) tuiles.push({ nom: t("resume.mois"), val: nomMois(S.mois.annee, S.mois.meilleur.m), plus: ug(S.mois.meilleur.v) });
    else if (S.jourMeilleur) tuiles.push({ nom: t("resume.jour"), val: dateCourte(S.jourMeilleur.t), plus: ug(valeurPm(S.jourMeilleur.p)) });
    if (S.co2) tuiles.push({ nom: t("resume.co2"), val: pct(S.co2.sous800 / S.co2.n * 100), plus: t("resume.co2_plus") });
    tuiles.push({ nom: t("resume.aura"), val: t("aura." + S.aura.type + ".nom"), fond: S.aura.couleurs[0], encre: COULEURS.encre, large: true,
      plus: S.aura.traits.map(tr => t("trait." + tr)).join(" ") });
    const petites = tuiles.filter(x => !x.large);
    if (petites.length % 2) petites[petites.length - 1].large = true;   // pas de tuile seule sur sa ligne
    return tuiles;
  }

  // ---------- Graphiques des écrans ----------
  // Petite courbe des 24 h autour du record, qui se dessine, avec un point qui pulse sur le record.
  function courbe(points, tPic, couleur) {
    const W = 300, Hh = 90;
    const t0 = points[0].t, t1 = points[points.length - 1].t;
    const vmax = Math.max(...points.map(p => p.v)) || 1;
    const X = tt => (t1 > t0 ? (tt - t0) / (t1 - t0) * W : W / 2);
    const Y = v => Hh - 6 - v / vmax * (Hh - 14);
    let d = "", aire = "";
    points.forEach((p, k) => { d += (k ? "L" : "M") + X(p.t).toFixed(1) + " " + Y(p.v).toFixed(1); });
    aire = d + "L" + X(t1).toFixed(1) + " " + Hh + "L" + X(t0).toFixed(1) + " " + Hh + "Z";
    const svg = s("svg", { viewBox: "0 0 " + W + " " + Hh, class: "rc-courbe", "aria-hidden": "true" });
    svg.style.setProperty("--c", couleur);
    svg.append(s("path", { d: aire, class: "rc-courbe-aire" }));
    svg.append(s("path", { d, class: "rc-courbe-trait", pathLength: "1" }));
    const pic = points.reduce((m, p) => (Math.abs(p.t - tPic) < Math.abs(m.t - tPic) ? p : m), points[0]);
    const g = s("g", { class: "rc-courbe-point" });
    g.style.setProperty("--px", (X(pic.t) / W * 100).toFixed(2) + "%");
    g.append(s("circle", { cx: X(pic.t).toFixed(1), cy: Y(pic.v).toFixed(1), r: "9", class: "halo" }));
    g.append(s("circle", { cx: X(pic.t).toFixed(1), cy: Y(pic.v).toFixed(1), r: "4.5" }));
    svg.append(g);
    return svg;
  }

  // Station : trois courbes heure par heure (station, brut, corrigé), coupées aux trous de plus de 3 h ; repère au pic.
  function courbesStation(S) {
    const W = 320, Hh = 150, haut = 6, bas = 16;
    const T = S.T, t0 = T[0], t1 = T[T.length - 1];
    const vmax = Math.max(...S.ser.y, ...S.corr.pred, ...S.ser.x) * 1.04 || 1;
    const X = tt => (t1 > t0 ? (tt - t0) / (t1 - t0) * W : W / 2);
    const Y = v => Hh - bas - Math.max(0, v) / vmax * (Hh - haut - bas);
    const chemin = vals => {
      let d = "";
      vals.forEach((v, i) => { const coupe = !i || T[i] - T[i - 1] > 3 * H; d += (coupe ? "M" : "L") + X(T[i]).toFixed(1) + " " + Y(v).toFixed(1); });
      return d;
    };
    const svg = s("svg", { viewBox: "0 0 " + W + " " + Hh, class: "rc-graphe", "aria-hidden": "true" });
    // repères : 0 et seuils ATMO visibles dans la plage
    const seuils = ((SEUILS[S.champ] && SEUILS[S.champ].limites) || []).filter(v => v > 0 && v < vmax);
    seuils.forEach(v => svg.append(s("line", { x1: 0, x2: W, y1: Y(v).toFixed(1), y2: Y(v).toFixed(1), class: "rc-graphe-seuil" })));
    svg.append(s("line", { x1: 0, x2: W, y1: Y(0).toFixed(1), y2: Y(0).toFixed(1), class: "rc-graphe-axe" }));
    // jours : un trait à chaque minuit
    for (let j = jourDecale(minuit(t0), 1); j < t1; j = jourDecale(j, 1)) {
      svg.append(s("line", { x1: X(j).toFixed(1), x2: X(j).toFixed(1), y1: haut, y2: Hh - bas, class: "rc-graphe-jour" }));
    }
    const etiquettes = [];
    const nbJours = Math.round((t1 - t0) / JOUR);
    const pasJ = nbJours > 8 ? 3 : nbJours > 4 ? 2 : 1;
    for (let j = jourDecale(minuit(t0), 1), k = 0; j < t1; j = jourDecale(j, 1), k++) {
      if (k % pasJ) continue;
      const tx = s("text", { x: X(j).toFixed(1), y: Hh - 3, class: "rc-graphe-date" });
      tx.textContent = I18N.date(j, { day: "numeric", month: "short" });
      etiquettes.push(tx);
    }
    etiquettes.forEach(x => svg.append(x));
    [["brut", S.ser.x, 1], ["station", S.ser.y, 0], ["corrige", S.corr.pred, 2]].forEach(([cl, vals, k]) => {
      const p = s("path", { d: chemin(vals), class: "rc-graphe-trait " + cl, pathLength: "1" });
      p.style.setProperty("--k", k);
      svg.append(p);
    });
    const g = s("g", { class: "rc-graphe-pic" });
    g.append(s("circle", { cx: X(S.pic.t).toFixed(1), cy: Y(S.pic.y).toFixed(1), r: "7", class: "halo" }));
    g.append(s("circle", { cx: X(S.pic.t).toFixed(1), cy: Y(S.pic.y).toFixed(1), r: "3.6" }));
    svg.append(g);
    return svg;
  }

  // Nuage de points (une heure = un point ; x = station, y = capteur) : les points bruts apparaissent, puis glissent
  // jusqu'à leur valeur corrigée, sur la diagonale d'accord parfait. Dessiné sur un canvas (300 points animés : bien plus
  // léger que 300 éléments de la page). Animations réduites : état final, brut en fantôme.
  function animerNuage(cv, S, ecranEl) {
    // taille de mise en page (sans les transformations des animations d'entrée, qui réduisent l'élément au départ)
    const r = { width: cv.clientWidth, height: cv.clientHeight };
    if (!r.width || !r.height) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    cv.width = Math.round(r.width * dpr); cv.height = Math.round(r.height * dpr);
    const ctx = cv.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const W = r.width, Hc = r.height, m = 8;
    const tri = S.ser.x.concat(S.ser.y, S.corr.pred).slice().sort((x, y) => x - y);
    const vmax = (tri[Math.floor(tri.length * 0.985)] || tri[tri.length - 1] || 1) * 1.08;
    const X = v => m + Math.min(v, vmax) / vmax * (W - 2 * m);
    const Y = v => Hc - m - Math.min(v, vmax) / vmax * (Hc - 2 * m);
    const pts = S.ser.y.map((y, i) => ({ x: X(y), y0: Y(S.ser.x[i]), y1: Y(S.corr.pred[i]) }));
    const rayon = pts.length > 200 ? 2.6 : 3.4;
    const mix = (a1, b1, k) => Math.round(a1 + (b1 - a1) * k);
    const rouge = [255, 80, 80], cyan = [80, 240, 230];
    function fond() {
      ctx.clearRect(0, 0, W, Hc);
      ctx.strokeStyle = "rgba(242, 244, 240, .12)";
      ctx.lineWidth = 1;
      for (let k = 1; k < 4; k++) {
        const g = m + k / 4 * (W - 2 * m), gy = Hc - m - k / 4 * (Hc - 2 * m);
        ctx.beginPath(); ctx.moveTo(g, m); ctx.lineTo(g, Hc - m); ctx.moveTo(m, gy); ctx.lineTo(W - m, gy); ctx.stroke();
      }
      ctx.strokeStyle = "rgba(242, 244, 240, .55)";
      ctx.setLineDash([5, 5]);
      ctx.beginPath(); ctx.moveTo(m, Hc - m); ctx.lineTo(W - m, m); ctx.stroke();
      ctx.setLineDash([]);
    }
    function dessiner(apparition, glisse, fantome) {
      fond();
      if (fantome) {
        ctx.fillStyle = "rgba(255, 80, 80, .28)";
        pts.forEach(p => { ctx.beginPath(); ctx.arc(p.x, p.y0, rayon * 0.8, 0, 6.2832); ctx.fill(); });
      }
      const k = glisse < 0.5 ? 4 * glisse * glisse * glisse : 1 - Math.pow(-2 * glisse + 2, 3) / 2;
      ctx.fillStyle = "rgb(" + mix(rouge[0], cyan[0], k) + "," + mix(rouge[1], cyan[1], k) + "," + mix(rouge[2], cyan[2], k) + ")";
      ctx.globalAlpha = 0.82 * apparition;
      pts.forEach((p, i) => {
        const dk = borne(k * 1.25 - (i % 7) / 28, 0, 1);   // léger décalage entre les points : une vague
        ctx.beginPath(); ctx.arc(p.x, p.y0 + (p.y1 - p.y0) * dk, rayon, 0, 6.2832); ctx.fill();
      });
      ctx.globalAlpha = 1;
    }
    if (reduit()) { dessiner(1, 1, true); return; }
    let ecoule = 0, avant = performance.now();
    const DUREE = 3400;
    const pas = now => {
      if (!ecranEl.isConnected || !ecranEl.classList.contains("joue")) return;
      const dt = Math.min(64, now - avant);
      avant = now;
      if (!(etat.pause || etat.tenu || document.hidden)) ecoule += dt;
      const apparition = borne(ecoule / 650, 0, 1), glisse = borne((ecoule - 1500) / 1700, 0, 1);
      dessiner(apparition, glisse, glisse > 0);
      if (ecoule < DUREE) requestAnimationFrame(pas);
    };
    requestAnimationFrame(pas);
  }

  // Code-barres des niveaux ATMO : une bande par heure (dégradé à arrêts francs ; trou de plus de 3 h : vide)
  function codeBarre(T, niveaux) {
    const t0 = T[0], t1 = T[T.length - 1] + H, total = t1 - t0 || 1;
    const pos = tt => ((tt - t0) / total * 100).toFixed(2) + "%";
    const arrets = [];
    let i = 0;
    while (i < T.length) {
      let j = i;
      while (j + 1 < T.length && niveaux[j + 1] === niveaux[i] && T[j + 1] - T[j] <= 3 * H) j++;
      const coul = niveaux[i] >= 0 ? NIVEAUX[niveaux[i]].ciel : "transparent";
      const fin = j + 1 < T.length && T[j + 1] - T[j] <= 3 * H ? T[j + 1] : T[j] + H;
      arrets.push(coul + " " + pos(T[i]) + " " + pos(fin));
      if (j + 1 < T.length && T[j + 1] - T[j] > 3 * H) arrets.push("transparent " + pos(fin) + " " + pos(T[j + 1]));
      i = j + 1;
    }
    return "linear-gradient(90deg, " + arrets.join(", ") + ")";
  }

  // Cadran de 24 h : une barre par heure, longueur = particules moyennes, couleur = niveau ATMO de cette moyenne.
  function cadran(Ho) {
    const svg = s("svg", { viewBox: "-100 -100 200 200", class: "rc-cadran", "aria-hidden": "true" });
    svg.append(s("circle", { r: "30", class: "rc-cadran-centre" }));
    svg.append(s("circle", { r: "97", class: "rc-cadran-anneau" }));
    const max = Math.max(...Ho.profil.filter(v => v !== null)) || 1;
    Ho.profil.forEach((v, hh) => {
      const g = s("g", { transform: "rotate(" + (hh * 15) + ")" });
      const long = v === null ? 3 : 8 + v / max * 44;
      const r = s("rect", { x: "-3.4", y: (-(34 + long)).toFixed(1), width: "6.8", height: long.toFixed(1), rx: "3.4",
        class: "rc-cadran-barre" + (hh === Ho.meilleure.h ? " elue" : "") + (v === null ? " vide" : "") });
      if (v !== null) r.style.setProperty("--c", NIVEAUX[Math.max(0, indiceNiveau(Ho.champ, v))].ciel);
      r.style.setProperty("--k", hh);
      g.append(r);
      svg.append(g);
    });
    [0, 6, 12, 18].forEach(hh => {
      const ang = (hh * 15 - 90) * Math.PI / 180;
      const tx = s("text", { x: (Math.cos(ang) * 88).toFixed(1), y: (Math.sin(ang) * 88 + 3.5).toFixed(1), class: "rc-cadran-h" });
      tx.textContent = String(hh);
      svg.append(tx);
    });
    return svg;
  }

  // Année : 12 petits calendriers, un carré par jour, coloré selon l'indice du jour.
  function grilleAnnee(S) {
    const an = S.periode.annee, maintenant = Date.now();
    const parJour = new Map(S.jours.map(j => [j.t, j]));
    const g = h("div", "rc-annee", null, { "aria-hidden": "true" });
    for (let m = 0; m < 12; m++) {
      const bloc = h("div", "rc-mini");
      bloc.style.setProperty("--m", m);
      bloc.append(h("span", "rc-mini-nom", nomMois(an, m, "short")));
      const cases = h("div", "rc-mini-cases");
      const premier = new Date(an, m, 1);
      for (let k = 0; k < (premier.getDay() + 6) % 7; k++) cases.append(h("i", "blanc"));
      const nbJours = new Date(an, m + 1, 0).getDate();
      for (let jour = 1; jour <= nbJours; jour++) {
        const tj = new Date(an, m, jour).getTime();
        const j = parJour.get(tj);
        const c = h("i");
        if (tj > maintenant) c.className = "futur";
        else if (j && j.i >= 0) c.style.setProperty("--c", NIVEAUX[j.i].ciel);
        else c.className = "vide";
        cases.append(c);
      }
      bloc.append(cases);
      g.append(bloc);
    }
    return g;
  }
  // Semaine : 7 lignes (jours) x 24 colonnes (heures)
  function grilleSemaine(S) {
    const parHeure = new Map(S.heures.map(c => [c.t, c]));
    const g = h("div", "rc-semaine", null, { "aria-hidden": "true" });
    const tete = h("div", "rc-sem-ligne rc-sem-tete");
    tete.append(h("span", "rc-sem-jour"));
    const heuresTete = h("div", "rc-sem-cases");
    for (let hh = 0; hh < 24; hh++) heuresTete.append(h("b", null, hh % 6 === 0 ? String(hh) : ""));
    tete.append(heuresTete);
    g.append(tete);
    for (let k = 0; k < 7; k++) {
      const tj = jourDecale(S.debut, k);
      const ligne = h("div", "rc-sem-ligne");
      ligne.append(h("span", "rc-sem-jour", I18N.date(tj, { weekday: "short" })));
      const cases = h("div", "rc-sem-cases");
      cases.style.setProperty("--k", k);
      for (let hh = 0; hh < 24; hh++) {
        const th = new Date(tj); th.setHours(hh, 0, 0, 0);
        const c = parHeure.get(th.getTime());
        const i = h("i");
        if (th.getTime() > S.fin) i.className = "futur";
        else if (c && c.i >= 0) i.style.setProperty("--c", NIVEAUX[c.i].ciel);
        else i.className = "vide";
        cases.append(i);
      }
      ligne.append(cases);
      g.append(ligne);
    }
    return g;
  }

  // =====================================================================================================================
  // LECTEUR
  // =====================================================================================================================
  const etat = {
    ouvert: false, racine: null, cadre: null, accueil: null, scene: null, barres: null, annonce: null,
    ecrans: [], i: -1, enLecture: false, pause: false, tenu: false, animProg: null, transition: null,
    periode: null, donnees: null, jeton: 0, led: null, focusAvant: null, geste: null, minuterieTenu: 0,
    historique: false, ecouteurs: [],
  };
  const html = document.documentElement;

  function ecouter(cible, type, f, o) { cible.addEventListener(type, f, o); etat.ecouteurs.push([cible, type, f, o]); }

  function icone(chemin) {
    const svg = s("svg", { viewBox: "0 0 24 24", "aria-hidden": "true", focusable: "false" });
    svg.append(s("path", { d: chemin, fill: "none", stroke: "currentColor", "stroke-width": "2.4", "stroke-linecap": "round", "stroke-linejoin": "round" }));
    return svg;
  }
  const ICONES = {
    fermer: "M6 6l12 12M18 6L6 18",
    prec: "M15 5l-7 7 7 7",
    suiv: "M9 5l7 7-7 7",
    pause: "M8 5v14M16 5v14",
    lecture: "M7 5l12 7-12 7z",
  };

  function construire() {
    const racine = h("div", "rc", null, { id: "recap", role: "dialog", "aria-modal": "true", "aria-label": t("dialogue") });
    const cadre = h("div", "rc-cadre");
    const barres = h("div", "rc-progression", null, { "aria-hidden": "true" });
    const tete = h("div", "rc-tete");
    const marque = h("p", "rc-marque", t("nom"));
    const fermer = h("button", "rc-rond rc-fermer", null, { type: "button", "aria-label": t("fermer"), title: t("fermer") });
    fermer.append(icone(ICONES.fermer));
    fermer.addEventListener("click", () => fermerRecap());
    tete.append(marque, fermer);
    const scene = h("div", "rc-scene");
    const commandes = h("div", "rc-commandes");
    const prec = h("button", "rc-rond rc-prec", null, { type: "button", "aria-label": t("precedent"), title: t("precedent") });
    prec.append(icone(ICONES.prec));
    prec.addEventListener("click", () => precedent());
    const pause = h("button", "rc-rond rc-pause", null, { type: "button", "aria-label": t("pause"), title: t("pause") });
    pause.append(icone(ICONES.pause));
    pause.addEventListener("click", () => basculerPause());
    const suiv = h("button", "rc-rond rc-suiv", null, { type: "button", "aria-label": t("suivant"), title: t("suivant") });
    suiv.append(icone(ICONES.suiv));
    suiv.addEventListener("click", () => suivant());
    commandes.append(prec, pause, suiv);
    // grandes flèches de part et d'autre du cadre (écrans larges)
    const cotePrec = h("button", "rc-cote prec", null, { type: "button", "aria-label": t("precedent"), tabindex: "-1" });
    cotePrec.append(icone(ICONES.prec));
    cotePrec.addEventListener("click", () => precedent());
    const coteSuiv = h("button", "rc-cote suiv", null, { type: "button", "aria-label": t("suivant"), tabindex: "-1" });
    coteSuiv.append(icone(ICONES.suiv));
    coteSuiv.addEventListener("click", () => suivant());
    const annonce = h("p", "rc-vh", "", { "aria-live": "polite" });
    cadre.append(scene, barres, tete, commandes, annonce);
    racine.append(cotePrec, cadre, coteSuiv);
    Object.assign(etat, { racine, cadre, scene, barres, annonce, boutonPause: pause, boutonPrec: prec, boutonSuiv: suiv });
    document.body.append(racine);
  }

  // ---------- Accueil : choix de la période, chargement, bouton « C'est parti » ----------
  function construireAccueil(typeVoulu) {
    const acc = h("section", "rc-ecran rc-accueil");
    acc.style.setProperty("--f", COULEURS.encre);
    acc.style.setProperty("--e", COULEURS.papier);
    const bandes = h("div", "rc-deco rc-bandes", null, { "aria-hidden": "true" });
    NIVEAUX.forEach((n, k) => { const b = h("span"); b.style.setProperty("--c", n.ciel); b.style.setProperty("--k", k); b.style.setProperty("--hb", (22 + ((k * 29) % 40)) + "%"); bandes.append(b); });
    acc.append(bandes);
    const c = h("div", "rc-corps");
    const led = h("div", "module-led rc-led");
    const panneau = h("div", "panneau-led");
    const cv = h("canvas", null, null, { role: "img", "aria-label": "La Bonne M’air" });
    panneau.append(cv);
    led.append(panneau);
    c.append(a(led, "zoom", 0));
    c.append(a(h("p", "rc-sur", t("acc.sur")), "monte", 1));
    const titre = motGeant(t("nom").toUpperCase(), "rc-logo", 2);
    titre.setAttribute("role", "heading");
    titre.setAttribute("aria-level", "2");
    c.append(titre);
    const texte = a(h("p", "rc-sous rc-acc-texte"), "monte", 4);
    c.append(texte);
    const choix = a(h("div", "rc-choix", null, { role: "radiogroup", "aria-label": t("acc.choix") }), "monte", 5);
    const liste = periodes();
    let voulue = liste.find(p => p.type === typeVoulu) || liste[0];
    liste.forEach(p => {
      const b = h("button", "rc-puce", libellePeriode(p), { type: "button", role: "radio", "aria-checked": String(p === voulue) });
      b.addEventListener("click", () => { choisir(p); });
      p.bouton = b;
      choix.append(b);
    });
    c.append(choix);
    const lancer = a(h("button", "rc-lancer", null, { type: "button" }), "monte", 6);
    const jauge = h("span", "rc-lancer-jauge", null, { "aria-hidden": "true" });
    const etiquette = h("span", "rc-lancer-texte");
    lancer.append(jauge, etiquette);
    lancer.addEventListener("click", e => { if (lancer.dataset.etat === "pret") demarrerStory(e); else if (lancer.dataset.etat === "erreur") choisir(etat.periode, true); });
    c.append(lancer);
    c.append(a(h("p", "rc-note", t("acc.astuce")), "monte", 7));
    c.append(a(h("p", "rc-note rc-source", t("acc.note")), "monte", 8));
    acc.append(c);
    etat.scene.append(acc);
    Object.assign(etat, { accueil: acc, lancer, lancerTexte: etiquette, lancerJauge: jauge, accTexte: texte, choixListe: liste });
    if (window.LogoLED) {
      etat.led = LogoLED.creer(cv, { forme: "panneau", scintiller: true });
      etat.led.eteindre();
      setTimeout(() => { if (etat.led) etat.led.demarrer(); }, 250);
    }
    choisir(voulue);
  }

  function majLancer(etatBouton, texte, part) {
    const b = etat.lancer;
    if (!b) return;
    b.dataset.etat = etatBouton;
    b.disabled = etatBouton === "charge" || etatBouton === "vide";
    etat.lancerTexte.textContent = texte;
    etat.lancerJauge.style.transform = "scaleX(" + (part === undefined ? (etatBouton === "pret" ? 1 : 0) : part) + ")";
  }

  function choisir(p, forcer) {
    if (forcer) memoire.delete(p.cle);
    etat.periode = p;
    etat.donnees = null;
    etat.choixListe.forEach(x => x.bouton.setAttribute("aria-checked", String(x === p)));
    etat.accTexte.textContent = p.type === "annee" ? t("acc.texte_annee", { annee: p.annee })
      : p.type === "station" ? t("acc.texte_station", { nom: nomStationCourt() }) : t("acc.texte_semaine");
    etat.racine.querySelector(".rc-marque").textContent = t("nom") + " · " + etiquettePeriode(p);
    const jeton = ++etat.jeton;
    const actuel = () => jeton === etat.jeton && etat.ouvert;   // autre période choisie, ou récap fermé : on arrête
    majLancer("charge", t("acc.chargement"), 0.04);
    // le chargement continue même si une autre période est choisie entre-temps (résultat gardé en mémoire) ;
    // il ne s'arrête qu'à la fermeture du récap
    charger(p, (texte, part) => { if (actuel()) majLancer("charge", texte, Math.max(0.04, part)); }, () => etat.ouvert)
      .then(d => {
        if (!actuel()) return;
        etat.donnees = d;
        if (!d.stats) majLancer("vide", t(p.type === "station" ? "acc.vide_station" : "acc.vide"), 0);
        else majLancer("pret", t("acc.lancer"), 1);
      })
      .catch(err => {
        if (!actuel()) return;
        console.warn("[Récap'air]", err);
        majLancer("erreur", t(err && err.type === "trop" ? "acc.trop" : "acc.erreur"), 0);
      });
  }

  function revenirAccueil() {
    arreterProgression();
    etat.enLecture = false;
    etat.racine.classList.remove("rc-lecture", "rc-fin");
    const courant = etat.ecrans[etat.i];
    etat.i = -1;
    etat.accueil.hidden = false;
    etat.accueil.classList.remove("joue");
    ajuster(etat.accueil);
    colorer(COULEURS.encre, COULEURS.papier);
    transition(etat.accueil, courant ? courant.el : null, "glisse", -1, null, COULEURS.encre, () => etat.accueil.classList.add("joue"));
    if (etat.led) etat.led.demarrer();
    if (etat.lancer) etat.lancer.focus({ preventScroll: true });
  }

  // ---------- Ordinateur : écrans en deux colonnes ----------
  // Sur grand écran en paysage, le texte reste à gauche et le visuel (graphique, classement, tuiles…) passe à droite.
  // Chaque colonne est un conteneur : les tailles en cqw / cqh s'y calent, comme sur téléphone dans le cadre vertical.
  // L'ordre d'origine est mémorisé (data-ordre) pour revenir à une seule colonne si la fenêtre redevient étroite.
  const MQ_PAYSAGE = "(min-width: 900px) and (min-aspect-ratio: 7 / 5)";
  const CLASSES_TEXTE = /(?:^|\s)rc-(?:sur|titre|geant|chiffre|unite|sous|note|bulle-info|actions|message)(?:\s|$)/;
  function colonnes(el, actif) {
    const corps = el.querySelector(":scope > .rc-corps");
    if (!corps || corps.querySelector(":scope > .rc-moitie")) return;
    if (actif && !corps.classList.contains("rc-deux")) {
      const gauche = h("div", "rc-col rc-col-t"), droite = h("div", "rc-col rc-col-v");
      Array.from(corps.children).forEach((c, i) => {
        c.dataset.ordre = i;
        (CLASSES_TEXTE.test(c.getAttribute("class") || "") ? gauche : droite).append(c);
      });
      corps.append(gauche, droite);
      corps.classList.add("rc-deux");
      if (!droite.children.length) corps.classList.add("rc-seul");
    } else if (!actif && corps.classList.contains("rc-deux")) {
      const tous = Array.from(corps.querySelectorAll(":scope > .rc-col > *")).sort((a, b) => a.dataset.ordre - b.dataset.ordre);
      corps.replaceChildren(...tous);
      corps.classList.remove("rc-deux", "rc-seul");
    }
  }
  function colonnesTout(actif) {
    etat.ecrans.forEach(e => colonnes(e.el, actif));
  }

  // ---------- Story ----------
  // Liste des écrans de la story. Période « station » : les écrans par grandeur (parMesure) sont faits pour la grandeur
  // choisie (etat.mesure) et portent une rangée de puces PM2.5 / PM10 / PM1 / CO₂ pour en changer.
  function construireEcrans(S) {
    etat.ecrans = [];
    (S.station ? ECRANS_STATION : ECRANS).forEach(def => {
      try {
        const Sk = S.station && def.parMesure ? (S.parChamp[etat.mesure] || S) : S;
        if (!def.si(Sk)) return;
        const e = def.faire(Sk);
        e.def = def;
        if (S.station && def.parMesure && S.champs.length > 1) ajouterPuces(e, S);
        etat.ecrans.push(e);
      } catch (err) { console.warn("[Récap'air] écran ignoré", err); }
    });
  }
  function garnirScene() {
    etat.ecrans.forEach(e => etat.scene.append(e.el));
    colonnesTout(window.matchMedia(MQ_PAYSAGE).matches);
    etat.barres.replaceChildren();
    etat.ecrans.forEach(() => { const seg = h("span"); seg.append(h("i")); etat.barres.append(seg); });
  }
  function ajouterPuces(e, S) {
    const nav = h("div", "rc-puces", null, { role: "group", "aria-label": t("st.mesure.choix") });
    S.champs.forEach(k => {
      const b = h("button", "rc-puce-mesure" + (k === etat.mesure ? " actif" : ""), nomDe(k), { type: "button", "aria-pressed": k === etat.mesure ? "true" : "false" });
      b.addEventListener("click", ev => { ev.stopPropagation(); choisirMesure(k); });
      nav.append(b);
    });
    e.el.append(nav);
    e.el.classList.add("rc-a-puces");
  }
  // Change de grandeur : tous les écrans par grandeur sont refaits, on reste sur le même (ou le plus proche avant lui)
  function choisirMesure(k) {
    const S = etat.donnees && etat.donnees.stats;
    if (!S || !S.station || k === etat.mesure || !S.parChamp[k]) return;
    const courant = etat.ecrans[etat.i], def = courant && courant.def;
    arreterProgression(); terminerTransition();
    etat.mesure = k;
    etat.ecrans.forEach(e => e.el.remove());
    construireEcrans(S);
    garnirScene();
    let i = def ? etat.ecrans.findIndex(e => e.def === def) : 0;
    if (i < 0) {   // cet écran n'existe pas pour la grandeur choisie : le dernier écran qui le précède dans la story
      const rang = ECRANS_STATION.indexOf(def);
      i = 0;
      etat.ecrans.forEach((e, n) => { if (ECRANS_STATION.indexOf(e.def) < rang) i = n; });
    }
    etat.i = -1;
    etat.ecrans[i].transition = "fondu";
    aller(i, 1, null);
    const puce = etat.ecrans[i].el.querySelector(".rc-puce-mesure.actif");
    if (puce) puce.focus({ preventScroll: true });   // le clavier reste sur la rangée de puces
  }

  function demarrerStory(evt) {
    const S = etat.donnees && etat.donnees.stats;
    if (!S) return;
    etat.mesure = S.station ? S.champ : null;
    etat.ecrans.forEach(e => e.el.remove());
    construireEcrans(S);
    garnirScene();
    etat.enLecture = true;
    etat.racine.classList.add("rc-lecture");
    let origine = null;
    if (evt && evt.currentTarget) {
      const r = evt.currentTarget.getBoundingClientRect(), rc = etat.cadre.getBoundingClientRect();
      origine = { x: (r.left + r.width / 2 - rc.left) / rc.width * 100, y: (r.top + r.height / 2 - rc.top) / rc.height * 100 };
    }
    aller(0, 1, origine);
    etat.cadre.focus({ preventScroll: true });
  }

  function colorer(fond, encre) {
    etat.cadre.style.setProperty("--rc-f", fond);
    etat.cadre.style.setProperty("--rc-e", encre);
    etat.racine.style.setProperty("--rc-f", fond);
  }

  function aller(i, sens, origine) {
    if (!etat.enLecture || i < 0 || i >= etat.ecrans.length) return;
    terminerTransition();   // touchers rapides : la transition en cours se termine tout de suite
    const ancien = etat.i >= 0 ? etat.ecrans[etat.i] : null;
    const ancienEl = ancien ? ancien.el : etat.accueil;
    const nouveau = etat.ecrans[i];
    if (ancien === nouveau) return;
    if (etat.pause) basculerPause(false);   // changer d'écran relance la lecture
    etat.i = i;
    nouveau.el.hidden = false;
    nouveau.el.classList.remove("joue");
    ajuster(nouveau.el);   // mesures faites AVANT les animations (tailles finales, une seule mise en page)
    colorer(nouveau.fond, nouveau.encre);
    // les animations de l'écran ne démarrent qu'une fois l'écran découvert
    transition(nouveau.el, ancienEl, sens < 0 ? "glisse" : nouveau.transition, sens, origine, nouveau.fond, () => {
      nouveau.el.classList.add("joue");
      lancerCompteurs(nouveau.el);
      if (nouveau.entrer) nouveau.entrer();
    });
    etat.annonce.textContent = t("ecran", { i: i + 1, n: etat.ecrans.length }) + ". " + nouveau.resume;
    etat.racine.classList.toggle("rc-fin", i === etat.ecrans.length - 1);
    etat.boutonPrec.disabled = i === 0;
    etat.boutonSuiv.disabled = i === etat.ecrans.length - 1;
    demarrerProgression();
  }
  function suivant(origine) { if (etat.enLecture && etat.i < etat.ecrans.length - 1) aller(etat.i + 1, 1, origine); }
  function precedent() { if (etat.enLecture && etat.i > 0) aller(etat.i - 1, -1); }

  // ---------- Transitions ----------
  // Uniquement des animations de transform et d'opacité, calculées par la carte graphique : fluides sur téléphone
  // (les découpes animées « clip-path » repeignaient tout l'écran à chaque image). Pour « cercle », « volet » et
  // « rideau », un voile de la couleur du nouvel écran (disque qui grandit depuis le doigt, panneau en biais, rideau)
  // recouvre l'ancien, puis s'efface en découvrant le contenu. Animations réduites : simple fondu.
  // montrer() est appelé quand le nouvel écran devient visible (ses propres animations démarrent alors).
  function terminerTransition() { if (etat.transition) etat.transition.finir(); }
  function transition(entrant, sortant, type, sens, origine, fond, montrer) {
    terminerTransition();
    const anims = [];
    let fini = false, montre = false, voile = null;
    const devoiler = () => { if (!montre) { montre = true; montrer(); } };
    const ranger = el => {
      if (!el || el === entrant) return;
      el.hidden = true;
      el.classList.remove("joue");
      el.style.opacity = ""; el.style.transform = ""; el.style.zIndex = "";
    };
    const ctl = {
      finir() {
        if (fini) return;
        fini = true;
        anims.forEach(x => { x.onfinish = null; try { x.cancel(); } catch (e) { /* déjà finie */ } });
        if (voile) voile.remove();
        ranger(sortant);
        entrant.style.opacity = ""; entrant.style.transform = ""; entrant.style.zIndex = "";
        devoiler();
        if (etat.transition === ctl) etat.transition = null;
      },
    };
    etat.transition = ctl;
    const jouer = (el, images, options) => { const x = el.animate(images, options); anims.push(x); return x; };
    if (reduit() || !entrant.animate) type = "fondu";
    entrant.style.zIndex = 2;
    if (sortant && sortant !== entrant) sortant.style.zIndex = 1;

    if (type === "cercle" || type === "volet" || type === "rideau") {
      voile = h("div", "rc-voile rc-voile-" + type, null, { "aria-hidden": "true" });
      voile.style.background = fond;
      let images;
      if (type === "cercle") {
        // Disque qui s'ouvre : découpe circulaire (clip-path) d'un voile qui couvre le cadre. (Un disque de 120 px agrandi par
        // transform serait redessiné flou et par à-coups par Firefox : taille arrondie au pixel.)
        // La découpe est recalculée exactement à chaque image ; le voile est d'une seule couleur, donc peu coûteux.
        const r = etat.cadre.getBoundingClientRect(), o = origine || { x: 50, y: 62 };
        const ox = o.x / 100 * r.width, oy = o.y / 100 * r.height;
        const rayon = Math.hypot(Math.max(ox, r.width - ox), Math.max(oy, r.height - oy)) * 1.02;
        const centre = " at " + ox.toFixed(1) + "px " + oy.toFixed(1) + "px)";
        images = [{ clipPath: "circle(0px" + centre }, { clipPath: "circle(" + rayon.toFixed(1) + "px" + centre }];
      } else if (type === "volet") {
        images = [{ transform: "translateX(118%) skewX(-12deg)" }, { transform: "translateX(0) skewX(-12deg)" }];
      } else {
        images = [{ transform: "scaleY(0) rotate(.02deg)" }, { transform: "scaleY(1) rotate(.02deg)" }];
      }
      entrant.style.opacity = 0;
      etat.scene.append(voile);
      jouer(voile, images, { duration: 460, easing: "cubic-bezier(.65, 0, .35, 1)", fill: "forwards" }).onfinish = () => {
        if (fini) return;
        ranger(sortant);
        entrant.style.opacity = "";
        devoiler();
        jouer(voile, [{ opacity: 1 }, { opacity: 0 }], { duration: 300, easing: "ease-out", fill: "forwards" }).onfinish = () => ctl.finir();
      };
      return;
    }

    devoiler();
    let images, options = { duration: 600, easing: "cubic-bezier(.2, .75, .15, 1)" };
    if (type === "zoom") images = [{ transform: "scale(1.3)", opacity: 0 }, { transform: "none", opacity: 1 }];
    else if (type === "glisse") { images = [{ transform: "translateX(" + (sens < 0 ? -100 : 100) + "%)" }, { transform: "none" }]; options.duration = 500; }
    else { images = [{ opacity: 0 }, { opacity: 1 }]; options = { duration: 260, easing: "ease-out" }; }
    if (sortant && sortant !== entrant && type !== "fondu") {
      const fin = type === "glisse" ? { transform: "translateX(" + (sens < 0 ? 30 : -30) + "%)", opacity: 0.4 } : { transform: "scale(.92)", opacity: 0 };
      jouer(sortant, [{ transform: "none", opacity: 1 }, fin], Object.assign({ fill: "forwards" }, options));
    }
    jouer(entrant, images, options).onfinish = () => ctl.finir();
  }

  // ---------- Progression et pause ----------
  function demarrerProgression() {
    arreterProgression();
    const segs = etat.barres.children;
    for (let k = 0; k < segs.length; k++) segs[k].firstChild.style.transform = "scaleX(" + (k < etat.i ? 1 : 0) + ")";
    const barre = segs[etat.i] && segs[etat.i].firstChild;
    if (!barre || !barre.animate) return;
    const e = etat.ecrans[etat.i];
    // rotation infime : sans elle, Firefox arrondit la largeur au pixel et la barre avance par saccades (voir rc-monte)
    etat.animProg = barre.animate([{ transform: "scaleX(0) rotate(.02deg)" }, { transform: "scaleX(1) rotate(.02deg)" }], { duration: e.duree, easing: "linear", fill: "forwards" });
    etat.animProg.onfinish = () => { if (etat.i < etat.ecrans.length - 1) suivant(); };
    appliquerPause();
  }
  function arreterProgression() {
    if (etat.animProg) { etat.animProg.onfinish = null; etat.animProg.cancel(); etat.animProg = null; }
  }
  function appliquerPause() {
    const p = etat.pause || etat.tenu || document.hidden;
    if (etat.racine) etat.racine.classList.toggle("rc-en-pause", p);
    if (etat.animProg) { if (p) etat.animProg.pause(); else if (etat.animProg.playState === "paused") etat.animProg.play(); }
  }
  function basculerPause(v) {
    etat.pause = typeof v === "boolean" ? v : !etat.pause;
    const b = etat.boutonPause;
    b.replaceChildren(icone(etat.pause ? ICONES.lecture : ICONES.pause));
    b.setAttribute("aria-label", t(etat.pause ? "lecture" : "pause"));
    b.title = t(etat.pause ? "lecture" : "pause");
    b.setAttribute("aria-pressed", String(etat.pause));
    appliquerPause();
  }

  // ---------- Ajustements à l'affichage ----------
  // Un grand mot ne déborde jamais : sa taille est réduite jusqu'à ce que son mot le plus long tienne.
  function ajuster(racine) {
    racine.querySelectorAll("[data-ajuste]").forEach(p => {
      p.style.fontSize = "";
      const dispo = p.clientWidth;
      let besoin = 0;
      const mots = p.querySelectorAll(".rc-mot");
      if (mots.length) mots.forEach(m => { besoin = Math.max(besoin, m.scrollWidth); });
      else besoin = p.scrollWidth;   // grand nombre : mesuré à sa valeur finale (avant le décompte)
      if (dispo > 0 && besoin > dispo) p.style.fontSize = (parseFloat(getComputedStyle(p).fontSize) * dispo / besoin * 0.97).toFixed(1) + "px";
    });
    // Ordinateur : une colonne trop haute pour le cadre (écran peu haut, texte long) est réduite d'un bloc autour de
    // son milieu vertical. Mesure en offsetTop / offsetHeight : sans les décalages des animations d'entrée.
    // Classement trop haut (tournoi avec beaucoup de formules) : on le compacte avant de réduire quoi que ce soit, pour
    // garder un texte lisible. Étape 1 : formules sans leur équation (sauf le vainqueur), lignes plus serrées.
    // Étape 2 : les formules au-delà du podium sont cachées une à une, en partant de la moins précise, jusqu'à ce que
    // tout tienne (podium, formule du site et mesure brute toujours gardés) ; la note recompte les formules cachées.
    const classements = Array.from(racine.querySelectorAll(".rc-classement"));
    classements.forEach(l => { l.classList.remove("rc-compact"); l.querySelectorAll(".rc-cache").forEach(x => x.classList.remove("rc-cache")); });
    if (classements.length && ratioDebord(racine) > 1) {
      classements.forEach(l => l.classList.add("rc-compact"));
      const lignes = classements.flatMap(l => Array.from(l.querySelectorAll("[data-secondaire]"))).reverse();
      for (const li of lignes) {
        if (ratioDebord(racine) <= 1) break;
        li.classList.add("rc-cache");
      }
    }
    racine.querySelectorAll(".rc-note").forEach(compterAutres);
    // Dernier recours : un bloc encore trop haut est réduit autour de son centre (téléphone : le corps ; ordinateur : la
    // colonne), légèrement seulement, pour ne pas rendre le texte illisible.
    blocsAjustables(racine).forEach(([el, dispo, besoin]) => {
      if (dispo > 0 && besoin > dispo) el.style.transform = "scale(" + Math.max(0.82, dispo / besoin * 0.98).toFixed(3) + ")";
    });
  }
  // Blocs dont la hauteur doit tenir dans l'écran : [élément, place disponible, hauteur nécessaire] (transformations
  // remises à zéro : mesures en offsetTop / offsetHeight, sans les décalages des animations d'entrée).
  function blocsAjustables(racine) {
    const out = [];
    racine.querySelectorAll(".rc-corps:not(.rc-deux):not(.rc-plein)").forEach(c => {
      c.style.transform = "";
      const ec = c.closest(".rc-ecran");
      if (!ec || ec.classList.contains("rc-accueil") || ec.classList.contains("rc-e-resume")) return;
      const st = getComputedStyle(ec);
      out.push([c, ec.clientHeight - parseFloat(st.paddingTop) - parseFloat(st.paddingBottom), c.offsetHeight]);
    });
    racine.querySelectorAll(".rc-col").forEach(col => {
      col.style.transform = "";
      const enfants = Array.from(col.children).filter(x => x.offsetParent === col);
      if (!enfants.length) return;
      const haut = Math.min(...enfants.map(x => x.offsetTop));
      const bas = Math.max(...enfants.map(x => x.offsetTop + x.offsetHeight));
      out.push([col, col.clientHeight, bas - haut]);
    });
    return out;
  }
  function ratioDebord(racine) {
    return Math.max(0, ...blocsAjustables(racine).map(([, dispo, besoin]) => dispo > 0 ? besoin / dispo : 0));
  }
  // Note du tournoi : « n autres formules… », n = formules jamais montrées + lignes cachées par le mode court
  function compterAutres(note) {
    const sp = note.querySelector(".rc-autres");
    if (!sp) return;
    const liste = note.parentNode && note.closest(".rc-ecran") ? note.closest(".rc-ecran").querySelector(".rc-classement") : null;
    const caches = liste ? liste.querySelectorAll(".rc-cache").length : 0;
    const n = Number(sp.dataset.n) + caches;
    sp.textContent = n > 0 ? " " + t("st.tournoi.autres", { n }) : "";
  }
  function lancerCompteurs(racine) {
    racine.querySelectorAll(".rc-compte").forEach(e => {
      const v = Number(e.dataset.v), dec = Number(e.dataset.dec);
      if (reduit()) { e.textContent = nb(v, dec); return; }
      const parent = e.closest("[data-a]");
      const delai = parent ? parseFloat(getComputedStyle(parent).animationDelay) * 1000 || 0 : 0;
      const debut = performance.now() + delai + 120, duree = 1500;
      e.textContent = nb(0, dec);
      const pas = now => {
        if (!racine.classList.contains("joue")) { e.textContent = nb(v, dec); return; }
        const x = borne((now - debut) / duree, 0, 1), k = 1 - Math.pow(1 - x, 4);
        e.textContent = nb(v * k, dec);
        if (x < 1) requestAnimationFrame(pas);
      };
      requestAnimationFrame(pas);
    });
  }

  // ---------- Gestes ----------
  function surAppui(e) {
    if (!etat.enLecture || (e.pointerType === "mouse" && e.button !== 0)) return;
    if (e.target.closest("button, a, input, select, .rc-actions")) return;
    etat.geste = { x: e.clientX, y: e.clientY };
    clearTimeout(etat.minuterieTenu);
    etat.minuterieTenu = setTimeout(() => { etat.tenu = true; appliquerPause(); }, 230);
  }
  function surRelache(e) {
    clearTimeout(etat.minuterieTenu);
    const g = etat.geste;
    etat.geste = null;
    if (!g) return;
    if (etat.tenu) { etat.tenu = false; appliquerPause(); return; }
    const dx = e.clientX - g.x, dy = e.clientY - g.y;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) { if (dx < 0) suivant(); else precedent(); return; }
    if (dy > 110 && Math.abs(dy) > 2 * Math.abs(dx)) { fermerRecap(); return; }
    if (Math.abs(dx) < 14 && Math.abs(dy) < 14) {
      const r = etat.cadre.getBoundingClientRect();
      const x = e.clientX - r.left;
      if (x < r.width * 0.3) precedent();
      else suivant({ x: x / r.width * 100, y: (e.clientY - r.top) / r.height * 100 });
    }
  }
  function surAnnule() { clearTimeout(etat.minuterieTenu); etat.geste = null; if (etat.tenu) { etat.tenu = false; appliquerPause(); } }

  // Clavier : écouté sur le document (phase de capture) pour que les raccourcis de la page (défilement par crans,
  // Échap des autres panneaux) ne réagissent pas pendant le récap.
  function surTouche(e) {
    if (!etat.ouvert) return;
    e.stopPropagation();
    const cible = e.target, surBouton = cible && cible.closest && cible.closest("button");
    switch (e.key) {
      case "Escape": e.preventDefault(); fermerRecap(); break;
      case "ArrowRight": case "PageDown": e.preventDefault(); suivant(); break;
      case "ArrowLeft": case "PageUp": e.preventDefault(); precedent(); break;
      case "ArrowUp": case "ArrowDown": case "Home": case "End": e.preventDefault(); break;
      // Barre d'espace : pause / reprise pendant la story, même si le focus est resté sur un bouton de navigation
      // (après un clic sur « suivant », la barre d'espace « recliquait » ce bouton au lieu de mettre en pause).
      // Seuls les boutons d'action (accueil, partage, revoir…) gardent leur comportement normal.
      case " ": case "Spacebar": {
        const action = surBouton && surBouton.closest(".rc-accueil, .rc-actions");
        if (etat.enLecture && !action) { e.preventDefault(); basculerPause(); }
        else if (!surBouton) e.preventDefault();
        break;
      }
      case "Tab": pieger(e); break;
      default: break;
    }
  }
  function pieger(e) {
    const f = [...etat.racine.querySelectorAll("button:not([disabled]):not([tabindex='-1']), [href], [tabindex='0']")]
      .filter(x => x.offsetParent !== null && !x.closest("[hidden]"));
    if (!f.length) return;
    const premier = f[0], dernier = f[f.length - 1];
    if (e.shiftKey && (document.activeElement === premier || !etat.racine.contains(document.activeElement))) { e.preventDefault(); dernier.focus(); }
    else if (!e.shiftKey && (document.activeElement === dernier || !etat.racine.contains(document.activeElement))) { e.preventDefault(); premier.focus(); }
  }

  // ---------- Ouverture et fermeture ----------
  function ouvrir(opts) {
    opts = opts || {};
    if (etat.ouvert) return;
    etat.ouvert = true;
    etat.focusAvant = document.activeElement;
    etat.ecouteurs = [];
    etat.pause = false; etat.tenu = false; etat.i = -1; etat.ecrans = []; etat.enLecture = false;
    construire();
    etat.cadre.tabIndex = -1;
    colorer(COULEURS.encre, COULEURS.papier);
    const type = opts.type === "semaine" || opts.type === "station" ? opts.type : "annee";
    construireAccueil(type);
    if (typeof pauseAnimationsPage === "function") pauseAnimationsPage(true);   // particules du bandeau, étoiles… (js/outils.js)
    html.classList.add("rc-ouvert");
    void etat.racine.offsetWidth;
    etat.racine.classList.add("visible");
    clearTimeout(etat.minuterieCache);
    etat.minuterieCache = setTimeout(() => { if (etat.ouvert) html.classList.add("rc-cache"); }, 420);
    etat.accueil.hidden = false;
    etat.accueil.classList.add("joue");
    requestAnimationFrame(() => ajuster(etat.accueil));
    // Historique : le bouton « Retour » du téléphone ferme le récap au lieu de quitter la page
    const hash = type === "annee" ? "#recap" : "#recap-" + type;
    try {
      if (/^#recap/.test(location.hash) && !(history.state && history.state.recap)) history.replaceState(null, "", location.pathname + location.search);
      history.pushState({ recap: true }, "", hash);
      etat.historique = true;
    } catch (e) { etat.historique = false; }
    ecouter(etat.cadre, "pointerdown", surAppui);
    ecouter(etat.cadre, "pointerup", surRelache);
    ecouter(etat.cadre, "pointercancel", surAnnule);
    ecouter(etat.cadre, "contextmenu", e => { if (etat.enLecture) e.preventDefault(); });
    ecouter(document, "keydown", surTouche, true);
    // un bouton est activé par la barre d'espace au RELÂCHEMENT : on l'en empêche aussi quand elle sert de pause
    ecouter(document, "keyup", e => {
      if (!etat.ouvert || (e.key !== " " && e.key !== "Spacebar")) return;
      const b = e.target && e.target.closest && e.target.closest("button");
      if (b && etat.enLecture && !b.closest(".rc-accueil, .rc-actions")) { e.preventDefault(); e.stopPropagation(); }
    }, true);
    ["wheel", "touchstart", "touchmove", "touchend"].forEach(type => ecouter(etat.racine, type, e => e.stopPropagation(), { passive: true }));
    ecouter(etat.racine, "wheel", e => { if (e.cancelable) e.preventDefault(); }, { passive: false });
    ecouter(document, "visibilitychange", appliquerPause);
    ecouter(window, "popstate", () => { if (etat.ouvert && !(history.state && history.state.recap)) { etat.historique = false; fermerRecap(); } });
    const paysage = window.matchMedia(MQ_PAYSAGE);
    ecouter(paysage, "change", () => {
      colonnesTout(paysage.matches);
      const e = etat.ecrans[etat.i];
      ajuster(e ? e.el : etat.accueil);
    });
    let minuterie = 0;
    ecouter(window, "resize", () => {
      clearTimeout(minuterie);
      minuterie = setTimeout(() => { const e = etat.ecrans[etat.i]; ajuster(e ? e.el : etat.accueil); }, 120);
    });
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { if (etat.ouvert) { const e = etat.ecrans[etat.i]; ajuster(e ? e.el : etat.accueil); } });
    setTimeout(() => { if (etat.lancer) etat.lancer.focus({ preventScroll: true }); }, 60);
  }

  function fermerRecap() {
    if (!etat.ouvert) return;
    etat.ouvert = false;
    arreterProgression();
    clearTimeout(etat.minuterieTenu);
    etat.ecouteurs.forEach(([c, type, f, o]) => c.removeEventListener(type, f, o));
    etat.ecouteurs = [];
    etat.jeton++;
    if (etat.led) { etat.led.figer(); etat.led = null; }
    const racine = etat.racine;
    clearTimeout(etat.minuterieCache);
    html.classList.remove("rc-cache");
    if (typeof pauseAnimationsPage === "function") pauseAnimationsPage(false);
    const finir = () => { racine.remove(); if (!etat.ouvert) html.classList.remove("rc-ouvert"); };
    racine.classList.remove("visible");
    if (racine.animate && !reduit()) {
      racine.animate([{ opacity: 1, transform: "none" }, { opacity: 0, transform: "scale(.97)" }], { duration: 240, easing: "ease-in" }).finished.then(finir, finir);
    } else finir();
    if (etat.historique) { etat.historique = false; if (history.state && history.state.recap) history.back(); }
    else if (/^#recap/.test(location.hash)) { try { history.replaceState(null, "", location.pathname + location.search); } catch (e) { /* tant pis */ } }
    const f = etat.focusAvant;
    if (f && f.focus && document.contains(f)) f.focus({ preventScroll: true });
    etat.transition = null;
    Object.assign(etat, { racine: null, cadre: null, accueil: null, scene: null, ecrans: [], i: -1, enLecture: false, donnees: null });
  }

  // =====================================================================================================================
  // IMAGE À PARTAGER (1080 x 1920, format story)
  // =====================================================================================================================
  async function partager(S) {
    const message = etat.racine && etat.racine.querySelector(".rc-message");
    const dire = txt => { if (message) message.textContent = txt; };
    let blob;
    try { blob = await dessinerImage(S); } catch (e) { console.warn(e); dire(t("resume.image_err")); return; }
    if (!blob) { dire(t("resume.image_err")); return; }
    const nom = "recap-air-" + (S.station ? S.court.toLowerCase().replace(/[^a-z0-9]+/g, "-") : S.annee ? S.periode.annee : "semaine") + ".png";
    try {
      const fichier = new File([blob], nom, { type: "image/png" });
      if (navigator.canShare && navigator.canShare({ files: [fichier] })) {
        await navigator.share({ files: [fichier], title: t("nom") + " " + etiquettePeriode(S.periode), text: t("resume.texte_partage") });
        return;
      }
    } catch (e) { if (e && e.name === "AbortError") return; }
    const url = URL.createObjectURL(blob);
    const lien = h("a", null, null, { href: url, download: nom });
    document.body.append(lien);
    lien.click();
    lien.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    dire(t("resume.image_ok"));
  }

  async function dessinerImage(S) {
    const W = 1080, Hh = 1920;
    const cv = document.createElement("canvas");
    cv.width = W; cv.height = Hh;
    const ctx = cv.getContext("2d");
    if (!ctx) return null;
    try { if (document.fonts) await Promise.all(["900 100px Archivo", "700 40px Archivo", "500 30px 'Chivo Mono'"].map(f => document.fonts.load(f))); } catch (e) { /* polices de secours */ }
    const sans = "Archivo, 'Noto Sans JP', system-ui, sans-serif", mono = "'Chivo Mono', 'Noto Sans JP', ui-monospace, monospace";
    const etroit = v => { try { ctx.fontStretch = v; } catch (e) { /* navigateur sans fontStretch */ } };
    // fond et halos de l'aura
    ctx.fillStyle = COULEURS.encre;
    ctx.fillRect(0, 0, W, Hh);
    (S.station ? [COULEURS.cyan, COULEURS.violet, COUL_BRUT] : S.aura.couleurs).forEach((c, k) => {
      const x = [880, 160, 760][k], y = [250, 520, 1650][k], r = [620, 520, 560][k];
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, c + "cc"); g.addColorStop(0.55, c + "33"); g.addColorStop(1, c + "00");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, Hh);
    });
    // bandes ATMO
    NIVEAUX.forEach((n, k) => { ctx.fillStyle = n.ciel; ctx.fillRect(80 + k * 50, 96, 36, 36); });
    ctx.fillStyle = COULEURS.papier;
    ctx.textBaseline = "alphabetic";
    ctx.font = "500 30px " + mono;
    ctx.fillText(t("nom").toUpperCase() + " · LA BONNE M’AIR", 80, 200);
    etroit("extra-condensed");
    ctx.font = "900 250px " + sans;
    ctx.fillText(etiquettePeriode(S.periode).toUpperCase(), 72, 430, W - 150);
    etroit("normal");
    ctx.font = "700 46px " + sans;
    ctx.fillText(S.station ? t("st.titre_image") : t(S.annee ? "intro.titre_annee" : "intro.titre_semaine"), 80, 510, W - 160);
    // tuiles : hauteur calculée pour que toutes tiennent au-dessus du pied
    const tuiles = tuilesResume(S).slice(0, 7);
    let lignes = 0, place = 0;
    tuiles.forEach(tu => { if (tu.large || place === 0) { lignes++; place = tu.large ? 0 : 1; } else place = 0; });
    const y0 = 570, Ht = Math.min(230, Math.floor((Hh - 170 - y0 - (lignes - 1) * 24) / lignes));
    let x = 80, y = y0;
    const L = (W - 160 - 24) / 2;
    tuiles.forEach(tu => {
      const larg = tu.large ? W - 160 : L;
      if (x + larg > W - 79) { x = 80; y += Ht + 24; }
      ctx.fillStyle = tu.fond || "rgba(242, 244, 240, .1)";
      arrondi(ctx, x, y, larg, Ht, 28);
      ctx.fill();
      ctx.fillStyle = tu.fond ? tu.encre : COULEURS.papier;
      ctx.font = "500 26px " + mono;
      ctx.fillText(tu.nom.toUpperCase(), x + 32, y + 56, larg - 64);
      etroit("condensed");
      const taille = Math.round((tu.large ? 92 : 80) * Math.min(1, Ht / 230));
      ctx.font = "900 " + taille + "px " + sans;
      ctx.fillText(tu.sansMaj ? tu.val : tu.val.toUpperCase(), x + 30, y + 50 + taille, larg - 60);
      etroit("normal");
      if (tu.plus) { ctx.font = "600 28px " + sans; ctx.fillText(tu.plus, x + 32, y + Ht - 30, larg - 64); }
      x += larg + 24;
      if (x > W - 100) { x = 80; y += Ht + 24; }
    });
    // pied
    ctx.fillStyle = COULEURS.papier;
    ctx.font = "500 26px " + mono;
    ctx.fillText(t("resume.site"), 80, Hh - 110, W - 160);
    ctx.globalAlpha = 0.7;
    ctx.fillText((location.host + location.pathname).replace(/\/$/, ""), 80, Hh - 70, W - 160);
    ctx.globalAlpha = 1;
    return new Promise(ok => cv.toBlob(ok, "image/png"));
  }
  function arrondi(ctx, x, y, w, hh, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + hh, r);
    ctx.arcTo(x + w, y + hh, x, y + hh, r);
    ctx.arcTo(x, y + hh, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  window.Recap = { ouvrir, fermer: fermerRecap, calculer, periodes };
})();
