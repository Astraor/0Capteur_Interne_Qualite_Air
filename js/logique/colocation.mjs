// Périodes de colocation du capteur avec la station de référence (calibration.json, champ colocation.periodes).
// Hors de ces périodes, comparer le capteur à la station n'a aucun sens : pas de référence ni d'écart en % sur les jauges.

// Liste { debut, fin } en ms (fin = Infinity si la période est ouverte), ou null si les périodes sont inconnues
// (aucune restriction).
export function periodesColocation(calibrage) {
  const brut = calibrage && calibrage.colocation && calibrage.colocation.periodes;
  const liste = Array.isArray(brut)
    ? brut.map(p => ({ debut: Date.parse(p.debut), fin: p.fin ? Date.parse(p.fin) : Infinity })).filter(p => Number.isFinite(p.debut))
    : [];
  return liste.length ? liste : null;
}

// L'instant t (ms) est-il dans une période de colocation ? Périodes inconnues (null) : oui.
export const enColocationAvec = (liste, t) => !liste || liste.some(p => t >= p.debut && t < p.fin);
