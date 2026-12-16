/* js/mise-a-jour.js : 7) Mise à jour et événements.
   Script classique (pas un module) : il partage la portée globale avec les autres fichiers de js/, chargés dans l'ordre
   indiqué par les <script> de index.html. Ne pas changer cet ordre. */
// =====================================================================
// 7) MISE À JOUR ET ÉVÉNEMENTS
// =====================================================================
async function rafraichir() {
  const numero = ++numeroRequete;
  const periode = periodeActuelle;
  try {
    chargerCalibrage();   // calibration.json relu toutes les 6 h au plus (sans attendre : il n'arrête pas l'affichage)
    const points = await chargerPoints(periode);
    if (numero !== numeroRequete) return;   // une demande plus récente a pris le relais
    derniereMaj = Date.now();
    majPiedMaj();

    const resultat = points.length === 0 ? null : lirePoints(points, periode, Date.now(), pointsBruts ? pointsBruts.freq : "");
    if (!resultat) {
      viderTout();
      document.getElementById("squelette").hidden = true;
      finChargement();
      definirStatut("erreur", () => trad("statut.vide"));
      afficherVerdictVide();
      majEtat("etat erreur", () => trad("etat.aucune_mesure"));
      return;
    }
    cache = { periode, freq: pointsBruts ? pointsBruts.freq : "", nbPoints: points.length, lus: resultat.lus, stats: statistiques(resultat.lus, "vc"), rejouees: resultat.rejouees, sansAge: resultat.sansAge };
    afficherTout();
  } catch (erreur) {
    if (numero !== numeroRequete) return;
    tDerniere = 0;   // le minuteur des « il y a X min » ne doit pas écraser ce message d'erreur
    definirStatut("erreur", () => trad("statut.indispo"));
    majEtat("etat erreur", () => trad("etat.erreur", { message: texteErreur(erreur) }));
    finChargement();
    if (!cache) {
      document.getElementById("squelette").hidden = true;
      sectionsDonnees().forEach(s => { s.hidden = true; });
      afficherVerdictVide();
      actualiserChapitres();
    }
  }
}

// Le bandeau et la figure des tailles de particules ont des animations en boucle : hors écran, on les met en pause.
function pauseHorsEcran() {
  if (!("IntersectionObserver" in window)) return;
  const observateur = new IntersectionObserver(entrees => {
    entrees.forEach(en => en.target.classList.toggle("en-pause", !en.isIntersecting));
  });
  [document.getElementById("hero"), document.querySelector(".tailles")].forEach(e => { if (e) observateur.observe(e); });
}

// Applique une période (clé de l'API : "-6h", "-90m"…). Si aucun bouton ne lui correspond, c'est une durée personnalisée.
function choisirPeriode(cle) {
  if (cle !== periodeActuelle) Object.keys(zooms).forEach(id => { delete zooms[id]; });   // nouvelle période : vue entière
  animerProchain = (cle !== periodeActuelle);
  periodeActuelle = cle;
  ecrireMemoire("periode", cle);   // retrouvée à la prochaine visite
  marquerPeriode();
  majPerso();
  majMenuPas();
  placerCurseur();
  majEtat("etat", () => trad("etat.chargement"));
  rafraichir();
}

// Boutons de période : celui de la période en cours est enfoncé (« Sur mesure » pour une durée personnalisée).
function marquerPeriode() {
  const bouton = document.querySelector('.periode[data-periode="' + periodeActuelle + '"]');
  const perso = document.getElementById("bouton-perso");
  document.querySelectorAll(".periode").forEach(b => {
    const actif = bouton ? (b === bouton) : (b === perso);
    b.classList.toggle("actif", actif);
    b.setAttribute("aria-pressed", String(actif));
  });
}

// Dernière période choisie (visite précédente) : reprise si elle reste dans les bornes acceptées par le serveur
// (une plage de dates « jusqu'à aujourd'hui » qui dépasse désormais 31 jours n'est pas reprise).
function restaurerPeriode() {
  const cle = lireMemoire("periode");
  if (typeof cle !== "string") return;
  const plage = lirePlage(cle);
  if (plage ? !plageValide(plage, Date.now()) : !periodeAcceptee(cle)) return;
  periodeActuelle = cle;
  marquerPeriode();
}
function periodeAcceptee(cle) {
  const duree = dureeDeCle(cle);
  return duree >= PERSO_MIN * 60000 && duree <= PERSO_MAX * 60000;
}

// Texte et nom accessible du bouton « Sur mesure » : la durée ou les dates choisies s'il y en a, sinon « Sur mesure ».
function majPerso() {
  const perso = document.getElementById("bouton-perso");
  if (!perso) return;
  const personnalisee = !document.querySelector('.periode[data-periode="' + periodeActuelle + '"]');
  const plage = personnalisee && lirePlage(periodeActuelle);
  const libelle = !personnalisee ? "" : plage ? libellePlage(periodeActuelle) : libelleCle(periodeActuelle);
  const long = plage ? libellePlage(periodeActuelle, "long") : libelle;
  document.getElementById("perso-texte").textContent = libelle || trad("perso.court");
  perso.classList.toggle("en-dates", !!plage);
  perso.setAttribute("aria-label", libelle ? trad("perso.aria_val", { v: long }) : trad("perso.aria"));
}

// Message d'aide (ou d'erreur) sous le panneau : on retient sa clé pour le réécrire si la langue change.
let aideCourante = { cle: "perso.aide", erreur: false };
function ecrireAide() {
  const aide = document.getElementById("perso-aide");
  if (!aide) return;
  aide.textContent = trad(aideCourante.cle, { n: JOURS_PLAGE_MAX });
  aide.classList.toggle("erreur", aideCourante.erreur);
}

function fermerPerso(rendreLeFocus) {
  const panneau = document.getElementById("perso");
  const bouton = document.getElementById("bouton-perso");
  if (!panneau || !bouton || panneau.hidden) return;
  panneau.hidden = true;
  bouton.setAttribute("aria-expanded", "false");
  if (rendreLeFocus) bouton.focus();
}

// Bouton « Sur mesure » : deux façons de choisir.
//   par défaut : un nombre + une unité (minutes, heures, jours), de 5 minutes à 31 jours, jusqu'à maintenant ;
//   bouton « Du … au … » enfoncé : une plage de dates (31 jours au plus). Raccourcis (Hier, Cette semaine…) ou calendrier : premier
//   clic = premier jour ; sans second clic, la plage va jusqu'à aujourd'hui (et suit les nouvelles mesures).
function initPerso() {
  const panneau = document.getElementById("perso");
  const bouton = document.getElementById("bouton-perso");
  if (!panneau || !bouton) return;
  const champN = document.getElementById("perso-n");
  const champU = document.getElementById("perso-u");
  const zoneDuree = document.getElementById("perso-duree");
  const zoneDates = document.getElementById("perso-dates");
  const modes = [...panneau.querySelectorAll(".perso-mode")];
  const puces = [...panneau.querySelectorAll(".perso-puce")];
  const message = (cle, erreur) => {
    aideCourante = { cle, erreur: !!erreur };
    ecrireAide();
  };
  const aideMode = () => (mode === "dates" ? "plage.aide" : "perso.aide");
  // puce allumée : celle dont la plage est exactement celle choisie dans le calendrier
  const majPuces = () => {
    const j = calendrier ? calendrier.jours() : null;
    const n = j && normaliserPlage(j.debut, j.dernier, Date.now());
    puces.forEach(p => {
      const r = raccourciPlage(p.dataset.raccourci, Date.now());
      p.setAttribute("aria-pressed", String(!!n && !!r && r.debut === n.debut && r.dernier === n.dernier));
    });
  };
  const calendrier = (zoneDates && typeof creerCalendrier === "function")
    ? creerCalendrier({ id: "perso-cal", ouvert: true, maxJours: JOURS_PLAGE_MAX, surChoix: () => { majPuces(); message("plage.aide", false); } })
    : null;
  let mode = "duree";
  let calendrierOuvert = false;
  message("perso.aide", false);

  function choisirMode(m, focus) {
    mode = (m === "dates" && calendrier) ? "dates" : "duree";
    modes.forEach(b => b.setAttribute("aria-pressed", String(b.dataset.mode === mode)));
    panneau.dataset.mode = mode;
    zoneDuree.hidden = mode !== "duree";
    zoneDates.hidden = mode !== "dates";
    if (mode === "dates" && !calendrierOuvert) { calendrierOuvert = true; calendrier.ouvrir(); }
    message(aideMode(), false);
    if (!focus) return;
    if (mode === "dates") calendrier.focus();
    else { champN.focus(); champN.select(); }
  }
  // un seul bouton, « Du … au … » : enfoncé = plage de dates, relâché = durée glissante
  modes.forEach(b => b.addEventListener("click", () => choisirMode(mode === "dates" ? "duree" : "dates", true)));

  puces.forEach(p => p.addEventListener("click", () => {
    const r = raccourciPlage(p.dataset.raccourci, Date.now());
    if (!r || !calendrier) return;
    calendrier.choisir(r.debut, r.dernier === null ? null : r.dernier);
    majPuces();
    message("plage.aide", false);
  }));

  bouton.addEventListener("click", () => {
    const ouvrir = panneau.hidden;
    panneau.hidden = !ouvrir;
    bouton.setAttribute("aria-expanded", String(ouvrir));
    if (!ouvrir) return;
    // la période en cours décide de l'onglet ouvert : une plage de dates rouvre le calendrier sur ses jours
    const plage = lirePlage(periodeActuelle);
    if (plage && calendrier) {
      calendrierOuvert = true;
      calendrier.ouvrir();
      calendrier.choisir(plage.debut, plage.dernier);
      majPuces();
    }
    choisirMode(plage ? "dates" : mode, true);
  });
  panneau.addEventListener("keydown", e => { if (e.key === "Escape") fermerPerso(true); });
  panneau.addEventListener("submit", e => {
    e.preventDefault();
    let cle;
    if (mode === "dates") {
      const j = calendrier.jours();
      if (!j) { message("plage.erreur_vide", true); calendrier.focus(); return; }
      const maintenant = Date.now();
      const n = normaliserPlage(j.debut, j.dernier, maintenant);
      cle = clePlage(n.debut, n.dernier);
      if (!plageValide(lirePlage(cle), maintenant)) { message("plage.erreur_longue", true); calendrier.focus(); return; }
    } else {
      const n = Number(String(champN.value).replace(",", "."));
      const facteur = { m: 1, h: 60, d: 1440 }[champU.value] || 1;
      const minutes = Math.round(n * facteur);
      if (!Number.isFinite(n) || n <= 0 || minutes < PERSO_MIN || minutes > PERSO_MAX) {
        message("perso.erreur", true);
        champN.focus();
        return;
      }
      cle = (minutes % 1440 === 0) ? "-" + (minutes / 1440) + "d"
          : (minutes % 60 === 0) ? "-" + (minutes / 60) + "h"
          : "-" + minutes + "m";
    }
    fermerPerso(false);
    choisirPeriode(cle);   // "-24h" retombe sur le bouton « 24 heures », par exemple
  });
}
