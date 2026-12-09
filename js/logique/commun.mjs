/* js/logique/commun.mjs : petits outils sans dépendance (nombres, jours en heure locale).
   Module ES, sans accès au DOM. Il est chargé par js/logique/pont.mjs, qui rend ses fonctions et constantes disponibles
   aux scripts classiques de js/ (même noms qu'avant) ; les tests (tests/) l'importent directement. */
export const estNombre = v => typeof v === "number" && Number.isFinite(v);
// Minuit (heure locale) du jour qui contient t
export function minuit(t) { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); }
// Jour suivant / précédent en heure locale (les jours de changement d'heure font 23 h ou 25 h)
export function jourDecale(t, n) { const d = new Date(t); d.setDate(d.getDate() + n); d.setHours(0, 0, 0, 0); return d.getTime(); }
