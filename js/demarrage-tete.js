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
/* Chargement de Chart.js : écouté ici (en phase de capture, car ces événements ne remontent pas)
   plutôt que par des attributs onload / onerror dans le HTML, qui empêcheraient d'interdire les scripts en ligne. */
document.addEventListener("load", function (e) {
  var el = e.target;
  if (!el || !el.id) return;
  if (el.id === "chartjs") { if (window.__chartPret) window.__chartPret(); }
}, true);
document.addEventListener("error", function (e) {
  var el = e.target;
  if (!el || !el.id) return;
  if (el.id === "chartjs") window.__chartKO = true;
}, true);
/* Version du site sur l'écran de chargement : numéro du commit publié, lu dans version.json (écrit à chaque déploiement
   par le workflow pages.yml). Silencieux si le fichier est absent (aperçu local). */
(function () {
  fetch("version.json?t=" + Date.now(), { cache: "no-store" }).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
    if (!j || typeof j.sha !== "string" || !/^[0-9a-f]{7,40}$/.test(j.sha)) return;
    function ecrire() {
      var el = document.getElementById("chargement-version");
      if (el) { el.textContent = "v" + j.sha.slice(0, 7); el.hidden = false; }
      var pied = document.getElementById("pied-actualiser");
      if (pied) pied.hidden = false;
    }
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", ecrire); else ecrire();
  }).catch(function () {});
})();
/* Actualisation manuelle (pied de page) : vide les caches du navigateur et des éventuels service workers, puis recharge
   la page avec un paramètre unique pour contourner le cache HTTP. */
document.addEventListener("click", function (e) {
  var b = e.target && e.target.closest && e.target.closest("#pied-actualiser");
  if (!b) return;
  b.classList.add("tourne");
  var taches = [];
  try { if (window.caches) taches.push(caches.keys().then(function (k) { return Promise.all(k.map(function (n) { return caches.delete(n); })); })); } catch (x) {}
  try { if (navigator.serviceWorker) taches.push(navigator.serviceWorker.getRegistrations().then(function (r) { return Promise.all(r.map(function (g) { return g.unregister(); })); })); } catch (x) {}
  Promise.all(taches).catch(function () {}).then(function () {
    var u = new URL(location.href);
    u.searchParams.set("actu", Date.now());
    location.replace(u.toString());
  });
});
