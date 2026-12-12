// Diagnostic des plantages (en particulier ceux de la pile réseau lwIP, tâche « tiT »).
//
// Ce module ne change RIEN au fonctionnement de la carte : il observe et garde des traces.
//   1. Au plantage : registres complets, morceau de pile, pile des appels longue de la tâche fautive, pile des appels de
//      chaque tâche (et sa marge de pile), tâche en cours sur l'autre cœur, état de l'interface réseau (netif, DHCP),
//      mémoire libre. Le tout en mémoire RTC (survit au redémarrage, pas à une coupure de courant).
//   2. En continu : journal des derniers événements réseau en mémoire RTC (Wi-Fi, IP, coupures voulues et qui les a
//      demandées, netif, DHCP, résolutions DNS, envois UDP), horodatés à la milliseconde, avec la tâche qui agit ; plus,
//      pour chaque cœur, l'envoi UDP et la résolution DNS EN COURS (ce qui tournait à l'instant du plantage), et les
//      appels au cœur de lwIP faits par une autre tâche que « tiT » (lwIP n'est pas prévu pour ça).
//   3. Au démarrage qui suit un plantage : tout est recopié dans la mémoire permanente (NVS, survit à une coupure de
//      courant), affiché sur le câble USB, puis une fois dans la console à distance. Commandes « plantages detail »,
//      « plantages reseau », « plantages journal » ; « diag lwip » montre le journal du démarrage en cours.
//   4. L'empreinte SHA-256 du programme (ELF) est notée : elle désigne le firmware.elf exact qui permet de traduire les
//      adresses (archivé à chaque compilation par outils/ota.py dans Firmware/elf/, décodage : outils/plantage.py).
//
// platformio.ini relie les fonctions lwIP observées à ce module (-Wl,--wrap=...). Sans ces liens, seules les parties 1, 3
// et 4 fonctionnent.
#pragma once
#include <Arduino.h>

// Qui a demandé une coupure du Wi-Fi (coupureSure dans main.cpp)
enum AppelantCoupure : uint8_t {
  COUPURE_INCONNUE = 0,
  COUPURE_LANCER_CONNEXION,    // lancerConnexion : avant chaque essai de connexion
  COUPURE_LANCER_SCAN,         // lancerScan : avant chaque recherche des réseaux
  COUPURE_FIN_TENTATIVES,      // finTentatives : aucun réseau joignable, pause
  COUPURE_AUCUN_RESEAU,        // relancerWifi : plus aucun réseau en mémoire
  COUPURE_ECHEC_CONNEXION,     // gererWiFi : essai raté, avant le 2e essai ou le réseau suivant
  COUPURE_NB
};

// Actions de main.cpp notées dans le journal réseau
enum ActionDiag : uint8_t {
  ACTION_WIFI_BEGIN = 0,       // valeur : canal imposé (0 = tous)
  ACTION_SCAN_LANCE,           // valeur : code d'erreur d'esp_wifi_scan_start
  ACTION_WIFI_PERDU,           // gererWiFi voit le Wi-Fi tombé
  ACTION_RECONNEXION_SERVEUR,  // connecté mais le serveur ne répond plus : reconnexion
  ACTION_CONNEXION_REUSSIE,    // valeur : RSSI (dBm, signé)
  ACTION_VERROU_TLS_PRIS,      // une connexion HTTPS commence (seulement le « dernier » de chaque sorte, pas le journal)
  ACTION_VERROU_TLS_RENDU
};

// À appeler depuis __wrap_panicHandler / __wrap_xt_unhandled_exception (main.cpp) : en IRAM, pas d'allocation.
void diagIramPanique(void* frame);

// Tout début de setup() (avant le Wi-Fi) : relit la mémoire RTC, et si ce démarrage suit un plantage, enregistre le
// détail dans la NVS et l'écrit sur « out » (câble USB à ce moment-là). Remet ensuite le journal à zéro.
void diagDemarrage(bool apresPlantage, Print& out);
// Après initialiserWiFi : écoute des événements Wi-Fi, repérage des tâches.
void diagApresWifiInit();
// À appeler de temps en temps depuis loop() : affiche une fois dans la console à distance le résumé du plantage
// précédent, dès que « pret » (relais configuré, journal assez vide).
void diagSurveiller(bool consoleDistantePrete, Print& out);

// Notes de main.cpp
void diagNoterCoupure(bool debut, uint8_t appelant, bool verrouPris);
void diagNoterAction(uint8_t action, int32_t valeur);

// Affichages (commandes)
void diagAfficherResume(Print& out);          // « plantages » : résumé du dernier plantage détaillé (NVS)
void diagAfficherDetail(Print& out);          // « plantages detail » : registres, pile, tâches
void diagAfficherReseauPlantage(Print& out);  // « plantages reseau » : UDP / DNS en cours, appels hors tiT, derniers événements
void diagAfficherJournalPlantage(Print& out); // « plantages journal » : journal réseau d'avant le dernier plantage (48 derniers)
void diagAfficherLwipEnCours(Print& out);     // « diag lwip » : journal et compteurs du démarrage en cours
// Date du plantage de ce démarrage (texte, vide si ce démarrage ne suit pas un plantage) : définie dans main.cpp
const char* datePlantageActuelle();
// Complète la date du détail enregistré à ce démarrage (horloge réglée après coup)
void diagMajDate(const char* date);
void diagEffacer();                           // « plantages effacer » : le détail (NVS) et le vidage mémoire complet (flash)
const char* diagElfSha();                     // 16 premiers caractères de l'empreinte SHA-256 du programme (ELF)
