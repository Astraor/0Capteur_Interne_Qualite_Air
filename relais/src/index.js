// Relais Cloudflare de La Bonne M'Air : boîte aux lettres entre la carte et la page console.
//
//   carte  --HTTPS-->  /carte/sync       (journal)      <-- commandes en attente, « console ouverte ? », calibrage
//   carte  --HTTPS-->  /carte/manifeste  (mise à jour : firmware.json de la dernière release GitHub)
//   carte  --HTTPS-->  /carte/firmware   (mise à jour : firmware.bin de cette release, relayé tel quel ; le relais
//                                         compte les octets transmis : la console suit la progression)
//   admin  --HTTPS-->  /                 (page console)  /api/connexion  /api/journal  /api/commande ...
//   site   --HTTPS-->  /donnees          (mesures AirCarto : le relais ajoute la clé du groupe, que le site ne voit plus)
//
// Secrets (wrangler secret put ...) — 16 caractères minimum, sinon tout est refusé :
//   JETON_CARTE           la carte se présente avec lui (entré au câble USB : set jeton ...)
//   MOT_DE_PASSE_CONSOLE  administrateur, une seule fois par appareil : la page reçoit ensuite un JETON DE SESSION
//                         (le mot de passe n'est plus gardé dans le navigateur). Changer ce secret
//                         déconnecte tous les appareils.
//   AIRCARTO_CLE          clé du groupe AirCarto (elle permettait aussi d'ENVOYER de fausses mesures)
//   GITHUB_TOKEN          seulement si le dépôt devient privé (lecture des releases par l'API GitHub)
// La SIGNATURE des mises à jour est vérifiée par la CARTE (clé publique compilée dedans) : même un relais piraté ne
// peut pas lui faire installer un programme qui n'est pas signé par la clé privée du projet.
// Le relais refuse aussi les commandes sensibles (Wi-Fi, clé...) ; la carte les refuse de toute façon.
import PAGE_CONSOLE from "./console.html";
import { reponsePwa } from "./pwa.js";

// Commandes acceptées à distance : même liste que sur la carte (commandeAutoriseeADistance dans main.cpp).
// Commandes « page » : changer la page de l'écran (sans effet durable). MÊMES NOMS que NOMS_PAGES dans main.cpp.
export const NOMS_PAGES = ["co2", "aerer", "aérer", "pm1", "pm2.5", "pm25", "pm10", "atmo", "courbe", "wifi", "etat", "état"];
// « aide <sujet> » : le détail d'une commande (lecture seule). MÊMES SUJETS que aideSujet dans main.cpp.
export const SUJETS_AIDE = ["page", "pages", "ecran", "écran", "lum", "nuit", "wifi", "maj", "bt", "bluetooth"];
export const COMMANDES_AUTORISEES = [
  "aide", "help", "status", "verbose on", "verbose off", "reboot",
  "wifi scan", "wifi connect", "wifi rx", "wifi rx 12", "wifi rx 24", "wifi rx 32", "maj", "maj installer", "maj debit", "maj retour", "diag", "diag relais", "diag tls", "plantages",   // plantages : historique en lecture seule ; diag : liaison avec le relais
  "plantages detail", "plantages reseau", "plantages journal", "diag lwip",   // diagnostic détaillé des plantages : lecture seule
  "correction", "correction on", "correction off",   // calibrage de l'écran (station de référence) : sans effet sur les envois
  "envoi", "envoi reprise",   // état / reprise de l'envoi vers AirCarto (« envoi pause N », 1 à 30 min : voir refusCommande)
  "bt off", "bt on",   // Bluetooth coupé / rallumé au prochain démarrage (mémoire) ; revient seul si le relais se tait 30 min
  "page", ...["suivante", "+", "precedente", "précédente", "-", "fixe", "auto", ...NOMS_PAGES].map((m) => "page " + m),
  ...SUJETS_AIDE.flatMap((s) => ["aide " + s, "help " + s]),
];
// Commande hors liste : refusée ici (403), elle ne part jamais à la carte. Celles qui peuvent contenir un mot de passe
// (Wi-Fi, set...) ne quittent jamais le relais et ne sont pas écrites au journal.
const MOTS_USB = ["wifi", "set", "bt", "oublier", "vider_file"];
// Après une commande de la console, la carte échange toutes les 1 s (au lieu de 2 s) pendant cette durée : la commande
// suivante et les réponses arrivent plus vite.
const RAPIDE_APRES_COMMANDE_MS = 60000;
// Lignes que seul le relais écrit (connexions, commandes de la console, séparateurs, alertes de sécurité). Une ligne
// de la CARTE qui commencerait pareil (nom de Wi-Fi piégé, réponse de serveur...) est préfixée par « carte : »,
// pour qu'elle ne puisse pas se faire passer pour une trace du relais.
const MARQUES_RELAIS = /^\s*(»|──|\[sécurité\]|\[…)/;
// Caractères invisibles qui peuvent faire passer un bout de ligne pour une autre ligne ou inverser le sens de
// lecture (séparateurs de ligne Unicode, contrôles C0/C1, marques de direction) : remplacés par « ? ».
const INVISIBLES = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u061c\u200b-\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069\ufeff]/g;
export function ligneCarte(txt) {
  txt = String(txt).replace(INVISIBLES, "?");
  return MARQUES_RELAIS.test(txt) ? "carte : " + txt : txt;
}
// Délai avant le prochain échange de la carte, d'après ce que le relais vient de lui répondre.
export function rythmeAnnonce({ live, vite, veille, recente }) {
  if (vite) return RYTHMES_CARTE.vite;
  if (live) return RYTHMES_CARTE.live;
  if (!recente) return RYTHMES_CARTE.reposAncien;
  return veille ? RYTHMES_CARTE.veille : RYTHMES_CARTE.repos;
}
export function normaliser(cmd) {
  return String(cmd).toLowerCase().trim().replace(/\s+/g, " ");
}
// Une commande de la console (envoyée tout de suite ou planifiée) : la même vérification partout.
// Rend null si elle peut partir, sinon { erreur, statut }.
export function refusCommande(texte) {
  if (!texte || texte.length > 100) return { erreur: "commande vide ou trop longue", statut: 400 };
  if (COMMANDES_AUTORISEES.includes(texte)) return null;
  if (/^envoi pause (?:[1-9]|[12]\d|30)$/.test(texte)) return null;   // pause d'envoi bornée à 30 min (comme la carte)
  const mot = texte.split(" ")[0];
  if (MOTS_USB.includes(mot)) {
    return { erreur: `« ${mot} … » : réservée au câble USB (Wi-Fi, clé, relais, jeton, Bluetooth, effacements). ` +
                     "À distance : wifi scan et wifi connect. Touche « Aide » : la liste des commandes possibles.", statut: 403 };
  }
  // Liste blanche stricte : seules les formes de COMMANDES_AUTORISEES partent à la carte (défense en profondeur,
  // la carte les vérifie aussi de son côté).
  return { erreur: `Commande inconnue : « ${texte.slice(0, 30)} ». Touche « Aide » : la liste des commandes possibles d'ici.`, statut: 403 };
}

// Prochaine fois qu'il est HH:MM dans ce fuseau (« Europe/Paris »), strictement après « apres » (millisecondes UNIX).
// Tient compte des changements d'heure ; rend null si l'heure ou le fuseau ne sont pas valables.
export function prochaineHeure(heure, fuseau, apres) {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(heure));
  if (!m || !/^[A-Za-z]+(?:\/[A-Za-z_+\-0-9]+){0,2}$/.test(String(fuseau))) return null;
  let f;
  try {
    f = new Intl.DateTimeFormat("en-CA", { timeZone: fuseau, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit",
                                           hour: "2-digit", minute: "2-digit", second: "2-digit" });
  } catch { return null; }
  const parts = (t) => { const o = {}; for (const x of f.formatToParts(t)) if (x.type !== "literal") o[x.type] = Number(x.value); return o; };
  const decalage = (t) => { const o = parts(t); return Date.UTC(o.year, o.month - 1, o.day, o.hour, o.minute, o.second) - Math.floor(t / 1000) * 1000; };
  const local = parts(apres);
  for (let j = 0; j <= 2; j++) {
    const mural = Date.UTC(local.year, local.month - 1, local.day + j, Number(m[1]), Number(m[2]), 0);   // l'heure affichée, lue comme UTC
    let t = mural - decalage(mural);
    t = mural - decalage(t);   // 2e passage : le décalage peut changer entre les deux (changement d'heure)
    if (t > apres) return t;
  }
  return null;
}

// Calibrage de la carte contre la station de référence : calculé chaque nuit par le site (calibration.json, bloc
// « carte »), relu ici au plus une fois par heure (il est recalculé toutes les heures pendant une colocalisation), et
// remis à la carte dans la réponse de /carte/sync seulement quand sa version (en-tête X-Cal) diffère. Il ne corrige que
// l'AFFICHAGE de la carte : ses envois restent bruts.
const CAL_RELIRE_MS = 3600000;
const BORNES_CAL_PM = [[-30, 30], [0.2, 5], [-2, 2], [0, 2], [0, 100], [-0.05, 0.05], [-0.2, 0.2]];   // b (ordonnée), a (pente), c, k, h0, puis q et dh (modèles étendus, facultatifs) : mêmes bornes que la carte
const BORNES_CAL_CO2 = [[-300, 300], [0.5, 2], [-5, 5], [0, 100], [-10, 10], [-30, 70], [0, 100], [0, 100], [-30, 70], [-30, 70]];   // b, a, puis c, h0, e, T0 et plages h, T (terme température/humidité, facultatif)
// Programme de la carte à partir duquel 7 nombres par particule (modèles étendus) sont lus : release v2612131015
// (CAL_FORMAT 2). Un programme plus ancien refuse TOUT le calibrage qui en contient un (« illisible ou hors bornes »).
// Le CO2 à 10 nombres (CAL_FORMAT 3) n'est remis à aucune carte : aucun programme publié ne le lit encore.
const FW_CAL_ETENDU = 2612131015;
// Un bloc (« carte » ou « carte_etendu ») vérifié : nombres, longueurs, bornes physiques ; null = inutilisable.
function verifierBlocCal(k) {
  if (!k || typeof k !== "object") return null;
  const v = Number(k.v);
  if (!Number.isInteger(v) || v < 0 || v > 0x7fffffff) return null;
  const bloc = { v, d: String(k.d || "").slice(0, 10) };
  for (const champ of ["pm1", "pm25", "pm10"]) {
    if (k[champ] === undefined) continue;
    const t = k[champ];
    if (!Array.isArray(t) || (t.length !== 5 && t.length !== 7) || !t.every((x, i) => Number.isFinite(x) && x >= BORNES_CAL_PM[i][0] && x <= BORNES_CAL_PM[i][1])) return null;
    bloc[champ] = t;
  }
  if (k.co2 !== undefined) {
    // [b, a] ou, avec terme température/humidité, [b, a, c, h0, e, T0, h_min, h_max, T_min, T_max] : mêmes bornes que la carte
    const t = k.co2;
    if (!Array.isArray(t) || (t.length !== 2 && t.length !== 10) || !t.every((x, i) => Number.isFinite(x) && x >= BORNES_CAL_CO2[i][0] && x <= BORNES_CAL_CO2[i][1])) return null;
    if (t.length === 10 && (t[6] > t[7] || t[8] > t[9])) return null;
    bloc.co2 = t;
  }
  return bloc;
}
// Blocs de calibration.json vérifiés : « carte » (lisible par toutes les cartes) et, s'il existe et qu'il est valable,
// « carte_etendu » (calibrage complet, gardé dans .etendu) ; null = fichier inutilisable (on garde l'ancien).
export function blocCalibrage(j) {
  if (!j || j.format !== 1 || j.indisponible) return null;
  const bloc = verifierBlocCal(j.carte);
  if (!bloc) return null;
  const etendu = j.carte_etendu === undefined ? null : verifierBlocCal(j.carte_etendu);
  if (etendu) bloc.etendu = etendu;
  return bloc;
}
// Bloc qu'une carte sait lire, d'après la version de son programme (en-tête X-Version, AAMMJJhhmm) : le calibrage
// complet si elle lit 7 nombres par particule et qu'il n'a pas de CO2 à 10 nombres ; sinon le bloc compatible, sans
// tableau de plus de 5 nombres (un tableau trop long ferait refuser TOUT le calibrage par la carte).
export function calibragePourCarte(cal, versionFirmware) {
  if (!cal) return null;
  const { etendu, ...base } = cal;
  const sait7 = Number(versionFirmware) >= FW_CAL_ETENDU;
  if (etendu && sait7 && !(etendu.co2 && etendu.co2.length > 2)) return etendu;
  // filet : un fichier d'avant le bloc compatible peut avoir des tableaux trop longs pour cette carte. Ils sont retirés
  // (cette grandeur reste brute à l'écran), sous une autre empreinte, pour que la carte reçoive le bloc complet plus
  // tard, une fois son programme mis à jour. Rien de lisible : rien n'est envoyé (la carte garde son calibrage).
  const lisible = (cle, t) => (cle === "co2" ? t.length === 2 : t.length === 5 || (sait7 && t.length === 7));
  const trop = Object.keys(base).filter(cle => Array.isArray(base[cle]) && !lisible(cle, base[cle]));
  if (!trop.length) return base;
  const reste = { ...base };
  for (const cle of trop) delete reste[cle];
  if (!Object.values(reste).some(Array.isArray)) return null;
  reste.v = ((base.v ^ 0x2a5a5a5a) & 0x7fffffff) || 1;
  return reste;
}
function urlCalibration(env) {
  if (env.URL_CALIBRATION) return env.URL_CALIBRATION;
  const [proprio, depot] = String(env.DEPOT_GITHUB || "Astraor/0Capteur_Interne_Qualite_Air").split("/");
  return `https://${proprio.toLowerCase()}.github.io/${depot}/calibration.json`;
}

const LIGNES_GARDEES = 5000;               // le journal garde les 5000 dernières lignes...
const DUREE_GARDEE_MS = 7 * 86400000;      // ... et 7 jours au plus
const CONSOLE_LIVE_MS = 20000;             // console vue il y a moins de 20 s : la carte passe en « presque direct »
const CONSOLE_VEILLE_MS = 180000;          // console vue il y a moins de 3 min (onglet caché, page rechargée...) :
                                           // la carte échange toutes les 5 s au lieu de 20 s, et retrouve le direct
                                           // au plus 5 s après le retour sur la page
// Rythme des échanges de la carte selon ce que le relais lui répond (ms) : MÊMES VALEURS que SYNC_*_MS dans main.cpp.
// Une carte qui envoie « X-Proto: 2 » connaît la veille et le repos à 20 s ; une plus ancienne : 30 s, pas de veille.
export const RYTHMES_CARTE = { vite: 1000, live: 2000, veille: 5000, repos: 20000, reposAncien: 30000 };
const ECHANGES_GARDES = 40;                // derniers échanges de la carte, en mémoire, pour la frise de la console
const RESEAU_GARDE = 360;                  // derniers échanges (heure, durée, Wi-Fi) gardés pour la page « Réseau » de la console
const RESEAU_SAUVE = 120;                  // ... dont autant gardés avec le reste quand le Durable Object s'endort
const HISTO_CMD_GARDE = 20;                // dernières commandes de la console (historique)
const HISTO_MAJ_GARDE = 12;                // dernières mises à jour (historique)
const PLANIF_MAX = 10;                     // commandes planifiées en même temps
const PLANIF_RETARD_MAX_MS = 60 * 60000;   // une commande planifiée trouvée en retard de plus d'1 h (relais indisponible) est abandonnée
const DIFFUSION_MIN_MS = 400;              // au plus une poussée vers la console toutes les 0,4 s
const WEBSOCKETS_MAX = 8;                  // consoles ouvertes en même temps
const MAJ_VISIBLE_MS = 15 * 60000;         // une mise à jour reste affichée dans la console 15 min après sa dernière étape
const PURGE_MS = 3600000;                  // nettoyage du journal (lignes en trop, plus de 7 jours) : une fois par heure
const SAUVEGARDE_MS = 5 * 60000;           // compteurs du quota et état de la carte : gardés au plus toutes les 5 min tant que
                                           // le Durable Object reste en mémoire, ET dès la 1re requête de chaque réveil (il
                                           // s'endort ~10 s après la dernière requête : sa mémoire est alors perdue)
const GARDE_APRES_COMMANDE_MS = 60000;     // quota d'écritures presque atteint : on garde quand même ce que la carte
                                           // répond dans la minute qui suit une commande de la console

// Quotas QUOTIDIENS de l'offre gratuite de Cloudflare pour les Durable Objects, remis à zéro à 00:00 UTC. Au-delà,
// tout échoue jusqu'au lendemain (la console affiche « erreur 500 »). Le relais compte lui-même ce qu'il consomme
// (lignes lues / écrites, requêtes) et ralentit bien avant :
//   moins de 50 %   console rafraîchie toutes les 2 s, carte en « presque direct » quand la console est ouverte ;
//   50 à 80 %       mode économie : console toutes les 15 s, carte à son rythme normal (30 s) ;
//   80 % et plus    console toutes les 60 s ; si ce sont les ÉCRITURES, le journal de la carte n'est plus gardé
//                   jusqu'au lendemain, sauf la minute qui suit une commande de la console.
// La page console se met aussi en pause après 5 min sans activité : une console oubliée ne coûte plus rien.
// « worker » : quota de requêtes du WORKER (offre gratuite : 100 000 par jour), distinct de celui du Durable Object.
// Il compte aussi ce que le Durable Object ne voit pas : page console, /donnees (visiteurs du site), refus 401 / 429.
export const QUOTAS = { requetes: 100000, lectures: 5000000, ecritures: 100000, worker: 100000 };
const SEUIL_ECONOMIE = 0.5;
const SEUIL_SOBRE = 0.8;
export const RYTHME_CONSOLE_MS = [2000, 15000, 60000];
const ESSAIS_MAX = 10;                     // secrets faux avant blocage...
const BLOCAGE_MS = 15 * 60000;             // ... de 15 min (par adresse IPv4, ou par bloc /64 en IPv6)
const MAX_LIGNES_PAR_ENVOI = 400;
const MAX_OCTETS_PAR_ENVOI = 256 * 1024;   // un paquet de journal de la carte ne dépasse jamais ça
const MAX_COMMANDES_ATTENTE = 10;
const ALERTE_ESSAIS_HEURE = 50;            // secrets refusés en 1 h (toutes adresses) avant une alerte dans le journal
const SESSION_COURTE_MS = 12 * 3600000;    // « Rester connecté » décoché : 12 h
const SESSION_LONGUE_MS = 30 * 86400000;   // coché : 30 jours
const SESSIONS_MAX = 20;
const CACHE_DONNEES_MS = 60000;            // /donnees : même demande dans la minute = pas de nouvel appel AirCarto
const PLAGE_MAX_JOURS_DEFAUT = 400;

const HSTS = "max-age=31536000";
const ENTETES_API = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex",
  "Strict-Transport-Security": HSTS,
};
const json = (obj, statut = 200, plus = {}) => new Response(JSON.stringify(obj), { status: statut, headers: { ...ENTETES_API, ...plus } });

// Comparaison à temps constant (on compare les empreintes : même longueur, et rien ne fuit du secret).
export async function secretEgal(recu, attendu) {
  if (typeof attendu !== "string" || attendu.length < 16 || typeof recu !== "string") return false;
  const enc = new TextEncoder();
  const [a, b] = await Promise.all([crypto.subtle.digest("SHA-256", enc.encode(recu)),
                                    crypto.subtle.digest("SHA-256", enc.encode(attendu))]);
  if (crypto.subtle.timingSafeEqual) return crypto.subtle.timingSafeEqual(a, b);
  const x = new Uint8Array(a), y = new Uint8Array(b);
  let d = 0;
  for (let i = 0; i < x.length; i++) d |= x[i] ^ y[i];
  return d === 0;
}

async function empreinteHex(texte) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(texte));
  return [...new Uint8Array(d)].map((o) => o.toString(16).padStart(2, "0")).join("");
}

function porteur(request) {
  const h = request.headers.get("Authorization") || "";
  return h.startsWith("Bearer ") ? h.slice(7) : "";
}

// Adresse du client, regroupée par bloc /64 en IPv6 : un attaquant IPv6 possède des milliards d'adresses
// dans son /64, il ne doit pas avoir 10 essais par adresse.
export function cleIp(ip) {
  if (!ip || !ip.includes(":")) return ip || "inconnue";
  const [g, d = ""] = ip.toLowerCase().split("::");
  const a = g ? g.split(":") : [], b = d ? d.split(":") : [];
  const plein = [...a, ...Array(Math.max(0, 8 - a.length - b.length)).fill("0"), ...b];
  return plein.slice(0, 4).map((x) => x.replace(/^0+(?=.)/, "")).join(":") + "::/64";
}
const ipClient = (request) => cleIp(request.headers.get("CF-Connecting-IP"));

// Limiteur de débit Cloudflare ([[ratelimits]] dans wrangler.toml) ; absent = pas de limite.
async function tropDeRequetes(limiteur, cle) {
  if (!limiteur) return false;
  try { return !(await limiteur.limit({ key: cle })).success; } catch { return false; }
}

export function appareil(ua = "") {
  const os = /iPhone|iPad/.test(ua) ? "iOS" : /Android/.test(ua) ? "Android" : /Windows/.test(ua) ? "Windows"
    : /Mac OS/.test(ua) ? "macOS" : /Linux/.test(ua) ? "Linux" : "?";
  const nav = /Firefox\//.test(ua) ? "Firefox" : /Edg\//.test(ua) ? "Edge" : /Chrome\//.test(ua) ? "Chrome"
    : /Safari\//.test(ua) ? "Safari" : "?";
  return nav + " / " + os;
}

// ---------------- releases GitHub
// Dépôt public : lien direct. Dépôt privé (GITHUB_TOKEN) : API GitHub ; le jeton n'est envoyé QU'À api.github.com,
// jamais à l'hôte de téléchargement vers lequel GitHub redirige.
const GH_API = "https://api.github.com";
async function telechargerRelease(env, tag, nom) {
  const ua = { "User-Agent": "mair-relais" };
  if (!env.GITHUB_TOKEN) {
    const chemin = tag === "latest" ? `latest/download/${nom}` : `download/${tag}/${nom}`;
    return fetch(`https://github.com/${env.DEPOT_GITHUB}/releases/${chemin}`, { headers: ua, redirect: "follow" });
  }
  const h = { ...ua, Authorization: "Bearer " + env.GITHUB_TOKEN, "X-GitHub-Api-Version": "2022-11-28" };
  const rel = await fetch(`${GH_API}/repos/${env.DEPOT_GITHUB}/releases/${tag === "latest" ? "latest" : "tags/" + tag}`,
    { headers: { ...h, Accept: "application/vnd.github+json" } });
  if (!rel.ok) return new Response(null, { status: rel.status });
  let assets = [];
  try { assets = (await rel.json()).assets || []; } catch {}
  const a = assets.find((x) => x.name === nom);
  if (!a || typeof a.url !== "string" || !a.url.startsWith(GH_API + "/")) return new Response(null, { status: 404 });
  const r = await fetch(a.url, { headers: { ...h, Accept: "application/octet-stream" }, redirect: "manual" });
  const loc = r.headers.get("Location");
  if (r.status >= 300 && r.status < 400 && loc) return fetch(loc, { headers: ua, redirect: "follow" });
  return r;
}

// GitHub injoignable : exception (réponse 502 « GitHub injoignable »), à ne pas confondre avec « aucune release ».
async function manifeste(env) {
  const r = await telechargerRelease(env, "latest", "firmware.json");
  if (!r.ok) return null;
  try {
    const m = await r.json();
    if (!/^v\d{1,12}$/.test(m.tag) || !Number.isInteger(m.version) || m.version <= 0 ||
        !Number.isInteger(m.taille) || m.taille <= 0) return null;
    return m;
  } catch {
    return null;
  }
}

// ---------------- mesures pour le site (/donnees)
// Le site public demandait les mesures avec la clé du groupe écrite dans sa page : n'importe qui pouvait la lire et
// s'en servir pour ENVOYER des mesures. Il passe maintenant par ici : seuls les paramètres de lecture sont acceptés,
// la clé est ajoutée par le relais. Plage limitée, débit limité, petite mémoire de 60 s.
const URL_AIRCARTO = "https://api.aircarto.fr/iut-amu/data";
const PARAMETRES = {
  start: /^(-\d{1,6}[mhd]|\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ)$/,
  end: /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/,
  freq: /^\d{1,3}[mhd]$/,
  device_id: /^[0-9A-Fa-f:]{12,17}$/,
};
const UNITE_MS = { m: 60000, h: 3600000, d: 86400000 };
// Mémoire par instance du Worker (fonctionne aussi sur *.workers.dev, où l'API Cache de Cloudflare ne fait rien).
const memoireDonnees = new Map();
const APPELS_AMONT_MAX = 30;
const budgetAmont = { debut: 0, n: 0 };

function origineAutorisee(env, origine) {
  if (!origine) return true;   // pas un navigateur (GitHub Actions, curl) : les mesures sont publiques de toute façon
  const liste = (env.ORIGINES_SITE || "https://astraor.github.io").split(",").map((o) => o.trim());
  return liste.includes(origine) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origine);
}
function entetesCors(origine) {
  return origine ? { "Access-Control-Allow-Origin": origine, "Access-Control-Allow-Methods": "GET", "Vary": "Origin" } : {};
}
async function donnees(request, env, url) {
  const origine = request.headers.get("Origin");
  if (!origineAutorisee(env, origine)) return json({ ok: false, message: "site non autorisé" }, 403);
  const cors = entetesCors(origine);
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: { ...cors, "Access-Control-Max-Age": "86400" } });
  if (await tropDeRequetes(env.LIMITE_DONNEES, ipClient(request)))
    return json({ ok: false, message: "trop de requêtes : réessayez dans une minute" }, 429, { ...cors, "Retry-After": "60" });
  if (!env.AIRCARTO_CLE) return json({ ok: false, message: "clé AirCarto absente du relais (wrangler secret put AIRCARTO_CLE)" }, 500, cors);

  const lecture = new URLSearchParams();
  for (const [nom, motif] of Object.entries(PARAMETRES)) {
    const v = url.searchParams.get(nom);
    if (v === null || v === "") continue;
    if (!motif.test(v)) return json({ ok: false, message: "paramètre invalide : " + nom }, 400, cors);
    lecture.set(nom, v);
  }
  if (!lecture.has("start")) return json({ ok: false, message: "paramètre start manquant" }, 400, cors);

  // plage demandée : PLAGE_MAX_JOURS au plus (évite de solliciter AirCarto sur des années de données avec la clé du groupe)
  const maintenant = Date.now();
  const s = lecture.get("start");
  const debut = s.startsWith("-") ? maintenant - Number(s.slice(1, -1)) * UNITE_MS[s.slice(-1)] : Date.parse(s);
  const fin = lecture.has("end") ? Date.parse(lecture.get("end")) : maintenant;
  const maxMs = (Number(env.PLAGE_MAX_JOURS) || PLAGE_MAX_JOURS_DEFAUT) * 86400000;
  if (!Number.isFinite(debut) || !Number.isFinite(fin) || fin - debut > maxMs)
    return json({ ok: false, message: "plage trop longue (" + (maxMs / 86400000) + " jours au plus)" }, 400, cors);

  // Dates absolues arrondies à 5 min (début vers le bas, fin vers le haut) : on ne peut plus varier la seconde pour
  // contourner la mémoire de 60 s. Les durées relatives (-1d...) restent telles quelles.
  const PAS = 300000;
  const iso = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
  if (!s.startsWith("-")) lecture.set("start", iso(Math.floor(debut / PAS) * PAS));
  if (lecture.has("end")) lecture.set("end", iso(Math.ceil(fin / PAS) * PAS));

  const cle = lecture.toString();
  const enMemoire = memoireDonnees.get(cle);
  if (enMemoire && maintenant - enMemoire.t < CACHE_DONNEES_MS)
    return new Response(enMemoire.corps, { status: 200, headers: { ...ENTETES_API, ...cors, "X-Relais-Cache": "oui" } });

  // Budget d'appels vers AirCarto par instance du Worker : au plus APPELS_AMONT_MAX par minute pour des demandes
  // différentes (la clé du groupe et le quota ne sont pas épuisés par des paramètres variés).
  if (maintenant - budgetAmont.debut >= 60000) { budgetAmont.debut = maintenant; budgetAmont.n = 0; }
  if (++budgetAmont.n > APPELS_AMONT_MAX)
    return json({ ok: false, message: "trop de demandes différentes : réessayez dans une minute" }, 429, { ...cors, "Retry-After": "60" });

  const params = new URLSearchParams(lecture);
  params.set("key", env.AIRCARTO_CLE);
  let r, corps;
  try {
    r = await fetch(URL_AIRCARTO + "?" + params, { headers: { "User-Agent": "mair-relais" } });
    corps = await r.text();
  } catch {
    return json({ ok: false, message: "serveur AirCarto injoignable" }, 502, cors);
  }
  // Une page d'erreur pourrait recopier l'URL demandée (donc la clé) : on ne relaie QUE les réponses valides,
  // et jamais un texte qui contiendrait la clé.
  if (!r.ok || corps.includes(env.AIRCARTO_CLE))
    return json({ ok: false, message: "AirCarto a répondu " + r.status }, 502, cors);
  // Petite mémoire de 60 s : 30 réponses et 8 Mo au plus en tout (la mémoire d'une instance du Worker est limitée).
  if (corps.length < 2000000) {
    memoireDonnees.delete(cle);
    memoireDonnees.set(cle, { t: maintenant, corps });
    let total = 0;
    for (const v of memoireDonnees.values()) total += v.corps.length;
    while (memoireDonnees.size > 30 || total > 8000000) {
      const plusVieille = memoireDonnees.keys().next().value;
      total -= memoireDonnees.get(plusVieille).corps.length;
      memoireDonnees.delete(plusVieille);
    }
  }
  return new Response(corps, { status: 200, headers: { ...ENTETES_API, ...cors } });
}

// ---------------- page console : CSP par empreinte (plus de 'unsafe-inline')
// Les empreintes du <script> et du <style> de console.html sont calculées une fois au démarrage du Worker :
// elles suivent donc automatiquement toute modification de console.html. Ne pas ajouter d'attribut style="..." ni de
// onclick="..." dans la page : ils seraient bloqués.
let cspConsole = {};
async function empreinteBloc(motif) {
  const m = motif.exec(PAGE_CONSOLE);
  if (!m) return "'none'";
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(m[1]));
  return "'sha256-" + btoa(String.fromCharCode(...new Uint8Array(d))) + "'";
}
async function csp(hote) {
  if (!cspConsole.base) {
    const [script, style] = await Promise.all([empreinteBloc(/<script>([\s\S]*?)<\/script>/), empreinteBloc(/<style>([\s\S]*?)<\/style>/)]);
    cspConsole.base = `default-src 'none'; script-src ${script}; style-src ${style}; img-src 'self' data:; ` +
      "manifest-src 'self'; worker-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
  }
  // connect-src : la même origine pour les requêtes, et son adresse en wss:// pour le temps réel (certains navigateurs
  // n'étendent pas 'self' aux WebSocket)
  const local = /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(hote);
  return `${cspConsole.base}; connect-src 'self' wss://${hote}` + (local ? ` ws://${hote}` : "");
}

// Requêtes que ce Worker traite SANS réveiller le Durable Object (page console, /donnees = visiteurs du site, refus 401 /
// 429, 404). Elles comptent dans le quota quotidien du WORKER (100 000) mais le Durable Object ne les voit pas. On les
// compte ici et on les lui remet avec la prochaine requête qui le réveille (en-tête X-Hors-Relais, toujours réécrit).
// C'est un MINIMUM : la mémoire d'un isolat est perdue quand Cloudflare le recycle, et plusieurs isolats peuvent tourner
// en même temps (chacun compte les siens).
let horsRelais = 0;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const p = url.pathname;

    if (request.method === "GET" && (p === "/" || p === "/console")) {
      horsRelais++;
      return new Response(PAGE_CONSOLE, {
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-cache",
          "Content-Security-Policy": await csp(url.host),
          "X-Content-Type-Options": "nosniff",
          "Referrer-Policy": "no-referrer",
          "X-Robots-Tag": "noindex",
          "Strict-Transport-Security": HSTS,
        },
      });
    }

    if (request.method === "GET") {
      const pwa = reponsePwa(p);   // manifeste, icônes, service worker : publics, sans réveiller le Durable Object
      if (pwa) { horsRelais++; return pwa; }
    }

    if (p === "/donnees" && (request.method === "GET" || request.method === "OPTIONS")) {
      horsRelais++;
      return donnees(request, env, url);
    }

    // carte et console : tout passe par le Durable Object. La carte qui présente le BON jeton n'est jamais freinée par
    // la limite par adresse IP : sur eduroam, des centaines d'appareils partagent son adresse publique, et n'importe
    // qui pourrait sinon épuiser cette limite pour la couper du relais.
    if (p.startsWith("/carte/") || p.startsWith("/api/")) {
      // Console sans jeton de session bien formé (robot, page d'une très vieille version) : refusée ici, sans réveiller
      // le Durable Object (chaque requête qui l'atteint compte dans son quota quotidien). Un tel jeton ne peut de
      // toute façon jamais être valide.
      // (WebSocket : le navigateur ne peut pas ajouter d'en-tête Authorization, le jeton voyage dans le sous-protocole
      // « jeton.<64 hexa> » ; il est remis ici en en-tête, comme pour toute autre requête de la console)
      const sousProtocoles = (request.headers.get("Sec-WebSocket-Protocol") || "").split(",").map((x) => x.trim());
      const jetonWs = p === "/api/ws" && request.headers.get("Upgrade") === "websocket"
        ? (sousProtocoles.find((x) => x.startsWith("jeton.")) || "").slice(6) : "";
      if (p.startsWith("/api/") && p !== "/api/connexion" && !/^[0-9a-f]{64}$/.test(jetonWs || porteur(request))) {
        horsRelais++;
        return json({ erreur: "session expirée : reconnectez-vous" }, 401);
      }
      const carteAuthentifiee = p.startsWith("/carte/") && (await secretEgal(porteur(request), env.JETON_CARTE));
      if (!carteAuthentifiee && await tropDeRequetes(env.LIMITE, ipClient(request))) {
        horsRelais++;
        return json({ erreur: "trop de requêtes : réessayez dans une minute" }, 429, { "Retry-After": "60" });
      }
      // Carte avec un mauvais jeton : refusée ici, sans réveiller le Durable Object (qui compte chaque requête dans son
      // quota et écrit en base à chaque échec). La limite par adresse IP ci-dessus freine déjà les essais.
      if (p.startsWith("/carte/") && !carteAuthentifiee) {
        horsRelais++;
        return json({ erreur: "jeton refusé" }, 401);
      }
      // Le compte « hors relais » part avec cette requête (remis à zéro ici, restitué si le Durable Object ne répond pas).
      const aRemettre = horsRelais;
      horsRelais = 0;
      try {
        const entetes = new Headers(request.headers);
        entetes.set("X-Hors-Relais", String(aRemettre));   // set : écrase toute valeur envoyée par le client
        if (jetonWs) entetes.set("Authorization", "Bearer " + jetonWs);
        return await env.RELAIS.get(env.RELAIS.idFromName("carte")).fetch(new Request(request, { headers: entetes }));
      } catch {
        horsRelais += aRemettre + 1;   // + cette requête : le Worker l'a traitée, le Durable Object ne l'a pas comptée
        // le plus souvent : quota quotidien des Durable Objects épuisé (offre gratuite), jusqu'à 00:00 UTC. 503 : la
        // carte espace alors ses échanges (jusqu'à 5 min), la console affiche ce message.
        return json({ erreur: "relais indisponible : quota Cloudflare du jour atteint (remise à zéro à 00:00 UTC) ou panne passagère" },
                    503, { "Retry-After": "300" });
      }
    }
    horsRelais++;
    return new Response("Introuvable", { status: 404 });
  },
};

// Un seul Durable Object (« carte ») : journal, commandes en attente, état, sessions, essais refusés (SQLite).
// Toute requête SQL passe par q(), qui compte les lignes lues et écrites (facturées par Cloudflare) pour les paliers
// du quota (voir QUOTAS). Ce qui change à chaque échange (dernière visite de la carte, console ouverte) reste en
// mémoire : avant, chaque échange relisait et réécrivait 4 lignes de la table etat, et le nettoyage du journal relisait
// tout le journal (jusqu'à 5000 lignes) toutes les 2 s quand la console était ouverte.
export class Relais {
  constructor(state, env) {
    this.env = env;
    this.ctx = state;
    this.sql = state.storage.sql;
    // « ping » du navigateur : la réponse est donnée sans réveiller le Durable Object (gratuit), elle garde le WebSocket ouvert
    state.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
    this.conso = { requetes: 0, lectures: 0, ecritures: 0, horsRelais: 0 };
    // (par q() : les lignes lues par ces vérifications, refaites à chaque réveil, sont comptées elles aussi)
    this.q(`CREATE TABLE IF NOT EXISTS lignes (id INTEGER PRIMARY KEY AUTOINCREMENT, t INTEGER, txt TEXT)`);
    this.q(`CREATE TABLE IF NOT EXISTS commandes (id INTEGER PRIMARY KEY AUTOINCREMENT, texte TEXT, cree INTEGER)`);
    this.q(`CREATE TABLE IF NOT EXISTS etat (cle TEXT PRIMARY KEY, valeur TEXT)`);
    // commandes planifiées depuis la console : « dans N min », « à HH:MM » une fois, « chaque jour à HH:MM »
    this.q(`CREATE TABLE IF NOT EXISTS planif (id INTEGER PRIMARY KEY AUTOINCREMENT, c TEXT, mode TEXT, heure TEXT,
                   fuseau TEXT, prochaine INTEGER, cree INTEGER)`);
    this.q(`CREATE TABLE IF NOT EXISTS echecs (ip TEXT PRIMARY KEY, n INTEGER, depuis INTEGER)`);
    // on ne garde que l'EMPREINTE du jeton de session : une fuite de la base ne donne accès à rien
    this.q(`CREATE TABLE IF NOT EXISTS sessions (empreinte TEXT PRIMARY KEY, cree INTEGER, expire INTEGER,
                   mdp TEXT, ip TEXT, appareil TEXT)`);
    // table etat relue UNE fois : version et démarrage de la carte, et « memoire » (compteurs du quota du jour,
    // dernière visite de la carte, dernier nettoyage), gardée toutes les SAUVEGARDE_MS
    this.etat = {};
    for (const r of this.q("SELECT cle, valeur FROM etat")) this.etat[r.cle] = r.valeur;
    let m = {};
    try { m = JSON.parse(this.etat.memoire || "{}") || {}; } catch {}
    this.jour = typeof m.jour === "string" ? m.jour : "";
    for (const k of Object.keys(this.conso)) this.conso[k] += Number(m[k]) || 0;
    this.vue = Number(m.vue) || Number(this.etat.vue) || 0;          // (anciennes versions : clé « vue » à part)
    this.uptime = Number(m.uptime) || Number(this.etat.uptime) || 0;
    this.purge = Number(m.purge) || 0;
    this.lignesSautees = Number(m.sautees) || 0;
    // Frise et suivi de mise à jour : gardés avec le reste (voir sauver). Au repos, la carte réveille le Durable Object
    // toutes les 20 s et il s'endort entre deux échanges : sans ça, la console ouverte ne verrait ni les derniers
    // échanges ni le rythme de la carte avant le suivant.
    this.echanges = Array.isArray(m.ech) ? m.ech.filter(Number.isFinite).slice(-ECHANGES_GARDES) : [];
    this.rythmeCarte = Number(m.ry) || 0;
    this.maj = m.maj && typeof m.maj === "object" ? m.maj : null;
    // Historiques gardés avec le reste (aucune écriture de plus) : commandes de la console, mises à jour, et les
    // derniers échanges avec leur durée et la force du Wi-Fi (page « Réseau »)
    this.histoCmd = Array.isArray(m.hc) ? m.hc.filter((x) => x && typeof x === "object").slice(-HISTO_CMD_GARDE) : [];
    this.histoMaj = Array.isArray(m.hm) ? m.hm.filter((x) => x && typeof x === "object").slice(-HISTO_MAJ_GARDE) : [];
    this.reseau = Array.isArray(m.res) ? m.res.filter((x) => Array.isArray(x) && x.length >= 3 && x.every(Number.isFinite)).slice(-RESEAU_GARDE) : [];
    this.planifiees = this.q("SELECT id, c, mode, heure, fuseau, prochaine FROM planif ORDER BY prochaine");
    this.dernierePoussee = 0;
    this.messagesWs = 0;
    this.consoleVue = Number(m.cv) || 0;   // dernière requête de la page console (gardée avec le reste : la « veille »
                                           // de la carte en dépend même si le Durable Object s'est endormi entre-temps)
    this.derniereCommande = 0;   // dernière commande envoyée depuis la console
    this.sauve = Date.now();
    this.nouvelle = true;        // instance fraîchement réveillée : sa 1re requête sauvegarde tout de suite (voir fetch)
    // clés des anciennes versions, réécrites à chaque échange : supprimées une fois pour toutes
    const anciennes = ["vue", "uptime", "console"].filter((k) => k in this.etat);
    if (anciennes.length) {
      this.q(`DELETE FROM etat WHERE cle IN (${anciennes.map(() => "?").join(",")})`, ...anciennes);
      for (const k of anciennes) delete this.etat[k];
    }
    this.jourCourant(Date.now());
  }

  // Toutes les requêtes SQL passent par ici : lignes lues et écrites comptées pour le quota du jour.
  q(requete, ...params) {
    const c = this.sql.exec(requete, ...params);
    const r = c.toArray();
    this.conso.lectures += Number(c.rowsRead) || 0;
    this.conso.ecritures += Number(c.rowsWritten) || 0;
    return r;
  }
  // Clé de la table etat : écrite seulement si elle change.
  ecrire(cle, valeur) {
    valeur = String(valeur);
    if (this.etat[cle] === valeur) return;
    this.etat[cle] = valeur;
    this.q("INSERT INTO etat (cle, valeur) VALUES (?, ?) ON CONFLICT(cle) DO UPDATE SET valeur = excluded.valeur", cle, valeur);
  }
  // Lignes du journal ajoutées en UNE requête (le compteur AUTOINCREMENT n'est réécrit qu'une fois, pas à chaque ligne).
  ajouterLignes(liste) {
    if (!liste.length) return;
    const donnees = JSON.stringify(liste.map(([t, txt]) => [Math.round(Number(t)) || 0, String(txt).slice(0, 500)]));
    this.q("INSERT INTO lignes (t, txt) SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]') " +
           "FROM json_each(?) ORDER BY CAST(key AS INTEGER)", donnees);
  }
  ajouterLigne(t, txt) { this.ajouterLignes([[t, txt]]); }

  // ---- quota du jour (remis à zéro à 00:00 UTC, comme celui de Cloudflare)
  jourCourant(maintenant) {
    const j = new Date(maintenant).toISOString().slice(0, 10);
    if (j === this.jour) return;
    const sautees = this.jour ? this.lignesSautees : 0;
    this.jour = j;
    this.conso = { requetes: 0, lectures: 0, ecritures: 0, horsRelais: 0 };
    this.lignesSautees = 0;
    if (sautees > 0) this.ajouterLigne(maintenant, `[… ${sautees} ligne(s) de la carte non gardée(s) hier : quota d'écritures Cloudflare presque atteint]`);
    this.sauver(maintenant, true);
  }
  parts() {
    // Worker = requêtes qui ont réveillé le Durable Object (comptées par lui) + celles que le Worker a traitées seul
    // (horsRelais : un MINIMUM, voir le compteur du Worker plus haut)
    return { requetes: this.conso.requetes / QUOTAS.requetes, lectures: this.conso.lectures / QUOTAS.lectures,
             ecritures: this.conso.ecritures / QUOTAS.ecritures,
             worker: (this.conso.requetes + this.conso.horsRelais) / QUOTAS.worker };
  }
  // 0 : normal | 1 : économie | 2 : sobre (voir QUOTAS)
  niveau() {
    const p = this.parts();
    const max = Math.max(p.requetes, p.lectures, p.ecritures, p.worker);
    return max >= SEUIL_SOBRE ? 2 : max >= SEUIL_ECONOMIE ? 1 : 0;
  }
  sauver(maintenant, force = false) {
    if (!force && maintenant - this.sauve < SAUVEGARDE_MS) return;
    this.sauve = maintenant;
    // ech (derniers échanges, 12 suffisent au repos), ry (rythme annoncé), maj (suivi de mise à jour) : dans la même
    // ligne, donc sans écriture de plus
    this.ecrire("memoire", JSON.stringify({ jour: this.jour, ...this.conso, vue: this.vue, uptime: this.uptime,
                                            purge: this.purge, sautees: this.lignesSautees,
                                            ech: this.echanges.slice(-12), ry: this.rythmeCarte, maj: this.maj,
                                            cv: this.consoleVue, hc: this.histoCmd, hm: this.histoMaj,
                                            res: this.reseau.slice(-RESEAU_SAUVE) }));
  }

  // ---- nettoyage du journal, une fois par heure. Les deux requêtes suivent l'ordre des lignes (clé primaire) : elles
  // ne lisent que les lignes effacées, pas tout le journal.
  purger(maintenant) {
    if (maintenant - this.purge < PURGE_MS) return;
    this.purge = maintenant;
    this.q("DELETE FROM lignes WHERE id <= (SELECT MAX(id) FROM lignes) - ?", LIGNES_GARDEES);
    this.q("DELETE FROM lignes WHERE id < COALESCE((SELECT id FROM lignes WHERE t >= ? ORDER BY id LIMIT 1), " +
           "(SELECT MAX(id) + 1 FROM lignes))", maintenant - DUREE_GARDEE_MS);
  }

  // ---- anti-devinette : 10 secrets faux = 15 min de blocage (compteurs séparés carte / console)
  estBloque(cle, maintenant) {
    const r = this.q("SELECT n, depuis FROM echecs WHERE ip = ?", cle);
    return r.length > 0 && maintenant - r[0].depuis < BLOCAGE_MS && r[0].n >= ESSAIS_MAX;
  }
  noterEchec(cle, maintenant, quoi) {
    const r = this.q("SELECT n, depuis FROM echecs WHERE ip = ?", cle);
    const actif = r.length > 0 && maintenant - r[0].depuis < BLOCAGE_MS;
    const n = actif ? r[0].n + 1 : 1;
    if (!actif) this.q("INSERT OR REPLACE INTO echecs (ip, n, depuis) VALUES (?, 1, ?)", cle, maintenant);
    else if (n === ESSAIS_MAX) this.q("UPDATE echecs SET n = ?, depuis = ? WHERE ip = ?", n, maintenant, cle); // 15 min à partir de maintenant
    else this.q("UPDATE echecs SET n = ? WHERE ip = ?", n, cle);
    this.q("DELETE FROM echecs WHERE depuis < ?", maintenant - BLOCAGE_MS);
    if (n === ESSAIS_MAX) this.ajouterLigne(maintenant, `[sécurité] ${ESSAIS_MAX} ${quoi} refusés depuis ${cle.split(" ")[1]} : accès bloqué 15 min`);
    // Toutes adresses confondues : beaucoup d'essais en une heure = quelqu'un essaie depuis de nombreuses adresses
    // (le blocage par adresse ne l'arrête pas). Une alerte par heure au plus dans le journal.
    if (!this.alerte || maintenant - this.alerte.debut > 3600000) this.alerte = { debut: maintenant, n: 0, dit: false };
    this.alerte.n++;
    if (this.alerte.n >= ALERTE_ESSAIS_HEURE && !this.alerte.dit) {
      this.alerte.dit = true;
      this.ajouterLigne(maintenant, `[sécurité] ${this.alerte.n} secrets refusés en moins d'1 h, toutes adresses confondues : ` +
        "attaque probable. Vérifiez que le mot de passe de la console est long et aléatoire.");
    }
  }

  // ---- sessions de la console
  async empreinteMdp() {
    this.empMdp ||= (await empreinteHex("console:" + this.env.MOT_DE_PASSE_CONSOLE)).slice(0, 32);   // (le mot de passe ne change qu'avec un déploiement)
    return this.empMdp;
  }
  async session(jeton, maintenant) {
    const mdp = this.env.MOT_DE_PASSE_CONSOLE;
    if (typeof mdp !== "string" || mdp.length < 16 || !/^[0-9a-f]{64}$/.test(jeton)) return null;
    const e = await empreinteHex(jeton);
    const r = this.q("SELECT empreinte, expire, mdp FROM sessions WHERE empreinte = ?", e);
    // mot de passe changé depuis l'ouverture de la session : elle ne vaut plus rien
    if (!r.length || r[0].expire < maintenant || r[0].mdp !== await this.empreinteMdp()) return null;
    return r[0];
  }

  async fetch(request) {
    const maintenant = Date.now();
    this.jourCourant(maintenant);
    this.conso.requetes++;
    // Requêtes traitées par le Worker sans venir jusqu'ici depuis son dernier passage : l'en-tête est TOUJOURS réécrit
    // par le Worker (un client ne peut pas fausser le compteur) ; borné pour qu'une valeur absurde reste inoffensive.
    this.conso.horsRelais += Math.min(Math.max(Math.floor(Number(request.headers.get("X-Hors-Relais")) || 0), 0), 100000);
    // Le Durable Object s'endort ~10 s après la dernière requête et sa mémoire est perdue : une instance qui vient
    // d'être réveillée sauvegarde donc DÈS sa 1re requête (sinon, avec un échange de la carte toutes les 30 s, les
    // compteurs ne seraient jamais enregistrés et le pourcentage affiché resterait très en dessous du réel). Ensuite,
    // une instance restée en mémoire (console ouverte) sauvegarde au plus toutes les SAUVEGARDE_MS.
    const premiere = this.nouvelle;
    this.nouvelle = false;
    try {
      return await this.traiter(request, maintenant);
    } finally {
      this.sauver(Date.now(), premiere);
    }
  }

  async traiter(request, maintenant) {
    const url = new URL(request.url);
    const p = url.pathname;
    const ip = ipClient(request);

    // ================= la carte
    if (p.startsWith("/carte/")) {
      // Le jeton de la carte est testé AVANT le blocage : quelqu'un qui partage l'adresse IP de la carte (eduroam)
      // et envoie 10 faux jetons bloque son adresse, mais pas la vraie carte. (Jeton de 16 caractères aléatoires ou
      // plus : impossible à deviner, même sans blocage ; le blocage ne sert qu'à freiner les essais.)
      const cle = "carte " + ip;
      if (!(await secretEgal(porteur(request), this.env.JETON_CARTE))) {
        if (this.estBloque(cle, maintenant)) return json({ erreur: "trop d'essais : réessayez dans 15 min" }, 429);
        this.noterEchec(cle, maintenant, "jetons de carte");
        return json({ erreur: "jeton refusé" }, 401);
      }
      if (p === "/carte/sync" && request.method === "POST") return this.sync(request, maintenant);
      if (p === "/carte/manifeste" && request.method === "GET") {
        let m;
        try { m = await manifeste(this.env); } catch { return json({ erreur: "GitHub injoignable" }, 502); }
        // « essai=1 » (maj debit) : pas d'état de mise à jour dans la console, c'est seulement un test de débit
        if (url.searchParams.get("essai") !== "1") this.noterVerification(m, maintenant);
        return m ? json(m) : json({ erreur: "pas de release avec firmware.json" }, 404);
      }
      // La carte annonce la fin de la vérification de signature, juste avant d'effacer son emplacement (2 à 10 s sans
      // aucun échange) : sans ce signal, la console resterait sur « Vérification » jusqu'au début du téléchargement.
      if (p === "/carte/maj-etape" && request.method === "GET") {
        if (url.searchParams.get("e") === "preparation") this.noterPreparation(maintenant);
        return json({ ok: true });
      }
      if (p === "/carte/firmware" && request.method === "GET") {
        const tag = url.searchParams.get("tag") || "";
        if (!/^v\d{1,12}$/.test(tag)) return json({ erreur: "tag invalide" }, 400);
        // Par tranches (&de=octet de départ&n=taille) : chaque tranche n'est demandée qu'une fois la précédente reçue et
        // écrite par la carte, donc la barre de la console suit ce que la carte a VRAIMENT reçu (en un seul flux, Cloudflare
        // met le fichier en mémoire tampon en une seconde et la barre sautait de 0 à 100 %). Sans « de » : un seul flux.
        if (url.searchParams.get("essai") === "1" && url.searchParams.has("de")) return this.firmwareEssai(tag, Number(url.searchParams.get("de")), Number(url.searchParams.get("n")));
        if (url.searchParams.has("de")) return this.firmwareTranche(tag, Number(url.searchParams.get("de")), Number(url.searchParams.get("n")), maintenant);
        // Cartes de la version 2612121404 à 2612121954 : après trois tranches lentes, elles demandent « le reste » en un seul
        // flux, SANS « de », mais lisent alors le fichier depuis le début. Si des tranches de ce tag viennent d'être servies
        // (image en mémoire), on donne vraiment le reste, à partir de l'octet où la dernière s'est arrêtée.
        const f = this.finTranche;
        if (f && f.tag === tag && this.imageFw && this.imageFw.tag === tag && maintenant - f.t < 120000 && f.fin < this.imageFw.octets.length)
          return this.firmwareTranche(tag, f.fin, this.imageFw.octets.length - f.fin, maintenant);
        let r;
        try { r = await telechargerRelease(this.env, tag, "firmware.bin"); } catch { return json({ erreur: "GitHub injoignable" }, 502); }
        if (!r.ok) return json({ erreur: "firmware.bin introuvable" }, 404);
        // relayé tel quel (la carte vérifie l'empreinte, la signature et la version) ; la taille aide la carte
        const h = new Headers({ "Content-Type": "application/octet-stream", "Cache-Control": "no-store" });
        const n = r.headers.get("Content-Length");
        if (n) h.set("Content-Length", n);
        // Pendant le téléchargement, la carte ne peut rien envoyer d'autre (une seule connexion HTTPS à la fois) : c'est
        // le relais qui compte les octets qui passent, et la console affiche la progression sans rien coûter à la carte.
        let flux = this.suivreTelechargement(r.body, tag, Number(n) || 0, maintenant);
        if (Number(n) > 0) {
          // taille connue : elle reste annoncée à la carte (sans elle, la réponse partirait en morceaux « chunked »)
          const fixe = new FixedLengthStream(Number(n));
          flux.pipeTo(fixe.writable).catch(() => {});
          flux = fixe.readable;
        }
        return new Response(flux, { status: 200, headers: h });
      }
      return json({ erreur: "inconnu" }, 404);
    }

    // ================= la page console
    if (p.startsWith("/api/")) {
      const cle = "console " + ip;

      // ---- connexion : le mot de passe ne sert qu'ici, la page reçoit un jeton de session
      if (p === "/api/connexion" && request.method === "POST") {
        if (this.estBloque(cle, maintenant)) return json({ erreur: "trop d'essais : réessayez dans 15 min" }, 429);
        // L'essai est compté AVANT toute attente (lecture du corps, calcul d'empreinte) : pendant ces attentes, d'autres
        // requêtes peuvent passer ; comptées après, une rafale dépasserait les 10 essais. Effacé si c'est le bon.
        this.noterEchec(cle, maintenant, "mots de passe");
        let corps = {};
        try { corps = await request.json(); } catch {}
        if (!(await secretEgal(corps && corps.mdp, this.env.MOT_DE_PASSE_CONSOLE))) {
          return json({ erreur: "mot de passe refusé" }, 401);
        }
        this.q("DELETE FROM echecs WHERE ip = ?", cle);
        const jeton = [...crypto.getRandomValues(new Uint8Array(32))].map((o) => o.toString(16).padStart(2, "0")).join("");
        const duree = corps.souvenir === true ? SESSION_LONGUE_MS : SESSION_COURTE_MS;
        const app = appareil(request.headers.get("User-Agent") || "");
        this.q("INSERT INTO sessions (empreinte, cree, expire, mdp, ip, appareil) VALUES (?, ?, ?, ?, ?, ?)",
          await empreinteHex(jeton), maintenant, maintenant + duree, await this.empreinteMdp(), ip, app);
        this.q("DELETE FROM sessions WHERE expire < ?", maintenant);
        this.q("DELETE FROM sessions WHERE empreinte NOT IN (SELECT empreinte FROM sessions ORDER BY cree DESC LIMIT ?)", SESSIONS_MAX);
        this.ajouterLigne(maintenant, `» connexion à la console (${ip}, ${app})`);
        return json({ jeton, expire: maintenant + duree });
      }

      // Session : jeton aléatoire de 256 bits, impossible à deviner. Une session VALIDE passe toujours, même depuis une
      // adresse bloquée (adresse partagée avec quelqu'un qui essaie des mots de passe) ; les jetons faux sont comptés.
      const jeton = porteur(request);
      const s = await this.session(jeton, maintenant);
      if (!s) {
        if (this.estBloque(cle, maintenant)) return json({ erreur: "trop d'essais : réessayez dans 15 min" }, 429);
        this.noterEchec(cle, maintenant, "jetons de session");
        return json({ erreur: "session expirée : reconnectez-vous" }, 401);
      }
      const qui = `${ip}, ${appareil(request.headers.get("User-Agent") || "")}`;

      if (p === "/api/deconnexion" && request.method === "POST") {
        let corps = {};
        try { corps = await request.json(); } catch {}
        if (corps.partout === true) {
          this.q("DELETE FROM sessions");
          this.ajouterLigne(maintenant, `» tous les appareils déconnectés de la console (${qui})`);
          this.fermerWebSockets(null);
        } else {
          this.q("DELETE FROM sessions WHERE empreinte = ?", s.empreinte);
          this.fermerWebSockets(s.empreinte);
        }
        return json({ ok: true });
      }

      if (p === "/api/manifeste" && request.method === "GET") {
        let m;
        try { m = await manifeste(this.env); } catch { return json({ erreur: "GitHub injoignable" }, 502); }
        return m ? json({ version: m.version, tag: m.tag, taille: m.taille }) : json({ erreur: "aucune release avec firmware.json" }, 404);
      }

      // ---- temps réel : la console ouvre un WebSocket, le relais lui pousse chaque changement (voir diffuser)
      if (p === "/api/ws" && request.headers.get("Upgrade") === "websocket") {
        if (this.ctx.getWebSockets().length >= WEBSOCKETS_MAX) return json({ erreur: "trop de consoles ouvertes" }, 429);
        await this.empreinteMdp();   // (en cache pour les vérifications de session des poussées suivantes)
        const [client, serveur] = Object.values(new WebSocketPair());
        this.ctx.acceptWebSocket(serveur);
        serveur.serializeAttachment({ e: s.empreinte, a: Number(url.searchParams.get("apres")) || 0, v: maintenant, r: 0 });
        this.consoleVue = maintenant;
        this.pousser(serveur, maintenant);
        return new Response(null, { status: 101, webSocket: client, headers: { "Sec-WebSocket-Protocol": "mair" } });
      }

      // ---- la page console lit le journal (et signale qu'elle est ouverte) : secours quand le WebSocket ne s'ouvre pas
      if (p === "/api/journal" && request.method === "GET") {
        this.consoleVue = maintenant;
        return json(this.etatConsole(Number(url.searchParams.get("apres")) || 0, maintenant, url.searchParams.get("reseau") === "1"));
      }

      // ---- une commande tapée dans la console
      if (p === "/api/commande" && request.method === "POST") {
        let corps;
        try { corps = await request.json(); } catch { return json({ erreur: "requête illisible" }, 400); }
        const texte = normaliser((corps && corps.texte) || "");
        const refus = refusCommande(texte);
        if (refus) return json({ erreur: refus.erreur }, refus.statut);
        // Jamais deux exécutions pour un seul appui : (1) une requête rejouée (même « rid » : nouvelle tentative du navigateur,
        // réseau instable) est acquittée sans rien refaire ; (2) une commande identique déjà en attente (double clic) n'est pas
        // empilée une 2e fois, sauf le changement de page, où plusieurs appuis rapides sont voulus.
        const rid = typeof corps.rid === "string" && /^[\w-]{8,40}$/.test(corps.rid) ? corps.rid : "";
        this.ridsVus ||= new Map();
        for (const [r, t] of this.ridsVus) if (maintenant - t > 120000) this.ridsVus.delete(r);
        if (rid && this.ridsVus.has(rid)) return json({ ok: true, doublon: true });
        if (!/^page (suivante|precedente)$/.test(texte) && this.q("SELECT COUNT(*) AS n FROM commandes WHERE texte = ?", texte)[0].n > 0) {
          if (rid) this.ridsVus.set(rid, maintenant);
          return json({ ok: true, doublon: true });
        }
        if (rid) this.ridsVus.set(rid, maintenant);
        const n = this.q("SELECT COUNT(*) AS n FROM commandes")[0].n;
        if (n >= MAX_COMMANDES_ATTENTE) return json({ erreur: "déjà trop de commandes en attente" }, 429);
        const idCmd = this.q("INSERT INTO commandes (texte, cree) VALUES (?, ?) RETURNING id", texte, maintenant)[0].id;
        this.ajouterLigne(maintenant, `» ${texte}   (console : ${qui})`);
        this.noterCommande(idCmd, texte, maintenant, appareil(request.headers.get("User-Agent") || ""), false);
        this.consoleVue = this.derniereCommande = maintenant;
        this.diffuser(maintenant, true);
        return json({ ok: true });
      }

      // ---- commandes planifiées
      if (p === "/api/planifier" && request.method === "POST") {
        let corps;
        try { corps = await request.json(); } catch { return json({ erreur: "requête illisible" }, 400); }
        const texte = normaliser((corps && corps.texte) || "");
        const refus = refusCommande(texte);
        if (refus) return json({ erreur: refus.erreur }, refus.statut);
        if (this.planifiees.length >= PLANIF_MAX) return json({ erreur: `déjà ${PLANIF_MAX} commandes planifiées` }, 429);
        const mode = corps.mode;
        let prochaine = null, heure = "", fuseau = "";
        if (mode === "dans") {
          const min = Math.floor(Number(corps.dans));
          if (!(min >= 1 && min <= 1440)) return json({ erreur: "délai de 1 à 1440 minutes" }, 400);
          prochaine = maintenant + min * 60000;
        } else if (mode === "une" || mode === "jour") {
          heure = String(corps.heure || ""); fuseau = String(corps.fuseau || "Europe/Paris");
          prochaine = prochaineHeure(heure, fuseau, maintenant);
          if (prochaine === null) return json({ erreur: "heure (HH:MM) ou fuseau horaire non valable" }, 400);
        } else return json({ erreur: "mode inconnu" }, 400);
        this.q("INSERT INTO planif (c, mode, heure, fuseau, prochaine, cree) VALUES (?, ?, ?, ?, ?, ?)", texte, mode, heure, fuseau, prochaine, maintenant);
        this.ajouterLigne(maintenant, `» planification : « ${texte} » ${this.texteQuand(mode, heure, fuseau, prochaine)}   (console : ${qui})`);
        await this.relirePlanif();
        this.diffuser(maintenant, true);
        return json({ ok: true });
      }
      if (p === "/api/planifier/supprimer" && request.method === "POST") {
        let corps = {};
        try { corps = await request.json(); } catch {}
        const id = Number(corps.id);
        const ligne = Number.isInteger(id) ? this.q("SELECT c FROM planif WHERE id = ?", id)[0] : null;
        if (!ligne) return json({ erreur: "planification introuvable" }, 404);
        this.q("DELETE FROM planif WHERE id = ?", id);
        this.ajouterLigne(maintenant, `» planification annulée : « ${ligne.c} »   (console : ${qui})`);
        await this.relirePlanif();
        this.diffuser(maintenant, true);
        return json({ ok: true });
      }

      // ---- vider le journal affiché (une trace reste : qui l'a vidé, quand)
      if (p === "/api/effacer" && request.method === "POST") {
        this.q("DELETE FROM lignes");
        this.ajouterLigne(maintenant, `── journal vidé depuis la console (${qui}) ──`);
        this.diffuser(maintenant, true);
        return json({ ok: true });
      }
      return json({ erreur: "inconnu" }, 404);
    }
    return json({ erreur: "inconnu" }, 404);
  }

  // ---- la carte envoie un paquet du journal
  async sync(request, maintenant) {
    if (Number(request.headers.get("Content-Length")) > MAX_OCTETS_PAR_ENVOI) return json({ erreur: "paquet trop gros" }, 413);
    const millis = Number(request.headers.get("X-Millis")) || 0;
    const boot = (request.headers.get("X-Boot") || "").slice(0, 32);
    const version = (request.headers.get("X-Version") || "").slice(0, 32);
    const perdues = Number(request.headers.get("X-Perdues")) || 0;
    // durée du PRÉCÉDENT échange (ms, mesurée par la carte) et force du Wi-Fi (dBm) : page « Réseau » de la console
    const rtt = Math.min(Math.max(Math.round(Number(request.headers.get("X-Rtt")) || 0), 0), 60000);
    const rssiBrut = Math.round(Number(request.headers.get("X-Rssi")) || 0);
    const rssi = rssiBrut >= -120 && rssiBrut < 0 ? rssiBrut : 0;
    const texte = (await request.text()).slice(-MAX_OCTETS_PAR_ENVOI);
    const aGarder = [];
    if (boot && boot !== this.etat.boot) {
      aGarder.push([maintenant - millis, `── démarrage de la carte (version ${version}) ──`]);
      // Redémarrage qui suit une mise à jour suivie ici : nouvelle version = installée (reste à la valider) ;
      // même version qu'avant = la carte est revenue à l'ancienne.
      const m = this.maj;
      if (m && (["preparation", "telechargement", "installation"].includes(m.etape) || (m.etape === "echec" && m.provisoire))) {
        m.tRedemarrage = maintenant - millis;
        m.tReconnexion = maintenant;
        m.etape = String(m.version) === version ? "redemarree" : "echec";
        delete m.provisoire;
        if (m.etape === "echec") m.raison = `la carte a redémarré en version ${version || "?"}`;
        else delete m.raison;
        m.t = maintenant;
      }
      this.ecrire("boot", boot);
      // 1er échange réussi après ce démarrage = « reliée au relais depuis » (le démarrage, lui, est daté par millis :
      // l'écart entre les deux est le temps pris par le Wi-Fi, l'heure NTP et la connexion TLS)
      this.ecrire("liaison", maintenant);
    }
    if (perdues > 0) aGarder.push([maintenant, `[… ${perdues} ligne(s) perdue(s) : journal plein sur la carte]`]);
    const lignes = texte.split("\n").filter((l) => l.length > 0).slice(-MAX_LIGNES_PAR_ENVOI);
    // Quota d'écritures presque atteint : le journal de la carte n'est plus gardé jusqu'au lendemain (une ligne le
    // dit), sauf la minute qui suit une commande de la console, pour qu'on en voie la réponse.
    const garder = this.parts().ecritures < SEUIL_SOBRE || maintenant - this.derniereCommande < GARDE_APRES_COMMANDE_MS;
    if (garder) {
      for (const l of lignes) {
        const tab = l.indexOf("\t");
        const ms = tab > 0 ? Number(l.slice(0, tab)) : NaN;
        const t = Number.isFinite(ms) && ms >= 0 && ms <= millis ? maintenant - (millis - ms) : maintenant;
        aGarder.push([t, ligneCarte(tab > 0 ? l.slice(tab + 1) : l)]);
      }
    } else if (lignes.length) {
      if (this.lignesSautees === 0)
        aGarder.push([maintenant, "[… journal de la carte suspendu jusqu'à 00:00 UTC : quota d'écritures Cloudflare du jour " +
                                  "presque atteint (les commandes et leurs réponses passent toujours)]"]);
      this.lignesSautees += lignes.length;
    }
    // Nouvelle version validée ou abandonnée par la carte (lignes de surveillerOta / retourAncienneVersion) : lues même
    // quand le journal n'est pas gardé (quota), pour que la console termine le suivi de la mise à jour.
    this.suivreJournalMaj(lignes, maintenant);
    const m = this.maj;
    if (m && m.etape === "redemarree") {
      for (const l of lignes) {
        if (/Nouvelle version \d+ validée/.test(l)) { m.etape = "validee"; m.t = maintenant; break; }
        if (/Nouvelle version en échec/.test(l)) { m.etape = "echec"; m.raison = "retour à l'ancienne version"; m.t = maintenant; break; }
      }
    }
    this.ajouterLignes(aGarder);
    this.purger(maintenant);
    this.vue = maintenant;
    this.echanges.push(maintenant);
    if (this.echanges.length > ECHANGES_GARDES) this.echanges.splice(0, this.echanges.length - ECHANGES_GARDES);

    this.uptime = Math.round(millis / 1000);
    if (version) this.ecrire("version", version);
    // commandes en attente : remises UNE seule fois (si la réponse se perd, la commande est perdue, jamais doublée)
    const cmds = this.q("SELECT id, texte FROM commandes ORDER BY id");
    if (cmds.length) {
      this.q("DELETE FROM commandes WHERE id <= ?", cmds[cmds.length - 1].id);
      // historique : « prise par la carte » à cet instant ; sa réponse sera la 1re ligne du journal après la ligne l
      const l = this.q("SELECT MAX(id) AS m FROM lignes")[0].m || 0;
      for (const h of this.histoCmd) if (!h.p && h.i <= cmds[cmds.length - 1].id) { h.p = maintenant; h.l = l; }
    }
    this.noterFinMaj();
    // « presque direct » (un échange toutes les 2 s, 1 s juste après une commande) seulement hors mode économie ;
    // « veille » (5 s) : console vue dans les 3 dernières minutes (onglet caché un moment, page rechargée)
    const normal = this.niveau() === 0;
    const live = normal && maintenant - this.consoleVue < CONSOLE_LIVE_MS;
    const vite = live && (cmds.length > 0 || maintenant - (this.derniereCommande || 0) < RAPIDE_APRES_COMMANDE_MS);
    const veille = normal && !live && maintenant - this.consoleVue < CONSOLE_VEILLE_MS;
    const recente = Number(request.headers.get("X-Proto")) >= 2;
    this.rythmeCarte = rythmeAnnonce({ live, vite, veille, recente });
    // page « Réseau » : heure de l'échange, durée du précédent (ms), Wi-Fi (dBm), délai annoncé avant le suivant (ms)
    this.reseau.push([maintenant, rtt, rssi, this.rythmeCarte]);
    if (this.reseau.length > RESEAU_GARDE) this.reseau.splice(0, this.reseau.length - RESEAU_GARDE);
    // now : heure du relais (secondes UNIX), pour que la carte puisse régler son horloge quand AirCarto ne répond pas
    const reponse = { live, vite, veille, cmds: cmds.map((c) => c.texte), now: Math.floor(maintenant / 1000) };
    // calibrage : seulement pour une carte qui le connaît (en-tête X-Cal), et seulement s'il a changé pour elle
    const versionCarte = request.headers.get("X-Cal");
    if (versionCarte !== null) {
      const cal = calibragePourCarte(await this.calibrage(maintenant), version);
      if (cal) {
        reponse.calv = cal.v;
        if (versionCarte !== String(cal.v)) reponse.cal = cal;
      }
    }
    this.diffuser(maintenant);
    return json(reponse);
  }

  // ---- état complet de la console : ce que /api/journal rend, et ce que le relais pousse par WebSocket
  etatConsole(apres, maintenant, avecReseau) {
    let lignes;
    if (apres > 0) lignes = this.q("SELECT id, t, txt FROM lignes WHERE id > ? ORDER BY id LIMIT 1000", apres);
    else lignes = this.q("SELECT id, t, txt FROM lignes ORDER BY id DESC LIMIT 400").reverse();
    const attente = this.q("SELECT COUNT(*) AS n FROM commandes")[0].n;
    const parts = this.parts(), niveau = this.niveau();
    const maj = this.majVisible(maintenant);
    const rep = {
      lignes,
      carte: { vue: this.vue || null, version: this.etat.version || null, uptime: this.uptime,
               liaison: Number(this.etat.liaison) || null,
               // délai annoncé à la carte avant son prochain échange, et ses derniers échanges (frise de la console)
               rythme: this.rythmeCarte || null, delai: this.delaiCarte(), echanges: this.echanges },
      maj,
      commandesEnAttente: attente,
      maintenant,
      // la page règle son rythme sur celui-ci, et affiche le quota du jour (en %)
      rythme: RYTHME_CONSOLE_MS[niveau],
      quota: { niveau, requetes: Math.round(parts.requetes * 100), lectures: Math.round(parts.lectures * 100),
               ecritures: Math.round(parts.ecritures * 100), worker: Math.round(parts.worker * 100) },
      historique: { commandes: this.histoCmd, majs: this.histoMaj },
      planifiees: this.planifiees,
    };
    if (avecReseau) rep.reseau = this.reseau;
    return rep;
  }

  // ---- historique des commandes de la console
  noterCommande(id, texte, maintenant, app, planifiee) {
    this.histoCmd.push({ i: id, c: texte, t: maintenant, p: 0, l: 0, a: app, pl: planifiee });
    if (this.histoCmd.length > HISTO_CMD_GARDE) this.histoCmd.splice(0, this.histoCmd.length - HISTO_CMD_GARDE);
  }

  // ---- historique des mises à jour : une entrée quand une mise à jour se termine (validée ou échouée), une seule fois
  noterFinMaj() {
    const m = this.maj;
    if (!m || m.archive || m.provisoire || !["validee", "echec"].includes(m.etape)) return;
    m.archive = true;
    this.histoMaj.push({ v: m.version || 0, va: Number(m.versionAvant) || 0, tag: m.tag || "", ok: m.etape === "validee",
                         raison: m.raison || "", t0: m.tVerif || m.debut || 0, td: m.debut || 0, tf: m.tFin || 0,
                         tr: m.tRedemarrage || 0, tc: m.tReconnexion || 0, fin: m.t || 0, taille: m.total || 0, recu: m.recu || 0, tp: m.tPrep || 0 });
    if (this.histoMaj.length > HISTO_MAJ_GARDE) this.histoMaj.splice(0, this.histoMaj.length - HISTO_MAJ_GARDE);
  }

  // ---- temps réel : WebSocket « hibernation » (le Durable Object peut s'endormir sans les fermer)
  // Pousse l'état à toutes les consoles ouvertes, au plus toutes les DIFFUSION_MIN_MS (la dernière poussée retardée part
  // quand même, par un petit minuteur) ; force = tout de suite (commande envoyée, planification...).
  diffuser(maintenant, force = false) {
    const prises = this.ctx.getWebSockets();
    if (!prises.length) return;
    if (!force && maintenant - this.dernierePoussee < DIFFUSION_MIN_MS) {
      if (!this.minuteurPoussee) {
        this.minuteurPoussee = setTimeout(() => { this.minuteurPoussee = 0; this.diffuser(Date.now(), true); }, DIFFUSION_MIN_MS);
      }
      return;
    }
    this.dernierePoussee = maintenant;
    for (const ws of prises) this.pousser(ws, maintenant);
  }
  pousser(ws, maintenant) {
    let att;
    try { att = ws.deserializeAttachment() || {}; } catch { att = {}; }
    // la session peut avoir été fermée ailleurs (déconnexion, mot de passe changé, expiration) : contrôlée 1 fois par minute
    if (maintenant - (att.v || 0) >= 60000 || !att.e) {
      const r = att.e ? this.q("SELECT expire, mdp FROM sessions WHERE empreinte = ?", att.e) : [];
      if (!r.length || r[0].expire < maintenant || r[0].mdp !== this.empMdp) { try { ws.close(4401, "session expirée"); } catch {} return; }
      att.v = maintenant;
    }
    const rep = this.etatConsole(att.a || 0, maintenant, !!att.r);
    if (rep.lignes.length) att.a = rep.lignes[rep.lignes.length - 1].id;
    try { ws.serializeAttachment(att); ws.send(JSON.stringify(rep)); } catch {}
  }
  fermerWebSockets(empreinte) {
    for (const ws of this.ctx.getWebSockets()) {
      let att = {};
      try { att = ws.deserializeAttachment() || {}; } catch {}
      if (!empreinte || att.e === empreinte) { try { ws.close(4401, "déconnecté"); } catch {} }
    }
  }
  // Messages de la console (courts) : « vu » (la page est ouverte et active : la carte reste en direct), « res1 » / « res0 »
  // (la page Réseau est ouverte ou fermée). 20 messages reçus comptent pour une requête chez Cloudflare.
  async webSocketMessage(ws, message) {
    const maintenant = Date.now();
    this.jourCourant(maintenant);
    if (++this.messagesWs >= 20) { this.messagesWs = 0; this.conso.requetes++; }
    if (typeof message !== "string" || message.length > 20) return;
    if (message === "vu") {
      this.consoleVue = maintenant;
      this.diffuser(maintenant);
    } else if (message === "res1" || message === "res0") {
      let att = {};
      try { att = ws.deserializeAttachment() || {}; } catch {}
      att.r = message === "res1" ? 1 : 0;
      try { ws.serializeAttachment(att); } catch {}
      if (att.r) this.pousser(ws, maintenant);
    }
    this.sauver(maintenant);
  }
  async webSocketClose(ws) { try { ws.close(); } catch {} }
  async webSocketError(ws) { try { ws.close(); } catch {} }

  // ---- commandes planifiées
  texteQuand(mode, heure, fuseau, prochaine) {
    if (mode === "jour") return `chaque jour à ${heure} (${fuseau})`;
    if (mode === "une") return `à ${heure} (${fuseau})`;
    return `dans ${Math.round((prochaine - Date.now()) / 60000)} min`;
  }
  async relirePlanif() {
    this.planifiees = this.q("SELECT id, c, mode, heure, fuseau, prochaine FROM planif ORDER BY prochaine");
    const prochaine = this.planifiees.length ? this.planifiees[0].prochaine : 0;
    if (prochaine) await this.ctx.storage.setAlarm(prochaine);
    else await this.ctx.storage.deleteAlarm();
  }
  async alarm() {
    const maintenant = Date.now();
    this.jourCourant(maintenant);
    this.conso.requetes++;
    for (const t of this.q("SELECT id, c, mode, heure, fuseau, prochaine FROM planif WHERE prochaine <= ? ORDER BY prochaine", maintenant)) {
      const retard = maintenant - t.prochaine;
      if (retard > PLANIF_RETARD_MAX_MS) {
        this.ajouterLigne(maintenant, `» planification « ${t.c} » ignorée : le relais n'a pas pu l'envoyer à l'heure (retard de ${Math.round(retard / 60000)} min)`);
      } else if (this.q("SELECT COUNT(*) AS n FROM commandes")[0].n >= MAX_COMMANDES_ATTENTE) {
        this.ajouterLigne(maintenant, `» planification « ${t.c} » ignorée : trop de commandes déjà en attente`);
      } else {
        const id = this.q("INSERT INTO commandes (texte, cree) VALUES (?, ?) RETURNING id", t.c, maintenant)[0].id;
        this.ajouterLigne(maintenant, `» ${t.c}   (planifiée)`);
        this.noterCommande(id, t.c, maintenant, "planification", true);
      }
      if (t.mode === "jour") {
        const suivante = prochaineHeure(t.heure, t.fuseau, maintenant);
        if (suivante) this.q("UPDATE planif SET prochaine = ? WHERE id = ?", suivante, t.id);
        else this.q("DELETE FROM planif WHERE id = ?", t.id);
      } else {
        this.q("DELETE FROM planif WHERE id = ?", t.id);
      }
    }
    await this.relirePlanif();
    this.diffuser(maintenant, true);
    this.sauver(maintenant, true);
  }

  // ---- suivi d'une mise à jour (mémoire seulement : perdu si le Durable Object s'endort, ce qui n'arrive pas tant que
  // la console est ouverte). Étapes : verification -> telechargement -> installation -> redemarree -> validee | echec.
  suivreTelechargement(corps, tag, total, maintenant) {
    const version = Number(String(tag).slice(1)) || 0;
    // Taille : celle annoncée par GitHub, sinon celle du manifeste que la carte vient de lire (sans taille, la console
    // montre une barre « en cours » et les octets reçus, jamais un pourcentage inventé).
    const m = this.debutTelechargement(tag, total, maintenant);
    const relais = this;
    // Les octets sont comptés au moment où la carte les demande (flux tiré à la demande, sans file d'attente) et par
    // morceaux de 8 Ko : le compteur suit ce que la carte a vraiment reçu, pas ce que le relais a déjà lu chez GitHub.
    const lecteur = corps.getReader();
    let reste = null;
    const echec = (raison) => { if (m.etape === "telechargement") { m.etape = "echec"; m.raison = raison; m.t = Date.now(); } };
    return new ReadableStream({
      async pull(sortie) {
        try {
          if (!reste || !reste.byteLength) {
            const { done, value } = await lecteur.read();
            if (done) {
              sortie.close();
              if (m.etape === "telechargement") { m.etape = "installation"; m.tFin = m.t = Date.now(); }
              relais.diffuser(m.t, true);
              return;
            }
            reste = value;
          }
          const part = reste.subarray(0, 8192);
          reste = reste.subarray(part.byteLength);
          m.recu += part.byteLength; m.t = Date.now();
          sortie.enqueue(part);
          relais.diffuser(m.t);   // la barre de la console avance au rythme de la carte
        } catch (e) {
          echec("téléchargement interrompu chez GitHub");
          sortie.error(e);
        }
      },
      // la carte a coupé : elle peut réessayer aussitôt (nouvelle demande = nouveau suivi), l'échec n'est déclaré
      // que si rien ne reprend (voir majVisible)
      cancel(raison) { m.coupe = Date.now(); return lecteur.cancel(raison).catch(() => {}); },
    }, { highWaterMark: 0 });
  }
  // Ouvre le suivi du téléchargement (étape « telechargement »), en gardant les dates de vérification et de préparation.
  debutTelechargement(tag, total, maintenant) {
    const version = Number(String(tag).slice(1)) || 0;
    // Taille : celle annoncée par GitHub, sinon celle du manifeste que la carte vient de lire (sans taille, la console
    // montre une barre « en cours » et les octets reçus, jamais un pourcentage inventé).
    const attendue = this.tailleAttendue && this.tailleAttendue.tag === tag ? this.tailleAttendue.taille : 0;
    const avant = this.maj;
    const enAmont = avant && ["verification", "preparation"].includes(avant.etape) && maintenant - avant.t < 120000;
    return this.maj = { etape: "telechargement", tag, version, versionAvant: this.etat.version || null,
                        debut: maintenant, recu: 0, total: total || attendue, t: maintenant, tVerif: enAmont ? avant.debut : maintenant,
                        tPrep: enAmont ? avant.tPrep || 0 : 0 };
  }
  // Une tranche du programme (de = octet de départ). « de » est ce que la carte a déjà reçu et écrit : c'est lui qui fait
  // avancer la barre. Le fichier est lu chez GitHub une seule fois (gardé en mémoire le temps du téléchargement).
  async firmwareTranche(tag, de, n, maintenant) {
    if (!Number.isInteger(de) || de < 0 || !Number.isInteger(n) || n < 1 || n > 4194304) return json({ erreur: "tranche invalide" }, 400);
    let m = this.maj;
    // 1re tranche (ou suivi perdu) : le suivi s'ouvre AVANT la lecture chez GitHub, la console passe tout de suite à « téléchargement »
    if (!(m && m.etape === "telechargement" && m.tag === tag)) { m = this.debutTelechargement(tag, 0, maintenant); this.diffuser(maintenant, true); }
    let img = this.imageFw;
    if (!img || img.tag !== tag) {
      let r;
      try { r = await telechargerRelease(this.env, tag, "firmware.bin"); } catch { return json({ erreur: "GitHub injoignable" }, 502); }
      if (!r.ok) return json({ erreur: "firmware.bin introuvable" }, 404);
      const octets = new Uint8Array(await r.arrayBuffer());
      if (octets.length > 4 * 1024 * 1024) return json({ erreur: "firmware trop gros" }, 413);
      img = this.imageFw = { tag, octets };
    }
    const total = img.octets.length;
    if (de > total) return json({ erreur: "hors du fichier" }, 416);
    m.total = total;
    m.recu = de; m.t = Date.now(); m.coupe = 0;
    delete m.provisoire;
    const part = img.octets.subarray(de, Math.min(de + n, total));
    this.finTranche = { tag, fin: de + part.length, t: Date.now() };   // où la carte en est (voir la demande sans « de »)
    if (de + part.length >= total) {
      // dernière tranche : le suivi passe à « installation » (la carte vérifie et écrit la fin), le fichier est libéré
      m.recu = total; m.etape = "installation"; m.tFin = m.t = Date.now();
      this.imageFw = null;
      this.diffuser(m.t, true);
    } else this.diffuser(m.t);
    return new Response(part, { status: 200, headers: { "Content-Type": "application/octet-stream", "Cache-Control": "no-store",
                                                      "Content-Length": String(part.length) } });
  }
  // Tranche du test de débit (« maj debit ») : mêmes octets, mais aucun suivi de mise à jour n'est ouvert ni modifié.
  async firmwareEssai(tag, de, n) {
    if (!Number.isInteger(de) || de < 0 || !Number.isInteger(n) || n < 1 || n > 4194304) return json({ erreur: "tranche invalide" }, 400);
    let img = this.imageFw;
    if (!img || img.tag !== tag) {
      let r;
      try { r = await telechargerRelease(this.env, tag, "firmware.bin"); } catch { return json({ erreur: "GitHub injoignable" }, 502); }
      if (!r.ok) return json({ erreur: "firmware.bin introuvable" }, 404);
      const octets = new Uint8Array(await r.arrayBuffer());
      if (octets.length > 4 * 1024 * 1024) return json({ erreur: "firmware trop gros" }, 413);
      img = this.imageFw = { tag, octets };
    }
    if (de > img.octets.length) return json({ erreur: "hors du fichier" }, 416);
    const part = img.octets.subarray(de, Math.min(de + n, img.octets.length));
    return new Response(part, { status: 200, headers: { "Content-Type": "application/octet-stream", "Cache-Control": "no-store",
                                                      "Content-Length": String(part.length) } });
  }
  noterVerification(m, maintenant) {
    // la carte a demandé le manifeste (« maj » ou « maj installer ») ; le téléchargement, s'il vient, prend la suite
    if (m && Number.isInteger(m.taille)) this.tailleAttendue = { tag: m.tag, taille: m.taille };
    // (une mise à jour en cours n'est pas remplacée par une simple recherche ; « redemarree » = nouvelle version pas encore
    // validée : le suivi reste affiché jusqu'à la validation, ou l'échec, même si la carte cherche une mise à jour entre-temps)
    const enCours = this.maj && ["preparation", "telechargement", "installation"].includes(this.maj.etape) && maintenant - this.maj.t < 120000;
    const aValider = this.maj && this.maj.etape === "redemarree" && maintenant - this.maj.t < MAJ_VISIBLE_MS;
    if (enCours || aValider) return;
    this.maj = { etape: "verification", tag: m ? m.tag : null, version: m ? m.version : null,
                 versionAvant: this.etat.version || null, debut: maintenant, t: maintenant,
                 total: m && Number.isInteger(m.taille) ? m.taille : 0 };   // (taille connue d'avance : la console dimensionne ses barres)
    this.diffuser(maintenant, true);
  }
  noterPreparation(maintenant) {
    const m = this.maj;
    if (!m || m.etape !== "verification" || maintenant - m.t > 120000) return;
    m.etape = "preparation"; m.tPrep = m.t = maintenant;
    this.diffuser(maintenant, true);
  }
  // Ce que la carte écrit dans son journal pendant la mise à jour fait avancer le suivi sans attendre un délai :
  //  - « préparation de l'emplacement » : la carte efface sa mémoire (étape « preparation », avant le téléchargement).
  //    (« signature OK » n'en fait pas partie : une simple recherche « maj » l'affiche aussi, et le bouton
  //    « Installer la mise à jour » restait alors grisé) ;
  //  - « à jour » / « Pour l'installer » : simple recherche terminée, plus rien à suivre ;
  //  - refus, annulation, relais injoignable... : la mise à jour est arrêtée, avec la raison.
  // Lues même quand le journal n'est pas gardé (quota).
  suivreJournalMaj(lignes, maintenant) {
    for (const brute of lignes) {
      const tab = brute.indexOf("\t");
      const l = tab > 0 ? brute.slice(tab + 1) : brute;
      const m = this.maj;
      if (!m) return;
      const amont = m.etape === "verification" || m.etape === "preparation";
      if (m.etape === "verification" && /préparation de l'emplacement/.test(l)) {
        this.noterPreparation(maintenant);
      } else if (amont && /La carte est à jour|Pour l'installer : maj installer/.test(l)) {
        this.maj = null;
        this.diffuser(maintenant, true);
        return;
      } else if ((amont || m.etape === "telechargement" || m.etape === "installation") &&
                 /REFUSÉE|ANNULÉE|Mise à jour impossible|préparation impossible|téléchargement refusé|téléchargement interrompu|manifeste illisible|pas de manifeste|relais injoignable/.test(l)) {
        m.etape = "echec"; m.raison = l.replace(/^Mise à jour\s*(REFUSÉE|ANNULÉE)?\s*:?\s*/, "").slice(0, 140) || "refusée par la carte";
        m.t = maintenant;
        this.diffuser(maintenant, true);
        return;
      }
    }
  }
  // Temps réel entre deux échanges de la carte : le délai annoncé (elle l'attend APRÈS la fin d'un échange) plus la durée
  // d'un échange (connexion chiffrée comprise : 6 à 7 s quand elle n'est pas gardée ouverte). Médiane des derniers
  // échanges mesurés par la carte ; sans mesure (vieux programme), le délai annoncé seul.
  delaiCarte() {
    if (!this.rythmeCarte) return null;
    const d = this.reseau.slice(-7).map((x) => x[1]).filter((x) => x > 0).sort((a, b) => a - b);
    return this.rythmeCarte + (d.length ? Math.min(20000, d[d.length >> 1]) : 0);
  }
  majVisible(maintenant) {
    const m = this.maj;
    if (!m) return null;
    // vérification sans téléchargement derrière (journal muet, ou ancienne version de la carte) : plus rien à suivre après 45 s
    if (m.etape === "verification" && maintenant - m.t > 45000) return null;
    // signature bonne mais le téléchargement ne démarre pas (effacement : 2 à 5 s d'habitude)
    // (échecs sur DÉLAI : provisoires. Si la carte redémarre ensuite avec la bonne version, c'est qu'elle a bien installé :
    //  le suivi reprend à « redémarrée » au lieu de rester sur un échec faux, voir sync)
    const delai = (raison) => { m.etape = "echec"; m.raison = raison; m.t = maintenant; m.provisoire = true; };
    if (m.etape === "preparation" && maintenant - m.t > 90000) delai("le téléchargement n'a pas démarré après la vérification");
    // téléchargement coupé par la carte et jamais repris, ou plus aucun octet depuis 2 min : arrêté
    if (m.etape === "telechargement" && m.coupe && maintenant - m.coupe > 30000) {
      delai("la carte a coupé la connexion");
    } else if (m.etape === "telechargement" && maintenant - m.t > 120000) {
      delai("plus aucun octet reçu depuis 2 min");
    }
    // installation sans redémarrage au bout de 3 min : la carte a sans doute refusé l'image (empreinte, signature)
    if (m.etape === "installation" && maintenant - m.t > 180000) delai("aucun redémarrage après le téléchargement");
    // un échec sur délai que rien n'a démenti au bout de 10 min devient définitif (et entre dans l'historique)
    if (m.provisoire && maintenant - m.t > 600000) m.provisoire = false;
    this.noterFinMaj();
    if (maintenant - m.t > (m.etape === "validee" ? 60000 : MAJ_VISIBLE_MS)) { this.maj = null; return null; }   // validée : 1 min suffit
    return m;
  }

  // Calibrage publié avec le site, gardé dans la table etat (une instance réveillée ne refait pas la requête).
  // Relu au plus toutes les CAL_RELIRE_MS, même après un échec (jamais une requête à chaque échange de la carte).
  async calibrage(maintenant) {
    let cal = null;
    try { cal = JSON.parse(this.etat.calib || "null"); } catch {}
    if (maintenant - (Number(this.etat.calib_t) || 0) >= CAL_RELIRE_MS) {
      this.ecrire("calib_t", maintenant);
      try {
        const r = await fetch(urlCalibration(this.env), { headers: { "User-Agent": "mair-relais" }, signal: AbortSignal.timeout(5000) });
        const bloc = r.ok ? blocCalibrage(await r.json()) : null;
        if (bloc) { cal = bloc; this.ecrire("calib", JSON.stringify(bloc)); }
      } catch { /* site injoignable : le calibrage déjà connu reste valable */ }
    }
    return cal;
  }
}
