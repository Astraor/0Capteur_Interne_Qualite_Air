/* js/chargement-plein-ecran.js : Logo LED dans la page, préchargement, écran d'entrée plein écran, tampon.
   Script classique (pas un module) : il partage la portée globale avec les autres fichiers de js/, chargés dans l'ordre
   indiqué par les <script> de index.html. Ne pas changer cet ordre. */
// =====================================================================
// Logo LED de la carte dans la page (js/logo-led.js)
// =====================================================================
// Le logo de démarrage de l'écran de la carte, animé, à plusieurs endroits :
//   - écran d'entrée et pied de page : logo carré (comme l'icône d'onglet), qui s'allume quand il arrive à l'écran ;
//   - introduction : le panneau 64 x 32 au-dessus du nom ; il s'allume quand l'introduction se découvre (écran d'entrée
//     fermé, ou tout de suite sans écran d'entrée) et se rallume quand on remonte jusqu'à lui ;
//   - chargement (à chaque arrivée sur le site) : plein écran, le temps que tout soit préchargé ;
//   - « Dernière mesure » en attente : le panneau se rallume en boucle.
// Ensuite, la statue scintille de temps en temps (seulement quand le logo est à l'écran).
let introLed = null, squeletteLed = null;
const chargementLed = { logo: false, donnees: false, fini: false, ctl: null, tic: 0, plafond: 0 };

// Préchargement : l'écran de chargement ne part que lorsque TOUT ce dont la page a besoin à l'arrivée est prêt, pour que
// rien ne saute, ne clignote ni ne se redessine après qu'il a disparu. Les étapes (chacune est un test, relu toutes les
// 150 ms) :
//   mesures   : première réponse du relais (ou erreur / aucune mesure)
//   station   : données AtmoSud de la période affichée reçues (ou en échec, ou comparaison coupée)
//   calibrage : calibration.json lu et appliqué (les mesures sont relues avec la correction)
//   graphique : Chart.js chargé (ou échec définitif)
//   polices   : polices du site téléchargées (la mise en page est mesurée avec les vraies polices)
//   image     : l'affiche de l'introduction, téléchargée et décodée
//   recap     : module Récap'air (script + feuille de style) et comparaison.json, pour que la story s'ouvre sans attendre
// Une étape qui échoue (hors ligne, serveur lent) ne bloque pas : elle compte comme terminée après un échec, et au pire
// l'écran part au bout de PLAFOND_CHARGEMENT_MS, avec ce qui est là.
const PLAFOND_CHARGEMENT_MS = 9000;
const PLAFOND_POLICE_JAPONAISE_MS = 8000;   // la police japonaise pèse environ 1 Mo
const PLAFOND_POLICES_MS = 4000;   // les polices ont des polices de secours : on les attend moins longtemps que le reste
const PRE = { calibrage: false, polices: false, image: false, recap: false };
const ETAPES_CHARGEMENT = {
  mesures: () => chargementLed.donnees,
  // « mesures » reçues et plus aucune requête station en cours : si elle devait partir, elle est déjà partie (le graphe
  // est dessiné dans la même passe que l'arrivée des mesures)
  station: () => !refActive || (chargementLed.donnees && !refEnCours),
  calibrage: () => PRE.calibrage,
  graphique: () => typeof Chart !== "undefined" || !!window.__chartKO,
  polices: () => PRE.polices,
  image: () => PRE.image,
  recap: () => PRE.recap,
};
function etapesChargement() {
  const noms = Object.keys(ETAPES_CHARGEMENT);
  const faites = noms.filter(n => { try { return ETAPES_CHARGEMENT[n](); } catch (e) { return true; } });
  return { noms, faites, restantes: noms.filter(n => !faites.includes(n)) };
}

function lancerPrechargement(avecVoile) {
  // polices : hébergées sur le site (css/polices.css) ; on attend leur téléchargement pour mesurer la mise en page avec les vraies polices.
  // En japonais (langue mémorisée), la police japonaise (environ 1 Mo) en fait partie : un délai plus long lui est laissé.
  const japonais = window.I18N && I18N.langue() === "ja";
  const polices = () => {
    if (!document.fonts || !document.fonts.load) { PRE.polices = true; return; }
    Promise.all([
      document.fonts.load('400 1em "Archivo"'), document.fonts.load('800 1em "Archivo"'),
      document.fonts.load('500 1em "Chivo Mono"'), document.fonts.load('700 1em "Cinzel Decorative"', "La Bonne M’air"),
      japonais ? I18N.policeJaponaise() : null,
    ]).then(() => document.fonts.ready).catch(() => {}).then(() => { PRE.polices = true; });
    setTimeout(() => { PRE.polices = true; }, japonais ? PLAFOND_POLICE_JAPONAISE_MS : PLAFOND_POLICES_MS);
  };
  polices();
  // affiche : téléchargée ET décodée (sinon elle apparaît par bandes au premier passage sur l'introduction)
  const img = document.querySelector("#ouv-image img");
  if (img && img.decode) img.decode().catch(() => {}).then(() => { PRE.image = true; });
  else PRE.image = true;
  // récap : avec le voile, tout de suite ; sans voile (première visite, introduction à lire), plus tard et sans bruit
  const recap = () => {
    chargerRecap().catch(() => {})
      .then(() => fetch("comparaison.json", { cache: "no-cache" }).then(r => r.ok ? r.json() : null).catch(() => null))
      .then(() => { PRE.recap = true; });
  };
  if (avecVoile) recap();
  else { PRE.recap = true; (window.requestIdleCallback || (f => setTimeout(f, 2500)))(() => { chargerRecap().catch(() => {}); }); }
}

// Voile de chargement du site, remis à l'écran quand la personne passe au japonais : la police japonaise (environ 1 Mo, hébergée
// sur le site) n'est téléchargée qu'à ce moment-là. Sans voile, le texte s'afficherait d'abord dans une police de secours puis
// « sauterait » quand la vraie police arrive. Le voile n'apparaît que si le téléchargement dure plus de 250 ms (police déjà en
// cache : rien ne se voit), reste au moins 700 ms une fois affiché, et part au plus tard après 8 s (la police du système prend alors le relais).
let modeleVoile = null;   // copie du voile du HTML (retiré du document après le premier chargement)
const DELAI_VOILE_LANGUE_MS = 250, DUREE_MIN_VOILE_LANGUE_MS = 700;
function voileLangue(promesse) {
  const racine = document.documentElement;
  if (!modeleVoile || !window.LogoLED || racine.classList.contains("charge-led")) return;
  let voile = null, ctl = null, depuis = 0, fini = false;
  const montrer = () => {
    if (fini) return;
    voile = modeleVoile.cloneNode(true);
    voile.removeAttribute("id");
    voile.querySelectorAll("[id]").forEach(e => e.removeAttribute("id"));   // les identifiants restent à l'original (un seul par page)
    const texte = voile.querySelector(".chargement-texte"), barre = voile.querySelector(".chargement-barre i");
    if (texte) texte.textContent = I18N.t("etat.chargement");
    if (barre) barre.style.width = "60%";
    document.body.appendChild(voile);
    racine.classList.add("charge-led");
    racine.setAttribute("aria-busy", "true");
    depuis = Date.now();
    try { ctl = LogoLED.creer(voile.querySelector("canvas"), { forme: "panneau", scintiller: true }); ctl.demarrer(); } catch (e) { ctl = null; }
    voile.addEventListener("click", terminer);
  };
  const terminer = () => {
    if (fini) return;
    fini = true; clearTimeout(minuteur);
    if (!voile) return;
    const barre = voile.querySelector(".chargement-barre i");
    if (barre) barre.style.width = "100%";
    requestAnimationFrame(() => requestAnimationFrame(() => {
      racine.classList.add("charge-fin");
      setTimeout(() => {
        racine.classList.remove("charge-led", "charge-fin");
        racine.removeAttribute("aria-busy");
        if (ctl) ctl.figer();
        voile.remove();
      }, 650);
    }));
  };
  const minuteur = setTimeout(montrer, DELAI_VOILE_LANGUE_MS);
  Promise.race([promesse, new Promise(r => setTimeout(r, PLAFOND_POLICE_JAPONAISE_MS))]).catch(() => {}).then(() => {
    const reste = voile ? Math.max(0, DUREE_MIN_VOILE_LANGUE_MS - (Date.now() - depuis)) : 0;
    setTimeout(terminer, reste);
  });
}

function initLogosLed() {
  const racine = document.documentElement;
  { const v0 = document.getElementById("chargement-led"); if (v0) modeleVoile = v0.cloneNode(true); }
  if (window.I18N) I18N.surChangement(code => { if (code === "ja" && !I18N.policeJaponaisePrete()) voileLangue(I18N.policeJaponaise()); });
  if (!window.LogoLED) { lancerPrechargement(false); fermerChargement(true); return; }
  const cv = id => document.getElementById(id);
  if (cv("ep-logo")) LogoLED.creer(cv("ep-logo"), { forme: "carre", scintiller: true, aVue: true });
  if (cv("pied-logo")) LogoLED.creer(cv("pied-logo"), { forme: "carre", scintiller: true, aVue: true });
  if (cv("ouv-led")) { introLed = LogoLED.creer(cv("ouv-led"), { forme: "panneau", scintiller: true }); introLed.eteindre(); }
  if (cv("squelette-led")) squeletteLed = LogoLED.creer(cv("squelette-led"), { forme: "panneau", boucle: true, aVue: true });
  // Écran de chargement : affiché dès la première image par le script du <head> (classe charge-led)
  const voile = cv("chargement-led");
  if (!racine.classList.contains("charge-led") || !voile) { lancerPrechargement(false); fermerChargement(true); return; }
  lancerPrechargement(true);
  chargementLed.ctl = LogoLED.creer(cv("chargement-canvas"), { forme: "panneau", scintiller: true });
  chargementLed.ctl.demarrer(() => setTimeout(() => { chargementLed.logo = true; fermerChargement(); }, 500));
  voile.addEventListener("click", e => { e.stopPropagation(); fermerChargement(true); });
  // Une touche passe le chargement, mais n'est pas transmise à la page (Entrée ne doit pas activer un bouton en dessous)
  document.addEventListener("keydown", e => {
    if (chargementLed.fini || e.ctrlKey || e.metaKey || e.altKey || /^F\d+$/.test(e.key)) return;   // raccourcis du navigateur intacts
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); }
    fermerChargement(true);
  }, { capture: true });
  chargementLed.tic = setInterval(() => fermerChargement(), 150);
  chargementLed.plafond = setTimeout(() => {
    const e = etapesChargement();
    if (e.restantes.length) console.warn("[chargement] écran levé avant la fin de : " + e.restantes.join(", "));
    fermerChargement(true);
  }, PLAFOND_CHARGEMENT_MS);
  fermerChargement();   // première mise à jour de la barre
}

function majBarreChargement(e) {
  const barre = document.getElementById("chargement-barre"), n = document.getElementById("chargement-n");
  if (barre) barre.style.width = Math.round(100 * e.faites.length / e.noms.length) + "%";
  if (n) n.textContent = e.faites.length + " / " + e.noms.length;
}

// Le voile de chargement part quand le logo est complet ET que toutes les étapes du préchargement sont terminées.
function fermerChargement(force) {
  const c = chargementLed, racine = document.documentElement;
  if (c.fini) return;
  const e = etapesChargement();
  if (!force) {
    if (racine.classList.contains("charge-led")) majBarreChargement(e);
    if (!(c.logo && e.restantes.length === 0)) return;
  }
  c.fini = true;
  clearInterval(c.tic); clearTimeout(c.plafond);
  if (!racine.classList.contains("charge-led")) return;
  majBarreChargement(etapesChargement());
  // deux images de répit : la dernière mise en page / le dernier dessin sont faits sous le voile, pas après
  requestAnimationFrame(() => requestAnimationFrame(() => {
    racine.classList.add("charge-fin");
    setTimeout(() => {
      racine.classList.remove("charge-led", "charge-fin");
      if (c.ctl) c.ctl.figer();
      const voile = document.getElementById("chargement-led");
      if (voile) voile.remove();
      // l'écran d'entrée était inactif sous le voile : le bouton reprend le focus maintenant
      const go = document.querySelector("#entree-plein:not([hidden]) .ep-go");
      if (go) go.focus({ preventScroll: true });
    }, 650);
  }));
}
// Appelée à la première réponse (mesures, aucune mesure ou erreur).
function finChargement() {
  chargementLed.donnees = true;
  fermerChargement();
  if (squeletteLed) squeletteLed.figer();
}

// L'introduction se découvre : son logo s'allume (s'il ne l'est pas déjà, ou pour le rallumer)
function allumerIntro() {
  if (!introLed || document.documentElement.classList.contains("intro-masquee")) return;
  introLed.demarrer();
}

const CLE_PLEIN = "plein-ecran";   // mémoire du choix de plein écran (voir initPleinEcran)
function initPleinEcran() {
  const racine = document.documentElement;
  const porte = document.getElementById("entree-plein");
  const bascule = document.getElementById("bascule-plein");
  if (!pleinEcranDispo()) {
    if (porte) porte.remove();
    if (bascule) bascule.remove();
    // pas d'écran d'entrée sur cet appareil (iPhone…) : le logo de l'introduction s'allume tout de suite
    allumerIntro();
    return;
  }
  racine.classList.add("plein-dispo");
  const maj = () => {
    const plein = enPleinEcran();
    racine.classList.toggle("plein", plein);
    if (bascule) {
      const t = trad(plein ? "fs.sortir" : "fs.entrer");
      bascule.setAttribute("aria-label", t);
      bascule.title = t;
    }
  };
  maj();
  majPleinLangue = maj;
  document.addEventListener("fullscreenchange", maj);
  document.addEventListener("webkitfullscreenchange", maj);
  // F11 / menu du navigateur : seulement un redimensionnement de la fenêtre
  let majAttente = 0;
  window.addEventListener("resize", () => { cancelAnimationFrame(majAttente); majAttente = requestAnimationFrame(maj); });
  // Même chose quand le plein écran du navigateur se fait sans événement de taille immédiat : on revérifie un peu plus tard
  document.addEventListener("visibilitychange", maj);
  const aide = document.getElementById("bascule-aide");
  let minuterieAide = 0;
  const direAide = (cle = "fs.manuel") => {
    if (!aide) return;
    aide.textContent = trad(cle);
    aide.classList.add("visible");
    clearTimeout(minuterieAide);
    minuterieAide = setTimeout(() => aide.classList.remove("visible"), 9000);
  };
  if (bascule) bascule.addEventListener("click", () => {
    if (elementPlein()) sortirPleinEcran();
    else if (pleinManuel()) direAide("fs.manuel");   // plein écran du navigateur : seule la personne peut le quitter (F11)
    else entrerPleinEcran();
  });

  // Mémoire du choix (localStorage « plein-ecran » : "1" = la personne était en plein écran, "0" = elle l'a quitté ou refusé).
  // Un navigateur interdit d'entrer en plein écran sans geste de la personne, et un rechargement de la page quitte le plein
  // écran de l'API : on ne peut donc pas le rétablir tout seul. On retient le choix, puis le premier geste (clic, toucher,
  // touche) de la visite suivante le rétablit (voir armerReprise). Le plein écran du navigateur (F11) survit seul au rechargement.
  const lireChoix = () => { try { return localStorage.getItem(CLE_PLEIN); } catch (e) { return null; } };
  const noterChoix = v => { try { localStorage.setItem(CLE_PLEIN, v); } catch (e) { /* stockage bloqué : pas de mémoire */ } };
  // Le plein écran lancé par le mode jeu n'est pas un choix de la personne : il ne change pas la mémoire.
  let pleinDuJeu = false, quitteLaPage = false, minuteurSortie = 0;
  const surQuitterPage = () => { quitteLaPage = true; clearTimeout(minuteurSortie); };
  window.addEventListener("pagehide", surQuitterPage);
  window.addEventListener("beforeunload", surQuitterPage);
  const memoriser = () => {
    if (elementPlein()) {
      clearTimeout(minuteurSortie);
      if (racine.classList.contains("jeu-actif")) pleinDuJeu = true;
      else { pleinDuJeu = false; noterChoix("1"); }
    } else if (!enPleinEcran()) {
      if (pleinDuJeu) { pleinDuJeu = false; return; }
      if (document.hidden) return;   // onglet ou application passés en arrière-plan (téléphone) : le plein écran se ferme tout seul, ce n'est pas un choix
      // Le rechargement de la page fait aussi sortir du plein écran : on laisse un instant pour voir si la page se ferme
      // (auquel cas le choix « plein écran » doit survivre). Échap, le bouton ou un geste du système : la page reste ouverte.
      clearTimeout(minuteurSortie);
      minuteurSortie = setTimeout(() => { if (!quitteLaPage && !document.hidden && !elementPlein()) noterChoix("0"); }, 300);
    }
  };
  document.addEventListener("fullscreenchange", memoriser);
  document.addEventListener("webkitfullscreenchange", memoriser);
  if (elementPlein()) memoriser();

  // Reprise : le premier geste de la personne rétablit le plein écran mémorisé (une seule fois par chargement de la page).
  // Écouté à la capture sur la fenêtre : avant les gestionnaires de la page et de l'écran de chargement (qui arrête la propagation).
  // Un clic ou un toucher (pas un défilement), ou une touche hors raccourcis. Aucun événement n'est bloqué ni modifié.
  // Si le navigateur refuse (rare), on réécoute le geste suivant.
  const armerReprise = (apres, ignorer) => {
    if (lireChoix() !== "1" || enPleinEcran()) return;
    const geste = e => {
      if (e.type === "keydown" && (e.key === "Escape" || e.key === "Tab" || e.key === "Shift" || e.key === "Control" || e.key === "Alt" || e.key === "Meta" ||
        e.ctrlKey || e.metaKey || e.altKey || /^F\d+$/.test(e.key))) return;   // raccourcis et modificateurs du navigateur intacts
      if (!e.isTrusted) return;
      if (ignorer && ignorer(e.target)) return;   // « Continuer sans plein écran », choix de la langue : ils font leur propre travail
      const demande = entrerPleinEcran();
      arret();
      if (!demande) { if (apres) apres(); return; }
      demande.then(() => { if (apres) apres(); }, () => { if (!document.hidden) armer(); });
    };
    const armer = () => {
      window.addEventListener("click", geste, true);
      window.addEventListener("keydown", geste, true);
    };
    const arret = () => {
      window.removeEventListener("click", geste, true);
      window.removeEventListener("keydown", geste, true);
      if (aide) aide.classList.remove("visible");
    };
    armer();
    return arret;
  };
  // Petit message en bas à droite, une fois l'écran de chargement parti (jamais s'il y a l'écran d'entrée, qui explique déjà)
  const annoncerReprise = () => {
    let essais = 0;
    const attendre = () => {
      if (enPleinEcran()) return;
      if (racine.classList.contains("charge-led") && ++essais < 80) { setTimeout(attendre, 200); return; }
      direAide("fs.reprise");
    };
    attendre();
  };

  // Introduction déjà vue (visite précédente) : pas d'écran d'entrée, on arrive directement sur les mesures.
  // Le bouton en bas à droite permet toujours de passer en plein écran.
  if (porte && racine.classList.contains("intro-masquee")) {
    porte.remove();
    if (armerReprise()) annoncerReprise();
    return;
  }
  if (!porte || enPleinEcran()) { allumerIntro(); if (!porte && armerReprise()) annoncerReprise(); return; }
  const fermer = () => {
    if (porte.hidden) return;
    porte.hidden = true;
    racine.classList.remove("gate-ouvert");
    allumerIntro();   // l'introduction se découvre : le logo de la carte s'allume
  };
  porte.hidden = false;
  racine.classList.add("gate-ouvert");
  // Plein écran déjà choisi à la visite précédente : un geste pendant l'écran de chargement, ou sur l'écran d'entrée, suffit
  armerReprise(fermer, t => !!(t && t.closest && t.closest(".ep-passer, [data-lang]")));
  porte.addEventListener("click", e => {
    if (e.target.closest && e.target.closest("[data-lang]")) return;   // choisir une langue ne ferme pas l'écran d'entrée
    const passer = porte.querySelector(".ep-passer");
    if (passer && passer.contains(e.target)) { noterChoix("0"); fermer(); return; }
    entrerPleinEcran();   // dans le geste de la personne : autorisé
    fermer();
  });
  document.addEventListener("keydown", e => { if (e.key === "Escape") fermer(); });
  const go = porte.querySelector(".ep-go");
  if (go) go.focus({ preventScroll: true });
}

function creerNuage() {
  const hero = document.getElementById("hero");
  const canvas = document.getElementById("poussieres");
  if (!hero || !canvas || !canvas.getContext) return null;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  cacherHorsEcran(canvas, hero);

  const TYPES = [
    { r: 1.2, alpha: 0.65, agitation: 1.0 },
    { r: 2.2, alpha: 0.5,  agitation: 0.7 },
    { r: 4.2, alpha: 0.3,  agitation: 0.4 },
  ];
  const REBOND = 0.85;     // part de vitesse conservée après un choc contre un bord
  // Inertie : un grain lancé par le curseur doit glisser longtemps avant de s'arrêter.
  const FROTTEMENT = 0.993;         // part de vitesse conservée à chaque image (calculée pour 60 images/s)
  const FROTTEMENT_RAPIDE = 0.968;   // freinage en plus au-dessus de 4 px/image : pas de grains « fusées »
  const PERSISTANCE_LUEUR = 0.975;  // la lueur d'un grain touché s'éteint doucement
  // Gravité légère : chaque grain tombe lentement (les gros plus vite que les fins), vitesse de chute limite par le
  // frottement : ~8 px/s pour PM1, ~15 px/s pour PM2.5, ~28 px/s pour PM10. Un grain qui touche le sol à faible vitesse
  // se dépose (il s'efface) et un autre naît ailleurs, au hasard : la répartition reste homogène au fil du temps.
  const GRAVITE = 0.0014;
  // Collisions entre grains : chocs élastiques (masse ∝ surface). Détection par grille de cases : seuls les voisins
  // proches sont comparés, donc le coût reste faible même avec plus de 600 grains.
  const CELLULE = 16;       // px : plus grand que le plus gros diamètre de collision
  const RESTITUTION = 1;    // 1 = choc parfaitement élastique
  const GAIN_CHOC = 0.45;   // px/image : chaque grain gagne en plus cette vitesse, dans la direction opposée à l'autre
  // Bouton CHAOS (mode jeu) : physique de billard. Un coup de souris multiplie la vitesse du grain touché de façon exponentielle (tant que le
  // curseur le touche, et chaque nouveau coup recommence), les chocs entre grains sont parfaitement élastiques et se transmettent
  // toute la vitesse (ni gain ni perte), les bords renvoient sans perte et le frottement est presque nul (la moitié de la
  // vitesse part en ~2 min). Seuls les grains touchés par le curseur après l'activation, et ceux qu'ils percutent ensuite, sont concernés. Sans CHAOS, rien ne change.
  const FROTTEMENT_JEU = 0.9999;   // part de vitesse conservée à chaque image (60 images/s) : la vitesse met ~2 min à diminuer de moitié
  const REBOND_JEU = 1;            // bords parfaitement élastiques
  const AGITATION_JEU = 0.12;      // agitation brownienne réduite : le frottement faible l'accumulerait sinon
  const VMAX_JEU = 45;             // px/image, à l'échelle de l'écran : garde-fou contre l'emballement
  const COUP = 0.04;               // taux exponentiel par image, par px/image de vitesse du curseur, au centre du curseur
  let tete = new Int32Array(0), suiv = new Int32Array(0), colonnes = 0, lignes = 0;
  const AGITATION = 0.14;           // agitation brownienne : réduite (0,22 avant) car le frottement plus faible l'amplifie
  let larg = 0, haut = 0;
  // Vitesse proportionnelle à la taille de l'écran : toutes les vitesses ci-dessus sont en px par image, donc un grain
  // traversait un téléphone en quelques secondes mais restait presque immobile sur un grand écran. Elles sont multipliées
  // par « echelle » (1 pour une diagonale de ECRAN_REF px), calculée à chaque changement de taille du bandeau.
  const ECRAN_REF = 1200;
  let echelle = 1;
  let bonus = 0;          // grains ajoutés avec « + Particules » (mode jeu seulement)
  let grains = [];
  let vivants = 0;
  let base = GRAINS[0];
  let cible = base;
  let pointeur = null;     // dernières coordonnées du doigt/curseur (écran)
  let curseur = null;      // position lissée dans le bandeau : { x, y, vx, vy, vit }
  let visible = true;
  let tourne = false;
  let image = 0;
  let precedent = 0;
  let rvb = "14,27,36";
  let compte = 0;
  let rect = null, rectLu = 0;
  let chaos = false;       // bouton CHAOS actif : physique de billard (voir FROTTEMENT_JEU)
  let jeuOn = false;       // CHAOS actif ET mode jeu en cours (relu à chaque image)
  let vitMaxVue = 0;       // plus grande vitesse d'un grain à l'image précédente : nombre de sous-pas des chocs
  let msJs = 0;            // temps moyen du fil principal par image (simulation + dessin), en ms : sert à estimer la charge (stress test)
  let fpsMoy = 60;         // images par seconde, moyenne lissée (stress test)
  // Stress test (PC) : repos → arme (confirmation, 4 s) → marche (le nombre de grains grimpe) → fini (plafond atteint)
  const stress = { etat: "repos", n: 0, meilleur: 0, bas: 0, armeJusque: 0, maj: 0 };
  const SEUIL_FPS = 24, PLAFOND_STRESS = 40000;

  // Position du bandeau à l'écran. Relue au plus ~10 fois par seconde : la relire à chaque image, juste après
  // les écritures du défilement, forçait le navigateur à recalculer les styles en plein scroll.
  function rectHero() {
    const t = performance.now();
    if (!rect || t - rectLu > 100) { rect = hero.getBoundingClientRect(); rectLu = t; }
    return rect;
  }

  function ajusterCible() {
    const tactile = !!(window.matchMedia && window.matchMedia("(pointer: coarse)").matches);
    cible = Math.max(60, Math.round(base * Math.min(1, larg / 900 + 0.45) * (tactile ? 0.75 : 1))) + bonus + stress.n;
  }

  function lireCouleur() {
    const c = getComputedStyle(hero).color;
    const m = /^rgba?\(/.test(c) ? c.match(/[\d.]+/g) : null;   // tout autre format de couleur est ignoré
    if (m && m.length >= 3) rvb = Math.round(m[0]) + "," + Math.round(m[1]) + "," + Math.round(m[2]);
  }

  function nouveau(plein) {
    const hasard = Math.random();
    const t = TYPES[hasard < 0.55 ? 0 : hasard < 0.85 ? 1 : 2];
    const grain = {
      x: Math.random() * larg, y: Math.random() * haut,
      vx: 0, vy: 0, lum: 0,
      dx: (Math.random() - 0.5) * 0.22, dy: (Math.random() - 0.5) * 0.1,   // dérive sans biais : la gravité se charge de la descente
      r: t.r * (0.8 + Math.random() * 0.5), amax: t.alpha, a: 0, ag: t.agitation, vivant: true, grav: 0,
    };
    grain.grav = GRAVITE * grain.r / 2.2;
    grain.m = grain.r * grain.r;          // masse
    grain.rc = grain.r;                   // rayon de collision = rayon dessiné : elles se choquent quand elles se touchent vraiment
    grain.cx = -1; grain.cy = -1;
    if (stress.etat === "marche") {   // stress test : les grains naissent déjà lancés, pour charger les collisions
      const angle = Math.random() * 6.2832, v = (0.5 + Math.random() * 2) * echelle;
      grain.vx = Math.cos(angle) * v; grain.vy = Math.sin(angle) * v;
    }
    if (plein) grain.a = grain.amax;
    return grain;
  }

  function dessiner() {
    ctx.clearRect(0, 0, larg, haut);
    ctx.fillStyle = "rgb(" + rvb + ")";
    for (let i = 0; i < grains.length; i++) {
      const g = grains[i];
      if (g.a <= 0) continue;
      ctx.globalAlpha = Math.min(1, g.a * (1 + g.lum * 0.9));
      ctx.beginPath();
      ctx.arc(g.x, g.y, g.r * (1 + g.lum * 0.35), 0, 6.2832);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  // Position lissée du curseur + vitesse : un geste rapide repousse plus fort et plus loin.
  function suivreCurseur(dt) {
    if (!pointeur) { curseur = null; return false; }
    const r = rectHero();
    const cx = pointeur.x - r.left, cy = pointeur.y - r.top;
    if (!curseur) curseur = { x: cx, y: cy, vx: 0, vy: 0, vit: 0, ech: 1 };
    curseur.ech = pointeur.ech;
    // Deux images avec le même horodatage (dt = 0) donnaient une vitesse de 0/0 = NaN : le NaN se propageait à la vitesse
    // du curseur, puis au rayon d'action, et le curseur ne repoussait plus rien jusqu'à ce qu'il sorte du bandeau.
    if (!(dt > 0.001)) return true;
    const k = 1 - Math.exp(-0.35 * dt);
    const px = curseur.x, py = curseur.y;
    curseur.x += (cx - curseur.x) * k;
    curseur.y += (cy - curseur.y) * k;
    const vx = (curseur.x - px) / dt, vy = (curseur.y - py) / dt;
    curseur.vx += (vx - curseur.vx) * 0.25;
    curseur.vy += (vy - curseur.vy) * 0.25;
    curseur.vit = Math.min(30, Math.hypot(curseur.vx, curseur.vy));
    if (curseur.vit !== curseur.vit) { curseur.vx = curseur.vy = curseur.vit = 0; }   // filet de sécurité : jamais de NaN durable
    return true;
  }

  // Un clic ou un appui souffle les grains alentour.
  function souffler(clientX, clientY, ech) {
    const r = hero.getBoundingClientRect();
    const x = clientX - r.left, y = clientY - r.top;
    const R = 110 * ech;   // 280 px avant : un clic soufflait la moitié de l'écran
    for (let i = 0; i < grains.length; i++) {
      const g = grains[i];
      const ox = g.x - x, oy = g.y - y, d2 = ox * ox + oy * oy;
      if (d2 < R * R && d2 > 1) {
        const d = Math.sqrt(d2), f = (1 - d / R) * 4;
        g.vx += ox / d * f;
        g.vy += oy / d * f;
      }
    }
  }

  // Choc entre deux grains : on les écarte (proportionnellement à l'inverse de leur masse) puis on échange leurs
  // vitesses le long de la ligne qui les joint. La dérive propre de chaque grain compte dans la vitesse d'approche.
  function choc(a, b) {
    const dx = a.x - b.x, dy = a.y - b.y;
    const somme = a.rc + b.rc;
    const d2 = dx * dx + dy * dy;
    if (!(d2 < somme * somme)) return;   // écrit ainsi pour que NaN sorte aussi
    let d = Math.sqrt(d2), nx, ny;
    if (d < 1e-4) { const t = Math.random() * 6.2832; nx = Math.cos(t); ny = Math.sin(t); d = 0; }
    else { nx = dx / d; ny = dy / d; }
    const ma = a.m, mb = b.m, mt = ma + mb;
    const recouvrement = somme - d;
    a.x += nx * recouvrement * mb / mt; a.y += ny * recouvrement * mb / mt;
    b.x -= nx * recouvrement * ma / mt; b.y -= ny * recouvrement * ma / mt;
    const vn = ((a.vx + a.dx * echelle) - (b.vx + b.dx * echelle)) * nx + ((a.vy + a.dy * echelle) - (b.vy + b.dy * echelle)) * ny;
    if (vn < 0) {   // ils se rapprochent : choc
      const J = -(1 + RESTITUTION) * vn / (1 / ma + 1 / mb);
      a.vx += J / ma * nx; a.vy += J / ma * ny;
      b.vx -= J / mb * nx; b.vy -= J / mb * ny;
      // hors jeu, chaque grain gagne de la vitesse au choc (quelle que soit sa masse) : ils repartent plus vite qu'ils ne sont arrivés
      if (jeuOn && (a.ch === true || b.ch === true)) { a.ch = true; b.ch = true; }   // le CHAOS se propage au grain percuté
      const gain = a.ch === true ? 0 : GAIN_CHOC * echelle;   // en jeu : aucune vitesse créée au choc
      a.vx += nx * gain; a.vy += ny * gain;
      b.vx -= nx * gain; b.vy -= ny * gain;
      const l = Math.min(1, 0.55 - vn * 0.9);   // le choc fait briller les deux grains
      if (a.lum < l) a.lum = l;
      if (b.lum < l) b.lum = l;
    }
    // les écarter ne doit pas les sortir du cadre
    if (a.x < a.r) a.x = a.r; else if (a.x > larg - a.r) a.x = larg - a.r;
    if (a.y < a.r) a.y = a.r; else if (a.y > haut - a.r) a.y = haut - a.r;
    if (b.x < b.r) b.x = b.r; else if (b.x > larg - b.r) b.x = larg - b.r;
    if (b.y < b.r) b.y = b.r; else if (b.y > haut - b.r) b.y = haut - b.r;
  }

  function collisions() {
    const n = grains.length;
    if (n < 2 || larg <= 0 || haut <= 0) return;
    const cols = Math.max(1, Math.ceil(larg / CELLULE)), lig = Math.max(1, Math.ceil(haut / CELLULE));
    if (cols !== colonnes || lig !== lignes) { colonnes = cols; lignes = lig; tete = new Int32Array(cols * lig); }
    if (suiv.length < n) suiv = new Int32Array(n + 64);
    tete.fill(-1);
    for (let i = 0; i < n; i++) {   // chaque grain entre dans la liste de sa case
      const g = grains[i];
      if (!g.vivant || g.a < 0.15) { g.cx = -1; continue; }   // un grain qui apparaît ou s'efface ne gêne pas les autres
      let cx = (g.x / CELLULE) | 0, cy = (g.y / CELLULE) | 0;
      if (cx < 0) cx = 0; else if (cx >= cols) cx = cols - 1;
      if (cy < 0) cy = 0; else if (cy >= lig) cy = lig - 1;
      g.cx = cx; g.cy = cy;
      const c = cy * cols + cx;
      suiv[i] = tete[c];
      tete[c] = i;
    }
    for (let i = 0; i < n; i++) {   // chaque paire est examinée une seule fois (j > i)
      const g = grains[i];
      if (g.cx < 0) continue;
      const x0 = g.cx > 0 ? g.cx - 1 : 0, x1 = g.cx < cols - 1 ? g.cx + 1 : cols - 1;
      const y0 = g.cy > 0 ? g.cy - 1 : 0, y1 = g.cy < lig - 1 ? g.cy + 1 : lig - 1;
      for (let cy = y0; cy <= y1; cy++) {
        for (let cx = x0; cx <= x1; cx++) {
          for (let j = tete[cy * cols + cx]; j !== -1; j = suiv[j]) if (j > i) choc(g, grains[j]);
        }
      }
    }
  }

  function avancer(dt) {
    // naissances et disparitions progressives
    if (vivants < cible) {
      const n = Math.min(cible - vivants, Math.max(1, Math.ceil((cible - vivants) / 25)));
      for (let k = 0; k < n; k++) { grains.push(nouveau()); vivants++; }
    } else if (vivants > cible) {
      let n = Math.min(vivants - cible, 2);
      for (let k = 0; k < grains.length && n > 0; k++) {
        if (grains[k].vivant) { grains[k].vivant = false; vivants--; n--; }
      }
    }
    jeuOn = chaos && hero.classList.contains("jeu");
    const actif = suivreCurseur(dt);
    // Rayon réduit : avant 150 px au repos et jusqu'à 270 px, toutes les particules voisines bougeaient et on ne
    // distinguait plus celle qu'on visait. Désormais ~40 px au repos, 80 px au plus. Le doigt, plus large, a ×1,5.
    const ech = actif ? curseur.ech : 1;
    const rayon = actif ? (40 + curseur.vit * 1.3) * ech : 0;
    const force = actif ? 0.4 + curseur.vit * 0.055 : 0;   // un coup de souris lance les grains bien plus fort
    // La physique CHAOS est propre à chaque grain (g.ch) : seuls les grains touchés par le curseur après l'activation du bouton
    // la reçoivent ; les autres gardent la physique normale, donc leur inertie acquise n'est pas modifiée par l'activation.
    const frottementNormal = Math.pow(FROTTEMENT, dt), frottementChaos = Math.pow(FROTTEMENT_JEU, dt);
    const agitNormale = AGITATION, agitChaos = AGITATION * AGITATION_JEU;
    const vMaxNormal = 20 * echelle, vMaxChaos = VMAX_JEU * echelle;
    let vMaxVu = 0;
    const freinRapide = Math.pow(FROTTEMENT_RAPIDE, dt);
    const lueur = Math.pow(PERSISTANCE_LUEUR, dt);
    for (let i = grains.length - 1; i >= 0; i--) {
      const g = grains[i];
      if (!jeuOn) g.ch = false;   // CHAOS coupé (ou fin du mode jeu) : tous les grains reviennent à la physique normale
      const ch = g.ch === true;
      const frottement = ch ? frottementChaos : frottementNormal;
      const agit = ch ? agitChaos : agitNormale;
      const rebond = ch ? REBOND_JEU : REBOND;
      const vMax = ch ? vMaxChaos : vMaxNormal;
      g.a += (g.vivant ? 0.02 : -0.03) * dt;
      if (g.vivant && g.a > g.amax) g.a = g.amax;
      if (!g.vivant && g.a <= 0) { grains.splice(i, 1); continue; }
      // agitation aléatoire (mouvement brownien) + lente dérive
      g.vx = g.vx * frottement + (Math.random() - 0.5) * agit * echelle * g.ag * dt;
      g.vy = g.vy * frottement + (Math.random() - 0.5) * agit * echelle * g.ag * dt + g.grav * echelle * dt;
      g.lum *= lueur;
      if (g.x !== g.x || g.y !== g.y || g.vx !== g.vx || g.vy !== g.vy) {   // grain devenu NaN : il repart au hasard
        g.x = Math.random() * larg; g.y = Math.random() * haut; g.vx = g.vy = 0;
      }
      if (actif) {
        const ox = g.x - curseur.x, oy = g.y - curseur.y, d2 = ox * ox + oy * oy;
        if (d2 < rayon * rayon && d2 > 1) {
          const d = Math.sqrt(d2), p = 1 - d / rayon, f = p * p * force * dt;
          g.vx += ox / d * f + curseur.vx * p * 0.22 * dt;   // repoussé, et fortement entraîné dans le sillage du geste
          g.vy += oy / d * f + curseur.vy * p * 0.22 * dt;
          if (jeuOn) {
            g.ch = true;   // touché après l'activation : ce grain passe en physique CHAOS
            // coup de souris : la vitesse du grain est multipliée, de façon exponentielle tant que le curseur le touche
            const k = Math.exp(COUP * curseur.vit * p * dt);
            g.vx *= k; g.vy *= k;
          }
          if (p > g.lum) g.lum = p;
        }
      }
      const v = Math.hypot(g.vx, g.vy);
      const vMaxG = g.ch === true ? vMaxChaos : vMax;
      if (v > vMaxG) { g.vx *= vMaxG / v; g.vy *= vMaxG / v; }
      else if (g.ch !== true && v > 7 * echelle) { g.vx *= freinRapide; g.vy *= freinRapide; }
      if (v > vMaxVu) vMaxVu = v;
      if (g.ch === true && v > 4 * echelle) { const lv = Math.min(0.8, v / (20 * echelle)); if (lv > g.lum) g.lum = lv; }   // un grain rapide brille
      g.x += (g.vx + g.dx * echelle) * dt;
      g.y += (g.vy + g.dy * echelle) * dt;
      // Rebond sur les bords : la vitesse ET la dérive changent de sens, sinon le grain resterait collé au mur.
      const m = g.r;
      if (g.x < m) { g.x = m; g.vx = Math.abs(g.vx) * rebond; g.dx = Math.abs(g.dx); if (g.lum < 0.3) g.lum = 0.3; }
      else if (g.x > larg - m) { g.x = larg - m; g.vx = -Math.abs(g.vx) * rebond; g.dx = -Math.abs(g.dx); if (g.lum < 0.3) g.lum = 0.3; }
      if (g.y < m) { g.y = m; g.vy = Math.abs(g.vy) * rebond; g.dy = Math.abs(g.dy); if (g.lum < 0.3) g.lum = 0.3; }
      else if (g.y > haut - m) {
        g.y = haut - m;
        if (!g.vivant) g.vy = 0;                                         // déjà en train de s'effacer au sol
        else if (g.vy >= 0 && g.vy < 0.7 * echelle) { g.vivant = false; vivants--; g.vy = 0; g.vx *= 0.3; }   // se dépose doucement
        else { g.vy = -Math.abs(g.vy) * rebond; g.dy = -Math.abs(g.dy); if (g.lum < 0.3) g.lum = 0.3; }   // arrivé vite (geste) : rebondit
      }
    }
    vitMaxVue = vMaxVu;
    collisions();
  }

  // Téléphone, hors mode jeu : c'était l'animation la plus lourde de l'introduction (simulation des chocs + des centaines
  // de grains redessinés en plein écran, ~25 % du processeur au repos sur un téléphone moyen), et l'accueil saccadait.
  // On y dessine 30 images/s au lieu de 60 (des grains qui dérivent lentement : la différence ne se voit pas), en un
  // seul pas de simulation par image. Le mode jeu (où l'on touche les grains) garde 60 images/s. Pendant un cran, sur
  // tous les appareils, rien n'est dessiné (la page bouge : les grains restent figés le temps de la transition, ~0,5 s).
  const tactileAccueil = !!(window.matchMedia && window.matchMedia("(pointer: coarse)").matches);
  function boucle(temps) {
    image = 0;
    if (!tourne) return;
    if (!hero.classList.contains("jeu")) {
      // figée pendant un cran (~0,5 s), sur tous les appareils : la transition passe avant
      if (window.__cranAnime) { precedent = 0; image = requestAnimationFrame(boucle); return; }
      if (tactileAccueil && precedent && temps - precedent < 30) { image = requestAnimationFrame(boucle); return; }  // 30 images/s
    }
    if (precedent && temps <= precedent) { image = requestAnimationFrame(boucle); return; }   // même horodatage : rien à simuler
    const enStress = stress.etat === "marche";
    // en stress test, le temps simulé ne dépasse pas 1,5 image : sinon une machine qui rame simulerait plus de pas,
    // donc ramerait encore plus (spirale) au lieu de montrer son plafond
    const dt = precedent ? Math.min(enStress ? 1.5 : 3, (temps - precedent) / 16.667) : 1;
    if (precedent) fpsMoy += (Math.min(240, 1000 / (temps - precedent)) - fpsMoy) * 0.08;
    precedent = temps;
    if (enStress) pasStress(temps);
    else if (maxi.etat === "marche" && temps - stress.maj > 250) { stress.maj = temps; ecrireReglages(); }
    if (++compte % 20 === 1) lireCouleur();
    // au-delà de 1,5 image d'un coup, le temps est découpé en petits pas pour que les chocs restent justes
    // (téléphone hors jeu : pas de 2,5 images au plus).
    // en jeu, les grains rapides (jusqu'à 45 px/image) sautent par-dessus leurs voisins : plus de sous-pas, sauf si la machine peine
    const sousPas = jeuOn && grains.length < 3000 ? Math.min(4, Math.ceil(vitMaxVue * dt / 6)) : 1;
    const n = Math.max(sousPas, Math.ceil(dt / (tactileAccueil && !hero.classList.contains("jeu") ? 2.5 : 1.5)));
    const debutTravail = performance.now();
    for (let k = 0; k < n; k++) avancer(dt / n);
    dessiner();
    msJs += (performance.now() - debutTravail - msJs) * 0.1;
    image = requestAnimationFrame(boucle);
  }

  function actualiser() {
    const doitTourner = visible && !document.hidden && !reduit() && !animationsSuspendues;
    if (doitTourner && !tourne) {
      tourne = true;
      precedent = 0;
      image = requestAnimationFrame(boucle);
    } else if (!doitTourner && tourne) {
      tourne = false;
      if (image) cancelAnimationFrame(image);
      image = 0;
    }
  }

  // Sans animation (mouvement réduit), on pose simplement le bon nombre de grains.
  function poserSansAnimation() {
    grains = grains.filter(g => g.vivant);
    while (grains.length < cible) grains.push(nouveau(true));
    while (grains.length > cible) grains.pop();
    vivants = grains.length;
    lireCouleur();
    dessiner();
  }

  function mesurer() {
    const tactile = !!(window.matchMedia && window.matchMedia("(pointer: coarse)").matches);
    // téléphone : canvas moins lourd (1,25x : 30 % de pixels en moins qu'en 1,5x), les grains sont des points flous de toute façon
    const ratio = Math.min(window.devicePixelRatio || 1, tactile ? 1.25 : 2);
    const ancienneLarg = larg, ancienneHaut = haut;
    larg = hero.clientWidth;
    haut = hero.clientHeight;
    if (larg > 0 && haut > 0) echelle = Math.min(2.5, Math.max(0.55, Math.hypot(larg, haut) / ECRAN_REF));
    if (ancienneLarg > 0 && ancienneHaut > 0 && larg > 0 && haut > 0 && (larg !== ancienneLarg || haut !== ancienneHaut)) {
      // la fenêtre change de taille (téléphone : barre d'adresse, rotation) : les grains suivent, la répartition reste aléatoire et homogène
      const kx = larg / ancienneLarg, ky = haut / ancienneHaut;
      for (let i = 0; i < grains.length; i++) { grains[i].x *= kx; grains[i].y *= ky; }
    }
    else if ((ancienneLarg <= 0 || ancienneHaut <= 0) && larg > 0 && haut > 0) {
      // première mesure valide : on répartit tous les grains au hasard dans toute la fenêtre
      for (let i = 0; i < grains.length; i++) { grains[i].x = Math.random() * larg; grains[i].y = Math.random() * haut; }
    }
    canvas.width = Math.max(1, Math.round(larg * ratio));
    canvas.height = Math.max(1, Math.round(haut * ratio));
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ajusterCible();
    if (!tourne) poserSansAnimation();
  }

  // ---------- Réglages du mode jeu : nombre et vitesse des particules ----------
  // « − / + Particules » retire ou ajoute PAS_GRAINS grains (au moins MIN_GRAINS, au plus bonusMax() en plus, moins sur
  // téléphone pour rester fluide). Les grains ajoutés apparaissent en fondu, lancés dans tous les sens ; ceux qu'on
  // retire s'effacent. Le pas grandit avec le nombre (100, puis 500 dès 1 000, puis 1 000 dès 3 000). Sur PC, jusqu'à 6 000 grains
  // en plus ; le « stress test » (PC seulement) va bien plus loin et s'arrête seul quand la machine passe sous 24 images/s.
  // En quittant le jeu, tout revient à la normale.
  const pasDe = b => b < 1000 ? 100 : b < 3000 ? 500 : 1000;
  const MIN_GRAINS = 30;
  const tactile = () => !!(window.matchMedia && window.matchMedia("(pointer: coarse)").matches);
  function bonusMax() { return tactile() ? 600 : 6000; }
  function eteindre(n) {
    // d'abord les grains ajoutés, puis n'importe lesquels
    for (const prioritaire of [true, false]) {
      for (let i = 0; i < grains.length && n > 0; i++) {
        const g = grains[i];
        if (g.vivant && (!prioritaire || g.bonus)) { g.vivant = false; vivants--; n--; }
      }
    }
  }
  function changerNombre(sens) {
    const sansBonus = cible - bonus;
    const voulu = Math.max(MIN_GRAINS - sansBonus, Math.min(bonusMax(), bonus + sens * pasDe(sens > 0 ? bonus : bonus - 1)));
    const delta = voulu - bonus;
    if (!delta) return;
    bonus = voulu;
    ajusterCible();
    if (delta < 0) { eteindre(Math.max(0, vivants - cible)); return; }
    for (let k = 0; k < delta; k++) {
      const g = nouveau();
      const angle = Math.random() * 6.2832, elan = (0.5 + Math.random() * 2) * echelle;
      g.vx = Math.cos(angle) * elan;
      g.vy = Math.sin(angle) * elan;
      g.lum = 0.8;          // ils arrivent en brillant
      g.bonus = true;
      grains.push(g);
      vivants++;
    }
  }
  // ---- Stress test : le nombre de grains grimpe d'environ 0,4 % par image (×1,3 par seconde) jusqu'à ce que la machine passe sous SEUIL_FPS
  // images/s de façon durable (ou sous 9 images/s : arrêt immédiat, pour ne pas figer le navigateur). Les grains ajoutés
  // sont retirés à la fin, et le plafond mesuré est affiché sur le bouton.
  // ---- « Tous les cœurs » : la page seule n'occupe qu'un cœur du processeur (JavaScript est mono-fil). Ce bouton lance un
  // calcul de chocs de particules dans autant de Web Workers (un par cœur moins un), sans dessin, pendant 30 s au plus : le
  // processeur est alors vraiment chargé. Le code des workers est local (Blob), il n'accède ni au réseau ni à la page.
  const maxi = { etat: "repos", armeJusque: 0, workers: [], url: "", minuteur: 0, debut: 0 };
  const CODE_CALCUL = `
    const N = 5000, L = 1000, H = 700, C = 16, NX = Math.ceil(L / C), NY = Math.ceil(H / C);
    const x = new Float32Array(N), y = new Float32Array(N), vx = new Float32Array(N), vy = new Float32Array(N);
    for (let i = 0; i < N; i++) { x[i] = Math.random() * L; y[i] = Math.random() * H; vx[i] = (Math.random() - .5) * 6; vy[i] = (Math.random() - .5) * 6; }
    const tete = new Int32Array(NX * NY), suite = new Int32Array(N);
    let pas = 0, dernier = performance.now();
    for (;;) {
      tete.fill(-1);
      for (let i = 0; i < N; i++) {
        x[i] += vx[i]; y[i] += vy[i];
        if (x[i] < 0 || x[i] > L) { vx[i] = -vx[i]; x[i] = Math.min(L, Math.max(0, x[i])); }
        if (y[i] < 0 || y[i] > H) { vy[i] = -vy[i]; y[i] = Math.min(H, Math.max(0, y[i])); }
        const c = Math.min(NX - 1, x[i] / C | 0) + Math.min(NY - 1, y[i] / C | 0) * NX;
        suite[i] = tete[c]; tete[c] = i;
      }
      for (let i = 0; i < N; i++) {
        const cx = Math.min(NX - 1, x[i] / C | 0), cy = Math.min(NY - 1, y[i] / C | 0);
        for (let gy = Math.max(0, cy - 1); gy <= Math.min(NY - 1, cy + 1); gy++)
          for (let gx = Math.max(0, cx - 1); gx <= Math.min(NX - 1, cx + 1); gx++)
            for (let j = tete[gx + gy * NX]; j >= 0; j = suite[j]) {
              if (j <= i) continue;
              const dx = x[j] - x[i], dy = y[j] - y[i], d2 = dx * dx + dy * dy;
              if (d2 > 0 && d2 < 25) { const d = Math.sqrt(d2), nx = dx / d, ny = dy / d, v = (vx[i] - vx[j]) * nx + (vy[i] - vy[j]) * ny;
                if (v > 0) { vx[i] -= v * nx; vy[i] -= v * ny; vx[j] += v * nx; vy[j] += v * ny; } }
            }
      }
      pas++;
      const t = performance.now();
      if (t - dernier > 1000) { postMessage(pas); pas = 0; dernier = t; }
    }`;
  function finMax() {
    clearTimeout(maxi.minuteur);
    maxi.workers.forEach(w => w.terminate());
    maxi.workers = [];
    if (maxi.url) { URL.revokeObjectURL(maxi.url); maxi.url = ""; }
    maxi.etat = "repos";
    ecrireReglages();
  }
  function demarrerMax() {
    if (tactile() || !window.Worker) { maxi.etat = "repos"; return; }
    const n = Math.max(1, Math.min(31, (navigator.hardwareConcurrency || 4) - 1));
    try {
      maxi.url = URL.createObjectURL(new Blob([CODE_CALCUL], { type: "text/javascript" }));
      for (let i = 0; i < n; i++) maxi.workers.push(new Worker(maxi.url));
    } catch (e) { finMax(); return; }
    maxi.etat = "marche"; maxi.debut = performance.now();
    maxi.minuteur = setTimeout(finMax, 30000);
  }
  let minuteurStress = 0;
  function pasStress(temps) {
    if (fpsMoy >= SEUIL_FPS) {
      stress.bas = 0;
      if (vivants > stress.meilleur) stress.meilleur = vivants;
      if (cible < PLAFOND_STRESS) { stress.n += Math.ceil(vivants * 0.004) + 3; ajusterCible(); }
      else finStress();
    } else if (++stress.bas > 120 || fpsMoy < 9) finStress();
    if (temps - stress.maj > 250) { stress.maj = temps; ecrireReglages(); }
  }
  function demarrerStress() {
    if (tactile()) return;
    clearTimeout(minuteurStress);
    stress.etat = "marche"; stress.n = 0; stress.meilleur = vivants; stress.bas = 0; stress.maj = 0;
    fpsMoy = 60;
    ecrireReglages();
  }
  function finStress() {
    const etait = stress.etat === "marche";
    clearTimeout(minuteurStress);
    stress.n = 0;
    stress.etat = etait && stress.meilleur > 0 ? "fini" : "repos";
    ajusterCible();
    eteindre(Math.max(0, vivants - cible));   // les grains du test s'effacent d'un coup
    ecrireReglages();
    if (stress.etat === "fini") minuteurStress = setTimeout(() => { if (stress.etat === "fini") { stress.etat = "repos"; ecrireReglages(); } }, 9000);
  }
  function reinitialiserJeu() {
    chaos = false;
    clearTimeout(minuteurStress);
    if (maxi.etat !== "repos") finMax();
    if (stress.etat !== "repos") { stress.etat = "repos"; stress.n = 0; ajusterCible(); eteindre(Math.max(0, vivants - cible)); }
    if (!bonus) return;
    bonus = 0;
    ajusterCible();
    eteindre(Math.max(0, vivants - cible));   // s'il en manque (bonus négatif), avancer() les fait renaître peu à peu
  }

  // Textes et états des boutons du mode jeu, selon les réglages et la langue.
  const ids = n => document.getElementById(n);
  const reglages = { nbMoins: ids("jeu-nb-moins"), nbPlus: ids("jeu-nb-plus"), nb: ids("jeu-nb-texte"), chaos: ids("jeu-chaos"), stress: ids("jeu-stress"), stressTexte: ids("jeu-stress-texte"), info: ids("jeu-stress-info"), max: ids("jeu-stress-max"), maxTexte: ids("jeu-stress-max-texte") };
  function ecrireReglages() {
    const r = reglages;
    if (r.nb) r.nb.textContent = trad("jeu.plus", { n: nb(cible, 0) });
    if (r.chaos) r.chaos.setAttribute("aria-pressed", String(chaos));
    if (r.max && r.maxTexte) {
      const e = maxi.etat;
      const texte = e === "arme" ? trad("jeu.max_confirme")
        : e === "marche" ? trad("jeu.max_marche", { n: nb(maxi.workers.length, 0), s: nb(Math.max(0, 30 - Math.round((performance.now() - maxi.debut) / 1000)), 0) })
        : trad("jeu.max");
      r.max.dataset.etat = e;
      r.max.setAttribute("aria-pressed", String(e === "marche"));
      r.max.setAttribute("aria-label", texte);
      if (r.maxTexte.textContent !== texte) r.maxTexte.textContent = texte;
    }
    if (r.stress && r.stressTexte) {
      const e = stress.etat;
      const texte = e === "arme" ? trad("jeu.stress_confirme")
        : e === "marche" ? trad("jeu.stress_marche", { n: nb(vivants, 0), fps: nb(Math.round(fpsMoy), 0) })
        : e === "fini" ? trad("jeu.stress_fin", { n: nb(stress.meilleur, 0) })
        : trad("jeu.stress");
      r.stress.dataset.etat = e;
      r.stress.setAttribute("aria-pressed", String(e === "marche"));
      r.stress.setAttribute("aria-label", texte);
      if (r.stressTexte.textContent !== texte) r.stressTexte.textContent = texte;
      // Charge estimée. Un navigateur n'a (volontairement) aucun accès à l'usage réel du processeur ou de la carte graphique :
      // on le déduit de ce qu'il laisse voir : temps de calcul de la page par image, reste du temps d'image (rendu, carte
      // graphique), mémoire JavaScript (Chrome seulement). Rien n'est envoyé nulle part, rien d'identifiant n'est lu.
      if (r.info) {
        r.info.hidden = !(e === "marche" || e === "fini" || maxi.etat === "marche");
        if (!r.info.hidden) {
          const image = 1000 / Math.max(1, fpsMoy), cpu = Math.min(100, 100 * msJs / image), rendu = Math.max(0, image - msJs);
          const m = performance && performance.memory ? performance.memory.usedJSHeapSize / 1048576 : null;
          const p = { cpu: nb(Math.round(cpu), 0), gpu: nb(Math.round(rendu * 10) / 10, 1), coeurs: nb(navigator.hardwareConcurrency || 0, 0) };
          r.info.textContent = m === null ? trad("jeu.stress_info_sansram", p) : trad("jeu.stress_info", Object.assign(p, { ram: nb(Math.round(m), 0) }));
          if (maxi.etat === "marche") {   // processus de calcul à 100 % + part de la page, sur l'ensemble des cœurs
            const coeurs = Math.max(1, navigator.hardwareConcurrency || 1);
            r.info.textContent = trad("jeu.max_info", { n: nb(maxi.workers.length, 0), cpu: nb(Math.round(Math.min(100, (maxi.workers.length + cpu / 100) / coeurs * 100)), 0), coeurs: nb(coeurs, 0) });
          }
        }
      }
    }
    if (r.nbPlus) { r.nbPlus.setAttribute("aria-label", trad("jeu.plus_aria")); r.nbPlus.disabled = bonus >= bonusMax(); }
    if (r.nbMoins) { r.nbMoins.setAttribute("aria-label", trad("jeu.moins_aria")); r.nbMoins.disabled = cible <= MIN_GRAINS; }
  }
  const boutonJeu = document.getElementById("jeu-poussiere");
  const texteJeu = document.getElementById("jeu-texte");
  function ecrireBoutonJeu(actif) {
    const libelle = trad(actif ? "jeu.stop" : "jeu.go");
    if (texteJeu) texteJeu.textContent = libelle;
    if (boutonJeu) boutonJeu.setAttribute("aria-label", libelle);
  }

  return {
    init() {
      mesurer();
      if ("ResizeObserver" in window) new ResizeObserver(mesurer).observe(hero);
      else window.addEventListener("resize", mesurer);
      if ("IntersectionObserver" in window) {
        new IntersectionObserver(e => { visible = e[0].isIntersecting; actualiser(); }).observe(hero);
      }
      document.addEventListener("visibilitychange", actualiser);
      relanceursAnimations.push(actualiser);
      const suivre = e => { pointeur = { x: e.clientX, y: e.clientY, ech: e.pointerType === "mouse" ? 1 : 1.5 }; };
      const oublier = () => { pointeur = null; curseur = null; };
      const surControle = e => !!(e.target.closest && e.target.closest("a, button"));
      hero.addEventListener("mousedown", e => {   // clic gauche, droit ou double clic : aucune sélection de texte
        if (surControle(e)) return;
        e.preventDefault();
        const sel = window.getSelection && window.getSelection();
        if (sel && sel.removeAllRanges) sel.removeAllRanges();
      });
      hero.addEventListener("selectstart", e => { if (!surControle(e)) e.preventDefault(); });
      hero.addEventListener("dragstart", e => e.preventDefault());
      hero.addEventListener("pointermove", suivre);
      hero.addEventListener("pointerdown", e => {
        if (surControle(e)) return;
        suivre(e);
        if (tourne) souffler(e.clientX, e.clientY, pointeur.ech);
      });
      hero.addEventListener("pointerleave", oublier);
      hero.addEventListener("pointercancel", oublier);
      hero.addEventListener("pointerup", e => { if (e.pointerType !== "mouse") oublier(); });

      // Mode jeu (tous les appareils) : plein écran, textes effacés, défilement figé. Le doigt ou la souris ne fait plus
      // que déplacer les grains. Le bouton le coupe ; il s'arrête aussi si le bandeau quitte l'écran, si l'onglet est masqué,
      // ou si l'on quitte le plein écran (Échap, geste du système). Si la page est déjà en plein écran (écran d'entrée),
      // on y reste en quittant le jeu. Sans plein écran possible (iPhone), le bandeau occupe déjà tout l'écran :
      // seules les barres de la page s'effacent.
      hero.addEventListener("horsjeu", () => jeu(false));
      const bouton = document.getElementById("jeu-poussiere");
      const racine = document.documentElement;
      let ouvertParJeu = false;   // le jeu a lui-même lancé le plein écran : il le referme en partant
      let vuPlein = false;        // le plein écran a bien été actif pendant le jeu
      const jeu = actif => {
        if (actif === hero.classList.contains("jeu")) return;
        hero.classList.toggle("jeu", actif);
        racine.classList.toggle("jeu-actif", actif);
        if (bouton) bouton.setAttribute("aria-pressed", String(actif));
        ecrireBoutonJeu(actif);
        if (actif) {
          // L'accueil passe en position fixe (CSS .hero.jeu) et la page est ramenée au début de sa scène : en sortant du
          // jeu, on le retrouve en entier, quel que soit l'endroit d'où l'on a lancé le jeu.
          recaler();
          ouvertParJeu = !elementPlein();
          vuPlein = !ouvertParJeu;
          if (ouvertParJeu) entrerPleinEcran();
        } else {
          if (ouvertParJeu) sortirPleinEcran();
          ouvertParJeu = false;
          vuPlein = false;
          oublier();
          reinitialiserJeu();
          // la sortie du plein écran change la hauteur de l'écran, donc la position de la scène : on s'y recale ensuite
          setTimeout(recaler, 250);
        }
        ecrireReglages();
      };
      const recaler = () => {
        try { window.scrollTo({ top: hautAccueil(), behavior: "instant" }); } catch (err) { window.scrollTo(0, hautAccueil()); }
      };
      const clic = (bouton, action) => { if (bouton) bouton.addEventListener("click", () => { action(); ecrireReglages(); }); };
      clic(reglages.nbMoins, () => changerNombre(-1));
      clic(reglages.nbPlus, () => changerNombre(1));
      clic(reglages.chaos, () => { chaos = !chaos; });
      clic(reglages.max, () => {
        if (tactile()) return;
        const t = performance.now();
        if (maxi.etat === "marche") finMax();
        else if (maxi.etat === "arme" && t < maxi.armeJusque) demarrerMax();
        else {
          clearTimeout(maxi.minuteur);
          maxi.etat = "arme"; maxi.armeJusque = t + 4000;
          maxi.minuteur = setTimeout(() => { if (maxi.etat === "arme") { maxi.etat = "repos"; ecrireReglages(); } }, 4000);
        }
      });
      clic(reglages.stress, () => {
        if (tactile()) return;
        const t = performance.now();
        if (stress.etat === "marche") finStress();
        else if (stress.etat === "arme" && t < stress.armeJusque) demarrerStress();
        else {   // première pression : confirmation demandée pendant 4 s
          clearTimeout(minuteurStress);
          stress.etat = "arme"; stress.armeJusque = t + 4000;
          minuteurStress = setTimeout(() => { if (stress.etat === "arme") { stress.etat = "repos"; ecrireReglages(); } }, 4000);
        }
      });
      if (bouton) {
        bouton.addEventListener("click", () => jeu(!hero.classList.contains("jeu")));
        const finPlein = () => {
          if (!hero.classList.contains("jeu")) return;
          if (elementPlein()) { vuPlein = true; recaler(); }   // l'écran a changé de hauteur : la page aussi
          else if (vuPlein) jeu(false);   // sortie du plein écran : fin du jeu
        };
        document.addEventListener("fullscreenchange", finPlein);
        document.addEventListener("webkitfullscreenchange", finPlein);
        document.addEventListener("keydown", e => { if (e.key === "Escape" && hero.classList.contains("jeu")) jeu(false); });
        document.addEventListener("visibilitychange", () => { if (document.hidden) jeu(false); });
        if ("IntersectionObserver" in window) {
          new IntersectionObserver(e => { if (!e[0].isIntersecting) jeu(false); }).observe(hero);
        }
      }
      actualiser();
    },
    majLangue() { ecrireBoutonJeu(hero.classList.contains("jeu")); ecrireReglages(); },
    // État de la simulation (vérifications et mise au point) : nombre de grains, vitesse maximale et moyenne (px/image), énergie cinétique
    stats() {
      let vmax = 0, somme = 0, energie = 0;
      for (const g of grains) { const v = Math.hypot(g.vx, g.vy); if (v > vmax) vmax = v; somme += v; energie += 0.5 * g.m * v * v; }
      return { grains: grains.length, vivants, vmax, vmoy: grains.length ? somme / grains.length : 0, energie, fps: fpsMoy, echelle, stress: stress.etat, meilleur: stress.meilleur, msJs };
    },
    // niveau : 0 (bon) à 3 (très élevé)
    regler(indice) {
      base = GRAINS[indice] || GRAINS[0];
      ajusterCible();
      if (cible < MIN_GRAINS) { bonus += MIN_GRAINS - cible; ajusterCible(); }
      if (!tourne) poserSansAnimation();
      ecrireReglages();
    },
  };
}

// Tampon qui tourne : le texte est écrit le long d'un cercle, étiré pour boucler exactement.
// Flèches « ↓ » qui montent et descendent (bouton flottant « Sauter l’introduction », « Voir les mesures », « Faites défiler »).
// Un caractère (« ↓ ») déplacé par CSS avançait par marches d'un pixel dans Firefox, qui cale les lettres sur la grille
// des pixels. La flèche est donc un tracé SVG, déplacé en bloc par transform avec une rotation infime (pas de calage au
// pixel). Courbe sinusoïdale : pas d'arrêt net en haut ni en bas.
// Réécrite après chaque changement de langue (« Voir les mesures ↓ » vient du dictionnaire).
function dessinerFleches() {
  // forme au repos dans une boîte 12 × 16 (≈ 1 em de haut) ; dy décale tout le tracé vers le bas
  const trace = dy => `M6 ${2 + dy}V${13 + dy}M2 ${9 + dy}L6 ${13 + dy}L10 ${9 + dy}`;
  // Pas de SMIL (animation du tracé) : il est recalculé et repeint par le fil principal à CHAQUE image, même hors de
  // l'écran, et la page entière était recalculée 60 fois par seconde en permanence (introduction saccadée, surtout au
  // téléphone et dans Firefox). La flèche est déplacée par une animation CSS de transform, que la carte graphique joue
  // seule (même mouvement : sinusoïdal, aller-retour).
  const fleche = flottante => {
    const classes = reduit() ? "fleche-svg" : "fleche-svg fleche-css" + (flottante ? " flottante" : "");
    return `<svg class="${classes}" viewBox="0 0 12 16" aria-hidden="true" focusable="false"><path d="${trace(0)}"></path></svg>`;
  };
  // mouvements (voir .fleche-css) : 0 → 5 px en 0,9 s
  const reglages = [[".ouv-fleche", false], [".descendre > span", false]];
  reglages.forEach(([selecteur, flottante]) => {
    document.querySelectorAll(selecteur).forEach(el => {
      if (el.querySelector(".fleche-svg")) return;
      el.innerHTML = fleche(flottante);
    });
  });
}

function initTampon() {
  const t = document.getElementById("tampon");
  if (!t) return;
  const circonference = 2 * Math.PI * 47;
  t.innerHTML =
    '<svg viewBox="0 0 120 120" focusable="false" aria-hidden="true">' +
    '<defs><path id="cercle-tampon" d="M13 60a47 47 0 1 1 94 0a47 47 0 1 1-94 0"></path></defs>' +
    '<text><textPath href="#cercle-tampon"></textPath></text>' +
    '</svg><span class="tampon-point"></span>';
  const chemin = t.querySelector("textPath");
  let texte = "";
  ajusterTampon = function () {
    try {
      chemin.removeAttribute("letter-spacing");
      const longueur = chemin.getComputedTextLength();
      if (!longueur) return;   // masqué (petit écran) : on recommencera à l'agrandissement
      chemin.setAttribute("letter-spacing", ((circonference - longueur) / texte.length).toFixed(3));
    } catch (e) { /* le tampon reste simplement un peu moins précis */ }
  };
  // Le texte vient du dictionnaire (tampon.texte) : on le réécrit, puis on réétire les lettres, à chaque changement de langue.
  majTampon = function () {
    texte = trad("tampon.texte");
    chemin.textContent = texte;
    ajusterTampon();
  };
  majTampon();
}
