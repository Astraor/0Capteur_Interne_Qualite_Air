/* js/config.js : 1) Réglages : adresse de l'API, rafraîchissement, périodes, seuils d'affichage.
   Script classique (pas un module) : il partage la portée globale avec les autres fichiers de js/, chargés dans l'ordre
   indiqué par les <script> de index.html. Ne pas changer cet ordre. */
// =====================================================================
// 1) RÉGLAGES
// =====================================================================
// Les mesures passent par le relais Cloudflare (dossier relais/) : c'est lui qui ajoute la clé du groupe AirCarto.
// La clé n'est donc plus écrite ici, dans une page publique (elle permettait aussi d'envoyer de fausses mesures).
const URL_API = "https://mair-relais.astraor.workers.dev/donnees";
const DEVICE_ID = "5C:01:3B:F1:53:BC";   // adresse MAC de la carte affichée ("" : toutes les cartes du groupe)
const RAFRAICHISSEMENT_MS = 5 * 60 * 1000;   // mise à jour toutes les 5 minutes (le serveur n'accepte pas plus souvent)

// Une moyenne par intervalle selon la période : assez de points pour une
// courbe lisible, pas trop pour rester rapide.
const MOYENNE = { "-6h": "5m", "-24h": "15m", "-7d": "1h" };

// ---- Heure réelle des mesures (stockage hors ligne de la carte) ----
// Le serveur date chaque mesure à sa RÉCEPTION. Quand la carte renvoie après une coupure des mesures
// gardées en mémoire, elles arrivent avec la mauvaise heure. La carte joint donc le champ x_age_s
// (secondes écoulées entre la mesure et son envoi) : heure réelle = heure de réception − x_age_s.
// Depuis l'envoi PAR LOTS, la plupart des mesures rejouées arrivent avec leur date réelle (« ts ») : le serveur les
// enregistre à cette heure-là. Elles portent x_retard_s (même durée) au lieu de x_age_s : rien à retrancher, il ne
// sert qu'à les compter comme rejouées.
// Pour que la correction soit juste, il faut des points NON moyennés par le serveur (sinon une mesure
// rejouée se mélange à une mesure en direct dans la même moyenne). On demande donc :
//   - FREQ_API : "" = points bruts (une mesure toutes les 10 s, 30 s pendant une longue coupure) ; sinon, une moyenne fine du serveur ;
//   - FREQ_SECOURS : utilisée si le serveur refuse la requête sans "freq".
// La moyenne affichée (MOYENNE ci-dessus) est ensuite recalculée ici, par la page.
const CHAMP_AGE = "x_age_s";
const CHAMP_RETARD = "x_retard_s";   // mesure arrivée dans un lot (déjà à sa date réelle)
const FREQ_API = { "-6h": "", "-24h": "", "-7d": "5m" };
const FREQ_SECOURS = { "-6h": "1m", "-24h": "1m", "-7d": "5m" };
const DUREE_PERIODE = { "-6h": 6 * 3600000, "-24h": 24 * 3600000, "-7d": 7 * 86400000 };

// Durée personnalisée (bouton « Sur mesure ») : bornes acceptées, en minutes.
const PERSO_MIN = 5;
const PERSO_MAX = 31 * 24 * 60;   // 31 jours : la plus longue période que le serveur sert en une requête (avec une moyenne)
// Pour une durée personnalisée, la moyenne affichée (« Auto ») prend le plus fin de ces pas qui donne au plus POINTS_MAX points.
const PAS_AFFICHAGE = ["1m", "2m", "5m", "10m", "15m", "30m", "1h", "2h", "3h", "6h"];
const POINTS_MAX = 180;
// Menu « Pas » : pas que l'on peut choisir à la main. Ne sont proposés que ceux qui ne sont pas plus fins que les données
// reçues (1 min, ou 5 min au-delà de 24 h) et qui donnent entre POINTS_MIN_PAS et POINTS_MAX_PAS points.
// Changer de pas ne refait pas de requête : la page recalcule les moyennes à partir des mesures déjà reçues.
const PAS_CHOIX = ["1m", "2m", "5m", "10m", "15m", "30m", "1h", "2h", "3h", "6h", "12h", "1d"];
const POINTS_MIN_PAS = 6;
const POINTS_MAX_PAS = 50000;   // 31 jours au pas de 1 min : 44 640 points par courbe
// Un pas plus fin que la moyenne que le serveur fait d'ordinaire pour la période (5 min au-delà de 24 h, 15 min au-delà de
// 7 jours) est possible : la page demande alors au serveur cette moyenne plus fine (la réponse est plus lourde : ~3 Mo
// pour 7 jours au pas de 1 min). Moyennes du serveur utilisables, de la plus fine à la plus grosse :
const FREQS_SERVEUR = ["1m", "5m"];
// Pour les menus : à partir de combien de points on affiche leur nombre à côté du pas (« 1 min · 10 080 pts »)
const POINTS_ANNONCES = 2500;
// « Dernière mesure » : moyenne des mesures reçues pendant ces dernières minutes (lisse le bruit d'une seule lecture).
const FENETRE_DERNIERE_MS = 5 * 60000;
const AGE_MAX_S = 30 * 86400;     // un âge plus grand est jugé invalide (champ ignoré)
const SEUIL_REJOUE_S = 120;       // au-delà, la mesure est comptée comme « rejouée après une coupure »
// Durée couverte par les mesures rejouées : chaque mesure rejouée compte jusqu'à la suivante, au plus ECART_REJEU_MAX_MS
// (au-delà, c'est un vrai trou : il n'est pas compté). 2 min > 60 s, le plus long rythme de la carte (batterie, rattrapage).
const ECART_REJEU_MAX_MS = 2 * 60000;

// Nom, unité, nombre de décimales, couleur de courbe et axe de chaque champ de l'API.
// zero : l'axe démarre à 0 (utile pour les particules et l'humidité).
// nomCle : clé de traduction du nom (PM1, PM2.5, PM10 et CO₂ s'écrivent pareil dans toutes les langues).
// La description (detail) est lue dans le dictionnaire : champ.<champ>.detail.
const CHAMPS = {
  pm1:  { nom: "PM1",         unite: "µg/m³", decimales: 1, couleur: "#2347a8", axe: "y",  zero: true },
  pm25: { nom: "PM2.5",       unite: "µg/m³", decimales: 1, couleur: "#e2530f", axe: "y",  zero: true },
  pm10: { nom: "PM10",        unite: "µg/m³", decimales: 1, couleur: "#0e1b24", axe: "y",  zero: true },
  temp: { nom: "Température", nomCle: "champ.temp.nom", unite: "°C",    decimales: 1, couleur: "#e2530f", axe: "y",  zero: false },
  hum:  { nom: "Humidité", nomCle: "champ.hum.nom", unite: "%",     decimales: 0, couleur: "#2347a8", axe: "y1", zero: true },
  co2:  { nom: "CO₂",         unite: "ppm",   decimales: 0, couleur: "#7a4fd6", axe: "y1", zero: false },   // axe de droite du graphe commun
};

// Limites hautes de chaque niveau : une valeur ≤ limites[0] est « Bon », ≤ limites[1] « Moyen », etc.
//  - PM2.5 et PM10 : indice ATMO national (Atmo France, arrêté du 10 juillet 2020), 6 niveaux :
//      Bon | Moyen | Dégradé | Mauvais | Très mauvais | Extrêmement mauvais
//      PM2.5 : 0-10 | 11-20 | 21-25 | 26-50 | 51-75 | > 75 µg/m³
//      PM10  : 0-20 | 21-40 | 41-50 | 51-100 | 101-150 | > 150 µg/m³
//  - PM1 : pas de seuil ATMO, on réutilise les limites de PM2.5.
//  - CO2 (inchangé) : 800 ppm (objectif HCSP), 1000 et 1500 ppm (repères usuels) : 4 niveaux, de Bon à Mauvais.
// tracer : indices des limites dessinées en pointillés sur le graphe.
// plancher et plafond : bornes de la jauge « dernière mesure » (un segment de même largeur par niveau).
const SEUILS = {
  pm1:  { limites: [10, 20, 25, 50, 75],   tracer: [1, 3], atmo: true,  plancher: 0,   plafond: 100, libelle: "PM1 / PM2.5" },   // mêmes limites que PM2.5
  pm25: { limites: [10, 20, 25, 50, 75],   tracer: [1, 3], atmo: true,  plancher: 0,   plafond: 100, libelle: "PM1 / PM2.5" },
  pm10: { limites: [20, 40, 50, 100, 150], tracer: [1, 3], atmo: true,  plancher: 0,   plafond: 200 },
  co2:  { limites: [800, 1000, 1500],      tracer: [0, 1], atmo: false, plancher: 400, plafond: 2500 },
};

// Incertitude de chaque mesure, d'après la fiche technique du capteur : u = abs + rel × valeur.
//  - CO₂ : MH-Z19C (Winsen) : ±(50 ppm + 5 % de la valeur lue).
//  - Particules : NextPM (Tera Sensor) : limite de détection < 1 µg/m³, erreur de linéarité < 5 %, répétabilité < 3 % ;
//    le distributeur (RS) annonce ±10 %. On retient ±(1 µg/m³ + 10 % de la valeur).
const INCERTITUDES = {
  pm1:  { abs: 1,  rel: 0.10, cle: "pm" },
  pm25: { abs: 1,  rel: 0.10, cle: "pm" },
  pm10: { abs: 1,  rel: 0.10, cle: "pm" },
  co2:  { abs: 50, rel: 0.05, cle: "co2" },
};
const incertitude = (champ, v) => (INCERTITUDES[champ] ? INCERTITUDES[champ].abs + INCERTITUDES[champ].rel * Math.abs(v) : 0);

// Couleurs officielles de l'indice ATMO (ciel : bandeau et jauge). couleur / fond : texte et fond des pastilles,
// assombris ou éclaircis pour rester lisibles. texte : couleur du texte posé sur « ciel ».
const COULEURS_NIVEAUX = [
  { couleur: "#0a6e68", fond: "#d5f6f3", ciel: "#50f0e6", texte: "#0e1b24" },   // Bon
  { couleur: "#1d6b54", fond: "#d7efe7", ciel: "#50ccaa", texte: "#0e1b24" },   // Moyen
  { couleur: "#6e6400", fond: "#f8f3c6", ciel: "#f0e641", texte: "#0e1b24" },   // Dégradé
  { couleur: "#b01e1e", fond: "#ffdede", ciel: "#ff5050", texte: "#0e1b24" },   // Mauvais
  { couleur: "#960032", fond: "#f4d5df", ciel: "#960032", texte: "#f2f4f0" },   // Très mauvais
  { couleur: "#7a1d74", fond: "#eed6ec", ciel: "#872181", texte: "#f2f4f0" },   // Extrêmement mauvais
];
// nom et mot sont lus dans le dictionnaire à chaque accès : ils suivent donc la langue courante.
const NIVEAUX = COULEURS_NIVEAUX.map((c, i) => Object.defineProperties(Object.assign({}, c), {
  nom: { enumerable: true, get: () => trad("niveau." + i + ".nom") },
  mot: { enumerable: true, get: () => trad("niveau." + i + ".mot") },
}));
const NEUTRE = { ciel: "#0e1b24", texte: "#f2f4f0" };

// Une phrase d'action selon la mesure décisive et son niveau.
const conseil = (famille, indice) => trad("conseil." + famille + "." + indice);   // famille : "co2" ou "pm"

// Nombre de grains de poussière animés dans le bandeau, selon le niveau (0 à 5).
const GRAINS = [150, 230, 320, 430, 540, 650];
