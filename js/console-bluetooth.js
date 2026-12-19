// Console Bluetooth de la carte (bluetooth.html) : Web Bluetooth (Chrome, Edge ; Android et ordinateur).
// La carte se présente comme un « port série Bluetooth » (service UART de Nordic) sous le nom MAir-XXXX ; elle
// n'accepte que les téléphones appairés avec le code affiché sur son écran, et seulement les commandes sans secret
// (même liste que les applis de terminal, voir commandeAutoriseeBluetooth dans Firmware/src/main.cpp).
// À la connexion, la page envoie « heure <secondes UTC> » : la carte s'en sert seulement si elle n'a pas d'heure
// (démarrée sans Internet) ; une heure déjà reçue du serveur n'est jamais remplacée (voir commandeHeure).
// Rien ne part sur Internet : la page n'a aucune connexion réseau (connect-src 'none').
"use strict";

const NUS = "6e400001-b5a3-f393-e0a9-e50e24dcca9e";
const NUS_RX = "6e400002-b5a3-f393-e0a9-e50e24dcca9e";   // la page écrit ici
const NUS_TX = "6e400003-b5a3-f393-e0a9-e50e24dcca9e";   // la carte répond ici (notifications)
const ESSAIS_HEURE = 15;          // un essai toutes les 3 s : laisse le temps de taper le code d'appairage (30 s)
const PAUSE_HEURE_MS = 3000;
const LIGNES_MAX = 1500;          // journal affiché : les plus anciennes lignes sautent au-delà

const $ = (id) => document.getElementById(id);
let appareil = null, rx = null, decodeur = null;
let fileEcriture = Promise.resolve();   // une seule écriture à la fois (sinon : « GATT operation already in progress »)
let heureEnvoyee = false, heureEnCours = false, essaisHeure = 0, minuterieHeure = 0;

function etat(texte, genre) {
  $("etat").textContent = texte;
  $("etat").dataset.etat = genre || "";
}

// Ajoute du texte au journal (textContent seulement : ce que la carte envoie n'est jamais lu comme du HTML).
function journal(texte, classe) {
  const j = $("journal");
  const enBas = j.scrollHeight - j.scrollTop - j.clientHeight < 40;
  if (classe) {
    const s = document.createElement("span");
    s.className = classe;
    s.textContent = texte;
    j.appendChild(s);
  } else {
    j.appendChild(document.createTextNode(texte));
  }
  while (j.childNodes.length > LIGNES_MAX) j.removeChild(j.firstChild);
  if (enBas) j.scrollTop = j.scrollHeight;
}

function activer(connecte) {
  $("connecter").hidden = connecte;
  $("deconnecter").hidden = !connecte;
  $("renvoyerHeure").hidden = !connecte;
  $("commande").disabled = !connecte;
  $("envoyer").disabled = !connecte;
  for (const b of document.querySelectorAll("#raccourcis button")) b.disabled = !connecte;
}

// Écrit une ligne sur la carte (avec réponse : une écriture refusée, faute d'appairage, se voit ici).
// Une écriture = une commande pour la carte : la ligne n'est jamais découpée.
function ecrire(ligne) {
  const octets = new TextEncoder().encode(ligne + "\n");
  const tache = fileEcriture.then(() => {
    if (!rx) throw new Error("pas connecté");
    return rx.writeValueWithResponse ? rx.writeValueWithResponse(octets) : rx.writeValue(octets);
  });
  fileEcriture = tache.catch(() => {});
  return tache;
}

function heureLocale(ms) {
  return new Date(ms).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "medium" });
}

// Heure du terminal, en secondes UTC depuis 1970 : sans fuseau, donc sans erreur d'heure d'été.
function commandeHeure() {
  return "heure " + Math.round(Date.now() / 1000);
}

async function envoyerHeure() {
  clearTimeout(minuterieHeure);
  if (heureEnvoyee || heureEnCours || !rx) return;
  heureEnCours = true;
  essaisHeure++;
  try {
    await ecrire(commandeHeure());
    heureEnvoyee = true;
    $("heureEtat").textContent = "Heure de ce terminal envoyée (" + heureLocale(Date.now()) +
      ") : la carte s'en sert seulement si elle n'a pas déjà l'heure du serveur. Sa réponse s'affiche ci-dessous.";
  } catch (e) {
    if (essaisHeure < ESSAIS_HEURE && rx) {
      $("heureEtat").textContent = "Heure pas encore envoyée : en attente de l'appairage (code affiché sur l'écran de la carte)…";
      minuterieHeure = setTimeout(envoyerHeure, PAUSE_HEURE_MS);
    } else {
      $("heureEtat").textContent = "Heure non envoyée (" + e.message + ") : bouton « Renvoyer l'heure » pour réessayer.";
    }
  } finally {
    heureEnCours = false;
  }
}

function recevoir(ev) {
  const v = ev.target.value;
  journal(decodeur.decode(new Uint8Array(v.buffer, v.byteOffset, v.byteLength), { stream: true }));
  // La carte ne parle qu'à un téléphone appairé : si elle répond, l'heure peut partir tout de suite.
  if (!heureEnvoyee && essaisHeure > 0) envoyerHeure();
}

function deconnexion() {
  clearTimeout(minuterieHeure);
  rx = null;
  activer(false);
  etat("Déconnecté", "");
  journal("\n— déconnecté —\n", "info");
}

async function connecter() {
  try {
    etat("Recherche de la carte…", "attente");
    appareil = await navigator.bluetooth.requestDevice({ filters: [{ namePrefix: "MAir" }], optionalServices: [NUS] });
    appareil.addEventListener("gattserverdisconnected", deconnexion);
    etat("Connexion à " + (appareil.name || "la carte") + "…", "attente");
    const serveur = await appareil.gatt.connect();
    const service = await serveur.getPrimaryService(NUS);
    const tx = await service.getCharacteristic(NUS_TX);
    rx = await service.getCharacteristic(NUS_RX);
    decodeur = new TextDecoder();
    tx.addEventListener("characteristicvaluechanged", recevoir);
    await tx.startNotifications();
    activer(true);
    etat("Connecté à " + (appareil.name || "la carte"), "ok");
    journal("— connecté à " + (appareil.name || "la carte") + " —\n", "info");
    heureEnvoyee = false;
    essaisHeure = 0;
    envoyerHeure();
  } catch (e) {
    rx = null;
    activer(false);
    if (e && e.name === "NotFoundError") etat("Aucune carte choisie", "");
    else etat("Échec : " + (e && e.message ? e.message : e), "erreur");
  }
}

async function envoyerCommande(texte) {
  texte = texte.trim();
  if (!texte) return;
  journal("> " + texte + "\n", "moi");
  try { await ecrire(texte); } catch (e) { journal("Commande non envoyée : " + e.message + "\n", "info"); }
}

async function copierHeure() {
  const c = commandeHeure();
  try {
    await navigator.clipboard.writeText(c);
    $("copieEtat").textContent = "Copié : " + c;
  } catch (e) {
    $("copieEtat").textContent = "Copie impossible : tapez « " + c + " »";
  }
}

document.addEventListener("DOMContentLoaded", () => {
  if (!("bluetooth" in navigator)) {
    $("nonGere").hidden = false;
    $("pupitre").hidden = true;
    $("formCommande").hidden = true;
    $("raccourcis").hidden = true;
    $("journal").hidden = true;
  }
  $("copierHeure").addEventListener("click", copierHeure);
  $("connecter").addEventListener("click", connecter);
  $("deconnecter").addEventListener("click", () => { if (appareil && appareil.gatt.connected) appareil.gatt.disconnect(); });
  $("formCommande").addEventListener("submit", (ev) => {
    ev.preventDefault();
    const champ = $("commande");
    envoyerCommande(champ.value);
    champ.value = "";
  });
  for (const b of document.querySelectorAll("#raccourcis button")) b.addEventListener("click", () => envoyerCommande(b.dataset.commande));
  $("renvoyerHeure").addEventListener("click", () => {
    heureEnvoyee = false;
    essaisHeure = ESSAIS_HEURE - 1;   // un seul essai, sans relance automatique
    envoyerHeure();
  });
});
