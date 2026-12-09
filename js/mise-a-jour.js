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

// Dernière période choisie (visite précédente) : reprise si elle reste dans les bornes acceptées par le serveur.
function restaurerPeriode() {
  const cle = lireMemoire("periode");
  const duree = typeof cle === "string" ? dureeDeCle(cle) : 0;
  if (!duree || duree < PERSO_MIN * 60000 || duree > PERSO_MAX * 60000) return;
  periodeActuelle = cle;
  marquerPeriode();
}

// Texte et nom accessible du bouton « Sur mesure » : la durée choisie s'il y en a une, sinon « Sur mesure ».
function majPerso() {
  const perso = document.getElementById("bouton-perso");
  if (!perso) return;
  const personnalisee = !document.querySelector('.periode[data-periode="' + periodeActuelle + '"]');
  const libelle = personnalisee ? libelleCle(periodeActuelle) : "";
  document.getElementById("perso-texte").textContent = libelle || trad("perso.court");
  perso.setAttribute("aria-label", libelle ? trad("perso.aria_val", { v: libelle }) : trad("perso.aria"));
}

// Message d'aide (ou d'erreur) sous le champ de durée : on retient sa clé pour le réécrire si la langue change.
let aideCourante = { cle: "perso.aide", erreur: false };
function ecrireAide() {
  const aide = document.getElementById("perso-aide");
  if (!aide) return;
  aide.textContent = trad(aideCourante.cle);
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

// Bouton « Sur mesure » : un nombre + une unité (minutes, heures, jours), de 5 minutes à 7 jours.
function initPerso() {
  const panneau = document.getElementById("perso");
  const bouton = document.getElementById("bouton-perso");
  if (!panneau || !bouton) return;
  const champN = document.getElementById("perso-n");
  const champU = document.getElementById("perso-u");
  const message = (cle, erreur) => {
    aideCourante = { cle, erreur: !!erreur };
    ecrireAide();
  };
  message("perso.aide", false);

  bouton.addEventListener("click", () => {
    const ouvrir = panneau.hidden;
    panneau.hidden = !ouvrir;
    bouton.setAttribute("aria-expanded", String(ouvrir));
    if (ouvrir) { message("perso.aide", false); champN.focus(); champN.select(); }
  });
  panneau.addEventListener("keydown", e => { if (e.key === "Escape") fermerPerso(true); });
  panneau.addEventListener("submit", e => {
    e.preventDefault();
    const n = Number(String(champN.value).replace(",", "."));
    const facteur = { m: 1, h: 60, d: 1440 }[champU.value] || 1;
    const minutes = Math.round(n * facteur);
    if (!Number.isFinite(n) || n <= 0 || minutes < PERSO_MIN || minutes > PERSO_MAX) {
      message("perso.erreur", true);
      champN.focus();
      return;
    }
    const cle = (minutes % 1440 === 0) ? "-" + (minutes / 1440) + "d"
              : (minutes % 60 === 0) ? "-" + (minutes / 60) + "h"
              : "-" + minutes + "m";
    fermerPerso(false);
    choisirPeriode(cle);   // "-24h" retombe sur le bouton « 24 heures », par exemple
  });
}
