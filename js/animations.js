/* js/animations.js : 6) Animations et plein écran.
   Script classique (pas un module) : il partage la portée globale avec les autres fichiers de js/, chargés dans l'ordre
   indiqué par les <script> de index.html. Ne pas changer cet ordre. */
// =====================================================================
// 6) ANIMATIONS
// =====================================================================

// Grains de poussière dans le bandeau : trois tailles (PM1, PM2.5, PM10), plus nombreux quand l'air
// est chargé. Le curseur les repousse. Ils rebondissent sur les bords du bandeau. Ils s'arrêtent hors écran, onglet masqué ou mouvement réduit.
// ---------- Plein écran ----------
// Un navigateur n'autorise jamais le plein écran tout seul : il faut un geste de la personne (clic, toucher, touche).
// La page affiche donc un écran d'entrée dès l'arrivée ; le premier geste lance le plein écran.
// iPhone : Safari ne permet pas le plein écran d'une page (iPad et Android oui) ; l'écran d'entrée ne s'y affiche pas.
function pleinEcranDispo() {
  const r = document.documentElement;
  return !!(r.requestFullscreen || r.webkitRequestFullscreen) && document.fullscreenEnabled !== false && document.webkitFullscreenEnabled !== false;
}
function elementPlein() { return document.fullscreenElement || document.webkitFullscreenElement || null; }
// Plein écran lancé à la main (F11, menu du navigateur) : la page n'en sait rien par l'API plein écran (aucun fullscreenElement,
// aucun événement), on le déduit de la taille : plus de barres du navigateur, la fenêtre fait la taille de l'écran.
function pleinManuel() {
  if (elementPlein()) return false;
  try { if (window.matchMedia && window.matchMedia("(display-mode: fullscreen)").matches) return true; } catch (e) { /* ancien navigateur */ }
  if (window.matchMedia && window.matchMedia("(pointer: coarse)").matches) return false;   // téléphone, tablette : pas de F11
  const sw = window.screen && screen.width, sh = window.screen && screen.height;
  if (!sw || !sh) return false;
  const proche = (a, b) => Math.abs(a - b) <= 2;
  if (proche(window.innerWidth, sw) && proche(window.innerHeight, sh)) return true;
  return proche(window.outerWidth, sw) && proche(window.outerHeight, sh) && window.innerHeight >= window.outerHeight - 4;
}
const enPleinEcran = () => !!elementPlein() || pleinManuel();
// Entrer ou sortir du plein écran change la hauteur de l'écran, donc celle de tout ce qui se mesure en svh (piste de l'accueil,
// ouverture, chapitres). Le navigateur garde la même position en pixels : la page « sautait » vers le haut ou le bas.
// On note donc où l'on lit (zone de défilement + avancement, ou chapitre + décalage) avant le changement et on y revient après.
const ZONES_ECRAN = ["ouverture", "manifeste", "atouts", "piste"];   // zones dont la hauteur suit celle de l'écran
let ancrePlein = null, finAncrePlein = 0, rattrapagesPlein = [];
function lireAncre() {
  const y = window.scrollY, vh = window.innerHeight;
  const haut = e => e.getBoundingClientRect().top + y;
  for (const id of ZONES_ECRAN) {
    const e = document.getElementById(id);
    if (!e || e.offsetHeight === 0) continue;
    const t = haut(e), h = e.offsetHeight;
    if (y >= t - 1 && y < t + h - 1) return { id, ratio: h - vh > 1 ? (y - t) / (h - vh) : 0 };
  }
  let ref = null;
  document.querySelectorAll("main > section, footer.pied").forEach(e => { if (e.offsetHeight > 0 && haut(e) <= y + 1) ref = e; });
  return ref ? { el: ref, decalage: y - haut(ref) } : null;
}
function poserAncre(a) {
  if (!a) return;
  const vh = window.innerHeight;
  let cible = null;
  if (a.el) {
    if (a.el.offsetHeight > 0) cible = a.el.getBoundingClientRect().top + window.scrollY + a.decalage;
  } else {
    const e = document.getElementById(a.id);
    if (e && e.offsetHeight > 0) cible = e.getBoundingClientRect().top + window.scrollY + a.ratio * Math.max(0, e.offsetHeight - vh);
  }
  if (cible === null || Math.abs(cible - window.scrollY) < 1) return;
  try { window.scrollTo({ top: Math.round(cible), behavior: "instant" }); } catch (err) { window.scrollTo(0, Math.round(cible)); }
}
function armerAncre(a) {
  ancrePlein = a;
  rattrapagesPlein.forEach(clearTimeout);
  // Le changement de taille n'est pas instantané (animation du navigateur, mesures de la page refaites à l'image suivante) :
  // on se replace à plusieurs reprises, puis on lâche.
  rattrapagesPlein = [0, 120, 300, 600].map(d => setTimeout(rattraperPosition, d));
  clearTimeout(finAncrePlein);
  finAncrePlein = setTimeout(() => { ancrePlein = null; }, 900);
}
function garderPosition() {
  if (document.documentElement.classList.contains("jeu-actif")) return;   // le mode jeu se recale tout seul
  const a = lireAncre();
  if (a) armerAncre(a);
}
function rattraperPosition() { if (ancrePlein) poserAncre(ancrePlein); }
function oublierPosition() { ancrePlein = null; rattrapagesPlein.forEach(clearTimeout); rattrapagesPlein = []; }
// Dernier endroit de lecture connu, mis à jour quand le défilement s'arrête : sert quand le plein écran se termine sans
// que la page l'ait demandé (Échap, geste du système), donc sans qu'on ait pu noter la position avant le changement.
let ancreRepos = null, minuterieRepos = 0, dernierDefil = 0, hauteurConnue = window.innerHeight;
const noterRepos = () => {
  dernierDefil = performance.now();
  clearTimeout(minuterieRepos);
  minuterieRepos = setTimeout(() => { if (!ancrePlein && !document.documentElement.classList.contains("jeu-actif")) ancreRepos = lireAncre(); }, 150);
};
window.addEventListener("scroll", noterRepos, { passive: true });
window.addEventListener("load", () => setTimeout(noterRepos, 400));
const surChangementPlein = () => {
  if (!ancrePlein && ancreRepos && !document.documentElement.classList.contains("jeu-actif")) armerAncre(ancreRepos);
  if (ancrePlein) { securise(majDefilement); requestAnimationFrame(rattraperPosition); }
};
document.addEventListener("fullscreenchange", surChangementPlein);
document.addEventListener("webkitfullscreenchange", surChangementPlein);
window.addEventListener("resize", () => {
  // Plein écran du navigateur (F11, menu de Firefox…) : aucun événement « fullscreenchange », seulement un redimensionnement.
  // Un grand changement de hauteur, alors qu'on ne défilait pas, est traité comme le plein écran : on revient à la dernière position connue.
  // (Sur téléphone, la barre d'adresse ne change la hauteur que de quelques dizaines de pixels, et pendant le défilement : ignoré.)
  const saut = Math.abs(window.innerHeight - hauteurConnue) > 160;
  hauteurConnue = window.innerHeight;
  if (saut && !ancrePlein && ancreRepos && performance.now() - dernierDefil > 300 && !document.documentElement.classList.contains("jeu-actif")) armerAncre(ancreRepos);
  if (ancrePlein) { securise(majDefilement); requestAnimationFrame(rattraperPosition); }
});
["wheel", "touchmove"].forEach(t => window.addEventListener(t, oublierPosition, { passive: true }));   // la personne reprend la main
window.addEventListener("keydown", e => {
  if (e.key === "Escape") { if (elementPlein()) garderPosition(); }   // sortie par la touche Échap : gérée par le navigateur
  else oublierPosition();
}, true);

function entrerPleinEcran() {
  const r = document.documentElement;
  const demande = r.requestFullscreen || r.webkitRequestFullscreen;
  if (!demande) return null;
  garderPosition();
  try {
    const p = demande.call(r, { navigationUI: "hide" });
    if (p && p.catch) { p.catch(() => {}); return p; }   // refusé par le navigateur : la page reste telle quelle
  } catch (err) { /* refusé */ }
  return null;   // renvoie la promesse du navigateur (rejetée si refusé), ou null
}
function sortirPleinEcran() {
  if (!elementPlein()) return;
  const quitter = document.exitFullscreen || document.webkitExitFullscreen;
  if (!quitter) return;
  garderPosition();
  try {
    const p = quitter.call(document);
    if (p && p.catch) p.catch(() => {});
  } catch (err) { /* déjà sorti */ }
}
