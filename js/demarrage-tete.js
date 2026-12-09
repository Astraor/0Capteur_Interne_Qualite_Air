/* js/demarrage-tete.js : tout petit script chargé dans le <head>, AVANT le premier affichage.
   Il pose les classes (js, mouvement-reduit, intro-masquee, charge-led) lues par le CSS : sans lui, la page clignoterait. */
/* Les animations d'apparition ne s'activent que si le script principal démarre bien.
   Sinon (panne, hors ligne…), tout reste visible. */
document.documentElement.classList.add("js");
/* Animations : toujours actives par défaut, même si le système demande de les réduire (Windows : « Effets d'animation »
   désactivés). La personne peut les réduire avec le bouton « Animations » du pied de page : choix mémorisé. */
try { if (localStorage.getItem("animations") === "reduites") document.documentElement.classList.add("mouvement-reduit"); } catch (e) {}
/* Introduction déjà vue lors d'une visite précédente : la page s'ouvre directement sur les mesures.
   On la revoit en cliquant sur « 00 » (ordinateur) ou sur « Introduction » (téléphone) dans le sommaire.
   L'accueil (01, verdict « L'air est… ») reste affiché : la page s'ouvre dessus. */
try { if (localStorage.getItem("intro-vue") === "1") document.documentElement.classList.add("intro-masquee"); } catch (e) {}
/* Toutes les visites (première arrivée comprise) : écran de chargement avec le logo LED de la carte, affiché dès la
   première image (voir initLogosLed) : l'écran d'entrée ou les mesures n'apparaissent qu'une fois tout préchargé.
   Sauf animations réduites. Filet de sécurité : il disparaît au bout de 12 s quoi qu'il arrive. */
(function () {
  var r = document.documentElement;
  if (r.classList.contains("mouvement-reduit")) return;
  r.classList.add("charge-led");
  setTimeout(function () { r.classList.remove("charge-led", "charge-fin"); }, 12000);
})();
setTimeout(function () {
  if (!window.__pret) document.documentElement.classList.remove("js");
}, 6000);
/* Défilement automatique au clic molette (la petite pastille ⇕ de Windows) : désactivé sur tout le site. Un clic sur la
   molette n'est plus intercepté par le navigateur ; il reste utilisable sur un lien (ouvrir dans un nouvel onglet) et
   dans les champs de saisie (coller sous Linux). */
document.addEventListener("mousedown", function (e) {
  if (e.button !== 1) return;
  var t = e.target;
  if (t && t.closest && t.closest("a[href], input, textarea, select, [contenteditable='true']")) return;
  e.preventDefault();
}, true);
/* Chargement de Chart.js et de la feuille de polices : écouté ici (en phase de capture, car ces événements ne remontent pas)
   plutôt que par des attributs onload / onerror dans le HTML, qui empêcheraient d'interdire les scripts en ligne. */
document.addEventListener("load", function (e) {
  var el = e.target;
  if (!el || !el.id) return;
  if (el.id === "chartjs") { if (window.__chartPret) window.__chartPret(); }
  else if (el.id === "polices-gf" && el.rel === "preload") el.rel = "stylesheet";   // feuille chargée : on l'applique
}, true);
document.addEventListener("error", function (e) {
  var el = e.target;
  if (!el || !el.id) return;
  if (el.id === "chartjs") window.__chartKO = true;
  else if (el.id === "polices-gf") window.__policesKO = true;
}, true);
