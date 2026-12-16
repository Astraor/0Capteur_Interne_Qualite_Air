/* js/logique/periodes.mjs : plages de dates du bouton « Sur mesure » (d'un jour à un autre, en heure locale).
   Module ES, sans accès au DOM. Chargé par js/logique/pont.mjs (fonctions posées sur window) ; les tests l'importent.
   Une plage est écrite comme une clé de période : "@2026-12-10_2026-12-14" (du 10 au 14 inclus) ou "@2026-12-10_"
   (du 10 jusqu'à maintenant). Les autres périodes restent des durées glissantes ("-6h", "-90m", "-3d"). */
import { minuit, jourDecale } from "./commun.mjs?v=20261209d";

export const JOURS_PLAGE_MAX = 31;   // la plus longue période que le serveur sert en une requête (avec une moyenne)

const deux = n => String(n).padStart(2, "0");
// Minuit local (ms) -> "2026-12-10"
export function texteJour(t) {
  const d = new Date(t);
  return d.getFullYear() + "-" + deux(d.getMonth() + 1) + "-" + deux(d.getDate());
}
// "2026-12-10" -> minuit local (ms), ou null si la date n'existe pas (31 février…)
export function jourDeTexte(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || "");
  if (!m) return null;
  const a = Number(m[1]), mo = Number(m[2]) - 1, j = Number(m[3]);
  const d = new Date(a, mo, j);
  return (d.getFullYear() === a && d.getMonth() === mo && d.getDate() === j) ? d.getTime() : null;
}

// Clé d'une plage. dernier = minuit du dernier jour, ou null : jusqu'à maintenant (le jour en cours compris).
export function clePlage(debut, dernier) {
  return "@" + texteJour(debut) + "_" + (dernier === null || dernier === undefined ? "" : texteJour(dernier));
}

// Clé -> { debut, dernier, finJour } (minuits locaux ; finJour = lendemain du dernier jour, exclu), ou null.
export function lirePlage(cle) {
  if (typeof cle !== "string") return null;
  const m = /^@(\d{4}-\d{2}-\d{2})_(\d{4}-\d{2}-\d{2})?$/.exec(cle);
  if (!m) return null;
  const debut = jourDeTexte(m[1]);
  const dernier = m[2] ? jourDeTexte(m[2]) : null;
  if (debut === null || (m[2] && dernier === null) || (dernier !== null && dernier < debut)) return null;
  return { debut, dernier, finJour: dernier === null ? null : jourDecale(dernier, 1) };
}

// Le dernier jour est aujourd'hui (ou plus tard) : la plage va jusqu'à maintenant, comme une plage ouverte.
export function normaliserPlage(debut, dernier, maintenant) {
  const auj = minuit(maintenant);
  return { debut, dernier: (dernier === null || dernier === undefined || dernier >= auj) ? null : dernier };
}

// Instants affichés [debut, fin] : une plage passée s'arrête à minuit après son dernier jour, une plage ouverte à maintenant.
export function bornesPlage(p, maintenant) {
  return { debut: p.debut, fin: p.finJour === null ? maintenant : Math.min(p.finJour, maintenant) };
}
// La plage est entièrement passée : ses mesures ne changent plus (aucune requête de mise à jour).
export const plageFermee = (p, maintenant) => p.finJour !== null && p.finJour <= maintenant;
// Durée nominale en jours entiers (une plage ouverte compte la journée en cours entière) : sert au choix des moyennes.
export function dureePlage(p, maintenant) {
  return (p.finJour === null ? jourDecale(minuit(maintenant), 1) : p.finJour) - p.debut;
}
// Nombre de jours de la plage (le jour en cours compris pour une plage ouverte)
export function nbJoursPlage(p, maintenant) {
  const dernier = p.dernier === null ? minuit(maintenant) : p.dernier;
  return Math.round((dernier - p.debut) / 86400000) + 1;
}
// Plage acceptée : commence au plus tard aujourd'hui, pas plus de JOURS_PLAGE_MAX jours.
export function plageValide(p, maintenant) {
  return !!p && p.debut <= minuit(maintenant) && nbJoursPlage(p, maintenant) >= 1 && nbJoursPlage(p, maintenant) <= JOURS_PLAGE_MAX;
}

// Raccourcis du sélecteur : { debut, dernier } (dernier = null : jusqu'à maintenant). Semaines du lundi au dimanche.
export const RACCOURCIS_PLAGE = ["auj", "hier", "semaine", "semaine_prec", "mois", "mois_prec"];
export function raccourciPlage(nom, maintenant) {
  const auj = minuit(maintenant);
  const d = new Date(auj);
  const lundi = jourDecale(auj, -((d.getDay() + 6) % 7));
  const premier = new Date(d.getFullYear(), d.getMonth(), 1).getTime();
  switch (nom) {
    case "auj": return { debut: auj, dernier: null };
    case "hier": { const h = jourDecale(auj, -1); return { debut: h, dernier: h }; }
    case "semaine": return { debut: lundi, dernier: null };
    case "semaine_prec": return { debut: jourDecale(lundi, -7), dernier: jourDecale(lundi, -1) };
    case "mois": return { debut: premier, dernier: null };
    case "mois_prec": return { debut: new Date(d.getFullYear(), d.getMonth() - 1, 1).getTime(), dernier: jourDecale(premier, -1) };
    default: return null;
  }
}
