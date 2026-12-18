/* js/demarrage.js : Introduction vue, barre mobile, contrôles, Récap'air, version en ligne, demarrer().
   Script classique (pas un module) : il partage la portée globale avec les autres fichiers de js/, chargés dans l'ordre
   indiqué par les <script> de index.html. Ne pas changer cet ordre. */
// =====================================================================
// Introduction déjà vue (mémorisée) et barre collante du téléphone
// =====================================================================
// Dès que la barre des mesures est atteinte (en défilant ou avec « Sauter l’introduction »), l'introduction compte comme vue :
// aux visites suivantes, la page s'ouvre directement sur les mesures (classe intro-masquee posée dans <head>).
function initIntroVue() {
  const cible = document.getElementById("mesures");
  if (!cible || !("IntersectionObserver" in window)) return;
  const obs = new IntersectionObserver(([e]) => {
    if (!e.isIntersecting) return;
    try { localStorage.setItem("intro-vue", "1"); } catch (err) { /* stockage bloqué : l'introduction sera rejouée */ }
    obs.disconnect();
  });
  obs.observe(cible);
}

// « 00 » / « Introduction » du sommaire, introduction masquée : elle réapparaît et se rejoue depuis le début.
function revoirIntro() {
  document.documentElement.classList.remove("intro-masquee");
  // Mesures faites pendant que l'introduction était masquée (tailles nulles) : on les refait.
  securise(ajusterHero);
  securise(ajusterTampon);
  securise(placerCurseur);
  securise(majDefilement);
  securise(majEtoilesOuverture);
  try { window.scrollTo({ top: 0, behavior: "instant" }); } catch (err) { window.scrollTo(0, 0); }
  allumerIntro();
}

// La barre reste collée en haut, REPLIÉE par défaut : seule la languette (flèche) sous la barre reste visible. La languette
// la déplie à la main, sans avoir à remonter la page, et la replie de nouveau :
//   - « fermé »  : la barre reste rangée (état de départ), même en remontant, jusqu'à ce qu'on la déplie ;
//   - « ouvert » : elle reste dépliée, même en descendant ;
//   (au retour en haut de la page, elle redevient « fermé »)
//   - null (automatique) : plus utilisé par défaut ; elle se rangerait en descendant et reviendrait en remontant.
// Elle reste affichée tant qu'un de ses panneaux (durée personnalisée, export) est ouvert.
function initBarreMobile() {
  const barre = document.getElementById("mesures");
  if (!barre) return;
  const bouton = document.getElementById("barre-pliage");
  const panneaux = [document.getElementById("perso"), document.getElementById("export")].filter(Boolean);
  let yAvant = window.scrollY, rangee = false, rangeAuto = false, choix = "ferme", colle = false;
  // Met la classe de la barre en accord avec l'état voulu (une barre qui n'est pas encore collée n'est jamais rangée : elle
  // est à sa place dans la page, la ranger la ferait déborder sur l'en-tête).
  const appliquer = () => {
    const r = colle && (choix === "ferme" || (choix === null && rangeAuto));
    if (r !== rangee) { rangee = r; barre.classList.toggle("barre-rangee", r); }
    barre.classList.toggle("barre-collee", colle);
    if (bouton) {
      const texte = trad(r ? "barre.deplier" : "barre.replier");
      bouton.setAttribute("aria-expanded", String(!r));
      bouton.setAttribute("aria-label", texte);
      bouton.title = texte;
    }
  };
  // « La barre est épinglée en haut » : avant, getBoundingClientRect() à chaque événement de défilement, juste après les
  // écritures des scènes de l'introduction, ce qui forçait le navigateur à recalculer la mise en page en plein défilement
  // (jusqu'à ~2 ms par image au téléphone, autant que tout le calcul des scènes). Un repère invisible de 1 px posé juste
  // avant la barre (là où elle serait sans « sticky ») est suivi par un IntersectionObserver : la barre est épinglée dès
  // que ce repère passe au-dessus des 8 premiers pixels de l'écran. Plus aucune lecture pendant le défilement.
  if ("IntersectionObserver" in window) {
    const repere = document.createElement("div");
    repere.setAttribute("aria-hidden", "true");
    repere.style.cssText = "height:1px;margin:0 0 -1px;padding:0;pointer-events:none;visibility:hidden";
    barre.before(repere);
    new IntersectionObserver(([e]) => { colle = !e.isIntersecting && e.boundingClientRect.top < 8; appliquer(); }, { rootMargin: "-8px 0px 0px 0px" }).observe(repere);
  }
  window.addEventListener("scroll", () => {
    const y = window.scrollY, dy = y - yAvant;
    if (y <= 40 && choix !== "ferme") { choix = "ferme"; rangeAuto = false; appliquer(); }   // retour en haut : la barre redevient repliée
    if (Math.abs(dy) < 8) return;          // petits tremblements du doigt : ignorés
    yAvant = y;
    if (!("IntersectionObserver" in window)) colle = barre.getBoundingClientRect().bottom <= barre.offsetHeight + 8;
    rangeAuto = dy > 0 && !panneaux.some(p => !p.hidden) && y > 40;
    appliquer();
  }, { passive: true });
  if (bouton) bouton.addEventListener("click", () => {
    choix = rangee ? "ouvert" : "ferme";
    if (choix === "ouvert") rangeAuto = false;
    appliquer();
  });
  const montrer = () => { choix = "ouvert"; rangeAuto = false; appliquer(); };
  barre.addEventListener("focusin", e => { if (e.target !== bouton) montrer(); });   // navigation au clavier : la barre se déplie
  // (plus de dépliage en approchant la souris du haut de la fenêtre : la barre est repliée par défaut, la languette suffit)
  appliquer();
}

function initControles() {
  document.querySelectorAll('.periode[data-periode^="-"]').forEach(bouton => {
    bouton.addEventListener("click", () => {
      fermerPerso(false);
      choisirPeriode(bouton.dataset.periode);
    });
  });
  initPerso();
  securise(initExport);
  document.getElementById("afficher-seuils").addEventListener("change", afficherTout);
  // Menu « Pas » : les moyennes sont recalculées à partir des mesures déjà reçues, sans nouvelle requête.
  const menuPas = document.getElementById("pas");
  majMenuPas();
  if (menuPas) menuPas.addEventListener("change", () => {
    pasChoisi = menuPas.value;
    ecrireMemoire("pas-graphes", pasChoisi);
    animerProchain = true;
    // pas plus fin que les mesures déjà reçues (1 min sur 7 jours : le serveur n'envoyait que des moyennes de 5 min) :
    // nouvelle requête ; sinon les moyennes sont simplement recalculées
    const ms = f => (f ? enMs(f) : 0);   // "" : points bruts, les plus fins
    if (pointsBruts && pointsBruts.periode === periodeActuelle && ms(pointsBruts.freq) > ms(freqVoulue(periodeActuelle))) {
      majEtat("etat", () => trad("etat.chargement"));
      rafraichir();
    } else afficherTout();
  });
}

function demarrer() {
  securise(restaurerPeriode);   // avant tout : textes, menu « Pas » et première requête suivent la période retrouvée
  securise(reglerChart);
  // Textes écrits par le script : première écriture (le HTML contient encore le français de secours).
  securise(() => { ecrireStatut(); ecrireEtat(); majPerso(); ecrireAide(); majTextesFixes(); });
  // Les apparitions au défilement d'abord : si autre chose échoue, le contenu reste visible.
  securise(initStoryScrolling);
  securise(actualiserChapitres);
  securise(initRevelations);
  securise(remplirSeuils);
  securise(initControles);
  securise(placerCurseur);
  requestAnimationFrame(() => {
    const curseur = document.getElementById("curseur");
    if (curseur) curseur.classList.add("pret");   // le curseur ne glisse qu'après sa mise en place
  });
  securise(initTampon);
  securise(() => initZoomGraphe("graphe-air"));
  securise(initStationRef);
  securise(dessinerFleches);
  securise(pauseHorsEcran);
  securise(initFigureParticules);
  securise(initEtoilesOuverture);
  securise(initBoutonAnimations);
  securise(initLogosLed);   // avant initPleinEcran : le logo de l'introduction doit exister quand l'écran d'entrée se ferme
  securise(initPleinEcran);
  securise(initAllerMesures);
  securise(initChiffresReel);
  securise(initIntroVue);
  securise(initMarquePage);
  securise(initGrapheLarge);
  securise(initBarreMobile);
  securise(initVersion);
  securise(initRecap);
  securise(ajusterHero);   // avant même les données : le bandeau tient dans l'écran dès l'arrivée
  securise(() => {   // « Haut de page » : remonte à l'écran d'accueil (le verdict « L'air est… »), pas tout en haut (00).
    // Le bandeau est épinglé (sticky) dans sa piste : on vise le haut de la piste, comme le repère 01 du sommaire.
    const haut = document.querySelector(".haut");
    if (haut) haut.addEventListener("click", e => {
      e.preventDefault();
      window.scrollTo({ top: hautAccueil(), behavior: reduit() ? "auto" : "smooth" });
    });
  });
  securise(() => { nuage = creerNuage(); if (nuage) nuage.init(); });
  securise(() => { if (nuage) nuage.majLangue(); });

  // Après le chargement des polices, tout ce qui a été mesuré est recalculé.
  // "loadingdone" couvre le cas où document.fonts.ready se résout avant que les polices soient demandées.
  const apresPolices = () => {
    securise(ajusterHero);
    securise(placerCurseur);
    securise(ajusterTampon);
    Object.keys(graphes).forEach(id => securise(() => graphes[id].update("none")));
  };
  if (document.fonts) {
    if (document.fonts.ready) document.fonts.ready.then(apresPolices);
    if (document.fonts.addEventListener) document.fonts.addEventListener("loadingdone", apresPolices);
  }

  let minuterie = 0;
  let etroitAvant = window.innerWidth < 560;
  let largeurAvant = window.innerWidth;
  window.addEventListener("resize", () => {
    clearTimeout(minuterie);
    minuterie = setTimeout(() => {
      // La barre d'adresse d'un téléphone change seulement la hauteur : rien de tout cela ne dépend de la hauteur.
      if (window.innerWidth === largeurAvant) return;
      largeurAvant = window.innerWidth;
      securise(ajusterHero);
      securise(placerCurseur);
      securise(ajusterTampon);
      // passage portrait <-> paysage : les graphes se redessinent avec la bonne densité d'étiquettes
      const etroit = window.innerWidth < 560;
      if (etroit !== etroitAvant) { etroitAvant = etroit; securise(reglerChart); securise(afficherTout); }
    }, 120);
  });

  // Au retour sur l'onglet, on rafraîchit tout de suite si les données sont trop anciennes.
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && Date.now() - derniereMaj > RAFRAICHISSEMENT_MS) rafraichir();
  });

  // Changement de langue (boutons FR / EN / 日本語). Le HTML est déjà traduit par I18N (data-i18n…) ;
  // ici on réécrit tout ce que le script a lui-même produit : textes mémorisés, tableaux, cartes, graphes, sommaire.
  I18N.surChangement(() => {
    securise(majTextesFixes);
    securise(remplirSeuils);
    securise(majPerso);
    securise(ecrireAide);
    securise(ecrireAideExport);
    securise(majCalendrierLangue);
    securise(majMenuPas);
    securise(majPleinLangue);
    securise(ecrireVersion);
    securise(() => { if (nuage) nuage.majLangue(); });
    securise(majTampon);
    securise(dessinerFleches);
    securise(ecrireEvolutionCorrection);
    securise(majManifeste);
    securise(ecrireStatut);
    securise(ecrireEtat);
    securise(ecrireTextesBandeau);
    securise(ecrireEtatRef);
    sommaire.signature = "";               // les titres des chapitres ont changé : le sommaire est reconstruit
    if (cache) securise(afficherTout);     // cartes, graphes (dates, noms), tableau, verdict, messages
    securise(actualiserChapitres);
    securise(placerCurseur);               // les libellés des boutons de période n'ont plus la même largeur
    securise(ajusterHero);
    securise(ajusterTampon);
  });

  rafraichir();
  setInterval(rafraichir, RAFRAICHISSEMENT_MS);
  setInterval(majTempsRelatif, 30000);
}

// ---------- Récap'air : bilan de l'année ou des 7 derniers jours, en story plein écran ----------
// js/recap.js et js/recap.css ne sont chargés qu'au premier clic sur un bouton [data-recap] (ou à l'arrivée sur la page
// avec #recap / #recap-semaine dans l'adresse) : la page principale ne s'alourdit pas. Survol ou toucher du bouton :
// préchargement, pour que la story s'ouvre sans attendre.
const VERSION_RECAP = "20261214a";
let promesseRecap = null;
function chargerRecap() {
  if (!promesseRecap) {
    const charger = (balise, attrs) => new Promise((ok, ko) => {
      const e = document.createElement(balise);
      Object.assign(e, attrs);
      e.onload = ok;
      e.onerror = () => ko(new Error("Récap'air : " + (attrs.src || attrs.href) + " introuvable"));
      (balise === "link" ? document.head : document.body).append(e);
    });
    promesseRecap = Promise.all([
      charger("link", { rel: "stylesheet", href: "js/recap.css?v=" + VERSION_RECAP }),
      charger("script", { src: "js/recap.js?v=" + VERSION_RECAP }),
    ]).then(() => {
      if (!window.Recap) throw new Error("Récap'air : js/recap.js n'a pas démarré");
      return window.Recap;
    });
    promesseRecap.catch(e => { console.error(e); promesseRecap = null; });
  }
  return promesseRecap;
}
function ouvrirRecap(type, bouton) {
  // retour visuel immédiat pendant le chargement du module (réseau lent du téléphone) : l'étoile tourne plus vite
  if (bouton) bouton.setAttribute("aria-busy", "true");
  const fin = () => { if (bouton) bouton.removeAttribute("aria-busy"); };
  chargerRecap().then(R => { fin(); R.ouvrir({ type }); }).catch(fin);
}
function initRecap() {
  const boutons = document.querySelectorAll("[data-recap]");
  const ecrire = () => {
    const annee = new Date().getFullYear();
    document.querySelectorAll("[data-recap-texte]").forEach(e => {
      e.textContent = trad("recap.bouton", { annee });
    });
  };
  ecrire();
  I18N.surChangement(ecrire);
  boutons.forEach(b => {
    b.addEventListener("click", () => ouvrirRecap(b.dataset.recap, b));
    ["pointerenter", "focus", "touchstart"].forEach(t => b.addEventListener(t, () => { chargerRecap().catch(() => {}); }, { once: true, passive: true }));
  });
  const lien = /^#recap(?:-(semaine|station))?$/.exec(location.hash);
  if (lien) ouvrirRecap(lien[1] || "annee");
}

// ---------- Version mise en ligne (pied de page) ----------
// version.json est généré à chaque publication (workflow pages.yml) : il contient le commit réellement servi par
// GitHub Pages. On le compare au dernier commit de GitHub : s'ils diffèrent, la mise en ligne est encore en cours.
const DEPOT_GITHUB = "Astraor/0Capteur_Interne_Qualite_Air";
const versionSite = { sha: "", date: "", attente: "", chargee: "", etat: "", releve: 0 };
function ecrireVersion() {
  const p = document.getElementById("pied-version");
  if (!p) return;
  if (!versionSite.sha) { p.hidden = true; return; }
  const court = versionSite.sha.slice(0, 7);
  let quand = "";
  const t = Date.parse(versionSite.date);
  if (!isNaN(t)) {
    try { quand = new Date(t).toLocaleString(I18N.locale(), { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }); }
    catch (e) { quand = versionSite.date; }
  }
  p.textContent = "";
  const lien = document.createElement("a");
  lien.href = "https://github.com/" + DEPOT_GITHUB + "/commit/" + versionSite.sha;
  lien.target = "_blank"; lien.rel = "noopener";
  lien.textContent = court;
  lien.style.fontFamily = "var(--mono)";
  p.append(trad("pied.version") + " ", lien);
  if (quand) p.append(" · " + quand);
  if (versionSite.etat === "pied.version_nouvelle") p.append(" · " + trad(versionSite.etat));
  if (versionSite.releve) {
    const age = document.createElement("span");
    age.id = "pied-version-age";
    p.append(" · ", age);
    ecrireAgeVersion();
  }
  if (versionSite.attente) p.append(" · " + trad("pied.version_attente", { sha: versionSite.attente.slice(0, 7) }));
  p.hidden = false;
}
// Bouton d'actualisation du pied de page : relit seulement version.json (sans cache) et met à jour le numéro affiché.
// Aucun rechargement de la page ni des données ; si le site publié est plus récent que celui chargé, le texte l'indique.
// « actualisé il y a … » : compte la dernière lecture de version.json, manuelle (flèche) ou automatique (toutes les 5 min).
function ecrireAgeVersion() {
  const el = document.getElementById("pied-version-age");
  if (!el || !versionSite.releve) return;
  const s = Math.max(0, Math.round((Date.now() - versionSite.releve) / 1000));
  const [n, unite] = s < 60 ? [s, "second"] : s < 3600 ? [Math.floor(s / 60), "minute"] : [Math.floor(s / 3600), "hour"];
  let txt;
  try { txt = new Intl.RelativeTimeFormat(I18N.locale(), { numeric: "always" }).format(-n, unite); }
  catch (e) { txt = n + " " + unite; }
  el.textContent = trad("pied.version_actualise") + " " + txt;
}
setInterval(ecrireAgeVersion, 5000);
// Relecture automatique de version.json : même effet que la flèche, sans animation, tant que la page est visible.
async function relireVersionAuto() {
  if (document.hidden || versionEnCours || !versionSite.sha) return;
  try {
    const r = await fetch("version.json?t=" + Date.now(), { cache: "no-store" });
    const j = r.ok ? await r.json() : null;
    if (j && typeof j.sha === "string" && /^[0-9a-f]{7,40}$/.test(j.sha)) appliquerVersion(j);
  } catch (e) { /* hors ligne */ }
}
setInterval(relireVersionAuto, 300000);
function appliquerVersion(j) {
  versionSite.sha = j.sha; versionSite.date = j.date || "";
  if (!versionSite.chargee) versionSite.chargee = j.sha;
  versionSite.etat = j.sha === versionSite.chargee ? "" : "pied.version_nouvelle";
  if (j.sha === versionSite.chargee && versionSite.attente && versionSite.attente.startsWith(j.sha.slice(0, 7))) versionSite.attente = "";
  versionSite.releve = Date.now();
  ecrireVersion();
}
let versionEnCours = false;
async function actualiserVersion(bouton) {
  if (versionEnCours) return;
  versionEnCours = true;
  bouton.classList.add("tourne");
  const debut = Date.now();
  try {
    const r = await fetch("version.json?t=" + Date.now(), { cache: "no-store" });
    const j = r.ok ? await r.json() : null;
    if (j && typeof j.sha === "string" && /^[0-9a-f]{7,40}$/.test(j.sha)) {
      appliquerVersion(j);
    }
  } catch (e) { /* hors ligne : on garde l'affichage actuel */ }
  setTimeout(() => { bouton.classList.remove("tourne"); versionEnCours = false; }, Math.max(0, 600 - (Date.now() - debut)));
}
document.addEventListener("click", e => {
  const b = e.target && e.target.closest && e.target.closest("#pied-actualiser");
  if (b) actualiserVersion(b);
});
// Résolue quand le pied de page entre dans l'écran (tout de suite si le navigateur ne sait pas l'observer).
function piedVisible() {
  const pied = document.querySelector("footer");
  if (!pied || !("IntersectionObserver" in window)) return Promise.resolve();
  return new Promise(ok => {
    const obs = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) { obs.disconnect(); ok(); } }, { rootMargin: "200px" });
    obs.observe(pied);
  });
}
async function initVersion() {
  try {
    const r = await fetch("version.json?t=" + Date.now(), { cache: "no-store" });
    if (!r.ok) return;
    const j = await r.json();
    if (!j || typeof j.sha !== "string" || !/^[0-9a-f]{7,40}$/.test(j.sha)) return;
    versionSite.sha = j.sha; versionSite.date = j.date || ""; versionSite.chargee = j.sha; versionSite.releve = Date.now();
    ecrireVersion();
  } catch (e) { return; }
  // Dernier commit de GitHub : différent de celui qui est servi = mise en ligne en cours.
  // Cette requête part chez GitHub (l'adresse IP du visiteur lui est donc transmise) : elle n'est faite que lorsque le pied de
  // page, seul endroit où la version s'affiche, arrive à l'écran, et une seule fois. Rien ne change pour qui le lit.
  await piedVisible();
  try {
    const r = await fetch("https://api.github.com/repos/" + DEPOT_GITHUB + "/commits?per_page=10");
    if (!r.ok) return;
    const liste = await r.json();
    const dernier = (Array.isArray(liste) ? liste : []).find(c => c && c.commit && !/^version\s*:/i.test(c.commit.message || ""));
    if (dernier && dernier.sha && !dernier.sha.startsWith(versionSite.sha.slice(0, 7))) { versionSite.attente = dernier.sha; ecrireVersion(); }
  } catch (e) { /* hors ligne ou limite de l'API atteinte : on garde la version affichée */ }
}

// Chart.js arrive peut-être après les mesures : dans ce cas, les graphes se dessinent à son arrivée.
window.__chartPret = function () {
  securise(reglerChart);
  if (cache) { animerProchain = true; securise(afficherTout); }
  fermerChargement();
};

demarrer();
