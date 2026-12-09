/* js/amorce.js : Amorce : drapeau de démarrage, repli du moteur de traduction, raccourcis trad / tradp.
   Script classique (pas un module) : il partage la portée globale avec les autres fichiers de js/, chargés dans l'ordre
   indiqué par les <script> de index.html. Ne pas changer cet ordre. */
window.__pret = true;   // dit à la page que le script a bien démarré (voir le <head>)

// ---- Traductions (js/i18n.js + lang/*.js, chargés juste avant ce script) ----
// Si le moteur n'a pas pu être chargé (mauvais chemin, fichier absent), on le dit clairement dans la console
// et la page reste utilisable : les textes sont alors les clés de traduction, faciles à repérer.
if (!window.I18N) {
  console.error("[i18n] js/i18n.js introuvable : vérifiez les balises <script src=\"lang/…\"> et <script src=\"js/i18n.js\"> et leurs chemins.");
  window.I18N = {
    t: c => c, tp: c => c, existe: () => false,
    nombre: v => String(v), date: v => String(new Date(v)),
    langue: () => "fr", locale: () => "fr-FR",
    initialiser() {}, surChangement() {}, appliquer() {},
  };
}
const trad = (cle, vars) => I18N.t(cle, vars);
const tradp = (cle, n, vars) => I18N.tp(cle, n, vars);
I18N.initialiser();   // traduit le HTML (data-i18n…) AVANT de démarrer la page
