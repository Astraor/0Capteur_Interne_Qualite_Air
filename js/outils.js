/* js/outils.js : 2) Petits outils partagés (dates, nombres, DOM, stockage).
   Script classique (pas un module) : il partage la portée globale avec les autres fichiers de js/, chargés dans l'ordre
   indiqué par les <script> de index.html. Ne pas changer cet ordre. */
// =====================================================================
// 2) PETITS OUTILS
// =====================================================================
const graphes = {};            // les graphes déjà dessinés, détruits avant chaque redessin
const cartes = {};             // un bloc « dernière mesure » par champ : créé une fois, puis mis à jour
const ligneLecture = {};       // les lignes du bandeau (mesure décisive, heure, conseil)
let periodeActuelle = "-24h";
let cache = null;              // dernières données reçues : { periode, nbPoints, lus, stats, rejouees, sansAge }
let pasChoisi = lireMemoire("pas-graphes") || "auto";          // menu « Pas » : "auto" ou "15m", "1h"…
let pasFinRefuse = false;   // le serveur a refusé une moyenne plus fine que d'ordinaire (voir freqAffinee)
const visibles = Object.assign({}, lireMemoire("courbes-graphes"));   // courbes décochées : { pm1: false… }
const serieVisible = c => visibles[c] !== false;
let numeroRequete = 0;         // pour ignorer une réponse arrivée trop tard
let animerProchain = true;     // les graphes ne s'animent qu'au 1er affichage et au changement de période
let derniereMaj = 0;
let tDerniere = 0;             // heure de la mesure la plus récente affichée (0 = rien à afficher)
let pasAffiche = 0;            // pas de la moyenne affichée, en ms
let verdictAffiche = null;     // évite de rejouer l'animation du verdict quand il ne change pas
let nuage = null;              // les grains de poussière du bandeau
let ajusterTampon = function () {};
let majTampon = function () {};         // réécrit le texte du tampon (changement de langue)
let majPleinLangue = function () {};    // réécrit le nom du bouton plein écran (changement de langue)
let majManifeste = function () {};      // reconstruit la phrase du manifeste (changement de langue)

const POLICE_SANS = '"Archivo", "Noto Sans JP", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
const POLICE_MONO = '"Chivo Mono", "Noto Sans JP", ui-monospace, Consolas, monospace';
const ENCRE = "#0e1b24";

// Chart.js est chargé en « async » : il peut arriver après le démarrage de la page.
function reglerChart() {
  if (typeof Chart === "undefined") return;
  Chart.defaults.font.family = POLICE_SANS;
  Chart.defaults.font.size = window.innerWidth < 560 ? 11 : 12;
  Chart.defaults.color = "#52616b";
  // Position d'info-bulle « haut » (écrans tactiles) : fixée en haut du graphe, à la verticale du point touché,
  // pour que le doigt ne la cache pas.
  if (Chart.Tooltip && Chart.Tooltip.positioners) {
    Chart.Tooltip.positioners.haut = function (elements) {
      if (!elements.length) return false;
      return { x: elements[0].element.x, y: this.chart.chartArea.top };
    };
  }
}

// Vrai si la personne a demandé moins de mouvement dans les réglages de son système.
// Vrai si la personne a choisi « Animations : réduites » (bouton du pied de page). Le réglage du système
// (prefers-reduced-motion) n'est volontairement pas suivi : les animations font partie de la présentation du site.
function reduit() {
  return document.documentElement.classList.contains("mouvement-reduit");
}

// Animations continues de la page (particules du bandeau, figure des particules, étoiles de l'ouverture) : suspendues
// quand un écran plein les recouvre entièrement (Récap'air, js/recap.js). Chaque boucle inscrit ici sa fonction
// « actualiser », qui relit cet état et arrête ou relance son requestAnimationFrame.
let animationsSuspendues = false;
const relanceursAnimations = [];
function pauseAnimationsPage(oui) {
  animationsSuspendues = !!oui;
  relanceursAnimations.forEach(f => securise(f));
}

// Bouton « Animations » : bascule, mémorise le choix et recharge la page (les scènes sont construites au démarrage).
function initBoutonAnimations() {
  const bouton = document.getElementById("bouton-anim");
  if (!bouton) return;
  const ecrire = () => {
    const r = reduit();
    bouton.setAttribute("aria-pressed", String(r));
    bouton.textContent = trad(r ? "anim.off" : "anim.on");
    bouton.title = trad(r ? "anim.titre_off" : "anim.titre_on");
  };
  ecrire();
  I18N.surChangement(ecrire);
  bouton.addEventListener("click", () => {
    const r = !reduit();
    try { localStorage.setItem("animations", r ? "reduites" : "actives"); } catch (e) { /* non mémorisé */ }
    document.documentElement.classList.toggle("mouvement-reduit", r);
    location.reload();
  });
}

// Une animation qui plante ne doit jamais empêcher le reste de la page de marcher.
function securise(fonction) {
  try { fonction(); } catch (e) { console.error(e); }
}

// Crée un élément HTML avec une classe et un texte (le texte n'est jamais interprété comme du HTML).
function el(balise, classe, texte) {
  const e = document.createElement(balise);
  if (classe) e.className = classe;
  if (texte !== undefined) e.textContent = texte;
  return e;
}

// estNombre, indiceNiveau, positionJauge : js/logique/ (modules ES)
// Valeurs physiquement impossibles écartées (traitées comme une mesure absente) : le serveur garde des CO2 de 37 ppm
// envoyés par un capteur qui dérivait (nuit du 13/11/2026) ; l'air ne descend pas sous ~400 ppm, et 5000 ppm est le
// haut de la gamme du MH-Z19C. La carte applique la même règle depuis (CO2_MIN_PLAUSIBLE dans main.cpp).
const PLAGES_PLAUSIBLES = { co2: [300, 5000], pm1: [0, 1000], pm25: [0, 1000], pm10: [0, 1000], temp: [-40, 85], hum: [0, 100] };
const plausible = (k, v) => estNombre(v) && (!PLAGES_PLAUSIBLES[k] || (v >= PLAGES_PLAUSIBLES[k][0] && v <= PLAGES_PLAUSIBLES[k][1]));

// Nom et description d'un champ, dans la langue courante.
const nomChamp = c => (CHAMPS[c].nomCle ? trad(CHAMPS[c].nomCle) : CHAMPS[c].nom);
const detailChamp = c => trad("champ." + c + ".detail");
// Séparateur avant une valeur : « PM2.5 : 15 » en français (espace insécable avant les deux-points), « PM2.5: 15 » ailleurs.
const deuxPoints = () => (I18N.langue() === "fr" ? "\u00a0: " : ": ");

// Nombre dans la langue courante (1 234,5 en français, 1,234.5 en anglais). Sans "decimales", jusqu'à 1 décimale si besoin.
// Le formateur est mis en cache par le moteur : cette fonction est appelée à chaque image pendant le décompte des chiffres.
function nb(valeur, decimales) {
  return I18N.nombre(valeur, decimales);
}

// "5m" -> 300000 ; "1h" -> 3600000
function enMs(freq) {
  const n = parseInt(freq, 10);
  if (freq.endsWith("d")) return n * 86400000;
  return freq.endsWith("h") ? n * 3600000 : n * 60000;
}

// "-90m" -> 5 400 000 ms ; "-3h" ; "-2d". Plage de dates ("@2026-12-10_2026-12-14") : sa durée en jours entiers.
// Renvoie 0 si la clé n'a aucun de ces formats.
function dureeDeCle(cle) {
  const m = /^-(\d+)([mhd])$/.exec(cle);
  if (m) return enMs(m[1] + m[2]);
  const p = lirePlage(cle);
  return p ? dureePlage(p, Date.now()) : 0;
}

// Instants [debut, fin] (ms) de la période affichée : les dernières heures jusqu'à maintenant, ou une plage de dates
// (js/logique/periodes.mjs), qui s'arrête à minuit après son dernier jour si elle est passée.
function bornesPeriode(cle, maintenant) {
  const p = lirePlage(cle);
  if (p) return bornesPlage(p, maintenant);
  return { debut: maintenant - reglagesPeriode(cle).duree, fin: maintenant };
}
// Plage de dates entièrement passée : la page montre une archive (ni « en ligne », ni mise à jour des mesures).
function periodeArchivee(cle, maintenant) {
  const p = lirePlage(cle);
  return !!p && plageFermee(p, maintenant);
}
// Libellé d'une plage de dates. Court (bouton « Sur mesure », il doit tenir dans la barre) : « 7–13 déc. », « 28/11 – 3/12 »,
// « 9 déc. → » (jusqu'à aujourd'hui) ; "moyen" (pastille d'état) : mois en toutes lettres ; "long" (lecteurs d'écran) : avec l'année.
function libellePlage(cle, taille) {
  const p = lirePlage(cle);
  if (!p) return "";
  const dernier = p.dernier === null ? minuit(Date.now()) : p.dernier;
  const memeMois = new Date(p.debut).getMonth() === new Date(dernier).getMonth() && new Date(p.debut).getFullYear() === new Date(dernier).getFullYear();
  const options = taille === "long" ? { day: "numeric", month: "long", year: "numeric" }
    : taille === "moyen" ? { day: "numeric", month: "long" }
    : memeMois || p.dernier === null ? { day: "numeric", month: "short" } : { day: "numeric", month: "numeric" };
  if (p.dernier === null) {
    if (p.debut >= dernier) return trad("plage.aujourdhui");
    return taille ? trad("plage.depuis", { date: I18N.date(p.debut, options) }) : trad("plage.depuis_court", { date: I18N.date(p.debut, options) });
  }
  if (p.debut === dernier) return I18N.date(p.debut, options);
  try {
    return new Intl.DateTimeFormat(I18N.locale(), options).formatRange(new Date(p.debut), new Date(dernier));
  } catch (e) {
    return I18N.date(p.debut, options) + " – " + I18N.date(dernier, options);
  }
}

// Tout ce qui dépend de la période, au même endroit : durée, moyenne affichée et "freq" demandée au serveur.
// Les 3 périodes prédéfinies lisent les tableaux du début du script ; une durée personnalisée est calculée.
function reglagesPeriode(cle) {
  const r = reglagesPeriodeBase(cle);
  return { ...r, freq: freqAffinee(r.freq) };
}
// Moyenne demandée au serveur quand le pas choisi est plus fin que celle de la période (voir FREQS_SERVEUR) : la plus
// grosse moyenne du serveur qui ne dépasse pas le pas choisi. Sans effet en points bruts (freq "" : 10 à 30 s) ni en pas
// automatique. pasFinRefuse : le serveur a refusé une moyenne fine (on s'en tient alors à l'ordinaire).
function freqAffinee(freqBase) {
  if (pasChoisi === "auto" || pasFinRefuse || freqBase === "") return freqBase;
  const ms = enMs(pasChoisi);
  const fine = FREQS_SERVEUR.filter(f => enMs(f) <= ms).pop();
  return fine && enMs(fine) < enMs(freqBase) ? fine : freqBase;
}
function reglagesPeriodeBase(cle) {
  if (MOYENNE[cle]) {
    return { duree: DUREE_PERIODE[cle], moyenne: MOYENNE[cle], freq: FREQ_API[cle], secours: FREQ_SECOURS[cle] };
  }
  const duree = dureeDeCle(cle) || DUREE_PERIODE["-24h"];
  const moyenne = PAS_AFFICHAGE.find(p => duree / enMs(p) <= POINTS_MAX) || PAS_AFFICHAGE[PAS_AFFICHAGE.length - 1];
  const longue = duree > DUREE_PERIODE["-24h"];   // au-delà de 24 h : moyenne de 5 min côté serveur, comme pour 7 jours
  const tresLongue = duree > DUREE_PERIODE["-7d"];   // au-delà de 7 jours : moyenne de 15 min (requête plus légère)
  const freq = tresLongue ? "15m" : longue ? "5m" : "";
  return { duree, moyenne, freq, secours: freq || "1m" };
}

// "-90m" -> "1 h 30" ; "-3h" -> "3 h" ; "-2d" -> "2 j" (dans la langue courante, espaces insécables comprises)
function libelleCle(cle) {
  const min = Math.round(dureeDeCle(cle) / 60000);
  if (min >= 1440 && min % 1440 === 0) return trad("duree.jours", { n: min / 1440 });
  if (min >= 60) {
    const h = Math.floor(min / 60), reste = min % 60;
    // m : minutes telles quelles (japonais : 1時間5分) ; m2 : sur 2 chiffres (français, anglais : 1 h 05)
    return reste
      ? trad("duree.heures_min", { h, m: reste, m2: String(reste).padStart(2, "0") })
      : trad("duree.heures", { n: h });
  }
  return trad("duree.minutes", { n: min });
}

// "15m" -> "15 min" ; "1h" -> "1 h"
function libelleDuree(freq) {
  return libelleCle("-" + freq);
}

function libelleFrequence(ms) {
  if (ms < 60000) return trad("freq.secondes", { n: Math.round(ms / 1000) });
  const min = Math.round(ms / 60000);
  return min <= 1 ? trad("freq.minute") : trad("freq.minutes", { n: min });
}

// « il y a 5 min »… Les espaces insécables sont déjà dans le dictionnaire : l'expression ne se coupe pas en fin de ligne.
function depuis(ms) {
  const min = Math.round(ms / 60000);
  if (min < 1) return trad("depuis.instant");
  if (min < 60) return trad("depuis.min", { n: min });
  const h = Math.floor(min / 60);
  return h < 48 ? trad("depuis.h", { n: h }) : trad("depuis.j", { n: Math.floor(h / 24) });
}

function hexVersRgba(hex, alpha) {
  const n = parseInt(hex.slice(1), 16);
  return "rgba(" + (n >> 16) + "," + ((n >> 8) & 255) + "," + (n & 255) + "," + alpha + ")";
}

function niveau(champ, valeur) {
  const i = indiceNiveau(champ, valeur);
  return i < 0 ? null : NIVEAUX[i];
}

// Petite mémoire du navigateur (pas, courbes cochées). Navigation privée ou stockage bloqué : on s'en passe.
function lireMemoire(cle) {
  try { return JSON.parse(window.localStorage.getItem(cle)); } catch (e) { return null; }
}
function ecrireMemoire(cle, valeur) {
  try { window.localStorage.setItem(cle, JSON.stringify(valeur)); } catch (e) { /* tant pis */ }
}

// Le statut et l'état sont mémorisés sous forme de FONCTION qui renvoie le texte : quand la langue change,
// on la rappelle et le message se réécrit dans la nouvelle langue (sans refaire de requête).
let statutCourant = { classe: "", fabrique: () => trad("etat.chargement") };
let etatCourant = { classe: "etat", fabrique: () => trad("etat.chargement") };

function ecrireStatut() {
  document.getElementById("statut").className = "statut " + statutCourant.classe;
  document.getElementById("statut-texte").textContent = statutCourant.fabrique();
  const pied = document.getElementById("pied-statut");   // même état, recopié dans le pied de page
  if (pied) { pied.className = "pied-statut " + statutCourant.classe; document.getElementById("pied-statut-texte").textContent = statutCourant.fabrique(); }
  // Le tampon « EN DIRECT » n'a de sens que si des mesures récentes arrivent
  const tampon = document.getElementById("tampon");
  if (tampon) tampon.hidden = (statutCourant.classe === "erreur" || statutCourant.classe === "archive");
}

// classe : "ok", "alerte", "erreur" ou "archive" (plage de dates passée). message : un texte, ou une fonction qui renvoie le texte.
function definirStatut(classe, message) {
  statutCourant = { classe, fabrique: typeof message === "function" ? message : () => message };
  ecrireStatut();
}

function ecrireEtat() {
  const e = document.getElementById("etat");
  const texte = etatCourant.fabrique();
  if (e.className !== etatCourant.classe) e.className = etatCourant.classe;
  if (e.textContent !== texte) e.textContent = texte;
}

// Met à jour le message d'état seulement s'il change (il est lu à voix haute par les lecteurs d'écran).
function majEtat(classe, message) {
  etatCourant = { classe, fabrique: typeof message === "function" ? message : () => message };
  ecrireEtat();
}
