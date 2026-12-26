/*
test telechargement maj
 * Station qualité de l'air : carte ModuleAir (ESP32)
 * Envoi DIRECT au serveur AirCarto, avec stockage des mesures en flash (LittleFS) quand le réseau est coupé, puis renvoi
 * automatique quand il revient.
 * Capteurs : NextPM (Modbus, UART1) | MH-Z19C (UART2) | écran PxMatrix 64x32
 * Dans le moniteur série (115200 bauds) :
 *   wifi ent eduroam identifiant@etablissement.fr MOT_DE_PASSE     (WPA2 Entreprise)
 *   wifi add MaBox MotDePasse                                      (Wi-Fi classique)
 *   wifi add "iPhone de Paul" MotDePasse                           (nom avec espaces : guillemets)
 *   set cle LA_CLE_DE_32_CARACTERES
 * La carte garde jusqu'à 10 réseaux en mémoire et se connecte toute seule au meilleur réseau
 * connu visible (pas besoin de reboot). Le type (entreprise / classique) est choisi PAR RÉSEAU.
 *   wifi list | wifi del <n|nom> | wifi scan | wifi connect
 * Autres commandes : aide (aide page | ecran | wifi | maj | bt) | status | verbose on/off | vider_file | pertes raz |
 *   oublier | maj
 *   bt appairer | bt demarrage on/off | bt liste | bt oublier [n]   (Bluetooth, câble USB seulement)
 *   set relais <url> | set jeton <jeton>   (console à distance)
 *   correction | correction on | correction off   (calibrage de l'ÉCRAN contre une station de référence, reçu par
 *   le relais : l'écran montre les valeurs corrigées, les mesures envoyées restent brutes ; aussi à distance)
 *   bt off | bt on   (Bluetooth coupé / rallumé au prochain démarrage : sa mémoire va aux connexions HTTPS ; aussi à
 *   distance ; revient seul au démarrage suivant si le relais ne répond plus pendant 30 min)
 *  
 * CONSOLE SANS FIL (le moniteur série, sans câble) :
 *   - À DISTANCE, par Internet (CONSOLE_DISTANTE) : la carte envoie son journal au relais Cloudflare (HTTPS) et
 *     y prend les commandes tapées dans la page console. Sert aussi aux MISES À JOUR : « maj installer » télécharge
 *     la dernière release GitHub, vérifie sa SIGNATURE (clé privée conservée hors ligne), l'installe dans l'autre
 *     emplacement de la mémoire et revient automatiquement à la version précédente en cas d'échec.
 *   - À CÔTÉ, par Bluetooth (BLUETOOTH_ACTIF) : appairage avec le code à 6 chiffres affiché sur l'écran. Un NOUVEAU
 *     téléphone ne peut s'appairer que dans les 2 min qui suivent « bt appairer » tapé au câble USB (ou une mise sous
 *     tension, si « bt demarrage on ») ; les téléphones déjà appairés se reconnectent à tout moment.
 *   Par Bluetooth et à distance, SEULES les commandes sans secret, sans effacement et sans effet durable sont
 *   acceptées (aide, status, verbose, correction, bt off, bt on, reboot, wifi scan, wifi connect, maj, diag, diag relais, diag tls, page ; Bluetooth : lum,
 *   nuit et heure aussi), une par seconde au plus, sauf page et aide, exécutées dès réception (wifi scan / wifi connect /
 *   maj : une fois par 30 s ; reboot et diag tls : une fois par 5 min). Une commande refusée ou mal tapée affiche
 *   pourquoi, puis l'aide de cette commande (ou celle de la source : « aide » n'y montre que ce qui est possible) :
 *   Wi-Fi, clé, jeton, relais, oublier, vider_file = câble USB uniquement, et ce qu'affichent Wi-Fi,
 *   set et oublier ne quitte jamais le câble USB. (Le nom du réseau connecté, lui, apparaît dans « status ».)
 * SAISIE : le texte saisi s'affiche (écho), Retour arrière efface un caractère,
 * Ctrl+U efface toute la ligne. Les flèches / Suppr sont ignorées.
 * Avant de rendre ou prêter la carte : commande "oublier" (ou pio run -t erase).
 * AFFICHAGE SÉRIE : par défaut la carte est SILENCIEUSE (verbose off), pour
 * pouvoir taper les commandes sans que le texte défile. "verbose on" réactive
 * les logs automatiques (mesures, envois) ; "status" donne l'état à la demande.
 * Pour couper aussi les logs du framework ESP32, ajouter dans platformio.ini :
 *   build_flags = -DCORE_DEBUG_LEVEL=0
 *
 * ÉCRAN : interrupteurs en haut du fichier
 *   DOUBLE_BUFFER (dessin sans scintillement), TRANSITION_FONDU (fondu entre les pages, joué par la tâche de
 *   l'écran), ECRAN_TEMPS_PRECIS (lignes allumées un nombre exact de cycles : pas de scintillement la nuit),
 *   ANIMATIONS (clignement des yeux, chiffres qui glissent, sommet de la courbe qui clignote),
 *   AFFICHER_ETAT (page d'icônes intercalée).
 *   Pages (UNE mesure par écran) : CO2 | AERER (si CO2 élevé) | PM1 | PM2.5 | PM10 | INDICE ATMO | courbe CO2
 *   | Wi-Fi (seulement hors ligne, rare après plusieurs échecs). Commande « page » (USB, Bluetooth, console à
 *   distance) : page suivante, précédente, page précise, page figée. Chaque page de mesure : nom + unité, filet à la couleur du niveau, valeur en
 *   grand, visage, et la jauge des niveaux ATMO avec un CURSEUR sous la position exacte de la valeur.
 *   Page ÉTAT (toutes les PERIODE_ETAT_MS, pendant DUREE_ETAT_MS) : heure, grandes icônes Wi-Fi (signal),
 *   serveur (envoi / mesures en attente) et capteurs, chacune colorée selon son état.
 *   ALERTE HORS NORME : dès qu'un polluant franchit son seuil d'alerte (NIVEAU_ALERTE_PM / NIVEAU_ALERTE_CO2),
 *   l'écran saute AUSSITÔT sur sa page (sans fondu), respire plein écran à la couleur du niveau (3 s, luminosité plafonnée),
 *   puis la valeur pulse doucement (3 s) ; tant que l'alerte dure, sa page revient une page sur deux (voir verifierAlertes).
 *   INDICE ATMO : règle officielle de l'indice ATMO = le PIRE des sous-indices (pas de moyenne, pas de
 *   pondération), calculé ici sur PM2.5, PM10 et PM1 (PM1 avec les seuils des PM2.5, voir niveauIndiceATMO).
 *   Une seule police (standard 5x7, zéro sans barre), pas de blanc : titres en cyan.
 *   Démarrage : logo animé "LA BONNE M'AIR" (basilique stylisée, voir afficherSplash).
 *
 * CHAMPS ENVOYÉS (JSON plat, nombres uniquement), en HTTPS (la clé du groupe ne circule plus en clair) :
 *   standard : device_id, uptime, rssi, heap, co2, pm1, pm25, pm10, npm_status (octet d'état du NextPM)
 *              (co2 / pm = MOYENNE des lectures de la période : capteurs lus chaque seconde, une mesure toutes
 *               les 10 s en direct, hors ligne (30 s au-delà de ~19 h de coupure) et pendant un rattrapage par
 *               lots, 30 à 60 s pendant un rattrapage une par une, 60 s sur batterie)
 *   perso :
 *     x_age_s          mesure envoyée SEULE : secondes entre la mesure et son envoi
 *                       (0-2 en direct, plus pour une mesure rejouée une par une)
 *     x_retard_s        mesure envoyée dans un LOT (à la place de x_age_s) : même durée, pour information ; le
 *                       point est déjà daté par « ts », il ne faut rien retrancher
 *     x_temp_pm, x_hum_pm   température / humidité internes du NextPM (l'humidité sert au calibrage)
 *     x_n03_05, x_n05_1, x_n1_25, x_n25_5, x_n5_10
 *                       particules par litre en 5 classes de taille (0,3-0,5 / 0,5-1 / 1-2,5 / 2,5-5 / 5-10 µm),
 *                       moyenne sur 1 min (micrologiciel du NextPM 1045 ou plus) : UNE mesure par minute, exactes en
 *                       direct, arrondies à ~6 % près si la mesure est passée par la mémoire hors ligne. Refusées par
 *                       AirCarto : coupées jusqu'au redémarrage.
 *   => 8 champs x_ au plus par mesure (10 au maximum, guide AirCarto) ; l'état du NextPM est dans le champ officiel
 *      npm_status. Ne partent plus (inutilisés hors de la carte ; l'écran les calcule lui-même) : x_co2_max,
 *      x_pm25_max, x_aeration, x_pct_co2_1000, x_alim (détection secteur désactivée), x_reset (dans le journal).
 *
 * HORS LIGNE : une mesure envoyée seule est datée par le serveur à sa RÉCEPTION. Rejouée plus tard, elle est donc
 * enregistrée à la mauvaise heure ; on corrige à l'analyse : heure réelle = heure de réception - x_age_s.
 * Une mesure envoyée dans un LOT ({"device_id":…,"points":[{"ts":…,…},…]}) porte sa date réelle (ts) : le serveur
 * l'enregistre à cette date, aucune correction n'est à faire.
 *
 * ENVOI : une tâche dédiée (tacheEnvoi) gère le réseau ET le fichier hors ligne, pour que l'écran,
 * les capteurs et la détection secteur ne se figent plus pendant un envoi. loop() se contente de
 * lui déposer les mesures (deposerMesure) : un seul acteur touche au fichier, donc aucun conflit.
 *
 * RYTHME D'ENVOI : le serveur n'accepte qu'UN envoi toutes les 10 s, mais un envoi peut porter un LOT de mesures
 * (16 Ko et 60 mesures au plus). Les mesures stockées repartent donc par lots de 60 (~11 Ko), mesure fraîche comprise,
 * en dernier : 4 jours de coupure sont renvoyés en ~1 h 40, sans ralentir les mesures. Le lot est fabriqué PENDANT
 * l'envoi, une fois la connexion HTTPS établie (FluxLot) : il n'occupe jamais la mémoire en entier. Détails :
 *   - l'écart est compté entre les DÉBUTS de deux envois (10 s + une petite marge auto-ajustée sur les 429) ;
 *   - une ligne écartée sans envoi (illisible, heure inconnue) ne consomme pas de créneau ;
 *   - en direct, une mesure toutes les 10 s : elle est bouclée au moment précis où le serveur accepte l'envoi
 *     suivant (10 s + la marge), et part aussitôt. Sans ce calage, une mesure produite toutes les 10 s pile
 *     arrive un peu plus vite que le serveur ne les accepte : elles s'empileraient ;
 *   - des mesures en retard : par lots (envoyerLot), une mesure toutes les 10 s comme en direct. Un lot n'est
 *     retiré de la flash qu'une fois accepté ; refusé (une mesure invalide), ses mesures repartent une par une et
 *     seule la fautive est écartée ; envoi raté : le lot suivant fait moitié moins ;
 *   - sans lots (pas d'heure NTP, ancien fichier texte, lots refusés par le serveur) : renvoi une par une, une
 *     mesure fraîche toutes les 30 s (2 créneaux sur 3 pour le retard), toutes les 60 s au-delà de 10 en retard.
 *     "status" donne le temps de rattrapage estimé.
 *   - hors ligne : une mesure toutes les 10 s comme en direct pendant ~19 h, puis toutes les 30 s, rangée en binaire
 *     (42 octets) : la mémoire flash tient 4 jours de coupure.
 *
 * VERSIONS : ce programme est écrit pour ESP32 Arduino 2.x. Dans platformio.ini :
 *   platform = espressif32@^6.0.0
 * et fixe les versions de lib_deps (pio pkg list te donne celles qui marchent aujourd'hui).
 * Test signature
 */

// VUE D'ENSEMBLE DU PROGRAMME
//
// 1. setup() prépare tout, une seule fois : écran, capteurs, Wi-Fi, mémoire flash, tâche d'envoi.
// 2. loop() tourne ensuite sans arrêt (cœur 1). Elle ne fait aucun travail long : chaque travail se déclenche
//    quand son délai est écoulé (lecture des capteurs chaque seconde, une mesure toutes les 10 s, etc.).
// 3. Quatre acteurs travaillent en parallèle (plus la pile Bluetooth) :
//    - loop()       : capteurs, animations, écran, commandes (USB, Bluetooth, relais) ;
//    - refreshTask  : rafraîchit l'écran LED en continu (cœur 1 avec loop, réveillée par un timer toutes les 4 ms) ;
//    - tacheEnvoi   : envoie les mesures au serveur ; sans réseau, les range dans un fichier en flash
//                     puis les renvoie quand le réseau revient ;
//    - tacheRelais  : console à distance et mises à jour (HTTPS vers le relais Cloudflare, cœur 0).
// 4. Le chemin d'une mesure :
//    capteur -> lireCapteurs() -> accumulerLectures() (moyenne + pic) -> finaliserPeriode() (Mesure)
//    -> deposerMesure() -> tacheEnvoi -> ligneDepuisMesure() (JSON) -> serveur AirCarto
//                                     \-> (pas de réseau) stockerMesure() -> /m/ (binaire) -> rejouerUneLigne()

// =====================================================================
// INTERRUPTEURS (doivent rester AVANT les #include)
// =====================================================================
#define WIFI_ACTIVE            1  // 0 = hors ligne (test du stockage) | 1 = connexion WiFi
// (plus de WIFI_ENTREPRISE : chaque réseau en mémoire dit lui-même s'il est entreprise ou classique)
#define MODE_DEMO               0  // 1 = fausses valeurs qui défilent, aucun envoi
#define MHZ_ACTIVE               1  // 0 = ignorer le MH-Z19C
#define MHZ_ABC                   1  // 1 = auto-calibration ; 0 si la pièce n'est jamais aérée
#define NEXTPM_MOYENNE_60S        0  // 0 = moyennes 10 s | 1 = moyennes 60 s
#define ECRAN_ETEINT_NUIT         0  // 1 = écran éteint pendant la plage de nuit (commande « nuit »)
#define AFFICHER_ETAT             1  // 1 = page ÉTAT (heure + grandes icônes Wi-Fi / serveur / capteurs) intercalée
                                     //     toutes les PERIODE_ETAT_MS pendant DUREE_ETAT_MS (voir dessinerPageEtat)
#define MASQUER_SECRETS           0  // 1 = les mots de passe saisis s'affichent en ****
#define DOUBLE_BUFFER             1  // 1 = dessin sans scintillement | 0 si l'écran reste noir ou s'affiche mal
#define ANIMATIONS                0  // 1 = clignement, chiffres qui glissent, sommet de courbe qui clignote | 0 = calme
#define TRANSITION_FONDU          1  // 1 = fondu au noir entre deux pages (~0,4 s, ~0,15 s vers / depuis ÉTAT) | 0 = sec
                                     //     (avec DOUBLE_BUFFER seulement : la nouvelle page est préparée hors écran)
#define ECRAN_TEMPS_PRECIS        1  // 1 = chaque ligne allumée un nombre exact de cycles (voir afficherPlan) : plus de
                                     //     scintillement à faible luminosité ni pendant une mise à jour | 0 = display()
                                     //     de PxMatrix, comme avant (si l'écran s'affichait mal avec 1)
#ifndef AIRCARTO_HTTPS
#define AIRCARTO_HTTPS            1  // 1 = mesures envoyées en HTTPS (clé chiffrée, serveur vérifié) | 0 = HTTP simple
                                     //     (clé du groupe lisible sur le réseau : seulement si le HTTPS pose problème)
#endif
#ifndef EDUROAM_IDENTITE_ANONYME
#define EDUROAM_IDENTITE_ANONYME  1  // 1 = eduroam : « anonymous@domaine » circule en clair à la place de l'identifiant
                                     //     (le vrai ne part que dans le tunnel chiffré) | 0 si l'établissement le refuse
#endif
#ifndef CONSOLE_DISTANTE
#define CONSOLE_DISTANTE          1  // 1 = journal, commandes et mise à jour PAR INTERNET, via le relais Cloudflare
                                     //     (dossier relais/ ; adresse et jeton : set relais / set jeton, au câble USB)
#endif
#ifndef BLUETOOTH_ACTIF
#define BLUETOOTH_ACTIF           1  // 1 = console Bluetooth (BLE) : appairage avec le code à 6 chiffres affiché sur l'écran
#endif

// --- Bibliothèques utilisées ---
// WiFi / HTTPClient : connexion et envoi au serveur | LittleFS : fichier en mémoire flash (stockage hors ligne)
// Preferences : mémoire de configuration (mots de passe, clé) | ArduinoJson : fabrication et lecture des mesures en JSON
// ModbusMaster : dialogue avec le NextPM | MHZ19 : capteur de CO2 | PxMatrix : pilotage de l'écran LED
#include <Arduino.h>
#if defined(ESP_ARDUINO_VERSION_MAJOR) && ESP_ARDUINO_VERSION_MAJOR >= 3
#error "Ce programme est écrit pour ESP32 Arduino 2.x : timerBegin(), esp_task_wdt_init() et esp_wpa2.h changent en 3.x. Dans platformio.ini : platform = espressif32@^6.0.0"
#endif
// Pile de la tâche setup()/loop() : 6 Ko au lieu des 8 Ko d'Arduino. Mesuré le 20/12 (« pile libre au plus bas : loop
// 5380 » sur 8192, démarrage et commande status compris) : 2,8 Ko utilisés au plus, marge 3,3 Ko. Les 2 Ko gagnés vont
// à la mémoire générale (connexions HTTPS). Si « loop » descend sous 1500 octets dans status, remettre 8192.
SET_LOOP_TASK_STACK_SIZE(6 * 1024);
#include <WiFi.h>
#include <esp_wifi.h>               // esp_wifi_scan_stop : arrêt d'un scan bloqué
#include <HTTPClient.h>
#include <LittleFS.h>
#include <Preferences.h>
#include <ArduinoJson.h>
#include <time.h>
#include <sys/time.h>
#include <esp_system.h>
#include <esp_timer.h>             // esp_timer_get_time : durée avant un plantage (trace du dernier plantage)
#include <stddef.h>
#include <esp_task_wdt.h>
#include <ModbusMaster.h>
#include <MHZ19.h>
#if DOUBLE_BUFFER
#define double_buffer  // à définir AVANT l'include de PxMatrix : active showBuffer()
#endif
// Taille des tampons d'image de PxMatrix, réservés pour 64 x 64 par défaut : l'écran fait 64 x 32. À la bonne
// taille, ~6 Ko de mémoire vive en plus (double tampon), sans rien changer à l'affichage. (À définir AVANT l'include.)
#define PxMATRIX_MAX_WIDTH  64
#define PxMATRIX_MAX_HEIGHT 32
// afficherPlan (ECRAN_TEMPS_PRECIS) lit les tampons de PxMatrix et appelle sa sélection de ligne, déclarés « private »
// dans la bibliothèque. Ses dépendances sont incluses d'abord (protégées contre une 2e lecture), puis PxMatrix seule
// est lue avec private = public : rien d'autre ne change dans la bibliothèque ni dans ce programme.
#include <SPI.h>
#include <Adafruit_GFX.h>
#include <soc/spi_struct.h>
#include <esp32-hal-gpio.h>
#define private public
#include <PxMatrix.h>
#undef private
#include <soc/soc.h>
#include <soc/gpio_reg.h>   // GPIO_OUT_W1TS_REG / W1TC_REG : broche OE pilotée directement (afficherPlan)
// Police : la 5x7 intégrée à Adafruit GFX, en taille 1 (textes) et 2 (valeurs)

// HTTPS vers AirCarto et vers le relais : certificats racines acceptés (Let's Encrypt, Google, SSL.com, Sectigo)
#include <WiFiClientSecure.h>
#include <mbedtls/error.h>          // diag tls : texte des erreurs
#include <lwip/sockets.h>           // diagnostic réseau : essai de connexion simple (box, Internet)
#include <errno.h>
#if __has_include(<mbedtls/ssl_internal.h>)
#include <mbedtls/ssl_internal.h>   // MBEDTLS_SSL_IN/OUT_BUFFER_LEN : taille exacte des tampons d'une connexion
#endif
#include <mbedtls/platform_util.h>  // mbedtls_platform_zeroize : session HTTPS gardée effacée proprement
#include <esp_heap_caps.h>          // diag tls : mémoire réellement utilisable par mbedTLS
#include "racines_tls.h"            // racines HTTPS en texte : la liste à modifier (source)
#include "racines_bundle.h"         // les mêmes au format « bundle » (généré à la compilation par outils/racines_bundle.py)
#include "verif_bundle.h"           // vérification par bundle (bundleCourant : réglé avant chaque connexion, sous mutexTls)
#if WIFI_ACTIVE
#include "esp_wpa2.h"
// eduroam : certificat de l'autorité qui signe le serveur d'authentification de l'université (facultatif mais
// conseillé : sans lui, un faux point d'accès « eduroam » peut récupérer l'identifiant et le mot de passe ENT).
// Fichier à créer : voir ca_eduroam.h.exemple.
#if __has_include("ca_eduroam.h")
#include "ca_eduroam.h"
#include <mbedtls/x509_crt.h>
#define CA_EDUROAM_PRESENT 1
#else
#define CA_EDUROAM_PRESENT 0
#endif
#endif
#if CONSOLE_DISTANTE
// Console à distance et mise à jour : écriture du nouveau programme, vérification de signature
#include <esp_ota_ops.h>         // écriture du nouveau programme (esp_ota_begin efface l'emplacement en une fois)
#include <mbedtls/pk.h>
#include <mbedtls/md.h>
#endif
#if BLUETOOTH_ACTIF
#include <NimBLEDevice.h>    // pile Bluetooth basse consommation, plus légère que celle d'origine (lib_deps)
#include <esp_bt.h>           // esp_bt_controller_mem_release : mémoire du Bluetooth rendue quand il est coupé (« bt off »)
#include <nimble/nimble/host/include/host/ble_hs.h>   // ble_hs_cfg : réglages de sécurité de la pile (sm_sc_only)
#include <nvs.h>                                          // status : place libre dans la mémoire des réglages (NVS)
#endif
// Numéro de version : fabriqué à chaque compilation par outils/ota.py (date de la dernière modification du code,
// AAMMJJhhmm). La carte n'accepte une mise à jour que si son numéro est PLUS GRAND que le sien.
#if __has_include("version_fw.h")
#include "version_fw.h"
#endif
#include "diag_plantage.h"    // diagnostic détaillé des plantages (registres, tâches, journal réseau lwIP, core dump)
#ifndef FW_VERSION
#define FW_VERSION 0UL
#endif
// Clé PUBLIQUE de signature des mises à jour, créée une fois par « pio run -t cles » (la clé privée reste sur le poste de développement).
// Sans elle, la carte refuse toute mise à jour à distance.
#if CONSOLE_DISTANTE && __has_include("cle_ota.h")
#include "cle_ota.h"
#define OTA_POSSIBLE 1
#else
#define OTA_POSSIBLE 0
#endif

// =====================================================================
// CONFIGURATION
// =====================================================================
// Les identifiants (Wi-Fi, ENT, clé du groupe) ne sont PAS ici : ils sont
// enregistrés dans la mémoire de la carte par les commandes "wifi ..." et "set cle".
// Adresse du serveur AirCarto qui reçoit les mesures, en HTTPS : la clé du groupe (en-tête X-Group-Key) est chiffrée
// et la réponse du serveur ne peut plus être falsifiée en route. Certificat Let's Encrypt (chaîne YR2 -> Root YR ->
// ISRG Root X1, vérifiée le 22/11/2026) : seules les racines de Let's Encrypt sont acceptées (BUNDLE_AIRCARTO).
// AirCarto accepte les deux (http:// et https://, voir sa documentation openapi.yaml) : AIRCARTO_HTTPS choisit.
#if AIRCARTO_HTTPS
static const char* URL_SERVEUR  = "https://api.aircarto.fr/iut-amu/push";
#else
static const char* URL_SERVEUR  = "http://api.aircarto.fr/iut-amu/push";
#endif
// Fuseau horaire de la France : heure d'hiver CET (UTC+1), heure d'été CEST, bascule le dernier dimanche de mars et
// d'octobre. PLUS DE NTP : un seul serveur du « pool » qui se trompe décalait la carte de 30 min (mesures refusées).
// L'heure vient des réponses d'AirCarto (HTTPS authentifié, champ server_time) : voir reglerHeureDepuisServeur.
static const char* TZ_FRANCE    = "CET-1CEST,M3.5.0,M10.5.0/3";

// --- NextPM ---
#define NEXTPM_RX 39  // l'ESP32 reçoit sur GPIO 39 (fil TX du capteur)
#define NEXTPM_TX 32  // l'ESP32 émet sur GPIO 32 (fil RX du capteur)
// Adresses des registres Modbus du NextPM : l'état du capteur, puis les particules, l'humidité et la température.
#define REG_STATUS 0x13
// Les PM existent en moyenne sur 10 s ou sur 60 s : on choisit les registres correspondants.
#if NEXTPM_MOYENNE_60S
  #define REG_PM1  0x44
  #define REG_PM25 0x46
  #define REG_PM10 0x48
#else
  #define REG_PM1  0x38
  #define REG_PM25 0x3A
  #define REG_PM10 0x3C
#endif
#define REG_HUM  0x6A  // centièmes de %
#define REG_TEMP 0x6B  // centièmes de °C
// Version du micrologiciel du NextPM (écrite en chiffres hexadécimaux : 0x1047 pour la version 1047), et nombre de
// particules par litre en 5 classes de taille (0,3-0,5 / 0,5-1 / 1-2,5 / 2,5-5 / 5-10 µm, 2 registres chacune, poids
// faible d'abord). Guide utilisateur de Tera Sensor : classes en moyenne 10 s depuis 0x1045 (registres 0x80 à 0x89),
// en moyennes 10 s, 1 min et 15 min depuis 0x1047 (1 min : registres 0x1E à 0x27).
#define REG_VERSION 0x01
#define REG_CLASSES 0x1E       // moyenne sur 60 s (micrologiciel 1047 ou plus)
#define REG_CLASSES_10S 0x80   // moyenne sur 10 s (1045 ou plus)

// Texte associé à chaque bit de l'octet d'état du NextPM (bit 0 = veille ... bit 7 = erreur laser), pour le journal série.
static const char* const STATUS_BITS[8] = {
  "veille", "mode degrade", "demarrage en cours", "humidite trop forte",
  "erreur capteur T/HR", "erreur ventilateur", "erreur memoire", "erreur laser"
};
#define STATUS_CRITICAL  0xAC  // démarrage, humidité, ventilateur, laser
#define STATUS_DEMARRAGE 0x04

// --- MH-Z19C ---
#define MHZ_RX 36  // l'ESP32 reçoit (fil TX du capteur)
#define MHZ_TX 27  // l'ESP32 émet (fil RX du capteur)

// --- Détection de coupure secteur (pont diviseur sur GPIO 34) ---
// Désactivée par défaut : sur la carte actuelle, GPIO 34 lit 0 en permanence (x_alim = 0 sur 100 % des mesures
// du serveur, alors que la carte est branchée). Elle se croyait donc toujours sur batterie : une mesure par
// minute au lieu de 30 s et l'écran bridé à LUMINOSITE_BATTERIE. Mettre true seulement si le pont est câblé.
static const bool DETECTION_SECTEUR_ACTIVE = false;
#define PIN_SECTEUR 34

// --- Matériel optionnel : -1 = absent (aucun code actif) ---
#define PIN_BOUTON -1  // GPIO libre, bouton vers GND : appui court = page suivante, long = envoi immédiat
#define PIN_BUZZER -1  // GPIO libre, buzzer ACTIF : bip si CO2 > SEUIL_ALARME_PPM

// --- Luminosité ---
// 10 niveaux, réglables séparément pour le jour et la nuit (commande « lum », câble USB ou Bluetooth ; gardés en
// mémoire). PxMatrix allume chaque ligne 30 µs × luminosité / 255 : les valeurs tombent sur 1, 2, 3, 4, 6, 8, 11,
// 15, 21 et 30 µs, soit environ +40 % par niveau, des pas que l'œil voit réguliers. (Avant : 40 / 255 la nuit,
// soit 4 µs : l'œil percevant la lumière de façon logarithmique, l'écran paraissait à peine moins fort.)
static const uint8_t NIVEAUX_LUMI[10]    = {9, 17, 26, 34, 51, 68, 94, 128, 179, 255};
static const uint8_t NIVEAU_JOUR_DEFAUT  = 10;   // 255 : le maximum
static const uint8_t NIVEAU_NUIT_DEFAUT  = 2;    // 17 : 2 µs, quinze fois moins que le jour
static const uint8_t LUMINOSITE_BATTERIE = 60;
// Plage de nuit par défaut (heures, 0..23) : de DEBUT inclus à FIN exclu, peut passer minuit. Avant : 0 h -> 7 h,
// la soirée restait donc en plein jour. Réglable sans reflasher : « nuit 22 7 » (« nuit off » : jamais).
static const uint8_t HEURE_NUIT_DEBUT_DEFAUT = 22;
static const uint8_t HEURE_NUIT_FIN_DEFAUT   = 7;

// --- Intervalles (ms) ---
// Rythme de chaque travail : loop() lance un travail quand (maintenant - dernier passage) >= son intervalle.
static const unsigned long INTERVALLE_LECTURE_MS   = 1000;       // lecture des capteurs : chaque seconde (les deux capteurs
                                                                  // font eux-mêmes une mesure par seconde : plus vite = doublons)
static const unsigned long LECTURE_EN_PANNE_MS     = 10000;      // capteur en panne : relu toutes les 10 s seulement (une lecture
                                                                  // ratée attend la fin du délai de réponse : jusqu'à 2 s en Modbus)
static const uint8_t ECHECS_AVANT_PANNE            = 10;         // lectures ratées de suite avant « en panne » (~10 s)
static const unsigned long INTERVALLE_PAGE_MS       = 8000;       // durée d'affichage de chaque page (une seule information par page)
static const unsigned long PERIODE_MESURE_MS        = 10000;      // en direct, et au début d'une coupure : une mesure (moyenne + pic des lectures) toutes les 10 s
static const unsigned long PERIODE_MESURE_RETARD_MS = 30000;      // coupure longue, ou réseau revenu avec quelques mesures en retard : toutes les 30 s
static const unsigned long PERIODE_MESURE_BATT_MS   = 60000;      // sur batterie
static const unsigned long PERIODE_MESURE_RATTRAPAGE_MS = 60000;  // pendant le renvoi d'un gros retard (voir SEUIL_RATTRAPAGE)
static const uint32_t SEUIL_RATTRAPAGE              = 10;         // plus de 10 mesures en retard : 1 mesure / min le temps de rattraper
static const unsigned long ATTENTE_CRENEAU_MAX_MS   = 30000;      // en direct, une mesure attend le créneau d'envoi 30 s au plus
static const unsigned long ECART_PUSH_MIN_MS        = 10000;      // entre 2 envois (le serveur exige >= 10 s, lot ou mesure seule)
static const unsigned long MARGE_PUSH_INIT_MS       = 800;        // marge au-dessus des 10 s (absorbe la variation du temps de connexion)
static const unsigned long MARGE_PUSH_MIN_MS        = 400;        // la marge descend jusque-là tant que le serveur ne dit rien
static const unsigned long MARGE_PUSH_MAX_MS        = 5000;       // ... et remonte (+500 ms) à chaque refus 429 "trop rapproché"
static const unsigned long ATTENTE_NTP_REESSAI_MS   = 2000;       // une mesure attend l'heure NTP : on réessaie toutes les 2 s
static const unsigned long INTERVALLE_RESEAU_MS     = 15000;
static const unsigned long INTERVALLE_LUMI_MS        = 10000;
static const unsigned long INTERVALLE_HIST_MS        = MODE_DEMO ? 5000UL : 60000UL;  // un point de la courbe CO2 par minute (5 s en démo)
static const unsigned long CHAUFFE_MHZ_MS            = 180000UL;  // MH-Z19C : environ 3 min pour se stabiliser (fiche technique)
// CO2 plausible : l'air extérieur ne descend pas sous ~400 ppm ; 5000 = haut de la gamme du MH-Z19C.
// En dessous de CO2_MIN_PLAUSIBLE, la lecture est écartée (vu sur le serveur : dérive jusqu'à 37 ppm la nuit) :
// après 3 lectures écartées de suite, la page CO2 affiche « A CALIBRER ».
static const int CO2_MIN_PLAUSIBLE = 300;
static const int CO2_MAX_PLAUSIBLE = 5000;
// CO2 très élevé : au-dessus de CO2_CONFIRMATION_PPM, une lecture ne compte qu'une fois CONFIRMÉE par
// CO2_NB_CONFIRMATION lectures de suite (une par seconde) au-dessus du seuil ET proches les unes des autres
// (toutes à ± CO2_ECART_CONFIRMATION de leur médiane). Un pic isolé ou des valeurs qui sautent sont ignorés.
static const int CO2_CONFIRMATION_PPM    = 3000;
static const uint8_t CO2_NB_CONFIRMATION = 5;
static const float CO2_ECART_CONFIRMATION = 0.10f;
static const unsigned long ANTIREBOND_SECTEUR_MS     = 500;
static const unsigned long WIFI_TIMEOUT_PSK_MS       = 20000UL;   // délai max pour se connecter à un Wi-Fi classique
static const unsigned long WIFI_TIMEOUT_EAP_MS       = 35000UL;   // eduroam est plus lent (authentification ENT)
static const unsigned long WIFI_SCAN_MAX_MS          = 12000UL;   // un scan des réseaux visibles ne dure jamais plus
static const unsigned long WIFI_PAUSE_MS             = 30000UL;   // aucun réseau connu joignable : nouvel essai après 30 s,
static const unsigned long WIFI_PAUSE_MAX_MS         = 120000UL;  // puis 60 s, puis 2 min (un scan occupe la radio, Bluetooth compris)
static const uint32_t      WIFI_SCAN_MS_CANAL        = 150;       // écoute par canal d'un scan (300 par défaut) : ~2 s au lieu de ~4 s
static const unsigned long WIFI_REESSAI_MS           = 2000UL;    // 1er essai raté : le même réseau est retenté 2 s après
                                                                  // (après un redémarrage, beaucoup de box refusent le 1er)
static const unsigned long WIFI_LOG_ECHEC_MS         = 600000UL;  // échecs en arrière-plan : une ligne au journal / 10 min
static const unsigned long WIFI_RESULTAT_MS          = 3000UL;    // durée d'affichage de "CONNECTE" / "ECHEC" à l'écran
static const uint8_t       WIFI_ECHECS_ECRAN         = 3;         // écran de connexion : après 3 essais ratés, les mesures reviennent
static const uint8_t       WIFI_SERIES_PAGE_RARE     = 2;         // après 2 séries d'essais ratées, la page Wi-Fi n'est plus montrée
static const unsigned long WIFI_PAGE_RARE_MS         = 600000UL;  // ... que toutes les 10 min (la page ÉTAT garde le logo)
static const uint8_t       WIFI_AVEUGLES_MAX         = 5;         // réseaux non vus au scan essayés par série (la radio reste libre)
static const unsigned long WIFI_REBOOT_MS            = 3600000UL; // 1 h sans Wi-Fi : on redémarre la carte
static const uint32_t HEAP_MIN_OCTETS                = 25000;     // en dessous : redémarrage (fuite mémoire ?)
static const uint32_t BLOC_MIN_OCTETS                = 10000;     // plus grand bloc libre en dessous : mémoire morcelée, redémarrage
// Anti-blocage des envois (vus en simulation sur 4 jours : chacun arrêtait les envois sans faire planter la carte)
static const unsigned long ESSAI_CLE_MS              = 900000UL;  // clé refusée (401) : nouvel essai toutes les 15 min, jamais d'arrêt définitif
static const uint8_t       ECHECS_AVANT_RECONNEXION  = 5;         // POST sans réponse alors que « connecté » : on refait la connexion Wi-Fi
static const unsigned long RECONNEXION_APRES_SILENCE_MS = 300000UL;   // ... et au moins 5 min sans la moindre réponse du serveur
static const unsigned long SANS_REPONSE_REBOOT_MS    = 6UL * 3600000UL;  // 6 h connecté sans aucune réponse du serveur : redémarrage
static const unsigned long ATTENTE_SERVEUR_MAX_MS    = 300000UL;  // délai demandé par le serveur (next_push_in_s) : 5 min au plus
// Rattrapage PAR LOTS : un envoi porte plusieurs mesures stockées (liste « points », chacune datée par « ts » : le
// serveur l'enregistre à cette date). Un lot est rempli jusqu'à la première des deux limites atteinte : LOT_MESURES_MAX
// mesures (en pratique toujours celle-là : ~11 Ko, classes de taille une fois par minute comprises), ou LOT_OCTETS_MAX (le
// serveur refuse plus de 16 Ko). La taille visée est réduite de moitié quand un envoi échoue, puis regrandit (pas quand la
// mémoire manque : fabriqué au fil de l'envoi, le lot ne pèse pas plus lourd en mémoire quand il est plus gros).
static const uint16_t LOT_MESURES_MAX                = 60;        // mesures par envoi groupé, au plus (la fraîche comprise)
static const size_t   LOT_OCTETS_MAX                 = 13312;     // 13 Ko : 3 Ko de marge sous la limite du serveur
static const size_t   LOT_OCTETS_MIN                 = 1664;      // plancher (~8 mesures)
static const uint8_t  LOT_SUCCES_AVANT_HAUSSE        = 3;         // lots acceptés de suite avant de doubler la taille visée
static const uint16_t LOT_LECTURES_MAX               = 150;       // mesures lues en flash au plus pour un lot (abîmées comprises)
static const uint8_t  LOT_REFUS_MAX                  = 3;         // lots refusés de suite (400) : lots arrêtés jusqu'au redémarrage
// Mémoire pour une connexion HTTPS (mesurée par « diag tls » le 23/11/2026, racines en bundle) : ~47 Ko occupés pendant
// la connexion, dont deux tampons de ~16,7 Ko d'un seul tenant, plus les calculs de la poignée de main. Réussi avec
// 63 Ko libres ; échouait vers 58 Ko quand les racines étaient décodées en RAM (~6 Ko). En dessous : on attend.
// Plus grand bloc : il en faut un pour le premier tampon ; le second se loge dans un autre bloc ou le reste du premier.
// Exiger les deux d'un seul tenant bloquait tout : après quelques heures, le plus grand bloc tombe vers 35 Ko (43 Ko au
// premier envoi), et l'ancien seuil de 45 Ko arrêtait les envois ET la console à distance, sans message.
// Si la mémoire manque malgré tout pendant la poignée de main, la connexion échoue proprement et sera retentée.
// Ces seuils servent quand la réserve HTTPS n'est pas en place ; avec elle, voir memoireTlsOK (réserve comptée).
static const uint32_t TLS_MEMOIRE_MIN_OCTETS         = 56000;     // mémoire libre utilisable par mbedTLS, au total
static const uint32_t TLS_BLOC_MIN_OCTETS            = 18000;     // plus grand bloc : au moins un tampon de ~16,7 Ko
static const int      REPONSE_MAX_OCTETS             = 2048;      // réponse d'AirCarto lue au plus (quelques centaines d'octets)
static const uint32_t WDT_TIMEOUT_S                  = 60;        // watchdog : redémarrage si la carte se fige

// --- Stockage hors ligne ---
// Sans réseau, chaque mesure est rangée en flash (LittleFS, partition de 896 Ko) en BINAIRE COMPACT : ENREG_OCTETS octets
// à taille fixe (22), au lieu d'environ 300 en texte JSON. Les mesures remplissent des fichiers « segments » de
// DOSSIER_MESURES, l'un après l'autre. Un segment entièrement renvoyé est supprimé ; mémoire pleine : le plus ancien
// est sacrifié (une mesure récente vaut plus qu'une vieille). Le JSON pour AirCarto n'est fabriqué qu'à l'envoi
// (ligneDepuisMesure), à partir de la mesure reconstruite (decoderEnreg).
// Ancien format binaire (42 octets par mesure, versions d'avant le 19/12/2026) : les segments déjà écrits restent lus et
// renvoyés en premier (leur premier octet vaut MESURE_FORMAT) ; tout nouveau segment est au format compact.
static const char* DOSSIER_MESURES = "/m";
static const size_t MESURE_OCTETS = 42;              // ancien format : voir decoderMesure
static const size_t ENREG_OCTETS = 22;               // format compact : voir coderEnreg
static const uint16_t ENREG_PAR_SEGMENT = 1300;      // 1300 x 22 = 28 600 octets : 7 blocs de 4 Ko de LittleFS (~3,6 h à 10 s)
static const size_t SEGMENT_OCTETS = (size_t)ENREG_PAR_SEGMENT * ENREG_OCTETS;
// 28 segments : 196 blocs + ~4 de LittleFS sur 224, il reste la marge MARGE_LIBRE_OCTETS (24 blocs). Si LittleFS manque de
// place pour le 28e (autre fichier présent), placeLibre sacrifie le plus ancien : 27 segments, ~97 h à 10 s.
static const uint8_t NB_SEGMENTS_MAX = 28;           // 28 x 1300 = 36 400 enregistrements (mesures + quelques en-têtes)
static const uint32_t CAPACITE_HORS_LIGNE = (uint32_t)NB_SEGMENTS_MAX * ENREG_PAR_SEGMENT;
// Rythme hors ligne : une mesure toutes les 10 s tant que la réserve en contient moins de MESURES_FINES_HORS_LIGNE,
// puis toutes les 30 s, pour qu'une coupure de AUTONOMIE_HORS_LIGNE_S tienne dans la réserve sans rien perdre.
// Avec x mesures à 10 s et le reste à 30 s : 10 x + 30 (CAPACITE - x) = AUTONOMIE, d'où x (au plus CAPACITE : avec le
// format compact, la réserve entière à 10 s couvre déjà les 4 jours, ~101 h : la carte reste à 10 s jusqu'au bout).
static const uint32_t AUTONOMIE_HORS_LIGNE_S = 4UL * 86400UL;   // 4 jours
static_assert(PERIODE_MESURE_RETARD_MS / 1000UL * CAPACITE_HORS_LIGNE >= AUTONOMIE_HORS_LIGNE_S,
              "réserve trop petite pour AUTONOMIE_HORS_LIGNE_S");
static const uint32_t MESURES_FINES_CALCUL =
    (PERIODE_MESURE_RETARD_MS / 1000UL * CAPACITE_HORS_LIGNE - AUTONOMIE_HORS_LIGNE_S)
    / ((PERIODE_MESURE_RETARD_MS - PERIODE_MESURE_MS) / 1000UL);
static const uint32_t MESURES_FINES_HORS_LIGNE =
    MESURES_FINES_CALCUL < CAPACITE_HORS_LIGNE ? MESURES_FINES_CALCUL : CAPACITE_HORS_LIGNE;   // 36 400 : toujours 10 s
static_assert(PERIODE_MESURE_MS / 1000UL * CAPACITE_HORS_LIGNE >= AUTONOMIE_HORS_LIGNE_S,
              "le format compact doit tenir les 4 jours à une mesure toutes les 10 s");
static const size_t MARGE_LIBRE_OCTETS = 98304;      // place toujours laissée libre à LittleFS (24 blocs) : il en a besoin
                                                     // pour écrire (copie du dernier bloc) et répartir l'usure de la flash
// Ancien format (versions d'avant) : une mesure JSON par ligne. Encore lu et renvoyé en premier, pour ne rien perdre au
// passage à cette version ; plus rien n'y est écrit. FICHIER_TMP : copie d'un compactage interrompu par une coupure.
static const char* FICHIER_BACKLOG = "/backlog.jsonl";
static const char* FICHIER_TMP     = "/backlog.tmp";
static const unsigned long ATTENTE_HEURE_MAX_MS = 900000UL;  // 15 min : au-delà sans heure NTP, une mesure d'un démarrage précédent est abandonnée

// --- Initiatives : paramètres ---
// Page courbe CO2 : COURBE_NB_BARRES barres de COURBE_MIN_PAR_BARRE minutes = la dernière heure.
#define COURBE_NB_BARRES     15
#define COURBE_MIN_PAR_BARRE 4
#define HIST_N (COURBE_NB_BARRES * COURBE_MIN_PAR_BARRE - 1)  // minutes terminées gardées (59) + la minute en cours = 1 h
static const float SEUIL_AERER_PPM      = 1000;    // page "AERER" au-dessus de 1000 (1000 pile = encore « moyen ») et x_pct_co2_1000
static const float SEUIL_ALARME_PPM     = 1500;    // buzzer au-dessus de 1500 (niveau « mauvais »)
static const float AERATION_CHUTE_PPM   = 100;     // chute de CO2 en ~2 min = aération
// Points de CO2 (moyenne des lectures) : un toutes les 10 s, les NB_POINTS_CO2 derniers sont gardés (2 min)
static const unsigned long PERIODE_POINT_CO2_MS = MODE_DEMO ? 1000UL : 10000UL;
#define NB_POINTS_CO2 12
// Flèche de tendance : pente du CO2 sur ces 2 min. Elle s'allume à partir de TENDANCE_DEBUT et ne redevient « stable »
// que sous TENDANCE_FIN : l'écart entre les deux évite qu'elle clignote autour d'un seuil unique.
static const float TENDANCE_DEBUT_PPM_MIN = 4;
static const float TENDANCE_FIN_PPM_MIN   = 2;
static const unsigned long BUZZER_PAUSE_MS = 300000UL;  // un bip toutes les 5 min au plus

// --- Alerte « hors norme » (changement brutal de l'écran) ---
// Niveaux : 0 bon | 1 moyen | 2 dégradé | 3 mauvais | 4 très mauvais | 5 extrêmement mauvais (indice ATMO)
// PM : alerte à partir de « MAUVAIS » (PM2.5 et PM1 > 25 ug/m3, PM10 > 50 ug/m3 : 50 = valeur limite journalière UE des PM10).
// CO2 : alerte à partir du niveau 2 (> 1000 ppm = SEUIL_AERER_PPM) : la page AERER s'affiche d'un coup.
static const int NIVEAU_ALERTE_PM  = 3;
static const int NIVEAU_ALERTE_CO2 = 2;
static const unsigned long ALERTE_FLASH_MS    = 100;     // pas de rafraîchissement de la respiration d'entrée (10 images / s)
static const uint8_t       ALERTE_NB_FLASH    = 30;      // 30 pas = une respiration lente de 3 s (fondu montant puis descendant)
static const unsigned long ALERTE_PULSE_MS    = 150;     // pas de rafraîchissement de la pulsation de la valeur
static const unsigned long ALERTE_PERIODE_MS  = 3000;    // période de la pulsation douce (valeur, AERER)
static const uint8_t       ALERTE_FOND_MAX    = 70;      // luminosité maxi du fond d'alerte (0..255) : plafonnée pour ne pas éblouir
static const uint8_t       ALERTE_VAL_MIN     = 140;     // luminosité mini de la valeur qui pulse (0..255)
// Courbe de respiration (1 - cos) / 2 sur 64 pas, 0..255 : en flash, aucune allocation, aucun calcul flottant
static const uint8_t RESPIRATION[64] PROGMEM = {0,1,2,5,10,15,21,29,37,47,57,67,79,90,103,115,127,140,152,165,176,188,198,208,218,226,234,240,245,250,253,254,255,254,253,250,245,240,234,226,218,208,198,188,176,165,152,140,128,115,103,90,79,67,57,47,37,29,21,15,10,5,2,1};
static inline uint8_t respiration(unsigned long ms, unsigned long periode) {   // 0..255, lisse, période `periode`
  return RESPIRATION[((ms % periode) * 64UL) / periode];
}
static const unsigned long ALERTE_REARME_MS   = 60000UL; // un même polluant ne refait pas clignoter l'écran plus d'1 fois / min

// --- Seuils d'affichage ---
// Une échelle = ses seuils + la façon de les comparer :
//   inclus = false : valeur <  seuil[i] => niveau i   (seuils "à partir de" : plus utilisé)
//   inclus = true  : valeur <= seuil[i] => niveau i   (seuils "jusqu'à", valeur arrondie comme à l'écran)
// Règle commune à la carte et au site : une valeur PILE sur un seuil est classée dans le niveau le plus BAS
// (PM2.5 = 10 -> bon ; CO2 = 800 -> bon), et l'on compare la valeur arrondie à l'unité (10,4 -> 10 -> bon).
struct Echelle { const float* seuils; uint8_t n; bool inclus; };

// CO2 (ppm) : bon <= 800 | moyen <= 1000 | dégradé <= 1500 | mauvais > 1500
static const float SEUILS_CO2[] = {800, 1000, 1500};
static const Echelle ECH_CO2 = {SEUILS_CO2, 3, true};
// PM2.5 (ug/m3), indice ATMO (arrêté du 10 juillet 2020, https://www.atmo-france.org/article/lindice-atmo) :
//   bon <= 10 | moyen <= 20 | dégradé <= 25 | mauvais <= 50 | très mauvais <= 75 | extrêmement mauvais > 75
// Aussi utilisé pour PM1 (pas de seuils réglementaires). L'ATMO porte sur des moyennes JOURNALIÈRES :
// ici on l'applique à la valeur instantanée, à titre indicatif.
static const float SEUILS_PM25[] = {10, 20, 25, 50, 75};
static const Echelle ECH_PM25 = {SEUILS_PM25, 5, true};
// PM10 (ug/m3), indice ATMO :
//   bon <= 20 | moyen <= 40 | dégradé <= 50 | mauvais <= 100 | très mauvais <= 150 | extrêmement mauvais > 150
static const float SEUILS_PM10[] = {20, 40, 50, 100, 150};
static const Echelle ECH_PM10 = {SEUILS_PM10, 5, true};

// Niveaux : 0 vert | 1 jaune | 2 orange | 3 rouge | 4 pourpre | 5 magenta (le CO2 s'arrête au rouge)
// (sur un panneau LED, un "jaune" trop orangé (255,170,0) paraît orange : on met plus de vert ;
//  le pourpre est éclairci, sinon il se confond avec le rouge)
#define NB_NIVEAUX 6
static const uint8_t PALETTE[NB_NIVEAUX][3] = {
  {0, 200, 0}, {255, 220, 0}, {255, 100, 0}, {255, 0, 0}, {255, 0, 120}, {170, 0, 255}
};
// Qualificatifs ATMO. Page "ATMO" : 7 caractères par ligne au plus ; un libellé plus long est coupé
// en deux lignes à l'espace ("TRES" / "MAUVAIS").
static const char* const LABELS_NIVEAU[NB_NIVEAUX] = {"BON", "MOYEN", "DEGRADE", "MAUVAIS", "TRES MAUVAIS", "EXTREM. MAUVAIS"};

// --- Écran : fondu entre les pages, page ÉTAT et animations ---
// Fondu au noir entre deux pages : l'ancienne s'éteint en FONDU_DEMI_MS, la nouvelle s'allume en FONDU_DEMI_MS
// (~0,4 s en tout : avant ~3 s, puis ~0,6 s, encore trop lent). Vers ou depuis la page ÉTAT (icônes), et du logo de
// démarrage à la 1re page : ~0,15 s, presque un changement net. Le temps gagné va aux pages elles-mêmes
// (INTERVALLE_PAGE_MS : 8 s au lieu de 5 s).
// Le fondu ne compte pas dans la durée d'une page : chacune reste ensuite INTERVALLE_PAGE_MS en pleine lumière.
#if TRANSITION_FONDU
static const unsigned long FONDU_DEMI_MS       = 200;
static const unsigned long FONDU_COURT_DEMI_MS = 70;
#else
static const unsigned long FONDU_DEMI_MS       = 0;
static const unsigned long FONDU_COURT_DEMI_MS = 0;
#endif
// Page ÉTAT (icônes) : revient après 3 pages de mesure (PERIODE_ETAT_MS, fondus compris), reste DUREE_ETAT_MS.
// L'état (Wi-Fi, envoi, capteurs) change rarement : un coup d'oeil suffit.
static const unsigned long PERIODE_ETAT_MS = 3 * INTERVALLE_PAGE_MS + 4 * FONDU_DEMI_MS;
static const unsigned long DUREE_ETAT_MS   = 4000;
static const unsigned long ANIM_PAS_MS = 40;           // une image d'animation toutes les 40 ms (25 i/s)

// =====================================================================
// ÉCRAN
// =====================================================================
// Broches de la carte ModuleAir vers le connecteur HUB75 de l'écran
#define P_LAT 25
#define P_A   17
#define P_B   33
#define P_C   4
#define P_D   12
#define P_E   15
#define P_OE  16

// L'objet écran : 64 colonnes x 32 lignes, puis les broches de contrôle (latch, sortie OE, sélection de lignes A à E).
// Tout le dessin passe par lui : display.drawPixel, fillRect, print...
PxMATRIX display(64, 32, P_LAT, P_OE, P_A, P_B, P_C, P_D, P_E);

// L'écran n'allume que 2 lignes sur 32 à la fois : il faut le redessiner sans
// arrêt, toutes les 4 ms. Un timer réveille une tâche qui s'en charge, en
// parallèle du reste du programme.
// Cœur 1 (celui de loop) et non plus cœur 0 : chaque ligne reste allumée 15 à 120 µs, mesurés en boucle ; sur le
// cœur 0, les interruptions du Wi-Fi et du Bluetooth (très nombreuses pendant un scan, une connexion ou le
// téléchargement d'une mise à jour) allongeaient au hasard ces durées : lignes plus claires par instants, donc
// scintillement au démarrage et pendant la mise à jour. Autre effet : loop() (qui dessine) ne tourne jamais PENDANT
// un rafraîchissement, donc elle ne peut plus redessiner un tampon que l'écran est encore en train d'afficher.
hw_timer_t* timer = NULL;
SemaphoreHandle_t refreshSem;
volatile bool rafraichissementEnCours = false;   // un envoi à l'écran est en cours (presenter attend sa fin)
volatile uint32_t nbRafraichissements = 0;
volatile bool ecranSuspendu = false;             // écran éteint, rafraîchissement arrêté (effacement de la flash)

void IRAM_ATTR onTimer() {
  BaseType_t woken = pdFALSE;
  xSemaphoreGiveFromISR(refreshSem, &woken);
  if (woken) portYIELD_FROM_ISR();
}

// ---------- Fondu entre deux pages, joué par la tâche de l'écran ----------
// Avant, loop() changeait la luminosité à chaque tour : ~20 ms au mieux, et rien pendant la lecture des capteurs ou
// une commande (jusqu'à plusieurs dixièmes de seconde) : le fondu avançait par à-coups, et restait parfois au noir.
// Désormais la luminosité est recalculée par refreshTask à chaque image (60 à 125 fois par seconde), d'après l'heure :
// le fondu est régulier quoi que fasse loop(). La nouvelle page est dessinée par loop() dès le DÉBUT du fondu, dans le
// tampon caché (double tampon) ; refreshTask la montre elle-même à l'instant où l'écran est noir.
//   fonduEtat : 0 aucun | 1 l'ancienne page s'éteint | 2 la nouvelle s'allume
volatile uint8_t fonduEtat = 0;
volatile unsigned long fonduT0 = 0;          // début de la phase en cours (millis)
volatile unsigned long fonduDemi = 0;        // durée d'une phase (ms)
volatile bool fonduPagePrete = false;        // nouvelle page dessinée dans le tampon caché : montrée au noir
portMUX_TYPE verrouFondu = portMUX_INITIALIZER_UNLOCKED;
volatile uint16_t lumEcranPleine = 255;      // luminosité PxMatrix (0..255) hors fondu (reglerLuminositeEcran)

// Luminosité de l'image qui commence (refreshTask, au début de chaque image), en 1/256 de pas PxMatrix (0..65280) :
// les derniers instants d'un fondu, près du noir, restent progressifs. Fondu en carré de l'avancement (l'œil voit une
// baisse régulière ; une variation linéaire semble finir d'un coup).
static uint32_t luminositeImage() {
  uint32_t lum = (uint32_t)lumEcranPleine << 8;
  portENTER_CRITICAL(&verrouFondu);
  uint8_t etat = fonduEtat;
  if (etat != 0) {
    unsigned long now = millis(), t = now - fonduT0, d = fonduDemi;
    if (etat == 1 && t >= d) {
      if (fonduPagePrete) {
#if DOUBLE_BUFFER
        display.showBuffer();      // au noir : la nouvelle page (déjà dessinée) remplace l'ancienne
#endif
        fonduPagePrete = false;
        fonduEtat = etat = 2;
        fonduT0 = now;
        t = 0;
      } else {
        lum = 0;                   // page pas encore prête : on reste au noir
        etat = 0xFF;
      }
    }
    if (etat == 1 || etat == 2) {
      if (etat == 2 && t >= d) {
        fonduEtat = 0;             // fin du fondu : pleine luminosité
      } else {
        uint32_t f = d ? 255UL * t / d : 255UL;
        if (f > 255UL) f = 255UL;
        if (etat == 1) f = 255UL - f;
        lum = lum * f / 255UL * f / 255UL;
      }
    }
  }
  portEXIT_CRITICAL(&verrouFondu);
  return lum;
}

#if ECRAN_TEMPS_PRECIS
// ---------- Affichage précis ----------
// display() de PxMatrix allume chaque ligne pendant un temps compté en microsecondes ENTIÈRES, en attendant que
// micros() avance. À faible luminosité (nuit, fondus), ces temps tombent à 1 ou 2 µs, arrondis au hasard à ±1 µs selon
// l'instant où tombe le tic de micros(), et rallongés quand une interruption (tic du système toutes les 1 ms, port
// série) arrive pendant qu'une ligne est allumée : chaque ligne avait une luminosité différente à chaque image (texte
// qui scintille et « grésille ») et le plan de couleur le plus faible tombait à 0 µs (couleurs faussées, détails
// sombres effacés). Pendant une écriture en mémoire flash (mise à jour), le processeur s'arrêtait parfois une ligne
// allumée : éclairs. afficherPlan fait le même travail (mêmes tampons, mêmes lignes, même ordre), mais allume chaque
// ligne un nombre EXACT de cycles du processeur (1/240 µs), interruptions masquées le temps de l'éclair (au plus
// 120 µs) : plus de hasard ni de plan perdu, et une écriture en flash attend la fin de l'éclair (l'écran est alors
// éteint, au lieu d'une ligne qui reste allumée).
static uint32_t cyclesParMicro = 240;   // fréquence du processeur en MHz (lue dans setupDisplay)

static inline __attribute__((always_inline)) uint32_t cyclesCpu() {
  uint32_t c;
  __asm__ __volatile__("rsr %0, ccount" : "=a"(c));
  return c;
}

// Allume la ligne déjà chargée pendant « cycles » cycles exactement (fonction en mémoire interne : aucune attente de
// la mémoire flash pendant l'éclair).
static void IRAM_ATTR eclairLigne(uint32_t cycles) {
  UBaseType_t masque = portSET_INTERRUPT_MASK_FROM_ISR();
  const uint32_t t0 = cyclesCpu();
  REG_WRITE(GPIO_OUT_W1TC_REG, 1UL << P_OE);   // OE à 0 : la ligne s'allume
  while ((uint32_t)(cyclesCpu() - t0) < cycles) { }
  REG_WRITE(GPIO_OUT_W1TS_REG, 1UL << P_OE);   // OE à 1 : éteinte
  portCLEAR_INTERRUPT_MASK_FROM_ISR(masque);
}

// Durée d'allumage du plan de couleur le plus faible (les autres : ×2, ×4, ×8), pour une luminosité PxMatrix en 1/256
// (0..65280) : même formule que display(30) de PxMatrix (30 µs × 2^plan × luminosité / 255 / 2), sans l'arrondi à la µs.
static uint32_t cyclesPlanFaible(uint32_t lum256) {
  return (uint32_t)((30ULL * lum256 * cyclesParMicro + 65280ULL) / 130560ULL);
}

// Un « plan de couleur » de toute l'image (1 bit sur 4 de chaque couleur), comme un appel à display() de PxMatrix
// (puce SHIFT, sans fast update) : pour chaque ligne, sélection, envoi des pixels, verrou, éclair.
static void afficherPlan(uint32_t cyclesPlan0) {
  const uint8_t plan = display._display_color;
#if DOUBLE_BUFFER
  auto tampon = display._active_buffer ? &display.PxMATRIX_buffer2 : &display.PxMATRIX_buffer;
#else
  auto tampon = &display.PxMATRIX_buffer;
#endif
  const uint16_t n = display._send_buffer_size;
  const uint32_t duree = cyclesPlan0 << plan;
  for (uint8_t i = 0; i < display._row_pattern; i++) {
    display.set_mux(i);
    SPI.writeBytes(&(*tampon)[plan][i * n], n);
    digitalWrite(P_LAT, HIGH);
    digitalWrite(P_LAT, LOW);
    if (duree != 0) eclairLigne(duree);
  }
  display._display_color = (uint8_t)((plan + 1) % PxMATRIX_COLOR_DEPTH);
}
#endif

void refreshTask(void*) {
  uint32_t lumImage = 255UL << 8;   // luminosité de l'image en cours (fixée à son 1er plan : mêmes poids pour ses 4 plans)
  for (;;) {
    if (xSemaphoreTake(refreshSem, portMAX_DELAY)) {
      if (ecranSuspendu) continue;   // le dernier envoi a laissé les LED éteintes : écran noir, sans clignoter
      rafraichissementEnCours = true;
      if (display._display_color == 0) lumImage = luminositeImage();
#if ECRAN_TEMPS_PRECIS
      afficherPlan(cyclesPlanFaible(lumImage));
#else
      display.setBrightness((uint8_t)(lumImage >> 8));
      display.display(30);  // durée d'allumage de chaque ligne, en µs
#endif
      rafraichissementEnCours = false;
      nbRafraichissements++;
    }
  }
}

static const BaseType_t COEUR_ECRAN = 1;   // cœur de refreshTask (le même que loop : voir plus haut)
TaskHandle_t hTacheEcran = NULL;           // pile restante de refreshTask (commande status)

void setupDisplay() {
#if ECRAN_TEMPS_PRECIS
  cyclesParMicro = getCpuFrequencyMhz();
  if (cyclesParMicro == 0) cyclesParMicro = 240;
#endif
  display.begin(16);  // balayage 1/16
  display.setDriverChip(SHIFT);
  display.setColorOrder(RRBBGG);  // couleurs inversées ? essayez RRGGBB
  display.setBrightness(255);     // luminosité : 0 à 255, ici le maximum
  display.clearDisplay();
  // Le timer « donne » ce sémaphore toutes les 4 ms ; refreshTask l'attend, se réveille et rafraîchit l'écran.
  // (le timer est créé ici, depuis setup, donc sur le cœur 1 lui aussi : réveil sans passer d'un cœur à l'autre)
  refreshSem = xSemaphoreCreateBinary();
  // Pile de 2,5 Ko (4 Ko avant le 20/12) : la tâche ne fait que des écritures SPI et des digitalWrite, sans tampon local.
  // « status » affiche ce qu'il en reste (« écran ») : la ré-agrandir si cela descend sous 600 octets.
  xTaskCreatePinnedToCore(refreshTask, "refresh", 2560, NULL, configMAX_PRIORITIES - 1, &hTacheEcran, COEUR_ECRAN);  // priorité max
  timer = timerBegin(0, 80, true);        // 80 MHz / 80 : un tic par µs
  timerAttachInterrupt(timer, &onTimer, true);
  timerAlarmWrite(timer, 4000, true);     // toutes les 4000 µs, en boucle
  timerAlarmEnable(timer);
}

// Luminosité de l'écran, avec la cadence de rafraîchissement qui va avec (à utiliser à la place de setBrightness).
// PxMatrix affiche un « plan de couleur » (1 bit sur 4) par appel : une image complète demande 4 appels, soit 16 ms
// à 4 ms d'intervalle (~60 images/s). À faible luminosité, chaque ligne ne s'allume que 1 à 4 µs par plan et les
// plans les plus faibles tombent à 0 µs : un pixel ne s'allume plus qu'UNE fois par image, un éclair bref 60 fois
// par seconde, qui se voit (scintillement, aussi pendant les fondus, qui passent par ces niveaux). En pleine lumière,
// chaque pixel s'allume sur plusieurs plans, l'œil ne voit rien.
// Un appel est alors bien plus court : sous ~50 % de luminosité, on rafraîchit 2 fois plus souvent (toutes les 2 ms,
// ~125 images/s), et chaque éclair est raccourci d'autant (luminosité passée à PxMatrix × période / 4 ms) : la
// lumière perçue reste la même à chaque niveau de « lum », seul le scintillement disparaît. La part du processeur
// reste celle de la pleine lumière (~35 % du cœur 1). Pas en dessous de 2 ms : les éclairs, comptés en µs entières,
// deviendraient trop courts et les couleurs perdraient des nuances.
static uint16_t periodeRafraichissementUs = 4000;
void reglerLuminositeEcran(uint8_t lum) {
  if (timer == NULL) { display.setBrightness(lum); lumEcranPleine = lum; return; }   // (avant setupDisplay : 4 ms)
  // durée moyenne d'un appel : 16 lignes × (~25 µs d'envoi + allumage moyen des 4 plans, 56 µs à 255)
  uint32_t appelUs = 16UL * (25UL + 56UL * lum / 255UL);
  uint32_t p = appelUs * 100UL / 35UL;          // ~35 % du cœur 1
  p = (p + 250UL) / 500UL * 500UL;              // par pas de 500 µs
  if (p < 2000UL) p = 2000UL;
  if (p > 4000UL) p = 4000UL;
  uint32_t lumEcran = ((uint32_t)lum * p + 2000UL) / 4000UL;   // même lumière qu'à 4 ms
  if (lum > 0 && lumEcran == 0) lumEcran = 1;
  display.setBrightness((uint8_t)lumEcran);
  lumEcranPleine = (uint16_t)lumEcran;          // refreshTask en part (fondu compris), dès l'image suivante
  if (p == periodeRafraichissementUs) return;
  periodeRafraichissementUs = (uint16_t)p;
  timerAlarmWrite(timer, p, true);
  timerWrite(timer, 0);   // sinon, si le compteur avait déjà dépassé la nouvelle échéance, il ne la croiserait plus
}

// =====================================================================
// TYPES ET VARIABLES GLOBALES
// =====================================================================
// ---------- Connexions HTTPS (AirCarto, relais) ----------
// Arduino-ESP32 2.x vérifie l'autorité et le NOM du serveur, mais PAS les dates des certificats (option
// MBEDTLS_HAVE_TIME_DATE absente). Cette classe ajoute le contrôle de la date de fin du certificat du serveur à
// CHAQUE ouverture de connexion, y compris celles que HTTPClient ouvre lui-même : la clé du groupe ou le jeton du
// relais ne partent qu'ensuite. (HTTPClient appelle connect(hote, port, délai), virtuelle : c'est elle qu'on
// remplace.)
bool certificatsALaDate(WiFiClientSecure &c, const char* quoi, const mbedtls_x509_time* finReprise = nullptr);

// ---------- Reprise de session HTTPS ----------
// Vu le 19/12 (Bluetooth actif, ~22 Ko de mémoire générale) : « RSA - The public key operation failed : BIGNUM -
// Memory allocation failed » une fois sur deux ou trois. Une poignée de main COMPLÈTE lit la chaîne de certificats
// (~6 Ko), calcule l'échange de clés et vérifie des signatures RSA jusqu'à 4096 bits : c'est elle qui vide la mémoire.
// Chaque poignée de main réussie laisse une « session » (identifiant et/ou ticket du serveur, RFC 5077) : on en garde
// une copie, et la connexion suivante au même serveur la propose. Si le serveur l'accepte (reprise), la poignée de
// main ne contient plus ni certificats, ni échange de clés, ni RSA : quelques Ko au lieu d'une vingtaine.
// Sécurité : mécanisme standard de TLS 1.2. Une reprise n'aboutit que si le serveur prouve qu'il connaît le secret de
// la session d'origine, établie avec un certificat vérifié (autorité, nom, signatures, date) ; personne d'autre ne
// peut la terminer. La date de fin du certificat, vue alors, est gardée et revérifiée à chaque reprise
// (certificatsALaDate). Refus du serveur (session expirée) : poignée de main complète, comme avant.
// La copie ne garde pas le certificat du serveur (~3 Ko de moins en mémoire en permanence).
// Branchement : platformio.ini relie mbedtls_ssl_handshake (appelée par WiFiClientSecure) à
// __wrap_mbedtls_ssl_handshake (plus bas) ; sans ce lien, rien ne change (aucune reprise, connexions complètes).
static const size_t TICKET_TLS_MAX_OCTETS = 1024;           // ticket plus gros : pas gardé
static const uint32_t SESSION_TLS_DUREE_MAX_S = 6UL * 3600UL;   // au plus 6 h, même si le serveur annonce plus
static const uint32_t SESSION_TLS_SANS_TICKET_S = 1800UL;       // identifiant seul (cache du serveur) : 30 min
struct SessionTls {
  mbedtls_ssl_session s;          // copie SANS le certificat (peer_cert nul), ticket recopié à part
  bool valide;
  uint8_t refusDeSuite;           // propositions refusées de suite (remis à 0 par une reprise acceptée)
  char hote[64];
  mbedtls_x509_time finCert;      // fin de validité du certificat du serveur, vue à la poignée de main complète
  unsigned long tEnreg;
  uint32_t dureeMs;
  bool proposee, reprise, notee;  // connexion en cours : session proposée, acceptée, résultat noté
  uint32_t nbReprises, nbCompletes, nbRefus;   // diagnostic (status)
  uint32_t prisComplete, prisReprise;          // mémoire générale prise au plus par une poignée de main (status)
};
static SessionTls* volatile sessionTlsCible = nullptr;   // connexion en cours (sous mutexTls), sinon nul
static TaskHandle_t sessionTlsTache = nullptr;            // tâche qui l'ouvre (le Wi-Fi d'eduroam fait aussi du TLS)
// Plus bas de mémoire générale vu par mbedTLS pendant la connexion en cours (noterCreuxTls) : mémoire réellement prise.
static volatile uint32_t tlsMinConnexion = UINT32_MAX;
void connexionTlsReussie();   // (plus bas : la récupération par redémarrage n'a plus lieu d'être)
static void effacerSessionTls(SessionTls &st) {
  if (st.s.ticket) { mbedtls_platform_zeroize(st.s.ticket, st.s.ticket_len); free(st.s.ticket); }
  mbedtls_platform_zeroize(&st.s, sizeof(st.s));
  st.valide = false;
}
// Appelée à la fin d'une poignée de main réussie (tâche de la connexion, pas d'allocation sauf un nouveau ticket).
static void noterSessionTls(SessionTls &st, const mbedtls_ssl_context* ssl) {
  const mbedtls_ssl_session* src = ssl->session;
  st.notee = true;
  st.reprise = st.proposee && src->peer_cert == nullptr;   // reprise : aucun certificat reçu (notre copie n'en a pas)
  if (st.reprise) {
    st.nbReprises++;
    st.refusDeSuite = 0;
  } else {
    st.nbCompletes++;
    if (st.proposee) { st.nbRefus++; if (st.refusDeSuite < 255) st.refusDeSuite++; }
    if (src->peer_cert == nullptr) { effacerSessionTls(st); return; }   // (ne doit pas arriver)
    st.finCert = src->peer_cert->valid_to;
  }
  bool aTicket = src->ticket != nullptr && src->ticket_len > 0;
  // Reprise refusée et aucun nouveau ticket : la session porte encore NOTRE ancien ticket (refusé) : on ne le garde pas.
  if (!st.reprise && st.proposee && aTicket && st.valide && st.s.ticket_len == src->ticket_len &&
      memcmp(st.s.ticket, src->ticket, src->ticket_len) == 0) aTicket = false;
  if ((src->id_len == 0 && !aTicket) || (aTicket && src->ticket_len > TICKET_TLS_MAX_OCTETS)) { effacerSessionTls(st); return; }
  // Reprise sans nouveau ticket : c'est la même session, rien à recopier (pas d'allocation à chaque envoi) ; elle
  // garde aussi sa date d'origine (le serveur compte sa durée depuis la poignée de main complète).
  if (st.reprise && st.valide && st.s.id_len == src->id_len && memcmp(st.s.id, src->id, src->id_len) == 0 &&
      st.s.ticket_len == src->ticket_len && (!aTicket || memcmp(st.s.ticket, src->ticket, src->ticket_len) == 0)) return;
  unsigned char* t = nullptr;
  if (aTicket) {
    t = (unsigned char*)malloc(src->ticket_len);
    if (t == nullptr) { effacerSessionTls(st); return; }
    memcpy(t, src->ticket, src->ticket_len);
  }
  effacerSessionTls(st);
  memcpy(&st.s, src, sizeof(st.s));
  st.s.peer_cert = nullptr;
  st.s.ticket = t;
  if (!aTicket) { st.s.ticket_len = 0; st.s.ticket_lifetime = 0; }
  strlcpy(st.hote, ssl->hostname ? ssl->hostname : "", sizeof(st.hote));
  uint32_t duree = aTicket ? src->ticket_lifetime : SESSION_TLS_SANS_TICKET_S;
  if (duree == 0) duree = SESSION_TLS_SANS_TICKET_S;
  if (duree > SESSION_TLS_DUREE_MAX_S) duree = SESSION_TLS_DUREE_MAX_S;
  st.dureeMs = duree * 1000UL;
  st.tEnreg = millis();
  st.valide = true;
}
static bool sessionTlsUtilisable(const SessionTls &st) {
  return st.valide && millis() - st.tEnreg < st.dureeMs;
}
extern "C" {
int __real_mbedtls_ssl_handshake(mbedtls_ssl_context* ssl);
int __wrap_mbedtls_ssl_handshake(mbedtls_ssl_context* ssl) {
  SessionTls* st = sessionTlsCible;
  if (st == nullptr || ssl == nullptr || xTaskGetCurrentTaskHandle() != sessionTlsTache) return __real_mbedtls_ssl_handshake(ssl);
  // Tout premier appel (rien encore envoyé) : on propose la session gardée pour ce même serveur.
  if (ssl->state == MBEDTLS_SSL_HELLO_REQUEST && !st->proposee && sessionTlsUtilisable(*st) && ssl->hostname != nullptr &&
      strcmp(ssl->hostname, st->hote) == 0) {
    if (mbedtls_ssl_set_session(ssl, &st->s) == 0) st->proposee = true;
  }
  const int r = __real_mbedtls_ssl_handshake(ssl);
  if (r == 0 && !st->notee && ssl->session != nullptr) noterSessionTls(*st, ssl);
  return r;
}
}

// Racines : « bundle » en mémoire flash (racines_bundle.h) et non liste en texte (setCACert). Avec setCACert, la
// carte décodait toutes les racines en mémoire vive pendant la poignée de main (~6 Ko pour AirCarto, ~18 Ko pour le
// relais) : il ne restait plus assez de mémoire pour vérifier la signature RSA 4096 bits de la chaîne d'AirCarto
// (« diag tls » : BIGNUM - Memory allocation failed, vu comme « not correctly signed by the trusted CA »).
// Avec le bundle, la vérification est la même (chaîne, signatures, nom du serveur) ; seule la racine utile est lue,
// au moment de vérifier la signature du haut de la chaîne. Bundle illisible : aucune racine, connexion refusée.
class ClientTlsDate : public WiFiClientSecure {
 public:
  explicit ClientTlsDate(const char* q) : quoi(q) { memset(&session, 0, sizeof(session)); }
  // Le bundle n'est réglé qu'à l'ouverture (connect), sous le verrou mutexTls : l'autre tâche peut être en pleine
  // poignée de main avec le sien.
  void racines(const uint8_t* b) { bundle = b; _CA_cert = nullptr; _use_insecure = false; _use_ca_bundle = (b != nullptr); }
  using WiFiClientSecure::connect;
  int connect(const char* hote, uint16_t port, int32_t delai) override {
    if (bundle == nullptr) return 0;               // jamais sans racines
    bundleCourant = bundle;                        // commun à toute la carte : on remet le nôtre (sous mutexTls)
    session.proposee = session.reprise = session.notee = false;
    const uint32_t libreAvant = heap_caps_get_free_size(MALLOC_CAP_8BIT | MALLOC_CAP_INTERNAL);
    tlsMinConnexion = UINT32_MAX;
    sessionTlsTache = xTaskGetCurrentTaskHandle();
    sessionTlsCible = &session;                    // (sous mutexTls : une seule connexion à la fois)
    const int ok = WiFiClientSecure::connect(hote, port, delai);
    sessionTlsCible = nullptr;
    echecMemoire = false;
    if (!ok) {
      // Poignée de main à court de mémoire (« BIGNUM - Memory allocation failed », « Allocation of memory failed »…) :
      // un report, pas une panne (ni le réseau ni le serveur ne sont en cause).
      char err[96] = "";
      lastError(err, sizeof(err));
      echecMemoire = strstr(err, "lloc") != nullptr;
      return 0;
    }
    const uint32_t bas = tlsMinConnexion;
    if (bas != UINT32_MAX && libreAvant > bas) {
      uint32_t &pris = session.reprise ? session.prisReprise : session.prisComplete;
      if (libreAvant - bas > pris) pris = libreAvant - bas;
    }
    if (!certificatsALaDate(*this, quoi, session.reprise ? &session.finCert : nullptr)) {
      stop();
      effacerSessionTls(session);
      return 0;
    }
    tOuverture = millis() | 1UL;
    connexionTlsReussie();
    return 1;
  }
  unsigned long tOuverture = 0;   // fin de la poignée de main (la requête part juste après) ; 0 = pas ouverte
  // Une reprise de session est-elle probable ? Oui dès qu'une session est gardée (chaque poignée de main complète en
  // laisse une neuve), sauf si ce serveur a refusé les 2 dernières propositions : moins de mémoire requise.
  bool repriseProbable() const { return session.refusDeSuite < 2 && sessionTlsUtilisable(session); }
  // Reports faute de mémoire de suite, et dernier essai forcé (memoirePourConnexion)
  uint8_t reportsDeSuite = 0;
  unsigned long tEssaiForce = 0;
  bool echecMemoire = false;      // la dernière ouverture a échoué faute de mémoire
  uint32_t nbEssaisForces = 0;
  void oublierSession() { effacerSessionTls(session); }
  SessionTls session;
 private:
  const char* quoi;
  const uint8_t* bundle = nullptr;
};
// Une seule connexion HTTPS à la fois (~40 Ko de mémoire chacune) : tacheEnvoi (AirCarto) et tacheRelais se passent
// ce verrou. AirCarto attend jusqu'à 5 s (sinon l'envoi est reporté au créneau suivant), le relais jusqu'à 20 s ;
// le relais laisse toujours au moins SYNC_LIVE_MS libres entre deux échanges, dans lesquels AirCarto passe.
SemaphoreHandle_t mutexTls = NULL;
TaskHandle_t hTacheLoop = NULL, hTacheEnvoi = NULL, hTacheRelais = NULL, hTacheMemo = NULL;   // pile restante (status)
// ---------- Réserve mémoire des connexions HTTPS ----------
// Une connexion HTTPS demande deux tampons de ~16,7 Ko d'un seul tenant (réception, émission). Pris puis rendus à
// chaque échange (AirCarto toutes les 10 s quand des mesures sont en retard, relais toutes les 1 à 20 s), ils
// morcelaient la mémoire : de petits blocs alloués pendant la connexion restaient ensuite au milieu de leur place.
// Après quelques heures : 60 Ko libres mais plus un seul bloc de 17 Ko (« échange reporté, mémoire insuffisante »),
// et quand la connexion partait quand même, la vérification du certificat manquait de mémoire en pleine poignée de
// main (« X509 - A fatal error occurred... vrfy callback failed »).
// Désormais ces tampons sont réservés UNE FOIS, au démarrage (mémoire encore d'un seul tenant) ; mbedTLS les reçoit à
// chaque connexion (mbedtls_platform_set_calloc_free) et ils ne passent plus par la mémoire générale. Toute autre
// demande de mbedTLS va à la mémoire générale comme avant, de même qu'un grand tampon de plus si la réserve est
// prise (eduroam qui se réauthentifie pendant un échange). Sécurité inchangée : même bibliothèque, mêmes
// vérifications ; seule change l'adresse des tampons.
#if defined(MBEDTLS_SSL_IN_BUFFER_LEN) && defined(MBEDTLS_SSL_OUT_BUFFER_LEN)
static const size_t TAMPON_TLS_OCTETS = (MBEDTLS_SSL_IN_BUFFER_LEN > MBEDTLS_SSL_OUT_BUFFER_LEN)
                                        ? MBEDTLS_SSL_IN_BUFFER_LEN : MBEDTLS_SSL_OUT_BUFFER_LEN;
#define NB_TAMPONS_TLS ((MBEDTLS_SSL_OUT_BUFFER_LEN > 8192) ? 2 : 1)   // émission courte (4 Ko) : un seul grand
#else
static const size_t TAMPON_TLS_OCTETS = 16384 + 512;   // 16 Ko de contenu + en-tête et marge de chiffrement
#define NB_TAMPONS_TLS 2
#endif
static const size_t TAMPON_TLS_MIN_OCTETS = 8192;      // demande plus petite : mémoire générale
// Avec la réserve, la mémoire générale ne sert plus qu'aux calculs de la poignée de main (blocs de 3 Ko au plus).
static const uint32_t TLS_BLOC_RESERVE_MIN_OCTETS = 6144;
// Reprise de session : ni certificats ni RSA, les demandes de mbedTLS restent sous 3 Ko (6,4 Ko pris au total, relevé du
// 20/12). Avec 6144 ici aussi, AirCarto restait reporté sans fin : 21,7 Ko libres mais plus grand bloc 5620 octets.
static const uint32_t TLS_BLOC_REPRISE_MIN_OCTETS = 4096;
// Mémoire générale (hors réserve) demandée avant d'ouvrir une connexion, réserve en place. Avant le 19/12 : 22,2 Ko pour
// toute poignée de main (56 000 réserve comprise). Relevé du 19/12 : une poignée de main COMPLÈTE partie avec ~22 Ko a
// manqué de mémoire en vérifiant une signature RSA (« BIGNUM - Memory allocation failed », 1 Ko refusé, plus grand bloc
// 1012). Complète : certificats, échange de clés, RSA, plus les tampons Wi-Fi qui arrivent pendant ce temps : 24 Ko.
// (26 Ko le 19/12 à 847ee53 : trop strict, le relais restait reporté avec 26,1 Ko libres stables.)
// Reprise de session probable (voir « Reprise de session HTTPS ») : ni certificats ni RSA, 14 Ko suffisent. Si le
// serveur refuse finalement la reprise et que la mémoire manque, l'échec est compté comme un report (pas une panne).
// Jamais de blocage sans fin : après REPORTS_AVANT_ESSAI reports de suite, un essai part quand même s'il reste au
// moins TLS_GENERAL_ESSAI_OCTETS (une fois par minute au plus), voir memoirePourConnexion. « status » affiche la
// mémoire réellement prise par une poignée de main complète et par une reprise, pour ajuster ces seuils.
static const uint32_t TLS_GENERAL_COMPLET_OCTETS = 24576;
static const uint32_t TLS_GENERAL_REPRISE_OCTETS = 14336;
static const uint32_t TLS_GENERAL_ESSAI_OCTETS   = 20480;
static const uint8_t  REPORTS_AVANT_ESSAI        = 3;
static const unsigned long ESSAI_FORCE_ECART_MS  = 60000UL;
static const uint32_t BLOC_MIN_RESERVE_OCTETS     = 6144;   // verifierMemoire, réserve en place

extern "C" int mbedtls_platform_set_calloc_free(void* (*)(size_t, size_t), void (*)(void*)) __attribute__((weak));
static uint8_t* tamponsTls[NB_TAMPONS_TLS] = {};
static volatile bool tamponTlsPris[NB_TAMPONS_TLS] = {};
static uint8_t nbTamponsTls = 0;                    // tampons réellement réservés (0 : fonctionnement d'avant)
static portMUX_TYPE verrouTamponsTls = portMUX_INITIALIZER_UNLOCKED;
volatile uint32_t nbGrandsHorsReserve = 0;          // grands tampons servis par la mémoire générale (réserve prise)
// Creux de mémoire libre vu à chaque demande de mbedTLS (poignée de main : certificats, calculs) : dit si le creux de
// ESP.getMinFreeHeap() vient bien d'une connexion HTTPS. UINT32_MAX = aucune demande encore. Lecture seule ailleurs.
static volatile uint32_t tlsMinLibre = UINT32_MAX;
// Les dernières demandes de mbedTLS (taille, mémoire libre juste après, tâche, 'R' = servie par la réserve) : au moment d'un
// nouveau plus bas, on en garde une copie = ce qui a mangé la mémoire juste avant. Affiché par « status ».
struct DemandeTls { uint32_t taille, libreApres; char tache[6]; char reserve; };
static const uint8_t NB_DEMANDES_TLS = 14;
static DemandeTls anneauTls[NB_DEMANDES_TLS], demandesCreux[NB_DEMANDES_TLS];
static uint8_t posAnneauTls = 0;
static uint32_t blocAuCreux = 0;                 // plus grand bloc libre au plus bas
static portMUX_TYPE verrouAnneauTls = portMUX_INITIALIZER_UNLOCKED;
static void copierGrosses();   // (plus bas)
static void sauverCaptureRtc(uint32_t libre);
static inline void noterCreuxTls(size_t taille, bool reserve) {
  bool nouveauBasTls = false;
  uint32_t l = heap_caps_get_free_size(MALLOC_CAP_8BIT | MALLOC_CAP_INTERNAL);
  const char* t = pcTaskGetTaskName(NULL);
  portENTER_CRITICAL(&verrouAnneauTls);
  DemandeTls &d = anneauTls[posAnneauTls];
  d.taille = (uint32_t)taille; d.libreApres = l; d.reserve = reserve ? 'R' : '-';
  if (l < tlsMinConnexion) tlsMinConnexion = l;
  strncpy(d.tache, t ? t : "?", sizeof(d.tache) - 1); d.tache[sizeof(d.tache) - 1] = 0;
  posAnneauTls = (posAnneauTls + 1) % NB_DEMANDES_TLS;
  if (l < tlsMinLibre) {
    tlsMinLibre = l;
    for (uint8_t i = 0; i < NB_DEMANDES_TLS; i++) demandesCreux[i] = anneauTls[(posAnneauTls + i) % NB_DEMANDES_TLS];  // anciennes -> récentes
    blocAuCreux = heap_caps_get_largest_free_block(MALLOC_CAP_8BIT | MALLOC_CAP_INTERNAL);
    nouveauBasTls = true;
  }
  portEXIT_CRITICAL(&verrouAnneauTls);
  if (nouveauBasTls) { copierGrosses(); sauverCaptureRtc(l); }   // copie des grosses demandes juste avant ce plus bas
}

static void* tlsCalloc(size_t n, size_t taille) {
  if (n != 0 && taille > SIZE_MAX / n) return nullptr;
  size_t total = n * taille;
  if (total > TAMPON_TLS_MIN_OCTETS && total <= TAMPON_TLS_OCTETS) {
    for (uint8_t i = 0; i < nbTamponsTls; i++) {
      bool libre = false;
      portENTER_CRITICAL(&verrouTamponsTls);
      if (!tamponTlsPris[i]) { tamponTlsPris[i] = true; libre = true; }
      portEXIT_CRITICAL(&verrouTamponsTls);
      if (libre) { memset(tamponsTls[i], 0, total); noterCreuxTls(total, true); return tamponsTls[i]; }
    }
    if (nbTamponsTls > 0) nbGrandsHorsReserve++;
  }
  void* p = heap_caps_calloc(n, taille, MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT);
  noterCreuxTls(total, false);
  return p;
}

static void tlsFree(void* p) {
  if (p == nullptr) return;
  for (uint8_t i = 0; i < nbTamponsTls; i++) {
    if (p == tamponsTls[i]) {
      portENTER_CRITICAL(&verrouTamponsTls);
      tamponTlsPris[i] = false;
      portEXIT_CRITICAL(&verrouTamponsTls);
      return;
    }
  }
  heap_caps_free(p);   // (même mémoire que l'allocateur d'origine d'ESP-IDF)
}

uint8_t tamponsTlsLibres() {
  uint8_t n = 0;
  for (uint8_t i = 0; i < nbTamponsTls; i++) if (!tamponTlsPris[i]) n++;
  return n;
}
uint32_t octetsReserveLibres() { return (uint32_t)tamponsTlsLibres() * TAMPON_TLS_OCTETS; }
bool reserveTlsComplete() { return nbTamponsTls == NB_TAMPONS_TLS; }

// Au tout début de setup(), avant le Wi-Fi et le Bluetooth : la mémoire est encore d'un seul tenant.
// Faux si cette version de mbedTLS ne permet pas de lui fournir sa mémoire (la carte fonctionne alors comme avant).
bool reserverTamponsTls() {
  if (mbedtls_platform_set_calloc_free == nullptr) return false;
  for (uint8_t i = 0; i < NB_TAMPONS_TLS; i++) {
    uint8_t* t = (uint8_t*)heap_caps_malloc(TAMPON_TLS_OCTETS, MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT);
    if (t == nullptr) break;
    tamponsTls[nbTamponsTls++] = t;
  }
  if (nbTamponsTls > 0) mbedtls_platform_set_calloc_free(tlsCalloc, tlsFree);
  return true;
}

// Assez de mémoire pour ouvrir une connexion HTTPS ? (mémoire « 8 bits » interne : celle que mbedTLS peut utiliser)
// Réserve complète et libre : il ne faut plus, dans la mémoire générale, que la place des calculs de la poignée de
// main (TLS_GENERAL_COMPLET_OCTETS, ou TLS_GENERAL_REPRISE_OCTETS pour une reprise de session) et des blocs de
// quelques Ko. Sinon : les seuils d'avant.
// enMoins : octets qui seront pris d'ici là (un lot de mesures), retirés de la mémoire libre et, au pire, du plus
// grand bloc.
// ---------- Récupération : plus aucune connexion HTTPS possible faute de mémoire ----------
// Vu le 19/12 (rattrapage de 7000 mesures avec le Bluetooth) : après les creux, la mémoire reste morcelée pour de bon
// (19 Ko libres, plus grand bloc 6900 octets, sans bouger pendant des minutes) ; le relais est reporté chaque minute et
// les lots aussi, jusqu'au redémarrage. tBlocageTls note depuis quand memoireTlsOK refuse sans interruption ; au-delà de
// TLS_BLOQUE_REBOOT_MS (réseau présent), verifierMemoire demande un redémarrage PROPRE : la tâche d'envoi range d'abord
// en flash les mesures encore en RAM (rien n'est perdu), puis redémarre. La cause est affichée au démarrage suivant.
static const unsigned long TLS_BLOQUE_REBOOT_MS     = 600000UL;    // 10 min sans connexion HTTPS possible
static const unsigned long TLS_BLOQUE_UPTIME_MIN_MS = 1200000UL;   // jamais dans les 20 premières minutes (pas de boucle)
static volatile unsigned long tBlocageTls = 0;                     // 0 : la dernière vérification était bonne
volatile bool demandeRedemarrageMemoire = false;                   // lue par la tâche d'envoi (gererEnvois)
static const uint32_t MARQUE_REBOOT_MEMOIRE = 0x4D454D52UL;        // « MEMR »
static RTC_NOINIT_ATTR uint32_t rebootMemoire[4];                  // marque, libre, plus grand bloc, minutes bloquées

// reprise : une reprise de session est probable (ClientTlsDate::repriseProbable) : seuil plus bas.
bool memoireTlsOK(uint32_t enMoins = 0, bool reprise = false) {
  uint32_t libre = heap_caps_get_free_size(MALLOC_CAP_8BIT | MALLOC_CAP_INTERNAL);
  uint32_t bloc = heap_caps_get_largest_free_block(MALLOC_CAP_8BIT | MALLOC_CAP_INTERNAL);
  libre = (libre > enMoins) ? libre - enMoins : 0;
  bloc = (bloc > enMoins) ? bloc - enMoins : 0;
  bool ok;
  if (reserveTlsComplete() && tamponsTlsLibres() == nbTamponsTls)
    ok = libre >= (reprise ? TLS_GENERAL_REPRISE_OCTETS : TLS_GENERAL_COMPLET_OCTETS) &&
         bloc >= (reprise ? TLS_BLOC_REPRISE_MIN_OCTETS : TLS_BLOC_RESERVE_MIN_OCTETS);
  else
    ok = libre >= TLS_MEMOIRE_MIN_OCTETS && bloc >= TLS_BLOC_MIN_OCTETS;
  if (ok) tBlocageTls = 0;
  else if (tBlocageTls == 0) tBlocageTls = millis() | 1UL;
  return ok;
}

// Connexion HTTPS ouverte : la mémoire suffit bel et bien, pas de redémarrage de récupération.
void connexionTlsReussie() { tBlocageTls = 0; }

// Assez de mémoire pour ouvrir une connexion avec ce client ? Comme memoireTlsOK (seuil de reprise si une reprise est
// probable). Mais rester reporté sans fin n'est pas une solution : la mémoire peut se stabiliser juste sous le seuil
// (26,1 Ko libres pendant des minutes le 19/12). Après REPORTS_AVANT_ESSAI reports de suite, on essaie quand même s'il
// reste TLS_GENERAL_ESSAI_OCTETS, réserve libre, et au plus une fois par minute. Si la mémoire manque vraiment, la
// poignée de main échoue proprement (compté comme un report, pas comme une panne) ; si rien ne passe pendant 10 min,
// la récupération par redémarrage propre prend le relais (tBlocageTls).
bool memoirePourConnexion(ClientTlsDate &c) {
  if (memoireTlsOK(0, c.repriseProbable())) { c.reportsDeSuite = 0; return true; }
  if (c.reportsDeSuite < 255) c.reportsDeSuite++;
  if (c.reportsDeSuite < REPORTS_AVANT_ESSAI) return false;
  if (c.tEssaiForce != 0 && millis() - c.tEssaiForce < ESSAI_FORCE_ECART_MS) return false;
  if (!reserveTlsComplete() || tamponsTlsLibres() != nbTamponsTls) return false;
  if (heap_caps_get_free_size(MALLOC_CAP_8BIT | MALLOC_CAP_INTERNAL) < TLS_GENERAL_ESSAI_OCTETS ||
      heap_caps_get_largest_free_block(MALLOC_CAP_8BIT | MALLOC_CAP_INTERNAL) <
          (c.repriseProbable() ? TLS_BLOC_REPRISE_MIN_OCTETS : TLS_BLOC_RESERVE_MIN_OCTETS)) return false;
  c.tEssaiForce = millis() | 1UL;
  c.nbEssaisForces++;
  c.reportsDeSuite = 0;
  return true;
}

// ---------- Où la mémoire libre est-elle descendue le plus bas ? ----------
// ESP.getMinFreeHeap() est le plus bas atteint depuis le démarrage, TOUTES causes confondues (Wi-Fi, Bluetooth, mesures
// hors ligne, connexions HTTPS) et ne dit pas quand. Ces repères le disent : à chaque étape du démarrage, on garde ce
// plus bas du moment ; autour de chaque échange avec le relais, on note si CET échange a créé un nouveau plus bas.
// Affiché par « status » (ligne « creux mémoire »).
struct EtapeMem { const char* nom; uint32_t libre; uint32_t plusBas; };
static EtapeMem etapesMem[8];
static uint8_t nbEtapesMem = 0;
static void noterEtapeMem(const char* nom) {
  if (nbEtapesMem >= sizeof(etapesMem) / sizeof(etapesMem[0])) return;
  etapesMem[nbEtapesMem++] = {nom, (uint32_t)heap_caps_get_free_size(MALLOC_CAP_8BIT | MALLOC_CAP_INTERNAL),
                              (uint32_t)heap_caps_get_minimum_free_size(MALLOC_CAP_8BIT | MALLOC_CAP_INTERNAL)};
}
static volatile uint32_t nbCreuxRelais = 0;      // échanges avec le relais qui ont créé un nouveau plus bas
static volatile uint32_t creuxRelaisOctets = 0;  // plus bas atteint alors
static volatile uint32_t creuxRelaisS = 0;       // à quelle seconde de fonctionnement (la dernière fois)

HardwareSerial nextpmSerial(1);  // UART n°1
ModbusMaster nextpm;
MHZ19 mhz;
Preferences prefs;  // mémoire de configuration (espace "aircarto")

// ---------- Sortie texte de la carte ----------
// Tout ce que la carte écrit passe par « Console » : moniteur série (USB) + journal à distance (relais Cloudflare)
// + Bluetooth. Deux exceptions, qui ne quittent JAMAIS le câble USB :
//  - l'écho du texte saisi au clavier (traiterSerie) ;
//  - tout ce qu'écrit une commande « sensible » tapée en USB (wifi ..., set ..., oublier, bt oublier) :
//    noms de réseaux, identifiant ENT, longueur des mots de passe... (voir executerCommandeSource).
volatile uint8_t sortieUsbSeule = 0;   // > 0 : ce qui s'écrit reste sur l'USB
void journalEcrire(const uint8_t* b, size_t n);   // journal à distance (section CONSOLE À DISTANCE)
void btEcrire(const uint8_t* b, size_t n);        // Bluetooth (section BLUETOOTH)
// D'où vient une commande : le câble USB peut tout ; Bluetooth et relais seulement la liste blanche.
enum SourceCommande : uint8_t { SOURCE_USB, SOURCE_BLUETOOTH, SOURCE_RELAIS };
void deposerCommande(const char* texte, uint8_t source);   // file d'attente, exécutée par loop()
uint8_t sourceCommande = SOURCE_USB;   // d'où vient la commande en cours d'exécution (l'aide s'y adapte)
void diagnosticTls();                                      // commande « diag tls » (section COMMANDES)

class SortieConsole : public Print {
 public:
  using Print::write;
  size_t write(uint8_t c) override { return write(&c, 1); }
  size_t write(const uint8_t* b, size_t n) override {
    Serial.write(b, n);
    if (sortieUsbSeule == 0) {
      journalEcrire(b, n);
      btEcrire(b, n);
    }
    return n;
  }
};
SortieConsole Console;

// Écrit SEULEMENT à distance (journal + Bluetooth) : sert à y recopier les commandes tapées en USB,
// que le moniteur série affiche déjà grâce à l'écho.
void ecrireADistance(const char* texte) {
  size_t n = strlen(texte);
  journalEcrire((const uint8_t*)texte, n);
  btEcrire((const uint8_t*)texte, n);
}

// Affichage série automatique : false = la carte ne parle plus toute seule
// (commande "verbose on" / "verbose off", enregistrée en mémoire)
bool verbose = false;
#define LOG(...)  do { if (verbose) Console.printf(__VA_ARGS__); } while (0)

enum EtatCapteur { CAPTEUR_CHAUFFE, CAPTEUR_OK, CAPTEUR_ERREUR };   // CAPTEUR_CHAUFFE = 0 : état de départ (voir mCO2...)

struct Mesure {
  float valeur;
  EtatCapteur etat;
  uint8_t echecs;
  bool aJour;     // true = la valeur vient de la dernière lecture réussie
  float h[3];     // 3 dernières lectures brutes (filtre médian)
  uint8_t nh;
  float aff;      // valeur AFFICHÉE : glisse en douceur vers "valeur"
  bool affInit;   // aff a-t-elle été initialisée ?
};

// Une Mesure par grandeur (CO2, PM1, PM2.5, PM10) : valeur filtrée, état du capteur, valeur affichée qui glisse...
// (variables globales : tout part à zéro, donc état CAPTEUR_CHAUFFE, aucune lecture, affichage pas encore initialisé)
Mesure mCO2, mPM1, mPM25, mPM10;

float tempPM = NAN;   // température interne du NextPM
float humPM  = NAN;   // humidité interne du NextPM
uint8_t statutPM = 0;

// ---------- Calibrage contre la station de référence : correction de l'AFFICHAGE ----------
// Coefficients recalculés toutes les heures par le site pendant que le capteur est installé à côté d'une station officielle
// (calibration.json, voir .github/scripts/calibrer.mjs), transmis par le relais dans la réponse de /carte/sync (champ
// « cal », seulement quand la version change ; la carte annonce la sienne par l'en-tête X-Cal). Ils corrigent ce que
// l'ÉCRAN montre (valeurs, niveaux, indice ATMO, alertes, AÉRER, courbe CO2). Les mesures ENVOYÉES restent BRUTES :
// le site applique le même calibrage, et un calibrage meilleur plus tard s'applique ainsi à tout l'historique.
//   PM  : y = a·x_sec + q·x_sec² + b + c·(h − h0) + dh·x_sec·(h − h0), x_sec = x / (1 + k·aw/(1 − aw)), aw = h/100 (humidité interne du NextPM)
//         (q et dh : modèles étendus, 0 pour les autres ; le relais les envoie en 6e et 7e position seulement quand ils sont non nuls)
//   CO2 : y = a·x + b + c·(h − h0) + e·(T − T0), h et T = humidité et température internes du NextPM ramenées dans la plage
//         apprise, terme h/T plafonné à ±TERME_CO2_MAX ; jamais sous PLANCHER_CO2 (sauf si la brute y est déjà). Sans terme
//         h/T (décalage, proportionnelle, droite, dérive lente : c = e = 0) : y = a·x + b, plancher compris.
//   (a = pente, b = ordonnée à l'origine ; le relais envoie [b, a, c, k, h0] et [b, a] : ordre inchangé, donc compatible
//   avec les cartes déjà installées ; [b, a, c, h0, e, T0, h_min, h_max, T_min, T_max] pour un CO2 à terme température/humidité.)
// Mêmes formules et mêmes bornes que le script de calibrage (calibrage-calcul.mjs), le site et le relais.
struct CoefPM { bool actif; float b, a, c, k, h0, q, dh; };   // même ordre en mémoire que le tableau reçu : b (ordonnée), a (pente)… puis q, dh (étendus)
struct CalibrageCarte {
  uint8_t format;          // CAL_FORMAT : une structure d'une autre version, gardée en mémoire, est ignorée
  uint32_t version;        // empreinte des coefficients (0 = aucun calibrage)
  char date[11];           // date du calcul, "AAAA-MM-JJ"
  CoefPM pm1, pm25, pm10;
  bool co2Actif;
  float co2B, co2A;        // CO2 : y = co2A·x + co2B (ordre en mémoire inchangé)
  float co2C, co2H0, co2E, co2T0;                // terme température/humidité (0 = aucun) : + co2C·(h − co2H0) + co2E·(T − co2T0)
  float co2Hmin, co2Hmax, co2Tmin, co2Tmax;      // plages d'humidité et de température vues pendant l'apprentissage
};
static const uint8_t CAL_FORMAT = 3;   // 2 : CoefPM avec q et dh ; 3 : CO2 avec terme température/humidité (une structure enregistrée d'un autre format est ignorée)
CalibrageCarte calEcran = {};      // celui de l'écran (lu et changé par loop() seulement)
bool correctionCoupee = false;     // « correction off » : écran en valeurs brutes (mémorisé)
// Reçu par la tâche du relais, appliqué et rangé en mémoire par loop() (appliquerCalibrageRecu) : jamais au milieu d'un dessin.
CalibrageCarte calRecu = {};
volatile bool calRecuPret = false;
volatile uint32_t calVersionVue = 0;   // dernière version reçue (appliquée ou refusée) : envoyée au relais (X-Cal)
portMUX_TYPE verrouCal = portMUX_INITIALIZER_UNLOCKED;

static bool dansBornes(float v, float bas, float haut) { return !isnan(v) && v >= bas && v <= haut; }
bool coefPMValide(const CoefPM &c) {
  return !c.actif || (dansBornes(c.b, -30, 30) && dansBornes(c.a, 0.2f, 5) && dansBornes(c.c, -2, 2) &&
                      dansBornes(c.k, 0, 2) && dansBornes(c.h0, 0, 100) &&
                      dansBornes(c.q, -0.05f, 0.05f) && dansBornes(c.dh, -0.2f, 0.2f));
}
bool coefCO2THValide(const CalibrageCarte &k) {
  if (k.co2C == 0 && k.co2E == 0) return true;
  return dansBornes(k.co2C, -5, 5) && dansBornes(k.co2E, -10, 10) && dansBornes(k.co2H0, 0, 100) && dansBornes(k.co2T0, -30, 70) &&
         dansBornes(k.co2Hmin, 0, 100) && dansBornes(k.co2Hmax, k.co2Hmin, 100) && dansBornes(k.co2Tmin, -30, 70) &&
         dansBornes(k.co2Tmax, k.co2Tmin, 70);
}
bool calibrageValide(const CalibrageCarte &k) {
  return k.format == CAL_FORMAT && coefPMValide(k.pm1) && coefPMValide(k.pm25) && coefPMValide(k.pm10) &&
         (!k.co2Actif || (dansBornes(k.co2B, -300, 300) && dansBornes(k.co2A, 0.5f, 2) && coefCO2THValide(k)));
}

const float PLANCHER_PM = 0.2f;
const float PLAFOND_PM = 5.0f;   // modèle étendu (q ou dh non nuls) : jamais plus de 5 × la mesure brute, comme PLAFOND_ETENDU du site
float corrigerPM(const CoefPM &c, float x) {
  if (!c.actif || correctionCoupee) return x;
  float h = (!isnan(humPM) && humPM >= 0 && humPM <= 100) ? humPM : c.h0;
  float xs = x;
  if (c.k > 0) {
    float aw = constrain(h, 0.0f, 95.0f) / 100.0f;
    xs = x / (1.0f + c.k * aw / (1.0f - aw));
  }
  float y = c.a * xs + c.q * xs * xs + c.b + c.c * (h - c.h0) + c.dh * xs * (h - c.h0);
  // plancher : 20 % de la mesure brute (air très propre : la droite passe sous zéro), comme PLANCHER_ENRICHI du site
  float plancher = PLANCHER_PM * x;
  if (!(y >= plancher)) y = plancher;   // (couvre aussi un résultat NaN)
  if ((c.q != 0 || c.dh != 0) && y > PLAFOND_PM * x) y = PLAFOND_PM * x;
  return y;
}
const float PLANCHER_CO2 = 350.0f;    // ppm : la correction ne fait jamais descendre sous 350 (PLANCHER_CO2 du site)
const float TERME_CO2_MAX = 100.0f;   // ppm : plafond du terme température/humidité (TERME_TH_MAX du site)
// (la courbe corrige aussi l'historique avec l'humidité et la température ACTUELLES : approximation, comme corrigerPM)
float corrigerCO2(float x) {
  if (!calEcran.co2Actif || correctionCoupee || x <= 0) return x;   // 0 = « pas de mesure » (courbe) : reste 0
  float y = calEcran.co2A * x + calEcran.co2B;
  if (calEcran.co2C != 0 || calEcran.co2E != 0) {
    float h = (!isnan(humPM) && humPM >= 0 && humPM <= 100) ? humPM : calEcran.co2H0;
    float T = (!isnan(tempPM) && tempPM > -40 && tempPM < 80) ? tempPM : calEcran.co2T0;
    h = constrain(h, calEcran.co2Hmin, calEcran.co2Hmax);
    T = constrain(T, calEcran.co2Tmin, calEcran.co2Tmax);
    y += constrain(calEcran.co2C * (h - calEcran.co2H0) + calEcran.co2E * (T - calEcran.co2T0), -TERME_CO2_MAX, TERME_CO2_MAX);
  }
  float plancher = x < PLANCHER_CO2 ? x : PLANCHER_CO2;
  if (!(y >= plancher)) y = plancher;   // (couvre aussi un résultat NaN)
  return y;
}
// Valeur à AFFICHER d'une mesure (corrigée) ; m.valeur, brute, reste celle qui est moyennée et envoyée.
float valeurCorrigee(const Mesure &m) {
#if MODE_DEMO
  return m.valeur;
#else
  if (&m == &mCO2)  return corrigerCO2(m.valeur);
  if (&m == &mPM1)  return corrigerPM(calEcran.pm1, m.valeur);
  if (&m == &mPM25) return corrigerPM(calEcran.pm25, m.valeur);
  if (&m == &mPM10) return corrigerPM(calEcran.pm10, m.valeur);
  return m.valeur;
#endif
}

// Agrégats sur la période de mesure (moyenne + pic)
struct Agregat { float somme; uint16_t n; float maxi; };
Agregat agCO2, agPM1, agPM25, agPM10;   // (variables globales : à zéro au démarrage)

// Statistiques CO2
uint32_t nCO2Total = 0, nCO2Haut = 0;  // pour x_pct_co2_1000
float tamponCO2[NB_POINTS_CO2];        // 2 min de CO2, un point toutes les 10 s (aération et flèche de tendance)
uint8_t tamponIdx = 0, tamponN = 0;
uint8_t pointsSuivis = 0;              // points rangés depuis le dernier trou dans les mesures (NB_POINTS_CO2 au plus)
unsigned long tPointCO2 = 0;           // heure du dernier point rangé
int8_t dirTendance = 0;                // flèche : +1 monte | -1 descend | 0 stable
bool aerationPeriode = false;
uint16_t histCO2[HIST_N];              // courbe : moyenne du CO2 de chacune des dernières minutes (0 = minute sans mesure)
uint8_t histIdx = 0, histN = 0;
float histSomme = 0;                   // somme des lectures CO2 de la minute en cours
uint16_t histNb = 0;                   // nombre de lectures correspondantes

// Configuration (chargée depuis la mémoire de la carte)
String cfgCle;
String cfgRelais;     // adresse du relais Cloudflare (https://....workers.dev) : « set relais », câble USB
String cfgJeton;      // jeton SECRET de la carte auprès du relais : « set jeton », câble USB
bool btAppairageDemarrage = false;   // « bt demarrage on » (câble USB) : nouveau téléphone accepté 2 min après la mise sous tension
// « bt off » (aussi à distance) : Bluetooth non démarré à partir du démarrage suivant, et sa mémoire réservée (pile
// NimBLE + contrôleur radio, plusieurs dizaines de Ko) rendue au reste de la carte, donc aux connexions HTTPS. Pris
// en compte au démarrage seulement : couper la pile en marche la laisserait à moitié libérée. « bt on » : l'inverse.
// Filet de sécurité : sans échange avec le relais pendant BT_RETOUR_SANS_RELAIS_MS, le Bluetooth (seule console
// sans câble quand le Wi-Fi ne marche plus) revient au démarrage suivant (surveillerBluetoothCoupe).
bool btCoupe = false;     // réglage mémorisé (s'applique au prochain démarrage)
bool btDemarre = false;   // pile Bluetooth réellement démarrée pendant CE démarrage
String deviceId;      // adresse MAC, lue une fois au démarrage
uint32_t bootId = 0;  // identifiant aléatoire de ce démarrage

// Alimentation
bool estSurSecteur = true;
bool etatCandidat = true;
unsigned long tChangementSecteur = 0;

// Réseau et envoi
// REJETE : le serveur a refusé la mesure (400/413) | INVALIDE : écartée sur la carte, SANS envoi (ligne illisible,
// heure inconnue) : ne consomme pas le créneau de 10 s | ATTENDRE : l'heure NTP manque encore
// REPORTE : rien n'a été accepté pour une raison passagère côté carte ou « trop tôt » (connexion HTTPS du relais en
// cours, mémoire, refus 429) : une mesure fraîche reste en mémoire vive pour le créneau suivant, SANS passer par la
// flash. Avant, elle y était rangée : le nuage de la page ÉTAT affichait « 1 » alors que tout allait bien.
enum ResultatPush { PUSH_OK, PUSH_REESSAYER, PUSH_REJETE, PUSH_INVALIDE, PUSH_CLE_INVALIDE, PUSH_ATTENDRE, PUSH_REPORTE };
// Une mesure de la période (moyennes, pics, état de la carte), avant sa mise en JSON. Elle est gardée telle quelle en
// mémoire vive (file d'envoi) et en flash hors ligne (ENREG_OCTETS octets, voir coderEnreg). Le JSON n'est fabriqué
// qu'au moment de l'envoi (ligneDepuisMesure), par le même code pour une mesure en direct ou renvoyée plus tard.
// Champs facultatifs : un bit CH_... de « champs » dit s'ils sont présents (un champ hors bornes est omis).
enum : uint16_t {
  CH_RSSI = 1 << 0, CH_CO2 = 1 << 1, CH_CO2_MAX = 1 << 2, CH_PM1 = 1 << 3, CH_PM25 = 1 << 4, CH_PM10 = 1 << 5,
  CH_PM25_MAX = 1 << 6, CH_NPM = 1 << 7, CH_TEMP = 1 << 8, CH_HUM = 1 << 9, CH_PCT = 1 << 10,
  CH_ALIM = 1 << 11, CH_AERATION = 1 << 12,  // x_alim et x_aeration sont toujours envoyés : le bit est leur valeur
  CH_TEMP_ZN = 1 << 13, CH_HUM_ZN = 1 << 14,  // valeur arrondie à « -0,0 » (entre -0,05 et 0) : gardée telle quelle
  CH_CLASSES = 1 << 15   // classes de taille du NextPM (en flash : arrondies et rangées autrement, voir coderEnreg)
};
struct Releve {
  uint16_t champs = 0;      // bits CH_...
  uint32_t uptime = 0;      // secondes depuis le démarrage au moment de la mesure (champ uptime, et _u)
  uint32_t epoch = 0;       // heure réelle de la mesure (_e), 0 si l'heure NTP manquait
  uint32_t boot = 0;        // démarrage pendant lequel elle a été faite (_b : bootId)
  uint32_t heap = 0;
  int8_t rssi = 0;
  uint8_t reset = 0;        // x_reset
  uint8_t statutPm = 0;     // npm_status
  uint16_t co2 = 0, co2Max = 0;                        // ppm
  uint16_t pm1 = 0, pm25 = 0, pm10 = 0, pm25Max = 0;   // dixièmes de ug/m3
  int16_t tempPm = 0, humPm = 0;                       // dixièmes de degré, de %
  uint16_t pctCo2 = 0;                                 // dixièmes de %
  uint32_t classes[5] = {0, 0, 0, 0, 0};               // particules par litre, 5 classes (si CH_CLASSES)
};
// Classes de taille du NextPM (lireClassesNextPM) : lues une fois par minute, portées par la mesure suivante.
// Hors ligne, elles sont gardées avec la mesure, arrondies à ~6 % près (coderClasse), et partent au renvoi.
enum EtatClasses : uint8_t {
  CLASSES_INCONNU,    // pas encore lues
  CLASSES_ACTIVES,    // lues et envoyées
  CLASSES_VERSION,    // micrologiciel du NextPM trop ancien (ou version illisible) : jamais lues
  CLASSES_LECTURE,    // lectures ratées ou absurdes ECHECS_CLASSES_MAX fois de suite : plus lues jusqu'au redémarrage
  CLASSES_REFUSEES    // AirCarto a refusé une mesure qui les portait : plus envoyées jusqu'au redémarrage
};
static const uint16_t NEXTPM_VERSION_CLASSES = 1045;       // classes en moyenne 10 s (moyennées ici sur 1 min)
static const uint16_t NEXTPM_VERSION_CLASSES_60S = 1047;   // classes en moyenne 60 s, lues directement
static const unsigned long PERIODE_CLASSES_MS = 60000UL;
static const uint32_t CLASSE_MAX_PAR_LITRE = 10000000UL;   // au-delà : valeur absurde (le NextPM sature bien avant)
static const uint8_t ECHECS_CLASSES_MAX = 5;
volatile EtatClasses etatClasses = CLASSES_INCONNU;   // écrit par loop() et par la tâche d'envoi (CLASSES_REFUSEES)
uint16_t versionNextPM = 0;           // version lisible (1047), 0 : pas encore lue
uint16_t versionNextPMBrute = 0;      // valeur du registre (0x1047), pour la commande status
uint32_t classesNextPM[5] = {0, 0, 0, 0, 0};
bool classesNouvelles = false;        // lues depuis la dernière mesure : la prochaine mesure les porte
unsigned long tClasses = 0;           // dernière lecture réussie (millis | 1), 0 : jamais
// Mesures fraîches en attente d'envoi (RAM) : loop() les dépose, la tâche d'envoi les prend.
// Protégées par mutexEnvoi. Au-delà de NB_PENDANTES, la plus ancienne est sacrifiée.
#define NB_PENDANTES 4
Releve pendantes[NB_PENDANTES];
uint8_t nbPendantes = 0;
SemaphoreHandle_t mutexEnvoi = NULL;
volatile bool demandeVider = false;  // commande "vider_file" : la tâche d'envoi s'en charge
// Commande « envoi pause N » : l'envoi vers AirCarto est suspendu N minutes (30 au plus), les mesures vont en flash puis
// repartent en lot à la reprise : sert à reproduire le renvoi d'une file à distance. Jamais gardée au redémarrage.
volatile unsigned long pauseEnvoiJusqua = 0;   // millis() de la reprise ; 0 = pas de pause
static inline bool envoiEnPause() {
  unsigned long j = pauseEnvoiJusqua;
  if (j == 0) return false;
  if ((long)(millis() - j) >= 0) { pauseEnvoiJusqua = 0; return false; }
  return true;
}
unsigned long tAttenteHeure = 0;     // depuis quand une mesure attend l'heure NTP (0 = personne n'attend)
unsigned long tEssaiNtp = 0;         // dernier essai d'une mesure qui attend l'heure NTP
unsigned long tDernierPush = 0;      // dernier POST : fin de sa poignée de main HTTPS (= son arrivée au serveur)
bool dejaPoste = false;              // aucun POST depuis le démarrage : le premier part tout de suite
unsigned long ecartMinMs = ECART_PUSH_MIN_MS;   // délai demandé par le serveur (next_push_in_s, 10 s au moins)
unsigned long margePushMs = MARGE_PUSH_INIT_MS; // marge ajoutée, ajustée selon les refus 429
uint8_t succesDeSuite = 0;           // envois réussis consécutifs (pour réduire la marge)
uint8_t echecsPush = 0;              // échecs réseau / serveur consécutifs (espacement progressif)
bool cleInvalide = false;  // le serveur a refusé la clé (401)
unsigned long tCleRefusee = 0;       // dernier refus 401 : nouvel essai toutes les ESSAI_CLE_MS (pas d'arrêt définitif)
uint8_t echecsReseauConnecte = 0;    // POST sans aucune réponse alors que le Wi-Fi se dit connecté (liaison « fantôme »)
volatile bool demandeReconnexion = false;  // posée par la tâche d'envoi, traitée par gererWiFi (loop)
unsigned long tDerniereReponse = 0;  // dernière réponse HTTP reçue du serveur, quelle qu'elle soit
uint8_t etatEnvoi = 0;     // 0 gris | 1 vert (OK) | 2 orange (réessai) | 3 rouge (refus)
int dernierCodeHttp = 0;
unsigned long tVisibleDepuis = 0;    // depuis quand un réseau en mémoire est visible SANS que la connexion réussisse (0 = non)
uint32_t nbCoupuresWifi = 0;
uint32_t nbSansHeure = 0;            // mesures d'un démarrage précédent abandonnées faute d'heure (commande status)
ClientTlsDate clientAircarto("AirCarto");   // connexion chiffrée vers AirCarto (certificats réglés dans setup)
unsigned long tPasAvant = 0;         // refus 429 : le serveur a demandé d'attendre jusqu'à cet instant (0 = rien)
uint32_t nbReportsMemoire = 0;       // envois reportés faute de mémoire pour HTTPS (commande status)
bool reportMemoire = false;          // le dernier envoi reporté (PUSH_REPORTE) l'a été faute de mémoire
char messageRefus[128] = "";         // explication du serveur pour le dernier refus 400 (lot refusé : affichée)
// Envoi par lots (voir envoyerLot)
size_t lotOctets = LOT_OCTETS_MAX;   // taille visée du prochain lot (réduite après un manque de mémoire ou un échec)
uint8_t lotsReussisDeSuite = 0;
uint8_t lotsFluxRates = 0;           // envois de lots ratés de suite sur le corps de la requête (flux) : trois, et lots arrêtés
uint8_t lotsRefusesDeSuite = 0;
volatile bool lotsArretes = false;   // le serveur refuse les lots : renvoi une par une (comme avant) jusqu'au redémarrage
volatile uint32_t unParUnRestant = 0;  // après un lot refusé : ses mesures repartent une par une (la fautive est écartée)
uint32_t nbLots = 0, nbMesuresEnLots = 0;   // lots acceptés et mesures stockées qu'ils ont renvoyées (status)
uint16_t dernierLot = 0;             // mesures stockées du dernier lot accepté (estimation du rattrapage)
size_t dernierLotOctets = 0;

// Cache des réseaux Wi-Fi connus (enregistré en mémoire permanente, clés "w_...")
#define NB_WIFI_MAX 10
struct ReseauWifi {
  String ssid;
  String mdp;     // mot de passe du Wi-Fi (classique) ou mot de passe ENT (entreprise) ; vide = réseau ouvert
  String eapId;   // vide = Wi-Fi classique | rempli = WPA2 Entreprise (eduroam), identifiant ENT
};
ReseauWifi reseaux[NB_WIFI_MAX];
uint8_t nbReseaux = 0;
int8_t dernierReseau = -1;  // dernier réseau qui a fonctionné : essayé en premier à force égale

// Machine à états de la connexion (gererWiFi, appelée à chaque tour de loop, jamais bloquante)
enum EtatWifi { WIFI_INACTIF, WIFI_SCAN, WIFI_CONNEXION, WIFI_REESSAI, WIFI_CONNECTE, WIFI_PAUSE };
EtatWifi etatWifi = WIFI_INACTIF;
// Point d'accès PRÉCIS vu au scan pour chaque candidat (adresse BSSID + canal), avec la bonne sécurité : la carte se
// connecte à lui et à aucun autre du même nom (sinon le pilote rescanne seul et prend le plus fort, peut-être un
// faux point d'accès ouvert nommé « eduroam »).
struct Candidat {
  int32_t canal;
  int8_t reseau;      // numéro dans reseaux[]
  uint8_t bssid[6];
  bool bssidOk;       // bssid et canal connus (vus au scan)
};
Candidat candidats[NB_WIFI_MAX];    // réseaux à essayer, dans l'ordre (le plus fort d'abord)
Candidat apCourant;                 // point d'accès de la connexion en cours (reconnexion après une coupure)
bool identiteReelle[NB_WIFI_MAX] = {false};   // eduroam : l'identité anonyme a été refusée, on envoie l'identifiant réel
// eduroam refusé (identifiant, mot de passe ou certificat) : nombre de refus de suite, et début de la pause imposée.
// Un refus ne s'arrange pas tout seul : réessayer sans arrêt occuperait la radio (le Bluetooth ne passe plus) et
// pourrait faire bloquer le compte ENT par l'université (trop d'essais ratés).
uint8_t refusEap[NB_WIFI_MAX] = {0};
unsigned long tBlocageEap[NB_WIFI_MAX] = {0};   // 0 = pas de pause
static const unsigned long WIFI_BLOCAGE_EAP_MS = 600000UL;   // 10 min (« wifi connect » réessaie tout de suite)
bool essaiSansCert = false;   // « wifi ent test oui » : UN essai sans vérifier le certificat (diagnostic)
uint8_t nbCandidats = 0, idxCandidat = 0;
uint8_t essaiCandidat = 0;          // 0 = 1er essai du candidat courant | 1 = 2e (dernier) essai
unsigned long tDebutCandidat = 0;   // début du 1er essai du candidat courant (secondes de l'écran de connexion)
int8_t reseauCourant = -1;          // réseau en cours d'essai ou connecté
bool rescannerApresEchec = false;   // après une coupure : on retente le même réseau, puis on rescanne
unsigned long tEtatWifi = 0;        // début de l'état courant
volatile uint8_t raisonDeco = 0;    // raison de la dernière déconnexion (donnée par le pilote Wi-Fi)

// Retour à l'écran
bool wifiInteractif = true;         // true : l'écran montre la page de connexion (démarrage, commande "wifi")
bool resultatWifiAffiche = false;   // "CONNECTE" / "ECHEC" à l'écran pendant WIFI_RESULTAT_MS
bool resultatWifiOK = false;
unsigned long tResultatWifi = 0;
uint8_t essaisWifiRates = 0;        // essais ratés depuis la dernière relance (voir WIFI_ECHECS_ECRAN)
uint8_t seriesWifiRatees = 0;       // séries d'essais ratées de suite (voir WIFI_SERIES_PAGE_RARE)
unsigned long tPageWifi = 0;        // dernier passage de la page Wi-Fi dans la rotation (0 = jamais)

// Stockage hors ligne
bool fsOK = false;
size_t offsetRejeu = 0;       // position de la prochaine ligne à renvoyer
size_t tailleBacklog = 0;     // taille du fichier (lignes déjà renvoyées comprises)
volatile uint32_t nbLignesAttente = 0;  // écrit par la tâche d'envoi, lu par loop() (période de rattrapage)

// Affichage
// Pages de l'écran, affichées en rotation (une toutes les INTERVALLE_PAGE_MS). NB_PAGES = nombre de pages.
// PAGE_AERER n'apparaît que si le CO2 est élevé, PAGE_COURBE qu'après 2 minutes de mesures, PAGE_WIFI que hors ligne.
// PAGE_ETAT n'est pas dans la rotation : elle s'intercale toutes les PERIODE_ETAT_MS (voir pageSuivante).
enum Page { PAGE_CO2, PAGE_AERER, PAGE_PM1, PAGE_PM25, PAGE_PM10, PAGE_GLOBAL, PAGE_COURBE, PAGE_WIFI, PAGE_ETAT, NB_PAGES };
uint8_t pageCourante = PAGE_CO2;
bool aRedessiner = false;  // un seul redessin par tour de loop()
bool aTransition = false;  // fondu à faire au prochain affichage (changement de page)
bool ecranEteint = false;
uint8_t luminositeCourante = 255;  // luminosité choisie par majLuminosite (le fondu y revient)
// Fondu en cours : voir fonduEtat (joué par refreshTask). allongementPage : durée du fondu qui a amené la page
// courante (ajoutée à sa durée).
unsigned long allongementPage = 0;
bool fonduCourt = false;          // prochain fondu court (~0,15 s) : logo de démarrage, fin du code Bluetooth
uint8_t pageAvantFondu = 0;       // page quittée (ÉTAT -> fondu court)

// Arrête net un fondu (alerte, code Bluetooth, écran Wi-Fi, nuit) : pleine luminosité dès l'image suivante. Une page
// préparée et pas encore montrée est abandonnée : l'appelant dessine et présente lui-même ce qu'il faut.
void arreterFondu() {
  portENTER_CRITICAL(&verrouFondu);
  fonduEtat = 0;
  fonduPagePrete = false;
  portEXIT_CRITICAL(&verrouFondu);
  allongementPage = 0;
}
uint8_t niveauJour = NIVEAU_JOUR_DEFAUT, niveauNuit = NIVEAU_NUIT_DEFAUT;            // 1..10 (commande « lum »)
uint8_t heureNuitDebut = HEURE_NUIT_DEBUT_DEFAUT, heureNuitFin = HEURE_NUIT_FIN_DEFAUT;  // commande « nuit »
unsigned long tAnim = 0;       // dernière image d'animation
bool etatCligne = false;       // les yeux sont-ils fermés (dernière image) ?
uint32_t phaseChauffe = 0;     // seconde affichée par le compte à rebours de préchauffage
uint8_t phasePoint = 0;          // point clignotant de la page courbe (0 / 1, change toutes les 500 ms)
// Écrans qui passent devant tout le reste (voir dessinerEcranSpecial)
volatile uint32_t codeAppairage = 0;        // code Bluetooth à taper sur le téléphone (0 = aucun)
volatile unsigned long tCodeAppairage = 0;
volatile uint8_t majProgression = 0xFF;     // téléchargement d'une mise à jour : 0..100 % (0xFF = aucune)
volatile uint32_t majTOctet = 0;             // millis() du dernier morceau reçu pendant ce téléchargement
// Plus un seul octet depuis 4 s : la barre de l'écran passe à l'or, au lieu de rester figée comme si tout allait bien.
static inline bool majFige() { return majProgression <= 100 && (uint32_t)(millis() - majTOctet) > 4000UL; }

// Alertes hors norme : une entrée par polluant (0 CO2 | 1 PM1 | 2 PM2.5 | 3 PM10)
struct EtatAlerte {
  bool active;            // le polluant est au-dessus de son seuil d'alerte
  int8_t nivMax;          // pire niveau atteint depuis le début de l'alerte (re-clignote s'il empire)
  unsigned long tFlash;   // dernier clignotement déclenché par ce polluant
};
EtatAlerte alertes[4] = {{false, -1, 0}, {false, -1, 0}, {false, -1, 0}, {false, -1, 0}};
unsigned long tFlashDebut = 0;   // début du clignotement plein écran (0 = aucun en cours)
uint16_t couleurFlash = 0;       // couleur du niveau qui a déclenché l'alerte
const char* nomFlash = "";       // nom du polluant écrit en noir pendant l'éclair

// Dates (en ms depuis le démarrage) du dernier passage de chaque travail de loop().
unsigned long tLecture = 0, tPeriode = 0, tReseau = 0, tLumi = 0, tPage = 0, tHist = 0;
unsigned long tDernierBip = 0;
String ligneSerie;
uint8_t etatEsc = 0;  // 0 normal | 1 après ESC | 2 dans une séquence ESC [ ... (flèches, Suppr...)

// =====================================================================
// UTILITAIRES
// =====================================================================
bool heureValide() {
  return time(nullptr) > 1700000000;  // horloge réglée (serveur, reprise après redémarrage ou téléphone)
}

// D'où vient l'heure de l'horloge (commandes « heure » et « status »). Un seul octet : écrit par loop() (commande
// « heure », reprise au démarrage) et par la tâche du relais (heure du serveur), lu sans verrou.
//  - SERVEUR  : réponse d'AirCarto (server_time) ou du relais (now), en HTTPS authentifié : elle fait foi ;
//  - REPRISE  : horloge gardée par ESP-IDF après un redémarrage logiciel, contrôlée (verifierHorlogeReprise) ;
//  - TERMINAL : envoyée par un téléphone ou un ordinateur (« heure ... », Bluetooth ou câble USB), quand la carte n'en
//               avait aucune (démarrée sans Internet). Remplacée par celle du serveur dès sa première réponse.
enum SourceHeure : uint8_t { HEURE_AUCUNE, HEURE_REPRISE, HEURE_TERMINAL, HEURE_SERVEUR };
static volatile uint8_t sourceHeure = HEURE_AUCUNE;

// Vrai si le Wi-Fi est activé dans le programme ET réellement connecté.
bool reseauOK() {
  return WIFI_ACTIVE && WiFi.status() == WL_CONNECTED;
}

// Arrondit à 1 décimale (12.34 -> 12.3) pour garder des messages JSON courts.
float arrondi1(float v) {
  return roundf(v * 10.0f) / 10.0f;
}

// Médiane de 3 valeurs : écarte une lecture aberrante isolée
float mediane3(float a, float b, float c) {
  if (a > b) std::swap(a, b);
  if (b > c) std::swap(b, c);
  if (a > b) std::swap(a, b);
  return b;
}

// Un seul champ hors bornes fait refuser TOUTE la requête (400) :
// on vérifie donc chaque valeur avant de l'ajouter au JSON.
bool dansBornes(const char* nom, float v, float vmin, float vmax) {
  if (!isnan(v) && v >= vmin && v <= vmax) return true;
  LOG("Champ %s ignoré (valeur %.1f hors bornes)\n", nom, v);
  return false;
}

// Adresse MAC lue directement dans la puce : marche même sans Wi-Fi démarré
String lireMac() {
  uint8_t mac[6] = {0};
  esp_read_mac(mac, ESP_MAC_WIFI_STA);
  char buf[18];
  snprintf(buf, sizeof(buf), "%02X:%02X:%02X:%02X:%02X:%02X", mac[0], mac[1], mac[2], mac[3], mac[4], mac[5]);
  return String(buf);
}

// Le certificat de ca_eduroam.h est-il lisible ? (« vérifié » dans status seulement dans ce cas ; sinon la connexion
// eduroam échoue, elle ne s'ouvre jamais sans contrôle.)
int8_t caEduroamValide = -1;   // -1 pas de fichier | 0 illisible | 1 lisible
void verifierCaEduroam() {
#if WIFI_ACTIVE && CA_EDUROAM_PRESENT
  mbedtls_x509_crt crt;
  mbedtls_x509_crt_init(&crt);
  caEduroamValide = (mbedtls_x509_crt_parse(&crt, (const unsigned char *)CA_EDUROAM, sizeof(CA_EDUROAM)) == 0) ? 1 : 0;
  mbedtls_x509_crt_free(&crt);
  if (!caEduroamValide) Console.println("ATTENTION : ca_eduroam.h illisible (encore l'exemple ?) : eduroam ne pourra pas se connecter.");
#endif
}

// Nom de réseau Wi-Fi prêt à afficher. Un nom de Wi-Fi peut contenir N'IMPORTE QUELS octets (retours à la ligne,
// séquences d'échappement du terminal...) : un point d'accès voisin bien nommé pourrait sinon écrire dans le moniteur
// série ou fabriquer de fausses lignes dans le journal du relais. Seul l'ASCII imprimable passe : le reste devient
// « ? » (y compris les accents et les caractères Unicode invisibles qui changent le sens d'écriture ou la ligne).
String nomAffichable(const String &s) {
  String r = s;
  for (unsigned i = 0; i < r.length(); i++) {
    uint8_t c = (uint8_t)r[i];
    if (c < 32 || c >= 127) r.setCharAt(i, '?');
  }
  return r;
}

// ---------- Dates des certificats HTTPS (voir ClientTlsDate) ----------
// Référence : la date de COMPILATION du programme (FW_VERSION), gravée dans la carte. Un certificat déjà expiré à
// la compilation est refusé. On n'utilise PAS l'heure NTP : elle n'est pas chiffrée, et quelqu'un qui peut se
// faire passer pour le serveur peut aussi la falsifier (vers le passé, elle ne protégerait de rien ; vers le futur,
// elle ferait refuser tous les certificats : panne volontaire).
static int64_t joursDepuis1970(int a, unsigned m, unsigned j) {   // calendrier grégorien (algorithme de H. Hinnant)
  a -= (m <= 2);
  const int64_t ere = (a >= 0 ? a : a - 399) / 400;
  const unsigned ae = (unsigned)(a - ere * 400);
  const unsigned jda = (153 * (m > 2 ? m - 3 : m + 9) + 2) / 5 + j - 1;
  const unsigned jde = ae * 365 + ae / 4 - ae / 100 + jda;
  return ere * 146097 + (int64_t)jde - 719468;
}

// Date de compilation (FW_VERSION = AAMMJJhhmm, heure locale), moins un jour de marge. 0 si inconnue.
int64_t secondesCompilation() {
  uint32_t v = (uint32_t)FW_VERSION;
  unsigned aa = v / 100000000UL, mm = (v / 1000000UL) % 100, jj = (v / 10000UL) % 100;
  unsigned hh = (v / 100UL) % 100, mi = v % 100;
  if (v == 0) return 0;
  // valeurs bornées (une version « 2611221960 » reste une date de 2026) : le contrôle n'est jamais désactivé
  mm = constrain(mm, 1u, 12u);
  jj = constrain(jj, 1u, 31u);
  hh = min(hh, 23u);
  mi = min(mi, 59u);
  return joursDepuis1970(2000 + (int)aa, mm, jj) * 86400LL + hh * 3600LL + mi * 60LL - 86400LL;
}

// Le certificat du SERVEUR (le premier envoyé) est-il encore valable ? Seul lui compte : un intermédiaire superflu
// et périmé, que certains serveurs envoient en plus, ne doit pas tout faire refuser.
// finReprise : session reprise (aucun certificat reçu cette fois) : fin de validité vue à la poignée de main complète.
bool certificatsALaDate(WiFiClientSecure &c, const char* quoi, const mbedtls_x509_time* finReprise) {
  const mbedtls_x509_crt* crt = c.getPeerCertificate();
  if (crt == nullptr ? finReprise == nullptr : crt->raw.len == 0) {
    Console.printf("%s : certificat du serveur illisible, connexion refusée.\n", quoi);
    return false;
  }
  int64_t ref = secondesCompilation();
  if (ref <= 0) return true;   // date de compilation inconnue (pas de version_fw.h) : impossible de juger
  // Heure réelle (NTP ou serveur) quand elle est réglée : elle ne peut que RESSERRER le contrôle (jamais avant la date
  // de compilation) et n'est crue que dans les 2 ans qui suivent la compilation : au-delà, une horloge fausse ne
  // pourrait plus que faire refuser des certificats valables, et la carte (sans câble USB) perdrait l'accès à distance.
  // Seulement l'heure confirmée par le serveur : celle d'un téléphone (commande « heure »), ou reprise d'un démarrage
  // où elle venait d'un téléphone, ne sert pas ici. Un téléphone en avance ferait refuser les certificats valables,
  // donc toute réponse d'AirCarto, et l'heure du serveur ne pourrait plus jamais la corriger.
  if (heureValide() && sourceHeure == HEURE_SERVEUR) {
    const int64_t maintenant = (int64_t)time(nullptr);
    if (maintenant > ref && maintenant < ref + 63072000LL) ref = maintenant;
  }
  const mbedtls_x509_time &f = crt ? crt->valid_to : *finReprise;
  int64_t fin = joursDepuis1970(f.year, (unsigned)f.mon, (unsigned)f.day) * 86400LL + f.hour * 3600LL + f.min * 60LL + f.sec;
  if (fin < ref) {
    Console.printf("%s : certificat EXPIRÉ le %04d-%02d-%02d, connexion refusée (faux serveur ?).\n", quoi,
                   f.year, f.mon, f.day);
    return false;
  }
  return true;
}

// status : reprises de session HTTPS (poignées de main légères) et complètes, depuis le démarrage.
void afficherSessionTls(const char* nom, const ClientTlsDate &c) {
  const SessionTls &st = c.session;
  Console.printf("session HTTPS %s : %lu reprises, %lu complètes (%lu refus de reprise), %lu essais forcés | ", nom,
                 (unsigned long)st.nbReprises, (unsigned long)st.nbCompletes, (unsigned long)st.nbRefus,
                 (unsigned long)c.nbEssaisForces);
  if (!sessionTlsUtilisable(st)) Console.print("aucune session gardée");
  else Console.printf("session gardée (%s, encore %lu min%s)", st.s.ticket_len ? "ticket" : "identifiant",
                      (unsigned long)((st.dureeMs - (millis() - st.tEnreg)) / 60000UL), c.repriseProbable() ? ", reprise attendue" : "");
  Console.printf(" | mémoire prise au plus : complète %u, reprise %u octets\n", (unsigned)st.prisComplete, (unsigned)st.prisReprise);
}

// Lit la réponse du serveur dans une chaîne, sans jamais dépasser max octets, qu'elle annonce sa taille ou qu'elle
// arrive par morceaux (« chunked ») : une réponse énorme ou sans fin ne peut pas épuiser la mémoire.
class FluxBorne : public Stream {
 public:
  FluxBorne(String &d, size_t m) : dest(d), max(m) {}
  size_t write(uint8_t c) override { return write(&c, 1); }
  size_t write(const uint8_t* b, size_t n) override {
    if (dest.length() + n > max) { trop = true; return 0; }
    dest.concat((const char*)b, n);
    return n;
  }
  int available() override { return 0; }
  int read() override { return -1; }
  int peek() override { return -1; }
  bool trop = false;
 private:
  String &dest;
  size_t max;
};

String lireReponse(HTTPClient &http, size_t max) {
  String corps;
  int annonce = http.getSize();
  if (annonce > (int)max) { LOG("Réponse ignorée : %d octets annoncés.\n", annonce); return corps; }
  FluxBorne f(corps, max);
  http.writeToStream(&f);
  if (f.trop) { LOG("Réponse ignorée : plus de %u octets.\n", (unsigned)max); corps = ""; }
  return corps;
}

// Nuit = de heureNuitDebut (inclus) à heureNuitFin (exclu), en heure locale (France, heure d'été comprise).
// Fonctionne aussi si la plage passe minuit (ex. 22 -> 7). Début = fin : jamais la nuit.
// Sans heure (pas encore de Wi-Fi depuis la mise sous tension) : la carte ne sait pas s'il fait nuit -> jour.
bool estNuit() {
  if (!heureValide() || heureNuitDebut == heureNuitFin) return false;
  time_t now = time(nullptr);
  struct tm t;
  localtime_r(&now, &t);
  int h = t.tm_hour;
  if (heureNuitDebut < heureNuitFin) return (h >= heureNuitDebut && h < heureNuitFin);
  return (h >= heureNuitDebut || h < heureNuitFin);
}

// Durée d'une période de mesure (la moyenne de toutes les lectures de la période est envoyée) :
//   - en direct, rien en retard : 10 s ;
//   - hors ligne (ou clé absente / refusée) : 10 s aussi, comme en direct, tant que la réserve en contient moins de
//     MESURES_FINES_HORS_LIGNE (format compact : toute la réserve, ~97 à 101 h, soit plus de 4 jours), puis 30 s.
//     Les mesures sont envoyées au retour du réseau ;
//   - des mesures en retard (réseau revenu) : 10 s aussi, car elles repartent PAR LOTS (60 par envoi au plus) et la mesure
//     fraîche voyage dans le même envoi (envoyerLot). Seulement si les lots sont impossibles (pas encore d'heure NTP,
//     ancien fichier texte, lot refusé qui repart une mesure à la fois, lots refusés par le serveur) : 30 s, puis 60 s
//     au-delà de SEUIL_RATTRAPAGE. Le serveur n'accepte qu'un envoi toutes les 10 s : chaque mesure fraîche en moins
//     laisse alors un créneau au retard (à 10 s, il ne baisserait jamais) ;
//   - sur batterie : 60 s (énergie).
bool envoiPossible();     // (plus bas, avec l'envoi)
bool lotsUtilisables();   // (idem)
unsigned long periodeMesureMs() {
  if (!estSurSecteur) return PERIODE_MESURE_BATT_MS;
  if (!envoiPossible()) return (nbLignesAttente < MESURES_FINES_HORS_LIGNE) ? PERIODE_MESURE_MS : PERIODE_MESURE_RETARD_MS;
  if (nbLignesAttente == 0 || lotsUtilisables()) return PERIODE_MESURE_MS;   // par lots : la fraîche voyage avec le retard
  if (nbLignesAttente > SEUIL_RATTRAPAGE) return PERIODE_MESURE_RATTRAPAGE_MS;
  return PERIODE_MESURE_RETARD_MS;
}

// =====================================================================
// CONFIGURATION (mémoire de la carte)
// =====================================================================
// Relit la configuration enregistrée dans la mémoire permanente de la carte (NVS) par les commandes « set ... ».
// S'il n'y a rien, on prend la valeur par défaut.
void chargerReseaux();
void chargerConfig() {
  prefs.begin("aircarto", false);
  chargerReseaux();
  cfgCle     = prefs.getString("cle", "");
  cfgRelais  = prefs.getString("relais", "");
  cfgJeton   = prefs.getString("jeton", "");
  offsetRejeu = prefs.getULong("off", 0);
  verbose    = prefs.getBool("verbose", false);
  btAppairageDemarrage = prefs.getBool("bt_dem", false);
  btCoupe = prefs.getBool("bt_off", false);
  niveauJour     = prefs.getUChar("lum_j", NIVEAU_JOUR_DEFAUT);
  niveauNuit     = prefs.getUChar("lum_n", NIVEAU_NUIT_DEFAUT);
  heureNuitDebut = prefs.getUChar("nuit_d", HEURE_NUIT_DEBUT_DEFAUT);
  heureNuitFin   = prefs.getUChar("nuit_f", HEURE_NUIT_FIN_DEFAUT);
  correctionCoupee = prefs.getBool("cor_off", false);
  CalibrageCarte k = {};   // calibrage reçu avant ce démarrage (ignoré s'il n'est pas de ce format ou hors bornes)
  if (prefs.getBytesLength("cal") == sizeof(k) && prefs.getBytes("cal", &k, sizeof(k)) == sizeof(k) && calibrageValide(k)) calEcran = k;
  calVersionVue = calEcran.version;
  if (niveauJour < 1 || niveauJour > 10) niveauJour = NIVEAU_JOUR_DEFAUT;
  if (niveauNuit < 1 || niveauNuit > 10) niveauNuit = NIVEAU_NUIT_DEFAUT;
  if (heureNuitDebut > 23 || heureNuitFin > 23) { heureNuitDebut = HEURE_NUIT_DEBUT_DEFAUT; heureNuitFin = HEURE_NUIT_FIN_DEFAUT; }
}

// La clé du groupe AirCarto doit faire exactement 32 caractères.
bool cleOK() {
  return cfgCle.length() == 32;
}

// La clé est lue par la tâche d'envoi pendant que le moniteur série peut la modifier : accès protégé
String lireCle() {
  String c;
  if (mutexEnvoi) xSemaphoreTake(mutexEnvoi, portMAX_DELAY);
  c = cfgCle;
  if (mutexEnvoi) xSemaphoreGive(mutexEnvoi);
  return c;
}

void definirCle(const String &v) {
  if (mutexEnvoi) xSemaphoreTake(mutexEnvoi, portMAX_DELAY);
  cfgCle = v;
  if (mutexEnvoi) xSemaphoreGive(mutexEnvoi);
}

// =====================================================================
// RÉSEAU : CACHE DE PLUSIEURS WI-FI + CONNEXION AUTOMATIQUE
// =====================================================================
// Jusqu'à NB_WIFI_MAX réseaux sont gardés en mémoire permanente. Le type est propre à chaque réseau :
// eapId rempli = WPA2 Entreprise (eduroam), eapId vide = Wi-Fi classique (ou ouvert si pas de mot de passe).
// Déroulement (gererWiFi, jamais bloquant) :
//   SCAN -> on garde les réseaux connus visibles, triés du plus fort au plus faible
//   CONNEXION -> on les essaie l'un après l'autre (délai max par réseau)
//   CONNECTE -> si la liaison tombe, on retente le même réseau, puis on rescanne
//   PAUSE -> aucun réseau connu joignable : nouvel essai 30 s plus tard

// Clés de la mémoire permanente : "w_s0", "w_p0", "w_i0"... (15 caractères max)
// Une clé par champ de ReseauWifi, dans cet ordre : s = ssid, p = mdp, i = eapId.
static const struct { char lettre; String ReseauWifi::* champ; } CHAMPS_RESEAU[] = {
  {'s', &ReseauWifi::ssid}, {'p', &ReseauWifi::mdp}, {'i', &ReseauWifi::eapId}
};
static void cleReseau(char* buf, size_t n, char type, uint8_t i) {
  snprintf(buf, n, "w_%c%u", type, (unsigned)i);
}

void sauverReseaux() {
  char k[8];
  for (uint8_t i = 0; i < NB_WIFI_MAX; i++) { identiteReelle[i] = false; refusEap[i] = 0; tBlocageEap[i] = 0; }   // les numéros changent
  prefs.putUChar("w_n", nbReseaux);
  for (uint8_t i = 0; i < NB_WIFI_MAX; i++)
    for (const auto &c : CHAMPS_RESEAU) {
      cleReseau(k, sizeof(k), c.lettre, i);
      if (i < nbReseaux) prefs.putString(k, (reseaux[i].*c.champ).c_str());
      else prefs.remove(k);
    }
  prefs.putChar("w_last", dernierReseau);
}

// Ajoute (ou met à jour, si le nom existe déjà) un réseau. Renvoie son numéro, ou -1 si le cache est plein.
int ajouterReseau(const String &ssid, const String &mdp, const String &eapId) {
  uint8_t i = 0;
  while (i < nbReseaux && reseaux[i].ssid != ssid) i++;
  if (i == nbReseaux) {   // nom inconnu : nouveau réseau, à la fin du cache
    if (nbReseaux >= NB_WIFI_MAX) return -1;
    reseaux[nbReseaux++].ssid = ssid;
  }
  reseaux[i].mdp = mdp;
  reseaux[i].eapId = eapId;
  sauverReseaux();
  return i;
}

// Relit le cache. Au premier démarrage avec ce programme, reprend les anciens réglages
// (set ssid / wifi_pwd / eap_id / eap_pwd) pour ne rien avoir à retaper.
void chargerReseaux() {
  char k[8];
  uint8_t n = prefs.getUChar("w_n", 255);
  if (n == 255) {  // pas encore de cache : migration des anciennes clés
    nbReseaux = 0;
    dernierReseau = -1;
    String s = prefs.getString("ssid", ""), p = prefs.getString("wifi_pwd", "");
    String id = prefs.getString("eap_id", ""), e = prefs.getString("eap_pwd", "");
    if (id.length() > 0 && e.length() > 0) ajouterReseau(s.length() ? s : String("eduroam"), e, id);
    else if (s.length() > 0 && s != "eduroam") ajouterReseau(s, p, "");
    prefs.remove("ssid"); prefs.remove("wifi_pwd"); prefs.remove("eap_id"); prefs.remove("eap_pwd");
    sauverReseaux();
    if (nbReseaux > 0) Console.printf("Ancien réglage Wi-Fi repris dans le cache : %s\n", nomAffichable(reseaux[0].ssid).c_str());
    return;
  }
  nbReseaux = (n > NB_WIFI_MAX) ? NB_WIFI_MAX : n;
  for (uint8_t i = 0; i < nbReseaux; i++)
    for (const auto &c : CHAMPS_RESEAU) {
      cleReseau(k, sizeof(k), c.lettre, i);
      reseaux[i].*c.champ = prefs.getString(k, "");
    }
  dernierReseau = prefs.getChar("w_last", -1);
  if (dernierReseau >= (int8_t)nbReseaux) dernierReseau = -1;
}

bool estEntreprise(int8_t i) {
  return i >= 0 && i < (int8_t)nbReseaux && reseaux[i].eapId.length() > 0;
}

const char* typeReseau(int8_t i) {
  if (i < 0 || i >= (int8_t)nbReseaux) return "?";
  if (estEntreprise(i)) return "ENT";
  return reseaux[i].mdp.length() ? "WPA" : "OUVERT";
}

// Le pilote Wi-Fi donne la raison de chaque déconnexion : on la garde pour le diagnostic
// Fin d'un scan (voir lancerScan) : la bibliothèque a déjà rangé la liste ; on prévient seulement la machine à états.
volatile bool scanFini = false;
volatile esp_err_t erreurLancerScan = ESP_OK;
void surFinScan(WiFiEvent_t, WiFiEventInfo_t) { scanFini = true; }

volatile uint32_t nbDeconnexionsWifi = 0, tDerniereDecoWifi = 0;   // « diag relais » : coupures subies depuis le démarrage
void surDeconnexion(WiFiEvent_t, WiFiEventInfo_t info) {
  uint8_t r = info.wifi_sta_disconnected.reason;
  if (r != WIFI_REASON_ASSOC_LEAVE) { raisonDeco = r; nbDeconnexionsWifi++; tDerniereDecoWifi = millis() | 1UL; }  // ASSOC_LEAVE = c'est nous qui avons coupé
}

// Raisons 208 / 209 (protection des trames de gestion : la box garde l'ancienne connexion de la carte) : en chiffres,
// les noms WIFI_REASON_ASSOC_COMEBACK_TIME_TOO_LONG / SA_QUERY_TIMEOUT n'existent pas avant Arduino-ESP32 2.0.10.
static const uint8_t RAISON_BOX_OCCUPEE = 208, RAISON_BOX_SA_QUERY = 209;

// Texte court (écran, 6 caractères max) et explication (moniteur série) de la raison d'un échec
const char* raisonCourte(uint8_t r) {
  switch (r) {
    case 0:                                  return "DELAI";
    case WIFI_REASON_NO_AP_FOUND:            return "ABSENT";
    case WIFI_REASON_BEACON_TIMEOUT:         return "PERDU";
    case WIFI_REASON_AUTH_EXPIRE:            // la box n'a pas répondu à temps (fréquent au 1er essai après un redémarrage)
    case WIFI_REASON_HANDSHAKE_TIMEOUT:      return "DELAI";
    case RAISON_BOX_OCCUPEE:
    case RAISON_BOX_SA_QUERY:                return "OCCUPE";
    case WIFI_REASON_AUTH_FAIL:
    case WIFI_REASON_4WAY_HANDSHAKE_TIMEOUT:
    case WIFI_REASON_802_1X_AUTH_FAILED:     return "MDP ?";
    default:                                 return "REFUS";
  }
}

const char* raisonLongue(uint8_t r) {
  switch (r) {
    case 0:                                  return "pas de réponse dans le délai";
    case WIFI_REASON_NO_AP_FOUND:            return "réseau introuvable (hors de portée ? nom exact ?)";
    case WIFI_REASON_BEACON_TIMEOUT:         return "signal perdu (borne éteinte ou trop loin)";
    case WIFI_REASON_802_1X_AUTH_FAILED:     return "identifiant ou mot de passe ENT refusé (ou ca_eduroam.h faux, ou identité anonyme refusée : EDUROAM_IDENTITE_ANONYME 0)";
    case WIFI_REASON_AUTH_EXPIRE:
    case WIFI_REASON_HANDSHAKE_TIMEOUT:      return "la box n'a pas répondu à temps (fréquent au 1er essai après un redémarrage)";
    case RAISON_BOX_OCCUPEE:
    case RAISON_BOX_SA_QUERY:                return "la box garde encore l'ancienne connexion de la carte (après un redémarrage)";
    case WIFI_REASON_AUTH_FAIL:              return "mot de passe refusé (ou mauvais type : wifi add / wifi ent ?)";
    case WIFI_REASON_4WAY_HANDSHAKE_TIMEOUT: return "clé refusée : mot de passe faux, ou box pas encore prête (fréquent au 1er essai après un redémarrage)";
    case WIFI_REASON_ASSOC_FAIL:
    case WIFI_REASON_CONNECTION_FAIL:        return "le point d'accès refuse la connexion";
    default:                                 return "refusé par le réseau";
  }
}

unsigned long delaiConnexion(int8_t i) {
  return estEntreprise(i) ? WIFI_TIMEOUT_EAP_MS : WIFI_TIMEOUT_PSK_MS;
}

// Coupe le Wi-Fi SANS qu'une connexion HTTPS soit en cours ni ne puisse démarrer pendant la coupure. Un plantage dans la
// pile réseau (tâche « tiT », udp_sendto : pointeur nul) arrivait quand une minuterie de lwIP (réessai DNS, bail DHCP)
// envoyait un paquet pendant que l'interface Wi-Fi se défaisait. En tenant le verrou HTTPS (mutexTls) pendant la
// coupure, aucune de NOS requêtes (donc aucune résolution DNS) n'est lancée à ce moment, et on laisse ensuite à la pile
// le temps de finir de réagir à la déconnexion avant de rien refaire. Si le verrou n'est pas libre au bout de 2 s
// (envoi bloqué), la coupure se fait quand même : la reconnexion ne doit jamais rester en attente.
#if AIRCARTO_HTTPS || CONSOLE_DISTANTE
static bool prendreVerrouTls(uint32_t ms);
static void rendreVerrouTls();
#endif
// appelant : qui demande la coupure (noté dans le journal réseau du diagnostic des plantages, diag_plantage.h)
static void coupureSure(uint8_t appelant) {
#if WIFI_ACTIVE
#if AIRCARTO_HTTPS || CONSOLE_DISTANTE
  const bool pris = prendreVerrouTls(2000);
#else
  const bool pris = true;
#endif
  diagNoterCoupure(true, appelant, pris);
  WiFi.disconnect(false, false);
  delay(300);
  diagNoterCoupure(false, appelant, pris);
#if AIRCARTO_HTTPS || CONSOLE_DISTANTE
  if (pris) rendreVerrouTls();
#endif
#endif
}

// Essaie de se connecter au réseau i (la réponse arrive plus tard : voir gererWiFi)
void lancerConnexion(int8_t i) {
#if WIFI_ACTIVE
  const ReseauWifi &r = reseaux[i];
  // Point d'accès précis vu au scan (sinon : n'importe lequel de ce nom, seulement pour un Wi-Fi à mot de passe)
  // 2e essai d'un Wi-Fi à mot de passe : n'importe quel point d'accès de ce nom (la box a pu changer de canal depuis
  // le scan, et le pilote rescanne alors tous les canaux). Un réseau entreprise reste attaché au point d'accès vu.
  bool avecBssid = (idxCandidat < nbCandidats && candidats[idxCandidat].reseau == i && candidats[idxCandidat].bssidOk)
                   && !(essaiCandidat > 0 && !estEntreprise(i));
  if (avecBssid) apCourant = candidats[idxCandidat];
  else apCourant.bssidOk = false;
  reseauCourant = i;
  coupureSure(COUPURE_LANCER_CONNEXION);
  raisonDeco = 0;
  bool entreprise = r.eapId.length() > 0;
  if (entreprise) {
    // WPA2 Entreprise (eduroam) : identité + identifiant + mot de passe ENT, puis on active le mode entreprise.
    // Certificat de l'autorité du serveur d'authentification (ca_eduroam.h) : la carte refuse un faux serveur, qui
    // récupérerait sinon l'empreinte du mot de passe ENT. Pas de vérification des dates : la carte n'a pas encore
    // l'heure (elle arrive par Internet, une fois connectée). Limite d'ESP32 Arduino 2.x : le NOM du serveur n'est
    // pas vérifié, seulement l'autorité qui l'a signé.
#if CA_EDUROAM_PRESENT
    if (essaiSansCert) esp_wifi_sta_wpa2_ent_clear_ca_cert();   // diagnostic demandé (« wifi ent test oui »)
    else esp_wifi_sta_wpa2_ent_set_ca_cert((const unsigned char *)CA_EDUROAM, sizeof(CA_EDUROAM));
    esp_wifi_sta_wpa2_ent_set_disable_time_check(true);
#endif
    // Identité « extérieure », lisible par tous en clair : anonymous@domaine (EDUROAM_IDENTITE_ANONYME) ; le vrai
    // identifiant (set_username) ne part que dans le tunnel chiffré. (ESP-IDF copie la chaîne.)
    String exterieure = r.eapId;
#if EDUROAM_IDENTITE_ANONYME
    // (si l'université refuse l'identité anonyme, la carte repasse seule à l'identifiant réel : voir gererWiFi)
    int arobase = r.eapId.indexOf('@');
    // « anonymous » + la fin de l'identifiant à partir de l'arobase (bâtie sur place, sans chaînes intermédiaires)
    if (arobase >= 0 && !identiteReelle[i]) { exterieure = "anonymous"; exterieure += r.eapId.c_str() + arobase; }
#endif
    esp_wifi_sta_wpa2_ent_set_identity((uint8_t *)exterieure.c_str(), exterieure.length());
    esp_wifi_sta_wpa2_ent_set_username((uint8_t *)r.eapId.c_str(), r.eapId.length());
    esp_wifi_sta_wpa2_ent_set_password((uint8_t *)r.mdp.c_str(), r.mdp.length());
    // Méthode interne d'eduroam AMU : TTLS-PAP (voir ca_eduroam.h). Sans cette ligne, ESP-IDF propose MSCHAPv2 par défaut
    // dans le tunnel TTLS : le serveur le refuse, d'où « identifiant ou mot de passe refusé » alors qu'ils sont bons.
    // (sans effet si le serveur choisit PEAP)
    esp_wifi_sta_wpa2_ent_set_ttls_phase2_method(ESP_EAP_TTLS_PHASE2_PAP);
    esp_wifi_sta_wpa2_ent_enable();
  } else {
    // Wi-Fi classique : le mode entreprise DOIT être coupé, sinon la box refuse la connexion
    esp_wifi_sta_wpa2_ent_disable();
  }
  // (mot de passe donné ici seulement pour un Wi-Fi classique : celui de l'ENT est déjà passé au mode entreprise)
  diagNoterAction(ACTION_WIFI_BEGIN, avecBssid ? apCourant.canal : 0);
  WiFi.begin(r.ssid.c_str(), (!entreprise && r.mdp.length()) ? r.mdp.c_str() : nullptr,
             avecBssid ? apCourant.canal : 0, avecBssid ? apCourant.bssid : nullptr);
  etatWifi = WIFI_CONNEXION;
  tEtatWifi = millis();
  if (essaiCandidat == 0) tDebutCandidat = tEtatWifi;
  aRedessiner = true;
  if (wifiInteractif || verbose)
    Console.printf("Wi-Fi : connexion à %s (%s, réseau %u/%u, essai %u/2)...\n", nomAffichable(r.ssid).c_str(), typeReseau(i),
                  (unsigned)(idxCandidat + 1), (unsigned)nbCandidats, (unsigned)(essaiCandidat + 1));
#endif
}

// Connexion ou 2e essai en cours (écran de connexion, page Wi-Fi)
bool wifiEnConnexion() {
  return etatWifi == WIFI_CONNEXION || etatWifi == WIFI_REESSAI;
}

// Essais ratés en arrière-plan (sans écran de connexion ni « verbose on ») : une ligne au journal quand la raison
// change, au plus une toutes les 10 min sinon. On voit ainsi, aussi à distance, pourquoi la carte ne se connecte pas.
void journaliserEchecWifi(uint8_t r) {
  static uint8_t rPrec = 0xFF;
  static unsigned long tPrec = 0;
  if (wifiInteractif || verbose || reseauCourant < 0) return;   // déjà écrit par gererWiFi
  unsigned long now = millis();
  if (r == rPrec && tPrec != 0 && now - tPrec < WIFI_LOG_ECHEC_MS) return;
  rPrec = r;
  tPrec = now | 1UL;
  Console.printf("Wi-Fi : essai raté sur %s : %s (code %u). Nouvel essai automatique.\n",
                 nomAffichable(reseaux[reseauCourant].ssid).c_str(), raisonLongue(r), (unsigned)r);
}

// Lance une recherche des réseaux visibles (asynchrone : la carte continue de tourner)
void lancerScan() {
#if WIFI_ACTIVE
  coupureSure(COUPURE_LANCER_SCAN);
  WiFi.scanDelete();
  WiFi.enableSTA(true);
  // Le scan est lancé directement dans le pilote (et non par WiFi.scanNetworks) : la bibliothèque abandonne sa propre
  // attente au bout de 20 x l'écoute par canal (3 s ici) et déclarait « échec » un scan encore en cours, que le
  // Bluetooth ralentit. Ici on attend l'événement de fin (surFinScan), au plus WIFI_SCAN_MAX_MS.
  // Écoute courte sur chaque canal : la radio est partagée avec le Bluetooth, qui ne peut ni diffuser ni répondre
  // pendant un scan (un téléphone qui se connecte à ce moment-là échoue : « gatt status 133 »).
  wifi_scan_config_t cfg = {};
  cfg.scan_type = WIFI_SCAN_TYPE_ACTIVE;
  cfg.scan_time.active.min = 100;
  cfg.scan_time.active.max = WIFI_SCAN_MS_CANAL;
  scanFini = false;
  erreurLancerScan = esp_wifi_scan_start(&cfg, false);
  diagNoterAction(ACTION_SCAN_LANCE, (int32_t)erreurLancerScan);
  if (erreurLancerScan != ESP_OK) scanFini = true;   // pas de scan en cours : la machine à états passe aussitôt à la suite
  etatWifi = WIFI_SCAN;
  tEtatWifi = millis();
  aRedessiner = true;
#endif
}

// Le réseau vu au scan a-t-il la sécurité du réseau enregistré ? Un faux point d'accès OUVERT nommé « eduroam » ou
// comme le réseau domestique est ainsi ignoré (pour un réseau entreprise, la carte n'exigerait sinon aucun chiffrement).
bool securiteCompatible(uint8_t i, wifi_auth_mode_t m) {
  if (estEntreprise(i)) return m == WIFI_AUTH_WPA2_ENTERPRISE;
  if (reseaux[i].mdp.length() == 0) return m == WIFI_AUTH_OPEN;
  return m != WIFI_AUTH_OPEN && m != WIFI_AUTH_WEP && m != WIFI_AUTH_WPA2_ENTERPRISE;
}

// Réseau qu'on peut essayer SANS l'avoir vu au scan : seulement un Wi-Fi à mot de passe (le pilote exige alors au
// moins WPA, voir setMinSecurity). Un réseau entreprise ou ouvert doit avoir été vu avec la bonne sécurité.
bool essayableSansScan(uint8_t i) {
  return !estEntreprise(i) && reseaux[i].mdp.length() > 0;
}

bool eapEnPause(uint8_t i);   // (plus bas : réseau entreprise en pause après des refus)

// Liste de secours : si la recherche de la bibliothèque Arduino ne se termine jamais (n == WIFI_SCAN_RUNNING au bout de
// 12 s : constaté avec eduroam, qui compte des dizaines de bornes), on lit la liste directement dans le pilote
// (esp_wifi_scan_get_ap_records), au besoin après un scan bloquant lancé par nos soins. Les 64 premières bornes suffisent.
static wifi_ap_record_t* fichesSecours = nullptr;
static uint16_t nbFichesSecours = 0;
static const wifi_ap_record_t* ficheScan(int j) {
  if (fichesSecours != nullptr) return (j >= 0 && j < (int)nbFichesSecours) ? &fichesSecours[j] : nullptr;
  return (const wifi_ap_record_t*)WiFi.getScanInfoByIndex(j);
}
static void libererFichesSecours() { if (fichesSecours) { free(fichesSecours); fichesSecours = nullptr; } nbFichesSecours = 0; }
// Renvoie le nombre de bornes lues (0 : rien), remplit fichesSecours.
static int scanDeSecours() {
  libererFichesSecours();
  uint16_t num = 0;
  bool deja = (esp_wifi_scan_get_ap_num(&num) == ESP_OK && num > 0);   // scan terminé dont l'événement s'est perdu ?
  if (!deja) {
    esp_wifi_scan_stop();
    wifi_scan_config_t cfg = {};
    cfg.scan_type = WIFI_SCAN_TYPE_ACTIVE;
    cfg.scan_time.active.min = 100;
    cfg.scan_time.active.max = 300;
    esp_err_t e = esp_wifi_scan_start(&cfg, true);   // bloquant, quelques secondes au plus
    if (e != ESP_OK || esp_wifi_scan_get_ap_num(&num) != ESP_OK || num == 0) {
      if (wifiInteractif || verbose) Console.printf("Wi-Fi : scan de secours sans résultat (code %d).\n", (int)e);
      return 0;
    }
  }
  uint16_t cap = num < 64 ? num : 64;
  fichesSecours = (wifi_ap_record_t*)calloc(cap, sizeof(wifi_ap_record_t));
  if (fichesSecours == nullptr) { uint16_t vide = 0; esp_wifi_scan_get_ap_records(&vide, nullptr); return 0; }
  if (esp_wifi_scan_get_ap_records(&cap, fichesSecours) != ESP_OK) { libererFichesSecours(); return 0; }
  nbFichesSecours = cap;
  if (wifiInteractif || verbose) Console.printf("Wi-Fi : scan de secours : %u bornes lues (sur %u vues).\n", (unsigned)cap, (unsigned)num);
  return cap;
}

// Nom lisible de la sécurité vue au scan (pour expliquer pourquoi un réseau enregistré est ignoré).
static const char* nomSecuriteScan(wifi_auth_mode_t m) {
  switch (m) {
    case WIFI_AUTH_OPEN:            return "ouvert";
    case WIFI_AUTH_WEP:             return "WEP";
    case WIFI_AUTH_WPA_PSK:         return "WPA";
    case WIFI_AUTH_WPA2_PSK:        return "WPA2 mot de passe";
    case WIFI_AUTH_WPA_WPA2_PSK:    return "WPA/WPA2 mot de passe";
    case WIFI_AUTH_WPA2_ENTERPRISE: return "WPA2 Entreprise";
    case WIFI_AUTH_WPA3_PSK:        return "WPA3 mot de passe";
    case WIFI_AUTH_WPA2_WPA3_PSK:   return "WPA2/WPA3 mot de passe";
    default:                        return "autre";
  }
}

// Range les réseaux connus visibles du plus fort au plus faible. n < 0 : le scan a échoué.
void preparerCandidats(int n) {
  nbCandidats = 0;
  idxCandidat = 0;
  essaiCandidat = 0;
  rescannerApresEchec = false;
  for (uint8_t k = 0; k < NB_WIFI_MAX; k++) candidats[k].bssidOk = false;
  if (n < 0) {  // scan raté : on essaie les Wi-Fi à mot de passe, le dernier réseau qui a marché d'abord
    if (dernierReseau >= 0 && essayableSansScan(dernierReseau)) candidats[nbCandidats++].reseau = dernierReseau;
    for (uint8_t i = 0; i < nbReseaux; i++)
      if ((int8_t)i != dernierReseau && essayableSansScan(i)) candidats[nbCandidats++].reseau = i;
    return;
  }
  int32_t force[NB_WIFI_MAX];
  for (uint8_t i = 0; i < nbReseaux; i++) {
    const bool parler = wifiInteractif || verbose;   // pourquoi un réseau enregistré n'est pas essayé
    if (estEntreprise(i) && eapEnPause(i)) {   // refusé récemment : on n'insiste pas
      if (parler) Console.printf("Wi-Fi : « %s » mis de côté : refusé il y a moins de %lu min (« wifi connect » réessaie tout de suite).\n",
                                 nomAffichable(reseaux[i].ssid).c_str(), WIFI_BLOCAGE_EAP_MS / 60000UL);
      continue;
    }
    if (essaiSansCert && !estEntreprise(i)) continue;   // test du certificat : seulement les réseaux entreprise
    // Point d'accès le plus fort de ce nom, avec la bonne sécurité. Les fiches du scan sont lues sur place (ce que
    // renvoient WiFi.SSID(j), RSSI(j)...) : sans fabriquer une String pour chaque nom vu, à chaque réseau connu.
    const wifi_ap_record_t* meilleurAp = nullptr;
    for (int j = 0; j < n; j++) {
      const wifi_ap_record_t* ap = ficheScan(j);
      if (ap != nullptr && reseaux[i].ssid == (const char*)ap->ssid && securiteCompatible(i, ap->authmode) &&
          (meilleurAp == nullptr || ap->rssi > meilleurAp->rssi))
        meilleurAp = ap;
    }
    if (meilleurAp == nullptr) {
      if (parler) {
        // Vu sous le même nom mais avec une autre sécurité (faux point d'accès ?) ou pas vu du tout ?
        const wifi_ap_record_t* autre = nullptr;
        for (int j = 0; j < n && autre == nullptr; j++) {
          const wifi_ap_record_t* ap = ficheScan(j);
          if (ap != nullptr && reseaux[i].ssid == (const char*)ap->ssid) autre = ap;
        }
        if (autre != nullptr)
          Console.printf("Wi-Fi : « %s » vu mais en « %s » au lieu de « %s » : ignoré par sécurité.\n", nomAffichable(reseaux[i].ssid).c_str(),
                         nomSecuriteScan(autre->authmode), estEntreprise(i) ? "WPA2 Entreprise" : reseaux[i].mdp.length() ? "mot de passe" : "ouvert");
      }
      continue;
    }
    int32_t meilleur = meilleurAp->rssi;
    if ((int8_t)i == dernierReseau) meilleur += 5;  // petit bonus : à force égale, on garde ses habitudes
    // insertion triée (du plus fort au plus faible)
    uint8_t pos = nbCandidats;
    while (pos > 0 && force[pos - 1] < meilleur) {
      force[pos] = force[pos - 1];
      candidats[pos] = candidats[pos - 1];
      pos--;
    }
    force[pos] = meilleur;
    Candidat &c = candidats[pos];
    c.reseau = i;
    memcpy(c.bssid, meilleurAp->bssid, 6);
    c.canal = meilleurAp->primary;
    c.bssidOk = true;   // (une fiche du scan a toujours son BSSID)
    nbCandidats++;
  }
  // Un réseau connu est-il visible ? (sert à surveillerWifiLongue : visible mais connexion impossible = pile bloquée)
  if (nbCandidats > 0) { if (tVisibleDepuis == 0) tVisibleDepuis = millis() | 1UL; }
  else tVisibleDepuis = 0;
  // Rien de visible : peut-être un réseau caché, on tente le dernier réseau qui a fonctionné (Wi-Fi à mot de passe)
  if (nbCandidats == 0 && dernierReseau >= 0 && essayableSansScan(dernierReseau)) candidats[nbCandidats++].reseau = dernierReseau;
  if (wifiInteractif || verbose)
    Console.printf("Wi-Fi : %d réseaux visibles, %u connus parmi eux.\n", n, (unsigned)nbCandidats);
  // Les Wi-Fi à mot de passe que le scan n'a PAS vus (réseau caché, borne un peu loin, scan incomplet) passent en fin de
  // liste, essayés « à l'aveugle » après les réseaux visibles. Avant, dès qu'UN réseau connu était visible (eduroam), les
  // autres n'étaient jamais essayés, même si le premier échouait.
  // Chaque essai à l'aveugle occupe la radio quelques secondes : en arrière-plan, WIFI_AVEUGLES_MAX par série au plus, et
  // la série suivante reprend là où celle-ci s'est arrêtée. À la demande (démarrage, commande wifi), tous sont essayés.
  static uint8_t debutAveugle = 0;
  const uint8_t debut = debutAveugle < nbReseaux ? debutAveugle : 0;
  uint8_t places = wifiInteractif ? NB_WIFI_MAX : WIFI_AVEUGLES_MAX;
  for (uint8_t rang = 0; rang < nbReseaux && !essaiSansCert; rang++) {
    const uint8_t i = (debut + rang) % nbReseaux;
    if (!essayableSansScan(i)) continue;
    bool deja = false;
    for (uint8_t k = 0; k < nbCandidats; k++) if (candidats[k].reseau == i) deja = true;
    if (deja) continue;
    if (places == 0) { debutAveugle = i; break; }
    places--;
    candidats[nbCandidats].reseau = i;
    candidats[nbCandidats].bssidOk = false;
    nbCandidats++;
  }
  WiFi.scanDelete();
  libererFichesSecours();
}

void montrerResultatWifi(bool ok) {
  if (!wifiInteractif && !ok) return;  // reconnexions en arrière-plan : on ne cache pas les mesures pour un échec
  wifiInteractif = false;
  aRedessiner = true;
  if (!ok && essaisWifiRates >= WIFI_ECHECS_ECRAN) return;   // les mesures sont déjà revenues à l'écran : on les y laisse
  resultatWifiAffiche = true;
  resultatWifiOK = ok;
  tResultatWifi = millis();
}

// Pause entre deux séries d'essais quand aucun réseau connu ne répond : 30 s, 60 s, puis 2 min. Chaque série commence
// par un scan, qui occupe la radio (le Bluetooth en pâtit) : inutile de scanner toutes les 30 s une borne éteinte.
uint8_t nbPausesWifi = 0;
unsigned long pauseWifiMs() {
  unsigned long p = WIFI_PAUSE_MS << nbPausesWifi;
  return p < WIFI_PAUSE_MAX_MS ? p : WIFI_PAUSE_MAX_MS;
}
bool btOccupe(unsigned long now);   // section BLUETOOTH : un téléphone est en train de se connecter (voir plus bas)

// Réseau entreprise (eduroam) refusé : on alterne identité anonyme et identifiant réel (certaines universités
// refusent l'identité anonyme, ou son domaine). Avant, la carte ne passait à l'identifiant réel que si DEUX bornes
// différentes avaient refusé : à poste fixe, c'est presque toujours la même borne (la plus forte), et ce repli
// n'arrivait jamais. Un faux point d'accès qui refuserait délibérément n'obtient que l'identifiant, jamais le mot de
// passe : il ne part que dans le tunnel chiffré, vers un serveur dont le certificat est vérifié (ca_eduroam.h).
// Deux refus de suite (les deux identités) : pause de WIFI_BLOCAGE_EAP_MS sur ce réseau.
void refusEntreprise(int8_t i, unsigned long now) {
  if (essaiSansCert) {
    essaiSansCert = false;
    Console.println("eduroam : refusé MÊME sans vérifier le certificat. Le certificat n'est pas en cause : vérifiez "
                    "l'identifiant (complet, domaine compris) et le mot de passe de l'ENT.");
  }
#if EDUROAM_IDENTITE_ANONYME
  identiteReelle[i] = !identiteReelle[i];
  if (identiteReelle[i]) Console.println("eduroam : refusé avec l'identité anonyme, prochain essai avec votre identifiant réel.");
#endif
  if (++refusEap[i] < 2) return;
  refusEap[i] = 0;
  tBlocageEap[i] = now | 1UL;
  Console.printf("eduroam : refusé deux fois de suite (identifiant, mot de passe ENT ou certificat). Pause de %lu min "
                 "sur ce réseau, pour ne pas faire bloquer votre compte ENT ni occuper la radio du Bluetooth. "
                 "'wifi connect' : réessayer ; 'wifi ent test' : savoir si le certificat est en cause.\n",
                 WIFI_BLOCAGE_EAP_MS / 60000UL);
}

// Réseau entreprise en pause après des refus (sauf essai demandé à la main : « wifi connect », réseau ajouté...)
bool eapEnPause(uint8_t i) {
  if (tBlocageEap[i] == 0) return false;
  if (wifiInteractif || millis() - tBlocageEap[i] >= WIFI_BLOCAGE_EAP_MS) { tBlocageEap[i] = 0; return false; }
  return true;
}

void connexionReussie() {
  etatWifi = WIFI_CONNECTE;
  diagNoterAction(ACTION_CONNEXION_REUSSIE, WiFi.RSSI());
  if (reseauCourant >= 0) { refusEap[reseauCourant] = 0; tBlocageEap[reseauCourant] = 0; }
  if (essaiSansCert && reseauCourant >= 0 && estEntreprise(reseauCourant)) {
    Console.println("eduroam : connecté SANS vérifier le certificat. C'est donc ca_eduroam.h qui bloque (l'université a "
                    "changé d'autorité ?) : il faut le mettre à jour (voir ca_eduroam.h.exemple). La prochaine connexion "
                    "vérifiera de nouveau le certificat.");
  }
  essaiSansCert = false;
  nbPausesWifi = 0;
  essaisWifiRates = 0;
  seriesWifiRatees = 0;
  tVisibleDepuis = 0;
  if (dernierReseau != reseauCourant) {
    dernierReseau = reseauCourant;
    prefs.putChar("w_last", dernierReseau);
  }
  setenv("TZ", TZ_FRANCE, 1);   // fuseau seulement : l'heure elle-même vient d'AirCarto (server_time), plus du NTP
  tzset();
  Console.printf("Wi-Fi connecté à %s | IP %s | %d dBm\n", nomAffichable(WiFi.SSID()).c_str(),
                WiFi.localIP().toString().c_str(), WiFi.RSSI());
  montrerResultatWifi(true);
}

// Tous les candidats ont échoué
void finTentatives(unsigned long now) {
  if (essaiSansCert && !rescannerApresEchec) {
    essaiSansCert = false;
    Console.println("eduroam : test sans certificat impossible (réseau introuvable ou sans réponse). Réessayez à proximité d'une borne.");
  }
  if (rescannerApresEchec) { lancerScan(); return; }  // coupure : le même réseau ne répond plus, on cherche ailleurs
  coupureSure(COUPURE_FIN_TENTATIVES);
  if (seriesWifiRatees < 255) seriesWifiRatees++;
  if (wifiInteractif || verbose)
    Console.printf("Wi-Fi : aucun réseau connu joignable. Nouvel essai dans %lu s ('wifi scan' pour voir les réseaux).\n",
                  pauseWifiMs() / 1000UL);
  montrerResultatWifi(false);   // (remet aussi wifiInteractif à false)
  etatWifi = WIFI_PAUSE;
  tEtatWifi = now;
  aRedessiner = true;
}

// Relance tout (démarrage, réseau ajouté / supprimé, commande "wifi connect")
void relancerWifi(bool interactif) {
#if WIFI_ACTIVE
  resultatWifiAffiche = false;
  nbPausesWifi = 0;           // (pause de nouveau à 30 s)
  essaisWifiRates = 0;
  seriesWifiRatees = 0;
  tVisibleDepuis = 0;         // le compte à rebours d'1 h repart (nouveau réseau, nouveau mot de passe : on lui laisse sa chance)
  if (nbReseaux == 0) {
    coupureSure(COUPURE_AUCUN_RESEAU);
    etatWifi = WIFI_INACTIF;
    reseauCourant = -1;
    aRedessiner = true;
    return;
  }
  wifiInteractif = interactif;
  lancerScan();
#endif
}

// Préparation du Wi-Fi, une fois au démarrage
void initialiserWiFi() {
#if WIFI_ACTIVE
  WiFi.persistent(false);              // les identifiants sont dans NOTRE cache : la carte n'en garde pas une 2e copie
  WiFi.mode(WIFI_STA);
  // Canal Wi-Fi de 20 MHz (et non 40) : le Bluetooth partage la radio, et avec un canal de 40 MHz certains téléphones
  // Android ne voient plus la carte (avis Espressif AR2024-001). Une mesure toutes les 10 s n'a pas besoin de plus.
  esp_wifi_set_bandwidth(WIFI_IF_STA, WIFI_BW_HT20);
  WiFi.disconnect(false, true);        // efface un ancien réseau mémorisé par le pilote (anciennes versions du programme)
  WiFi.setAutoReconnect(false);        // la reconnexion est gérée par gererWiFi (sinon les deux se marchent dessus)
  WiFi.setMinSecurity(WIFI_AUTH_WPA_PSK);         // accepte aussi les vieilles box en WPA (pas seulement WPA2)
  WiFi.setScanMethod(WIFI_ALL_CHANNEL_SCAN);      // eduroam a plein de bornes : on prend la plus forte
  WiFi.setSortMethod(WIFI_CONNECT_AP_BY_SIGNAL);
  WiFi.onEvent(surDeconnexion, ARDUINO_EVENT_WIFI_STA_DISCONNECTED);
  WiFi.onEvent(surFinScan, ARDUINO_EVENT_WIFI_SCAN_DONE);
  if (nbReseaux == 0) {
    Console.println("Aucun Wi-Fi en mémoire : tapez 'wifi add <nom> <mdp>' ou 'wifi ent <nom> <identifiant> <mdp>'.");
  }
  relancerWifi(true);
#else
  Console.println("WiFi désactivé (WIFI_ACTIVE 0) : mode hors ligne.");
#endif
}

// Machine à états de la connexion : appelée à chaque tour de loop(), ne bloque jamais
void gererWiFi(unsigned long now) {
#if WIFI_ACTIVE
  // fin de l'affichage "CONNECTE" / "ECHEC"
  if (resultatWifiAffiche && now - tResultatWifi >= WIFI_RESULTAT_MS) {
    resultatWifiAffiche = false;
    aRedessiner = true;
  }

  switch (etatWifi) {
    case WIFI_INACTIF:
      return;

    case WIFI_SCAN: {
      if (!scanFini && now - tEtatWifi < WIFI_SCAN_MAX_MS) return;
      int n = scanFini ? WiFi.scanComplete() : WIFI_SCAN_RUNNING;
      // Scan raté ou bloqué (le pilote peut encore scanner) : on l'arrête vraiment, sinon la connexion qui suit tombe en
      // plein scan et échoue.
      if (n < 0) {
        if (wifiInteractif || verbose)
          Console.printf("Wi-Fi : le scan n'a donné aucune liste (%s ; mémoire libre %u o, plus grand bloc %u o) : "
                         "lecture de secours dans le pilote. Sans liste, un réseau entreprise (eduroam) n'est jamais essayé.\n",
                         erreurLancerScan != ESP_OK ? "lancement refusé, code " : (scanFini ? "échec" : "délai dépassé"),
                         (unsigned)ESP.getFreeHeap(), (unsigned)ESP.getMaxAllocHeap());
        if (erreurLancerScan != ESP_OK && (wifiInteractif || verbose)) Console.printf("Wi-Fi : esp_wifi_scan_start : code %d.\n", (int)erreurLancerScan);
        int lues = scanDeSecours();   // liste lue directement dans le pilote
        if (lues <= 0) { esp_wifi_scan_stop(); n = -1; }
        else n = lues;
        WiFi.scanDelete();
      }
      preparerCandidats(n);
      if (nbCandidats == 0) { finTentatives(now); return; }
      lancerConnexion(candidats[0].reseau);
      return;
    }

    case WIFI_CONNEXION: {
      if (WiFi.status() == WL_CONNECTED) { connexionReussie(); return; }
      // Le pilote a donné la raison de l'échec (réseau absent, refus, délai de la box...) : la tentative est finie
      // (reconnexion automatique coupée), inutile d'attendre la fin du délai. Sinon : délai écoulé sans nouvelles.
      uint8_t r = raisonDeco;
      if (r == 0 && now - tEtatWifi < delaiConnexion(reseauCourant)) return;
      if (wifiInteractif || verbose)
        Console.printf("Wi-Fi : échec sur %s (essai %u/2) : %s (code %u)\n", nomAffichable(reseaux[reseauCourant].ssid).c_str(),
                      (unsigned)(essaiCandidat + 1), raisonLongue(r), (unsigned)r);
      else journaliserEchecWifi(r);
      if (essaisWifiRates < 255 && ++essaisWifiRates == WIFI_ECHECS_ECRAN) aRedessiner = true;   // l'écran revient aux mesures
      if (r == WIFI_REASON_802_1X_AUTH_FAILED && estEntreprise(reseauCourant)) refusEntreprise(reseauCourant, now);
      // 1er essai raté : le MÊME réseau est retenté 2 s plus tard. Après un redémarrage de la carte, la box croit
      // encore l'ancienne connexion ouverte et refuse souvent le 1er essai (délai, « occupé »), le 2e passe. C'est
      // ce que faisait à la main « wifi connect » ; avant, la carte attendait 30 s, puis ne refaisait qu'UN essai,
      // refusé à son tour (le pilote ne retente plus seul : reconnexion automatique coupée).
      coupureSure(COUPURE_ECHEC_CONNEXION);
      // (sauf réseau introuvable alors qu'il n'avait pas été vu au scan : essai « à l'aveugle », inutile de doubler)
      if (essaiCandidat == 0 && !(r == WIFI_REASON_NO_AP_FOUND && !apCourant.bssidOk)) {
        etatWifi = WIFI_REESSAI;
        tEtatWifi = now;
        return;
      }
      essaiCandidat = 0;
      if (++idxCandidat < nbCandidats) { lancerConnexion(candidats[idxCandidat].reseau); return; }
      finTentatives(now);
      return;
    }

    case WIFI_REESSAI:
      // (un téléphone en train de se connecter en Bluetooth : on lui laisse la radio quelques secondes)
      if (now - tEtatWifi < WIFI_REESSAI_MS || btOccupe(now)) return;
      essaiCandidat = 1;
      lancerConnexion(candidats[idxCandidat].reseau);
      return;

    case WIFI_CONNECTE:
      if (demandeReconnexion) {   // connecté en apparence, mais plus rien ne passe : on refait la connexion
        demandeReconnexion = false;
        nbCoupuresWifi++;
        diagNoterAction(ACTION_RECONNEXION_SERVEUR, 0);
        Console.println("Wi-Fi connecté mais le serveur ne répond plus : reconnexion...");
        relancerWifi(false);
        return;
      }
      if (WiFi.status() == WL_CONNECTED) return;
      nbCoupuresWifi++;
      diagNoterAction(ACTION_WIFI_PERDU, raisonDeco);
      Console.printf("Wi-Fi perdu (%s) : reconnexion...\n", raisonLongue(raisonDeco));
      // on retente d'abord le même réseau ; s'il ne revient pas, on rescanne
      nbCandidats = 1;
      idxCandidat = 0;
      essaiCandidat = 0;
      candidats[0] = apCourant;           // même point d'accès qu'avant la coupure
      candidats[0].reseau = reseauCourant;
      lancerConnexion(reseauCourant);
      rescannerApresEchec = true;
      return;

    case WIFI_PAUSE:
      if (now - tEtatWifi < pauseWifiMs() || btOccupe(now)) return;
      if (pauseWifiMs() < WIFI_PAUSE_MAX_MS) nbPausesWifi++;   // la prochaine pause sera plus longue
      lancerScan();
      return;
  }
#endif
}

// Toutes les 15 s : un réseau connu VISIBLE depuis 1 h sans que la connexion réussisse = la pile Wi-Fi est sans doute
// bloquée : dernier recours, on redémarre la carte. Si aucun réseau connu n'est visible (borne éteinte la nuit, carte
// déplacée), redémarrer ne servirait à rien : avant, la carte redémarrait alors toutes les heures toute la nuit.
// (le compte part du moment où le réseau réapparaît : la carte a le temps de s'y connecter normalement)
void surveillerWifiLongue(unsigned long now) {
#if WIFI_ACTIVE
  if (nbReseaux == 0 || etatWifi == WIFI_CONNECTE) return;
  bool bloque = tVisibleDepuis != 0 && now - tVisibleDepuis > WIFI_REBOOT_MS;
  // mot de passe / identifiant refusé : un redémarrage ne le corrigerait pas non plus
  uint8_t r = raisonDeco;
  bool refusIdentifiants = (r == WIFI_REASON_AUTH_FAIL || r == WIFI_REASON_802_1X_AUTH_FAILED ||
                            r == WIFI_REASON_4WAY_HANDSHAKE_TIMEOUT);
  if (bloque && !refusIdentifiants) {
    Console.println("Wi-Fi visible mais connexion impossible depuis 1 h : redémarrage de la carte.");
    delay(100);
    ESP.restart();
  }
#endif
}

// Une mémoire qui fond en continu (fuite) finit par planter : mieux vaut redémarrer
// Dernier recours : Wi-Fi « connecté » depuis 6 h sans AUCUNE réponse du serveur alors que la carte essaie d'envoyer
// (même après les reconnexions) : on redémarre. Les mesures en attente sont en flash, l'heure survit au redémarrage.
void surveillerEnvois(unsigned long now) {
#if WIFI_ACTIVE && !MODE_DEMO
  if (etatWifi != WIFI_CONNECTE || !dejaPoste || !cleOK()) return;
  if (now - tDerniereReponse > SANS_REPONSE_REBOOT_MS && now - tDernierPush < 600000UL) {
    Console.println("Aucune réponse du serveur depuis 6 h malgré le Wi-Fi : redémarrage de la carte.");
    delay(100);
    ESP.restart();
  }
#endif
}

// Cause du dernier redémarrage, en clair (numéros d'esp_reset_reason, ESP-IDF 4.4)
const char* texteCauseRedemarrage(esp_reset_reason_t r) {
  switch (r) {
    case ESP_RST_POWERON:   return "mise sous tension";
    case ESP_RST_EXT:       return "bouton reset";
    case ESP_RST_SW:        return "redémarrage voulu par le programme";
    case ESP_RST_PANIC:     return "plantage";
    case ESP_RST_INT_WDT:   return "programme bloqué (chien de garde des interruptions)";
    case ESP_RST_TASK_WDT:  return "programme bloqué (chien de garde des tâches)";
    case ESP_RST_WDT:       return "blocage grave (chien de garde matériel)";
    case ESP_RST_DEEPSLEEP: return "réveil de veille profonde";
    case ESP_RST_BROWNOUT:  return "baisse de tension";
    case ESP_RST_SDIO:      return "SDIO (jamais sur cette carte)";
    default:                return "inconnue";
  }
}

// ---------- Trace du dernier plantage ----------
// Au plantage (redémarrage « cause 4 »), ESP-IDF n'écrit son rapport (« Guru Meditation Error », adresses des appels)
// que sur le câble USB : rien n'était gardé. Le gestionnaire de plantage est donc encadré (option d'édition de liens
// --wrap de platformio.ini) : avant de laisser ESP-IDF faire son travail, on note dans la mémoire RTC (elle survit au
// redémarrage) la tâche, l'adresse du plantage et la pile des appels. Au démarrage suivant, la trace est écrite dans
// la console (USB, Bluetooth, journal à distance) et reste visible dans « status ». Elle sert à trouver la ligne fautive :
//   xtensa-esp32-elf-addr2line -pfiaC -e .pio/build/esp32dev/firmware.elf <adresses>   (avec CE firmware.elf-là)
// Le code ci-dessous tourne en plein plantage : il est en IRAM (cache flash possiblement coupé), n'appelle rien de
// compliqué et ne touche qu'à la mémoire RTC. Si le lien --wrap n'existe pas dans cette version d'ESP-IDF, il n'est
// simplement jamais appelé (références « weak ») : la carte fonctionne comme avant.
static const uint32_t MARQUE_TRACE_PLANTAGE = 0x504C4E54UL;   // « PLNT »
static const uint8_t  TRACE_NB_APPELS = 16;
struct TracePlantage {
  uint32_t marque, pc, ra, sp, exccause, excvaddr, coeur, secondes, somme;
  uint8_t nbAppels;
  char tache[16];
  uint32_t appels[TRACE_NB_APPELS];
};
static RTC_NOINIT_ATTR TracePlantage tracePlantage;

// Dernière heure connue, gardée en mémoire RTC (aucune écriture en flash). Après un plantage l'horloge repart de zéro
// (elle ne revient qu'avec la réponse d'AirCarto) : la date du plantage se déduit de ce repère et de la durée de
// fonctionnement notée dans la trace. Perdu à une coupure de courant (alors il n'y a pas de plantage à dater).
static const uint32_t MARQUE_HEURE_RTC = 0x48455552UL;   // « HEUR »
struct HeureRtc { uint32_t marque, epoch, secondes, somme; };
static RTC_NOINIT_ATTR HeureRtc heureRtc;
static uint32_t sommeHeureRtc(const HeureRtc& h) { return h.epoch ^ (h.secondes * 2654435761UL) ^ 0x7E4D1A55UL; }
// Date du plantage de ce démarrage (texte). Vide : le dernier démarrage n'a pas suivi un plantage.
static char datePlantageTexte[112] = "";
// Plantage dont la date n'a pas pu être déduite du repère (horloge pas encore réglée avant le plantage) : elle est
// calculée dès que l'horloge est réglée (heure du redémarrage = heure actuelle moins la durée de fonctionnement).
static bool datePlantageEnAttente = false;
static int32_t numeroPlantageEnAttente = -1;   // numéro (n) de l'entrée de l'historique à compléter
static void historiquePlantagesDater(int32_t numero, const char* date);   // plus bas

const char* datePlantageActuelle() { return datePlantageTexte; }

// Date « jj/mm/aaaa hh:mm:ss » (France) d'un instant
static void texteEpochFrance(char* sortie, size_t taille, int64_t epoch) {
  setenv("TZ", TZ_FRANCE, 1);
  tzset();
  time_t t = (time_t)epoch;
  struct tm lt;
  localtime_r(&t, &lt);
  snprintf(sortie, taille, "%02d/%02d/%04d %02d:%02d:%02d", lt.tm_mday, lt.tm_mon + 1, lt.tm_year + 1900, lt.tm_hour, lt.tm_min, lt.tm_sec);
}

// Appelée toutes les 15 s depuis loop() : un simple repère (heure réelle, durée de fonctionnement)
void memoriserHeureRtc() {
  if (!heureValide()) return;
  const uint32_t secondes = (uint32_t)(esp_timer_get_time() / 1000000LL);
  if (datePlantageEnAttente) {
    // L'horloge vient d'être réglée : le plantage a eu lieu juste avant ce démarrage (quelques secondes avant)
    datePlantageEnAttente = false;
    char d[24];
    texteEpochFrance(d, sizeof(d), (int64_t)time(nullptr) - (int64_t)secondes);
    snprintf(datePlantageTexte, sizeof(datePlantageTexte), "vers le %s (heure du redémarrage : l'horloge n'était pas réglée avant le plantage)", d);
    historiquePlantagesDater(numeroPlantageEnAttente, datePlantageTexte);
    diagMajDate(datePlantageTexte);
    Console.printf("Plantage précédent daté après coup : %s\n", datePlantageTexte);
  }
  HeureRtc h;
  h.marque = MARQUE_HEURE_RTC;
  h.epoch = (uint32_t)time(nullptr);
  h.secondes = secondes;
  h.somme = sommeHeureRtc(h);
  heureRtc = h;
}
String textePlantageDernier = "";   // la trace lue au démarrage (commande status)

static uint32_t IRAM_ATTR sommeTrace(const TracePlantage* t) {
  const uint32_t* w = (const uint32_t*)t;
  uint32_t x = 0x5A17C0DEUL;
  for (size_t i = 0; i < offsetof(TracePlantage, somme) / 4; i++) x = (x << 5) ^ (x >> 27) ^ w[i];
  return x;
}

// frame : cadre d'exception Xtensa (XtExcFrame) : mots 1 = pc, 3 = a0 (retour), 4 = a1 (pile), 20 = exccause, 21 = excvaddr
static void IRAM_ATTR noterPlantage(void* frame) {
  if (frame == nullptr) return;
  const uint32_t* f = (const uint32_t*)frame;
  TracePlantage* t = &tracePlantage;
  t->pc = f[1]; t->ra = f[3]; t->sp = f[4]; t->exccause = f[20]; t->excvaddr = f[21];
  t->coeur = (uint32_t)xPortGetCoreID();
  t->secondes = (uint32_t)(esp_timer_get_time() / 1000000LL);
  const char* nom = pcTaskGetTaskName(nullptr);
  uint8_t i = 0;
  if (nom != nullptr) for (; i < sizeof(t->tache) - 1 && nom[i]; i++) t->tache[i] = nom[i];
  t->tache[i] = 0;
  // pile des appels (fenêtres de registres Xtensa : retour à -16(sp), pile de l'appelant à -12(sp)), comme esp_backtrace
  uint32_t suivant = t->ra, sp = t->sp;
  uint8_t n = 0;
  t->appels[n++] = t->pc;
  while (n < TRACE_NB_APPELS) {
    uint32_t pc = (suivant & 0x3FFFFFFFUL) | 0x40000000UL;
    // hors du programme (ROM, IRAM, puis flash jusqu'à 0x40400000 : l'ancienne limite à 0x40100000 coupait la pile des
    // appels dès le premier appel situé dans la flash au-delà du 1er Mo, là où se trouvent lwIP et notre programme)
    if (pc < 0x40000000UL || pc >= 0x40400000UL) break;
    t->appels[n++] = pc;
    // pile hors de la mémoire de données (même contrôle qu'esp_backtrace : une lecture ailleurs referait un plantage)
    if (sp < 0x3FFAE010UL || sp > 0x3FFFFFF0UL || (sp & 0xF)) break;
    uint32_t sp2 = *(volatile uint32_t*)(sp - 12);
    suivant = *(volatile uint32_t*)(sp - 16);
    if (sp2 <= sp) break;                                                    // la pile doit monter
    sp = sp2;
  }
  t->nbAppels = n;
  t->marque = MARQUE_TRACE_PLANTAGE;
  t->somme = sommeTrace(t);
}

extern "C" {
void __real_panicHandler(void*) __attribute__((weak));
void __real_xt_unhandled_exception(void*) __attribute__((weak));
// Un plantage pendant la capture elle-même (ou les deux cœurs à la fois) ne refait pas la capture : ESP-IDF prend la
// main tout de suite (rapport sur le câble, vidage mémoire complet en flash, redémarrage).
static DRAM_ATTR volatile bool captureEnCours = false;
void IRAM_ATTR __wrap_panicHandler(void* frame) {
  if (!captureEnCours) { captureEnCours = true; noterPlantage(frame); diagIramPanique(frame); }
  if (__real_panicHandler) __real_panicHandler(frame);
  for (;;) {}
}
void IRAM_ATTR __wrap_xt_unhandled_exception(void* frame) {
  if (!captureEnCours) { captureEnCours = true; noterPlantage(frame); diagIramPanique(frame); }
  if (__real_xt_unhandled_exception) __real_xt_unhandled_exception(frame);
  for (;;) {}
}
}

static const char* texteExceptionXtensa(uint32_t c) {
  switch (c) {
    case 0:  return "instruction illégale (souvent : arrêt volontaire, abort/assert)";
    case 2:  return "erreur d'accès à la mémoire d'instructions";
    case 3:  return "erreur de mémoire d'instructions";
    case 6:  return "division par zéro";
    case 9:  return "accès mal aligné";
    case 28: return "lecture à une adresse interdite (pointeur nul ou libéré ?)";
    case 29: return "écriture à une adresse interdite (pointeur nul ou libéré ?)";
    case 4:  return "appel système inattendu";
    default: return "autre exception";
  }
}

// Au démarrage : la trace n'est lue que si ce démarrage suit bien un plantage (ou un chien de garde), puis effacée.
// ---------- Historique des plantages (mémoire permanente) ----------
// La trace du dernier plantage (mémoire RTC) est perdue au plantage suivant, ou à une coupure de courant. Chaque
// plantage est donc aussi recopié dans la mémoire permanente (NVS), dans un tampon circulaire des HIST_PLANTAGES_MAX
// derniers : il survit aux redémarrages et aux mises à jour. Lecture : « plantages » (câble USB / Bluetooth) ou « status ».
static const uint8_t HIST_PLANTAGES_MAX = 6;
static const size_t  HIST_PLANTAGE_TAILLE = 380;
// Ajoute un plantage : « date » (texte) et « texte » (le reste) sont gardés séparément (clés « d.. » et « e.. »), pour
// pouvoir compléter la date plus tard si l'horloge n'était pas encore réglée. Renvoie le numéro de l'entrée (n).
static int32_t historiquePlantagesAjouter(const char* date, const char* texte) {
  Preferences h;
  if (!h.begin("plantages", false)) return -1;
  uint32_t n = h.getUInt("n", 0);
  char cle[4], ligne[HIST_PLANTAGE_TAILLE];
  snprintf(cle, sizeof(cle), "e%u", (unsigned)(n % HIST_PLANTAGES_MAX));
  snprintf(ligne, sizeof(ligne), "version %lu au redémarrage | %s", (unsigned long)FW_VERSION, texte);
  h.putString(cle, ligne);
  snprintf(cle, sizeof(cle), "d%u", (unsigned)(n % HIST_PLANTAGES_MAX));
  h.putString(cle, date);
  h.putUInt("n", n + 1);
  h.end();
  return (int32_t)n;
}
// Complète la date de l'entrée « numero » (numérotée depuis 0) si elle est toujours la même
static void historiquePlantagesDater(int32_t numero, const char* date) {
  if (numero < 0) return;
  Preferences h;
  if (!h.begin("plantages", false)) return;
  char cle[4];
  snprintf(cle, sizeof(cle), "d%u", (unsigned)((uint32_t)numero % HIST_PLANTAGES_MAX));
  if (h.getUInt("n", 0) > (uint32_t)numero && (h.getUInt("n", 0) - (uint32_t)numero) <= HIST_PLANTAGES_MAX) h.putString(cle, date);
  h.end();
}
// Affiche les plus récents d'abord (au plus « combien »)
static void historiquePlantagesAfficher(uint8_t combien) {
  Preferences h;
  // En lecture seule, ouvrir un espace qui n'existe pas encore (aucun plantage depuis la mise à jour) échoue : ce n'est
  // pas une erreur, il n'y a simplement rien à lire.
  if (!h.begin("plantages", true)) { Console.println("historique des plantages : aucun"); return; }
  uint32_t n = h.getUInt("n", 0);
  if (n == 0) { h.end(); Console.println("historique des plantages : aucun"); return; }
  uint8_t vus = 0;
  Console.printf("historique des plantages : %lu au total (les %u derniers, du plus récent au plus ancien)\n", (unsigned long)n,
                 (unsigned)min<uint32_t>(n, min<uint32_t>(combien, HIST_PLANTAGES_MAX)));
  for (uint32_t k = n; k > 0 && vus < combien && vus < HIST_PLANTAGES_MAX; k--, vus++) {
    char cle[4];
    snprintf(cle, sizeof(cle), "e%u", (unsigned)((k - 1) % HIST_PLANTAGES_MAX));
    String ligne = h.getString(cle, "");
    snprintf(cle, sizeof(cle), "d%u", (unsigned)((k - 1) % HIST_PLANTAGES_MAX));
    String date = h.getString(cle, "");
    if (date.length() > 0)
      Console.printf("  #%lu : DATE %s | %s\n", (unsigned long)k, date.c_str(), ligne.c_str());
    else if (ligne.indexOf("redémarrage | cause") >= 0)   // enregistré avant que les plantages soient datés
      Console.printf("  #%lu : DATE non enregistrée (plantage antérieur à la mise à jour qui date les plantages) | %s\n", (unsigned long)k, ligne.c_str());
    else
      Console.printf("  #%lu : %s\n", (unsigned long)k, ligne.c_str());
  }
  h.end();
}
static void historiquePlantagesEffacer() {
  Preferences h;
  if (h.begin("plantages", false)) { h.clear(); h.end(); }
  Console.println("historique des plantages effacé.");
}

// Date et heure (France) du plantage. secondesPlantage : durée de fonctionnement au moment du plantage (0 si inconnue :
// on donne alors la dernière heure connue, signalée comme estimation). Renvoie l'instant calculé (0 si inconnu).
static int64_t texteDatePlantage(char* sortie, size_t taille, const HeureRtc& h, bool repereValide, uint32_t secondesPlantage) {
  if (!repereValide) { snprintf(sortie, taille, "date en attente (horloge pas encore réglée depuis le redémarrage)"); return 0; }
  int64_t epoch = h.epoch;
  bool exacte = false;
  if (secondesPlantage >= h.secondes) { epoch += (int64_t)(secondesPlantage - h.secondes); exacte = true; }
  char d[24];
  texteEpochFrance(d, sizeof(d), epoch);
  snprintf(sortie, taille, "%s%s", exacte ? "le " : "vers le ", d);
  if (!exacte) { size_t l = strlen(sortie); snprintf(sortie + l, taille - l, " (estimation : dernière heure connue)"); }
  return epoch;
}

// ---------- Horloge reprise au redémarrage ----------
// Après un redémarrage logiciel (commande, mise à jour, plantage, chien de garde), ESP-IDF ne remet PAS l'horloge à
// zéro : il la recalcule à partir de deux registres RTC (heure du démarrage) et d'un compteur gardé en mémoire RTC
// « non initialisée » (s_esp_rtc_time_us, s_rtc_last_ticks, sans somme de contrôle dans ESP-IDF 4.4). Ce compteur n'a
// pas d'adresse fixe : elle dépend des autres variables RTC du programme. Une mise à jour qui en ajoute ou en retire
// (journal des plantages, repère d'heure…) le déplace : le nouveau programme lit alors à sa place des octets que
// l'ancien utilisait pour autre chose, et l'horloge repart avec un décalage quelconque (2 ans d'avance vus le
// 12/12/2026, corrigés 15 s plus tard par le relais). Entre-temps, heureValide() croyait cette heure : mesures,
// repère RTC et date d'un plantage pouvaient en hériter.
// Contrôle au démarrage : l'heure reprise n'est gardée que si elle suit le repère RTC du démarrage précédent (somme de
// contrôle correcte, écrit toutes les 15 s) à une marge près. Sinon elle est effacée (horloge à zéro, heureValide()
// faux) : elle revient quelques secondes plus tard par AirCarto ou le relais (reglerHeureDepuisServeur), et les
// mesures prises entre-temps sont datées par la durée de fonctionnement, comme après une coupure de courant.
static const int64_t HORLOGE_RECUL_MAX_S = 120;     // dérive de l'horloge RTC (oscillateur interne ±5 %) et arrondis
static const int64_t HORLOGE_AVANCE_MAX_S = 3600;   // dernier repère → redémarrage : loop() bloquée (mise à jour ~1-2 min), chien de garde
static void verifierHorlogeReprise(const HeureRtc& h, bool repereValide) {
  const int64_t maintenant = (int64_t)time(nullptr);
  if (maintenant <= 1700000000LL) return;   // horloge pas réglée (mise sous tension) : rien à contrôler
  const int64_t depuisDemarrage = esp_timer_get_time() / 1000000LL;
  const int64_t auDemarrage = maintenant - depuisDemarrage;   // heure indiquée pour ce démarrage
  int64_t ref = secondesCompilation();
  if (ref < 1700000000LL) ref = 1700000000LL;
  const char* raison = nullptr;
  if (maintenant < ref || maintenant > 4102444800LL)
    raison = "hors bornes (avant la compilation ou après 2100)";
  else if (!repereValide)
    raison = "aucun repère valable du démarrage précédent (mise à jour qui a déplacé la mémoire RTC ?)";
  else if (auDemarrage < (int64_t)h.epoch - HORLOGE_RECUL_MAX_S)
    raison = "en retard sur le repère du démarrage précédent";
  else if (auDemarrage > (int64_t)h.epoch + HORLOGE_AVANCE_MAX_S)
    raison = "en avance sur le repère du démarrage précédent";
  if (raison == nullptr) { sourceHeure = HEURE_REPRISE; return; }   // horloge cohérente : gardée (heure disponible dès le démarrage)
  char d[24];
  texteEpochFrance(d, sizeof(d), maintenant);
  struct timeval tv;
  tv.tv_sec = 0;
  tv.tv_usec = 0;
  settimeofday(&tv, nullptr);
  if (repereValide) {
    char r[24];
    texteEpochFrance(r, sizeof(r), (int64_t)h.epoch);
    int64_t ecart = auDemarrage - (int64_t)h.epoch;
    ecart = constrain(ecart, (int64_t)-2000000000LL, (int64_t)2000000000LL);   // %ld (32 bits) : valeur bornée
    Console.printf("Horloge reprise au redémarrage ignorée (%s, %s ; dernier repère %s, écart %ld s) : réglage attendu d'AirCarto ou du relais.\n",
                   d, raison, r, (long)ecart);
  } else {
    Console.printf("Horloge reprise au redémarrage ignorée (%s, %s) : réglage attendu d'AirCarto ou du relais.\n", d, raison);
  }
}

void lireTracePlantage() {
  const esp_reset_reason_t r = esp_reset_reason();
  const bool plantage = (r == ESP_RST_PANIC || r == ESP_RST_INT_WDT || r == ESP_RST_TASK_WDT || r == ESP_RST_WDT);
  TracePlantage t = tracePlantage;
  tracePlantage.marque = 0;
  const HeureRtc h = heureRtc;
  heureRtc.marque = 0;   // repère de l'ancien démarrage : plus valable (la durée de fonctionnement repart de zéro)
  const bool repereValide = (h.marque == MARQUE_HEURE_RTC && h.somme == sommeHeureRtc(h));
  // Avant toute utilisation de l'heure (dates, mesures, repère) : l'horloge reprise par ESP-IDF est-elle crédible ?
  verifierHorlogeReprise(h, repereValide);
  textePlantageDernier = "";
  datePlantageTexte[0] = 0;
  datePlantageEnAttente = false;
  if (!plantage) return;
  const bool traceValide = !(t.marque != MARQUE_TRACE_PLANTAGE || t.somme != sommeTrace(&t) || t.nbAppels > TRACE_NB_APPELS);
  char date[112];
  // sans trace : seule la dernière heure connue
  const int64_t epochPlantage = texteDatePlantage(date, sizeof(date), h, repereValide, traceValide ? t.secondes : 0);
  strlcpy(datePlantageTexte, date, sizeof(datePlantageTexte));
  datePlantageEnAttente = (epochPlantage == 0);
  if (epochPlantage != 0) {
    // Le repère est conservé pour le démarrage qui vient (plantages en série avant que l'horloge soit réglée) : l'heure du
    // plantage, rapportée à la durée de fonctionnement actuelle (quasi nulle)
    HeureRtc n;
    n.marque = MARQUE_HEURE_RTC;
    n.epoch = (uint32_t)epochPlantage;
    n.secondes = (uint32_t)(esp_timer_get_time() / 1000000LL);
    n.somme = sommeHeureRtc(n);
    heureRtc = n;
  }
  if (!traceValide) {
    textePlantageDernier = "plantage sans trace (il a eu lieu trop tôt, ou la mémoire n'a pas été conservée)";
    Console.printf("Plantage précédent : %s | %s.\n", date, textePlantageDernier.c_str());
    {
      char c[HIST_PLANTAGE_TAILLE - 40];
      snprintf(c, sizeof(c), "cause %d (%s) : %s", (int)r, texteCauseRedemarrage(r), textePlantageDernier.c_str());
      numeroPlantageEnAttente = historiquePlantagesAjouter(date, c);
    }
    return;
  }
  char appels[TRACE_NB_APPELS * 11 + 1] = "";
  size_t l = 0;
  for (uint8_t i = 0; i < t.nbAppels && l + 11 < sizeof(appels); i++) l += snprintf(appels + l, sizeof(appels) - l, "0x%08lx ", (unsigned long)t.appels[i]);
  char texte[400];
  snprintf(texte, sizeof(texte), "tâche « %s » (cœur %lu), %lu s après le démarrage | exception %lu : %s | adresse visée 0x%08lx | pc 0x%08lx | appels : %s",
           t.tache, (unsigned long)t.coeur, (unsigned long)t.secondes, (unsigned long)t.exccause, texteExceptionXtensa(t.exccause),
           (unsigned long)t.excvaddr, (unsigned long)t.pc, appels);
  textePlantageDernier = texte;
  Console.printf("Plantage précédent : %s | %s\n", date, texte);
  {
    char c[HIST_PLANTAGE_TAILLE - 40];
    snprintf(c, sizeof(c), "cause %d (%s) : %s", (int)r, texteCauseRedemarrage(r), texte);
    numeroPlantageEnAttente = historiquePlantagesAjouter(date, c);
  }
  Console.println("  Pour trouver la ligne : xtensa-esp32-elf-addr2line -pfiaC -e .pio/build/esp32dev/firmware.elf <adresses ci-dessus> (avec le firmware.elf de CETTE version)");
}

// Pendant une connexion HTTPS (AirCarto, relais, mise à jour), mbedTLS occupe ~47 Ko : il ne reste qu'environ 17 Ko
// libres et un plus grand bloc d'environ 12 Ko (« diag tls »). Ce n'est ni une fuite ni un morcellement : la mémoire
// revient à la fermeture. On ne juge donc la mémoire que hors connexion (verrou mutexTls libre), et seulement après
// 3 constats de suite (45 s), pour ne pas redémarrer sur un creux passager.
void verifierMemoire() {
  static uint8_t constats = 0;
  // Plus aucune connexion HTTPS possible depuis 10 min (voir tBlocageTls) : redémarrage propre, par la tâche d'envoi.
  static unsigned long tDemandeRedemarrage = 0;
  if (!reseauOK()) tBlocageTls = 0;   // sans réseau, personne n'essaie : le compte repart au retour du réseau
  const unsigned long tb = tBlocageTls;
  if (!demandeRedemarrageMemoire && tb != 0 && millis() - tb >= TLS_BLOQUE_REBOOT_MS && millis() >= TLS_BLOQUE_UPTIME_MIN_MS) {
    const uint32_t l = heap_caps_get_free_size(MALLOC_CAP_8BIT | MALLOC_CAP_INTERNAL);
    const uint32_t b = heap_caps_get_largest_free_block(MALLOC_CAP_8BIT | MALLOC_CAP_INTERNAL);
    const uint32_t minutes = (millis() - tb) / 60000UL;
    Console.printf("Mémoire : aucune connexion HTTPS possible depuis %lu min (libre %u, plus grand bloc %u octets, réserve %u/%u) : "
                   "redémarrage de récupération, les mesures en attente restent en flash.\n",
                   (unsigned long)minutes, (unsigned)l, (unsigned)b, (unsigned)tamponsTlsLibres(), (unsigned)nbTamponsTls);
    rebootMemoire[0] = MARQUE_REBOOT_MEMOIRE; rebootMemoire[1] = l; rebootMemoire[2] = b; rebootMemoire[3] = minutes;
    tDemandeRedemarrage = millis() | 1UL;
    demandeRedemarrageMemoire = true;   // la tâche d'envoi range la RAM en flash puis redémarre
  }
  if (demandeRedemarrageMemoire && tDemandeRedemarrage != 0 && millis() - tDemandeRedemarrage > 30000UL) {
    delay(100);         // la tâche d'envoi ne s'en est pas chargée en 30 s : redémarrage quand même
    ESP.restart();
  }
  if (mutexTls && xSemaphoreTake(mutexTls, 0) != pdTRUE) return;   // connexion HTTPS en cours : on ne juge pas
  // La réserve HTTPS (libre hors connexion) compte comme mémoire disponible ; avec elle, la mémoire générale n'a
  // plus besoin de blocs de 17 Ko : le seuil de morcellement descend à BLOC_MIN_RESERVE_OCTETS.
  uint32_t bloc = ESP.getMaxAllocHeap(), libre = ESP.getFreeHeap() + octetsReserveLibres();
  if (mutexTls) xSemaphoreGive(mutexTls);
  uint32_t blocMin = reserveTlsComplete() ? BLOC_MIN_RESERVE_OCTETS : BLOC_MIN_OCTETS;
  if (bloc >= blocMin && libre >= HEAP_MIN_OCTETS) { constats = 0; return; }
  if (++constats < 3) return;
  if (bloc < blocMin)
    Console.printf("Mémoire morcelée (plus grand bloc libre : %u octets) : redémarrage.\n", (unsigned)bloc);
  else
    Console.printf("Mémoire libre trop basse (%u octets) : redémarrage.\n", (unsigned)libre);
  delay(100);
  ESP.restart();
}

// =====================================================================
// CAPTEURS
// =====================================================================
// Met à jour une Mesure après une tentative de lecture.
// Lecture réussie : filtre médian sur les 3 dernières valeurs (écarte une valeur aberrante isolée).
// Lecture ratée : la valeur n'est plus considérée à jour, et après ECHECS_AVANT_PANNE échecs de suite (~10 s)
// le capteur passe en erreur.
void majMesure(Mesure &m, bool lectureOk, float valeur) {
  if (lectureOk) {
    // filtre médian sur les 3 dernières lectures brutes
    m.h[0] = m.h[1]; m.h[1] = m.h[2]; m.h[2] = valeur;
    if (m.nh < 3) m.nh++;
    m.valeur = (m.nh >= 3) ? mediane3(m.h[0], m.h[1], m.h[2]) : valeur;
    m.etat = CAPTEUR_OK;
    m.echecs = 0;
    m.aJour = true;
  } else {
    m.aJour = false;  // l'ancienne valeur ne sera plus envoyée
    if (m.echecs < 255) m.echecs++;
    if (m.echecs >= ECHECS_AVANT_PANNE) m.etat = CAPTEUR_ERREUR;  // tolère quelques échecs isolés
  }
}

// Impose un état au capteur (préchauffage / OK / erreur) et remet son filtre à zéro.
void forcerEtat(Mesure &m, EtatCapteur etat) {
  m.etat = etat;
  m.echecs = 0;
  m.nh = 0;
  m.aJour = (etat == CAPTEUR_OK);
  if (etat != CAPTEUR_OK) m.affInit = false;  // à la reprise, l'affichage repart de la vraie valeur
}

// Une valeur PM = 2 registres de 16 bits (poids faible d'abord), en millièmes de ug/m3.
// i = position de la valeur dans la réponse (0 pour le 1er couple de registres, 1 pour le 2e...).
uint32_t mot32Reponse(uint8_t i) {
  return ((uint32_t)nextpm.getResponseBuffer(2 * i + 1) << 16) | nextpm.getResponseBuffer(2 * i);
}
float pmDepuisReponse(uint8_t i) {
  return mot32Reponse(i) / 1000.0f;
}

// Renvoie -1 si le capteur n'a pas répondu.
float lirePM(uint16_t reg) {
  if (nextpm.readHoldingRegisters(reg, 2) != nextpm.ku8MBSuccess) return -1;
  return pmDepuisReponse(0);
}

// PM1, PM2.5, PM10 se suivent (6 registres) : une seule requête Modbus au lieu de trois.
// Si le capteur refuse la lecture groupée, on revient définitivement à la lecture une par une.
bool lectureGroupeePM = true;
bool lireTroisPM(float &pm1, float &pm25, float &pm10) {
  if (lectureGroupeePM) {
    if (nextpm.readHoldingRegisters(REG_PM1, 6) == nextpm.ku8MBSuccess) {
      pm1 = pmDepuisReponse(0); pm25 = pmDepuisReponse(1); pm10 = pmDepuisReponse(2);
      return true;
    }
    lectureGroupeePM = false;
    LOG("NextPM : lecture groupée refusée, lecture registre par registre.\n");
  }
  pm1 = lirePM(REG_PM1); pm25 = lirePM(REG_PM25); pm10 = lirePM(REG_PM10);
  return pm1 >= 0 && pm25 >= 0 && pm10 >= 0;
}

// Lit le NextPM (particules fines) en Modbus : d'abord son état, puis PM1 / PM2.5 / PM10,
// puis la température et l'humidité internes.
void lireNextPM() {
  // 1) l'état d'abord : dit si le capteur répond et si la mesure est fiable
  uint8_t result = nextpm.readHoldingRegisters(REG_STATUS, 1);
  if (result != nextpm.ku8MBSuccess) {
    LOG("NextPM : pas de réponse (erreur Modbus 0x%02X) : broches ? parité 8E1 ?\n", result);
    majMesure(mPM1, false, 0); majMesure(mPM25, false, 0); majMesure(mPM10, false, 0);
    if (mPM25.etat == CAPTEUR_ERREUR) { tempPM = NAN; humPM = NAN; }   // plus de vieilles valeurs envoyées en boucle
    return;
  }
  statutPM = nextpm.getResponseBuffer(0) & 0xFF;

  if (statutPM != 0) {
    LOG("NextPM état %d :", statutPM);
    for (int bit = 0; bit < 8; bit++) {
      if (statutPM & (1 << bit)) LOG(" [%s]", STATUS_BITS[bit]);
    }
    LOG("\n");
  }

  // 2) mesure inutilisable : on ne lit pas les PM
  if (statutPM & STATUS_CRITICAL) {
    EtatCapteur e = (statutPM & STATUS_DEMARRAGE) ? CAPTEUR_CHAUFFE : CAPTEUR_ERREUR;
    forcerEtat(mPM1, e); forcerEtat(mPM25, e); forcerEtat(mPM10, e);
    return;
  }

  // 3) particules, puis température / humidité internes
  float pm1 = -1, pm25 = -1, pm10 = -1;
  bool ok = lireTroisPM(pm1, pm25, pm10);
  majMesure(mPM1, ok, pm1); majMesure(mPM25, ok, pm25); majMesure(mPM10, ok, pm10);

  // humidité (0x6A) et température (0x6B) se suivent : une seule requête
  if (nextpm.readHoldingRegisters(REG_HUM, 2) == nextpm.ku8MBSuccess) {
    humPM  = nextpm.getResponseBuffer(0) / 100.0f;
    tempPM = (int16_t)nextpm.getResponseBuffer(1) / 100.0f;  // peut être négative
  } else {
    if (nextpm.readHoldingRegisters(REG_TEMP, 1) == nextpm.ku8MBSuccess)
      tempPM = (int16_t)nextpm.getResponseBuffer(0) / 100.0f;
    if (nextpm.readHoldingRegisters(REG_HUM, 1) == nextpm.ku8MBSuccess)
      humPM = nextpm.getResponseBuffer(0) / 100.0f;
  }
}

// Version du registre 0x01 -> nombre lisible : le guide écrit les versions en chiffres hexadécimaux (0x1047 = version
// 1047). Une valeur sous 0x1000 est gardée telle quelle (au cas où un micrologiciel l'écrirait en décimal).
uint16_t versionLisible(uint16_t v) {
  if (v < 0x1000) return v;
  return (uint16_t)(((v >> 12) & 0xF) * 1000 + ((v >> 8) & 0xF) * 100 + ((v >> 4) & 0xF) * 10 + (v & 0xF));
}

// Classes de taille du NextPM, publiées une fois par minute pour la mesure suivante. D'abord la version du micrologiciel
// (une fois) : avant 1045, pas de classes, on ne les lit jamais. 1047 ou plus : moyenne sur 60 s, une lecture par
// minute. 1045 et 1046 : moyenne sur 10 s seulement, lue toutes les 10 s et moyennée ici sur 6 lectures (1 min).
// Lecture des 10 registres en une requête ; refusée, classe par classe (comme pour les PM). Appelée par lireCapteurs
// quand le NextPM donne des mesures valables.
void lireClassesNextPM(unsigned long now) {
  static unsigned long tEssai = 0;
  static bool dejaEssaye = false;
  static uint8_t echecs = 0;
  static bool groupee = true;
  static uint64_t somme[5] = {0, 0, 0, 0, 0};   // lectures sur 10 s en cours de moyenne (1045 et 1046)
  static uint8_t nSomme = 0;
  if (etatClasses != CLASSES_INCONNU && etatClasses != CLASSES_ACTIVES) return;
  const bool dixSecondes = versionNextPM != 0 && versionNextPM < NEXTPM_VERSION_CLASSES_60S;
  if (dejaEssaye && now - tEssai < (dixSecondes ? 10000UL : PERIODE_CLASSES_MS)) return;
  dejaEssaye = true;
  tEssai = now;
  if (versionNextPM == 0) {
    if (nextpm.readHoldingRegisters(REG_VERSION, 1) != nextpm.ku8MBSuccess || nextpm.getResponseBuffer(0) == 0) {
      if (++echecs >= ECHECS_CLASSES_MAX) {
        etatClasses = CLASSES_VERSION;
        Console.println("NextPM : version du micrologiciel illisible : classes de taille non envoyées.");
      }
      return;
    }
    echecs = 0;
    versionNextPMBrute = nextpm.getResponseBuffer(0);
    versionNextPM = versionLisible(versionNextPMBrute);
    if (versionNextPM < NEXTPM_VERSION_CLASSES) {
      etatClasses = CLASSES_VERSION;
      Console.printf("NextPM : micrologiciel %u (classes de taille à partir de %u) : classes non envoyées.\n",
                     (unsigned)versionNextPM, (unsigned)NEXTPM_VERSION_CLASSES);
      return;
    }
    Console.printf("NextPM : micrologiciel %u : classes de taille envoyées une fois par minute (%s).\n", (unsigned)versionNextPM,
                   versionNextPM >= NEXTPM_VERSION_CLASSES_60S ? "moyenne du capteur sur 60 s" : "6 lectures de sa moyenne sur 10 s");
    if (versionNextPM < NEXTPM_VERSION_CLASSES_60S) return;   // lectures toutes les 10 s à partir de maintenant
  }
  const uint16_t reg = (versionNextPM >= NEXTPM_VERSION_CLASSES_60S) ? REG_CLASSES : REG_CLASSES_10S;
  uint32_t c[5];
  bool ok = false;
  if (groupee) {
    if (nextpm.readHoldingRegisters(reg, 10) == nextpm.ku8MBSuccess) {
      for (uint8_t i = 0; i < 5; i++) c[i] = mot32Reponse(i);
      ok = true;
    } else {
      groupee = false;
      LOG("NextPM : lecture groupée des classes refusée, lecture classe par classe.\n");
    }
  }
  if (!ok) {
    ok = true;
    for (uint8_t i = 0; i < 5 && ok; i++) {
      if (nextpm.readHoldingRegisters(reg + 2 * i, 2) == nextpm.ku8MBSuccess) c[i] = mot32Reponse(0);
      else ok = false;
    }
  }
  for (uint8_t i = 0; i < 5 && ok; i++) if (c[i] > CLASSE_MAX_PAR_LITRE) ok = false;
  if (!ok) {
    if (++echecs >= ECHECS_CLASSES_MAX) {
      etatClasses = CLASSES_LECTURE;
      Console.printf("NextPM : classes de taille illisibles %u fois de suite : plus lues jusqu'au prochain démarrage.\n",
                     (unsigned)ECHECS_CLASSES_MAX);
    }
    return;
  }
  echecs = 0;
  if (versionNextPM < NEXTPM_VERSION_CLASSES_60S) {   // moyenne sur 10 s : on en fait la moyenne sur 6 lectures (1 min)
    for (uint8_t i = 0; i < 5; i++) somme[i] += c[i];
    if (++nSomme < 6) return;
    for (uint8_t i = 0; i < 5; i++) { c[i] = (uint32_t)((somme[i] + nSomme / 2) / nSomme); somme[i] = 0; }
    nSomme = 0;
  }
  memcpy(classesNextPM, c, sizeof(c));
  classesNouvelles = true;
  tClasses = now | 1UL;
  if (etatClasses == CLASSES_INCONNU) etatClasses = CLASSES_ACTIVES;
}

// Lit le MH-Z19C (CO2 en ppm). Pendant le préchauffage il n'y a pas de valeur fiable : on le signale simplement.
// Le capteur est-il resté alimenté pendant le redémarrage ? (redémarrage logiciel, watchdog, plantage :
// seul l'ESP32 repart, le MH-Z19C est déjà chaud). Dans ce cas, pas de nouveau préchauffage de 3 min.
bool capteursDejaChauds() {
  esp_reset_reason_t r = esp_reset_reason();
  return r == ESP_RST_SW || r == ESP_RST_PANIC || r == ESP_RST_INT_WDT || r == ESP_RST_TASK_WDT || r == ESP_RST_WDT;
}

bool co2HorsPlage = false;        // la dernière lecture écartée l'était pour une valeur impossible
uint32_t nbCO2HorsPlage = 0;      // lectures écartées depuis le démarrage (commande status)
uint32_t nbCO2NonConfirmes = 0;   // lectures > CO2_CONFIRMATION_PPM ignorées faute de confirmation (commande status)

// Lecture au-dessus de CO2_CONFIRMATION_PPM : est-elle confirmée ? On garde les dernières lectures hautes CONSÉCUTIVES ;
// confirmé = CO2_NB_CONFIRMATION lectures de suite au-dessus du seuil, toutes à ± CO2_ECART_CONFIRMATION de leur
// médiane (des valeurs « pareilles »). Une lecture sous le seuil remet la série à zéro.
bool co2HautConfirme(int co2) {
  static int serie[CO2_NB_CONFIRMATION];
  static uint8_t n = 0;
  if (co2 <= CO2_CONFIRMATION_PPM) { n = 0; return true; }   // pas concerné
  if (n == CO2_NB_CONFIRMATION) {                              // série pleine : on décale (la plus ancienne sort)
    for (uint8_t i = 1; i < n; i++) serie[i - 1] = serie[i];
    n--;
  }
  serie[n++] = co2;
  if (n < CO2_NB_CONFIRMATION) return false;
  int tri[CO2_NB_CONFIRMATION];
  memcpy(tri, serie, sizeof(tri));
  for (uint8_t i = 1; i < n; i++)                              // tri par insertion (5 valeurs)
    for (uint8_t j = i; j > 0 && tri[j - 1] > tri[j]; j--) std::swap(tri[j], tri[j - 1]);
  float med = tri[n / 2];
  return (tri[0] >= med * (1.0f - CO2_ECART_CONFIRMATION)) && (tri[n - 1] <= med * (1.0f + CO2_ECART_CONFIRMATION));
}

// Dernier code d'erreur de la bibliothèque MH-Z19 (RESULT_*), affiché dans le journal et par « status ».
uint8_t codeMhz = RESULT_OK;
const char* texteCodeMhz(uint8_t c) {
  switch (c) {
    case RESULT_NULL:    return "aucune trame reçue : fils RX/TX, masse ou alimentation 5 V du capteur";
    case RESULT_TIMEOUT: return "délai dépassé : le capteur n'a pas répondu à temps";
    case RESULT_MATCH:   return "réponse qui ne correspond pas à la demande";
    case RESULT_CRC:     return "trame abîmée (somme de contrôle fausse) : fils trop longs ou parasites";
    case RESULT_FILTER:  return "mesure filtrée par le capteur (en préchauffage)";
    default:             return "valeur valide mais 0 ppm";
  }
}

void lireMHZ() {
#if MHZ_ACTIVE
  // (drapeau : sans lui, millis() qui repasse à 0 au bout de 49 jours relancerait 3 min de "préchauffage")
  static bool chauffeFinie = capteursDejaChauds();
  if (!chauffeFinie) {
    if (millis() < CHAUFFE_MHZ_MS) { forcerEtat(mCO2, CAPTEUR_CHAUFFE); return; }
    chauffeFinie = true;
  }
  int co2 = mhz.getCO2();
  bool repond = (mhz.errorCode == RESULT_OK && co2 > 0);
  codeMhz = (uint8_t)mhz.errorCode;
  if (!repond) LOG("CO2 : le MH-Z19C ne répond pas (code %u : %s)\n", (unsigned)codeMhz, texteCodeMhz(codeMhz));
  bool plausible = repond && co2 >= CO2_MIN_PLAUSIBLE && co2 <= CO2_MAX_PLAUSIBLE;
  if (repond && !plausible) {
    nbCO2HorsPlage++;
    LOG("CO2 = %d ppm : valeur impossible, lecture écartée (capteur à recalibrer ?)\n", co2);
  }
  if (repond) co2HorsPlage = !plausible;
  if (plausible && !co2HautConfirme(co2)) {
    // très élevé mais pas (encore) confirmé : ni affiché, ni moyenné, ni envoyé. Ce n'est pas une panne.
    nbCO2NonConfirmes++;
    mCO2.aJour = false;
    LOG("CO2 = %d ppm : au-dessus de %d ppm, en attente de confirmation\n", co2, CO2_CONFIRMATION_PPM);
    return;
  }
  majMesure(mCO2, plausible, (float)co2);
#else
  forcerEtat(mCO2, CAPTEUR_ERREUR);
#endif
}

// Fausses valeurs : un aller-retour entre le minimum et le maximum en 60 s
void lectureDemo() {
  float phase = (millis() % 60000UL) / 60000.0f;
  float tri = (phase < 0.5f) ? phase * 2.0f : (1.0f - phase) * 2.0f;  // 0 -> 1 -> 0
  mCO2.valeur = 400 + tri * 1800;   // 400 à 2200 ppm
  mPM25.valeur = tri * 90;          // 0 à 90 ug/m3 : parcourt les 6 niveaux ATMO
  mPM1.valeur = mPM25.valeur * 0.6f;
  mPM10.valeur = mPM25.valeur * 1.3f;
  forcerEtat(mCO2, CAPTEUR_OK); forcerEtat(mPM1, CAPTEUR_OK);
  forcerEtat(mPM25, CAPTEUR_OK); forcerEtat(mPM10, CAPTEUR_OK);
}

// Lit les deux capteurs, puis écrit une ligne de journal (visible seulement avec « verbose on »).
// Un capteur en panne n'est relu que toutes les LECTURE_EN_PANNE_MS : chaque lecture ratée bloque jusqu'à la fin
// du délai de réponse, ce qui figerait loop() presque en permanence avec une lecture par seconde.
void lireCapteurs() {
  unsigned long now = millis();
#if MODE_DEMO
  lectureDemo();
#else
  static unsigned long tCO2 = 0, tPM = 0;
  static bool premiere = true;
  if (premiere || mCO2.etat != CAPTEUR_ERREUR || now - tCO2 >= LECTURE_EN_PANNE_MS) { tCO2 = now; lireMHZ(); }
  else mCO2.aJour = false;
  if (premiere || mPM25.etat != CAPTEUR_ERREUR || now - tPM >= LECTURE_EN_PANNE_MS) { tPM = now; lireNextPM(); }
  else { mPM1.aJour = false; mPM25.aJour = false; mPM10.aJour = false; }
  if (mPM25.etat == CAPTEUR_OK && mPM25.aJour) lireClassesNextPM(now);   // une fois par minute
  premiere = false;
#endif
  // journal : une ligne toutes les 10 s (une par seconde rendrait le moniteur illisible)
  static unsigned long tLog = 0;
  if (now - tLog < 10000UL) return;
  tLog = now;
  LOG("CO2=%.0f ppm (etat %d) | PM1=%.1f PM2.5=%.1f PM10=%.1f ug/m3 (etat %d)",
      mCO2.valeur, mCO2.etat, mPM1.valeur, mPM25.valeur, mPM10.valeur, mPM25.etat);
  if (!isnan(tempPM)) LOG(" | T=%.1f C", tempPM);
  if (!isnan(humPM)) LOG(" HR=%.1f %%", humPM);
  LOG("\n");
}

// =====================================================================
// AGRÉGATS, DÉTECTION D'AÉRATION, HISTORIQUE
// =====================================================================
// Ajoute une valeur à l'agrégat : cumule la somme (pour la moyenne), compte les valeurs et retient le maximum (le pic).
void agregatAjouter(Agregat &a, float v) {
  if (a.n == 0 || v > a.maxi) a.maxi = v;
  a.somme += v;
  a.n++;
}

// Remet l'agrégat à zéro pour la période de mesure suivante.
void agregatRaz(Agregat &a) {
  a.somme = 0; a.n = 0; a.maxi = 0;
}

// Pente du CO2 (ppm par minute) : droite des moindres carrés sur les NB_POINTS_CO2 derniers points. Tous les points
// comptent, pas seulement le premier et le dernier : une lecture un peu à côté ne suffit pas à retourner la flèche.
// À n'appeler que si le tampon est plein (tamponIdx est alors le point le plus ancien).
float penteCO2() {
  const float milieu = (NB_POINTS_CO2 - 1) / 2.0f;
  float haut = 0, bas = 0;
  for (int i = 0; i < NB_POINTS_CO2; i++) {
    float x = i - milieu;
    haut += x * tamponCO2[(tamponIdx + i) % NB_POINTS_CO2];
    bas += x * x;
  }
  return haut / bas * (60000.0f / PERIODE_POINT_CO2_MS);
}

// Appelée à chaque lecture valide : range un point (moyenne des lectures) toutes les 10 s, quel que soit le rythme de
// lecture, puis met à jour la détection d'aération (chute rapide par rapport à il y a ~2 min) et la flèche de tendance.
void suivreCO2(float co2) {
  static float somme = 0;
  static uint16_t nb = 0;
  static bool init = false;
  unsigned long now = millis();
  if (!init || now - tPointCO2 >= 3 * PERIODE_POINT_CO2_MS) {   // première lecture, ou reprise après un trou (panne)
    init = true;
    tPointCO2 = now;
    somme = 0; nb = 0;
    pointsSuivis = 0;                                           // pas de tendance à cheval sur le trou
    dirTendance = 0;
  }
  somme += co2;
  nb++;
  if (now - tPointCO2 < PERIODE_POINT_CO2_MS) return;
  tPointCO2 = now;
  float point = somme / nb;
  somme = 0; nb = 0;

  if (tamponN == NB_POINTS_CO2) {
    float ancien = tamponCO2[tamponIdx];  // la plus ancienne, sur le point d'être écrasée
    if (ancien - point >= AERATION_CHUTE_PPM) aerationPeriode = true;
  }
  // Tampon circulaire : le point le plus ancien est écrasé.
  tamponCO2[tamponIdx] = point;
  tamponIdx = (tamponIdx + 1) % NB_POINTS_CO2;
  if (tamponN < NB_POINTS_CO2) tamponN++;
  if (pointsSuivis < NB_POINTS_CO2) pointsSuivis++;

  if (pointsSuivis < NB_POINTS_CO2) return;
  float pente = penteCO2();
  if (pente >= TENDANCE_DEBUT_PPM_MIN) dirTendance = 1;
  else if (pente <= -TENDANCE_DEBUT_PPM_MIN) dirTendance = -1;
  else if (pente * dirTendance < TENDANCE_FIN_PPM_MIN) dirTendance = 0;   // entre les deux seuils : la flèche reste
}

// Appelée après chaque lecture : alimente moyennes, pics et statistiques
void accumulerLectures() {
  if (mCO2.etat == CAPTEUR_OK && mCO2.aJour) {
    agregatAjouter(agCO2, mCO2.valeur);
    nCO2Total++;
    if (mCO2.valeur > SEUIL_AERER_PPM) nCO2Haut++;
    suivreCO2(mCO2.valeur);
    histSomme += mCO2.valeur;  // pour la moyenne de la minute (histogramme)
    histNb++;
  }
  if (mPM25.etat == CAPTEUR_OK && mPM25.aJour) {
    // PM1, PM2.5 et PM10 sont lus ensemble
    agregatAjouter(agPM1, mPM1.valeur);
    agregatAjouter(agPM25, mPM25.valeur);
    agregatAjouter(agPM10, mPM10.valeur);
  }
}

// Moyenne du CO2 de la minute EN COURS (0 si aucune lecture valide pour l'instant) : dernière colonne de la courbe
uint16_t minuteEnCours() {
  return histNb ? (uint16_t)(histSomme / histNb + 0.5f) : 0;
}

// Une fois par minute : range la MOYENNE du CO2 de la minute écoulée (pas une valeur instantanée).
// Une minute sans lecture valide est rangée comme un trou (0) : l'axe du temps reste juste.
void ajouterHistorique() {
  if (histNb == 0 && histN == 0) return;  // rien encore (préchauffage) : la courbe ne commence pas par des trous
  histCO2[histIdx] = minuteEnCours();
  histIdx = (histIdx + 1) % HIST_N;
  if (histN < HIST_N) histN++;
  histSomme = 0;
  histNb = 0;
}

// i = 0 : le point le plus ancien (0 = minute sans mesure)
uint16_t valeurHistorique(uint8_t i) {
  uint8_t debut = (histN < HIST_N) ? 0 : histIdx;
  return histCO2[(debut + i) % HIST_N];
}

// Flèche de tendance du CO2 : dir = +1 monte | -1 descend | 0 stable (calculée par suivreCO2, toutes les 10 s).
// false : pas encore 2 min de mesures d'affilée, ou capteur muet (pas de flèche plutôt qu'une flèche périmée).
bool tendanceCO2(int &dir) {
  if (pointsSuivis < NB_POINTS_CO2 || millis() - tPointCO2 >= 3 * PERIODE_POINT_CO2_MS) return false;
  dir = dirTendance;
  return true;
}

// =====================================================================
// STOCKAGE HORS LIGNE (LittleFS, mesures en binaire)
// =====================================================================
// Tout est fait par la tâche d'envoi (sauf l'initialisation, dans setup) : un seul acteur, aucun verrou.
// Compteurs : nbAttenteBin (mesures binaires) + nbAttenteTexte (ancien fichier texte) = nbLignesAttente,
// lu par loop() pour le rythme des mesures, l'écran et status.
uint32_t segPremier = 0;    // plus ancien segment qui contient des mesures à renvoyer
uint32_t segDernier = 0;    // segment en cours d'écriture (segPremier <= segDernier ; son fichier peut ne pas exister encore)
size_t posRejeu = 0;        // octets de segPremier déjà traités (multiple de la taille de ses enregistrements)
uint32_t nbAttenteBin = 0, nbAttenteTexte = 0;
uint32_t nbMesuresIllisibles = 0;   // mesures binaires abîmées (contrôle d'intégrité faux), écartées depuis le démarrage
uint32_t nbMesuresSacrifiees = 0;   // mémoire pleine : mesures les plus anciennes supprimées depuis le démarrage
uint32_t nbMesuresRefusees = 0;     // mesures refusées par le serveur (400 / 413, envoi seul) depuis le démarrage

// --- Pertes CUMULÉES, gardées d'un démarrage à l'autre ---
// Les compteurs ci-dessus repartent de zéro à chaque démarrage : après un redémarrage (flash, mise à jour, plantage), on
// ne savait plus ce qui avait été perdu ni pourquoi. Ceux-ci sont gardés en mémoire permanente (NVS, clé « pertes »,
// 20 octets, aucune allocation) et affichés par status ; « pertes raz » (câble USB) les remet à zéro.
// Écriture groupée : au plus une par minute (sauverPertesSiBesoin, depuis loop) et juste avant un redémarrage voulu
// (finDemarrageLogiciel) : une rafale de pertes (150 mesures écartées d'un coup) ne fait pas 150 écritures en flash.
enum TypePerte : uint8_t { PERTE_SANS_HEURE, PERTE_RESERVE_PLEINE, PERTE_ABIMEE, PERTE_REFUSEE, PERTE_AUTRE, NB_TYPES_PERTE };
static uint32_t pertesCumulees[NB_TYPES_PERTE] = {0, 0, 0, 0, 0};
static volatile bool pertesModifiees = false;
static unsigned long tSauvePertes = 0;
static portMUX_TYPE muxPertes = portMUX_INITIALIZER_UNLOCKED;   // loop (mesures en RAM) et tâche d'envoi comptent toutes deux

static void compterPerte(TypePerte t, uint32_t n) {
  if (n == 0) return;
  portENTER_CRITICAL(&muxPertes);
  pertesCumulees[t] += n;
  pertesModifiees = true;
  portEXIT_CRITICAL(&muxPertes);
}
static void chargerPertes() {
  if (prefs.getBytesLength("pertes") == sizeof(pertesCumulees)) prefs.getBytes("pertes", pertesCumulees, sizeof(pertesCumulees));
}
static void sauverPertes() {
  if (!pertesModifiees) return;
  uint32_t copie[NB_TYPES_PERTE];
  portENTER_CRITICAL(&muxPertes);
  memcpy(copie, pertesCumulees, sizeof(copie));
  pertesModifiees = false;
  portEXIT_CRITICAL(&muxPertes);
  prefs.putBytes("pertes", copie, sizeof(copie));
}
// Depuis loop(), toutes les 15 s : écrit s'il y a du nouveau, au plus une fois par minute
static void sauverPertesSiBesoin(unsigned long now) {
  if (!pertesModifiees || now - tSauvePertes < 60000UL) return;
  tSauvePertes = now;
  sauverPertes();
}
static void remettrePertesAZero() {
  portENTER_CRITICAL(&muxPertes);
  memset(pertesCumulees, 0, sizeof(pertesCumulees));
  pertesModifiees = false;
  portEXIT_CRITICAL(&muxPertes);
  prefs.remove("pertes");
}

static void majAttente() { nbLignesAttente = nbAttenteTexte + nbAttenteBin; }

// --- ANCIEN format binaire (lecture seulement) : MESURE_OCTETS = 42 octets, entiers petit-boutistes ---
//  0 format (MESURE_FORMAT) | 1-2 champs | 3-6 uptime | 7-10 epoch | 11-14 boot | 15-18 heap | 19 rssi | 20 x_reset
// 21 npm_status | 22-23 co2 | 24-25 x_co2_max | 26-27 pm1 | 28-29 pm25 | 30-31 pm10 | 32-33 x_pm25_max
// 34-35 x_temp_pm | 36-37 x_hum_pm | 38-39 x_pct_co2_1000 | 40-41 contrôle d'intégrité (CRC-16 des octets 0 à 39)
static const uint8_t MESURE_FORMAT = 0xA1;   // à changer si le format change ; une zone vide (0xFF) ou abîmée est écartée

static void ecrire16(uint8_t* p, uint16_t v) { p[0] = v & 0xFF; p[1] = v >> 8; }
static void ecrire32(uint8_t* p, uint32_t v) { for (uint8_t i = 0; i < 4; i++) p[i] = (v >> (8 * i)) & 0xFF; }
static uint16_t lire16(const uint8_t* p) { return (uint16_t)(p[0] | (p[1] << 8)); }
static uint32_t lire32(const uint8_t* p) {
  return (uint32_t)p[0] | ((uint32_t)p[1] << 8) | ((uint32_t)p[2] << 16) | ((uint32_t)p[3] << 24);
}

// CRC-16/CCITT : repère une mesure abîmée (coupure de courant, usure de la flash)
static uint16_t crc16(const uint8_t* d, size_t n) {
  uint16_t c = 0xFFFF;
  for (size_t i = 0; i < n; i++) {
    c ^= (uint16_t)d[i] << 8;
    for (uint8_t b = 0; b < 8; b++) c = (c & 0x8000) ? (uint16_t)((c << 1) ^ 0x1021) : (uint16_t)(c << 1);
  }
  return c;
}

// false : ce n'est pas une mesure de ce format, ou elle est abîmée
bool decoderMesure(const uint8_t* o, Releve &m) {
  if (o[0] != MESURE_FORMAT || lire16(o + 40) != crc16(o, 40)) return false;
  m.champs = lire16(o + 1);
  m.uptime = lire32(o + 3);
  m.epoch = lire32(o + 7);
  m.boot = lire32(o + 11);
  m.heap = lire32(o + 15);
  m.rssi = (int8_t)o[19];
  m.reset = o[20];
  m.statutPm = o[21];
  m.co2 = lire16(o + 22);
  m.co2Max = lire16(o + 24);
  m.pm1 = lire16(o + 26);
  m.pm25 = lire16(o + 28);
  m.pm10 = lire16(o + 30);
  m.pm25Max = lire16(o + 32);
  m.tempPm = (int16_t)lire16(o + 34);
  m.humPm = (int16_t)lire16(o + 36);
  m.pctCo2 = lire16(o + 38);
  return true;
}


// --- Format COMPACT (écrit depuis le 19/12/2026) : ENREG_OCTETS = 22 octets par enregistrement, petit-boutiste ---
// Deux sortes d'enregistrements dans un segment :
//  - EN-TÊTE DE TEMPS (premier enregistrement de chaque segment, puis à chaque redémarrage, réglage de l'horloge ou
//    toutes les ~4,5 h) : 0 = 0xA3 | 1 = 0xFF | 2-5 boot | 6-9 uptime | 10-13 epoch (0 : pas d'heure) |
//    14 version des mesures qui le suivent (ENREG_VERSION ; 0 avant le 22/12/2026), 15-20 à 0 |
//    21 contrôle (CRC-8 des octets 0 à 20)
//  - MESURE : 0-1 champs (bit 15 toujours 0 : c'est ce qui la distingue d'un en-tête) | 2-3 temps : 14 bits = secondes
//    depuis l'en-tête (uptime), 2 bits = écart de l'heure réelle par rapport à ce temps (-1, 0, +1 s : arrondis de la
//    seconde) | 4 heap (Ko) | 5 rssi | 7 npm_status | 8-9 co2 | 11-12 pm1 | 13-14 pm25 | 15-16 pm10 (dixièmes de ug/m3,
//    exacts) | 18 x_temp_pm (demi-degrés, -40 à +87,5) | 19 x_hum_pm (demi-%) | 6, 10, 17, 20 classes de taille |
//    21 contrôle (CRC-8 des octets 0 à 20)
// Classes de taille (une mesure par minute) : 5 codes de 7 bits (coderClasse) = 35 bits, sans un octet de plus. Les 32 bits
// de poids faible sont dans les octets 6, 10, 17 et 20, les 3 autres et la présence des classes dans des bits de « champs »
// (EN_CLASSES...). Ces places servaient à x_reset, x_co2_max, x_pm25_max, x_pct_co2_1000, x_alim et x_aeration, qui ne
// partent plus vers AirCarto (voir champsReleve). C'est la version de l'en-tête qui dit ce qu'elles contiennent : les mesures
// rangées par un programme plus ancien (version 0) sont relues sans classes, et un programme plus ancien ignore les classes.
// CO2 et PM restent exacts ; la température, l'humidité et les classes sont arrondies (mesures hors ligne seulement : la
// mesure en direct part telle quelle, sans passer par la flash).
static const uint8_t ENTETE_FORMAT = 0xA3;
static const uint16_t ENREG_DT_MAX = 0x3FFF;   // 16 383 s (~4,5 h) au plus entre une mesure et son en-tête
static const uint8_t ENREG_VERSION = 1;        // 1 : classes de taille dans la mesure
struct EnteteTemps { bool ok = false; uint32_t boot = 0, uptime = 0, epoch = 0; uint8_t version = ENREG_VERSION; };
// Bits de « champs » réutilisés dans l'enregistrement (version 1) : présence des classes, puis bits 32 à 34 de leurs codes
static const uint16_t EN_CLASSES = CH_CO2_MAX, EN_BIT32 = CH_PM25_MAX, EN_BIT33 = CH_PCT, EN_BIT34 = CH_ALIM;
static const uint16_t EN_REUTILISES = EN_CLASSES | EN_BIT32 | EN_BIT33 | EN_BIT34 | CH_AERATION;
enum TypeEnreg : uint8_t { ENREG_MESURE, ENREG_ENTETE, ENREG_ABIME };

static uint8_t crc8(const uint8_t* d, size_t n) {   // CRC-8 (polynôme 0x07)
  uint8_t c = 0;
  for (size_t i = 0; i < n; i++) {
    c ^= d[i];
    for (uint8_t b = 0; b < 8; b++) c = (c & 0x80) ? (uint8_t)((c << 1) ^ 0x07) : (uint8_t)(c << 1);
  }
  return c;
}
static uint8_t borne8(long v) { return (uint8_t)(v < 0 ? 0 : v > 255 ? 255 : v); }
static long arrondiDiv(long v, long d) { return v >= 0 ? (v + d / 2) / d : -((-v + d / 2) / d); }

// Une classe de taille (0 à CLASSE_MAX_PAR_LITRE particules par litre) sur 7 bits, en échelle logarithmique : 0 = aucune
// particule, 1 à 127 = de 1 à CLASSE_MAX_PAR_LITRE, soit ~13,6 % entre deux codes : erreur d'environ
// 6,6 % au plus, à l'arrondi à l'unité près (petits comptages).
static uint8_t coderClasse(uint32_t v) {
  if (v == 0) return 0;
  if (v >= CLASSE_MAX_PAR_LITRE) return 127;
  return (uint8_t)(1 + lroundf(126.0f * logf((float)v) / logf((float)CLASSE_MAX_PAR_LITRE)));
}
static uint32_t decoderClasse(uint8_t c) {
  if (c == 0) return 0;
  if (c >= 127) return CLASSE_MAX_PAR_LITRE;
  return (uint32_t)lroundf(expf((float)(c - 1) * logf((float)CLASSE_MAX_PAR_LITRE) / 126.0f));
}

void coderEntete(const EnteteTemps &h, uint8_t* o) {
  memset(o, 0, ENREG_OCTETS);
  o[0] = ENTETE_FORMAT;
  o[1] = 0xFF;
  ecrire32(o + 2, h.boot);
  ecrire32(o + 6, h.uptime);
  ecrire32(o + 10, h.epoch);
  o[14] = h.version;
  o[21] = crc8(o, 21);
}

// Cette mesure peut-elle se dater par cet en-tête ? (sinon : un nouvel en-tête juste avant elle)
bool enteteConvient(const EnteteTemps &h, const Releve &m) {
  if (!h.ok || h.version != ENREG_VERSION || m.boot != h.boot || m.uptime < h.uptime || m.uptime - h.uptime > ENREG_DT_MAX) return false;
  if ((m.epoch == 0) != (h.epoch == 0)) return false;
  if (m.epoch == 0) return true;
  const int64_t ecart = ((int64_t)m.epoch - (int64_t)h.epoch) - (int64_t)(m.uptime - h.uptime);
  return ecart >= -1 && ecart <= 1;
}

// (h doit convenir : enteteConvient)
void coderEnreg(const Releve &m, const EnteteTemps &h, uint8_t* o) {
  uint16_t champs = (uint16_t)(m.champs & ~(CH_CLASSES | EN_REUTILISES));   // bit 15 toujours à 0
  uint64_t codes = 0;   // 5 classes de 7 bits, la plus petite taille en premier
  if (m.champs & CH_CLASSES) {
    for (uint8_t i = 0; i < 5; i++) codes |= (uint64_t)coderClasse(m.classes[i]) << (7 * i);
    champs |= EN_CLASSES;
    if (codes >> 32 & 1) champs |= EN_BIT32;
    if (codes >> 33 & 1) champs |= EN_BIT33;
    if (codes >> 34 & 1) champs |= EN_BIT34;
  }
  ecrire16(o, champs);
  const uint32_t dt = m.uptime - h.uptime;
  const int64_t ecart = (m.epoch == 0) ? 0 : ((int64_t)m.epoch - (int64_t)h.epoch) - (int64_t)dt;
  ecrire16(o + 2, (uint16_t)(dt | ((uint16_t)(ecart + 1) << 14)));
  o[4] = borne8(((long)m.heap + 512) / 1024);
  o[5] = (uint8_t)m.rssi;
  o[6] = codes & 0xFF;
  o[7] = m.statutPm;
  ecrire16(o + 8, m.co2);
  o[10] = codes >> 8 & 0xFF;
  ecrire16(o + 11, m.pm1);
  ecrire16(o + 13, m.pm25);
  ecrire16(o + 15, m.pm10);
  o[17] = codes >> 16 & 0xFF;
  o[18] = borne8(arrondiDiv((long)m.tempPm + 400, 5));
  o[19] = borne8(arrondiDiv(m.humPm, 5));
  o[20] = codes >> 24 & 0xFF;
  o[21] = crc8(o, 21);
}

// Un enregistrement compact : en-tête (h est mis à jour), mesure (datée par h), ou enregistrement abîmé / sans en-tête.
TypeEnreg decoderEnreg(const uint8_t* o, EnteteTemps &h, Releve &m) {
  if (o[21] != crc8(o, 21)) return ENREG_ABIME;
  if (o[0] == ENTETE_FORMAT && o[1] == 0xFF) {
    h.ok = true;
    h.boot = lire32(o + 2);
    h.uptime = lire32(o + 6);
    h.epoch = lire32(o + 10);
    h.version = o[14];
    return ENREG_ENTETE;
  }
  if ((o[1] & 0x80) || !h.ok) return ENREG_ABIME;   // (une mesure sans en-tête avant elle ne peut pas être datée)
  m = Releve();
  const uint16_t champs = lire16(o);
  m.champs = (uint16_t)(champs & ~EN_REUTILISES);
  if (h.version >= 1 && (champs & EN_CLASSES)) {
    uint64_t codes = (uint64_t)o[6] | (uint64_t)o[10] << 8 | (uint64_t)o[17] << 16 | (uint64_t)o[20] << 24;
    if (champs & EN_BIT32) codes |= 1ULL << 32;
    if (champs & EN_BIT33) codes |= 1ULL << 33;
    if (champs & EN_BIT34) codes |= 1ULL << 34;
    for (uint8_t i = 0; i < 5; i++) m.classes[i] = decoderClasse((uint8_t)(codes >> (7 * i) & 0x7F));
    m.champs |= CH_CLASSES;
  }
  const uint16_t t = lire16(o + 2);
  const uint32_t dt = t & ENREG_DT_MAX;
  const int8_t ecart = (int8_t)(t >> 14) - 1;
  m.boot = h.boot;
  m.uptime = h.uptime + dt;
  m.epoch = (h.epoch == 0) ? 0 : (uint32_t)((int64_t)h.epoch + dt + ecart);
  m.heap = (uint32_t)o[4] * 1024UL;
  m.rssi = (int8_t)o[5];
  m.statutPm = o[7];
  m.co2 = lire16(o + 8);
  m.pm1 = lire16(o + 11);
  m.pm25 = lire16(o + 13);
  m.pm10 = lire16(o + 15);
  m.tempPm = (int16_t)((long)o[18] * 5 - 400);
  m.humPm = (int16_t)((long)o[19] * 5);
  return ENREG_MESURE;   // (« -0,0 » : le bit CH_TEMP_ZN / CH_HUM_ZN de champs est gardé tel quel)
}

static String cheminSegment(uint32_t s);   // (plus bas)
// Taille des enregistrements d'un segment : ancien format (42) jusqu'à segAncienFin, compact (22) ensuite.
bool aSegmentsAnciens = false;   // des segments de l'ancien format restent à renvoyer (vu au démarrage)
uint32_t segAncienFin = 0;       // dernier segment de l'ancien format (si aSegmentsAnciens)
static size_t tailleEnreg(uint32_t s) { return (aSegmentsAnciens && s <= segAncienFin) ? MESURE_OCTETS : ENREG_OCTETS; }

// Lit l'enregistrement en (f, position courante) du segment s : ancien format ou compact. h : en-tête de temps courant
// du segment (compact). n : octets consommés.
TypeEnreg lireEnreg(File &f, uint32_t s, EnteteTemps &h, Releve &m, size_t &n) {
  n = tailleEnreg(s);
  uint8_t o[MESURE_OCTETS];
  if (f.read(o, n) != n) return ENREG_ABIME;
  if (n == MESURE_OCTETS) return decoderMesure(o, m) ? ENREG_MESURE : ENREG_ABIME;
  return decoderEnreg(o, h, m);
}

// En-tête de temps en vigueur à la position pos du segment s (compact) : le dernier en-tête avant pos. Petite mémoire
// du dernier calcul (le renvoi avance mesure par mesure, ou lot par lot, dans le même segment).
static struct { uint32_t seg = UINT32_MAX; size_t pos = 0; EnteteTemps h; } cacheEntete;
EnteteTemps enteteAvant(uint32_t s, size_t pos) {
  EnteteTemps h;
  if (tailleEnreg(s) != ENREG_OCTETS || pos == 0) return h;
  size_t debut = 0;
  if (cacheEntete.seg == s && cacheEntete.pos <= pos) { h = cacheEntete.h; debut = cacheEntete.pos; }
  if (debut < pos) {
    File f = LittleFS.open(cheminSegment(s), "r");
    if (f && f.seek(debut)) {
      uint8_t o[ENREG_OCTETS];
      Releve inutile;
      for (size_t p = debut; p + ENREG_OCTETS <= pos; p += ENREG_OCTETS) {
        if (f.read(o, ENREG_OCTETS) != ENREG_OCTETS) break;
        if (o[0] == ENTETE_FORMAT && o[1] == 0xFF) decoderEnreg(o, h, inutile);
      }
    }
    if (f) f.close();
  }
  cacheEntete.seg = s; cacheEntete.pos = pos; cacheEntete.h = h;
  return h;
}

// --- Segments : fichiers DOSSIER_MESURES/<numéro en 8 chiffres hexadécimaux>, remplis l'un après l'autre ---
static String cheminSegment(uint32_t s) {
  char c[20];
  snprintf(c, sizeof(c), "%s/%08lx", DOSSIER_MESURES, (unsigned long)s);
  return String(c);
}

// Nom de fichier d'un segment -> son numéro (false : ce n'est pas un segment)
static bool numeroSegment(const char* nom, uint32_t &s) {
  const char* base = strrchr(nom, '/');
  base = base ? base + 1 : nom;
  if (strlen(base) != 8) return false;
  for (uint8_t i = 0; i < 8; i++) if (!isxdigit((unsigned char)base[i])) return false;
  s = (uint32_t)strtoul(base, nullptr, 16);
  return true;
}

static size_t tailleSegment(uint32_t s) {
  String c = cheminSegment(s);
  if (!LittleFS.exists(c)) return 0;
  File f = LittleFS.open(c, "r");
  if (!f) return 0;
  size_t t = f.size();
  f.close();
  return t;
}

static void supprimerSegment(uint32_t s) {
  String c = cheminSegment(s);
  if (LittleFS.exists(c)) LittleFS.remove(c);
}

// Position du renvoi, gardée pour un redémarrage (la mémoire de réglages ne réécrit pas une valeur inchangée)
static void sauverPositionRejeu() {
  prefs.putULong("rb_s", segPremier);
  prefs.putULong("rb_o", (uint32_t)posRejeu);
}

// Au démarrage : retrouve les segments présents, la position du renvoi et le nombre de mesures à renvoyer
void initialiserStockageBinaire() {
  segPremier = segDernier = 0;
  posRejeu = 0;
  nbAttenteBin = 0;
  majAttente();
  if (!fsOK) return;
  if (!LittleFS.exists(DOSSIER_MESURES)) {
    LittleFS.mkdir(DOSSIER_MESURES);
    return;
  }
  uint32_t nums[2 * NB_SEGMENTS_MAX], vides[8];
  uint8_t n = 0, nv = 0;
  aSegmentsAnciens = false;
  segAncienFin = 0;
  cacheEntete.seg = UINT32_MAX;
  File dir = LittleFS.open(DOSSIER_MESURES);
  if (dir && dir.isDirectory()) {
    for (File f = dir.openNextFile(); f; f = dir.openNextFile()) {
      uint32_t s;
      if (numeroSegment(f.name(), s)) {
        if (f.size() < ENREG_OCTETS) { if (nv < 8) vides[nv++] = s; }   // aucune mesure dedans
        else if (n < 2 * NB_SEGMENTS_MAX) {
          nums[n++] = s;
          // Ancien format (42 octets) : son premier octet est MESURE_FORMAT ; un segment compact commence par un en-tête
          if (f.read() == MESURE_FORMAT && (!aSegmentsAnciens || s > segAncienFin)) { aSegmentsAnciens = true; segAncienFin = s; }
        }
      }
      f.close();
    }
  }
  if (dir) dir.close();
  for (uint8_t i = 0; i < nv; i++) supprimerSegment(vides[i]);   // (après le parcours du dossier)
  if (n == 0) return;
  uint32_t maxi = 0;
  for (uint8_t i = 0; i < n; i++) if (nums[i] > maxi) maxi = nums[i];
  // En temps normal, les segments se suivent et ne sont jamais plus de NB_SEGMENTS_MAX. Sinon (incohérence),
  // seuls les NB_SEGMENTS_MAX derniers numéros sont gardés.
  uint32_t plancher = (maxi >= NB_SEGMENTS_MAX - 1u) ? maxi - (NB_SEGMENTS_MAX - 1u) : 0;
  uint32_t mini = maxi;
  for (uint8_t i = 0; i < n; i++) {
    if (nums[i] < plancher) supprimerSegment(nums[i]);
    else if (nums[i] < mini) mini = nums[i];
  }
  segPremier = mini;
  segDernier = maxi;
  posRejeu = (prefs.getULong("rb_s", 0xFFFFFFFFUL) == segPremier) ? prefs.getULong("rb_o", 0) : 0;
  if (aSegmentsAnciens && segAncienFin < segPremier) aSegmentsAnciens = false;
  posRejeu -= posRejeu % tailleEnreg(segPremier);
  uint32_t total = 0;
  size_t t = 0;
  for (uint32_t s = segPremier; s <= segDernier; s++) {
    t = tailleSegment(s);
    if (s == segPremier && posRejeu > t) posRejeu = 0;   // incohérent : on repart du début du segment
    total += t / tailleEnreg(s);   // (format compact : les quelques en-têtes de temps sont comptés avec les mesures)
  }
  total -= posRejeu / tailleEnreg(segPremier);
  // Fin du dernier segment incomplète (écriture coupée), ou dernier segment à l'ancien format : les mesures suivantes
  // iront dans un nouveau segment (compact)
  if (t % tailleEnreg(segDernier) != 0 || tailleEnreg(segDernier) != ENREG_OCTETS) segDernier++;
  nbAttenteBin = total;
  majAttente();
}

// Mémoire pleine : supprime le segment le plus ancien (false s'il ne reste que celui en cours d'écriture)
static bool sacrifierPlusAncien() {
  if (segPremier >= segDernier) return false;
  size_t t = tailleSegment(segPremier);
  uint32_t perdues = (t > posRejeu) ? (uint32_t)((t - posRejeu) / tailleEnreg(segPremier)) : 0;
  supprimerSegment(segPremier);
  segPremier++;
  posRejeu = 0;
  sauverPositionRejeu();
  nbAttenteBin = (nbAttenteBin > perdues) ? nbAttenteBin - perdues : 0;
  nbMesuresSacrifiees += perdues;
  compterPerte(PERTE_RESERVE_PLEINE, perdues);
  majAttente();
  if (perdues > 0) Console.printf("Mémoire hors ligne pleine : %u mesures les plus anciennes supprimées.\n", (unsigned)perdues);
  return true;
}

// Reste-t-il dans LittleFS la place d'un segment entier, en plus de la marge qu'il lui faut pour fonctionner ?
static bool placeLibre() {
  size_t total = LittleFS.totalBytes(), pris = LittleFS.usedBytes();
  return total > pris && total - pris >= SEGMENT_OCTETS + MARGE_LIBRE_OCTETS;
}

// Range une mesure en flash (pas de réseau, ou envoi raté) : ajoutée à la fin du segment en cours
// En-tête de temps du segment en cours d'écriture (format compact). Invalide au démarrage (le démarrage, donc « boot »,
// a changé) : la première mesure rangée en écrit un nouveau.
static uint32_t segEnteteEcriture = UINT32_MAX;
static EnteteTemps enteteEcriture;

void stockerMesure(const Releve &m) {
  if (!fsOK) { Console.println("Mémoire flash indisponible : mesure perdue."); compterPerte(PERTE_AUTRE, 1); return; }
  if (tailleEnreg(segDernier) != ENREG_OCTETS) segDernier++;   // dernier segment à l'ancien format : on n'y ajoute rien
  size_t t = tailleSegment(segDernier);
  bool avecEntete = segEnteteEcriture != segDernier || t == 0 || !enteteConvient(enteteEcriture, m);
  if (t + (avecEntete ? 2 : 1) * ENREG_OCTETS > SEGMENT_OCTETS) {   // segment plein : on en commence un autre
    segDernier++;
    t = 0;
    avecEntete = true;
  }
  if (t == 0) {   // nouveau segment : au plus NB_SEGMENTS_MAX, et la place d'un segment entier
    while (segDernier - segPremier + 1 > NB_SEGMENTS_MAX || !placeLibre()) {
      if (!sacrifierPlusAncien()) break;
    }
  }
  uint8_t o[2 * ENREG_OCTETS];
  size_t n = 0;
  EnteteTemps h = enteteEcriture;
  if (avecEntete) {   // la mesure date l'en-tête : écart nul avec elle
    h.ok = true; h.boot = m.boot; h.uptime = m.uptime; h.epoch = m.epoch; h.version = ENREG_VERSION;
    coderEntete(h, o);
    n = ENREG_OCTETS;
  }
  coderEnreg(m, h, o + n);
  n += ENREG_OCTETS;
  File f = LittleFS.open(cheminSegment(segDernier), FILE_APPEND);
  if (!f && !LittleFS.exists(DOSSIER_MESURES)) {   // dossier disparu (flash reformatée ?) : recréé
    LittleFS.mkdir(DOSSIER_MESURES);
    f = LittleFS.open(cheminSegment(segDernier), FILE_APPEND);
  }
  size_t ecrits = f ? f.write(o, n) : 0;
  if (f) f.close();
  if (ecrits != n) {
    if (ecrits > 0) segDernier++;   // fin de fichier incomplète : la suite ira dans un autre segment
    segEnteteEcriture = UINT32_MAX;
    Console.println("Erreur d'écriture en flash : mesure perdue.");
    compterPerte(PERTE_AUTRE, 1);
    return;
  }
  segEnteteEcriture = segDernier;
  enteteEcriture = h;
  if (avecEntete) nbAttenteBin++;   // (l'en-tête compte comme un enregistrement : il sera écarté sans bruit au renvoi)
  nbAttenteBin++;
  majAttente();
  LOG("Mesure stockée hors ligne (%u en attente).\n", (unsigned)nbLignesAttente);
}

// Prochaine mesure binaire à renvoyer (false : il n'y en a plus). valide = false : mesure abîmée, à écarter
// (validerMesure). Un segment entièrement renvoyé est supprimé au passage.
// entete (facultatif) : vrai si c'est un en-tête de temps (format compact), à passer sans bruit (validerMesure).
bool lireProchaineMesure(Releve &m, bool &valide, bool* entete = nullptr) {
  if (entete) *entete = false;
  for (uint8_t i = 0; i <= NB_SEGMENTS_MAX + 1; i++) {
    size_t t = tailleSegment(segPremier);
    if (posRejeu + tailleEnreg(segPremier) <= t) {
      EnteteTemps h = enteteAvant(segPremier, posRejeu);
      File f = LittleFS.open(cheminSegment(segPremier), "r");
      TypeEnreg type = ENREG_ABIME;
      size_t n = 0;
      if (f && f.seek(posRejeu)) type = lireEnreg(f, segPremier, h, m, n);
      if (f) f.close();
      valide = (type == ENREG_MESURE);
      if (entete) *entete = (type == ENREG_ENTETE);
      return true;
    }
    if (segPremier >= segDernier) {   // tout est renvoyé : place libérée
      supprimerSegment(segPremier);
      posRejeu = 0;
      sauverPositionRejeu();
      nbAttenteBin = 0;
      majAttente();
      return false;
    }
    supprimerSegment(segPremier);   // segment entièrement renvoyé : au suivant
    segPremier++;
    posRejeu = 0;
    sauverPositionRejeu();
  }
  return false;   // (n'arrive pas : jamais plus de NB_SEGMENTS_MAX segments)
}

// La mesure lue vient d'être traitée (envoyée, refusée définitivement, ou écartée) : on avance
void validerMesure() {
  posRejeu += tailleEnreg(segPremier);
  if (nbAttenteBin > 0) nbAttenteBin--;
  if (unParUnRestant > 0) unParUnRestant--;   // une mesure d'un lot refusé est passée : les lots reprennent après
  // Dernière mesure du dernier segment : place libérée tout de suite
  if (nbAttenteBin == 0 && segPremier == segDernier && posRejeu >= tailleSegment(segPremier)) {
    supprimerSegment(segPremier);
    posRejeu = 0;
  }
  sauverPositionRejeu();
  majAttente();
}

// --- Lecture d'un LOT : plusieurs mesures à la suite, SANS les valider ---
// Rien ne bouge en flash tant que le serveur n'a pas accepté le lot (validerLot). Un segment reste ouvert pendant la
// lecture (une ouverture par segment, et non par mesure). Seule la tâche d'envoi lit et écrit : rien ne change entre
// la lecture et la validation.
struct LecteurLot {
  uint32_t seg = segPremier;   // position de la prochaine mesure à lire (comme segPremier / posRejeu)
  size_t pos = posRejeu;
  File f;
  bool ouvert = false;
  size_t taille = 0;
  ~LecteurLot() { fermer(); }
  void fermer() {   // avant toute suppression de segment (validerLot)
    if (ouvert && f) f.close();
    ouvert = false;
  }
  EnteteTemps h;                // en-tête de temps en vigueur (format compact)
  // Enregistrement suivant (false : plus rien). valide = false : mesure abîmée (contrôle d'intégrité faux) ou en-tête de
  // temps (entete = true, format compact), à écarter.
  bool suivante(Releve &m, bool &valide, bool* entete = nullptr) {
    if (entete) *entete = false;
    for (uint8_t i = 0; i <= NB_SEGMENTS_MAX + 1; i++) {
      if (!ouvert) {
        h = enteteAvant(seg, pos);   // reprise au milieu d'un segment : le dernier en-tête avant pos
        f = LittleFS.open(cheminSegment(seg), "r");
        ouvert = true;
        taille = f ? f.size() : 0;
        if (f && pos > 0 && !f.seek(pos)) taille = 0;   // position introuvable : segment passé
      }
      if (pos + tailleEnreg(seg) <= taille) {
        size_t n = 0;
        const TypeEnreg type = lireEnreg(f, seg, h, m, n);
        pos += n;
        valide = (type == ENREG_MESURE);
        if (entete) *entete = (type == ENREG_ENTETE);
        return true;
      }
      if (seg >= segDernier) return false;
      if (f) f.close();   // segment fini : au suivant
      ouvert = false;
      seg++;
      pos = 0;
    }
    return false;
  }
};

// Le lot lu jusqu'à (seg, pos) est traité (envoyé, ou ses mesures écartées) : n mesures en moins. Les segments
// entièrement renvoyés sont supprimés, et la position n'est enregistrée qu'UNE fois (au lieu d'une fois par mesure).
void validerLot(uint32_t seg, size_t pos, uint32_t n) {
  while (segPremier < seg) {
    supprimerSegment(segPremier);
    segPremier++;
  }
  posRejeu = pos;
  nbAttenteBin = (nbAttenteBin > n) ? nbAttenteBin - n : 0;
  // Dernière mesure du dernier segment : place libérée tout de suite (comme validerMesure)
  if (nbAttenteBin == 0 && segPremier == segDernier && posRejeu >= tailleSegment(segPremier)) {
    supprimerSegment(segPremier);
    posRejeu = 0;
  }
  sauverPositionRejeu();
  majAttente();
}

// Commande vider_file : supprime toutes les mesures binaires en attente
void viderStockageBinaire() {
  if (fsOK) for (uint32_t s = segPremier; s <= segDernier; s++) supprimerSegment(s);
  segPremier = segDernier = 0;
  aSegmentsAnciens = false;          // (le segment 0 qui suivra est au format compact)
  cacheEntete.seg = UINT32_MAX;
  segEnteteEcriture = UINT32_MAX;
  posRejeu = 0;
  nbAttenteBin = 0;
  unParUnRestant = 0;
  sauverPositionRejeu();
  majAttente();
}

// --- Ancien format texte (versions d'avant) : une mesure JSON par ligne dans FICHIER_BACKLOG ---
// Plus rien n'y est écrit ; ses lignes sont renvoyées en premier (ce sont les plus anciennes), puis il est supprimé.

// Supprime l'ancien fichier et remet son compteur à zéro (tout a été renvoyé, ou vidage volontaire).
void reinitialiserBacklog() {
  if (fsOK && LittleFS.exists(FICHIER_BACKLOG)) LittleFS.remove(FICHIER_BACKLOG);
  offsetRejeu = 0;
  tailleBacklog = 0;
  nbAttenteTexte = 0;
  majAttente();
  prefs.putULong("off", 0);
}

// Fin d'un compactage de l'ancienne version (backlog.tmp COMPLET, drapeau "cpt" levé) interrompu par un redémarrage :
// suppression de l'ancien fichier, renommage, puis le renvoi repart du début de la copie.
static void terminerCompactage() {
  if (LittleFS.exists(FICHIER_TMP)) {
    if (LittleFS.exists(FICHIER_BACKLOG)) LittleFS.remove(FICHIER_BACKLOG);
    LittleFS.rename(FICHIER_TMP, FICHIER_BACKLOG);
  }
  offsetRejeu = 0;
  prefs.putULong("off", 0);
  prefs.putBool("cpt", false);
}

// Au démarrage : termine un compactage interrompu, puis compte les lignes de l'ancien fichier à renvoyer
void initialiserBacklog() {
  tailleBacklog = 0;
  nbAttenteTexte = 0;
  majAttente();
  if (!fsOK) return;
  if (prefs.getBool("cpt", false)) {
    terminerCompactage();
    Console.println("Compactage interrompu par une coupure : repris, aucune mesure perdue.");
  } else if (LittleFS.exists(FICHIER_TMP)) {
    LittleFS.remove(FICHIER_TMP);  // copie inachevée : l'original est intact
  }
  if (!LittleFS.exists(FICHIER_BACKLOG)) {
    if (offsetRejeu != 0) { offsetRejeu = 0; prefs.putULong("off", 0); }
    return;
  }
  File f = LittleFS.open(FICHIER_BACKLOG, "r");
  if (!f) return;
  tailleBacklog = f.size();
  if (offsetRejeu > tailleBacklog) offsetRejeu = 0;  // incohérent : on repart du début
  f.seek(offsetRejeu);
  uint8_t buf[256];
  while (f.available()) {
    size_t n = f.read(buf, sizeof(buf));
    if (n == 0) break;
    for (size_t i = 0; i < n; i++) {
      if (buf[i] == '\n') nbAttenteTexte++;
    }
  }
  f.close();
  if (nbAttenteTexte == 0) reinitialiserBacklog();   // rien à renvoyer : place libérée
  majAttente();
}

// Lit la prochaine ligne à renvoyer ; "suite" = position juste après elle
bool lireProchaineLigne(String &ligne, size_t &suite) {
  File f = LittleFS.open(FICHIER_BACKLOG, "r");
  if (!f) return false;
  if (!f.seek(offsetRejeu) || !f.available()) { f.close(); return false; }
  ligne = f.readStringUntil('\n');
  suite = f.position();
  f.close();
  return true;
}

// La ligne vient d'être traitée (envoyée ou refusée définitivement) : on avance
void validerLigne(size_t suite) {
  offsetRejeu = suite;
  if (nbAttenteTexte > 0) nbAttenteTexte--;
  majAttente();
  if (offsetRejeu >= tailleBacklog) {  // tout est renvoyé
    reinitialiserBacklog();
    LOG("Ancien fichier hors ligne entièrement renvoyé : supprimé.\n");
    return;
  }
  prefs.putULong("off", (uint32_t)offsetRejeu);
}

// =====================================================================
// REPÈRES D'HEURE PAR DÉMARRAGE (dater après un redémarrage les mesures prises sans heure)
// =====================================================================
// Une mesure prise sans heure (carte démarrée sans Internet) ne porte que sa durée de fonctionnement (uptime) et
// l'identifiant de son démarrage. Pendant CE démarrage, son âge se déduit de l'uptime ; mais après un redémarrage
// (flash, mise à jour, redémarrage de récupération, plantage), plus rien ne la reliait à l'heure réelle : elle était
// abandonnée. Perte constatée le 19/12/2026 : ~4 500 mesures d'une nuit, alors que l'heure était connue depuis 1 h quand
// la carte a été flashée.
// Un repère relie un démarrage à l'heure réelle, gardé en mémoire permanente (NVS, clé « reperes ») :
//  - EXACT (epoch != 0) : à « uptime » secondes de ce démarrage, il était « epoch ». Noté une fois par démarrage, dès
//    que l'horloge est réglée (memoriserHeureRtc, depuis loop : jamais pendant une connexion HTTPS) ; l'heure d'une
//    mesure de ce démarrage vaut alors  epoch - (uptime_repère - uptime_mesure).
//  - LIEN (epoch == 0) : ce démarrage s'est terminé par un redémarrage LOGICIEL (pas une coupure de courant) à
//    « uptime » secondes, juste avant le début du démarrage « suivant ». Dès que « suivant » est daté, celui-ci l'est
//    aussi (à ECART_REDEMARRAGE_S près). Un flash par câble USB ou une coupure de courant ne laissent pas de lien : la
//    durée de l'arrêt est inconnue. Les mesures d'avant ne sont alors datées que si l'heure avait été réglée avant.
// Coût : NB_REPERES x 16 = 128 octets de RAM fixe, 16 octets de mémoire RTC, aucune allocation ; une écriture NVS par
// démarrage (deux après un redémarrage logiciel sans heure).
struct RepereDemarrage { uint32_t boot, uptime, epoch, suivant; };
static const uint8_t NB_REPERES = 8;                 // [0] = le plus récent ; boot == 0 : case vide
static RepereDemarrage reperes[NB_REPERES];
static bool repereExactNote = false;                 // repère exact de CE démarrage déjà écrit
static const int64_t ECART_REDEMARRAGE_S = 2;        // fin d'un démarrage -> début du suivant (redémarrage + démarrage)

// Fin du démarrage en cours, en mémoire RTC (gardée par un redémarrage logiciel, un plantage ou le chien de garde ; pas
// par une coupure de courant). Mise à jour chaque seconde par loop, et juste avant un redémarrage voulu.
static const uint32_t MARQUE_FIN_DEMARRAGE = 0x46494E44UL;   // « FIND »
struct FinDemarrage { uint32_t marque, boot, secondes, somme; };
static RTC_NOINIT_ATTR FinDemarrage finDemarrage;
static uint32_t sommeFinDemarrage(const FinDemarrage& f) { return f.boot ^ (f.secondes * 2654435761UL) ^ 0x3C6EF372UL; }
static uint32_t secondesDepuisDemarrage() { return (uint32_t)(esp_timer_get_time() / 1000000LL); }   // même base que millis()/1000

void noterFinDemarrage() {
  FinDemarrage f;
  f.marque = MARQUE_FIN_DEMARRAGE;
  f.boot = bootId;
  f.secondes = secondesDepuisDemarrage();
  f.somme = sommeFinDemarrage(f);
  finDemarrage = f;
}

static int8_t indiceRepere(uint32_t boot) {
  if (boot == 0) return -1;
  for (uint8_t i = 0; i < NB_REPERES; i++) if (reperes[i].boot == boot) return (int8_t)i;
  return -1;
}
static bool repereExact(uint32_t boot) {
  int8_t i = indiceRepere(boot);
  return i >= 0 && reperes[i].epoch != 0;
}
// Ajoute (ou remplace) le repère d'un démarrage, en tête ; le plus ancien sort s'il n'y a plus de place.
// Un lien ne remplace jamais un repère exact.
static void noterRepere(const RepereDemarrage& r) {
  int8_t i = indiceRepere(r.boot);
  if (i >= 0 && reperes[i].epoch != 0 && r.epoch == 0) return;
  uint8_t fin = (i >= 0) ? (uint8_t)i : (uint8_t)(NB_REPERES - 1);
  for (uint8_t k = fin; k > 0; k--) reperes[k] = reperes[k - 1];
  reperes[0] = r;
  prefs.putBytes("reperes", reperes, sizeof(reperes));
}

// Heure réelle (epoch) à « u » secondes du démarrage « boot », ou 0 si elle ne peut pas être connue
static int64_t heureDuDemarrage(uint32_t boot, uint32_t u, uint8_t profondeur = 0) {
  if (boot == 0 || profondeur > NB_REPERES) return 0;
  if (boot == bootId) {   // fin d'une chaîne de liens : le démarrage en cours, daté par l'horloge
    if (!heureValide()) return 0;
    return (int64_t)time(nullptr) - ((int64_t)secondesDepuisDemarrage() - (int64_t)u);
  }
  const int8_t i = indiceRepere(boot);
  if (i < 0) return 0;
  const RepereDemarrage r = reperes[i];
  if (r.epoch != 0) return (int64_t)r.epoch - ((int64_t)r.uptime - (int64_t)u);
  const int64_t debutSuivant = heureDuDemarrage(r.suivant, 0, profondeur + 1);
  if (debutSuivant == 0) return 0;
  return debutSuivant - ECART_REDEMARRAGE_S - ((int64_t)r.uptime - (int64_t)u);
}

// Depuis memoriserHeureRtc (loop, toutes les 15 s, horloge réglée) : repère exact de ce démarrage, une seule fois
static void noterRepereCeDemarrage() {
  if (repereExactNote) return;
  repereExactNote = true;
  RepereDemarrage r;
  r.boot = bootId;
  r.uptime = secondesDepuisDemarrage();
  r.epoch = (uint32_t)time(nullptr);
  r.suivant = 0;
  noterRepere(r);
}

// Appelée par esp_restart (tous les redémarrages voulus : mise à jour, récupération, commande reboot…), juste avant :
// fin du démarrage en RTC, et en NVS si ce démarrage n'est pas encore daté (une mise à jour peut déplacer la mémoire
// RTC : la NVS, elle, reste lisible par la nouvelle version). Pertes cumulées enregistrées.
static void finDemarrageLogiciel() {
  noterFinDemarrage();
  if (!repereExactNote && nbLignesAttente > 0) {
    uint32_t fin[2] = {bootId, secondesDepuisDemarrage()};
    prefs.putBytes("fin_dem", fin, sizeof(fin));
  }
  sauverPertes();
}

// Au démarrage (setup, après chargerConfig et bootId) : relit repères et pertes, et relie le démarrage précédent à
// celui-ci s'il s'est terminé par un redémarrage logiciel sans avoir été daté.
void initialiserReperes() {
  memset(reperes, 0, sizeof(reperes));
  if (prefs.getBytesLength("reperes") == sizeof(reperes)) prefs.getBytes("reperes", reperes, sizeof(reperes));
  chargerPertes();
  const FinDemarrage f = finDemarrage;
  finDemarrage.marque = 0;
  uint32_t finNvs[2] = {0, 0};
  const bool avecFinNvs = prefs.getBytesLength("fin_dem") == sizeof(finNvs);
  if (avecFinNvs) {
    prefs.getBytes("fin_dem", finNvs, sizeof(finNvs));
    prefs.remove("fin_dem");
  }
  const esp_reset_reason_t r = esp_reset_reason();
  const bool logiciel = (r == ESP_RST_SW || r == ESP_RST_PANIC || r == ESP_RST_INT_WDT || r == ESP_RST_TASK_WDT || r == ESP_RST_WDT);
  uint32_t precedent = 0, finPrecedent = 0;
  if (logiciel && f.marque == MARQUE_FIN_DEMARRAGE && f.somme == sommeFinDemarrage(f)) {
    precedent = f.boot;   // la plus précise (mise à jour chaque seconde)
    finPrecedent = f.secondes;
  } else if (r == ESP_RST_SW && avecFinNvs) {
    precedent = finNvs[0];   // mise à jour qui a déplacé la mémoire RTC : écrite par finDemarrageLogiciel
    finPrecedent = finNvs[1];
  }
  if (precedent != 0 && precedent != bootId && !repereExact(precedent)) {
    RepereDemarrage l;
    l.boot = precedent;
    l.uptime = finPrecedent;
    l.epoch = 0;
    l.suivant = bootId;
    noterRepere(l);
  }
  esp_register_shutdown_handler(finDemarrageLogiciel);
}

// =====================================================================
// ENVOI DIRECT AU SERVEUR AIRCARTO
// =====================================================================
// Secondes écoulées entre la mesure et maintenant.
//   >= 0 : l'âge
//   -1   : impossible à connaître (mesure d'un démarrage précédent, faite sans heure NTP)
//   -2   : connaissable bientôt (mesure d'un démarrage précédent, l'heure NTP n'est pas encore arrivée)
long ageDepuis(uint32_t u, uint32_t e, uint32_t b) {
  if (b == bootId) {  // même démarrage : l'uptime suffit
    // millis() repasse à 0 au bout de ~49,7 jours : millis()/1000 repart alors de 0 après 4 294 967 s.
    // Sans ce cas, une mesure prise juste avant ce passage donnait un âge négatif et était abandonnée
    // (toutes celles d'une coupure Wi-Fi qui le chevauche, vu en simulation).
    uint32_t maintenantS = millis() / 1000UL;
    if (maintenantS >= u) return (long)(maintenantS - u);
    return (long)(maintenantS + (0xFFFFFFFFUL / 1000UL - u));
  }
  if (e == 0) {   // démarrage précédent sans heure : daté par son repère, s'il en a un (voir REPÈRES D'HEURE)
    if (indiceRepere(b) < 0) return -1;
    if (!heureValide()) return -2;   // (un lien se résout par l'heure du démarrage en cours)
    const int64_t h = heureDuDemarrage(b, u);
    if (h < 1700000000LL || h > 4102444800LL) return -1;   // chaîne rompue (repère sorti du tableau) ou incohérente
    e = (uint32_t)h;
  }
  if (!heureValide()) return -2;
  uint32_t maintenant = (uint32_t)time(nullptr);
  return (maintenant >= e) ? (long)(maintenant - e) : 0;
}
// Âge d'une ligne stockée en texte (_u, _e, _b) ou d'une mesure binaire
long calculerAge(JsonDocument &doc) {
  return ageDepuis(doc["_u"] | 0UL, doc["_e"] | 0UL, doc["_b"] | 0UL);
}
long ageReleve(const Releve &m) { return ageDepuis(m.uptime, m.epoch, m.boot); }

#if AIRCARTO_HTTPS || CONSOLE_DISTANTE
// Verrou mutexTls (une seule connexion HTTPS à la fois) : pris en attendant ms au plus (vrai aussi s'il n'existe pas), rendu.
// verrouTlsDemande : vrai tant qu'une tâche attend le verrou HTTPS ; la tâche du relais, qui le garde entre deux échanges
// quand la console est ouverte, le rend alors à la fin de l'échange en cours (au lieu d'une série de durée fixe).
static volatile bool verrouTlsDemande = false;
static bool prendreVerrouTls(uint32_t ms) {
  if (!mutexTls) return true;
  verrouTlsDemande = true;
  const bool pris = xSemaphoreTake(mutexTls, pdMS_TO_TICKS(ms)) == pdTRUE;
  verrouTlsDemande = false;
  if (pris) diagNoterAction(ACTION_VERROU_TLS_PRIS, 0);
  return pris;
}
static void rendreVerrouTls() {
  if (!mutexTls) return;
  diagNoterAction(ACTION_VERROU_TLS_RENDU, 0);
  xSemaphoreGive(mutexTls);
}
// Échange HTTPS reporté faute de mémoire : message commun à AirCarto et au relais (debut = qui reporte quoi).
static void signalerMemoireTls(const char* debut) {
  Console.printf("%smémoire insuffisante pour HTTPS (libre %u, plus grand bloc %u octets, réserve %u/%u).\n", debut,
                 (unsigned)heap_caps_get_free_size(MALLOC_CAP_8BIT | MALLOC_CAP_INTERNAL),
                 (unsigned)heap_caps_get_largest_free_block(MALLOC_CAP_8BIT | MALLOC_CAP_INTERNAL),
                 (unsigned)tamponsTlsLibres(), (unsigned)nbTamponsTls);
}
#endif

// Heure du serveur en texte : « 2026-12-01T10:15:30Z » (ISO 8601, fraction de seconde et décalage facultatifs) ou
// un nombre de secondes (ou de millisecondes) écrit en chiffres. Renvoie false si le texte n'est pas reconnu.
bool epochDepuisTexte(const char* s, int64_t &t) {
  if (s == nullptr) return false;
  while (*s == ' ') s++;
  if (*s == 0) return false;
  bool chiffres = true;
  for (const char* p = s; *p; p++) if (*p < '0' || *p > '9') { chiffres = false; break; }
  if (chiffres) {
    if (strlen(s) > 15) return false;
    t = strtoll(s, nullptr, 10);
    if (t > 100000000000LL) t /= 1000;   // millisecondes
    return true;
  }
  int a = 0; unsigned m = 0, j = 0, h = 0, mi = 0, sec = 0; int lus = 0;
  if (sscanf(s, "%d-%u-%u%*c%u:%u:%u%n", &a, &m, &j, &h, &mi, &sec, &lus) != 6 || lus <= 0) return false;
  if (a < 1970 || a > 2200 || m < 1 || m > 12 || j < 1 || j > 31 || h > 23 || mi > 59 || sec > 60) return false;
  t = joursDepuis1970(a, m, j) * 86400LL + (int64_t)h * 3600 + (int64_t)mi * 60 + sec;
  const char* r = s + lus;
  if (*r == '.') { r++; while (*r >= '0' && *r <= '9') r++; }                  // fraction de seconde : ignorée
  if (*r == '+' || *r == '-') {                                                  // décalage : « +02:00 », « -0500 »
    int signe = (*r == '-') ? -1 : 1;
    unsigned dh = 0, dm = 0;
    if (sscanf(r + 1, "%2u:%2u", &dh, &dm) < 1 && sscanf(r + 1, "%2u%2u", &dh, &dm) < 1) return false;
    if (dh > 14 || dm > 59) return false;
    t -= (int64_t)signe * ((int64_t)dh * 3600 + (int64_t)dm * 60);
    r++;
    while ((*r >= '0' && *r <= '9') || *r == ':') r++;
  } else if (*r == 'Z' || *r == 'z') {
    r++;
  }
  while (*r == ' ') r++;
  return *r == 0;   // tout autre reste (« UTC+9 », « CET »…) : texte refusé plutôt qu'une heure fausse
}

// Pas d'heure NTP (réseau qui bloque le NTP, démarrage récent) : les mesures stockées d'un démarrage précédent ne
// peuvent pas être datées, donc ne partent pas. Les réponses d'AirCarto, reçues en HTTPS authentifié (contrairement au
// NTP), contiennent l'heure du serveur (server_time) : elle règle l'horloge, à une ou deux secondes près (durée de la
// réponse). Jamais utilisée si l'heure est déjà valide, et refusée si elle est antérieure à la compilation du programme
// ou après 2100.
void reglerHeureDepuisServeur(JsonVariant v) {
  int64_t t = 0;
  bool ok = false;
  if (v.is<const char*>()) {
    ok = epochDepuisTexte(v.as<const char*>(), t);
  } else {   // nombre de secondes (cas réel d'AirCarto : 1796137982) ; absent ou autre type : as<double>() donne 0
    double d = v.as<double>();
    if (d > 1e11) d /= 1000.0;   // millisecondes
    t = (int64_t)d;
    ok = d > 0;
  }
  int64_t ref = secondesCompilation();
  if (ref < 1700000000LL) ref = 1700000000LL;
  static bool signale = false;
  if (!ok || t < ref || t > 4102444800LL) {
    if (!signale) {
      signale = true;
      Console.println("Pas d'heure NTP, et la réponse d'AirCarto n'a pas d'heure exploitable (server_time) : mesures stockées en attente.");
    }
    return;
  }
  struct timeval tv;
  tv.tv_sec = (time_t)t;
  tv.tv_usec = 0;
  settimeofday(&tv, nullptr);
  sourceHeure = HEURE_SERVEUR;
  Console.println("Horloge réglée d'après la réponse d'AirCarto (server_time).");
}

// Maintien de l'horloge sur celle du serveur (plus de NTP : un serveur du « pool » faux avait décalé la carte de
// 30 min, mesures datées 1834 s dans le futur et lots refusés). La réponse d'AirCarto (HTTPS authentifié) porte l'heure
// du serveur. À chaque réponse, si l'écart dépasse
// ECART_HORLOGE_MAX_S, l'horloge est remise à l'heure du serveur (même bornes de sécurité que reglerHeureDepuisServeur).
// Le texte d'un refus (« heure serveur : 1796643277 ») sert aussi quand le JSON n'a pas de server_time.
static const int64_t ECART_HORLOGE_MAX_S = 5;   // sans NTP, c'est le serveur qui fait foi : on suit dès 5 s d'écart (durée de la réponse ~1-2 s)
void corrigerHorlogeDepuisServeur(JsonVariant v, const String &corps, const char* source = "serveur") {
  if (!heureValide()) return;   // sans heure valide : reglerHeureDepuisServeur s'en charge
  int64_t t = 0;
  if (v.is<const char*>()) {
    if (!epochDepuisTexte(v.as<const char*>(), t)) t = 0;
  } else {
    double d = v.as<double>();
    if (d > 1e11) d /= 1000.0;
    t = (int64_t)d;
  }
  if (t <= 0) {   // pas de server_time dans le JSON : « heure serveur : <secondes> » dans le message de refus
    int i = corps.indexOf("heure serveur : ");
    if (i >= 0) t = (int64_t)corps.substring(i + 16).toInt();
  }
  int64_t ref = secondesCompilation();
  if (ref < 1700000000LL) ref = 1700000000LL;
  if (t < ref || t > 4102444800LL) return;
  const int64_t ecart = (int64_t)time(nullptr) - t;
  const bool venaitDuTerminal = (sourceHeure == HEURE_TERMINAL);
  sourceHeure = HEURE_SERVEUR;   // l'heure de la carte est confirmée (ou corrigée ci-dessous) par le serveur
  if (ecart > -ECART_HORLOGE_MAX_S && ecart < ECART_HORLOGE_MAX_S) {
    if (venaitDuTerminal) Console.printf("Heure du téléphone confirmée par %s (écart %ld s).\n", source, (long)ecart);
    return;
  }
  struct timeval tv;
  tv.tv_sec = (time_t)t;
  tv.tv_usec = 0;
  settimeofday(&tv, nullptr);
  // repère de ce démarrage réécrit avec la bonne heure (loop) ; toujours quand l'heure venait d'un téléphone
  if (ecart > 30 || ecart < -30 || venaitDuTerminal) repereExactNote = false;
  Console.printf("Horloge corrigée de %ld s d'après %s (la carte %s de %ld s, uptime %lu s).\n", (long)-ecart, source,
                 venaitDuTerminal ? "réglée par le téléphone avançait" : "avançait", (long)ecart, (unsigned long)(millis() / 1000UL));
}

// ---------- Commande « heure » : l'heure d'un téléphone ou d'un ordinateur (Bluetooth, câble USB) ----------
// La carte n'a ni pile d'horloge ni NTP : sans Internet au démarrage, ses mesures n'ont pas d'heure. Un téléphone
// appairé (ou un ordinateur au câble USB) peut la lui donner :
//   heure                          heure de la carte et sa provenance
//   heure <secondes>               heure UTC en secondes depuis 1970 (ou millisecondes) : envoyée par la page Bluetooth
//                                  du site à chaque connexion ; aussi « heure 2026-12-19T20:31:00+01:00 » (ISO 8601)
//   heure jj/mm/aaaa hh:mm[:ss]    à taper à la main, heure de France (heure d'été comprise)
// Elle règle l'horloge comme l'heure du serveur (settimeofday) : les mesures de ce démarrage restées sans heure sont
// datées par leur durée de fonctionnement, le repère de ce démarrage est noté (memoriserHeureRtc, loop), et les
// démarrages précédents reliés à celui-ci le sont aussi (REPÈRES D'HEURE PAR DÉMARRAGE).
// Elle ne remplace JAMAIS une heure du serveur (ni celle reprise après un redémarrage) : seulement une horloge pas
// réglée, ou réglée par un téléphone. Bornes : pas avant la compilation du programme, pas après 2100. Elle ne sert pas
// au contrôle des certificats (certificatsALaDate) et la première réponse d'AirCarto ou du relais la remplace.
// Aucune allocation : lecture directe du texte de la commande.
bool commandeHeureForme(const String &bas) {
  return bas == "heure" || (bas.startsWith("heure ") && bas.length() <= 40);
}

// « jj/mm/aaaa hh:mm[:ss] », heure de France -> secondes UTC ; faux si la forme ou les valeurs sont fausses.
static bool epochDepuisDateFrance(const char* s, int64_t &t) {
  unsigned j = 0, m = 0, a = 0, h = 0, mi = 0, sec = 0;
  int lus = 0;
  if (sscanf(s, "%u/%u/%u %u:%u%n", &j, &m, &a, &h, &mi, &lus) != 5 || lus <= 0) return false;
  const char* r = s + lus;
  if (*r == ':') {
    int l2 = 0;
    if (sscanf(r + 1, "%u%n", &sec, &l2) != 1 || l2 <= 0 || l2 > 2) return false;
    r += 1 + l2;
  }
  while (*r == ' ') r++;
  if (*r != 0 || a < 2000 || a > 2099 || m < 1 || m > 12 || j < 1 || j > 31 || h > 23 || mi > 59 || sec > 59) return false;
  struct tm lt = {};
  lt.tm_year = (int)a - 1900; lt.tm_mon = (int)m - 1; lt.tm_mday = (int)j;
  lt.tm_hour = (int)h; lt.tm_min = (int)mi; lt.tm_sec = (int)sec;
  lt.tm_isdst = -1;   // heure d'été ou d'hiver : d'après la date (fuseau TZ_FRANCE, réglé au démarrage)
  const time_t r2 = mktime(&lt);
  if (r2 == (time_t)-1 || lt.tm_mday != (int)j) return false;   // 31/02 : mktime passerait au mois suivant
  t = (int64_t)r2;
  return true;
}

static const char* texteSourceHeure() {
  switch (sourceHeure) {
    case HEURE_SERVEUR:  return "par le serveur (AirCarto ou le relais)";
    case HEURE_REPRISE:  return "reprise après le redémarrage, en attente du serveur";
    case HEURE_TERMINAL: return "par un téléphone ou un ordinateur, en attente du serveur";
    default:             return "?";
  }
}

void commandeHeure(const String &bas) {
  char d[24];
  if (bas == "heure") {
    if (!heureValide()) {
      Console.printf("Heure de la carte : PAS RÉGLÉE (démarrée sans Internet), %u mesure(s) en attente. "
                     "Pour la donner : heure jj/mm/aaaa hh:mm (heure de France), ou la page Bluetooth du site (envoi automatique).\n",
                     (unsigned)nbLignesAttente);
    } else {
      texteEpochFrance(d, sizeof(d), (int64_t)time(nullptr));
      Console.printf("Heure de la carte : %s (France), réglée %s.\n", d, texteSourceHeure());
    }
    return;
  }
  const char* arg = bas.c_str() + 6;   // après « heure »
  while (*arg == ' ') arg++;
  int64_t t = 0;
  const bool lue = strchr(arg, '/') != nullptr ? epochDepuisDateFrance(arg, t) : epochDepuisTexte(arg, t);
  if (!lue) {
    Console.println("heure : forme inconnue. heure | heure jj/mm/aaaa hh:mm[:ss] (heure de France) | heure <secondes UTC depuis 1970>");
    return;
  }
  int64_t ref = secondesCompilation();
  if (ref < 1700000000LL) ref = 1700000000LL;
  if (t < ref || t > 4102444800LL) {
    texteEpochFrance(d, sizeof(d), t);
    Console.printf("heure : %s refusée (avant la compilation du programme ou après 2100). L'horloge du téléphone est-elle juste ?\n", d);
    return;
  }
  const char* qui = (sourceCommande == SOURCE_BLUETOOTH) ? "le téléphone (Bluetooth)" : "l'ordinateur (câble USB)";
  const bool dejaReglee = heureValide();
  int64_t ecart = dejaReglee ? (int64_t)time(nullptr) - t : 0;   // > 0 : la carte avance sur le terminal
  ecart = constrain(ecart, (int64_t)-2000000000LL, (int64_t)2000000000LL);   // %ld (32 bits) : valeur bornée
  if (dejaReglee && sourceHeure != HEURE_TERMINAL) {
    // Heure du serveur (ou reprise) : elle fait foi. L'écart renseigne quand même sur l'horloge du téléphone.
    Console.printf("Heure de %s non utilisée : la carte est déjà à l'heure, réglée %s (écart %ld s).\n", qui,
                   texteSourceHeure(), (long)ecart);
    return;
  }
  if (dejaReglee && ecart > -2 && ecart < 2) {
    Console.printf("Heure de la carte déjà réglée par un terminal, écart %ld s avec %s : rien à changer.\n", (long)ecart, qui);
    return;
  }
  struct timeval tv;
  tv.tv_sec = (time_t)t;
  tv.tv_usec = 0;
  settimeofday(&tv, nullptr);
  sourceHeure = HEURE_TERMINAL;
  repereExactNote = false;   // repère de ce démarrage (ré)écrit par loop avec cette heure
  texteEpochFrance(d, sizeof(d), t);
  if (dejaReglee) Console.printf("Horloge corrigée de %ld s d'après %s : %s (France).\n", (long)-ecart, qui, d);
  else Console.printf("Horloge réglée d'après %s : %s (France). Les mesures sans heure de ce démarrage sont datées "
                      "(%u en attente) ; AirCarto ou le relais la remplaceront dès leur première réponse.\n", qui, d, (unsigned)nbLignesAttente);
}

// Un POST ; la réponse du serveur décide de la suite
// payload : le JSON complet (un envoi seul). flux / tailleFlux : un lot fabriqué PENDANT l'envoi (FluxLot) : HTTPClient
// établit d'abord la connexion HTTPS, puis lit le flux ; payload est alors ignoré.
#if AIRCARTO_HTTPS
// Créneau HTTPS pour AirCarto : une seule connexion HTTPS à la fois, donc si le relais en utilise une, on attend qu'il
// finisse (5 s au plus, bien en dessous du watchdog). Puis HTTPS demande ~26 Ko de mémoire générale, 14 Ko pour une
// reprise de session (memoireTlsOK). Sinon : on
// réessaie au créneau suivant, sans compter un échec (la mesure est gardée). PUSH_OK : verrou pris (à rendre).
static ResultatPush prendreCreneauAircarto() {
  reportMemoire = false;
  if (!prendreVerrouTls(5000)) {
    tDernierPush = millis();
    dejaPoste = true;
    nbReportsMemoire++;
    LOG("Envoi reporté : une autre connexion HTTPS est en cours.\n");
    return PUSH_REPORTE;     // ce n'est pas un échec d'envoi : le témoin du serveur reste tel quel
  }
  // Le relais vient souvent de rendre le verrou : sa connexion se défait encore (tampons Wi-Fi et TCP rendus dans la
  // seconde). On laisse jusqu'à 2 s à la mémoire pour revenir, verrou gardé (personne d'autre ne commence de poignée
  // de main), plutôt que de partir trop tôt et d'échouer, ou de reporter de 10 s pour un manque passager.
  const bool reprise = clientAircarto.repriseProbable();
  bool memoireOK = memoireTlsOK(0, reprise);
  for (uint8_t i = 0; !memoireOK && i < 9; i++) {
    vTaskDelay(pdMS_TO_TICKS(200));
    memoireOK = memoireTlsOK(0, reprise);
  }
  memoireOK = memoirePourConnexion(clientAircarto);   // (compte les reports de suite ; essai forcé si besoin)
  if (!memoireOK) {
    rendreVerrouTls();
    tDernierPush = millis();
    dejaPoste = true;
    nbReportsMemoire++;
    reportMemoire = true;
    if (verbose) signalerMemoireTls("Envoi reporté : ");
    return PUSH_REPORTE;
  }
  return PUSH_OK;
}
#endif

// verrouPris : l'appelant a déjà pris le créneau HTTPS (prendreCreneauAircarto), c'est le cas d'un lot, préparé sous le
// verrou pour ne jamais lire la flash ni fabriquer de JSON pendant la poignée de main du relais.
ResultatPush posterAuServeur(const String &payload, Stream *flux = nullptr, size_t tailleFlux = 0, bool verrouPris = false) {
  // Le serveur compte 10 s entre le début de deux requêtes : on note l'heure AVANT l'envoi
  // (avant, elle était notée après la réponse : la durée du POST s'ajoutait à chaque créneau).
  tDernierPush = millis();
  dejaPoste = true;
  reportMemoire = false;
#if AIRCARTO_HTTPS
  if (!verrouPris) {
    const ResultatPush p = prendreCreneauAircarto();
    if (p != PUSH_OK) return p;
  }
#else
  (void)verrouPris;
#endif
  // Un POST vers le serveur, avec des délais courts pour ne pas bloquer longtemps la tâche d'envoi.
  // Une connexion par envoi (setReuse(false)) : rien ne reste en attente dans la connexion d'un envoi à l'autre.
  HTTPClient http;
  http.setConnectTimeout(4000);
  http.setTimeout(5000);
  http.setReuse(false);
  int code = HTTPC_ERROR_CONNECTION_REFUSED;
  String corps;
#if AIRCARTO_HTTPS
  // clientAircarto vérifie certificat, nom du serveur et date à l'ouverture (ClientTlsDate) : la clé part après.
  bool pret = http.begin(clientAircarto, URL_SERVEUR);
#else
  bool pret = http.begin(URL_SERVEUR);
#endif
  if (pret) {
    // En-têtes : le contenu est du JSON, et la clé du groupe identifie la station auprès du serveur.
    http.addHeader("Content-Type", "application/json");
    http.addHeader("X-Group-Key", lireCle());

    if (flux) LOG("Envoi d'un lot : %u octets (fabriqués pendant l'envoi)\n", (unsigned)tailleFlux);
    else if (payload.length() > 600) LOG("Envoi d'un lot : %.300s... (%u octets)\n", payload.c_str(), (unsigned)payload.length());
    else LOG("Envoi : %s\n", payload.c_str());
    // Envoie la requête. code = code HTTP du serveur (200 = OK, 401 = clé refusée...) ou valeur négative si le réseau a échoué.
#if AIRCARTO_HTTPS
    clientAircarto.tOuverture = 0;
#endif
    code = flux ? http.sendRequest("POST", flux, tailleFlux) : http.POST(payload);
#if AIRCARTO_HTTPS
    // Le serveur compte ses 10 s à l'ARRIVÉE de la requête, c.-à-d. à la fin de la poignée de main HTTPS, dont la
    // durée varie (0,5 à 3 s). Comptées depuis le début, deux requêtes pouvaient arriver à moins de 10 s d'écart
    // (refus 429, mesure mise de côté). On compte donc depuis la fin de la poignée de main.
    if (clientAircarto.tOuverture != 0) tDernierPush = clientAircarto.tOuverture;
#endif
    if (code > 0) corps = lireReponse(http, REPONSE_MAX_OCTETS);   // quelques centaines d'octets attendus
  }
  http.end();
#if AIRCARTO_HTTPS
  clientAircarto.stop();   // (déjà fait par http.end, sauf si la connexion a échoué avant)
  rendreVerrouTls();
#endif
  dernierCodeHttp = code;

  if (code <= 0) {  // Pas de réponse : Wi-Fi, serveur injoignable, ou certificat du serveur refusé
    char err[96] = "";
    clientAircarto.lastError(err, sizeof(err));
    LOG("Échec de l'envoi : %s%s%s\n", HTTPClient::errorToString(code).c_str(), err[0] ? " | dernière erreur TLS : " : "", err);
    // Poignée de main HTTPS sans assez de mémoire (« BIGNUM - Memory allocation failed », « Allocation of memory
    // failed »…) : ni le Wi-Fi ni le serveur ne sont en cause. Traité comme un report faute de mémoire : pas de compte
    // d'échecs (qui finirait par relancer le Wi-Fi pour rien). La taille du lot n'y est pour rien (il est fabriqué au fil
    // de l'envoi) : elle ne change pas.
    // La mémoire a vraiment manqué en pleine poignée de main : 20 s de répit (au lieu de 10) pour que le Wi-Fi rende ses
    // tampons de réception et que le relais finisse, avant une nouvelle poignée de main.
    if (strstr(err, "lloc") != nullptr) {
      nbReportsMemoire++;
      reportMemoire = true;
      etatEnvoi = 2;
      tPasAvant = (millis() + 20000UL) | 1UL;
      return PUSH_REPORTE;
    }
    echecsPush++; etatEnvoi = 2;
    // Le Wi-Fi se dit connecté mais rien ne passe (bail DHCP perdu, borne qui a changé de clé…) : gererWiFi ne le
    // voit pas (WiFi.status() reste « connecté »). Après quelques échecs de suite, on refait la connexion.
    // (et seulement si AUCUNE réponse n'est venue depuis RECONNEXION_APRES_SILENCE_MS : un « connexion refusée » passager côté
    // serveur ne justifie pas de défaire le Wi-Fi, et chaque coupure est un risque pour la pile réseau)
    if (reseauOK()) {
      if (echecsReseauConnecte < 255) echecsReseauConnecte++;   // (plafonné : le compte attend maintenant la fin du silence)
      if (echecsReseauConnecte >= ECHECS_AVANT_RECONNEXION && millis() - tDerniereReponse >= RECONNEXION_APRES_SILENCE_MS) {
        echecsReseauConnecte = 0;
        demandeReconnexion = true;
      }
    }
    return PUSH_REESSAYER;
  }
  echecsReseauConnecte = 0;
  tDerniereReponse = millis();
  LOG("Réponse HTTP %d\n", code);
  LOG("%s\n", corps.c_str());  // le message du serveur dit quoi corriger

  // Le serveur répond en JSON ; next_push_in_s = délai à respecter avant le prochain envoi.
  JsonDocument rep;
  long suivant = 0;
  if (!deserializeJson(rep, corps)) suivant = rep["next_push_in_s"] | 0L;
  corrigerHorlogeDepuisServeur(rep["server_time"].as<JsonVariant>(), corps, "AirCarto");   // réponse ou refus : l'heure du serveur recoupe le NTP
  // une réponse aberrante (2 jours…) suspendait les envois d'autant : on plafonne
  suivant = constrain(suivant, 0L, (long)(ATTENTE_SERVEUR_MAX_MS / 1000UL));

  // Succès : on respecte le délai demandé par le serveur (next_push_in_s). La marge au-dessus diminue
  // doucement tant que le serveur ne refuse rien (10 succès de suite : -100 ms).
  if (code >= 200 && code < 300) {
    echecsPush = 0;
    if (cleInvalide) Console.println("Clé acceptée de nouveau : envois repris.");
    cleInvalide = false;
    ecartMinMs = max(ECART_PUSH_MIN_MS, (unsigned long)suivant * 1000UL);
    if (++succesDeSuite >= 10) {
      succesDeSuite = 0;
      if (margePushMs >= MARGE_PUSH_MIN_MS + 100) margePushMs -= 100;
    }
    etatEnvoi = 1;
    if (!heureValide()) reglerHeureDepuisServeur(rep["server_time"].as<JsonVariant>());   // pas de NTP : l'heure du serveur dépanne
    return PUSH_OK;
  }
  succesDeSuite = 0;
  if (code == 401) {  // clé absente, fausse, révoquée ou expirée… ou refus passager du serveur
    // Avant : arrêt DÉFINITIF des envois jusqu'au prochain démarrage. Un seul 401 passager (maintenance du serveur)
    // bloquait donc tout pendant des jours. Maintenant : nouvel essai toutes les 15 min, mesures gardées en mémoire.
    if (!cleInvalide) Console.println("Clé refusée : envois suspendus, nouvel essai toutes les 15 min (mesures gardées en mémoire). Vérifiez 'set cle ...'.");
    cleInvalide = true;
    tCleRefusee = millis();
    etatEnvoi = 3;
    return PUSH_CLE_INVALIDE;
  }
  if (code == 429) {  // envoi trop rapproché : on agrandit la marge (ce n'est pas une panne : pas d'espacement progressif)
    margePushMs = min(margePushMs + 500, MARGE_PUSH_MAX_MS);
    // Le serveur dit exactement combien attendre (retry_after_s) : le prochain envoi part à ce moment-là, pas avant.
    long attente = rep["retry_after_s"] | 0L;
    attente = constrain(attente, 0L, (long)(ATTENTE_SERVEUR_MAX_MS / 1000UL));
    if (attente > 0) tPasAvant = (millis() + (unsigned long)attente * 1000UL) | 1UL;
    if (suivant > 0) ecartMinMs = max(ECART_PUSH_MIN_MS, (unsigned long)suivant * 1000UL);
    etatEnvoi = 2;
    return PUSH_REPORTE;     // mesure valable, juste trop tôt : elle repart au moment indiqué
  }
  if (code == 400 || code == 413) {  // cette mesure (ou ce lot) est refusée : la renvoyer telle quelle ne servirait à rien
    const char* msg = rep["message"] | "";
    snprintf(messageRefus, sizeof(messageRefus), "%s", msg);
    etatEnvoi = 3;
    return PUSH_REJETE;
  }
  // 404, 405, 5xx... : problème d'URL ou de serveur, pas de la mesure : on la garde
  echecsPush++;
  etatEnvoi = (code >= 500) ? 2 : 3;
  return PUSH_REESSAYER;
}

// Prépare une ligne stockée (retire les métadonnées, ajoute x_age_s) et l'envoie
ResultatPush envoyerLigne(const String &ligne) {
  JsonDocument doc;
  if (deserializeJson(doc, ligne)) {
    LOG("Ligne illisible : abandonnée.\n");
    compterPerte(PERTE_ABIMEE, 1);
    return PUSH_INVALIDE;
  }
  long age = calculerAge(doc);
  if (age == -2) {  // l'heure NTP va arriver : on garde la ligne et on réessaiera, on ne la jette pas
    unsigned long now = millis();
    if (tAttenteHeure == 0) tAttenteHeure = now;
    if (now - tAttenteHeure < ATTENTE_HEURE_MAX_MS) return PUSH_ATTENDRE;
    LOG("Heure NTP absente depuis trop longtemps : mesure abandonnée.\n");  // tAttenteHeure reste armé : les suivantes suivent sans attendre
    compterPerte(PERTE_SANS_HEURE, 1);
    return PUSH_INVALIDE;
  }
  tAttenteHeure = 0;
  if (age < 0) {
    // Mesure prise lors d'un démarrage précédent qui n'a jamais eu l'heure (courant coupé avant le retour du
    // Wi-Fi) : impossible de la dater. On le signale toujours (pas seulement en verbose) : c'est une perte.
    if (nbSansHeure++ == 0) Console.println("Mesures d'un démarrage précédent sans heure (pas de Wi-Fi avant la coupure) : impossibles à dater, abandonnées.");
    compterPerte(PERTE_SANS_HEURE, 1);
    return PUSH_INVALIDE;
  }
  doc.remove("_u"); doc.remove("_e"); doc.remove("_b");
  doc["x_age_s"] = age;
  String payload;
  serializeJson(doc, payload);
  return posterAuServeur(payload);
}

// Valeur arrondie au dixième, en entier : ligneDepuisMesure redonne exactement arrondi1(v) (même calcul en float)
static int32_t enDixiemes(float v) { return (int32_t)roundf(v * 10.0f); }

// Fabrique la mesure de la période écoulée (moyennes, pics, état de la carte), puis remet les agrégats à zéro.
// Un champ hors bornes est omis : un seul champ invalide ferait refuser toute la requête par le serveur.
bool mesurerPeriode(Releve &m) {
  bool aCO2 = (agCO2.n > 0);
  bool aPM = (agPM25.n > 0);
  if (!aCO2 && !aPM) return false;

  m = Releve();
  m.uptime = millis() / 1000;
  if (reseauOK()) {
    int rssi = WiFi.RSSI();
    if (rssi >= -120 && rssi <= 0) { m.rssi = (int8_t)rssi; m.champs |= CH_RSSI; }
  }
  m.heap = ESP.getFreeHeap() + octetsReserveLibres();   // disponible, réserve HTTPS libre comprise (comme avant)

  // CO2 : moyenne de la période (co2) et pic (x_co2_max).
  if (aCO2) {
    float moy = agCO2.somme / agCO2.n;
    if (dansBornes("co2", moy, 0, 10000)) { m.co2 = (uint16_t)(int)(moy + 0.5f); m.champs |= CH_CO2; }
    if (dansBornes("x_co2_max", agCO2.maxi, 0, 10000)) { m.co2Max = (uint16_t)(int)agCO2.maxi; m.champs |= CH_CO2_MAX; }
  }
  // Particules : moyennes PM1 / PM2.5 / PM10, pic de PM2.5, état du NextPM et sa température / humidité.
  if (aPM) {
    // même nom pour le champ et pour le message de dansBornes (champ omis hors bornes)
    auto pm = [&m](const char* nom, float v, uint16_t &dest, uint16_t bit) {
      if (dansBornes(nom, v, 0, 1000)) { dest = (uint16_t)enDixiemes(v); m.champs |= bit; }
    };
    pm("pm1", agPM1.somme / agPM1.n, m.pm1, CH_PM1);
    pm("pm25", agPM25.somme / agPM25.n, m.pm25, CH_PM25);
    pm("pm10", agPM10.somme / agPM10.n, m.pm10, CH_PM10);
    pm("x_pm25_max", agPM25.maxi, m.pm25Max, CH_PM25_MAX);
    m.statutPm = statutPM;   // champ officiel d'AirCarto (0 à 255) : libère une place de champ x_
    m.champs |= CH_NPM;
    // Température et humidité internes du NextPM, en dixièmes signés. Un arrondi à « -0,0 » est gardé par un bit
    // (JSON identique). Au-delà de ±3000 : valeur absurde (capteur en panne), omise.
    auto signe = [&m](const char* nom, float v, int16_t &dest, uint16_t bit, uint16_t bitZn) {
      if (isnan(v) || !dansBornes(nom, v, -3000, 3000)) return;
      float r = roundf(v * 10.0f);
      dest = (int16_t)r;
      m.champs |= bit;
      if (dest == 0 && signbit(r)) m.champs |= bitZn;
    };
    signe("x_temp_pm", tempPM, m.tempPm, CH_TEMP, CH_TEMP_ZN);
    signe("x_hum_pm", humPM, m.humPm, CH_HUM, CH_HUM_ZN);
  }
  // Classes de taille lues depuis la mesure précédente (une fois par minute) : portées par cette mesure seulement.
  if (classesNouvelles && etatClasses == CLASSES_ACTIVES) {
    memcpy(m.classes, classesNextPM, sizeof(m.classes));
    m.champs |= CH_CLASSES;
  }
  classesNouvelles = false;
  // Valeurs gardées dans la mesure en mémoire vive, mais plus envoyées à AirCarto (voir champsReleve) ni rangées en flash :
  // alimentation, aération détectée, % du temps au-dessus de 1000 ppm, cause du dernier redémarrage.
  if (estSurSecteur) m.champs |= CH_ALIM;
  if (aerationPeriode) m.champs |= CH_AERATION;
  if (nCO2Total > 0) { m.pctCo2 = (uint16_t)enDixiemes(100.0f * nCO2Haut / nCO2Total); m.champs |= CH_PCT; }
  m.reset = (uint8_t)esp_reset_reason();
  // Quand la mesure a été faite (métadonnées internes, retirées avant l'envoi)
  m.epoch = heureValide() ? (uint32_t)time(nullptr) : (uint32_t)0;
  m.boot = bootId;

  agregatRaz(agCO2); agregatRaz(agPM1); agregatRaz(agPM25); agregatRaz(agPM10);
  aerationPeriode = false;
  return true;
}

// Champs d'une mesure, dans l'ordre où ils partent vers AirCarto. Servent à la mesure seule (ligneDepuisMesure) et aux
// points d'un lot (pointDuLot) : même code, donc mêmes valeurs.
// Champs x_ (10 au plus par mesure, guide AirCarto) : x_temp_pm, x_hum_pm, les 5 classes de taille (une mesure par
// minute) et x_age_s ou x_retard_s ajouté à l'envoi : 8 au plus. Ne partent plus (inutilisés par le site, le relais et
// le calibrage ; l'écran les calcule lui-même) : x_co2_max, x_pm25_max, x_aeration, x_pct_co2_1000, x_alim, x_reset.
void champsReleve(JsonDocument &doc, const Releve &m) {
  // JsonString(nom, true) : clé gardée par adresse, sans copie (comme avec doc["..."]).
  auto entier = [&doc](const char* nom, int v) { doc[JsonString(nom, true)] = v; };
  auto positif = [&doc](const char* nom, uint32_t v) { doc[JsonString(nom, true)] = v; };
  auto dixieme = [&doc](const char* nom, int32_t n) { doc[JsonString(nom, true)] = (float)n / 10.0f; };
  auto dixiemeSigne = [&doc, &m](const char* nom, int16_t n, uint16_t bitZn) {
    doc[JsonString(nom, true)] = (n == 0 && (m.champs & bitZn)) ? -0.0f : (float)n / 10.0f;
  };
  auto a = [&m](uint16_t bit) { return (m.champs & bit) != 0; };
  // Champs standard attendus par AirCarto : uptime, signal Wi-Fi, mémoire libre, puis les mesures.
  positif("uptime", m.uptime);
  if (a(CH_RSSI)) entier("rssi", m.rssi);
  positif("heap", m.heap);
  if (a(CH_CO2)) entier("co2", m.co2);
  if (a(CH_PM1)) dixieme("pm1", m.pm1);
  if (a(CH_PM25)) dixieme("pm25", m.pm25);
  if (a(CH_PM10)) dixieme("pm10", m.pm10);
  if (a(CH_NPM)) entier("npm_status", m.statutPm);
  if (a(CH_TEMP)) dixiemeSigne("x_temp_pm", m.tempPm, CH_TEMP_ZN);
  if (a(CH_HUM)) dixiemeSigne("x_hum_pm", m.humPm, CH_HUM_ZN);
  // Classes de taille du NextPM (particules par litre), sauf si AirCarto les a refusées (voir couperClasses)
  if (a(CH_CLASSES) && etatClasses != CLASSES_REFUSEES) {
    static const char* const NOMS[5] = { "x_n03_05", "x_n05_1", "x_n1_25", "x_n25_5", "x_n5_10" };
    for (uint8_t i = 0; i < 5; i++) positif(NOMS[i], m.classes[i]);
  }
}

// Ligne JSON d'une mesure, telle qu'elle part vers AirCarto (envoyerLigne retire ensuite _u, _e, _b et ajoute x_age_s).
// Mêmes champs, même ordre et mêmes types qu'avant le stockage binaire : le serveur reçoit exactement la même chose.
void ligneDepuisMesure(const Releve &m, String &ligne) {
  JsonDocument doc;
  doc["device_id"] = deviceId;   // identifiant de la carte (adresse MAC), en tête
  champsReleve(doc, m);
  doc["_u"] = m.uptime;          // quand la mesure a été faite (métadonnées internes, retirées avant l'envoi)
  doc["_e"] = m.epoch;
  doc["_b"] = m.boot;
  ligne = "";
  ligne.reserve(400);
  serializeJson(doc, ligne);
}

// Un point d'un lot : sa date réelle (ts, secondes UNIX), ses champs, puis x_retard_s (secondes entre la mesure et son
// envoi, pour information : le serveur la date déjà par ts, rien à retrancher). Pas de device_id : il est en tête du lot.
void pointDuLot(JsonDocument &doc, const Releve &m, uint32_t ts, uint32_t retard) {
  doc.clear();
  doc["ts"] = ts;
  champsReleve(doc, m);
  doc["x_retard_s"] = retard;
}

// Retire la plus ancienne mesure déposée (mutexEnvoi déjà pris).
static void retirerPremierePendante() {
  for (uint8_t i = 1; i < nbPendantes; i++) pendantes[i - 1] = pendantes[i];
  nbPendantes--;
}

// loop() dépose la mesure ; la tâche d'envoi la prend (réseau, ou fichier hors ligne si pas de réseau)
void deposerMesure(const Releve &m) {
  xSemaphoreTake(mutexEnvoi, portMAX_DELAY);
  // la tâche d'envoi n'a rien traité depuis plusieurs périodes : on sacrifie la plus ancienne
  if (nbPendantes >= NB_PENDANTES) {
    retirerPremierePendante();
    compterPerte(PERTE_AUTRE, 1);
  }
  pendantes[nbPendantes++] = m;
  xSemaphoreGive(mutexEnvoi);
}

// Côté tâche d'envoi : remet en TÊTE une mesure fraîche dont l'envoi a été reporté (PUSH_REPORTE). Seulement s'il
// reste de la place pour la mesure suivante (sinon loop sacrifierait la plus ancienne) : sinon, false -> flash.
bool remettrePendante(const Releve &m) {
  bool ok = false;
  xSemaphoreTake(mutexEnvoi, portMAX_DELAY);
  if (nbPendantes < NB_PENDANTES - 1) {
    for (int i = nbPendantes; i > 0; i--) pendantes[i] = pendantes[i - 1];
    pendantes[0] = m;
    nbPendantes++;
    ok = true;
  }
  xSemaphoreGive(mutexEnvoi);
  return ok;
}

// Côté tâche d'envoi : prend la plus ancienne mesure déposée (false s'il n'y en a pas)
bool sortirPendante(Releve &m) {
  bool ok = false;
  xSemaphoreTake(mutexEnvoi, portMAX_DELAY);
  if (nbPendantes > 0) {
    m = pendantes[0];
    retirerPremierePendante();
    ok = true;
  }
  xSemaphoreGive(mutexEnvoi);
  return ok;
}

// Fin d'une période de mesure : la mesure est prête, la tâche d'envoi s'en occupe
void finaliserPeriode() {
#if MODE_DEMO
  return;  // les fausses valeurs ne partent jamais vers le serveur
#endif
  Releve m;
  if (!mesurerPeriode(m)) {
    LOG("Période sans mesure valide : rien à enregistrer.\n");
    return;
  }
  deposerMesure(m);
}

// Mesure refusée par le serveur (400 / 413) et retirée : avant, sans trace. Signalée la première fois, avec la raison.
static void noterRefus() {
  if (nbMesuresRefusees++ == 0)
    Console.printf("Mesure refusée par le serveur (%s) : retirée (comptée dans status).\n", messageRefus[0] ? messageRefus : "sans explication");
  compterPerte(PERTE_REFUSEE, 1);
}

// La mesure partait-elle avec les classes de taille ? (voir champsReleve)
static bool avecClasses(const Releve &m) {
  return (m.champs & CH_CLASSES) && etatClasses != CLASSES_REFUSEES;
}
// Le refus vient-il de l'heure de la mesure (« ts » dans le futur, trop ancien) et non des classes ? Dans ce cas les
// classes n'y sont pour rien : les couper les ferait disparaître jusqu'au redémarrage pour une simple erreur d'horloge.
static bool refusPourHeure() {
  return strstr(messageRefus, "\"ts\"") || strstr(messageRefus, "futur") || strstr(messageRefus, "heure serveur") ||
         strstr(messageRefus, "dans le pass");
}
// Refus 400 d'un envoi dont la mesure (fraîche, ou renvoyée seule) portait les classes de taille : nouveaux champs refusés
// par AirCarto (noms inconnus, trop de champs x_…). Elles sont coupées jusqu'au prochain démarrage et la mesure repart sans elles au
// créneau suivant : rien n'est perdu. (Si le refus venait d'autre chose, l'envoi suivant, sans classes, le dira.)
static void couperClasses() {
  etatClasses = CLASSES_REFUSEES;
  Console.printf("AirCarto refuse les classes de taille du NextPM (%s) : plus envoyées jusqu'au prochain démarrage, "
                 "mesure renvoyée sans elles.\n", messageRefus[0] ? messageRefus : "sans explication");
}

// Renvoie la plus ancienne mesure stockée : l'ancien fichier texte d'abord (s'il en reste), puis les mesures
// binaires. Celles écartées SANS envoi (vides, illisibles, abîmées, heure inconnue) sont passées à la suite, sans
// attendre le créneau de 10 s : avant, chacune coûtait un créneau entier.
void rejouerUneLigne() {
  for (uint8_t essais = 0; essais < 50 && nbLignesAttente > 0; essais++) {
    bool ancien = nbAttenteTexte > 0;
    bool classes = false;   // la mesure part avec les classes de taille
    String ligne;
    size_t suite = 0;
    if (ancien) {
      if (!lireProchaineLigne(ligne, suite)) {  // fichier incohérent : on le laisse de côté
        reinitialiserBacklog();
        continue;
      }
      ligne.trim();
      if (ligne.length() == 0) { validerLigne(suite); continue; }
    } else {
      Releve m;
      bool valide = false, entete = false;
      if (!lireProchaineMesure(m, valide, &entete)) return;   // plus rien à renvoyer
      if (entete) { validerMesure(); continue; }      // en-tête de temps (format compact) : rien à envoyer
      if (!valide) {
        if (nbMesuresIllisibles++ == 0) Console.println("Mesure hors ligne abîmée en flash : écartée.");
        compterPerte(PERTE_ABIMEE, 1);
        validerMesure();
        continue;
      }
      classes = avecClasses(m);
      ligneDepuisMesure(m, ligne);
    }
    LOG("Renvoi d'une mesure stockée (%u en attente)...\n", (unsigned)nbLignesAttente);
    ResultatPush r = envoyerLigne(ligne);
    if (r == PUSH_INVALIDE) {
      if (ancien) validerLigne(suite); else validerMesure();
      esp_task_wdt_reset();
      continue;
    }
    if (r == PUSH_ATTENDRE) { tEssaiNtp = millis(); return; }   // on relira dans ATTENTE_NTP_REESSAI_MS
    if (r == PUSH_REJETE && classes && !refusPourHeure()) {   // refus dû aux classes : elle repart sans elles au créneau suivant
      couperClasses();
      return;
    }
    if (r == PUSH_REJETE) noterRefus();   // la renvoyer telle quelle ne servirait à rien : retirée, mais comptée
    if (r == PUSH_OK || r == PUSH_REJETE) {
      if (ancien) validerLigne(suite); else validerMesure();
    }
    return;  // un POST a eu lieu : le créneau est pris
  }
}

// Les mesures stockées peuvent-elles partir par lots ? Il faut l'heure (chaque point est daté par « ts »), que l'ancien
// fichier texte soit vidé (il repart une ligne à la fois) et qu'aucun lot refusé ne soit en train de repartir une
// mesure à la fois. Lue aussi par loop() (rythme des mesures).
bool lotsUtilisables() {
  return !lotsArretes && unParUnRestant == 0 && nbAttenteTexte == 0 && nbAttenteBin > 0 && heureValide();
}

// Lot refusé pour sa taille ou envoi raté : le suivant fera moitié moins.
static void reduireLot() {
  lotOctets = max(LOT_OCTETS_MIN, lotOctets / 2);
  lotsReussisDeSuite = 0;
}

// Plan d'un lot, rempli par envoyerLot avant l'envoi et relu pendant l'envoi : pour chaque mesure lue en flash, son âge au
// moment de la planification, ou LOT_ECARTEE si elle est écartée (abîmée, impossible à dater). Les âges sont figés : le
// JSON fabriqué pendant l'envoi a ainsi exactement la taille annoncée (Content-Length), à l'octet près.
static const uint32_t LOT_ECARTEE = 0xFFFFFFFFUL;
static uint32_t planLot[LOT_LECTURES_MAX];
static char tamponLot[520];   // le point en cours de fabrication (~170 à 260 octets), pas le lot entier

// Début du JSON d'un lot (avant la liste des points)
static String enteteLot() {
  String e = "{\"device_id\":\"";
  e += deviceId;
  e += "\",\"points\":[";
  return e;
}

// Un lot est fabriqué AU FUR ET À MESURE de son envoi : HTTPClient établit d'abord la connexion HTTPS (la poignée de
// main demande beaucoup de mémoire, rendue ensuite), puis lit ce flux par morceaux de ~1,4 Ko. Le lot (jusqu'à 13 Ko)
// n'est donc jamais en mémoire en entier : seul le point en cours l'est (tamponLot). Les mesures sont relues en flash
// dans le même ordre qu'à la planification (planLot).
class FluxLot : public Stream {
 public:
  FluxLot(const String &e, uint32_t maintenant, uint16_t nPlan, const Releve *fraiche, uint32_t ageFraiche, size_t total)
      : entete(e), maintenant(maintenant), nPlan(nPlan), fraiche(fraiche), ageFraiche(ageFraiche), total(total) {}
  void fermer() { lect.fermer(); }                       // avant toute suppression de segment (validerLot)
  bool incoherent() const { return erreur || emis != total; }   // vrai : le JSON n'avait pas la taille annoncée
  bool entame() const { return emis > 0; }               // faux : connexion jamais ouverte, le corps n'a pas été lu
  size_t write(uint8_t) override { return 0; }
  size_t write(const uint8_t*, size_t) override { return 0; }
  int available() override { return erreur ? -1 : (int)(total - emis); }
  int read() override {
    if (!remplir()) return -1;
    emis++;
    return (uint8_t)tamponLot[pos++];
  }
  int peek() override { return remplir() ? (uint8_t)tamponLot[pos] : -1; }

 private:
  enum Phase : uint8_t { ENTETE, POINTS, FRAICHE, QUEUE, FIN };
  String entete;
  uint32_t maintenant;
  uint16_t nPlan;
  const Releve *fraiche;
  uint32_t ageFraiche;
  size_t total, emis = 0, pos = 0, len = 0;
  uint16_t indexPlan = 0;
  Phase phase = ENTETE;
  bool dejaUnPoint = false, erreur = false;
  LecteurLot lect;
  JsonDocument point;

  // Un point dans tamponLot (précédé d'une virgule s'il n'est pas le premier)
  void ecrirePoint(const Releve &m, uint32_t age) {
    pointDuLot(point, m, maintenant - age, age);
    size_t n = serializeJson(point, tamponLot + 1, sizeof(tamponLot) - 1);
    point.clear();
    if (n == 0 || n >= sizeof(tamponLot) - 1) { erreur = true; return; }
    if (dejaUnPoint) {
      tamponLot[0] = ',';
      len = n + 1;
    } else {
      memmove(tamponLot, tamponLot + 1, n);
      len = n;
    }
    dejaUnPoint = true;
  }
  // Prépare le morceau suivant (false : tout est parti, ou erreur)
  bool remplir() {
    while (pos >= len) {
      if (erreur || phase == FIN) return false;
      pos = len = 0;
      switch (phase) {
        case ENTETE:
          len = snprintf(tamponLot, sizeof(tamponLot), "%s", entete.c_str());
          phase = POINTS;
          break;
        case POINTS: {
          if (indexPlan >= nPlan) { phase = FRAICHE; break; }
          Releve m;
          bool valide = false;
          if (!lect.suivante(m, valide)) { erreur = true; break; }
          uint32_t age = planLot[indexPlan++];
          if (age == LOT_ECARTEE) break;                  // écartée à la planification : rien à envoyer
          if (!valide) { erreur = true; break; }          // (n'arrive pas : elle était valide à la planification)
          ecrirePoint(m, age);
          esp_task_wdt_reset();
          break;
        }
        case FRAICHE:
          if (fraiche) ecrirePoint(*fraiche, ageFraiche);
          phase = QUEUE;
          break;
        case QUEUE:
          len = snprintf(tamponLot, sizeof(tamponLot), "]}");
          phase = FIN;
          break;
        default:
          break;
      }
    }
    return true;
  }
};

// Envoie un LOT : les plus anciennes mesures stockées (binaire), puis la mesure fraîche s'il y en a une, en un seul
// POST : {"device_id":"…","points":[{"ts":…,…},…]}. Les mesures stockées ne sont retirées de la flash qu'une fois le
// lot accepté. Le serveur refuse tout le lot si une seule mesure est invalide (400, « Mesure n°k ») : les mesures de
// ce lot repartent alors une par une (comme avant), la fautive est écartée, puis les lots reprennent.
// Le lot est PLANIFIÉ d'abord (quelles mesures, quelle taille exacte : rien n'est gardé en mémoire que leurs âges), puis
// fabriqué pendant l'envoi (FluxLot), une fois la connexion HTTPS établie.
// Résultat : celui du POST, ou PUSH_INVALIDE si rien n'est parti (aucune mesure stockée envoyable : la fraîche part
// alors seule, par le chemin habituel).
ResultatPush envoyerLot(const Releve *fraiche) {
#if AIRCARTO_HTTPS
  // Créneau HTTPS pris AVANT de préparer le lot : la lecture en flash et le JSON (quelques Ko) ne tombent plus pendant la
  // poignée de main du relais (rattrapage avec le Bluetooth : les deux ensemble, plus le Wi-Fi, vidaient la mémoire).
  {
    const ResultatPush p = prendreCreneauAircarto();
    if (p != PUSH_OK) return p;   // reporté : la fraîche attend en RAM le créneau suivant
  }
#endif
  uint32_t maintenant = (uint32_t)time(nullptr);
  size_t budget = lotOctets;
  const String entete = enteteLot();
  size_t octets = entete.length() + 2;   // + « ]} »
  uint32_t ageFraiche = 0;
  size_t placeFraiche = 0;
  uint32_t lues = 0, dansLot = 0, abimees = 0, sansHeure = 0, entetes = 0;
  uint16_t nPlan = 0;
  uint32_t segFin, posFin;
  {
    JsonDocument point;   // libéré avant la connexion HTTPS
    // La mesure fraîche part en dernier (ordre chronologique) : sa place est gardée dès le début.
    if (fraiche) {
      long a = ageReleve(*fraiche);
      ageFraiche = (a > 0) ? (uint32_t)a : 0;
      pointDuLot(point, *fraiche, maintenant - ageFraiche, ageFraiche);
      placeFraiche = measureJson(point) + 1;
    }
    // Les plus anciennes mesures stockées, tant qu'elles tiennent dans le lot (LOT_MESURES_MAX mesures au plus, une place
    // étant gardée pour la fraîche ; celles écartées ne comptent pas)
    const uint32_t stockeesMax = LOT_MESURES_MAX - (fraiche ? 1 : 0);
    LecteurLot lect;
    segFin = lect.seg;   // fin du lot en flash : tout ce qui précède est envoyé ou écarté
    posFin = lect.pos;
    while (dansLot < stockeesMax && lues < LOT_LECTURES_MAX && lues < nbAttenteBin) {
      Releve m;
      bool valide = false, entete = false;
      if (!lect.suivante(m, valide, &entete)) break;
      lues++;
      long age = valide ? ageReleve(m) : -1;
      if (!valide || age < 0) {   // en-tête de temps, abîmée, ou impossible à dater : écartée (sans place dans le lot)
        if (entete) entetes++; else if (!valide) abimees++; else sansHeure++;
        planLot[nPlan++] = LOT_ECARTEE;
        segFin = lect.seg;
        posFin = lect.pos;
        continue;
      }
      pointDuLot(point, m, maintenant - (uint32_t)age, (uint32_t)age);
      size_t n = measureJson(point) + (dansLot > 0 ? 1 : 0);
      if (octets + n + placeFraiche > budget) break;   // lot plein : celle-ci partira dans le suivant
      octets += n;
      planLot[nPlan++] = (uint32_t)age;
      dansLot++;
      segFin = lect.seg;
      posFin = lect.pos;
      esp_task_wdt_reset();
    }
    lect.fermer();
  }
  uint32_t ecartees = abimees + sansHeure + entetes;   // (les en-têtes de temps sont retirés sans message)
  // Mesures écartées : comptées (et signalées la première fois) quand elles quittent vraiment la flash
  auto compterEcartees = [abimees, sansHeure]() {
    if (abimees > 0 && nbMesuresIllisibles == 0) Console.println("Mesure hors ligne abîmée en flash : écartée.");
    if (sansHeure > 0 && nbSansHeure == 0)
      Console.println("Mesures d'un démarrage précédent sans heure (pas de Wi-Fi avant la coupure) : impossibles à dater, abandonnées.");
    nbMesuresIllisibles += abimees;
    nbSansHeure += sansHeure;
    compterPerte(PERTE_ABIMEE, abimees);
    compterPerte(PERTE_SANS_HEURE, sansHeure);
  };
  if (dansLot == 0) {   // rien d'envoyable : les mesures écartées sont retirées, sans POST (le créneau reste libre)
#if AIRCARTO_HTTPS
    rendreVerrouTls();
#endif
    if (ecartees > 0) {
      compterEcartees();
      validerLot(segFin, posFin, ecartees);
    } else if (lues == 0) {
      Releve x;
      bool v;
      lireProchaineMesure(x, v);   // rien à lire alors que le compteur dit le contraire : remis d'aplomb
    }
    return PUSH_INVALIDE;
  }
  if (fraiche) octets += placeFraiche;

  LOG("Lot : %u mesures stockées%s, %u octets (%u en attente)\n", (unsigned)dansLot, fraiche ? " + la fraîche" : "",
      (unsigned)octets, (unsigned)nbLignesAttente);
  FluxLot flux(entete, maintenant, nPlan, fraiche, ageFraiche, octets);
  ResultatPush r = posterAuServeur(String(), &flux, octets, true);   // (verrou déjà pris, rendu par posterAuServeur)
  flux.fermer();   // la lecture en flash est finie : les segments peuvent être supprimés (validerLot)
  if (flux.incoherent() && r != PUSH_REESSAYER && r != PUSH_REPORTE)
    Console.printf("Lot : le JSON fabriqué n'avait pas la taille annoncée (%u octets) : envoi à surveiller.\n", (unsigned)octets);
  switch (r) {
    case PUSH_OK:
      compterEcartees();
      validerLot(segFin, posFin, dansLot + ecartees);
      nbLots++;
      nbMesuresEnLots += dansLot;
      dernierLot = (uint16_t)dansLot;
      dernierLotOctets = octets;
      lotsRefusesDeSuite = 0;
      lotsFluxRates = 0;
      if (++lotsReussisDeSuite >= LOT_SUCCES_AVANT_HAUSSE && lotOctets < LOT_OCTETS_MAX) {
        lotOctets = min(LOT_OCTETS_MAX, lotOctets * 2);
        lotsReussisDeSuite = 0;
      }
      break;
    case PUSH_REJETE:
      if (dernierCodeHttp == 413) {   // trop gros pour le serveur : plus petit au prochain créneau
        reduireLot();
        Console.printf("Lot de %u octets refusé (trop gros) : le suivant sera plus petit.\n", (unsigned)octets);
        break;
      }
      // La mesure fraîche portait les classes de taille : elles sont en cause en premier (nouveaux champs). Le lot
      // repart sans elles au créneau suivant (la fraîche est remise en file par gererEnvois).
      if (fraiche && avecClasses(*fraiche) && !refusPourHeure()) {
        couperClasses();
        break;
      }
      // 400 : une mesure du lot est refusée (le serveur dit laquelle). Ces mesures repartent une par une : seule la
      // fautive sera écartée. Plusieurs lots refusés de suite : le serveur n'en veut plus, lots arrêtés.
      unParUnRestant = dansLot + ecartees;
      Console.printf("Lot de %u mesures refusé par le serveur (%s) : renvoi une par une.\n", (unsigned)dansLot,
                     messageRefus[0] ? messageRefus : "sans explication");
      if (++lotsRefusesDeSuite >= LOT_REFUS_MAX) {
        lotsArretes = true;
        Console.println("Lots refusés plusieurs fois de suite : renvoi une par une jusqu'au prochain démarrage.");
      }
      break;
    case PUSH_REPORTE:
      // Rien à réduire : le lot est fabriqué au fil de l'envoi (jamais en mémoire en entier), sa taille ne change pas la
      // mémoire demandée. Le réduire après un manque de mémoire multipliait au contraire les poignées de main.
      break;
    case PUSH_REESSAYER:
      // Deux échecs de suite (ou plus) : le lot est peut-être trop long à faire passer (Wi-Fi faible), plus petit au
      // prochain essai. Un échec isolé (coupure passagère) ne change rien.
      if (echecsPush >= 2) reduireLot();
      // Le corps de la requête lui-même n'est pas passé (flux plus court que prévu, écriture ou lecture du corps en
      // échec : -3 / -10 / -11 de HTTPClient) : trois fois de suite, l'envoi en flux ne marche pas sur cette carte.
      // Retour au renvoi une mesure à la fois (comme avant les lots) jusqu'au redémarrage : rien n'est perdu.
      // Une connexion qui ne s'ouvre pas (-1, -2 : coupure Internet) ne compte pas : le flux n'a pas été lu du tout,
      // il paraît « incohérent » alors que l'envoi en flux n'est pas en cause.
      if ((flux.entame() && flux.incoherent()) || dernierCodeHttp == -3 || dernierCodeHttp == -10 || dernierCodeHttp == -11) {
        if (++lotsFluxRates >= 3) {
          lotsArretes = true;
          Console.printf("Envoi d'un lot impossible (code %d) : renvoi une par une jusqu'au prochain démarrage.\n", dernierCodeHttp);
        }
      }
      break;
    default:
      break;
  }
  return r;
}

// Délai minimal entre le début de deux envois : délai du serveur + marge,
// multiplié (x2 à x6) après des pannes réseau / serveur consécutives.
unsigned long ecartCourantMs() {
  unsigned long facteur = 1 + (echecsPush > 5 ? 5 : echecsPush);
  return (ecartMinMs + margePushMs) * facteur;
}

// Exécutée UNIQUEMENT par la tâche d'envoi (tacheEnvoi). Elle seule touche au réseau et au fichier hors ligne.
// La mesure fraîche passe d'abord, l'historique profite des créneaux libres.
void gererEnvois(unsigned long now) {
#if MODE_DEMO
  return;
#endif
  if (demandeRedemarrageMemoire) {   // verifierMemoire : HTTPS impossible depuis 10 min, redémarrage de récupération
    Releve r;
    while (sortirPendante(r)) stockerMesure(r);   // les mesures encore en RAM passent en flash : rien n'est perdu
    delay(300);                                   // le message part encore par USB et Bluetooth
    ESP.restart();
  }
  if (demandeVider) {  // commande "vider_file"
    demandeVider = false;
    reinitialiserBacklog();
    viderStockageBinaire();
    Console.println("File d'attente vidée.");
  }

  bool enLigne = reseauOK() && cleOK() && !envoiEnPause() && (!cleInvalide || now - tCleRefusee >= ESSAI_CLE_MS);   // clé refusée : un essai / 15 min

  Releve m;
  // Pas de réseau (ou pas de clé valide) : tout ce qui attend en RAM est mis de côté en flash
  if (!enLigne) {
    tAttenteHeure = 0;
    while (sortirPendante(m)) {
      stockerMesure(m);
      if (etatEnvoi == 1) etatEnvoi = 2;
    }
    return;
  }
  if (dejaPoste && now - tDernierPush < ecartCourantMs()) return;  // le serveur refuse les envois trop rapprochés
  if (tPasAvant != 0) {                                          // refus 429 : attente demandée par le serveur
    if ((long)(now - tPasAvant) < 0) return;
    tPasAvant = 0;
  }

  if (sortirPendante(m)) {
    // Des mesures attendent en flash : la fraîche part avec elles, en dernière place d'un lot
    if (lotsUtilisables()) {
      ResultatPush r = envoyerLot(&m);
      if (r != PUSH_INVALIDE) {
        if (r == PUSH_OK) return;
        if ((r == PUSH_REPORTE || r == PUSH_REJETE) && remettrePendante(m)) return;   // elle retente au créneau suivant
        stockerMesure(m);   // panne : en flash, avec les autres
        return;
      }
      // rien d'envoyable en flash (mesures abîmées ou sans heure, écartées) : la fraîche part seule, ci-dessous
    }
    String ligne;
    ligneDepuisMesure(m, ligne);
    ResultatPush r = envoyerLigne(ligne);
    if (r == PUSH_REJETE && avecClasses(m) && !refusPourHeure()) {   // refus dû aux classes de taille : la mesure repart sans elles
      couperClasses();
      if (!remettrePendante(m)) stockerMesure(m);
      return;
    }
    if (r == PUSH_REJETE) noterRefus();
    if (r == PUSH_REPORTE && remettrePendante(m)) return;   // rien n'est parti : elle attend en RAM le créneau suivant
    if (r == PUSH_REESSAYER || r == PUSH_CLE_INVALIDE || r == PUSH_ATTENDRE || r == PUSH_REPORTE) stockerMesure(m);
    return;
  }
  if (nbLignesAttente == 0) return;
  if (lotsUtilisables()) {   // créneau libre sans mesure fraîche : un lot de mesures stockées seules
    envoyerLot(nullptr);
    return;
  }
  if (tAttenteHeure != 0 && now - tEssaiNtp < ATTENTE_NTP_REESSAI_MS) return;  // l'heure NTP n'est pas encore là
  rejouerUneLigne();
}

// Le réseau et la clé permettent-ils d'envoyer ? (pour choisir le rythme des mesures : voir periodeMesureMs)
bool envoiPossible() {
  return reseauOK() && cleOK() && !cleInvalide;
}

// La mesure de la période est-elle due ? Appelée par loop().
// En direct (10 s), la mesure est bouclée quand le serveur accepte l'envoi suivant (10 s + la marge) et que plus
// rien n'attend en RAM : elle part dans les 50 ms, avec x_age_s = 0. Bouclée à 10 s pile, elle arriverait un peu
// plus vite que le serveur ne les accepte : les mesures s'empileraient. Elle couvre donc 10 s ou un peu plus
// (toutes les lectures depuis la précédente : aucune n'est perdue). Sécurité : ATTENTE_CRENEAU_MAX_MS au plus.
bool mesureDue(unsigned long now, unsigned long tDebut) {
  unsigned long p = periodeMesureMs();
  unsigned long ecoule = now - tDebut;
  if (ecoule < p) return false;
  if (p != PERIODE_MESURE_MS || !envoiPossible()) return true;   // hors ligne, rattrapage, batterie : rythme fixe
  if (ecoule >= ATTENTE_CRENEAU_MAX_MS) return true;
  if (nbPendantes > 0) return false;                       // la précédente n'est pas encore partie
  if (!dejaPoste) return true;
  return millis() - tDernierPush + 100UL >= ecartCourantMs();
}

// ---------- Plafond des tampons de réception Wi-Fi ----------
// Mesuré (alertes mémoire) : la tâche « wifi » prend 27 à 31 tampons de 2308 octets d'affilée (~65-70 Ko, soit presque
// toute la mémoire libre) sans les rendre, puis tout est refusé (tiT, mbedTLS...). Le pilote Wi-Fi en garde jusqu'à 32 en
// « réception dynamique » par défaut. platformio.ini relie esp_wifi_init à cette version (--wrap) qui ramène ce nombre à
// WIFI_RX_DYN_MAX avant d'appeler la vraie : au pire des paquets en trop sont perdus (TCP les renvoie), la mémoire
// reste disponible. Sans ce lien, comportement d'avant.
// Bluetooth démarré (il l'est avant le Wi-Fi, voir setup) : plafond de 8. La pile Bluetooth occupe plusieurs dizaines de Ko ;
// avec 12 tampons, une rafale reçue pendant la poignée de main HTTPS d'un lot de rattrapage prenait jusqu'à 27 Ko et
// la mémoire tombait à 0 (« ALERTE MÉMOIRE », tâche wifi ou envoi). Le TCP de la carte n'annonce que 5,7 Ko de fenêtre
// (4 paquets) : 8 tampons suffisent au débit. « wifi rx <n> » reste prioritaire.
static const uint8_t WIFI_RX_DYN_MAX = 12;
static const uint8_t WIFI_RX_DYN_MAX_BT = 8;
// Bluetooth démarré : tampons Wi-Fi FIXES aussi réduits (pris une fois pour toutes au démarrage du Wi-Fi, ~1,6 Ko
// chacun) : 6 en réception au lieu de 8, 6 en émission au lieu de 8, soit ~6,4 Ko de mémoire générale rendus en
// permanence (ce qui manquait aux poignées de main HTTPS du 19/12). 6 = la fenêtre d'agrégation du Wi-Fi (6 trames),
// valeur conseillée par Espressif pour la réception ; en émission, une connexion TCP de la carte n'a jamais plus de
// 4 paquets en vol (5,7 Ko). Au pire une trame en trop attend ou est renvoyée par TCP.
static const uint8_t WIFI_STATIQUES_BT = 6;
static volatile int wifiRxStatiques = -1, wifiTxStatiques = -1;     // affichés par status
static volatile int wifiRxDynDemande = -1, wifiRxDynApplique = -1;   // affichés par status
static volatile uint8_t wifiRxDynDefaut = WIFI_RX_DYN_MAX;          // plafond par défaut de CE démarrage (12, ou 8 avec Bluetooth)
extern "C" {
esp_err_t __real_esp_wifi_init(const wifi_init_config_t* cfg);
esp_err_t __wrap_esp_wifi_init(const wifi_init_config_t* cfg) {
  wifi_init_config_t c = *cfg;
  wifiRxDynDemande = c.dynamic_rx_buf_num;
  // Plafond réglable (commande « wifi rx <6 à 32> », effective au démarrage suivant) : sert à tester si ce plafond limite le débit.
  uint8_t plafond = btDemarre ? WIFI_RX_DYN_MAX_BT : WIFI_RX_DYN_MAX;
  wifiRxDynDefaut = plafond;
  nvs_handle_t h;
  if (nvs_open("mairwifi", NVS_READONLY, &h) == ESP_OK) {
    uint8_t v = 0;
    if (nvs_get_u8(h, "rxdyn", &v) == ESP_OK && v >= 6 && v <= 32) plafond = v;
    nvs_close(h);
  }
  if (c.dynamic_rx_buf_num > (int)plafond) c.dynamic_rx_buf_num = plafond;
  if (btDemarre) {
    if (c.static_rx_buf_num > (int)WIFI_STATIQUES_BT) c.static_rx_buf_num = WIFI_STATIQUES_BT;
    if (c.tx_buf_type == 0 && c.static_tx_buf_num > (int)WIFI_STATIQUES_BT) c.static_tx_buf_num = WIFI_STATIQUES_BT;
    if (c.rx_ba_win > c.static_rx_buf_num) c.rx_ba_win = c.static_rx_buf_num;   // (conseil d'Espressif : fenêtre <= tampons fixes)
  }
  wifiRxStatiques = c.static_rx_buf_num;
  wifiTxStatiques = c.tx_buf_type == 0 ? c.static_tx_buf_num : -1;
  if (c.rx_ba_win > c.dynamic_rx_buf_num) c.rx_ba_win = c.dynamic_rx_buf_num;   // (règle du pilote : fenêtre <= tampons)
  wifiRxDynApplique = c.dynamic_rx_buf_num;
  return __real_esp_wifi_init(&c);
}
}

// ---------- Grosses demandes de mémoire (diagnostic) ----------
// platformio.ini relie malloc, calloc, realloc et heap_caps_malloc / calloc / realloc à ces versions (--wrap) : elles
// font exactement le même travail, puis notent les demandes de 2 Ko ou plus (taille, mémoire libre ensuite, tâche, heure)
// dans un anneau de 16 entrées. Au plus bas ou à une demande refusée, une copie est gardée : c'est ce qui dit QUI a pris
// la mémoire. Sans effet si ces liens manquent.
struct GrosseDemande { uint32_t taille, libreApres, ms; char tache[6]; uint8_t fois; };
static const uint8_t NB_GROSSES = 16;
static GrosseDemande anneauGrosses[NB_GROSSES], grossesAuCreux[NB_GROSSES];
static uint8_t posGrosses = 0;
static bool grossesCopiees = false;
static uint32_t grossesCopieesS = 0;
static portMUX_TYPE verrouGrosses = portMUX_INITIALIZER_UNLOCKED;
// Vrai pendant « maj debit » (phase 3) : le diagnostic mémoire est suspendu pour voir s'il ralentit le Wi-Fi.
static volatile bool diagMemoirePause = false;
static void noterGrosse(size_t n) {
  if (diagMemoirePause) return;
  if (xPortInIsrContext() || xTaskGetSchedulerState() != taskSCHEDULER_RUNNING) return;
  const uint32_t l = heap_caps_get_free_size(MALLOC_CAP_8BIT | MALLOC_CAP_INTERNAL);
  const char* t = pcTaskGetTaskName(NULL);
  portENTER_CRITICAL(&verrouGrosses);
  GrosseDemande &der = anneauGrosses[(posGrosses + NB_GROSSES - 1) % NB_GROSSES];
  if (der.taille == (uint32_t)n && t && strncmp(der.tache, t, sizeof(der.tache) - 1) == 0) {
    // même demande que la précédente (ex. tampon Wi-Fi chaque seconde) : on compte au lieu d'user l'anneau
    der.libreApres = l; der.ms = millis(); if (der.fois < 250) der.fois++;
  } else {
    GrosseDemande &d = anneauGrosses[posGrosses];
    d.taille = (uint32_t)n; d.libreApres = l; d.ms = millis(); d.fois = 1;
    strncpy(d.tache, t ? t : "?", sizeof(d.tache) - 1); d.tache[sizeof(d.tache) - 1] = 0;
    posGrosses = (posGrosses + 1) % NB_GROSSES;
  }
  portEXIT_CRITICAL(&verrouGrosses);
}
static void copierGrosses() {   // (appelée au plus bas ou à un refus : anciennes -> récentes)
  if (xPortInIsrContext() || xTaskGetSchedulerState() != taskSCHEDULER_RUNNING) return;
  portENTER_CRITICAL(&verrouGrosses);
  for (uint8_t i = 0; i < NB_GROSSES; i++) grossesAuCreux[i] = anneauGrosses[(posGrosses + i) % NB_GROSSES];
  grossesCopiees = true;
  grossesCopieesS = millis() / 1000UL;
  portEXIT_CRITICAL(&verrouGrosses);
}
// Capture gardée dans la mémoire RTC quand la mémoire libre passe sous SEUIL_CAPTURE_RTC : elle survit à un plantage ou
// à un redémarrage (pas à une coupure de courant) et s'affiche dans « status » au démarrage suivant. Simple copie en
// mémoire (jamais d'écriture en flash ici : on est dans une allocation).
static const uint32_t SEUIL_CAPTURE_RTC = 5000;
// Affichage : 3 demandes par ligne (la console coupe les lignes trop longues)
static void afficherGrosses(const GrosseDemande* g) {
  uint8_t n = 0;
  for (uint8_t i = 0; i < NB_GROSSES; i++) {
    if (!g[i].taille) continue;
    if (n % 3 == 0) Console.print(n ? "\n  " : "  ");
    Console.printf("[%s %u o x%u -> %u libres @%lu.%02lus] ", g[i].tache, (unsigned)g[i].taille, (unsigned)g[i].fois,
                   (unsigned)g[i].libreApres, (unsigned long)(g[i].ms / 1000UL), (unsigned long)((g[i].ms % 1000UL) / 10UL));
    n++;
  }
  if (n) Console.println();
}
struct CaptureRtc {
  uint32_t magie, somme, bas, bloc, secondes;
  GrosseDemande grosses[NB_GROSSES];
  DemandeTls tls[NB_DEMANDES_TLS];
};
static RTC_NOINIT_ATTR CaptureRtc captureRtc;
static CaptureRtc capturePrecedente;       // lue au démarrage (RAM)
static bool aCapturePrecedente = false;
static uint32_t sommeCapture(const CaptureRtc &c) {
  const uint8_t* b = (const uint8_t*)&c;
  uint32_t h = 2166136261UL;
  for (size_t i = offsetof(CaptureRtc, bas); i < sizeof(CaptureRtc); i++) h = (h ^ b[i]) * 16777619UL;
  return h;
}
// Alerte de creux : préparée ici (copies seulement), AFFICHÉE plus tard par tacheSurveillanceMemoire quand la mémoire
// est remontée (écrire dans le journal alloue : jamais pendant le creux). Une alerte au plus toutes les 30 s.
struct AlerteCreux {
  volatile bool enAttente;
  uint32_t bas, bloc, secondes;
  char tache[6];
  GrosseDemande grosses[4];      // les 4 dernières demandes de 2 Ko ou plus
  DemandeTls tls[3];             // les 3 dernières demandes de mbedTLS
  uint32_t ignorees;             // creux survenus pendant l'attente ou le délai (non affichés)
};
static AlerteCreux alerteCreux;
static void preparerAlerte(uint32_t libre) {
  if (alerteCreux.enAttente) { alerteCreux.ignorees++; if (libre >= alerteCreux.bas) return; }
  alerteCreux.bas = libre;
  alerteCreux.bloc = heap_caps_get_largest_free_block(MALLOC_CAP_8BIT | MALLOC_CAP_INTERNAL);
  alerteCreux.secondes = millis() / 1000UL;
  const char* t = pcTaskGetTaskName(NULL);
  strncpy(alerteCreux.tache, t ? t : "?", sizeof(alerteCreux.tache) - 1);
  alerteCreux.tache[sizeof(alerteCreux.tache) - 1] = 0;
  portENTER_CRITICAL(&verrouGrosses);
  for (uint8_t i = 0; i < 4; i++) alerteCreux.grosses[i] = anneauGrosses[(posGrosses + NB_GROSSES - 4 + i) % NB_GROSSES];
  portEXIT_CRITICAL(&verrouGrosses);
  portENTER_CRITICAL(&verrouAnneauTls);
  for (uint8_t i = 0; i < 3; i++) alerteCreux.tls[i] = anneauTls[(posAnneauTls + NB_DEMANDES_TLS - 3 + i) % NB_DEMANDES_TLS];
  portEXIT_CRITICAL(&verrouAnneauTls);
  alerteCreux.enAttente = true;
}
static void sauverCaptureRtc(uint32_t libre) {   // (appelée sous un nouveau plus bas, hors section critique)
  if (libre >= SEUIL_CAPTURE_RTC) return;
  if (xPortInIsrContext() || xTaskGetSchedulerState() != taskSCHEDULER_RUNNING) return;
  preparerAlerte(libre);
  if (captureRtc.magie == 0xC4F7A11Eu && captureRtc.bas <= libre && captureRtc.secondes != 0xFFFFFFFFu) return;   // déjà plus profonde
  static CaptureRtc t;                      // (hors pile : 1 Ko)
  t.magie = 0xC4F7A11Eu; t.bas = libre; t.bloc = heap_caps_get_largest_free_block(MALLOC_CAP_8BIT | MALLOC_CAP_INTERNAL);
  t.secondes = millis() / 1000UL;
  portENTER_CRITICAL(&verrouGrosses);
  for (uint8_t i = 0; i < NB_GROSSES; i++) t.grosses[i] = anneauGrosses[(posGrosses + i) % NB_GROSSES];
  portEXIT_CRITICAL(&verrouGrosses);
  portENTER_CRITICAL(&verrouAnneauTls);
  for (uint8_t i = 0; i < NB_DEMANDES_TLS; i++) t.tls[i] = anneauTls[(posAnneauTls + i) % NB_DEMANDES_TLS];
  portEXIT_CRITICAL(&verrouAnneauTls);
  t.somme = sommeCapture(t);
  captureRtc = t;
}
// Au démarrage : reprend la capture du démarrage d'avant (si valide) et efface la zone.
static void lireCaptureRtc() {
  if (captureRtc.magie == 0xC4F7A11Eu && captureRtc.somme == sommeCapture(captureRtc)) {
    capturePrecedente = captureRtc;
    aCapturePrecedente = true;
  }
  captureRtc.magie = 0;
}
extern "C" {
void* __real_malloc(size_t);
void* __real_calloc(size_t, size_t);
void* __real_realloc(void*, size_t);
void* __real_heap_caps_malloc(size_t, uint32_t);
void* __real_heap_caps_calloc(size_t, size_t, uint32_t);
void* __real_heap_caps_realloc(void*, size_t, uint32_t);
void* __wrap_malloc(size_t n) { void* p = __real_malloc(n); if (n >= 2048) noterGrosse(n); return p; }
void* __wrap_calloc(size_t a, size_t b) { void* p = __real_calloc(a, b); if (a * b >= 2048) noterGrosse(a * b); return p; }
void* __wrap_realloc(void* q, size_t n) { void* p = __real_realloc(q, n); if (n >= 2048) noterGrosse(n); return p; }
void* __wrap_heap_caps_malloc(size_t n, uint32_t c) { void* p = __real_heap_caps_malloc(n, c); if (n >= 2048) noterGrosse(n); return p; }
void* __wrap_heap_caps_calloc(size_t a, size_t b, uint32_t c) { void* p = __real_heap_caps_calloc(a, b, c); if (a * b >= 2048) noterGrosse(a * b); return p; }
void* __wrap_heap_caps_realloc(void* q, size_t n, uint32_t c) { void* p = __real_heap_caps_realloc(q, n, c); if (n >= 2048) noterGrosse(n); return p; }
}

// ---------- Surveillance de la mémoire libre (diagnostic du plus bas niveau) ----------
// 1) Une tâche légère relève la mémoire libre toutes les 20 ms et, à chaque nouveau plus bas, garde le contexte : plus
//    grand bloc, qui tient le verrou HTTPS, mesures en attente, taille de lot. 2) Toute demande de mémoire REFUSÉE
//    (tout le tas, pas seulement mbedTLS) est notée : taille, fonction, tâche. Affiché par « status ».
static volatile uint32_t surveilleBas = UINT32_MAX, surveilleBloc = 0, surveilleS = 0, surveilleFile = 0, surveilleLot = 0;
static char surveilleDetenteur[8] = "-";
static volatile uint32_t nbEchecsAlloc = 0, echecAllocTaille = 0, echecAllocS = 0;
static char echecAllocFonction[28] = "", echecAllocTache[8] = "";
static void echecAllocation(size_t taille, uint32_t, const char* fonction) {   // (appelée par le tas : rien d'autre que des copies)
  nbEchecsAlloc++;
  echecAllocTaille = (uint32_t)taille;
  sauverCaptureRtc(0);   // un refus compte comme un creux : capture gardée (si aucune plus profonde)
  echecAllocS = millis() / 1000UL;
  strncpy(echecAllocFonction, fonction ? fonction : "?", sizeof(echecAllocFonction) - 1);
  const char* t = pcTaskGetTaskName(NULL);
  strncpy(echecAllocTache, t ? t : "?", sizeof(echecAllocTache) - 1);
  copierGrosses();
}
static void tacheSurveillanceMemoire(void*) {
  for (;;) {
    vTaskDelay(pdMS_TO_TICKS(20));
    if (diagMemoirePause) continue;
    const uint32_t l = heap_caps_get_free_size(MALLOC_CAP_8BIT | MALLOC_CAP_INTERNAL);
    // Alerte de creux en attente : affichée dès que la mémoire est remontée (> 25 Ko), au plus une fois par 30 s
    static unsigned long tDerniereAlerte = 0;
    if (alerteCreux.enAttente && l > 25000 && (tDerniereAlerte == 0 || millis() - tDerniereAlerte > 30000UL)) {
      tDerniereAlerte = millis() | 1UL;
      AlerteCreux a;
      memcpy((void*)&a, (const void*)&alerteCreux, sizeof(a));   // copie : un autre creux peut survenir pendant l'affichage
      alerteCreux.enAttente = false;
      alerteCreux.ignorees = 0;
      Console.printf("ALERTE MÉMOIRE : %s %u octets libres (plus grand bloc %u) à %lu s de fonctionnement, tâche %s%s",
                     a.bas == 0 ? "demande refusée," : "creux à", (unsigned)a.bas, (unsigned)a.bloc, (unsigned long)a.secondes, a.tache,
                     a.ignorees ? " (autres creux depuis)" : "");
      Console.printf(" | grosses demandes :");
      for (uint8_t i = 0; i < 4; i++)
        if (a.grosses[i].taille) Console.printf(" [%s %u x%u -> %u @%lus]", a.grosses[i].tache, (unsigned)a.grosses[i].taille,
                                                (unsigned)a.grosses[i].fois, (unsigned)a.grosses[i].libreApres,
                                                (unsigned long)(a.grosses[i].ms / 1000UL));   // (@ : seconde de fonctionnement)
      Console.printf(" | mbedTLS :");
      for (uint8_t i = 0; i < 3; i++)
        if (a.tls[i].taille) Console.printf(" [%s %u -> %u]", a.tls[i].tache, (unsigned)a.tls[i].taille, (unsigned)a.tls[i].libreApres);
      Console.println(" | détail : 'status'");
    }
    if (l >= surveilleBas) continue;
    surveilleBas = l;
    copierGrosses();
    sauverCaptureRtc(l);
    surveilleBloc = heap_caps_get_largest_free_block(MALLOC_CAP_8BIT | MALLOC_CAP_INTERNAL);
    surveilleS = millis() / 1000UL;
    surveilleFile = nbLignesAttente;
    surveilleLot = (uint32_t)lotOctets;
    TaskHandle_t h = mutexTls ? xSemaphoreGetMutexHolder(mutexTls) : NULL;
    const char* n = h ? pcTaskGetTaskName(h) : "-";
    strncpy(surveilleDetenteur, n ? n : "?", sizeof(surveilleDetenteur) - 1);
  }
}

// Tâche d'envoi : un POST qui traîne (jusqu'à ~5 s) ne bloque plus l'écran ni les capteurs.
// Réveil toutes les 50 ms : le créneau suivant est pris au plus près des 10 s.
void tacheEnvoi(void* param) {
  esp_task_wdt_add(NULL);  // surveillée par le watchdog, comme loop()
  for (;;) {
    esp_task_wdt_reset();
    gererEnvois(millis());
    vTaskDelay(pdMS_TO_TICKS(50));
  }
}

// =====================================================================
// CONSOLE À DISTANCE (relais Cloudflare) ET MISE À JOUR PAR INTERNET
// =====================================================================
// Le relais est un Worker Cloudflare (offre gratuite, dossier relais/ du dépôt). Il sert de boîte aux lettres
// entre la carte et la page « console » : la carte n'a besoin que d'HTTPS sortant (port 443), autorisé sur
// la plupart des réseaux, eduroam compris.
//  - JOURNAL : tout ce que la carte écrit (Console) est gardé dans journalTampon, puis envoyé au relais par paquets :
//    toutes les SYNC_REPOS_MS au repos, toutes les SYNC_LIVE_MS quand la page console est ouverte, toutes les
//    SYNC_VEILLE_MS dans les 3 minutes qui suivent (onglet caché, page rechargée).
//  - COMMANDES : la réponse du relais contient les commandes tapées dans la console. Elles passent par la même
//    porte que celles du Bluetooth : seule une LISTE BLANCHE est acceptée (voir commandeAutoriseeADistance) ;
//    Wi-Fi, clé, jeton, relais et effacements restent réservés au câble USB, même si le relais était piraté.
//  - MISE À JOUR (« maj » puis « maj installer ») : le relais donne le manifeste de la dernière release GitHub
//    (version, taille, empreinte SHA-256, signature). La carte vérifie la SIGNATURE avec la clé publique de cle_ota.h
//    (la clé privée ne quitte pas le poste de développement), télécharge le programme, vérifie son empreinte, l'écrit dans l'AUTRE
//    emplacement de la mémoire, puis redémarre dessus. L'ancien programme reste en place : si le nouveau redémarre
//    en boucle ou ne rejoint pas le relais en 10 min, la carte revient toute seule à l'ancien (verifierDemarrageOta).
//  - SÉCURITÉ RÉSEAU : HTTPS avec vérification du certificat du relais (racines_tls.h) ; la carte se présente avec
//    son JETON (secret, entré au câble USB), différent du mot de passe de la console.
#if CONSOLE_DISTANTE
static const unsigned long SYNC_REPOS_MS        = 20000UL;   // personne ne regarde : un paquet toutes les 20 s (30 s avant :
                                                             // une console qu'on ouvre attendait jusqu'à 30 s la carte)
static const unsigned long SYNC_VEILLE_MS       = 5000UL;    // console vue dans les 3 dernières minutes (onglet caché,
                                                             // page rechargée) : le direct revient en 5 s au plus
static const unsigned long SYNC_LIVE_MS         = 2000UL;    // console ouverte : presque en direct
static const unsigned long SYNC_RAPIDE_MS       = 1000UL;    // commande tapée il y a moins d'1 min (le relais le dit) :
                                                             // la suivante, et les réponses, arrivent 1 s plus tôt
static const unsigned long SYNC_RATTRAPAGE_MS   = 60000UL;   // personne ne regarde ET rattrapage en cours : la mémoire
                                                             // va d'abord aux lots (le journal à moitié plein part quand même)
static const unsigned long SYNC_ERREUR_MAX_MS   = 300000UL;  // relais injoignable : on espace jusqu'à 5 min
static const unsigned long SYNC_ERREUR_MIN_MS   = 5000UL;    // connexion impossible (réseau, TLS) : 5 s, 10 s, 20 s... (et
                                                             // non 30 s, 60 s, 90 s : après un redémarrage, le 1er échange
                                                             // échoue souvent parce que le réseau n'est pas encore prêt)
static const uint8_t       PROTO_RELAIS         = 2;         // en-tête X-Proto : cette carte connaît la veille et le repos à 20 s
static const size_t        JOURNAL_TAILLE       = 6144;      // journal en attente d'envoi (les plus vieilles lignes sautent)
static const size_t        PAQUET_MAX_OCTETS    = 3072;      // au plus par envoi
static const unsigned long OTA_VALIDATION_MS    = 60000UL;   // nouvelle version : validée après 1 min + un échange réussi
static const unsigned long OTA_DELAI_MAX_MS     = 600000UL;  // ... sinon, après 10 min de Wi-Fi : retour à l'ancienne
static const uint8_t       OTA_DEMARRAGES_MAX   = 3;         // 3 redémarrages sans validation : retour à l'ancienne
static const unsigned long OTA_ESSAI_MAX_MS     = 1200000UL; // 20 min sans AUCUN échange avec le relais, Wi-Fi ou pas
                                                             // (une version qui casse le Wi-Fi) : retour à l'ancienne

char journalTampon[JOURNAL_TAILLE];
size_t journalLong = 0;              // octets en attente dans journalTampon
uint32_t journalBase = 0;            // nombre d'octets déjà sortis du début du tampon (envoyés ou perdus)
uint32_t journalPerdues = 0;         // lignes perdues (tampon plein), signalées au relais
bool journalDebutLigne = true;
SemaphoreHandle_t mutexJournal = NULL;
volatile bool relaisConfigure = false;   // relais ET jeton présents : sinon on ne garde rien
volatile bool consoleLive = false;       // le relais dit qu'une page console est ouverte
volatile bool consoleVite = false;       // ... et qu'on vient d'y taper une commande (échanges plus rapprochés)
volatile bool consoleVeille = false;     // console vue il y a moins de 3 min, plus ouverte (échanges toutes les 5 s)
// Où en est la tâche du relais (affiché par status) : pour voir tout de suite où elle attend si les échanges cessent.
enum EtatRelais : uint8_t { RELAIS_DEMARRAGE, RELAIS_SANS_RESEAU, RELAIS_ATTENTE, RELAIS_VERROU, RELAIS_MEMOIRE,
                            RELAIS_ECHANGE, RELAIS_MAJ };
volatile uint8_t etatRelais = RELAIS_DEMARRAGE;
volatile unsigned long tEtatRelais = 0;            // depuis quand (millis)
volatile unsigned long attenteRelaisMs = 0;        // délai avant l'échange suivant
static void changerEtatRelais(uint8_t e) { if (etatRelais != e) { etatRelais = e; tEtatRelais = millis(); } }
volatile bool syncDemandee = false;      // envoyer tout de suite (commande reçue, mise à jour...)
volatile uint8_t demandeMaj = 0;         // 1 = vérifier | 2 = vérifier et installer (commande « maj »)
unsigned long tDernierSyncOK = 0;        // dernier échange réussi avec le relais (0 = jamais)
int dernierCodeRelais = 0;
volatile uint32_t dureeEchangeMs = 0;    // durée du dernier échange réussi avec le relais, connexion comprise (en-tête X-Rtt)
uint32_t nbSyncOK = 0, nbSyncEchecs = 0;
uint32_t nbSyncRattrapes = 0;   // échecs de connexion rattrapés par le 2e essai (2 s plus tard), sans message
Preferences prefsOta;                    // espace « ota » : suivi d'une mise à jour en cours d'essai
bool otaEnEssai = false;                 // ce démarrage est celui d'une nouvelle version pas encore validée
String otaAncienne;                      // emplacement (app0 / app1) de la version précédente

void retourAncienneVersion(const char* raison, bool marquer);

// Numéro de version du programme resté dans l'AUTRE emplacement. L'en-tête de l'image (esp_app_desc) ne donne que la date
// de fabrication de la bibliothèque Arduino précompilée, pas celle de notre programme : on note donc le numéro de version
// (FW_VERSION) du programme qu'on est sur le point de quitter, avec l'empreinte (date + heure) de son en-tête pour être sûr
// que l'emplacement n'a pas été réécrit depuis (flash USB). Sans note valable : « version inconnue ».
static String empreinteProgramme(const esp_partition_t* p) {
  esp_app_desc_t desc;
  if (p == NULL || esp_ota_get_partition_description(p, &desc) != ESP_OK) return "";
  return String(desc.date) + " " + String(desc.time) + " " + String(desc.app_elf_sha256[0], HEX) + String(desc.app_elf_sha256[1], HEX)
         + String(desc.app_elf_sha256[2], HEX) + String(desc.app_elf_sha256[3], HEX);
}
// À appeler juste avant de quitter le programme tournant dans « actuel » (mise à jour, retour manuel ou automatique).
static void noterProgrammeQuitte(const esp_partition_t* actuel) {
  if (actuel == NULL || (uint32_t)FW_VERSION == 0) return;
  prefsOta.putString("ps", actuel->label);
  prefsOta.putString("pd", empreinteProgramme(actuel));
  prefsOta.putULong("pv", (uint32_t)FW_VERSION);
}
// Texte pour la console : « version 2612102020 » ou « version inconnue ».
static String versionProgrammeAutre(const esp_partition_t* autre) {
  if (autre != NULL && prefsOta.getULong("pv", 0) != 0 && prefsOta.getString("ps", "") == autre->label
      && prefsOta.getString("pd", "x") == empreinteProgramme(autre))
    return "version " + String(prefsOta.getULong("pv", 0));
  return "version inconnue";
}

// Arduino valide d'office une nouvelle version dès son démarrage : on préfère la valider nous-mêmes (surveillerOta).
extern "C" bool verifyRollbackLater() { return true; }

// --- journal ---
// Fait sortir les r premiers octets du tampon (r <= journalLong ; mutexJournal pris).
static void journalSortir(size_t r) {
  memmove(journalTampon, journalTampon + r, journalLong - r);
  journalLong -= r;
  journalBase += r;
}

// Retire les plus vieilles lignes pour faire de la place (au moins "besoin" octets).
static void journalLibererPlace(size_t besoin) {
  if (journalLong + besoin <= JOURNAL_TAILLE) return;
  size_t aRetirer = journalLong + besoin - JOURNAL_TAILLE;
  if (aRetirer < JOURNAL_TAILLE / 4) aRetirer = JOURNAL_TAILLE / 4;     // on libère d'un coup un quart du tampon
  if (aRetirer > journalLong) aRetirer = journalLong;
  // coupe sur une fin de ligne pour ne pas envoyer une ligne amputée
  while (aRetirer < journalLong && journalTampon[aRetirer - 1] != '\n') aRetirer++;
  for (size_t i = 0; i < aRetirer; i++) if (journalTampon[i] == '\n') journalPerdues++;
  journalSortir(aRetirer);
}

static void journalAjouter(const char* b, size_t n) {
  if (n > JOURNAL_TAILLE / 2) n = JOURNAL_TAILLE / 2;
  journalLibererPlace(n);
  memcpy(journalTampon + journalLong, b, n);
  journalLong += n;
}

// Chaque ligne du journal commence par l'instant où elle a été écrite (millis) et une tabulation :
// le relais en déduit l'heure exacte de chaque ligne, même envoyée 30 s plus tard.
void journalEcrire(const uint8_t* b, size_t n) {
  if (!relaisConfigure || mutexJournal == NULL) return;
  if (xSemaphoreTake(mutexJournal, pdMS_TO_TICKS(50)) != pdTRUE) return;   // jamais bloquer celui qui écrit
  for (size_t i = 0; i < n; i++) {
    char c = (char)b[i];
    if (c == '\r') continue;
    if (journalDebutLigne) {
      char pre[16];
      int k = snprintf(pre, sizeof(pre), "%lu\t", millis());
      journalAjouter(pre, (size_t)k);
      journalDebutLigne = false;
    }
    journalAjouter(&c, 1);
    if (c == '\n') journalDebutLigne = true;
  }
  xSemaphoreGive(mutexJournal);
}

// Copie dans dest le début du journal, coupé sur une fin de ligne (une ligne commencée attend sa fin, sauf si
// elle est démesurée). Renvoie la longueur ; *base = position de départ (pour journalRetirer).
static size_t journalExtraire(char* dest, size_t max, uint32_t* base) {
  xSemaphoreTake(mutexJournal, portMAX_DELAY);
  *base = journalBase;
  size_t n = (journalLong < max) ? journalLong : max;
  size_t k = n;
  while (k > 0 && journalTampon[k - 1] != '\n') k--;
  if (k > 0 || n < max) n = k;            // sinon : une seule ligne plus longue que max, envoyée coupée
  memcpy(dest, journalTampon, n);
  xSemaphoreGive(mutexJournal);
  return n;
}

// Le relais a bien reçu n octets partis de base : on les retire (sauf ceux déjà sortis entre-temps, tampon plein).
static void journalRetirer(uint32_t base, size_t n) {
  xSemaphoreTake(mutexJournal, portMAX_DELAY);
  uint32_t dejaSortis = journalBase - base;
  if (n > dejaSortis) journalSortir(min((size_t)(n - dejaSortis), journalLong));
  xSemaphoreGive(mutexJournal);
}

// Copie de cfgRelais ou de cfgJeton, prise sous mutexEnvoi (« set relais » et « set jeton » les changent sous ce verrou).
static String lireReglageRelais(const String &reglage) {
  String r;
  if (mutexEnvoi) xSemaphoreTake(mutexEnvoi, portMAX_DELAY);
  r = reglage;
  if (mutexEnvoi) xSemaphoreGive(mutexEnvoi);
  return r;
}

void majRelaisConfigure() {
  relaisConfigure = cfgRelais.startsWith("https://") && cfgJeton.length() >= 16;
}

// --- signature et empreinte ---
// Empreinte SHA-256 d'un texte, en hexadécimal minuscule (64 caractères).
static void enHexa(const uint8_t* b, size_t n, char* sortie) {
  static const char H[] = "0123456789abcdef";
  for (size_t i = 0; i < n; i++) { sortie[2 * i] = H[b[i] >> 4]; sortie[2 * i + 1] = H[b[i] & 15]; }
  sortie[2 * n] = 0;
}

#if OTA_POSSIBLE   // (sans clé publique, verifierMiseAJour refuse avant toute vérification)
static int valHexa(char c) {
  if (c >= '0' && c <= '9') return c - '0';
  if (c >= 'a' && c <= 'f') return c - 'a' + 10;
  if (c >= 'A' && c <= 'F') return c - 'A' + 10;
  return -1;
}

// La signature du manifeste est-elle bien celle de la clé privée du projet ?
// Message signé : "MAIR-OTA|<version>|<taille>|<sha256>" (ECDSA P-256 + SHA-256, signature DER en hexadécimal).
static bool signatureValide(const char* message, const char* sigHexa) {
  uint8_t sig[80];
  size_t lg = strlen(sigHexa), n = lg / 2;
  if (lg % 2 != 0 || n < 8 || n > sizeof(sig)) return false;
  for (size_t i = 0; i < n; i++) {
    int h = valHexa(sigHexa[2 * i]), l = valHexa(sigHexa[2 * i + 1]);
    if (h < 0 || l < 0) return false;
    sig[i] = (uint8_t)(h * 16 + l);
  }
  uint8_t empreinte[32];
  const mbedtls_md_info_t* info = mbedtls_md_info_from_type(MBEDTLS_MD_SHA256);
  if (info == NULL || mbedtls_md(info, (const unsigned char*)message, strlen(message), empreinte) != 0) return false;
  mbedtls_pk_context cle;
  mbedtls_pk_init(&cle);
  bool ok = mbedtls_pk_parse_public_key(&cle, (const unsigned char*)CLE_PUBLIQUE_OTA, strlen(CLE_PUBLIQUE_OTA) + 1) == 0
            && mbedtls_pk_verify(&cle, MBEDTLS_MD_SHA256, empreinte, sizeof(empreinte), sig, n) == 0;
  mbedtls_pk_free(&cle);
  return ok;
}
#endif

// --- échanges avec le relais ---
ClientTlsDate clientRelais("Relais");   // vérifie aussi la date du certificat à chaque ouverture

// Connexion gardée ouverte pendant que la console est ouverte (échanges toutes les 1 à 2 s) : la poignée de main
// chiffrée (6 à 7 s sur la carte) n'est faite qu'une fois pour une série d'échanges au lieu d'une à chaque fois, ce qui
// fait passer un échange de ~6,7 s à moins d'1 s. Mettre 0 pour revenir à une connexion par échange.
#ifndef RELAIS_CONNEXION_GARDEE
#define RELAIS_CONNEXION_GARDEE 1
#endif
// La série dure tant que la console est ouverte, MAIS se termine dès qu'une autre tâche attend le verrou HTTPS (AirCarto,
// mise à jour...) : connexion fermée et verrou rendu à la fin de l'échange en cours (1 à 2 s). RELAIS_SERIE_MAX borne la durée
// de toute façon (60 échanges de ~1,3 s, soit ~80 s ; 4 échanges seulement avant, ce qui refaisait une poignée de main
// de ~6 s tous les 4 échanges : 133 échanges neufs sur 147 dans le diagnostic).
static const uint8_t RELAIS_SERIE_MAX = 60;
static bool relaisVerrouGarde = false;   // vrai : tacheRelais garde le verrou HTTPS ET la connexion entre deux échanges
static uint8_t relaisSerie = 0;          // échanges déjà faits sur la connexion gardée
// Ferme la connexion gardée et rend le verrou (appelé avant tout ce qui a besoin du verrou ou de la mémoire de la connexion).
static void relaisLacher() {
  if (!relaisVerrouGarde && relaisSerie == 0) return;
  clientRelais.stop();
  relaisSerie = 0;
  if (relaisVerrouGarde) { relaisVerrouGarde = false; rendreVerrouTls(); }
}

// Prépare une requête vers le relais (chemin = "/carte/...") avec le jeton de la carte.
// Par défaut une connexion par échange (setReuse(false)) : clientRelais (ClientTlsDate) vérifie certificat, nom et date à
// chaque ouverture, avant que le jeton ne parte ; aucune connexion chiffrée ne reste ouverte entre deux échanges.
// « reutiliser » : la connexion déjà ouverte sert encore (déjà vérifiée à son ouverture) ; seul l'échange de la console
// ouverte le demande (synchroniserRelais).
static bool ouvrirRequete(HTTPClient& http, const char* chemin, bool reutiliser = false) {
  http.setConnectTimeout(8000);
  http.setTimeout(10000);
  http.setReuse(reutiliser);
  if (!http.begin(clientRelais, lireReglageRelais(cfgRelais) + chemin)) return false;
  http.addHeader("Authorization", "Bearer " + lireReglageRelais(cfgJeton));
  return true;
}

// Calibrage reçu du relais (champ « cal » de la réponse) : { v, d, pm1: [b,a,c,k,h0(,q,dh)], pm25: [...], pm10: [...],
// co2: [b,a] ou [b,a,c,h0,e,T0,hmin,hmax,Tmin,Tmax] }.
// Grandeur absente = pas de correction pour elle ; v = 0 : aucun calibrage. Vérifié ici (nombres, bornes), puis confié
// à loop(), qui l'applique entre deux dessins et le range en mémoire (appliquerCalibrageRecu).
static bool lireCoefPM(JsonVariantConst t, CoefPM &c) {
  c = CoefPM{};
  if (t.isNull()) return true;
  JsonArrayConst a = t.as<JsonArrayConst>();
  if (a.isNull() || (a.size() != 5 && a.size() != 7)) return false;   // 7 : modèle étendu (q et dh en plus)
  for (JsonVariantConst x : a) if (!x.is<float>()) return false;
  c.actif = true;
  c.b = a[0].as<float>(); c.a = a[1].as<float>(); c.c = a[2].as<float>(); c.k = a[3].as<float>(); c.h0 = a[4].as<float>();
  if (a.size() == 7) { c.q = a[5].as<float>(); c.dh = a[6].as<float>(); }
  return true;
}
static void recevoirCalibrage(JsonVariantConst cal) {
  if (!cal["v"].is<uint32_t>()) return;
  CalibrageCarte k = {};
  k.format = CAL_FORMAT;
  k.version = cal["v"].as<uint32_t>();
  snprintf(k.date, sizeof(k.date), "%s", cal["d"] | "");
  bool ok = lireCoefPM(cal["pm1"], k.pm1) && lireCoefPM(cal["pm25"], k.pm25) && lireCoefPM(cal["pm10"], k.pm10);
  JsonArrayConst c = cal["co2"].as<JsonArrayConst>();
  if (ok && !c.isNull()) {
    ok = c.size() == 2 || c.size() == 10;   // 10 : terme température/humidité
    for (JsonVariantConst x : c) if (!x.is<float>()) ok = false;
    if (ok) {
      k.co2Actif = true; k.co2B = c[0].as<float>(); k.co2A = c[1].as<float>();
      if (c.size() == 10) {
        k.co2C = c[2].as<float>(); k.co2H0 = c[3].as<float>(); k.co2E = c[4].as<float>(); k.co2T0 = c[5].as<float>();
        k.co2Hmin = c[6].as<float>(); k.co2Hmax = c[7].as<float>(); k.co2Tmin = c[8].as<float>(); k.co2Tmax = c[9].as<float>();
      }
    }
  }
  calVersionVue = k.version;   // même refusé : le relais ne le renverra plus à chaque échange
  if (!ok || !calibrageValide(k)) {
    Console.printf("Calibrage %lu reçu du relais : illisible ou hors bornes, ignoré.\n", (unsigned long)k.version);
    return;
  }
  portENTER_CRITICAL(&verrouCal);
  calRecu = k;
  calRecuPret = true;
  portEXIT_CRITICAL(&verrouCal);
}

// ---------- Diagnostic détaillé de la liaison avec le relais ----------
// Tout ce qui sert à comprendre un échec est gardé ici et affiché par « diag relais » (aussi à distance, sans HTTPS) :
// cause en clair, étape atteinte, durées, mémoire, Wi-Fi, compteurs par cause, derniers incidents, état de la connexion
// gardée, dernière mise à jour. Jamais de jeton ni d'adresse complète dans ces textes.
enum CauseRelais : uint8_t { CAUSE_CONNEXION, CAUSE_CERTIFICAT, CAUSE_MEMOIRE, CAUSE_DELAI, CAUSE_COUPEE, CAUSE_JETON, CAUSE_QUOTA,
                             CAUSE_SERVEUR, CAUSE_AUTRE, CAUSE_NB };
static const char* const NOMS_CAUSES[CAUSE_NB] = {"connexion impossible", "certificat / TLS", "mémoire", "délai dépassé",
                                                  "connexion coupée", "jeton refusé", "quota / blocage", "erreur du relais", "autre"};
static const char* const CONSEILS_CAUSES[CAUSE_NB] = {
    "box ou Internet coupés, DNS en panne, adresse du relais fausse (set relais) : voir 'Diagnostic réseau' ci-dessus ou 'diag tls'",
    "heure de la carte fausse, certificat du relais changé ou racine absente du bundle : 'diag tls' donne le détail",
    "mémoire trop morcelée pour ouvrir une connexion chiffrée : 'reboot' la rend (si cela revient, copier ce diagnostic)",
    "relais lent, liaison saturée ou Wi-Fi faible : voir le signal et la durée des échanges",
    "le serveur ou la box a fermé la connexion en cours d'échange : surtout un problème de liaison",
    "le jeton de la carte n'est pas celui du relais : 'set jeton <jeton>' au câble USB (même valeur que JETON_CARTE)",
    "trop d'essais refusés (blocage de 15 min) ou quota Cloudflare du jour atteint : patienter, vérifier le jeton",
    "le relais répond une erreur (GitHub injoignable, bogue) : voir son journal Cloudflare",
    "cas non classé : copier ce diagnostic"};
struct IncidentRelais {
  uint32_t t;                 // secondes depuis le démarrage
  int16_t code;               // < 0 : code HTTPClient ; > 0 : code HTTP
  uint8_t cause, neuve;       // CauseRelais ; 1 = connexion neuve (poignée de main), 0 = connexion gardée réutilisée
  uint16_t ms, ouvertureMs;   // durée de l'échange et de l'ouverture de la connexion (plafonnées à 65 s)
  uint32_t memoire, bloc;     // mémoire libre et plus grand bloc au moment de l'échec
  int8_t rssi;
  char tls[44];               // dernière erreur TLS (texte de la bibliothèque)
};
static const uint8_t INCIDENTS_MAX = 12;
static IncidentRelais incidentsRelais[INCIDENTS_MAX];
static uint32_t nbIncidentsRelais = 0;
static uint32_t nbParCause[CAUSE_NB];
static uint32_t nbEchNeufs = 0, nbEchGardes = 0, sommeMsNeufs = 0, sommeMsGardes = 0, nbNonGardee = 0;
static uint16_t msEchMax = 0;
static char enteteConnexionRelais[24] = "";   // en-tête « Connection » de la dernière réponse du relais
static int tailleReponseRelais = 0;           // taille annoncée de cette réponse (-1 : en morceaux)

static const char* explicationCodeRelais(int code) {
  switch (code) {
    case -1:  return "impossible d'ouvrir la connexion (réseau, DNS ou poignée de main chiffrée : voir le détail TLS)";
    case -2:  return "envoi de l'en-tête interrompu (connexion coupée pendant l'envoi)";
    case -3:  return "envoi du paquet interrompu (connexion coupée pendant l'envoi)";
    case -4:  return "connexion absente au moment d'envoyer (fermée entre deux échanges)";
    case -5:  return "connexion perdue en attendant la réponse";
    case -6:  return "pas de flux de réponse";
    case -7:  return "le serveur ne parle pas HTTP";
    case -8:  return "mémoire insuffisante pour la réponse";
    case -9:  return "encodage de la réponse non géré";
    case -10: return "écriture de la réponse impossible";
    case -11: return "pas de réponse dans le délai (10 s)";
    case 400: return "requête refusée par le relais (en-têtes ou paquet incorrects)";
    case 401: return "jeton refusé par le relais";
    case 403: return "accès interdit par le relais";
    case 404: return "route inconnue : le relais est plus ancien que la carte (npx wrangler deploy)";
    case 413: return "paquet trop gros pour le relais";
    case 429: return "trop d'essais ou quota : le relais refuse temporairement";
    case 500: return "erreur interne du relais";
    case 502: return "le relais ne joint pas GitHub";
    case 503: return "relais indisponible ou quota Cloudflare du jour atteint";
    default:  return code >= 500 ? "erreur du relais" : code > 0 ? "réponse HTTP inattendue" : "erreur inconnue";
  }
}
static const char* etapeCodeRelais(int code) {
  if (code == -1) return "ouverture de la connexion";
  if (code == -2 || code == -3) return "envoi";
  if (code == -4) return "avant l'envoi (connexion déjà fermée)";
  if (code == -5 || code == -11) return "attente de la réponse";
  if (code > 0) return "réponse du relais";
  return "lecture de la réponse";
}
static uint8_t causeRelais(int code, const char* tls) {
  if (code == 401 || code == 403) return CAUSE_JETON;
  if (code == 429 || code == 503) return CAUSE_QUOTA;
  if (code >= 500) return CAUSE_SERVEUR;
  if (code > 0) return CAUSE_AUTRE;
  if (code == -8) return CAUSE_MEMOIRE;
  if (code == -11) return CAUSE_DELAI;
  if (code == -2 || code == -3 || code == -4 || code == -5) return CAUSE_COUPEE;
  if (code == -1) {
    if (strstr(tls, "X509") || strstr(tls, "ertificat") || strstr(tls, "ERTIFICATE") || strstr(tls, "vrfy") || strstr(tls, "VERIFY"))
      return CAUSE_CERTIFICAT;
    if (strstr(tls, "emory") || strstr(tls, "ALLOC") || strstr(tls, "BIGNUM")) return CAUSE_MEMOIRE;
    return CAUSE_CONNEXION;
  }
  return CAUSE_AUTRE;
}
// Note un échange terminé (réussi ou non) : durées, connexion neuve ou gardée, et, en cas d'échec, l'incident complet.
static void noterEchangeRelais(bool ok, int code, bool neuve, unsigned long ms, unsigned long msOuverture) {
  const uint16_t ms16 = ms > 65535UL ? 65535 : (uint16_t)ms;
  if (neuve) { nbEchNeufs++; sommeMsNeufs += ms16; } else { nbEchGardes++; sommeMsGardes += ms16; }
  if (ms16 > msEchMax) msEchMax = ms16;
  if (ok) return;
  IncidentRelais& i = incidentsRelais[nbIncidentsRelais % INCIDENTS_MAX];
  nbIncidentsRelais++;
  i = IncidentRelais{};
  if (code < 0) clientRelais.lastError(i.tls, sizeof(i.tls));
  i.t = millis() / 1000UL;
  i.code = (int16_t)code;
  i.cause = causeRelais(code, i.tls);
  i.neuve = neuve ? 1 : 0;
  i.ms = ms16;
  i.ouvertureMs = msOuverture > 65535UL ? 65535 : (uint16_t)msOuverture;
  i.memoire = heap_caps_get_free_size(MALLOC_CAP_8BIT | MALLOC_CAP_INTERNAL);
  i.bloc = heap_caps_get_largest_free_block(MALLOC_CAP_8BIT | MALLOC_CAP_INTERNAL);
  i.rssi = (int8_t)WiFi.RSSI();
  nbParCause[i.cause]++;
}
static const IncidentRelais* dernierIncidentRelais() {
  return nbIncidentsRelais ? &incidentsRelais[(nbIncidentsRelais - 1) % INCIDENTS_MAX] : nullptr;
}

// Dernière tentative de mise à jour à distance : où elle s'est arrêtée et pourquoi.
struct DiagMaj {
  char etape[28];
  char raison[140];
  uint32_t t0, tFin;            // millis() au début et à la fin
  uint32_t recu, total;         // octets écrits / attendus
  uint16_t tranches, reprises;  // tranches demandées, tranches à refaire
  uint32_t partie;              // dernière taille de tranche
  uint16_t neuves;              // tranches qui ont dû ouvrir une connexion neuve (poignée de main ~6 s)
  uint32_t msEntete, msCorps;   // temps à attendre la réponse (requête -> en-têtes) et à lire son corps
  uint32_t msLecture, msAttente; // dans les corps : temps dans read() (déchiffrement) et à attendre des données (delay)
  uint16_t enBloc;              // tranches lues par blocs (le reste : ancienne lecture octet par octet)
  uint32_t msTranches, msFlash; // temps passé sur les tranches (réseau + relais + écriture) et, dedans, à écrire en flash
  char connexion[16];           // en-tête « Connection » de la dernière tranche
  uint8_t tentee;               // 1 : une tentative a eu lieu depuis le démarrage
};
static DiagMaj diagMaj;
static void majEtape(const char* e) { snprintf(diagMaj.etape, sizeof(diagMaj.etape), "%s", e); }
// Échec de la mise à jour : écrit la raison (journal, console) et la garde pour « diag relais ».
static void majEchec(const char* fmt, ...) __attribute__((format(printf, 1, 2)));
static void majEchec(const char* fmt, ...) {
  va_list a;
  va_start(a, fmt);
  vsnprintf(diagMaj.raison, sizeof(diagMaj.raison), fmt, a);
  va_end(a);
  diagMaj.tFin = millis() | 1UL;
  Console.println(diagMaj.raison);
}

static uint32_t moyenneMs(uint32_t somme, uint32_t n) { return n ? somme / n : 0; }

// Rapport complet : « diag relais ». Aucune connexion HTTPS, donc utilisable même quand le relais ne répond plus (USB,
// Bluetooth) ; à distance il part avec le prochain échange réussi.
static void diagnosticRelais() {
  Console.printf("=== Diagnostic de la liaison avec le relais | version %lu | en marche depuis %lu s ===\n",
                 (unsigned long)FW_VERSION, (unsigned long)(millis() / 1000UL));
  // 1. configuration, Wi-Fi, heure, mémoire
  if (!relaisConfigure)
    Console.printf("configuration : INCOMPLÈTE (%s)\n", cfgRelais.length() == 0 ? "adresse absente : set relais <url> au câble USB" : "jeton absent : set jeton <jeton> au câble USB");
  else
    Console.printf("configuration : adresse et jeton présents (jeton de %u caractères)\n", (unsigned)lireReglageRelais(cfgJeton).length());
  Console.printf("Wi-Fi : %s | état %d | signal %d dBm | canal %d\n", reseauOK() ? "connecté" : "NON connecté", (int)WiFi.status(),
                 (int)WiFi.RSSI(), (int)WiFi.channel());
  if (nbDeconnexionsWifi)
    Console.printf("Wi-Fi : %u coupure(s) subie(s) depuis le démarrage, la dernière il y a %lu s : raison %d (%s)\n", (unsigned)nbDeconnexionsWifi,
                   (unsigned long)((millis() - tDerniereDecoWifi) / 1000UL), (int)raisonDeco, raisonLongue((uint8_t)raisonDeco));
  else Console.println("Wi-Fi : aucune coupure subie depuis le démarrage");
  Console.printf("heure : %s\n", heureValide() ? "réglée (les certificats peuvent être vérifiés)" : "NON RÉGLÉE (les certificats ne peuvent pas être vérifiés : tout échange chiffré échouera)");
  Console.printf("mémoire : %u libres, plus grand bloc %u, minimum depuis le démarrage %u | pile de la tâche du relais : %u octets libres au pire\n",
                 (unsigned)heap_caps_get_free_size(MALLOC_CAP_8BIT | MALLOC_CAP_INTERNAL),
                 (unsigned)heap_caps_get_largest_free_block(MALLOC_CAP_8BIT | MALLOC_CAP_INTERNAL),
                 (unsigned)esp_get_minimum_free_heap_size(), hTacheRelais ? (unsigned)uxTaskGetStackHighWaterMark(hTacheRelais) : 0u);
  // 2. état de la tâche et compteurs
  static const char* const ETATS_R[] = {"démarrage", "attend le Wi-Fi", "attend l'échange suivant", "attend le verrou HTTPS",
                                        "attend de la mémoire", "échange en cours", "mise à jour en cours"};
  Console.printf("tâche du relais : %s depuis %lu s | console %s | échanges toutes les %lu s\n",
                 etatRelais < 7 ? ETATS_R[etatRelais] : "?", (unsigned long)((millis() - tEtatRelais) / 1000UL),
                 consoleVite ? "ouverte (rapide)" : consoleLive ? "ouverte" : consoleVeille ? "en veille" : "fermée", (unsigned long)(attenteRelaisMs / 1000UL));
  char dernier[28];
  if (tDernierSyncOK) snprintf(dernier, sizeof(dernier), "il y a %lu s", (unsigned long)((millis() - tDernierSyncOK) / 1000UL));
  else snprintf(dernier, sizeof(dernier), "jamais");
  Console.printf("échanges : %u réussis, %u échoués, %u rattrapés au 2e essai | dernier réussi %s | dernier code %d (%s)\n",
                 (unsigned)nbSyncOK, (unsigned)nbSyncEchecs, (unsigned)nbSyncRattrapes, dernier, dernierCodeRelais,
                 (dernierCodeRelais == 200 || dernierCodeRelais == 0) ? "ok" : explicationCodeRelais(dernierCodeRelais));
  // 3. connexion gardée
  Console.printf("connexion gardée : %s | %u échanges sur connexion gardée (moyenne %lu ms), %u sur connexion neuve (moyenne %lu ms), plus long %u ms\n",
                 RELAIS_CONNEXION_GARDEE ? "activée" : "désactivée", (unsigned)nbEchGardes, (unsigned long)moyenneMs(sommeMsGardes, nbEchGardes),
                 (unsigned)nbEchNeufs, (unsigned long)moyenneMs(sommeMsNeufs, nbEchNeufs), (unsigned)msEchMax);
  if (RELAIS_CONNEXION_GARDEE && nbEchGardes == 0 && nbEchNeufs > 3 && nbNonGardee > 0)
    Console.printf("  -> la connexion n'est JAMAIS réutilisée (fermée %u fois juste après un échange) | en-tête Connection du relais : \"%s\" | taille annoncée %d\n",
                   (unsigned)nbNonGardee, enteteConnexionRelais, tailleReponseRelais);
  else if (nbNonGardee)
    Console.printf("  -> connexion fermée juste après un échange %u fois | dernier en-tête Connection du relais : \"%s\"\n", (unsigned)nbNonGardee, enteteConnexionRelais);
  // 4. échecs par cause, derniers incidents
  uint32_t total = 0;
  for (uint8_t c = 0; c < CAUSE_NB; c++) total += nbParCause[c];
  if (total == 0) {
    Console.println("incidents : aucun depuis le démarrage");
  } else {
    String parCause;
    for (uint8_t c = 0; c < CAUSE_NB; c++)
      if (nbParCause[c]) parCause += String(parCause.length() ? ", " : "") + NOMS_CAUSES[c] + " " + String((unsigned)nbParCause[c]);
    Console.printf("incidents depuis le démarrage : %u au total (%s)\n", (unsigned)total, parCause.c_str());
    const uint32_t maintenant = millis() / 1000UL;
    uint8_t vus = 0;
    for (uint32_t k = nbIncidentsRelais; k > 0 && vus < 5 && vus < INCIDENTS_MAX; k--, vus++) {
      const IncidentRelais& i = incidentsRelais[(k - 1) % INCIDENTS_MAX];
      Console.printf("  il y a %lu s : [%s] code %d (%s) | étape : %s | %u ms (ouverture %u ms, connexion %s) | mémoire %u, bloc %u | %d dBm%s%s\n",
                     (unsigned long)(maintenant - i.t), NOMS_CAUSES[i.cause], (int)i.code, explicationCodeRelais(i.code), etapeCodeRelais(i.code),
                     (unsigned)i.ms, (unsigned)i.ouvertureMs, i.neuve ? "neuve" : "gardée", (unsigned)i.memoire, (unsigned)i.bloc, (int)i.rssi,
                     i.tls[0] ? " | TLS : " : "", i.tls);
    }
    const IncidentRelais* der = dernierIncidentRelais();
    if (der) Console.printf("cause probable du dernier incident : %s\n", CONSEILS_CAUSES[der->cause]);
  }
  // 5. dernier redémarrage et plantages
  Console.printf("dernier redémarrage : cause %d (%s)%s%s\n", (int)esp_reset_reason(), texteCauseRedemarrage(esp_reset_reason()),
                 textePlantageDernier.length() ? " | " : "", textePlantageDernier.c_str());
  historiquePlantagesAfficher(3);
  Console.println("détail du dernier plantage : « plantages detail », « plantages reseau », « plantages journal » ; réseau en direct : « diag lwip »");
  // 6. dernière mise à jour
  if (!diagMaj.tentee) {
    Console.println("mise à jour : aucune tentative depuis le démarrage");
  } else {
    Console.printf("mise à jour : dernière tentative à l'étape « %s » | %lu / %lu octets | %u tranches (%u refaites, dernière de %lu octets) | %lu s\n",
                   diagMaj.etape, (unsigned long)diagMaj.recu, (unsigned long)diagMaj.total, (unsigned)diagMaj.tranches,
                   (unsigned)diagMaj.reprises, (unsigned long)diagMaj.partie,
                   (unsigned long)(((diagMaj.tFin ? diagMaj.tFin : millis()) - diagMaj.t0) / 1000UL));
    if (diagMaj.tranches)
      Console.printf("  téléchargement : %lu Ko/s en moyenne sur les tranches | %u connexions neuves sur %u tranches (en-tête Connection : \"%s\") | %lu s sur les tranches dont %lu s à écrire en flash\n",
                     diagMaj.msTranches ? (unsigned long)(diagMaj.recu * 1000ULL / 1024ULL / diagMaj.msTranches) : 0UL,
                     (unsigned)diagMaj.neuves, (unsigned)diagMaj.tranches, diagMaj.connexion,
                     (unsigned long)(diagMaj.msTranches / 1000UL), (unsigned long)(diagMaj.msFlash / 1000UL));
    if (diagMaj.raison[0]) Console.printf("  raison : %s\n", diagMaj.raison);
  }
  Console.printf("vérifications de certificat par bundle depuis le démarrage : %lu ('diag tls' teste les connexions une par une)\n",
                 (unsigned long)nbVerifsBundle);
  Console.println("=== fin du diagnostic : copier toutes ces lignes ===");
}

// Un échange : envoie un paquet du journal, reçoit l'état de la console et les commandes en attente.
static bool synchroniserRelais() {
  static char paquet[PAQUET_MAX_OCTETS];
  uint32_t base = 0;
  size_t n = journalExtraire(paquet, sizeof(paquet), &base);
  const unsigned long tDebutEchange = millis();
  // static : le destructeur de HTTPClient ferme le client qu'on lui a prêté (clientRelais). Un HTTPClient local, détruit à
  // la fin de chaque échange, fermait donc la connexion gardée à chaque fois : la poignée de main (6 à 7 s) était refaite
  // à chaque échange malgré setReuse(true). Seul http.end() décide maintenant (fermée si reutiliser est faux).
  static HTTPClient http;
  const unsigned long ouvertureAvant = clientRelais.tOuverture;   // change si une connexion neuve s'ouvre (poignée de main)
  // Toujours « Connection: keep-alive » : on ignore si la console vient de s'ouvrir tant que le relais n'a pas répondu, et un
  // échange demandé en « Connection: close » reçoit un « close » en retour : la connexion était alors fermée par le serveur
  // pour le premier échange de chaque série, et l'échange suivant refaisait une poignée de main (~6 s). Au repos, tacheRelais
  // ferme elle-même la connexion juste après l'échange (voir RELAIS_CONNEXION_GARDEE).
  const bool reutiliser = RELAIS_CONNEXION_GARDEE;
  if (!ouvrirRequete(http, "/carte/sync", reutiliser)) {
    dernierCodeRelais = HTTPC_ERROR_CONNECTION_REFUSED;
    noterEchangeRelais(false, HTTPC_ERROR_CONNECTION_REFUSED, false, millis() - tDebutEchange, 0);
    return false;
  }
  http.addHeader("Content-Type", "text/plain; charset=utf-8");
  // X-Cal : version du calibrage de l'écran (le relais ne renvoie les coefficients que s'ils ont changé)
  // X-Proto : ce que cette carte sait faire (le relais en déduit le rythme qu'elle suit, affiché par la console)
  // X-Rtt : durée du PRÉCÉDENT échange (ms) ; X-Rssi : force du Wi-Fi (dBm) : page « Réseau » de la console
  static const char* const EN_TETES[] = {"X-Millis", "X-Version", "X-Boot", "X-Perdues", "X-Cal", "X-Proto", "X-Rtt"};
  const unsigned long valeurs[] = {millis(), (unsigned long)FW_VERSION, (unsigned long)bootId, (unsigned long)journalPerdues,
                                   (unsigned long)calVersionVue, (unsigned long)PROTO_RELAIS, (unsigned long)dureeEchangeMs};
  for (uint8_t i = 0; i < 7; i++) {
    char v[24];
    snprintf(v, sizeof(v), "%lu", valeurs[i]);
    http.addHeader(EN_TETES[i], v);
  }
  {
    char v[12];
    snprintf(v, sizeof(v), "%d", (int)WiFi.RSSI());
    http.addHeader("X-Rssi", v);
  }
  static const char* CLES_REPONSE[] = {"Connection"};
  http.collectHeaders(CLES_REPONSE, 1);
  int code = http.POST((uint8_t*)paquet, n);
  dernierCodeRelais = code;
  if (code == 200) {
    snprintf(enteteConnexionRelais, sizeof(enteteConnexionRelais), "%s", http.header("Connection").c_str());
    tailleReponseRelais = http.getSize();
  }
  const bool neuve = clientRelais.tOuverture != ouvertureAvant;
  const unsigned long msOuverture = neuve ? clientRelais.tOuverture - tDebutEchange : 0;
  if (code != 200) {
    http.end();
    noterEchangeRelais(false, code, neuve, millis() - tDebutEchange, msOuverture);
    if (code == 401) LOG("Relais : jeton refusé (set jeton, au câble USB).\n");
    return false;
  }
  String rep = lireReponse(http, 8192);   // état de la console + commandes en attente : quelques centaines d'octets
  http.end();
  dureeEchangeMs = (uint32_t)(millis() - tDebutEchange);
  noterEchangeRelais(true, code, neuve, dureeEchangeMs, msOuverture);
  journalRetirer(base, n);
  journalPerdues = 0;
  JsonDocument doc;
  if (deserializeJson(doc, rep)) return true;   // reçu, mais réponse illisible
  consoleLive = doc["live"] | false;
  consoleVite = consoleLive && (doc["vite"] | false);   // (ancien relais : jamais)
  consoleVeille = !consoleLive && (doc["veille"] | false);
  // heure du relais (Cloudflare, HTTPS vérifié) : règle l'horloge si AirCarto n'a pas pu le faire, sinon la recoupe
  if (!doc["now"].isNull()) {
    if (!heureValide()) reglerHeureDepuisServeur(doc["now"].as<JsonVariant>());
    else corrigerHorlogeDepuisServeur(doc["now"].as<JsonVariant>(), String(), "le relais");
  }
  for (JsonVariant c : doc["cmds"].as<JsonArray>()) {
    const char* t = c.as<const char*>();
    if (t && *t) deposerCommande(t, SOURCE_RELAIS);
  }
  if (!doc["cal"].isNull()) recevoirCalibrage(doc["cal"].as<JsonVariantConst>());
  return true;
}

#if BLUETOOTH_ACTIF
extern volatile bool btConnecte;   // (section BLUETOOTH, plus bas)
#endif
// Reçoit le programme téléchargé morceau par morceau : calcule son empreinte et l'écrit dans l'autre emplacement.
class FluxMaj : public Stream {
 public:
  FluxMaj(size_t total, esp_ota_handle_t h) : total(total), ota(h) {
    mbedtls_md_init(&ctx);
    ok = mbedtls_md_setup(&ctx, mbedtls_md_info_from_type(MBEDTLS_MD_SHA256), 0) == 0 && mbedtls_md_starts(&ctx) == 0;
  }
  ~FluxMaj() { mbedtls_md_free(&ctx); }
  size_t write(uint8_t c) override { return write(&c, 1); }
  size_t write(const uint8_t* b, size_t n) override {
    if (!ok || recu + n > total) { ok = false; return 0; }
    // L'emplacement est déjà effacé : pages seulement, une de 256 octets à la fois. Pendant une écriture en flash, les
    // deux cœurs s'arrêtent, l'écran aussi : un morceau entier du téléchargement (~1,5 Ko, plusieurs ms d'un coup)
    // faisait sauter une ou deux images de l'écran à chaque fois (scintillement pendant toute la mise à jour) ; une
    // page ne l'arrête qu'une fraction de ms. (Avec ECRAN_TEMPS_PRECIS, une écriture attend en plus la fin de l'éclair
    // en cours : jamais de ligne figée allumée.)
    const uint32_t t0 = micros();
    for (size_t i = 0; i < n; i += 256) {
      size_t k = (n - i < 256) ? n - i : 256;
      if (esp_ota_write(ota, b + i, k) != ESP_OK) { ok = false; return 0; }
    }
    diagMaj.msFlash += (micros() - t0 + 500UL) / 1000UL;   // « diag relais » : part de l'écriture en flash dans la durée
    mbedtls_md_update(&ctx, b, n);
    recu += n;
    majTOctet = millis();
    majProgression = (uint8_t)(recu * 100ULL / total);
    return n;
  }
  int available() override { return 0; }
  int read() override { return -1; }
  int peek() override { return -1; }
  void empreinte(char* hexa) {
    uint8_t e[32];
    mbedtls_md_finish(&ctx, e);
    enHexa(e, 32, hexa);
  }
  size_t total, recu = 0;
  bool ok = false;
 private:
  esp_ota_handle_t ota;
  mbedtls_md_context_t ctx;
};

// Lit le corps de la réponse (taille annoncée) par blocs et le confie à flux. HTTPClient::writeToStream demande les octets
// à WiFiClientSecure via Stream::readBytes, qui les lit UN PAR UN : chaque octet coûte un available() et un mbedtls_ssl_read
// (des dizaines de µs), soit ~20 Ko/s au maximum quelle que soit la qualité du Wi-Fi. Ici, un seul read() par bloc de
// 1460 octets (même mémoire temporaire que writeToStream). Sans taille annoncée (réponse « chunked ») ou sans mémoire :
// l'ancienne méthode.
template <class F>
static bool lireCorpsEnBloc(HTTPClient& http, F& flux) {
  int restant = http.getSize();
  uint8_t* tampon = restant > 0 ? (uint8_t*)heap_caps_malloc(1460, MALLOC_CAP_8BIT | MALLOC_CAP_INTERNAL) : nullptr;
  if (tampon == nullptr) { http.writeToStream(&flux); return false; }
  unsigned long tDonnee = millis();
  while (flux.ok && restant > 0) {
    int dispo = clientRelais.available();
    if (dispo <= 0) {
      if (!clientRelais.connected() || millis() - tDonnee > 20000UL) break;   // coupée, ou plus rien depuis 20 s
      delay(1);
      diagMaj.msAttente++;   // (~1 ms par tour d'attente)
      continue;
    }
    if (dispo > restant) dispo = restant;
    if (dispo > 1460) dispo = 1460;
    const uint32_t tLu = micros();
    int lu = clientRelais.read(tampon, dispo);
    diagMaj.msLecture += (micros() - tLu + 500UL) / 1000UL;
    if (lu <= 0) continue;
    tDonnee = millis();
    if (flux.write(tampon, lu) != (size_t)lu) break;
    restant -= lu;
  }
  heap_caps_free(tampon);
  return true;
}

// Flux qui jette ce qu'il reçoit (test de débit : rien n'est écrit en flash).
class FluxNul : public Stream {
 public:
  size_t write(uint8_t) override { recu++; return 1; }
  size_t write(const uint8_t*, size_t n) override { recu += n; return n; }
  int available() override { return 0; }
  int read() override { return -1; }
  int peek() override { return -1; }
  size_t recu = 0;
  bool ok = true;
};

// Commande « maj debit » : mesure le débit du relais vers la carte SANS rien écrire en flash, une première fois écran
// allumé, une seconde fois écran éteint (rafraîchissement arrêté) : montre si l'écran ou l'écriture en flash freine le Wi-Fi.
// Aucune mise à jour n'est installée. (Le relais montre ces tranches comme un téléchargement dans la console.)
static void testerDebit(HTTPClient& http, const char* tag, uint32_t taille) {
  static const size_t TR = 65536;
  static const uint8_t NB = 3;
  if (taille < 3UL * NB * TR) { Console.println("Test de débit : programme trop petit pour le test."); return; }
  wifi_ps_type_t psAvant = WIFI_PS_MIN_MODEM;   // comme pendant une vraie mise à jour : Wi-Fi sans veille
  bool psChange = false;
#if BLUETOOTH_ACTIF
  if (!btConnecte)
#endif
    psChange = esp_wifi_get_ps(&psAvant) == ESP_OK && psAvant != WIFI_PS_NONE && esp_wifi_set_ps(WIFI_PS_NONE) == ESP_OK;
  Console.printf("Test de débit : %u tranches de %u Ko dans 3 conditions : normale, écran éteint, écran éteint + diagnostic mémoire coupé (rien n'est écrit en flash, ~30 s)...\n",
                 (unsigned)NB, (unsigned)(TR / 1024));
  static const char* const NOMS[3] = {"normale", "écran ÉTEINT", "écran éteint + diagnostic mémoire coupé"};
  for (uint8_t phase = 0; phase < 3; phase++) {
    ecranSuspendu = (phase >= 1);
    diagMemoirePause = (phase == 2);
    FluxNul nul;
    bool ok = true;
    const unsigned long t0 = millis();
    for (uint8_t i = 0; i < NB && ok; i++) {
      char chemin[96];
      snprintf(chemin, sizeof(chemin), "/carte/firmware?tag=%s&essai=1&de=%lu&n=%u", tag, (unsigned long)((phase * NB + i) * TR), (unsigned)TR);
      if (!ouvrirRequete(http, chemin, true)) { ok = false; break; }
      http.setTimeout(20000);
      if (http.GET() == 200) lireCorpsEnBloc(http, nul); else ok = false;
      http.end();
    }
    ecranSuspendu = false;
    diagMemoirePause = false;
    const unsigned long ms = millis() - t0;
    Console.printf("Test de débit, %s : %lu octets en %lu ms = %lu Ko/s%s\n", NOMS[phase], (unsigned long)nul.recu,
                   ms, ms ? (unsigned long)(nul.recu * 1000ULL / 1024ULL / ms) : 0UL, ok ? "" : " (incomplet)");
    if (!ok) break;
  }
  if (psChange) esp_wifi_set_ps(psAvant);
}

// Commande « maj » : cherche la dernière version publiée ; installer = true : la télécharge et l'installe.
static void verifierMiseAJour(bool installer, bool testDebit = false) {
#if !OTA_POSSIBLE
  Console.println("Mise à jour à distance impossible : pas de clé publique (pio run -t cles, puis flash USB).");
  return;
#else
  HTTPClient http;
  diagMaj = DiagMaj{};       // dernière tentative, pour « diag relais » : étape atteinte et raison d'un arrêt
  diagMaj.tentee = 1;
  diagMaj.t0 = millis() | 1UL;
  majEtape("manifeste");
  // Connexion gardée ouverte jusqu'au téléchargement (tacheRelais la ferme à la fin) : la poignée de main chiffrée
  // (6 à 7 s) n'est faite qu'une fois, et le relais est prévenu de l'avancement sans attendre.
  if (!ouvrirRequete(http, testDebit ? "/carte/manifeste?essai=1" : "/carte/manifeste", true)) { majEchec("Mise à jour : relais injoignable (adresse du relais illisible)."); return; }
  int code = http.GET();
  if (code != 200) {
    char tls[44] = "";
    if (code < 0) clientRelais.lastError(tls, sizeof(tls));
    majEchec("Mise à jour : pas de manifeste (code %d : %s%s%s). Release GitHub publiée avec firmware.json ?", code,
             explicationCodeRelais(code), tls[0] ? " | TLS : " : "", tls);
    http.end();
    return;
  }
  String rep = lireReponse(http, 4096);
  http.end();
  JsonDocument doc;
  if (deserializeJson(doc, rep)) {
    majEchec("Mise à jour : manifeste illisible (%u octets reçus, JSON invalide ou tronqué).", (unsigned)rep.length());
    return;
  }
  majEtape("signature");
  uint32_t version = doc["version"] | 0UL;
  uint32_t taille  = doc["taille"] | 0UL;
  const char* sha = doc["sha256"] | "";   // (textes gardés dans doc jusqu'à la fin de la fonction : pas de copie)
  const char* sig = doc["sig"] | "";
  const char* tag = doc["tag"] | "";
  char message[100];   // 95 caractères au plus quand sha en fait 64 (seul cas où la signature est vérifiée)
  snprintf(message, sizeof(message), "MAIR-OTA|%lu|%lu|%s", (unsigned long)version, (unsigned long)taille, sha);
  if (strlen(sha) != 64 || *tag == 0) {
    majEchec("Mise à jour REFUSÉE : manifeste incomplet (empreinte de %u caractères au lieu de 64, étiquette %s).",
             (unsigned)strlen(sha), *tag ? "présente" : "absente");
    return;
  }
  if (!signatureValide(message, sig)) {
    majEchec("Mise à jour REFUSÉE : signature invalide (ce programme n'est pas signé par la clé du projet).");
    return;
  }
  diagMaj.total = taille;
  if (testDebit) { testerDebit(http, tag, taille); majEtape("terminée : test de débit"); diagMaj.tFin = millis() | 1UL; return; }
  Console.printf("Version installée : %lu | dernière publiée : %lu (%s, %lu octets, signature OK)\n",
                 (unsigned long)FW_VERSION, (unsigned long)version, tag, (unsigned long)taille);
  if (version <= (uint32_t)FW_VERSION) {
    Console.println("La carte est à jour.");
    majEtape("terminée : déjà à jour"); diagMaj.tFin = millis() | 1UL;
    return;
  }
  // Une version qui a déjà échoué sur cette carte (retour automatique à l'ancienne) n'est pas réinstallée à distance :
  // sinon une console volée pourrait la réinstaller en boucle (« maj installer » puis « reboot »), en usant la flash.
  if (version == prefsOta.getULong("refusee", 0)) {
    majEchec("Mise à jour REFUSÉE : la version %lu a déjà échoué sur cette carte (redémarrages en boucle). Publiez "
             "une version corrigée, ou tapez 'maj oublier' au câble USB pour l'autoriser à nouveau.", (unsigned long)version);
    return;
  }
  if (!installer) {
    Console.println("Pour l'installer : maj installer");
    majEtape("terminée : nouvelle version disponible"); diagMaj.tFin = millis() | 1UL;
    return;
  }
  majEtape("emplacement");

  const esp_partition_t* cible = esp_ota_get_next_update_partition(NULL);
  const esp_partition_t* actuelle = esp_ota_get_running_partition();
  if (cible == NULL || actuelle == NULL || taille > cible->size) {
    majEchec("Mise à jour impossible : pas d'emplacement libre assez grand (%s, programme de %lu octets, emplacement de %lu octets : table de partitions ?).",
             (cible == NULL || actuelle == NULL) ? "emplacement introuvable" : "trop petit", (unsigned long)taille,
             cible ? (unsigned long)cible->size : 0UL);
    return;
  }
  // Effacement de l'emplacement en UNE fois, avant le téléchargement. Pendant un effacement, la mémoire flash est
  // inaccessible : rien ne tourne, l'écran ne peut plus être rafraîchi. Avant (bibliothèque Update), un bloc de 64 Ko
  // était effacé tous les 64 Ko reçus : l'écran s'éteignait une fraction de seconde une vingtaine de fois pendant la
  // mise à jour (clignotement). Maintenant : écran éteint proprement 2 à 5 s, puis le téléchargement n'écrit plus que
  // des pages (pauses de moins d'1 ms, invisibles) et la progression s'affiche sans à-coups.
  Console.printf("Mise à jour : préparation de l'emplacement %s (%lu octets, écran éteint quelques secondes)...\n",
                 cible->label, (unsigned long)taille);
  // Le relais passe la console de « Vérification » à « préparation » (l'effacement qui suit ne laisse aucun échange).
  // Même HTTPClient que le manifeste (un second, détruit juste après, fermerait la connexion gardée).
  if (ouvrirRequete(http, "/carte/maj-etape?e=preparation", true)) {
    http.setTimeout(3000);
    http.GET();
    http.end();
  }
  majProgression = 0;          // écran MISE A JOUR (dessiné par loop) dès que l'écran revient
  majTOctet = millis();
  ecranSuspendu = true;
  esp_ota_handle_t ota = 0;
  esp_err_t err = esp_ota_begin(cible, taille, &ota);
  ecranSuspendu = false;
  if (err != ESP_OK) {
    majProgression = 0xFF;
    if (err == ESP_ERR_OTA_ROLLBACK_INVALID_STATE)
      majEchec("Mise à jour : préparation impossible, la version actuelle est encore en essai (validée 1 min après un échange avec le relais). Réessayez ensuite.");
    else
      majEchec("Mise à jour : préparation impossible (%s : effacement de l'emplacement %s refusé).", esp_err_to_name(err), cible->label);
    return;
  }
  majEtape("téléchargement");
  Console.printf("Téléchargement de %lu octets vers %s...\n", (unsigned long)taille, cible->label);
  FluxMaj flux(taille, ota);
  // Pendant le téléchargement seulement : Wi-Fi sans économie d'énergie. En veille modem, le point d'accès garde les
  // paquets jusqu'à la balise suivante (~100 ms) : avec la petite fenêtre TCP de la carte, chaque aller-retour d'acquittement
  // attend ce réveil et le débit s'effondre. Remis comme avant à la sortie de la fonction (quelle qu'en soit la cause).
  // Gardé tel quel si un téléphone est connecté en Bluetooth (la radio partagée a besoin de l'économie d'énergie).
  struct WifiSansVeille {
    wifi_ps_type_t avant = WIFI_PS_MIN_MODEM;
    bool change = false;
    WifiSansVeille() {
#if BLUETOOTH_ACTIF
      if (btConnecte) return;
#endif
      if (esp_wifi_get_ps(&avant) == ESP_OK && avant != WIFI_PS_NONE && esp_wifi_set_ps(WIFI_PS_NONE) == ESP_OK) change = true;
    }
    ~WifiSansVeille() { if (change) esp_wifi_set_ps(avant); }
  } wifiSansVeille;
  const unsigned long tTelechargement = millis();
  // Par tranches de PARTIE_OCTETS sur la connexion gardée ouverte : le relais ne donne la tranche suivante qu'une fois la
  // précédente reçue et écrite ici, donc la barre de la console suit ce que la carte a vraiment reçu (en un seul flux,
  // Cloudflare met tout le fichier en mémoire tampon en une seconde et la barre sautait à 100 %). Coût : un aller-retour
  // (quelques centaines de ms) par tranche. Une tranche qui échoue est redemandée là où l'écriture s'est arrêtée
  // (l'empreinte est calculée au fil de l'eau, la reprise est exacte) ; 3 échecs de suite sans un octet : abandon.
  // La taille de la tranche s'adapte au débit : chaque tranche coûte un aller-retour (poignée de main HTTP, relais, retour) ;
  // si ce coût domine (tranche > 600 ms), on passe à la taille double (jusqu'à 64 Ko) ; sur un réseau rapide (< 250 ms) on
  // revient vers 16 Ko, où la barre est la plus fine.
  static const size_t PARTIE_MIN = 16384, PARTIE_ANCIEN_RELAIS = 65536;
  // Mesuré : un gros morceau servi d'un coup arrive presque instantanément, alors que de petites tranches de 16 à 64 Ko
  // restaient à ~20 Ko/s (chaque tranche repart d'un débit TCP lent, avec un aller-retour de ~250 ms). La tranche double donc à
  // chaque fois, jusqu'à 512 Ko (la carte affiche sa propre barre au fil des octets écrits ; celle de la console avance par
  // tranche : 16, 32, 64, 128, 256, 512 Ko...). Un relais plus ancien refuse plus de 128 Ko : on retombe à 64 Ko.
  size_t plafondPartie = 524288;
  size_t partie = PARTIE_MIN;
  static const char* CLES_TRANCHE[] = {"Connection"};
  uint8_t echecsPartie = 0;
  int codePartie = 0;
  majTOctet = millis();        // l'effacement de l'emplacement a pris plusieurs secondes : le délai repart d'ici
  while (flux.ok && flux.recu < taille) {
    char plage[48];
    snprintf(plage, sizeof(plage), "&de=%lu&n=%u", (unsigned long)flux.recu, (unsigned)partie);
    String chemin = String("/carte/firmware?tag=") + tag + plage;
    const size_t avant = flux.recu;
    const unsigned long tPartie = millis();
    const unsigned long ouvertureAvant = clientRelais.tOuverture;
    diagMaj.tranches++;
    diagMaj.partie = (uint32_t)partie;
    if (ouvrirRequete(http, chemin.c_str(), true)) {
      http.setTimeout(20000);
      http.collectHeaders(CLES_TRANCHE, 1);
      const unsigned long tGet = millis();
      codePartie = http.GET();
      diagMaj.msEntete += millis() - tGet;
      if (codePartie == 200) {
        snprintf(diagMaj.connexion, sizeof(diagMaj.connexion), "%s", http.header("Connection").c_str());
        const unsigned long tCorps = millis();
        if (lireCorpsEnBloc(http, flux)) diagMaj.enBloc++;
        diagMaj.msCorps += millis() - tCorps;
      }
      http.end();
    } else codePartie = HTTPC_ERROR_CONNECTION_REFUSED;
    diagMaj.recu = flux.recu;
    const unsigned long ms = millis() - tPartie;
    const bool neuve = clientRelais.tOuverture != ouvertureAvant;
    diagMaj.msTranches += ms;
    if (neuve) diagMaj.neuves++;
    if (flux.recu > avant) {
      echecsPartie = 0;
      // Chaque tranche coûte un aller-retour, et ~6 s de plus si elle doit rouvrir la connexion : sur une liaison où la
      // connexion ne reste pas ouverte, on grossit les tranches (jusqu'à 128 Ko) pour payer cette poignée de main moins
      // souvent ; sur une connexion gardée 64 Ko suffisent (la barre avance par pas de la taille de la tranche).
      if (partie < plafondPartie) partie = (partie * 2 < plafondPartie) ? partie * 2 : plafondPartie;
      continue;
    }
    diagMaj.reprises++;
    if (partie > PARTIE_ANCIEN_RELAIS && codePartie == 400) { plafondPartie = partie = PARTIE_ANCIEN_RELAIS; }   // relais pas à jour
    if (++echecsPartie >= 3) {
      esp_ota_abort(ota); majProgression = 0xFF;
      char tls[44] = "";
      if (codePartie < 0) clientRelais.lastError(tls, sizeof(tls));
      majEchec("Mise à jour : téléchargement interrompu à %lu / %lu octets (tranche de %u octets refusée 3 fois : code %d, %s%s%s).",
               (unsigned long)flux.recu, (unsigned long)taille, (unsigned)partie, codePartie, explicationCodeRelais(codePartie),
               tls[0] ? " | TLS : " : "", tls);
      return;
    }
    clientRelais.stop();       // nouvelle connexion pour le nouvel essai
    delay(500);
  }
  {
    // Résumé gardé dans le journal : montre où part le temps (réseau, relais, flash) sans attendre « diag relais »
    // (effacé par le redémarrage qui suit une mise à jour réussie).
    const unsigned long ms = millis() - tTelechargement;
    wifi_ap_record_t phyWifi = {};
    esp_wifi_sta_get_ap_info(&phyWifi);
    Console.printf("Téléchargement terminé : %lu octets en %lu s (%lu Ko/s) | %u tranches, %u connexions neuves, %u refaites | flash %lu s | attente des réponses %lu s, lecture des corps %lu s (%u tranches par blocs) | dans les corps : lecture/déchiffrement %lu s, attente de données ~%lu s | CPU %u MHz, Wi-Fi %s%s%s %d dBm | sans veille : %s\n",
                   (unsigned long)flux.recu, ms / 1000UL, ms ? (unsigned long)(flux.recu * 1000ULL / 1024ULL / ms) : 0UL,
                   (unsigned)diagMaj.tranches, (unsigned)diagMaj.neuves, (unsigned)diagMaj.reprises,
                   (unsigned long)(diagMaj.msFlash / 1000UL), (unsigned long)(diagMaj.msEntete / 1000UL), (unsigned long)(diagMaj.msCorps / 1000UL),
                   (unsigned)diagMaj.enBloc, (unsigned long)(diagMaj.msLecture / 1000UL), (unsigned long)(diagMaj.msAttente / 1000UL),
                   (unsigned)getCpuFrequencyMhz(), phyWifi.phy_11b ? "b" : "", phyWifi.phy_11g ? "g" : "", phyWifi.phy_11n ? "n" : "",
                   (int)phyWifi.rssi, wifiSansVeille.change ? "oui" : "non");
  }
  majEtape("vérification de l'image");
  diagMaj.recu = flux.recu;
  char empreinte[65];
  flux.empreinte(empreinte);
  if (!flux.ok || flux.recu != taille || strcmp(sha, empreinte) != 0) {
    esp_ota_abort(ota);
    majProgression = 0xFF;
    majEchec("Mise à jour ANNULÉE : %s (%lu / %lu octets reçus). L'ancienne version reste.",
             !flux.ok ? "écriture refusée (taille dépassée ou erreur de la mémoire flash)"
                      : flux.recu != taille ? "fichier incomplet" : "empreinte différente de celle du manifeste (fichier modifié ou corrompu)",
             (unsigned long)flux.recu, (unsigned long)taille);
    return;
  }
  // esp_ota_end vérifie aussi l'image écrite (en-tête, somme de contrôle, empreinte ajoutée à la compilation)
  err = esp_ota_end(ota);
  if (err == ESP_OK) err = esp_ota_set_boot_partition(cible);
  if (err != ESP_OK) {
    majProgression = 0xFF;
    majEchec("Mise à jour ANNULÉE : %s (l'image écrite est refusée par le contrôle de la mémoire flash : en-tête, somme de contrôle ou signature de démarrage). L'ancienne version reste.",
             esp_err_to_name(err));
    return;
  }
  majEtape("installée"); diagMaj.tFin = millis() | 1UL;
  // Suivi de l'essai : la nouvelle version devra se valider (verifierDemarrageOta / surveillerOta).
  noterProgrammeQuitte(actuelle);
  prefsOta.putString("anc", actuelle->label);
  prefsOta.putString("nouv", cible->label);
  prefsOta.putULong("vers", version);
  prefsOta.putUChar("essai", 0);
  Console.printf("Mise à jour installée (version %lu) : redémarrage.\n", (unsigned long)version);
  synchroniserRelais();     // dernier paquet du journal avant de redémarrer
  delay(300);
  ESP.restart();
#endif
}

// Oublie le suivi de l'essai en cours (garde « refusee » : la dernière version qui a échoué).
void oublierEssaiOta() {
  prefsOta.remove("anc"); prefsOta.remove("nouv"); prefsOta.remove("vers"); prefsOta.remove("essai");
}

// Au démarrage : suivi d'une mise à jour récente (appelée tout au début de setup).
void verifierDemarrageOta() {
  prefsOta.begin("ota", false);
  String nouv = prefsOta.getString("nouv", "");
  const esp_partition_t* actuelle = esp_ota_get_running_partition();
  if (nouv.length() == 0 || actuelle == NULL) {
    esp_ota_mark_app_valid_cancel_rollback();   // rien en essai (flash USB, démarrage normal)
    return;
  }
  // Ce n'est pas la version installée à distance (flash USB entre-temps, ou retour en arrière déjà fait) : on oublie.
  // Si l'on tourne sur l'ANCIEN emplacement avec un programme plus ancien, la nouvelle version a échoué (retour fait
  // par le démarreur de l'ESP32 ou par nous) : on la note, pour ne pas la réinstaller à distance.
  bool ailleurs = nouv != actuelle->label;
  uint32_t vers = prefsOta.getULong("vers", 0);
  if (ailleurs || vers != (uint32_t)FW_VERSION) {
    oublierEssaiOta();
    if (ailleurs && vers > (uint32_t)FW_VERSION) prefsOta.putULong("refusee", vers);
    esp_ota_mark_app_valid_cancel_rollback();
    return;
  }
  uint8_t essai = prefsOta.getUChar("essai", 0) + 1;
  prefsOta.putUChar("essai", essai);
  otaAncienne = prefsOta.getString("anc", "");
  otaEnEssai = true;
  if (essai > OTA_DEMARRAGES_MAX) retourAncienneVersion("redémarrages en boucle", true);
}

// Revient au programme précédent, resté intact dans l'autre emplacement. marquer = la version elle-même est en cause
// (redémarrages en boucle) : elle ne sera plus réinstallée à distance (« maj oublier » au câble USB pour l'autoriser).
// Pas de marque si la cause peut être extérieure (relais injoignable, Wi-Fi) : on pourra la réinstaller.
// Avant un redémarrage voulu : le journal (dont l'accusé de réception de la commande) part au relais, puis seulement la carte
// redémarre. Sans cela il n'arrivait qu'APRÈS le redémarrage. Appelé depuis loop() (commande reçue) : demande un échange
// à tacheRelais et attend qu'il parte (jusqu'à 12 s : une connexion neuve prend 6 à 7 s). Sans relais ni Wi-Fi : rien à attendre.
void viderJournalAvantRedemarrage() {
  if (!relaisConfigure || !reseauOK()) return;
  const uint32_t avant = nbSyncOK;
  syncDemandee = true;
  const unsigned long t0 = millis();
  while (millis() - t0 < 12000UL) {
    delay(50);
    if (nbSyncOK != avant && journalLong == 0) break;   // un échange est passé et le journal est vide
  }
}
// Même chose depuis tacheRelais elle-même (retour automatique à l'ancienne version) : un dernier échange direct.
static void viderJournalDepuisTacheRelais() {
  if (!relaisConfigure || !reseauOK() || journalLong == 0) return;
  relaisLacher();
  if (!prendreVerrouTls(8000)) return;
  synchroniserRelais();
  clientRelais.stop();
  rendreVerrouTls();
}

void retourAncienneVersion(const char* raison, bool marquer) {
  const esp_partition_t* p = esp_partition_find_first(ESP_PARTITION_TYPE_APP, ESP_PARTITION_SUBTYPE_ANY, otaAncienne.c_str());
  oublierEssaiOta();
  otaEnEssai = false;
  if (p == NULL || esp_ota_set_boot_partition(p) != ESP_OK) {
    Console.printf("Nouvelle version en échec (%s), mais retour impossible : on la garde.\n", raison);
    esp_ota_mark_app_valid_cancel_rollback();
    return;
  }
  if (marquer) prefsOta.putULong("refusee", (uint32_t)FW_VERSION);   // pas de réinstallation à distance de cette version
  noterProgrammeQuitte(esp_ota_get_running_partition());
  Console.printf("Nouvelle version en échec (%s) : retour à l'ancienne (%s), redémarrage.\n", raison, otaAncienne.c_str());
  viderJournalDepuisTacheRelais();   // le journal part avant le redémarrage (sans effet au démarrage : pas encore de réseau)
  delay(300);
  ESP.restart();
}

// Commande « maj retour » : reprend le programme de l'AUTRE emplacement (celui d'avant la dernière mise à jour), s'il est
// là et intact, puis redémarre. La version quittée n'est plus réinstallée à distance (« maj oublier », au câble USB,
// pour l'autoriser) : sans cela, le prochain « maj installer » la remettrait aussitôt. Une version plus récente, elle,
// s'installe normalement.
void retourManuelAncienneVersion() {
  if (otaEnEssai) { Console.println("Retour impossible : une nouvelle version est en essai (réessayez dans 1 min)."); return; }
  const esp_partition_t* actuelle = esp_ota_get_running_partition();
  const esp_partition_t* autre = esp_ota_get_next_update_partition(NULL);
  if (actuelle == NULL || autre == NULL || autre == actuelle) { Console.println("Retour impossible : pas d'autre emplacement."); return; }
  esp_app_desc_t desc;
  esp_ota_img_states_t etat;
  bool valable = esp_ota_get_partition_description(autre, &desc) == ESP_OK;
  if (valable && esp_ota_get_state_partition(autre, &etat) == ESP_OK && (etat == ESP_OTA_IMG_INVALID || etat == ESP_OTA_IMG_ABORTED)) valable = false;
  if (!valable) { Console.println("Retour impossible : l'autre emplacement ne contient pas de programme valable."); return; }
  if (esp_ota_set_boot_partition(autre) != ESP_OK) { Console.println("Retour impossible : emplacement refusé."); return; }
  String vAvant = versionProgrammeAutre(autre);   // lu avant d'être remplacé par la version quittée
  noterProgrammeQuitte(actuelle);
  oublierEssaiOta();
  prefsOta.putULong("refusee", (uint32_t)FW_VERSION);
  Console.printf("Retour à la version précédente (emplacement %s, %s) : redémarrage en cours.\n", autre->label, vAvant.c_str());
  viderJournalAvantRedemarrage();   // le journal part avant le redémarrage
  delay(300);
  ESP.restart();
}

// Nouvelle version en essai : validée dès qu'elle a tourné 1 min ET parlé au relais. Retour à l'ancienne si elle
// a eu le Wi-Fi pendant 10 min sans jamais joindre le relais (sans Wi-Fi, on ne peut rien conclure : on attend).
void surveillerOta() {
  static unsigned long tPrec = 0, avecReseau = 0;
  if (!otaEnEssai) return;
  unsigned long now = millis();
  if (reseauOK()) avecReseau += now - tPrec;
  tPrec = now;
  if (now >= OTA_VALIDATION_MS && tDernierSyncOK != 0) {
    otaEnEssai = false;
    oublierEssaiOta();
    esp_ota_mark_app_valid_cancel_rollback();
    Console.printf("Nouvelle version %lu validée.\n", (unsigned long)FW_VERSION);
  } else if (avecReseau >= OTA_DELAI_MAX_MS) {
    retourAncienneVersion("relais jamais joint après 10 min de Wi-Fi", false);
  } else if (now >= OTA_ESSAI_MAX_MS) {
    retourAncienneVersion("aucun échange avec le relais en 20 min (Wi-Fi perdu ?)", false);
  }
}

// --- diagnostic réseau (après un échec de connexion au relais) ---
// Une machine « répond » si elle accepte OU refuse la connexion TCP : dans les deux cas elle est joignable. Rien ne lui
// est envoyé. TCP_SANS_PLACE : la carte n'a plus de connexion disponible (c'est elle qui est en cause).
enum ReponseTcp : uint8_t { TCP_REPOND, TCP_MUET, TCP_SANS_PLACE };
static ReponseTcp testerTcp(IPAddress ip, uint16_t port) {
  const int s = lwip_socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);
  if (s < 0) return TCP_SANS_PLACE;
  fcntl(s, F_SETFL, fcntl(s, F_GETFL, 0) | O_NONBLOCK);
  struct sockaddr_in a = {};
  a.sin_family = AF_INET;
  a.sin_addr.s_addr = (uint32_t)ip;
  a.sin_port = htons(port);
  int erreur = 0;
  if (lwip_connect(s, (struct sockaddr*)&a, sizeof(a)) < 0) {
    erreur = errno;
    if (erreur == EINPROGRESS) {
      fd_set ens;
      FD_ZERO(&ens);
      FD_SET(s, &ens);
      struct timeval delai = {3, 0};
      socklen_t lg = sizeof(erreur);
      if (select(s + 1, nullptr, &ens, nullptr, &delai) <= 0 || getsockopt(s, SOL_SOCKET, SO_ERROR, &erreur, &lg) < 0)
        erreur = ETIMEDOUT;
    }
  }
  lwip_close(s);
  return (erreur == 0 || erreur == ECONNREFUSED || erreur == ECONNRESET) ? TCP_REPOND : TCP_MUET;
}

// Dit quel maillon ne répond pas : box, Internet (1.1.1.1, sans DNS), puis DNS. Aucune adresse ni nom de réseau dans
// le message (il part aussi au journal à distance).
static void diagnostiquerReseau() {
  const char* verdict;
  if ((uint32_t)WiFi.localIP() == 0) {
    verdict = "pas d'adresse IP donnée par la box";
  } else {
    const ReponseTcp internet = testerTcp(IPAddress(1, 1, 1, 1), 443);
    if (internet == TCP_SANS_PLACE) {
      verdict = "la carte n'a plus de connexion disponible";
    } else if (internet == TCP_REPOND) {
      static IPAddress adresse;   // static : une réponse DNS tardive ne doit pas écrire dans la pile
      verdict = WiFi.hostByName("example.com", adresse)
                    ? "Internet et DNS répondent : relais en cause, ou panne déjà passée"
                    : "Internet répond mais pas le DNS";
    } else {
      const IPAddress box = WiFi.gatewayIP();
      verdict = (testerTcp(box, 53) == TCP_REPOND || testerTcp(box, 80) == TCP_REPOND)
                    ? "la box répond mais pas Internet : coupure au-delà de la box"
                    : "ni la box ni Internet ne répondent : liaison Wi-Fi ou box en cause";
    }
  }
  Console.printf("Diagnostic réseau : %s (signal Wi-Fi %d dBm).\n", verdict, (int)WiFi.RSSI());
}

// Tâche du relais (cœur 0, priorité basse) : ses échanges HTTPS (1 à 3 s) ne ralentissent ni l'écran ni les envois.
void tacheRelais(void* param) {
  clientRelais.racines(BUNDLE_TLS);        // 10 racines publiques (Cloudflare change d'autorité)
  clientRelais.setHandshakeTimeout(15);
  // Premier échange ~45 s après le démarrage (5 s avant le 20/12) : sa poignée de main complète est la plus gourmande
  // (~25 Ko). Partie à 10 s, pendant que le Wi-Fi prenait encore ses tampons, elle faisait tomber la mémoire à 1,7 Ko
  // et la laissait morcelée (envois AirCarto reportés ensuite). À 45 s : Wi-Fi stable, AirCarto déjà passé.
  unsigned long tSync = 0, attente = 45000;
  uint8_t echecs = 0;
  bool secondEssai = false;   // la connexion vient d'échouer une fois : nouvel essai 2 s plus tard, sans message
  for (;;) {
    vTaskDelay(pdMS_TO_TICKS(100));
    unsigned long now = millis();
    surveillerOta();
    if (!relaisConfigure || !reseauOK()) { relaisLacher(); consoleLive = consoleVite = consoleVeille = false; changerEtatRelais(RELAIS_SANS_RESEAU); continue; }
    if (demandeMaj != 0) {
      // Accusé de réception d'abord : le journal part au relais AVANT le long travail (vérification, téléchargement), sur la
      // connexion encore ouverte si elle l'est, sinon par un échange normal.
      if (journalLong > 0 && (relaisVerrouGarde || prendreVerrouTls(5000))) {
        const bool avaitVerrou = relaisVerrouGarde;
        synchroniserRelais();
        if (!avaitVerrou) { clientRelais.stop(); rendreVerrouTls(); }
      }
      relaisLacher();   // la mise à jour prend le verrou et la mémoire de la connexion
      changerEtatRelais(RELAIS_MAJ);
      bool installer = (demandeMaj == 2);
      const bool testDebit = (demandeMaj == 3);
      demandeMaj = 0;
      if (!prendreVerrouTls(20000)) {
        Console.println("Mise à jour : une autre connexion HTTPS est en cours, réessayez.");
      } else {
        // Comme pour un envoi : la connexion du relais vient d'être lâchée et sa mémoire revient dans la seconde (jusqu'à 3 s
        // d'attente, verrou gardé), seuil de reprise de session si elle est probable, puis un essai quand même s'il reste
        // de quoi tenter la poignée de main (la mémoire reste parfois juste sous le seuil : « mémoire insuffisante » sans fin).
        const bool repriseMaj = clientRelais.repriseProbable();
        bool memoireMaj = memoireTlsOK(0, repriseMaj);
        for (uint8_t i = 0; !memoireMaj && i < 15; i++) {
          vTaskDelay(pdMS_TO_TICKS(200));
          memoireMaj = memoireTlsOK(0, repriseMaj);
        }
        if (!memoireMaj && reserveTlsComplete() && tamponsTlsLibres() == nbTamponsTls &&
            heap_caps_get_free_size(MALLOC_CAP_8BIT | MALLOC_CAP_INTERNAL) >= TLS_GENERAL_ESSAI_OCTETS &&
            heap_caps_get_largest_free_block(MALLOC_CAP_8BIT | MALLOC_CAP_INTERNAL) >= TLS_BLOC_RESERVE_MIN_OCTETS)
          memoireMaj = true;   // si la mémoire manque vraiment, la poignée de main échoue proprement
        if (!memoireMaj) {
          Console.printf("Mise à jour : mémoire insuffisante (libre %u, plus grand bloc %u octets), réessayez.\n",
                         (unsigned)heap_caps_get_free_size(MALLOC_CAP_8BIT | MALLOC_CAP_INTERNAL),
                         (unsigned)heap_caps_get_largest_free_block(MALLOC_CAP_8BIT | MALLOC_CAP_INTERNAL));
        } else verifierMiseAJour(installer, testDebit);
        clientRelais.stop();   // (la connexion du manifeste peut être restée ouverte)
        rendreVerrouTls();
      }
      syncDemandee = true;
    }
    // (journal à moitié plein : échange sans attendre, SAUF pendant une panne : les messages d'échec remplissent eux-mêmes le
    // journal, ce qui relançait un essai toutes les 3 s malgré « nouvel essai dans 300 s »)
    bool presquePlein = journalLong > JOURNAL_TAILLE / 2 && echecs == 0 && !secondEssai;
    attenteRelaisMs = attente;
    if (!syncDemandee && !presquePlein && now - tSync < attente) { changerEtatRelais(RELAIS_ATTENTE); continue; }
    syncDemandee = false;
    tSync = now;
    changerEtatRelais(RELAIS_VERROU);
    if (!relaisVerrouGarde && !prendreVerrouTls(20000)) { attente = 2000; continue; }   // gardé : déjà à nous
    if (!relaisVerrouGarde && !memoirePourConnexion(clientRelais)) {   // (connexion gardée : sa mémoire est déjà prise)
      changerEtatRelais(RELAIS_MEMOIRE);
      rendreVerrouTls();
      static unsigned long tMsgMemoire = 0;      // message au plus une fois par minute (USB, Bluetooth)
      if (tMsgMemoire == 0 || millis() - tMsgMemoire > 60000UL) {
        tMsgMemoire = millis() | 1UL;
        signalerMemoireTls("Relais : échange reporté, ");
      }
      attente = 10000;
      continue;
    }
    changerEtatRelais(RELAIS_ECHANGE);
    // mémoire juste avant l'échange : affichée en cas d'échec (les échecs de certificat viennent d'un manque de mémoire
    // pendant le calcul des signatures, verif_bundle.h ; ce chiffre le confirme ou l'infirme)
    const uint32_t memAvant = heap_caps_get_free_size(MALLOC_CAP_8BIT | MALLOC_CAP_INTERNAL);
    const uint32_t blocAvant = heap_caps_get_largest_free_block(MALLOC_CAP_8BIT | MALLOC_CAP_INTERNAL);
    const uint32_t basAvant = heap_caps_get_minimum_free_size(MALLOC_CAP_8BIT | MALLOC_CAP_INTERNAL);
    bool syncOK = synchroniserRelais();
    const uint32_t basApres = heap_caps_get_minimum_free_size(MALLOC_CAP_8BIT | MALLOC_CAP_INTERNAL);
    if (basApres < basAvant) { nbCreuxRelais++; creuxRelaisOctets = basApres; creuxRelaisS = millis() / 1000UL; }
    // Console ouverte et échange réussi : connexion et verrou gardés pour l'échange suivant, dans la limite d'une série.
    // Sinon (repos, échec, fin de série) : comme avant, on ferme et on libère tout de suite la mémoire de la connexion.
    const bool garder = RELAIS_CONNEXION_GARDEE && syncOK && (consoleLive || consoleVite) && !verrouTlsDemande &&
                        relaisSerie + 1 < RELAIS_SERIE_MAX && clientRelais.connected();
    if (RELAIS_CONNEXION_GARDEE && syncOK && (consoleLive || consoleVite) && !garder && !verrouTlsDemande &&
        relaisSerie + 1 < RELAIS_SERIE_MAX) {
      // la connexion devait rester ouverte et ne l'est plus : le serveur l'a fermée (ou en-tête « Connection: close »)
      nbNonGardee++;
      static unsigned long tMsgGarde = 0;
      if (tMsgGarde == 0 || millis() - tMsgGarde > 600000UL) {
        tMsgGarde = millis() | 1UL;
        Console.printf("Relais : connexion non gardée (en-tête Connection : \"%s\", taille annoncée %d) : un échange reste à ~6 s au lieu de ~1 s.\n",
                       enteteConnexionRelais, tailleReponseRelais);
      }
    }
    if (garder) {
      relaisSerie++;
      relaisVerrouGarde = true;
    } else {
      clientRelais.stop();
      relaisSerie = 0;
      relaisVerrouGarde = false;
      rendreVerrouTls();
    }
    tSync = millis();       // l'attente suivante part de la FIN de l'échange : AirCarto a sa place entre deux
    if (syncOK) {
      if (secondEssai) nbSyncRattrapes++;
      secondEssai = false;
      echecs = 0;
      nbSyncOK++;
      tDernierSyncOK = millis();
      attente = consoleVite ? SYNC_RAPIDE_MS : consoleLive ? SYNC_LIVE_MS : consoleVeille ? SYNC_VEILLE_MS : SYNC_REPOS_MS;
      // Rattrapage (mesures stockées qui repartent par lots toutes les 10 s) et personne devant la console : le relais
      // s'efface (une poignée de main toutes les 60 s au lieu de 20 s). Chaque échange neuf prend ~20 Ko le temps de la
      // poignée de main : avec le Bluetooth et les rafales du Wi-Fi, il n'en restait plus pour les lots (alertes mémoire).
      if (attente == SYNC_REPOS_MS && nbLignesAttente > 0 && envoiPossible()) attente = SYNC_RATTRAPAGE_MS;
    } else if (dernierCodeRelais < 0 && clientRelais.echecMemoire) {
      // Poignée de main à court de mémoire : un report (comme « mémoire insuffisante »), pas une panne : ni compte
      // d'échecs ni attente qui s'allonge jusqu'à 5 min. L'essai suivant attend que la mémoire revienne.
      secondEssai = false;
      static unsigned long tMsgEchecMemoire = 0;   // message au plus une fois par minute
      if (tMsgEchecMemoire == 0 || millis() - tMsgEchecMemoire > 60000UL) {
        tMsgEchecMemoire = millis() | 1UL;
        Console.printf("Relais : échange reporté, mémoire épuisée pendant la poignée de main HTTPS (avant : %u libres, bloc %u).\n",
                       (unsigned)memAvant, (unsigned)blocAvant);
      }
      attente = 20000;
    } else if (dernierCodeRelais < 0 && !secondEssai) {
      // Connexion pas ouverte (le plus souvent : vérification du certificat à court de mémoire, une fois sur 50
      // environ) : un seul nouvel essai 2 s plus tard, sans message ; seul un 2e échec de suite compte et s'affiche.
      secondEssai = true;
      attente = 2000;
    } else {
      const bool apresDeuxEssais = secondEssai;
      secondEssai = false;
      nbSyncEchecs++;
      consoleLive = consoleVite = consoleVeille = false;
      if (echecs < 10) echecs++;
      // Pas de connexion (code < 0 : réseau, TLS) : 5 s, 10 s, 20 s, 40 s... jusqu'à 5 min. Le relais a répondu une
      // erreur (401, 503 quota...) : 20 s, 40 s, 60 s... jusqu'à 5 min (insister n'y changerait rien).
      attente = dernierCodeRelais < 0 ? SYNC_ERREUR_MIN_MS << (echecs - 1) : SYNC_REPOS_MS * echecs;
      if (attente > SYNC_ERREUR_MAX_MS) attente = SYNC_ERREUR_MAX_MS;
      // Visible (USB, Bluetooth, puis journal à distance dès que le relais répond) : sans ce message, un relais
      // injoignable ressemblait à une console qui ignore les commandes. Cause, étape, durées, mémoire, Wi-Fi : tout y est
      // (« diag relais » donne en plus l'historique et les compteurs).
      const IncidentRelais* inc = dernierIncidentRelais();
      Console.printf("Relais : échange échoué%s | cause : %s | code %d : %s | étape : %s | %u ms (ouverture %u ms) | TLS : %s | mémoire avant %u (bloc %u) | %d dBm | nouvel essai dans %lu s ('diag relais' : conseil et détail).\n",
                     apresDeuxEssais ? " deux fois de suite" : "", inc ? NOMS_CAUSES[inc->cause] : "?", dernierCodeRelais,
                     explicationCodeRelais(dernierCodeRelais), etapeCodeRelais(dernierCodeRelais), inc ? (unsigned)inc->ms : 0u,
                     inc ? (unsigned)inc->ouvertureMs : 0u, (inc && inc->tls[0]) ? inc->tls : "-", (unsigned)memAvant, (unsigned)blocAvant,
                     (int)WiFi.RSSI(), attente / 1000UL);
      if (dernierCodeRelais < 0) diagnostiquerReseau();
    }
  }
}

#else   // CONSOLE_DISTANTE 0
void journalEcrire(const uint8_t*, size_t) {}
void viderJournalAvantRedemarrage() {}
#endif

// =====================================================================
// BLUETOOTH (console de dépannage, à côté de la carte)
// =====================================================================
// La carte se présente comme un « port série Bluetooth » standard (service UART de Nordic, en BLE) sous le nom
// MAir-XXXX. Applis : « Serial Bluetooth Terminal » (Android), « Bluefruit Connect » ou « nRF Toolbox » (iPhone).
// Marche sans Wi-Fi ni Internet : utile justement quand la carte n'arrive plus à se connecter.
// SÉCURITÉ :
//  - à la première connexion, l'écran affiche un CODE À 6 CHIFFRES à taper sur le téléphone : il faut VOIR l'écran
//    pour s'appairer (appairage chiffré, protégé contre l'interception) ; le téléphone est ensuite reconnu ;
//  - un NOUVEAU téléphone n'est accepté que pendant FENETRE_APPAIRAGE_MS après « bt appairer » au câble USB, ou,
//    si l'option est activée (« bt demarrage on », câble USB ; désactivée par défaut), après une mise sous tension
//    (débrancher / rebrancher la carte). Le reste du temps, le code n'est jamais affiché : quelqu'un qui voit l'écran
//    depuis la pièce ne peut pas appairer son téléphone. Un redémarrage demandé à distance (reboot) ne rouvre jamais
//    la fenêtre. La fenêtre se referme dès qu'un nouveau téléphone s'est appairé ;
//  - « bt liste » / « bt oublier <n> » (câble USB) : voir les téléphones appairés, en retirer UN ;
//  - appairage « Secure Connections » seulement, clé de 16 octets (platformio.ini : MYNEWT_VAL_BLE_SM_SC_ONLY) :
//    l'ancien appairage « legacy », dont le code se retrouve en écoutant l'échange, est refusé ;
//  - tant que l'appairage n'est pas fait, la carte n'envoie rien et ignore tout ce qu'elle reçoit ; une connexion
//    qui ne s'appaire pas est coupée au bout de BT_SANS_APPAIRAGE_MS (elle occupe la seule place de connexion) ;
//  - mêmes commandes qu'à distance seulement (liste blanche) : Wi-Fi, clé, jeton, effacements = câble USB ;
//  - « bt oublier » (au câble USB) efface les téléphones connus.
// FIABILITÉ (analyse du 25/11 : connexions aléatoires, « gatt status 133 », « write descriptor failed ») :
//  - la carte ne lance l'appairage que si le lien n'est pas déjà chiffré (un téléphone connu chiffre de lui-même) ;
//  - elle n'envoie rien avant que le téléphone se soit abonné aux réponses (sinon les premières lignes se perdent) ;
//  - la diffusion est surveillée chaque seconde : relancée si elle s'est arrêtée (liaison avortée avant onConnect) ;
//  - mémoire des abonnements agrandie (platformio.ini : MAX_CCCDS, MAX_CSFCS) et jamais un téléphone effacé pour
//    faire de la place à un abonnement ; la raison de chaque déconnexion est affichée (avec un conseil) ;
//  - Wi-Fi : scans plus courts et plus espacés, et mis en attente pendant qu'un téléphone se connecte.
#if BLUETOOTH_ACTIF
static const char* NUS_SERVICE = "6E400001-B5A3-F393-E0A9-E50E24DCCA9E";
static const char* NUS_RX      = "6E400002-B5A3-F393-E0A9-E50E24DCCA9E";   // le téléphone écrit ici
static const char* NUS_TX      = "6E400003-B5A3-F393-E0A9-E50E24DCCA9E";   // la carte répond ici (notifications)
static const size_t BT_TAMPON  = 2048;            // texte en attente d'envoi (au-delà, les plus vieilles lignes sautent)
static const unsigned long BT_PAS_MS = 15;        // un paquet au plus toutes les 15 ms (la radio suit sans perte)
static const unsigned long FENETRE_APPAIRAGE_MS = 120000UL;  // nouveau téléphone : 2 min après mise sous tension / « bt appairer »
static const unsigned long BT_SANS_APPAIRAGE_MS = 35000UL;   // connexion non appairée coupée au bout de 35 s (l'appairage
                                                             // lui-même abandonne au bout de 30 s : inutile d'attendre plus)
static const unsigned long BT_RECONNEXION_MS = 30000UL;      // après une déconnexion : le Wi-Fi attend aussi (btOccupe)
static const unsigned long BT_PREPARATION_MS = 15000UL;      // début de connexion : le Wi-Fi attend pour scanner (btOccupe)

NimBLECharacteristic* btTx = nullptr;
volatile bool btConnecte = false;     // un téléphone est connecté
volatile bool btAutorise = false;     // ... et appairé (chiffré + code vérifié) : on peut lui parler
volatile uint16_t btConnexion = 0xFFFF;
volatile uint16_t btMtu = 23;         // taille des paquets négociée (23 par défaut : 20 octets de texte)
volatile unsigned long tFenetreAppairage = 0;   // ouverture de la fenêtre d'appairage (0 = fermée)
volatile unsigned long tBtConnexion = 0;        // début de la connexion en cours
volatile unsigned long tBtDeconnexion = 0;   // 0 = pas de déconnexion récente
volatile bool btRefuser = false;                // nouveau téléphone hors fenêtre : à déconnecter (par loop)
volatile bool btCodeMontre = false;             // un code a été affiché pour cette connexion (nouvel appairage)
volatile bool btAbonne = false;                 // le téléphone s'est abonné aux réponses (notifications de TX)
volatile int  btRaisonDeco = -1;                // raison de la dernière déconnexion, affichée par loop() (-1 : rien)
volatile bool btCleInconnue = false;            // échec de chiffrement d'un téléphone inconnu : conseil affiché par loop()

// Pris au démarrage du Bluetooth seulement (initialiserBluetooth) : avec « bt off », ces 2 Ko restent à la mémoire générale.
static char* btTampon = nullptr;
size_t btLong = 0;
SemaphoreHandle_t mutexBt = NULL;
String btNom;

bool appairageOuvert() {
  unsigned long t = tFenetreAppairage;
  return t != 0 && millis() - t < FENETRE_APPAIRAGE_MS;
}

// Commande « bt appairer » (câble USB) : un nouveau téléphone peut s'appairer pendant FENETRE_APPAIRAGE_MS.
// Bluetooth coupé (« bt off ») : les commandes qui touchent à la pile répondent ceci au lieu de l'appeler.
static bool btIndisponible() {
  if (btDemarre) return false;
  Console.println("Bluetooth coupé : 'bt on' puis 'reboot' pour le rallumer.");
  return true;
}

void ouvrirAppairage() {
  if (btIndisponible()) return;
  tFenetreAppairage = millis() | 1UL;
  Console.printf("Bluetooth : appairage ouvert pendant %lu s. Connectez-vous à %s et saisissez le code affiché sur l'écran.\n",
                 FENETRE_APPAIRAGE_MS / 1000UL, btNom.c_str());
}

// Retire les r premiers octets du tampon (r <= btLong ; mutexBt pris).
static void btRetirer(size_t r) {
  memmove(btTampon, btTampon + r, btLong - r);
  btLong -= r;
}

// Plus de téléphone (déconnexion, ou connexion fantôme) : ni connecté, ni appairé, ni abonné, rien à refuser.
static void btEffacerConnexion() {
  btConnecte = false; btAutorise = false; btAbonne = false; btRefuser = false; btCodeMontre = false;
}

void btEcrire(const uint8_t* b, size_t n) {
  if (!btAutorise || mutexBt == NULL || btTampon == nullptr) return;
  if (xSemaphoreTake(mutexBt, pdMS_TO_TICKS(20)) != pdTRUE) return;
  if (n > BT_TAMPON) { b += n - BT_TAMPON; n = BT_TAMPON; }
  if (btLong + n > BT_TAMPON) btRetirer(btLong + n - BT_TAMPON);   // plein : on oublie le début
  memcpy(btTampon + btLong, b, n);
  btLong += n;
  xSemaphoreGive(mutexBt);
}

// Appelée à chaque tour de loop() : envoie un paquet du tampon (taille négociée, 180 octets au plus).
void btEnvoyer(unsigned long now) {
  if (!btDemarre) return;   // « bt off » : pile jamais démarrée
  static unsigned long tPaquet = 0, tSurveillance = 0;
  static uint8_t incoherences = 0;
  // Messages notés par les rappels de NimBLE (autre tâche) : écrits ici, pour ne pas bloquer la pile Bluetooth.
  int raison = btRaisonDeco;
  if (raison >= 0) {
    btRaisonDeco = -1;
    // codes HCI + 0x200 : 0x208 liaison perdue, 0x213 fermée par le téléphone, 0x216 par la carte, 0x23E jamais établie
    // (radio occupée), 0x206 clé absente (appairage perdu d'un côté), 0x23D échec de chiffrement (MIC : le téléphone et la
    // carte n'ont pas la même clé), 0x205 code faux ou appairage raté
    Console.printf("Bluetooth : téléphone déconnecté (raison 0x%03X%s).\n", raison,
                   raison == 0x208 ? ", liaison perdue" : raison == 0x213 ? ", fermée par le téléphone" :
                   raison == 0x216 ? ", fermée par la carte" : raison == 0x23E ? ", liaison jamais établie : radio occupée" :
                   raison == 0x206 || raison == 0x23D ? ", clés différentes (appairage périmé d'un côté)" : raison == 0x205 ? ", appairage raté" : "");
  }
  if (btCleInconnue || raison == 0x23D || raison == 0x206) {
    btCleInconnue = false;
    Console.printf("Bluetooth : ce téléphone a sans doute gardé un ancien appairage que la carte n'a plus. Sur le téléphone : "
                   "réglages Bluetooth > %s > Oublier, puis 'bt appairer' au câble USB et reconnectez-vous.\r\n", btNom.c_str());
  }
  // Chaque seconde : la carte doit diffuser dès qu'aucun téléphone n'est connecté. Une liaison qui avorte avant
  // d'être établie (radio occupée) n'appelle ni onConnect ni onDisconnect : sans cette relance, la carte resterait
  // invisible jusqu'au prochain redémarrage (le téléphone n'obtiendrait que des « gatt status 133 »).
  if (now - tSurveillance >= 1000UL) {
    tSurveillance = now;
    NimBLEServer* serveur = NimBLEDevice::getServer();
    if (serveur != nullptr && serveur->getConnectedCount() == 0) {
      // marqué connecté alors que la pile n'a plus aucune connexion (deux contrôles de suite) : on remet tout à zéro
      if (btConnecte && ++incoherences >= 2) {
        btEffacerConnexion();
        codeAppairage = 0;
        LOG("Bluetooth : connexion fantôme effacée.\n");
      }
      // Téléchargement d'une mise à jour en cours : pas de diffusion (la radio est partagée avec le Wi-Fi, chaque annonce
      // Bluetooth lui prend du temps) ; elle reprend toute seule à la fin (majProgression repasse à 0xFF).
      if (majProgression <= 100) {
        if (!btConnecte && NimBLEDevice::getAdvertising()->isAdvertising()) NimBLEDevice::getAdvertising()->stop();
      } else if (!btConnecte && !NimBLEDevice::getAdvertising()->isAdvertising() && NimBLEDevice::startAdvertising())
        LOG("Bluetooth : diffusion relancée.\n");
    } else {
      incoherences = 0;
    }
  }
  // Connexion pas (encore) appairée : nouveau téléphone hors fenêtre d'appairage, ou qui traîne sans s'appairer.
  // (comparaison signée : onConnect, sur l'autre cœur, peut avoir noté une heure plus récente que « now »)
  if (btConnecte && !btAutorise && (btRefuser || (long)(now - tBtConnexion) >= (long)BT_SANS_APPAIRAGE_MS)) {
    bool refus = btRefuser;
    btRefuser = false;
    tBtConnexion = now;   // une seule tentative de déconnexion par délai
    NimBLEDevice::getServer()->disconnect(btConnexion);
    if (refus) Console.println("Bluetooth : nouveau téléphone refusé (appairage fermé). Pour en ajouter un : 'bt appairer' au câble USB, ou débranchez / rebranchez la carte.");
    else LOG("Bluetooth : connexion sans appairage coupée.\n");
    return;
  }
  // (rien avant l'abonnement du téléphone : Android jetterait ces paquets, et la 1re ligne se perdrait)
  if (!btAutorise || !btAbonne || btTx == nullptr || btLong == 0 || now - tPaquet < BT_PAS_MS) return;
  tPaquet = now;
  uint8_t paquet[180];
  size_t max = (btMtu > 3) ? btMtu - 3 : 20;
  if (max > sizeof(paquet)) max = sizeof(paquet);
  xSemaphoreTake(mutexBt, portMAX_DELAY);
  size_t n = (btLong < max) ? btLong : max;
  memcpy(paquet, btTampon, n);
  xSemaphoreGive(mutexBt);
  if (!btTx->notify(paquet, n, btConnexion)) return;   // radio occupée : on réessaie au prochain tour
  xSemaphoreTake(mutexBt, portMAX_DELAY);
  btRetirer(min(n, btLong));
  xSemaphoreGive(mutexBt);
}

// Lien sûr : chiffré + code vérifié + clé de 16 octets (128 bits)
static bool lienSur(const NimBLEConnInfo& info) {
  return info.isEncrypted() && info.isAuthenticated() && info.getSecKeySize() == 16;
}

class BtServeur : public NimBLEServerCallbacks {
  // Selon la version de NimBLE, le chiffrement d'un téléphone connu, le code ou l'échange de MTU peuvent arriver AVANT
  // onConnect : on part donc de l'état réel du lien, sans effacer ce qui s'est déjà passé (btRefuser, btCodeMontre et
  // btAbonne sont remis à zéro à la déconnexion).
  void onConnect(NimBLEServer* serveur, NimBLEConnInfo& info) override {
    btConnexion = info.getConnHandle();
    tBtConnexion = millis();
    btMtu = info.getMTU();
    btAutorise = lienSur(info);
    btConnecte = true;   // en dernier : loop() lit les valeurs ci-dessus dès qu'il voit la connexion
    // Appairage demandé seulement si le lien n'est pas déjà chiffré : un téléphone connu chiffre de lui-même ; une
    // 2e demande pendant son chiffrement le ferait parfois échouer.
    if (!info.isEncrypted()) NimBLEDevice::startSecurity(info.getConnHandle());
  }
  void onDisconnect(NimBLEServer* serveur, NimBLEConnInfo& info, int raison) override {
    btEffacerConnexion();
    btMtu = 23;
    btRaisonDeco = raison;   // affichée par loop() (btEnvoyer)
    tBtDeconnexion = millis() | 1UL;   // le Wi-Fi laisse la radio au téléphone qui va sans doute se reconnecter
    codeAppairage = 0;
    if (mutexBt && xSemaphoreTake(mutexBt, pdMS_TO_TICKS(50)) == pdTRUE) {   // btEcrire peut écrire en même temps
      btLong = 0;
      xSemaphoreGive(mutexBt);
    }
    LOG("Bluetooth : téléphone déconnecté.\n");
  }
  void onMTUChange(uint16_t mtu, NimBLEConnInfo& info) override { btMtu = mtu; }
  // Le téléphone demande le code (nouvel appairage) : on en tire un au hasard et on l'affiche sur l'écran,
  // SEULEMENT si la fenêtre d'appairage est ouverte. Sinon le code n'est montré nulle part : l'appairage échoue,
  // et loop() coupe la connexion (btEnvoyer). Les téléphones déjà appairés ne passent jamais par ici.
  uint32_t onPassKeyDisplay() override {
    uint32_t code = 100000 + esp_random() % 900000;
    if (!appairageOuvert()) {
      codeAppairage = 0;
      btRefuser = true;
    } else {
      codeAppairage = code;
      tCodeAppairage = millis();
      btCodeMontre = true;
    }
    return code;
  }
  void onAuthenticationComplete(NimBLEConnInfo& info) override {
    codeAppairage = 0;
    // chiffré + code vérifié + clé de 16 octets (128 bits)
    if (lienSur(info)) {
      btAutorise = true;
      if (btCodeMontre) tFenetreAppairage = 0;   // un nouveau téléphone par fenêtre : elle se referme
      // Liaison plus robuste : 30 à 50 ms entre deux échanges, et 6 s sans nouvelles avant de la déclarer perdue
      // (assez pour traverser un scan Wi-Fi, assez court pour libérer vite l'unique place de connexion).
      NimBLEDevice::getServer()->updateConnParams(info.getConnHandle(), 24, 40, 0, 600);
      // (gardé dans le tampon jusqu'à l'abonnement du téléphone, puis envoyé)
      Console.printf("Bluetooth : téléphone appairé (console %s). Tapez 'aide'.\n", btNom.c_str());
      if (!heureValide())
        Console.println("Heure inconnue (pas d'Internet depuis le démarrage) : tapez 'heure jj/mm/aaaa hh:mm', ou utilisez la page Bluetooth du site.");
    } else {
      // Appairage chiffré mais SANS code (« Just Works », téléphone qui se dit sans clavier) : NimBLE l'a quand même
      // enregistré ; on l'efface, sinon ces appairages s'accumulent et poussent dehors ceux des vrais téléphones.
      // (Pas d'effacement sur un simple échec de chiffrement : quelqu'un qui usurperait l'adresse d'un vrai téléphone
      // ferait sinon effacer son appairage.)
      // (ici, lien pas sûr : chiffré veut donc dire sans code vérifié ou clé de moins de 16 octets)
      if (info.isEncrypted())
        NimBLEDevice::deleteBond(info.getIdAddress());
      // Pas chiffré et téléphone inconnu de la carte : il présente sans doute une ancienne clé (carte effacée,
      // 'bt oublier'...). Il ne s'en sortira pas seul : loop() affiche quoi faire.
      // (pas un nouveau téléphone refusé, btRefuser, ni un code mal tapé, btCodeMontre)
      else if (!btRefuser && !btCodeMontre && !NimBLEDevice::isBonded(info.getIdAddress()))
        btCleInconnue = true;
      NimBLEDevice::getServer()->disconnect(info.getConnHandle());   // code faux ou appairage sans code : dehors
    }
  }
};

// Mémoire des appairages pleine (5 téléphones, CONFIG_BT_NIMBLE_MAX_BONDS) : NimBLE effacerait le plus ancien pour faire de la place. Hors de la
// fenêtre d'appairage, on refuse : personne ne peut pousser dehors les téléphones déjà appairés.
// Abonnements (CCCD) et fonctions du téléphone (CSFC) : NimBLE les mémorise aussi pour chaque téléphone appairé. Leur
// mémoire est dimensionnée pour 5 téléphones (platformio.ini) ; si elle débordait quand même, on n'efface JAMAIS un
// téléphone pour leur faire de la place (l'écriture du téléphone échoue : « write descriptor failed »).
class BtStockage : public NimBLEDeviceCallbacks {
  int onStoreStatus(struct ble_store_status_event* e, void* arg) override {
    if (e->event_code == BLE_STORE_EVENT_OVERFLOW && e->overflow.obj_type != BLE_STORE_OBJ_TYPE_OUR_SEC &&
        e->overflow.obj_type != BLE_STORE_OBJ_TYPE_PEER_SEC) return BLE_HS_ESTORE_CAP;
    if (!appairageOuvert()) return BLE_HS_ESTORE_CAP;
    // fenêtre ouverte : on ne fait de place (en oubliant le plus ancien) que pour un appairage AVEC code
    if (e->event_code == BLE_STORE_EVENT_OVERFLOW) return btCodeMontre ? ble_store_util_status_rr(e, arg) : BLE_HS_ESTORE_CAP;
    return 0;
  }
};

// Le téléphone s'abonne (ou se désabonne) aux réponses de la carte. NimBLE rappelle aussi cette fonction quand il
// rétablit l'abonnement mémorisé d'un téléphone appairé.
class BtAbonnement : public NimBLECharacteristicCallbacks {
  void onSubscribe(NimBLECharacteristic* c, NimBLEConnInfo& info, uint16_t valeur) override { btAbonne = (valeur & 1) != 0; }
};

class BtReception : public NimBLECharacteristicCallbacks {
  String ligne;
  // Fin de ligne : la commande (sans les espaces autour) part dans la file de loop(), puis la ligne repart à vide.
  void deposerLigne() {
    ligne.trim();
    if (ligne.length() > 0) deposerCommande(ligne.c_str(), SOURCE_BLUETOOTH);
    ligne = "";
  }
  void onWrite(NimBLECharacteristic* c, NimBLEConnInfo& info) override {
    if (!lienSur(info)) return;   // pas appairé : ignoré
    NimBLEAttValue v = c->getValue();
    const uint8_t* d = v.data();
    for (size_t i = 0; i < v.size(); i++) {
      char ch = (char)d[i];
      if (ch == '\r' || ch == '\n') deposerLigne();
      else if ((uint8_t)ch >= 32 && ligne.length() < 100) ligne += ch;
    }
    // beaucoup d'applis envoient la ligne sans retour à la ligne : on l'exécute quand même
    deposerLigne();
  }
};

void initialiserBluetooth() {
  btTampon = (char*)malloc(BT_TAMPON);   // (avant le Wi-Fi : la mémoire est encore d'un seul tenant)
  mutexBt = xSemaphoreCreateMutex();
  // nom = MAir- + les 4 derniers chiffres de l'adresse MAC (AA:BB:CC:DD:EE:FF -> MAir-EEFF)
  unsigned l = deviceId.length();
  char nom[12] = "MAir";
  if (l >= 5) snprintf(nom, sizeof(nom), "MAir-%.2s%s", deviceId.c_str() + l - 5, deviceId.c_str() + l - 2);
  btNom = nom;
  NimBLEDevice::init(btNom.c_str());
  btDemarre = true;
  NimBLEDevice::setPower(9);   // +9 dBm (3 par défaut) : la carte est sur secteur, la liaison gagne en portée et en marge
  NimBLEDevice::setDeviceCallbacks(new BtStockage());
  NimBLEDevice::setSecurityAuth(true, true, true);           // mémoriser le téléphone, code obligatoire, chiffrement moderne
  NimBLEDevice::setSecurityIOCap(BLE_HS_IO_DISPLAY_ONLY);    // la carte AFFICHE le code, le téléphone le tape
  NimBLEDevice::setMTU(185);
  // « Secure Connections » seulement, clé de 16 octets : déjà réglé dans platformio.ini (MYNEWT_VAL_BLE_SM_SC_ONLY),
  // forcé ici aussi (NimBLE 2.x le lit à chaque appairage), puis vérifié : on prévient si ce n'est pas actif.
  ble_hs_cfg.sm_sc_only = 1;
  if (!ble_hs_cfg.sm_sc_only || !ble_hs_cfg.sm_sc || !ble_hs_cfg.sm_mitm)
    Console.println("ATTENTION Bluetooth : appairage sécurisé (Secure Connections + code) NON actif !");
  // Option « bt demarrage on » : fenêtre d'appairage ouverte à la mise sous tension (débrancher / rebrancher, bouton
  // EN), jamais après un redémarrage logiciel (reboot à distance, mise à jour, plantage).
  if (btAppairageDemarrage && esp_reset_reason() == ESP_RST_POWERON) tFenetreAppairage = millis() | 1UL;
  NimBLEServer* serveur = NimBLEDevice::createServer();
  serveur->setCallbacks(new BtServeur());
  serveur->advertiseOnDisconnect(true);
  NimBLEService* service = serveur->createService(NUS_SERVICE);
  btTx = service->createCharacteristic(NUS_TX, NIMBLE_PROPERTY::NOTIFY);
  btTx->setCallbacks(new BtAbonnement());
  NimBLECharacteristic* rx = service->createCharacteristic(NUS_RX, NIMBLE_PROPERTY::WRITE | NIMBLE_PROPERTY::WRITE_NR |
                                                           NIMBLE_PROPERTY::WRITE_ENC | NIMBLE_PROPERTY::WRITE_AUTHEN);
  rx->setCallbacks(new BtReception());
  // (plus de service->start() : NimBLE démarre les services avec le serveur, au lancement de la diffusion ci-dessous)
  auto* pub = NimBLEDevice::getAdvertising();   // (NimBLEAdvertising)
  pub->setName(btNom.c_str());
  pub->start();
}

// Commande « bt liste » (câble USB) : téléphones appairés, numérotés pour « bt oublier <n> ».
void listerTelephones() {
  if (btIndisponible()) return;
  int n = NimBLEDevice::getNumBonds();
  if (n <= 0) { Console.println("Aucun téléphone Bluetooth appairé."); return; }
  Console.printf("Téléphones Bluetooth appairés (%d) :\n", n);
  for (int i = 0; i < n; i++) Console.printf("  %d) %s\n", i + 1, NimBLEDevice::getBondedAddress(i).toString().c_str());
}

// Commande « bt oublier <n> » (câble USB) : retire UN téléphone (numéro de « bt liste »).
void oublierTelephone(int numero) {
  if (btIndisponible()) return;
  int n = NimBLEDevice::getNumBonds();
  if (numero < 1 || numero > n) { Console.println("Numéro invalide : voir 'bt liste'."); return; }
  NimBLEAddress a = NimBLEDevice::getBondedAddress(numero - 1);
  if (!NimBLEDevice::deleteBond(a)) { Console.println("Suppression impossible."); return; }
  // s'il est connecté en ce moment, on le déconnecte
  if (btConnecte) {
    NimBLEConnInfo info = NimBLEDevice::getServer()->getPeerInfoByHandle(btConnexion);
    if (info.getIdAddress() == a) NimBLEDevice::getServer()->disconnect(btConnexion);
  }
  Console.printf("Téléphone %d (%s) oublié. Il lui faudra un nouvel appairage.\n", numero, a.toString().c_str());
}

// Commande « bt oublier » (câble USB) : efface les téléphones mémorisés.
void oublierTelephones() {
  if (btIndisponible()) return;
  NimBLEDevice::deleteAllBonds();
  if (btConnecte) NimBLEDevice::getServer()->disconnect(btConnexion);
  Console.println("Téléphones Bluetooth oubliés : un nouvel appairage (code à l'écran) sera demandé.");
}

// Un téléphone vient de se connecter (appairage, découverte des services, abonnement : les 15 premières secondes) : le
// Wi-Fi retarde ses scans et ses nouveaux essais, qui occuperaient la radio à ce moment-là. (Durée bornée : un téléphone
// qui reste connecté ne bloque pas le Wi-Fi ; une connexion sans appairage est coupée au bout de 35 s.)
// Aussi pendant BT_RECONNEXION_MS après une déconnexion : on se reconnecte souvent juste après (appli fermée puis
// rouverte). Si le Wi-Fi scanne ou cherche un réseau à ce moment-là (eduroam qui refuse, box absente), la radio est
// prise et le téléphone n'obtient que « gatt status 133 » ou « 147 » (connexion jamais établie).
bool btOccupe(unsigned long now) {
  if (tBtDeconnexion != 0 && (long)(now - tBtDeconnexion) >= (long)BT_RECONNEXION_MS) tBtDeconnexion = 0;
  return (btConnecte && (long)(now - tBtConnexion) < (long)BT_PREPARATION_MS) || (!btConnecte && tBtDeconnexion != 0);
}

#else   // BLUETOOTH_ACTIF 0
void btEcrire(const uint8_t*, size_t) {}
bool btOccupe(unsigned long) { return false; }
#endif

// =====================================================================
// AFFICHAGE (écran 64 x 32)
// =====================================================================
// Une seule police : la standard 5x7 (6 px par caractère en taille 1, 12 px en taille 2), nette sur un panneau LED.
// Le zéro est écrit sans barre (glyphe du "O") et le point décimal ne prend que 2 px : "12.5" et non "12 .5".
//
// Grille des pages de mesure (CO2, PM1, PM2.5, PM10), y en pixels :
//   0..6     en-tête : nom de la mesure (cyan) à gauche, unité à droite (CO2 : flèche de tendance au milieu)
//   8        filet sur toute la largeur, à la couleur du niveau
//   10..23   valeur en grand (taille 2), centrée dans x 0..47 | visage 13x13 à droite (x 50..62)
//   25..26   jauge fine : un segment par niveau ATMO (6 pour les PM, 4 pour le CO2), le niveau atteint allumé,
//            les autres en sourdine (on voit toute l'échelle et où l'on se trouve)
//   28..30   curseur (triangle), détaché de la jauge par 1 px : position exacte de la valeur dans son niveau
// Plus de témoins de 1 pixel dans les coins : Wi-Fi, envoi au serveur, capteurs et heure ont leur page à eux,
// PAGE_ETAT (grandes icônes), intercalée toutes les PERIODE_ETAT_MS pendant DUREE_ETAT_MS.

// ---------- couleurs ----------
// Convertit une couleur (rouge, vert, bleu de 0 à 255) en 16 bits (5-6-5), le format des pixels de l'écran.
constexpr uint16_t rgb565(uint8_t r, uint8_t g, uint8_t b) {
  return (uint16_t)(((r & 0xF8) << 8) | ((g & 0xFC) << 3) | (b >> 3));
}

// Assombrit une couleur 565 : k = 0..255 (255 = presque inchangée)
uint16_t atten(uint16_t c, uint8_t k) {
  uint16_t r = (c >> 11) & 0x1F, g = (c >> 5) & 0x3F, b = c & 0x1F;
  r = (r * k) >> 8; g = (g * k) >> 8; b = (b * k) >> 8;
  return (uint16_t)((r << 11) | (g << 5) | b);
}

// Couleurs des niveaux, calculées une seule fois depuis PALETTE
uint16_t colNiv[NB_NIVEAUX];     // pleine
uint16_t colFond[NB_NIVEAUX];    // niveau non atteint : segment en sourdine de la jauge
// (PxMatrix code chaque couleur sur 4 bits par canal : en dessous de ~30 %, un vert ou un violet s'éteignent presque)
static const uint8_t SOURDINE_JAUGE = 110;  // ~43 % de la couleur pleine : on reconnaît chaque couleur de l'échelle,
                                            // le niveau atteint (plein) ressort quand même nettement

// Calcule une seule fois les couleurs pleines et atténuées de chaque niveau, à partir de PALETTE.
void initialiserCouleurs() {
  for (uint8_t i = 0; i < NB_NIVEAUX; i++) {
    colNiv[i]  = rgb565(PALETTE[i][0], PALETTE[i][1], PALETTE[i][2]);
    colFond[i] = atten(colNiv[i], SOURDINE_JAUGE);
  }
}

// Couleurs neutres (jamais utilisées pour un niveau de qualité). Pas de blanc : il rend mal sur un panneau LED.
static const uint16_t COL_TITRE   = rgb565(0, 255, 230);   // cyan vif : titres (les LED bleues sont faibles : on mise sur le vert)
static const uint16_t COL_DISCRET = rgb565(0, 150, 140);   // cyan sombre : unités, textes secondaires
static const uint16_t COL_FILET   = rgb565(0, 110, 150);   // filet quand il n'y a pas de niveau (attente, page ÉTAT)
static const uint16_t COL_PISTE   = rgb565(40, 45, 60);    // fond d'une barre de progression
static const uint16_t COL_ETEINT  = rgb565(60, 70, 90);    // arcs éteints du logo Wi-Fi (restent visibles sur 4 bits)
static const uint16_t COL_ERREUR  = rgb565(230, 0, 0);
static const uint16_t COL_OR      = rgb565(255, 170, 0);   // sable du sablier, statue du logo

// ---------- niveaux ----------
// Valeur telle qu'affichée : 1 décimale sous 10, entier au-dessus (les seuils ATMO sont des entiers).
float arrondiAffiche(float v) {
  return (v < 9.95f) ? roundf(v * 10.0f) / 10.0f : roundf(v);
}

// Niveau d'une valeur : numéro du premier seuil qu'elle n'a pas dépassé (0 = vert, 1 = jaune...).
// Exemples : CO2 = 900 ppm (800 / 1000 / 1500, "<")  -> niveau 1 (jaune)
//            PM2.5 = 10.0 (10 / 20 / 25..., "<=")   -> niveau 0 (bon) ; 10.1 -> niveau 1 (moyen)
// Échelle "inclus" : on compare la valeur arrondie comme à l'écran (couleur et chiffre toujours d'accord).
uint8_t niveau(float v, const Echelle &e) {
  if (e.inclus) v = arrondiAffiche(v);
  for (uint8_t i = 0; i < e.n; i++) {
    if (e.inclus ? (v <= e.seuils[i]) : (v < e.seuils[i])) return i;
  }
  return e.n;
}

// Même chose pour une Mesure, mais -1 tant que le capteur n'est pas prêt.
int niveauMesure(const Mesure &m, const Echelle &e) {
  if (m.etat != CAPTEUR_OK) return -1;
  return niveau(valeurCorrigee(m), e);   // niveau de la valeur AFFICHÉE (calibrage)
}

// Curseur de la jauge : où se situe la valeur DANS son niveau (0.0 = début du segment, 1.0 = fin).
// Un niveau va du seuil précédent au seuil suivant. Premier niveau : à partir de "bas" (0 ug/m3 pour les PM,
// 400 ppm pour le CO2 = air extérieur). Dernier niveau, ouvert : jusqu'à 1,5 x le dernier seuil (curseur en butée au-delà).
float fractionDansNiveau(float v, int niv, const Echelle &e, float bas) {
  if (e.inclus) v = arrondiAffiche(v);
  float b = (niv <= 0) ? bas : e.seuils[niv - 1];
  float h = (niv < e.n) ? e.seuils[niv] : e.seuils[e.n - 1] * 1.5f;
  if (h <= b) return 0.5f;
  return constrain((v - b) / (h - b), 0.0f, 1.0f);
}

// INDICE GLOBAL : comment les polluants sont-ils « pondérés » ?
// Ils ne le sont PAS, et c'est voulu. On applique la règle officielle de l'indice ATMO (arrêté du 10 juillet 2020,
// https://www.atmo-france.org/article/lindice-atmo) : chaque polluant reçoit un SOUS-INDICE (1 à 6) sur sa propre
// échelle, et l'indice est le PIRE de ces sous-indices. Pas de moyenne : les seuils de chaque échelle sont déjà
// calés sur la nocivité du polluant (25 ug/m3 de PM2.5 et 50 ug/m3 de PM10 donnent tous deux « mauvais ») ;
// une moyenne, pondérée ou non, laisserait un polluant très élevé être « caché » par un autre resté bas.
// Ce qui entre dans l'indice :
//   - PM2.5 et PM10 : oui (seuils ATMO officiels) ;
//   - PM1  : oui, avec les MÊMES seuils que les PM2.5 (l'indice ATMO ne fixe pas de seuil propre aux PM1).
//            Les PM1 font partie des PM2.5 (PM1 <= PM2.5) : elles ne changent l'indice que si le capteur les
//            mesure plus haut ; à niveau égal, c'est PM2.5 qui est affiché comme responsable ;
//   - CO2  : non, ce n'est pas un polluant de l'indice ATMO mais un indicateur de CONFINEMENT (aération) :
//            il garde ses propres pages (CO2, AERER) et ne modifie jamais l'indice.
// L'ATMO officiel inclut aussi O3, NO2 et SO2, que la carte ne mesure pas : cet indice est donc PARTIEL (particules).
// Renvoie -1 si le NextPM n'est pas prêt, + le nom du polluant responsable (et sa Mesure / son échelle pour le curseur).
int niveauIndiceATMO(const char** pire, const Mesure** mPire = nullptr, const Echelle** ePire = nullptr) {
  int n25 = niveauMesure(mPM25, ECH_PM25);
  int n10 = niveauMesure(mPM10, ECH_PM10);
  int n1  = niveauMesure(mPM1,  ECH_PM25);   // PM1 : seuils des PM2.5
  int pireN = n25;
  const char* nom = "PM2.5";
  const Mesure* m = &mPM25;
  const Echelle* e = &ECH_PM25;
  if (n10 > pireN) { pireN = n10; nom = "PM10"; m = &mPM10; e = &ECH_PM10; }
  if (n1  > pireN) { pireN = n1;  nom = "PM1";  m = &mPM1;  e = &ECH_PM25; }  // strictement pire seulement : à égalité, PM2.5 / PM10 restent affichés
  if (pire) *pire = nom;
  if (mPire) *mPire = m;
  if (ePire) *ePire = e;
  return pireN;
}

// Vrai si le CO2 dépasse le seuil d'aération : déclenche la page « AERER ».
bool alerteAerer() {
  return mCO2.etat == CAPTEUR_OK && valeurCorrigee(mCO2) > SEUIL_AERER_PPM;   // 1000 pile = encore « moyen »
}

// Valeur à afficher : celle qui glisse vers la vraie valeur (ou la vraie valeur si ANIMATIONS 0)
float valAff(const Mesure &m) {
#if ANIMATIONS
  return m.affInit ? m.aff : valeurCorrigee(m);
#else
  return valeurCorrigee(m);
#endif
}

// Clignement des yeux : 150 ms toutes les 4,3 s
bool yeuxFermes() {
#if ANIMATIONS
  return (millis() % 4300UL) < 150UL;
#else
  return false;
#endif
}

// Flèche de tendance : monte = rouge, baisse = vert, stable = discret
uint16_t couleurTendance(int dir) {
  return (dir > 0) ? colNiv[3] : ((dir < 0) ? colNiv[0] : COL_DISCRET);
}

// ---------- texte (police standard 5x7) ----------
// Largeur réelle d'un texte (sans l'espace final)
int largeurTexte(const char* s, uint8_t taille) {
  return (int)strlen(s) * 6 * taille - taille;
}

// (x, y) = coin haut-gauche ; un caractère de taille 1 fait 5 px de large et 7 de haut.
// Le "0" de cette police est barré : on dessine le "O", identique sans la barre (plus lisible en grand).
void ecrireTexte(const char* s, int x, int y, uint8_t taille, uint16_t couleur) {
  display.setFont(nullptr);
  display.setTextSize(taille);
  display.setTextColor(couleur);
  display.setCursor(x, y);
  for (const char* p = s; *p; p++) display.write((uint8_t)(*p == '0' ? 'O' : *p));
}

void ecrireCentre(const char* s, int cx, int y, uint8_t taille, uint16_t couleur) {
  ecrireTexte(s, cx - largeurTexte(s, taille) / 2, y, taille, couleur);
}

// xFin = dernière colonne occupée par le texte
void ecrireDroite(const char* s, int xFin, int y, uint8_t taille, uint16_t couleur) {
  ecrireTexte(s, xFin - largeurTexte(s, taille) + 1, y, taille, couleur);
}

// Nombre avec un point décimal ÉTROIT (taille x taille pixels, au lieu d'un caractère entier)
int largeurNombre(const char* s, uint8_t t) {
  int w = 0;
  for (const char* p = s; *p; p++) w += (*p == '.') ? 2 * t : 6 * t;
  return w - t;
}

// (x, y) = coin haut-gauche des chiffres
void ecrireNombre(const char* s, int x, int y, uint8_t t, uint16_t c) {
  char ch[2] = {0, 0};
  for (const char* p = s; *p; p++) {
    if (*p == '.') { display.fillRect(x, y + 6 * t, t, t, c); x += 2 * t; continue; }
    ch[0] = *p;
    ecrireTexte(ch, x, y, t, c);
    x += 6 * t;
  }
}

void ecrireNombreCentre(const char* s, int cx, int y, uint8_t t, uint16_t c) {
  ecrireNombre(s, cx - largeurNombre(s, t) / 2, y, t, c);
}

// Valeur de particules : 1 décimale sous 10, entier au-dessus, 999 au plus (comme arrondiAffiche)
void formaterPM(char* buf, size_t n, float v) {
  v = constrain(arrondiAffiche(v), 0.0f, 999.0f);
  if (v < 9.95f) snprintf(buf, n, "%d.%d", (int)v, (int)roundf(v * 10.0f) % 10);
  else snprintf(buf, n, "%d", (int)v);
}

// Unité des particules fines : µg/m³ (masse par volume d'air ; le ppm ne s'applique qu'aux gaz comme le CO2).
// La police 5x7 n'a ni "µ" ni "³" : on les dessine pixel par pixel, "g/m" vient de la police.
// Largeur 27 px : de xFin - 26 à xFin ; y = haut du texte.
void ecrireUnitePM(int xFin, int y, uint16_t c) {
  const int x = xFin - 26;
  for (int r = 2; r <= 7; r++) display.drawPixel(x, y + r, c);       // µ : jambage gauche (descend sous la ligne)
  for (int r = 2; r <= 6; r++) display.drawPixel(x + 4, y + r, c);   // µ : jambage droit
  display.drawFastHLine(x + 1, y + 6, 3, c);                         // µ : fond arrondi
  ecrireTexte("g/m", x + 6, y, 1, c);                                // x + 6 .. x + 22
  display.drawFastHLine(x + 24, y, 3, c);                            // ³ : petit 3 en exposant (3 x 5 px)
  display.drawPixel(x + 26, y + 1, c);
  display.drawFastHLine(x + 25, y + 2, 2, c);
  display.drawPixel(x + 26, y + 3, c);
  display.drawFastHLine(x + 24, y + 4, 3, c);
}

// ---------- éléments communs ----------
// En-tête complet : titre cyan à gauche (x 1), texte à droite (fin en x 62, si droite), filet dessous (y 8) de
// couleur colFilet. Sert aussi aux pannes ("PANNE" en rouge à droite).
// En-tête des écrans Wi-Fi : "WIFI" à gauche, état à droite, filet de la couleur de l'état
void dessinerEnteteTexte(const char* titre, const char* droite, uint16_t colDroite, uint16_t colFilet) {
  ecrireTexte(titre, 1, 0, 1, COL_TITRE);
  if (droite) ecrireDroite(droite, 62, 0, 1, colDroite);
  display.drawFastHLine(0, 8, 64, colFilet);
}

// En-tête : titre cyan à gauche (x 1), filet dessous (y 8) à la couleur du niveau (niv < 0 : filet neutre).
void dessinerEntete(const char* titre, int niv) {
  dessinerEnteteTexte(titre, nullptr, 0, (niv >= 0) ? colNiv[niv] : COL_FILET);
}

// Deux pixels symétriques par rapport à la colonne cx : (cx - dx, y) et (cx + dx, y) (flèche, visage).
void pixelsSymetriques(int cx, int dx, int y, uint16_t c) {
  display.drawPixel(cx - dx, y, c);
  display.drawPixel(cx + dx, y, c);
}

// Flèche de tendance 5x5 (cx = centre, y = haut) : dir > 0 monte | dir < 0 descend | 0 stable
// (montée et descente : même hampe, pointe en y + 1 ou en y + 3)
void dessinerFleche(int cx, int y, int dir, uint16_t c) {
  if (dir != 0) {
    display.drawFastVLine(cx, y, 5, c);
    pixelsSymetriques(cx, 1, (dir > 0) ? y + 1 : y + 3, c);
    pixelsSymetriques(cx, 2, y + 2, c);
  } else {
    display.drawFastHLine(cx - 2, y + 2, 5, c);
    display.drawPixel(cx + 1, y + 1, c); display.drawPixel(cx + 1, y + 3, c);
  }
}

// Jauge (y 25..26) : un segment par niveau, 1 px d'écart, sur toute la largeur (x 0..63).
// Le niveau atteint est allumé à fond, les autres en sourdine : on voit toute l'échelle ATMO d'un coup d'oeil.
// Curseur (y 28..30) : triangle à la couleur du niveau, pointé sur la position EXACTE de la valeur dans son niveau
// (frac : 0.0 = début du segment, 1.0 = fin). Il est DÉTACHÉ de la jauge (ligne 27 vide) et la jauge reste
// entière : l'ancien triangle collé sous une encoche noire formait un « T » qui coupait le segment et se lisait mal.
// niv < 0 : toute la jauge en sourdine, sans curseur.
void dessinerJauge(int nbNiveaux, int niv, float frac) {
  int xCurseur = -1;
  for (int i = 0; i < nbNiveaux; i++) {
    int xs = (i * 65) / nbNiveaux;
    int xe = ((i + 1) * 65) / nbNiveaux - 2;     // 1 px de séparation ; le dernier segment finit à x 63
    display.fillRect(xs, 25, xe - xs + 1, 2, (i == niv) ? colNiv[i] : colFond[i]);
    if (i == niv) xCurseur = xs + (int)(frac * (xe - xs) + 0.5f);
  }
  if (xCurseur < 0) return;
  uint16_t c = colNiv[niv];
  int xt = constrain(xCurseur, 2, 61);                         // le triangle (5 px de large) reste dans l'écran
  display.drawPixel(xt, 28, c);
  display.drawFastHLine(xt - 1, 29, 3, c);
  display.drawFastHLine(xt - 2, 30, 5, c);
}

// Visage 13 x 13 (x, y = coin haut-gauche), traits en noir, une expression par niveau ATMO :
//   0 grand sourire | 1 sourire | 2 bouche droite | 3 bouche triste | 4 bouche ouverte + sourcils froncés |
//   5 yeux en croix + grande bouche ouverte | -1 (capteurs pas prêts) : bouche droite
void dessinerVisage(int x, int y, int niv, uint16_t c, bool clin) {
  int cx = x + 6, cy = y + 6;
  display.fillCircle(cx, cy, 6, c);
  // yeux
  if (niv >= 5) {                                          // yeux en croix (3 x 3)
    for (int k = -1; k <= 1; k += 2) {
      int ex = cx + 3 * k, ey = cy - 2;
      pixelsSymetriques(ex, 1, ey - 1, 0);
      display.drawPixel(ex, ey, 0);
      pixelsSymetriques(ex, 1, ey + 1, 0);
    }
  } else if (clin) {                                       // clignement
    display.drawFastHLine(cx - 3, cy - 2, 2, 0);
    display.drawFastHLine(cx + 2, cy - 2, 2, 0);
  } else {
    display.fillRect(cx - 3, cy - 3, 2, 2, 0);
    display.fillRect(cx + 2, cy - 3, 2, 2, 0);
  }
  if (niv == 4) {                                          // sourcils froncés, pointes vers le nez
    pixelsSymetriques(cx, 4, cy - 5, 0);
    pixelsSymetriques(cx, 3, cy - 4, 0);
  }
  // bouche
  switch (niv) {
    case 0:                                                // grand sourire
      pixelsSymetriques(cx, 3, cy + 1, 0);                 // = coins relevés + le sourire du niveau 1
      // fall through
    case 1:                                                // sourire
      pixelsSymetriques(cx, 2, cy + 2, 0);
      display.drawFastHLine(cx - 1, cy + 3, 3, 0);
      break;
    case 3:                                                // triste
      display.drawFastHLine(cx - 1, cy + 2, 3, 0);
      pixelsSymetriques(cx, 2, cy + 3, 0);
      break;
    case 4:                                                // bouche ouverte
      display.fillRect(cx - 1, cy + 2, 3, 3, 0);
      break;
    case 5:                                                // grande bouche ouverte
      display.fillRect(cx - 2, cy + 1, 5, 4, 0);
      break;
    default:                                               // 2 et -1 : bouche droite
      display.drawFastHLine(cx - 2, cy + 3, 5, 0);
      break;
  }
}

// Dessine un motif écrit en texte (une chaîne par rangée : largeur x hauteur ; x, y = coin haut-gauche) :
// le caractère codes[i] prend la couleur couleurs[i] ; tout autre caractère ('.') reste noir (rien n'est dessiné).
// Sert au sablier, au nuage, au ventilateur et à la basilique du logo.
void dessinerMotif(const char* const* motif, int largeur, int hauteur, int x, int y, const char* codes,
                   const uint16_t* couleurs) {
  for (int r = 0; r < hauteur; r++) {
    for (int k = 0; k < largeur; k++) {
      const char* p = strchr(codes, motif[r][k]);
      if (p) display.drawPixel(x + k, y + r, couleurs[p - codes]);
    }
  }
}

// Sablier 9 x 13 (x, y = coin haut-gauche) : capteur qui chauffe / démarre.
//   C cadre (cyan) | S sable (or)
static const char* SABLIER[13] = {
  "CCCCCCCCC",
  ".C.....C.",
  ".CSSSSSC.",
  "..CSSSC..",
  "...CSC...",
  "....C....",
  "....S....",
  "....C....",
  "...C.C...",
  "..C.S.C..",
  ".C.SSS.C.",
  ".CSSSSSC.",
  "CCCCCCCCC",
};
void dessinerSablier(int x, int y) {
  static const uint16_t COULEURS[2] = {COL_TITRE, COL_OR};   // C | S
  dessinerMotif(SABLIER, 9, 13, x, y, "CS", COULEURS);
}

// Icône d'erreur : cercle rouge barré d'une croix (13 x 13)
void dessinerIconeErreur(int x, int y, uint16_t c) {
  int cx = x + 6, cy = y + 6;
  display.drawCircle(cx, cy, 6, c);
  display.drawLine(cx - 3, cy - 3, cx + 3, cy + 3, c);
  display.drawLine(cx + 3, cy - 3, cx - 3, cy + 3, c);
}

// ---------- pages CO2, PM1, PM2.5, PM10 : UNE mesure par page ----------
// CO2 : unité "PPM" + flèche de tendance (2 dernières minutes) ; jauge à 4 niveaux (800 / 1000 / 1500 ppm).
// PM  : unité µg/m³ ; jauge à 6 niveaux ATMO ; PM1 suit les MÊMES seuils que les PM2.5 (couleur, alerte, indice).
// Polluant en alerte : la valeur pulse (vif / atténué toutes les ALERTE_PULSE_MS).
static const float BAS_JAUGE_CO2 = 400;   // le curseur part de l'air extérieur (~400 ppm)
bool alertePage(uint8_t p);

void dessinerPageMesure(const Mesure &m, const char* titre, const Echelle &e, uint8_t page) {
  const bool co2 = (&m == &mCO2);
  const int nbNiv = e.n + 1;

  if (m.etat == CAPTEUR_CHAUFFE) {                    // préchauffage / démarrage : sablier
    dessinerEntete(titre, -1);
    dessinerSablier(52, 10);
    if (co2) {                                        // MH-Z19C : compte à rebours m:ss + barre de progression
      unsigned long t = millis();
      unsigned long reste = (t < CHAUFFE_MHZ_MS) ? (CHAUFFE_MHZ_MS - t + 999UL) / 1000UL : 0;
      char buf[12];
      // minutes:secondes ("2:18") : un nombre seul ("138") se lisait comme une valeur de CO2 en ppm
      snprintf(buf, sizeof(buf), "%lu:%02lu", reste / 60UL, reste % 60UL);
      ecrireDroite("CHAUFFE", 62, 0, 1, COL_DISCRET);
      ecrireCentre(buf, 24, 10, 2, COL_TITRE);
      display.fillRect(0, 25, 64, 2, COL_PISTE);       // même épaisseur que la jauge des niveaux
      int w = (t < CHAUFFE_MHZ_MS) ? (int)(64UL * t / CHAUFFE_MHZ_MS) : 64;
      if (w > 0) display.fillRect(0, 25, w, 2, COL_TITRE);
    } else {                                          // NextPM : durée inconnue
      ecrireCentre("--", 24, 10, 2, COL_DISCRET);
      ecrireCentre("DEMARRAGE", 32, 25, 1, COL_DISCRET);
    }
    return;
  }
  if (m.etat == CAPTEUR_ERREUR) {                     // panne, ou CO2 impossible (capteur à recalibrer)
    bool calib = co2 && co2HorsPlage;
    dessinerEnteteTexte(titre, calib ? nullptr : "PANNE", COL_ERREUR, COL_ERREUR);
    ecrireCentre(calib ? "CAL" : "ERR", 24, 10, 2, COL_ERREUR);
    dessinerIconeErreur(50, 10, COL_ERREUR);
    if (calib) ecrireCentre("A CALIBRER", 32, 25, 1, COL_ERREUR);
    else for (int x = 0; x < 64; x += 4) display.drawFastHLine(x, 26, 2, atten(COL_ERREUR, 140));
    return;
  }

  float v = valAff(m);
  int niv = niveau(v, e);
  uint16_t c = colNiv[niv];
  dessinerEntete(titre, niv);
  char buf[8];
  if (co2) {
    ecrireDroite("PPM", 62, 0, 1, COL_DISCRET);
    int dir;
    if (tendanceCO2(dir)) dessinerFleche(31, 1, dir, couleurTendance(dir));
    snprintf(buf, sizeof(buf), "%d", (int)lroundf(constrain(v, 0.0f, 9999.0f)));
  } else {
    ecrireUnitePM(62, 0, COL_DISCRET);
    formaterPM(buf, sizeof(buf), v);
  }
  uint16_t cVal = c;
  if (alertePage(page)) cVal = atten(c, ALERTE_VAL_MIN + (uint8_t)(((255 - ALERTE_VAL_MIN) * (uint16_t)respiration(millis(), ALERTE_PERIODE_MS)) >> 8));   // pulsation douce
  ecrireNombreCentre(buf, 24, 10, 2, cVal);
  dessinerVisage(50, 10, niv, c, yeuxFermes());
  dessinerJauge(nbNiv, niv, fractionDansNiveau(v, niv, e, co2 ? BAS_JAUGE_CO2 : 0.0f));
}

// ---------- page AERER (seulement quand le CO2 dépasse SEUIL_AERER_PPM) ----------
// Deux rubans de signalisation (rayures en diagonale qui défilent en sens inverse), "AERER" en grand qui pulse,
// et en bas : CO2 <valeur> + flèche de tendance.
uint16_t phaseRuban = 0;    // décalage des rayures (avance toutes les 120 ms, voir animer)

void dessinerRuban(int y, int h, int sens, uint16_t c) {
  for (int yy = 0; yy < h; yy++) {
    for (int x = 0; x < 64; x++) {
      int v = x + sens * yy - sens * (int)phaseRuban;
      if ((v & 7) < 4) display.drawPixel(x, y + yy, c);
    }
  }
}

void dessinerPageAerer() {
  int niv = niveauMesure(mCO2, ECH_CO2);
  if (niv < 0) niv = 3;
  uint16_t c = colNiv[niv];
  uint16_t cr = atten(c, 150);
  dessinerRuban(0, 3, 1, cr);                                       // y 0..2
  uint8_t lum = ALERTE_VAL_MIN + (uint8_t)(((255 - ALERTE_VAL_MIN) * (uint16_t)respiration(millis(), ALERTE_PERIODE_MS)) >> 8);
  ecrireCentre("AERER", 32, 5, 2, atten(c, lum));                   // y 5..18 : pulsation douce de 3 s
  dessinerRuban(20, 3, -1, cr);                                     // y 20..22

  char buf[8];
  snprintf(buf, sizeof(buf), "%d", (int)lroundf(valeurCorrigee(mCO2)));
  ecrireTexte("CO2", 1, 25, 1, COL_TITRE);                          // x 1..17
  ecrireTexte(buf, 22, 25, 1, c);                                   // 4 chiffres max : x 22..44
  int dir;
  if (tendanceCO2(dir)) dessinerFleche(58, 26, dir, couleurTendance(dir));
  else ecrireDroite("PPM", 62, 25, 1, COL_DISCRET);
}

// ---------- page INDICE ATMO (synthèse des particules, règle du pire sous-indice : voir niveauIndiceATMO) ----------
// En-tête : ATMO + polluant responsable (quand l'air n'est pas "bon") | visage + qualificatif ATMO (1 ou 2 lignes)
// | jauge des 6 niveaux, curseur placé d'après le polluant responsable. Le CO2 n'y entre pas.
void dessinerPageGlobal() {
  const char* cause = "";
  const Mesure* mp = nullptr;
  const Echelle* ep = nullptr;
  int niv = niveauIndiceATMO(&cause, &mp, &ep);
  if (niv < 0) {
    if (mPM25.etat == CAPTEUR_ERREUR) {                  // NextPM en panne : pas d'indice (avant : « ATTENTE » + sablier,
      dessinerEnteteTexte("ATMO", "PANNE", COL_ERREUR, COL_ERREUR);   // comme s'il démarrait)
      dessinerIconeErreur(1, 10, COL_ERREUR);
      ecrireCentre("INDISPO", 39, 13, 1, COL_ERREUR);
    } else {                                             // capteurs pas encore prêts
      dessinerEntete("ATMO", -1);
      dessinerSablier(3, 10);
      ecrireCentre("ATTENTE", 38, 13, 1, COL_TITRE);
    }
    dessinerJauge(NB_NIVEAUX, -1, 0);
    return;
  }
  uint16_t c = colNiv[niv];
  dessinerEntete("ATMO", niv);
  if (niv > 0) ecrireDroite(cause, 62, 0, 1, c);
  dessinerVisage(1, 10, niv, c, yeuxFermes());
  // qualificatif : 7 caractères par ligne (x 16..62) ; plus long : coupé en 2 lignes à l'espace
  const char* label = LABELS_NIVEAU[niv];
  const char* espace = strchr(label, ' ');
  if (!espace) {
    ecrireCentre(label, 39, 13, 1, c);
  } else {
    char l1[12];
    size_t n = min((size_t)(espace - label), sizeof(l1) - 1);
    memcpy(l1, label, n);
    l1[n] = '\0';
    ecrireCentre(l1, 39, 10, 1, c);
    ecrireCentre(espace + 1, 39, 17, 1, c);   // y 17..23 : une ligne vide (24) avant la jauge, sinon le texte la touchait
  }
  dessinerJauge(NB_NIVEAUX, niv, fractionDansNiveau(valeurCorrigee(*mp), niv, *ep, 0.0f));
}

// ---------- page courbe CO2 ----------
// Histogramme pensé pour un panneau LED : formes pleines, couleurs vives, rien de fin.
//  - COURBE_NB_BARRES barres de 3 px (1 px d'écart), chacune = moyenne de COURBE_MIN_PAR_BARRE minutes ;
//    la plus récente à droite (elle inclut la minute en cours) : 15 x 4 min = la dernière heure
//  - échelle FIXE 400..2000 ppm : une hauteur veut toujours dire la même chose (au-delà : pleine hauteur)
//  - à gauche, une règle de 2 px aux couleurs des niveaux : on lit d'un coup d'oeil où se situe chaque barre
//  - minute sans mesure (capteur indisponible) : ignorée ; barre sans aucune mesure : vide (l'axe du temps reste juste)
//  - en-tête : CO2, "1H", flèche de tendance et valeur actuelle ; le sommet de la barre en cours clignote (ANIMATIONS)
//   0..6 en-tête | 8 filet | 10..31 barres
static const int COURBE_MIN_PPM = 400;
static const int COURBE_MAX_PPM = 2000;
static_assert(COURBE_NB_BARRES * COURBE_MIN_PAR_BARRE == HIST_N + 1, "HIST_N minutes terminées + la minute en cours");

// Moyenne d'une barre (j = 0 : la plus récente) ; 0 = aucune mesure dans ces minutes
float valeurBarre(int j) {
  float somme = 0;
  int n = 0;
  for (int k = 0; k < COURBE_MIN_PAR_BARRE; k++) {
    int depuisFin = j * COURBE_MIN_PAR_BARRE + k;  // 0 = minute en cours, 1 = dernière minute terminée...
    uint16_t v = 0;
    if (depuisFin == 0) v = minuteEnCours();
    else if (depuisFin <= (int)histN) v = valeurHistorique(histN - depuisFin);
    if (v > 0) { somme += v; n++; }
  }
  return n ? somme / n : 0.0f;
}

void dessinerPageCourbe() {
  // valeur actuelle : la mesure en direct, sinon la dernière minute connue
  float actuel = (mCO2.etat == CAPTEUR_OK) ? valeurCorrigee(mCO2) : 0.0f;
  for (int i = (int)histN - 1; i >= 0 && actuel <= 0; i--) actuel = corrigerCO2(valeurHistorique(i));
  if (actuel <= 0) {
    dessinerEntete("CO2", -1);
    ecrireCentre("ATTENTE", 32, 16, 1, COL_DISCRET);
    return;
  }
  int nvAct = niveau(actuel, ECH_CO2);
  dessinerEntete("CO2", nvAct);
  ecrireTexte("1H", 21, 0, 1, COL_DISCRET);   // x 21..31 : 3 px après CO2, 2 px avant la flèche (CO2 à 4 chiffres)
  char buf[8];
  snprintf(buf, sizeof(buf), "%d", (int)roundf(actuel));
  ecrireDroite(buf, 62, 0, 1, colNiv[nvAct]);
  int dir;
  if (tendanceCO2(dir)) dessinerFleche(59 - largeurTexte(buf, 1), 1, dir, couleurTendance(dir));

  const int yBase = 31, hMax = yBase - 9;             // zone de dessin : y 10..31 (22 px)
  // règle des niveaux (x 0..1)
  for (int y = 10; y <= yBase; y++) {
    float v = COURBE_MIN_PPM + (yBase - y) * (float)(COURBE_MAX_PPM - COURBE_MIN_PPM) / (hMax - 1);
    display.drawFastHLine(0, y, 2, colNiv[niveau(v, ECH_CO2)]);
  }
  // barres : j = 0 pour la plus récente (x 61..63), puis de 4 px en 4 px vers la gauche
  for (int j = 0; j < COURBE_NB_BARRES; j++) {
    float v = corrigerCO2(valeurBarre(j));   // l'historique garde le brut : corrigé au dessin
    if (v <= 0) continue;
    int h = 1 + (int)((v - COURBE_MIN_PPM) * (hMax - 1) / (float)(COURBE_MAX_PPM - COURBE_MIN_PPM) + 0.5f);
    h = constrain(h, 1, hMax);
    int xr = 63 - 4 * j;
    int yT = yBase - h + 1;
    uint16_t c = colNiv[niveau(v, ECH_CO2)];
    display.fillRect(xr - 2, yT, 3, h, c);
#if ANIMATIONS
    if (j == 0 && phasePoint) display.drawFastHLine(xr - 2, yT, 3, COL_TITRE);  // barre en cours : sommet qui clignote
#endif
  }
}

// ---------- Wi-Fi : logo, page, écran de connexion ----------
// Logo Wi-Fi 13 x 11 : un point + 3 arcs. (cx, yBas) = centre du point, en bas du logo (arcs vers le haut).
// allumes = nombre d'arcs allumés (0..3), les autres restent sombres.
void dessinerLogoWifi(int cx, int yBas, int allumes, uint16_t cOn, uint16_t cOff) {
  for (int dy = -10; dy <= 0; dy++) {
    for (int dx = -7; dx <= 7; dx++) {
      int d2 = dx * dx + dy * dy;
      int arc = -1;
      if (d2 <= 2 && dy <= 0) arc = 0;                        // point (3 x 2)
      else if (abs(dx) <= -dy) {                              // cône à 45° vers le haut
        if (d2 >= 7 && d2 <= 17) arc = 1;
        else if (d2 >= 30 && d2 <= 48) arc = 2;
        else if (d2 >= 68 && d2 <= 95) arc = 3;
      }
      if (arc < 0) continue;
      display.drawPixel(cx + dx, yBas + dy, (arc <= allumes) ? cOn : cOff);
    }
  }
}

// Petite croix rouge (5 x 5) : pas de connexion
void dessinerCroix(int x, int y) {
  display.drawLine(x, y, x + 4, y + 4, COL_ERREUR);
  display.drawLine(x + 4, y, x, y + 4, COL_ERREUR);
}

// Force du signal : 3 = fort ... 0 = très faible
int niveauSignal(int rssi) {
  if (rssi >= -60) return 3;
  if (rssi >= -70) return 2;
  if (rssi >= -80) return 1;
  return 0;
}

uint16_t couleurSignal(int nv) {
  return colNiv[3 - (nv & 3)];  // 0 arc = rouge ... 3 arcs = vert
}

// Texte sur toute la largeur : centré s'il tient (10 caractères), sinon il défile en boucle.
bool texteDefile(const char* s) {
  return largeurTexte(s, 1) > 62;
}

void ecrireLigneDefilante(const char* s, int y, uint16_t c) {
  int w = largeurTexte(s, 1);
  if (w <= 62) { ecrireCentre(s, 32, y, 1, c); return; }
  int cycle = w + 19;                                     // texte + 3 espaces avant la répétition
  int dx = (int)((millis() / 60UL) % (unsigned long)cycle);  // 1 pixel toutes les 60 ms
  ecrireTexte(s, 1 - dx, y, 1, c);
  ecrireTexte(s, 1 - dx + cycle, y, 1, c);
}

// Page Wi-Fi de la rotation : seulement quand la carte N'EST PAS connectée (connectée, le Wi-Fi est sur la page ÉTAT).
// Après plusieurs séries d'essais ratées, elle ne passe plus que toutes les WIFI_PAGE_RARE_MS (voir pageSuivante).
//   0..6 "WIFI" + "DECO" | 8 filet | logo 13x11 (y 10..20) + état en clair (y 10) + détail (y 18) | 25..31 réseau / aide
void dessinerPageWifi() {
#if WIFI_ACTIVE
  dessinerEnteteTexte("WIFI", "DECO", COL_ERREUR, COL_ERREUR);   // déconnecté (« OFF » faisait croire le Wi-Fi éteint)
  dessinerLogoWifi(8, 20, -1, COL_ETEINT, COL_ETEINT);
  dessinerCroix(11, 16);
  if (nbReseaux == 0) {
    ecrireTexte("AUCUN", 19, 10, 1, COL_ERREUR);
    ecrireTexte("RESEAU", 19, 18, 1, COL_ERREUR);
    ecrireLigneDefilante("usb: wifi add <nom> <mdp>", 25, COL_DISCRET);
    return;
  }
  const char* etat = (etatWifi == WIFI_SCAN) ? "RECHER" : wifiEnConnexion() ? "CONNEX" : "ABSENT";
  ecrireTexte(etat, 19, 10, 1, COL_TITRE);
  char mem[16];
  snprintf(mem, sizeof(mem), "MEMO %u", (unsigned)nbReseaux);   // réseaux en mémoire ; "MEMO 10" : x 19..59
  ecrireTexte(mem, 19, 18, 1, COL_DISCRET);
  if (wifiEnConnexion() && reseauCourant >= 0) ecrireLigneDefilante(reseaux[reseauCourant].ssid.c_str(), 25, COL_TITRE);
  else ecrireLigneDefilante("HORS LIGNE", 25, COL_DISCRET);
#endif
}

// L'écran de connexion recouvre les pages : pendant une connexion "interactive"
// (démarrage, commande wifi) et quelques secondes pour annoncer le résultat. Après WIFI_ECHECS_ECRAN essais ratés, les
// mesures reviennent et les essais continuent derrière (le logo de la page ÉTAT suffit).
bool ecranWifiActif() {
#if WIFI_ACTIVE
  if (resultatWifiAffiche) return true;
  return wifiInteractif && essaisWifiRates < WIFI_ECHECS_ECRAN && (etatWifi == WIFI_SCAN || wifiEnConnexion());
#else
  return false;
#endif
}

void dessinerEcranConnexion() {
#if WIFI_ACTIVE
  unsigned long now = millis();
  if (resultatWifiAffiche) {
    if (resultatWifiOK) {                                 // connecté : logo plein, "OK" en grand
      int rssi = WiFi.RSSI();
      char buf[8];
      snprintf(buf, sizeof(buf), "%ddB", rssi);
      dessinerEnteteTexte("WIFI", buf, couleurSignal(niveauSignal(rssi)), colNiv[0]);
      dessinerLogoWifi(8, 20, 3, colNiv[0], COL_ETEINT);
      ecrireCentre("OK", 40, 10, 2, colNiv[0]);
      ecrireLigneDefilante(WiFi.SSID().c_str(), 25, COL_TITRE);
    } else {                                              // échec : logo éteint + croix, raison
      dessinerEnteteTexte("WIFI", "ECHEC", COL_ERREUR, COL_ERREUR);
      dessinerLogoWifi(8, 20, -1, COL_ETEINT, COL_ETEINT);
      dessinerCroix(11, 16);
      ecrireTexte(nbCandidats ? raisonCourte(raisonDeco) : "ABSENT", 19, 10, 1, COL_ERREUR);
      ecrireTexte("ESSAI", 19, 18, 1, COL_DISCRET);
      ecrireCentre("DANS 30 S", 32, 25, 1, COL_DISCRET);
    }
    return;
  }
  // Connexion en cours : les arcs s'allument l'un après l'autre
  int phase = (int)((now / 300UL) % 4UL) - 1;            // -1 (point seul) .. 2
  dessinerLogoWifi(8, 20, phase + 1, COL_TITRE, COL_ETEINT);
  if (etatWifi == WIFI_SCAN) {
    dessinerEnteteTexte("WIFI", "SCAN", COL_TITRE, COL_FILET);
    ecrireTexte("RECHER", 19, 10, 1, COL_TITRE);
    char mem[16];
    snprintf(mem, sizeof(mem), "%u CONNU%s", (unsigned)nbReseaux, nbReseaux > 1 ? "S" : "");
    ecrireLigneDefilante(mem, 25, COL_DISCRET);
  } else {
    char buf[16];
    snprintf(buf, sizeof(buf), "%u/%u", (unsigned)(idxCandidat + 1), (unsigned)nbCandidats);
    dessinerEnteteTexte("WIFI", buf, COL_TITRE, COL_FILET);
    ecrireTexte((essaiCandidat > 0 || etatWifi == WIFI_REESSAI) ? "ESSAI 2" : "CONNEX", 19, 10, 1, COL_TITRE);
    if (reseauCourant >= 0) ecrireLigneDefilante(reseaux[reseauCourant].ssid.c_str(), 25, COL_TITRE);
  }
  // points animés (y 20..21) + secondes écoulées (y 18..24)
  int nbPoints = (int)((now / 400UL) % 4UL);
  for (int i = 0; i < nbPoints; i++) display.fillRect(19 + i * 4, 20, 2, 2, COL_TITRE);
  char sec[12];
  // secondes depuis le 1er essai du réseau (elles continuent pendant le 2e essai au lieu de repartir de 0)
  snprintf(sec, sizeof(sec), "%lus", (now - (wifiEnConnexion() ? tDebutCandidat : tEtatWifi)) / 1000UL);
  ecrireDroite(sec, 62, 18, 1, COL_DISCRET);
#endif
}

// ---------- page ÉTAT : toutes les icônes sur une page ----------
// Intercalée dans la rotation toutes les PERIODE_ETAT_MS, pendant DUREE_ETAT_MS (voir pageSuivante).
//   0..6    heure (cyan) à gauche | date à droite (ou "BATT" en orange sur batterie) ; "--:--" sans heure NTP
//   8       filet
//   10..21  3 grandes icônes, une par tuile de 21 px : Wi-Fi | serveur (nuage) | capteurs (ventilateur)
//   24..30  sous chaque icône, un mot de 3 caractères au plus (ou MOT_DECO), de la couleur de l'icône
// Couleurs : vert = OK | jaune / orange = à surveiller | rouge = problème | cyan = en cours | gris = rien encore
static const int X_TUILE[3] = {10, 32, 53};            // centre de chaque tuile

// Nuage 15 x 10 creusé d'une flèche vers le haut (envoi au serveur), (cx, y) = centre / haut
static const char* NUAGE[10] = {
  ".....#####.....",
  "...####.####...",
  "..####...####..",
  ".####.....####.",
  "#######.#######",
  "#######.#######",
  "#######.#######",
  "#######.#######",
  ".#############.",
  "..###########..",
};
void dessinerNuage(int cx, int y, uint16_t c) {
  dessinerMotif(NUAGE, 15, 10, cx - 7, y, "#", &c);
}

// Ventilateur 11 x 11, 4 pales (capteurs : le NextPM aspire l'air avec un ventilateur), (cx, cy) = centre
static const char* VENTILO[11] = {
  "....###....",
  "...####....",
  "...###.....",
  "....##..##.",
  "##..#######",
  "#####.#####",
  "#######..##",
  ".##..##....",
  ".....###...",
  "....####...",
  "....###....",
};
void dessinerVentilo(int cx, int cy, uint16_t c) {
  dessinerMotif(VENTILO, 11, 11, cx - 5, cy - 5, "#", &c);
}

void dessinerTuile(int i, const char* mot, uint16_t c) {
  ecrireCentre(mot, X_TUILE[i], 24, 1, c);
}

// Chiffres compacts 3 x 5 px (4 px par chiffre avec l'espace) : un nombre de 4 ou 5 chiffres (jusqu'à 16 128 mesures en
// attente) tient ainsi dans une tuile de 21 px, là où la police standard (6 px par chiffre) en demanderait 29.
static const uint8_t CHIFFRE_COMPACT[10][5] = {
  {7, 5, 5, 5, 7}, {2, 6, 2, 2, 7}, {7, 1, 7, 4, 7}, {7, 1, 7, 1, 7}, {5, 5, 7, 1, 1},
  {7, 4, 7, 1, 7}, {7, 4, 7, 5, 7}, {7, 1, 1, 2, 2}, {7, 5, 7, 5, 7}, {7, 5, 7, 1, 7},
};
void dessinerTuileCompacte(int i, const char* nombre, uint16_t c) {
  int n = (int)strlen(nombre);
  int x = X_TUILE[i] - (n * 4 - 1) / 2;
  for (int k = 0; k < n; k++, x += 4) {
    if (nombre[k] < '0' || nombre[k] > '9') continue;
    for (int ly = 0; ly < 5; ly++)
      for (int lx = 0; lx < 3; lx++)
        if (CHIFFRE_COMPACT[nombre[k] - '0'][ly] & (4 >> lx)) display.drawPixel(x + lx, 25 + ly, c);
  }
}

// "DECO" (déconnecté) en lettres de 4 px : 19 x 7, tient dans une tuile de 21 px (23 px avec la police standard).
static const char* MOT_DECO[7] = {
  "###..####..##...##.",
  "#..#.#....#..#.#..#",
  "#..#.#....#....#..#",
  "#..#.###..#....#..#",
  "#..#.#....#....#..#",
  "#..#.#....#..#.#..#",
  "###..####..##...##.",
};

void dessinerPageEtat() {
  static const uint16_t GRIS = rgb565(110, 110, 125), ORANGE = rgb565(255, 120, 0);
  // --- en-tête : heure et date (heure NTP) ---
  char buf[12];
  if (heureValide()) {
    time_t t = time(nullptr);
    struct tm lt;
    localtime_r(&t, &lt);
    snprintf(buf, sizeof(buf), "%02d:%02d", lt.tm_hour, lt.tm_min);
    ecrireTexte(buf, 1, 0, 1, COL_TITRE);
    snprintf(buf, sizeof(buf), "%02d/%02d", lt.tm_mday, lt.tm_mon + 1);
    if (estSurSecteur) ecrireDroite(buf, 62, 0, 1, COL_DISCRET);
  } else {
    ecrireTexte("--:--", 1, 0, 1, GRIS);
  }
  if (!estSurSecteur) ecrireDroite("BATT", 62, 0, 1, ORANGE);
  display.drawFastHLine(0, 8, 64, COL_FILET);

  // --- tuile 1 : Wi-Fi (arcs allumés = force du signal, mot = signal en dBm) ---
  uint16_t c = GRIS;
  const char* mot = "OFF";   // seulement si le Wi-Fi est vraiment coupé (WIFI_ACTIVE 0)
#if WIFI_ACTIVE
  if (reseauOK()) {
    int rssi = WiFi.RSSI();
    rssi = constrain(rssi, -99, 0);           // 3 caractères au plus
    int nv = niveauSignal(rssi);
    c = couleurSignal(nv);
    dessinerLogoWifi(X_TUILE[0], 20, nv, c, COL_ETEINT);
    snprintf(buf, sizeof(buf), "%d", rssi);
    mot = buf;
  } else if (etatWifi == WIFI_SCAN || wifiEnConnexion()) {
    c = COL_TITRE;
    dessinerLogoWifi(X_TUILE[0], 20, 0, c, COL_ETEINT);
    mot = "...";
  } else {
    c = COL_ERREUR;
    dessinerLogoWifi(X_TUILE[0], 20, -1, COL_ETEINT, COL_ETEINT);
    dessinerCroix(X_TUILE[0] + 2, 16);
    dessinerMotif(MOT_DECO, 19, 7, X_TUILE[0] - 9, 24, "#", &c);   // x 1..19
    mot = "";
  }
#else
  dessinerLogoWifi(X_TUILE[0], 20, -1, COL_ETEINT, COL_ETEINT);
#endif
  dessinerTuile(0, mot, c);

  // --- tuile 2 : envoi au serveur (mot = mesures en attente d'envoi, s'il y en a) ---
  char att[8];
  bool petitNombre = false;
  if (!cleOK() || cleInvalide)  { c = COL_ERREUR; mot = "CLE"; }  // clé absente ou refusée (401)
  else if (etatEnvoi == 3)      { c = COL_ERREUR; mot = "ERR"; }  // mesure refusée / adresse du serveur
  else if (nbLignesAttente > 0) {                                  // mesures gardées en flash, renvoi en cours
    c = ORANGE;
    snprintf(att, sizeof(att), "%u", (unsigned)min((uint32_t)nbLignesAttente, (uint32_t)99999));
    mot = att;
    petitNombre = strlen(att) > 3;   // 4 ou 5 chiffres : police compacte
  }
  else if (etatEnvoi == 2)      { c = ORANGE; mot = "..."; }      // réessai
  else if (etatEnvoi == 1)      { c = colNiv[0]; mot = "OK"; }
  else                          { c = GRIS; mot = "--"; }         // rien envoyé depuis le démarrage
  dessinerNuage(X_TUILE[1], 10, c);
  if (petitNombre) dessinerTuileCompacte(1, mot, c);
  else dessinerTuile(1, mot, c);

  // --- tuile 3 : capteurs (NextPM et MH-Z19C) ---
  bool errCO2 = (mCO2.etat == CAPTEUR_ERREUR), errPM = (mPM25.etat == CAPTEUR_ERREUR);
  if (errCO2 && errPM)        { c = COL_ERREUR; mot = "ERR"; }
  else if (errCO2)            { c = COL_ERREUR; mot = co2HorsPlage ? "CAL" : "CO2"; }
  else if (errPM)             { c = COL_ERREUR; mot = "PM"; }
  else if (mCO2.etat == CAPTEUR_CHAUFFE || mPM25.etat == CAPTEUR_CHAUFFE) { c = COL_TITRE; mot = "..."; }
  else                        { c = colNiv[0]; mot = "OK"; }
  dessinerVentilo(X_TUILE[2], 15, c);
  dessinerTuile(2, mot, c);
}

// ---------- pages : sélection ----------
bool pageActive(uint8_t p) {
  if (p == PAGE_AERER) return alerteAerer();   // seulement quand le CO2 est élevé
  if (p == PAGE_COURBE) return histN >= 2;     // dès 2 minutes de mesures
  if (p == PAGE_WIFI) return WIFI_ACTIVE && !reseauOK();   // connecté : le Wi-Fi est sur la page ÉTAT
  if (p == PAGE_ETAT) return false;            // pas dans la rotation : intercalée par pageSuivante
  return true;
}

// ---------- alertes hors norme ----------
// Index des alertes : 0 CO2 | 1 PM1 | 2 PM2.5 | 3 PM10. Page affichée pour chacune (le CO2 saute sur AERER).
static const uint8_t PAGE_ALERTE[4] = {PAGE_AERER, PAGE_PM1, PAGE_PM25, PAGE_PM10};
uint8_t dernierePageAlerte = PAGE_AERER;   // tourniquet entre plusieurs pages en alerte
uint8_t curseurRotation = PAGE_CO2;        // dernière page « normale » montrée (la rotation reprend là)

// La page p montre-t-elle un polluant actuellement en alerte ?
bool alertePage(uint8_t p) {
  for (uint8_t i = 0; i < 4; i++) if (PAGE_ALERTE[i] == p && alertes[i].active) return true;
  return false;
}

bool alerteEnCours() {
  for (uint8_t i = 0; i < 4; i++) if (alertes[i].active && pageActive(PAGE_ALERTE[i])) return true;
  return false;
}

bool flashEnCours() {
  return tFlashDebut != 0 && millis() - tFlashDebut < ALERTE_FLASH_MS * ALERTE_NB_FLASH;
}

// Changement BRUTAL : la page du polluant s'affiche tout de suite (pas de fondu), et l'écran clignote plein écran.
void declencherAlerte(uint8_t i, int niv, const char* nom, unsigned long now) {
  alertes[i].tFlash = now;
  pageCourante = PAGE_ALERTE[i];
  dernierePageAlerte = pageCourante;
  tPage = now;                  // la page reste affichée une durée complète
  aTransition = false;          // pas de fondu : le changement doit sauter aux yeux
  arreterFondu();
  if (!ecranEteint) {
    tFlashDebut = now;
    if (tFlashDebut == 0) tFlashDebut = 1;
    couleurFlash = colNiv[niv];
    nomFlash = nom;
  }
  aRedessiner = true;
  LOG("ALERTE %s : niveau %d (%s)\n", nom, niv, LABELS_NIVEAU[niv]);
}

// Appelée après chaque lecture des capteurs (chaque seconde ; le filtre médian écarte déjà un pic isolé).
// Une alerte se déclenche quand un polluant FRANCHIT son seuil, ou quand il EMPIRE pendant l'alerte.
// Anti-rebond : une valeur qui oscille autour du seuil ne refait pas clignoter l'écran plus d'une fois par minute.
// PM1 suit les seuils des PM2.5. Comme PM1 <= PM2.5, les deux passent souvent en alerte ensemble : un seul éclair
// (priorité à PM2.5 à niveau égal), mais la page PM1 entre aussi dans le tourniquet des pages en alerte.
void verifierAlertes(unsigned long now) {
  static const Mesure* const m[4] = {&mCO2, &mPM1, &mPM25, &mPM10};
  static const Echelle* const e[4] = {&ECH_CO2, &ECH_PM25, &ECH_PM25, &ECH_PM10};
  static const char* NOMS[4] = {"CO2", "PM1", "PM2.5", "PM10"};
  int choix = -1, nivChoix = -1;
  for (uint8_t i = 0; i < 4; i++) {
    EtatAlerte &a = alertes[i];
    int niv = niveauMesure(*m[i], *e[i]);
    int seuil = (i == 0) ? NIVEAU_ALERTE_CO2 : NIVEAU_ALERTE_PM;
    if (niv < seuil) { a.active = false; a.nivMax = -1; continue; }
    bool empire = a.active && niv > a.nivMax;
    bool entree = !a.active;
    a.active = true;
    if (niv > a.nivMax) a.nivMax = niv;
    bool rearme = (a.tFlash == 0) || (now - a.tFlash >= ALERTE_REARME_MS);
    // PM1 fait partie des PM2.5 : si PM2.5 est déjà en alerte à un niveau au moins égal, un éclair « PM1 » de plus
    // n'apprend rien (vu en simulation : PM1 franchissait le seuil quelques minutes après PM2.5 -> 2e éclair).
    // La page PM1 reste quand même dans le tourniquet des pages en alerte.
    if (i == 1 && alertes[2].active && alertes[2].nivMax >= niv) continue;
    if ((entree && rearme) || empire) {
      // plusieurs à la fois : le plus grave d'abord ; à égalité, PM2.5 passe devant PM1
      if (niv > nivChoix || (niv == nivChoix && choix == 1)) { choix = i; nivChoix = niv; }
    }
  }
  if (choix >= 0) declencherAlerte(choix, nivChoix, NOMS[choix], now);
}

// ---------- rendu ----------
// Dessine la page courante dans le tampon (sans l'envoyer à l'écran)
// ---------- écrans qui passent devant tout ----------
static const unsigned long CODE_BT_VISIBLE_MS = 60000UL;   // le code d'appairage reste affiché 1 min au plus

bool ecranSpecialActif() {
  if (codeAppairage != 0 && millis() - tCodeAppairage < CODE_BT_VISIBLE_MS) return true;
  return majProgression <= 100;
}

// Progression d'une mise à jour, ou code d'appairage Bluetooth (à taper sur le téléphone).
//   0..6 titre | 8 filet | pourcentage (y 11, taille 2) ou code : 6 chiffres espacés (y 12) | 24..30 consigne / barre
bool dessinerEcranSpecial() {
  // la mise à jour passe avant le code Bluetooth (elle ne dure que quelques secondes)
  if (majProgression <= 100) {
    ecrireTexte("MISE", 1, 0, 1, COL_TITRE);   // "MISE A JOUR" fait 65 px : espaces resserrés pour tenir en 64
    ecrireTexte("A", 28, 0, 1, COL_TITRE);
    ecrireTexte("JOUR", 37, 0, 1, COL_TITRE);
    display.drawFastHLine(0, 8, 64, COL_FILET);
    char pct[8];
    snprintf(pct, sizeof(pct), "%u%%", (unsigned)majProgression);
    ecrireCentre(pct, 32, 11, 2, COL_OR);
    display.fillRect(4, 27, 56, 3, COL_PISTE);
    display.fillRect(4, 27, 56 * majProgression / 100, 3, majFige() ? COL_OR : COL_TITRE);
    return true;
  }
  if (codeAppairage != 0 && millis() - tCodeAppairage < CODE_BT_VISIBLE_MS) {
    ecrireTexte("BLUETOOTH", 1, 0, 1, COL_TITRE);
    display.drawFastHLine(0, 8, 64, COL_FILET);
    char code[8];
    snprintf(code, sizeof(code), "%06lu", (unsigned long)codeAppairage);
    // 6 chiffres de 5 px, espacés de 3 px, en deux groupes de 3 (x 8..55)
    char ch[2] = {0, 0};
    for (int i = 0; i < 6; i++) {
      ch[0] = code[i];
      ecrireTexte(ch, 8 + i * 8 + (i >= 3 ? 3 : 0), 12, 1, COL_OR);
    }
    ecrireCentre("SUR LE TEL", 32, 24, 1, COL_DISCRET);   // à taper sur le téléphone
    return true;
  }
  return false;
}

void dessinerContenu() {
  display.clearDisplay();
  display.setTextWrap(false);

  if (dessinerEcranSpecial()) return;   // code Bluetooth ou mise à jour : devant tout le reste

  if (ecranWifiActif()) {   // écran de connexion Wi-Fi (démarrage, commande wifi)
    dessinerEcranConnexion();
    return;
  }

  // Éclair d'alerte : une image sur deux, tout l'écran à la couleur du niveau, "ALERTE" + polluant en noir
  if (flashEnCours()) {
    // respiration d'entrée : le fond monte doucement vers ALERTE_FOND_MAX puis redescend (3 s), texte à la couleur du niveau
    uint8_t k = (uint8_t)((ALERTE_FOND_MAX * (uint16_t)respiration((millis() - tFlashDebut) / ALERTE_FLASH_MS * ALERTE_FLASH_MS,
                                                                    ALERTE_FLASH_MS * ALERTE_NB_FLASH)) >> 8);
    display.fillScreen(atten(couleurFlash, k));
    ecrireCentre("ALERTE", 32, 3, 1, couleurFlash);
    ecrireNombreCentre(nomFlash, 32, 14, 2, couleurFlash);
    return;
  }

  switch (pageCourante) {
    case PAGE_CO2:    dessinerPageMesure(mCO2,  "CO2",   ECH_CO2,  PAGE_CO2);  break;
    case PAGE_AERER:  dessinerPageAerer(); break;
    case PAGE_PM1:    dessinerPageMesure(mPM1,  "PM1",   ECH_PM25, PAGE_PM1);  break;   // mêmes seuils que PM2.5
    case PAGE_PM25:   dessinerPageMesure(mPM25, "PM2.5", ECH_PM25, PAGE_PM25); break;
    case PAGE_PM10:   dessinerPageMesure(mPM10, "PM10",  ECH_PM10, PAGE_PM10); break;
    case PAGE_GLOBAL: dessinerPageGlobal(); break;
    case PAGE_COURBE: dessinerPageCourbe(); break;
    case PAGE_WIFI:   dessinerPageWifi(); break;
    case PAGE_ETAT:   dessinerPageEtat(); break;
    default: break;
  }
}

// Envoie le tampon dessiné à l'écran (double tampon : bascule instantanée, sans scintillement)
// Après la bascule, le prochain dessin se fait dans l'ANCIEN tampon visible : si l'écran est justement en train de
// l'envoyer (refreshTask sur un autre cœur que l'appelant), on attend la fin de cet envoi, sinon une image à moitié
// effacée passerait à l'écran (éclair). Avec refreshTask sur le cœur de loop, l'attente ne se produit jamais.
void presenter() {
#if DOUBLE_BUFFER
  uint32_t n = nbRafraichissements;
  display.showBuffer();
  if (rafraichissementEnCours) {
    unsigned long t0 = millis();
    while (nbRafraichissements == n && millis() - t0 < 10) delay(1);
  }
#endif
}

// Transition entre deux pages : fondu au noir puis retour, en jouant sur la LUMINOSITÉ de tout l'écran (aucun trait
// ni balayage de couleur). Lance le fondu vers la page courante (déjà choisie) : l'ancienne image reste affichée et
// s'éteint pendant que la nouvelle est dessinée dans le tampon caché ; refreshTask la montre au noir, puis l'allume
// (voir luminositeImage). loop() continue pendant ce temps (capteurs, console, Bluetooth).
void demarrerFondu() {
  bool court = fonduCourt || pageAvantFondu == PAGE_ETAT || pageCourante == PAGE_ETAT;
  fonduCourt = false;
  unsigned long demi = court ? FONDU_COURT_DEMI_MS : FONDU_DEMI_MS;
  if (demi == 0 || !DOUBLE_BUFFER) { arreterFondu(); dessinerContenu(); presenter(); return; }   // changement sec
  // Fondu précédent pas fini (commande, bouton) : on repart de la luminosité où il en est. Plus d'échange de tampon
  // en attente : le tampon caché est à nous le temps d'y dessiner la nouvelle page.
  portENTER_CRITICAL(&verrouFondu);
  fonduPagePrete = false;
  unsigned long now = millis(), t = now - fonduT0, d = fonduDemi;
  unsigned long dejaNoir = 0;
  if (fonduEtat == 1) dejaNoir = (d != 0 && t < d) ? demi * t / d : demi;          // déjà en train de s'éteindre
  else if (fonduEtat == 2 && d != 0 && t < d) dejaNoir = demi - demi * t / d;      // pas encore rallumée
  fonduDemi = demi;
  fonduT0 = now - dejaNoir;
  fonduEtat = 1;
  portEXIT_CRITICAL(&verrouFondu);
  allongementPage = 2 * demi;
  dessinerContenu();        // nouvelle page, dans le tampon caché (l'écran montre toujours l'ancienne)
  fonduPagePrete = true;    // refreshTask l'échange au noir
}

void afficher() {
  // Écran éteint (mode nuit) : on affiche du noir (sauf code Bluetooth / mise à jour, qu'il faut pouvoir lire).
  if (ecranEteint && !ecranSpecialActif()) {
    aTransition = false; arreterFondu();
    display.clearDisplay(); presenter(); return;
  }
  // pas de fondu sur l'écran de connexion, ni sur le code Bluetooth / la mise à jour : page fixe
  if (ecranWifiActif() || ecranSpecialActif()) { aTransition = false; arreterFondu(); }
  if (aTransition) {
    aTransition = false;
    demarrerFondu();
    return;
  }
  if (fonduEtat == 1) return;    // l'ancienne page s'éteint encore : la nouvelle attend, déjà dessinée, d'être montrée
  dessinerContenu();
  presenter();
}

// Durée d'affichage de la page courante : la page ÉTAT est courte, les autres durent INTERVALLE_PAGE_MS
// (plus le fondu qui l'a amenée, pour qu'elle reste toute cette durée en pleine lumière).
unsigned long dureePage() {
  return ((pageCourante == PAGE_ETAT) ? DUREE_ETAT_MS : INTERVALLE_PAGE_MS) + allongementPage;
}

// Hors ligne après plusieurs séries d'essais ratées : la page Wi-Fi n'apprend plus rien, elle passe rarement
// (« page wifi » la montre toujours tout de suite).
bool pageWifiEnRetrait(unsigned long now) {
  return seriesWifiRatees >= WIFI_SERIES_PAGE_RARE && tPageWifi != 0 && now - tPageWifi < WIFI_PAGE_RARE_MS;
}

// Passe à la page suivante qui est active (saute AERER, COURBE et WIFI quand elles n'ont rien à montrer)
// et prépare le fondu.
// Toutes les PERIODE_ETAT_MS passées sur les autres pages, la page ÉTAT (icônes) s'intercale, puis la rotation
// reprend là où elle s'était arrêtée.
// Pendant une alerte : une page sur deux est une page EN ALERTE (tourniquet s'il y en a plusieurs) ; entre deux,
// la rotation normale reprend là où elle s'était arrêtée, pour que les autres mesures restent visibles.
unsigned long tFinEtat = 0;     // fin du dernier passage de la page ÉTAT
void pageSuivante() {
  unsigned long now = millis();
  aTransition = true;
  aRedessiner = true;
  pageAvantFondu = pageCourante;
  allongementPage = 0;
  if (pageCourante == PAGE_ETAT) {
    tFinEtat = now;
  } else if (AFFICHER_ETAT && now - tFinEtat >= PERIODE_ETAT_MS) {
    pageCourante = PAGE_ETAT;
    return;
  }
  bool enAlerte = alerteEnCours();
  bool trouvee = false;
  if (enAlerte && !alertePage(pageCourante)) {
    for (uint8_t i = 1; i <= NB_PAGES && !trouvee; i++) {
      uint8_t p = (dernierePageAlerte + i) % NB_PAGES;
      if (alertePage(p) && pageActive(p)) { pageCourante = dernierePageAlerte = p; trouvee = true; }
    }
  }
  for (uint8_t i = 0; i < NB_PAGES && !trouvee; i++) {
    curseurRotation = (curseurRotation + 1) % NB_PAGES;
    if (curseurRotation == PAGE_WIFI && pageWifiEnRetrait(now)) continue;
    if (pageActive(curseurRotation) && !(enAlerte && alertePage(curseurRotation))) {
      pageCourante = curseurRotation;
      if (pageCourante == PAGE_WIFI) tPageWifi = now | 1UL;
      trouvee = true;
    }
  }
}

// ---------- changement de page à la demande (commande « page », câble USB, Bluetooth ou console à distance) ----------
// La page demandée s'affiche avec le fondu habituel et reste une durée complète, puis la rotation reprend à partir
// d'elle. « page fixe » arrête la rotation sur la page affichée (pas gardé en mémoire : un redémarrage la relance).
// Une alerte passe TOUJOURS devant : l'écran saute sur le polluant en cause, puis revient à la page figée quand
// l'alerte est finie.
static const char* const LIBELLES_PAGES[NB_PAGES] = {
  "CO2", "AERER", "PM1", "PM2.5", "PM10", "INDICE ATMO", "COURBE CO2", "WI-FI", "ETAT"
};
struct NomPage { const char* nom; uint8_t page; };
static const NomPage NOMS_PAGES[] = {   // MÊMES NOMS dans relais/src/index.js (NOMS_PAGES)
  {"co2", PAGE_CO2}, {"aerer", PAGE_AERER}, {"aérer", PAGE_AERER}, {"pm1", PAGE_PM1}, {"pm2.5", PAGE_PM25},
  {"pm25", PAGE_PM25}, {"pm10", PAGE_PM10}, {"atmo", PAGE_GLOBAL}, {"courbe", PAGE_COURBE}, {"wifi", PAGE_WIFI},
  {"etat", PAGE_ETAT}, {"état", PAGE_ETAT}
};
bool pageFigee = false;            // « page fixe » : plus de rotation
uint8_t pageFixe = PAGE_CO2;       // la page figée

// La page p peut-elle être affichée maintenant ? (ÉTAT : hors rotation, mais disponible à la demande)
bool pageDisponible(uint8_t p) {
  if (p == PAGE_ETAT) return AFFICHER_ETAT;
  return p < NB_PAGES && pageActive(p);
}

// Pourquoi la page p n'est pas disponible (message de la commande « page »)
const char* raisonPageIndisponible(uint8_t p) {
  switch (p) {
    case PAGE_AERER:  return "elle n'apparaît que si le CO2 dépasse 1000 ppm";
    case PAGE_COURBE: return "il faut d'abord 2 minutes de mesures";
    case PAGE_WIFI:   return WIFI_ACTIVE ? "carte connectée : le Wi-Fi est sur la page ETAT" : "Wi-Fi désactivé (WIFI_ACTIVE 0)";
    case PAGE_ETAT:   return "page ETAT désactivée (AFFICHER_ETAT 0)";
    default:          return "page indisponible";
  }
}

// Affiche la page p tout de suite (fondu habituel), pour une durée complète ; la rotation reprendra après elle.
void allerPage(uint8_t p) {
  unsigned long now = millis();
  tPage = now;
  if (p == pageCourante) return;
  aTransition = true;
  aRedessiner = true;
  pageAvantFondu = pageCourante;
  allongementPage = 0;
  if (pageCourante == PAGE_ETAT) tFinEtat = now;
  pageCourante = p;
  if (p != PAGE_ETAT) curseurRotation = p;
}

// Page disponible voisine de la page affichée dans l'ordre de la rotation (sens +1 : suivante, -1 : précédente).
// Depuis la page ÉTAT, « précédente » revient à la page montrée juste avant elle.
uint8_t pageVoisine(int sens) {
  uint8_t base = (pageCourante == PAGE_ETAT) ? curseurRotation : pageCourante;
  if (pageCourante == PAGE_ETAT && sens < 0 && pageActive(base)) return base;
  for (int i = 1; i <= NB_PAGES; i++) {
    uint8_t p = (uint8_t)((base + NB_PAGES + sens * i) % NB_PAGES);
    if (pageActive(p)) return p;
  }
  return pageCourante;
}

// Appelée à chaque tour de loop() : maintient la page figée (sauf pendant une alerte, qui passe devant).
void maintenirPageFigee(unsigned long now) {
  if (!pageFigee || alerteEnCours()) return;
  if (!pageDisponible(pageFixe)) {
    pageFigee = false;
    Console.printf("Écran : page %s plus disponible (%s), rotation reprise.\n", LIBELLES_PAGES[pageFixe],
                   raisonPageIndisponible(pageFixe));
    return;
  }
  if (pageCourante != pageFixe) allerPage(pageFixe);   // retour après une alerte
  tPage = now;                                          // la rotation ne repart pas
}

// État de l'écran pour la commande « page » et « status »
void afficherPage() {
  Console.printf("Écran : page %s | %s\n", LIBELLES_PAGES[pageCourante],
                 pageFigee ? "figée ('page auto' : reprendre la rotation)" : "rotation automatique");
}

// Aide de la commande « page » (aussi « aide page », et toute commande « page ... » mal tapée, d'où qu'elle vienne).
void aidePage() {
  static const char* const AIDE_PAGE[] = {
    "Écran, commande page :",
    "  page                  page affichée, et si la rotation est figée",
    "  page suivante | page + , page precedente | page -   dans l'ordre de la rotation",
    "  page <nom>            co2  aerer  pm1  pm2.5  pm10  atmo  courbe  wifi  etat",
    "                        (aerer : CO2 élevé seulement ; courbe : après 2 min ; wifi : hors ligne seulement)",
    "  page fixe | page auto fige la page affichée / reprend la rotation (les alertes passent quand même)",
  };
  for (const char* ligne : AIDE_PAGE) Console.println(ligne);
}

// Reconnaît une commande « page » ; l'exécute si executer. Faux = pas une commande de page valide (sert aussi à la
// liste blanche du Bluetooth et de la console à distance : seules les formes exactes ci-dessous passent).
//   page                              page affichée
//   page suivante | page +            page suivante de la rotation
//   page precedente | page -          page précédente
//   page <nom>                        co2, aerer, pm1, pm2.5 (ou pm25), pm10, atmo, courbe, wifi, etat
//   page fixe | page auto             fige la page affichée / reprend la rotation
static void normaliserCommande(String &bas);
bool commandePage(const String &commande, bool executer) {
  String bas = commande;
  normaliserCommande(bas);
  if (bas == "page") { if (executer) afficherPage(); return true; }
  if (!bas.startsWith("page ")) return false;
  String quoi = bas.substring(5);
  int cible = -1;
  if (quoi == "suivante" || quoi == "+") {
    if (!executer) return true;
    cible = pageVoisine(+1);
  } else if (quoi == "precedente" || quoi == "précédente" || quoi == "-") {
    if (!executer) return true;
    cible = pageVoisine(-1);
  } else if (quoi == "fixe") {
    if (!executer) return true;
    pageFigee = true;
    pageFixe = pageCourante;
    tPage = millis();
    Console.printf("Écran : page %s figée (les alertes passent quand même ; 'page auto' : reprendre la rotation).\n",
                   LIBELLES_PAGES[pageFixe]);
    return true;
  } else if (quoi == "auto") {
    if (!executer) return true;
    bool etait = pageFigee;
    pageFigee = false;
    tPage = millis();
    Console.println(etait ? "Écran : rotation automatique reprise." : "Écran : déjà en rotation automatique.");
    return true;
  } else {
    for (const NomPage &n : NOMS_PAGES) if (quoi == n.nom) cible = n.page;
    if (cible < 0) return false;
    if (!executer) return true;
    if (!pageDisponible((uint8_t)cible)) {
      Console.printf("Écran : page %s indisponible pour l'instant (%s).\n", LIBELLES_PAGES[cible],
                     raisonPageIndisponible((uint8_t)cible));
      return true;
    }
  }
  allerPage((uint8_t)cible);
  if (pageFigee) pageFixe = (uint8_t)cible;   // page figée : la nouvelle page reste figée
  const char* note = ecranEteint ? " (écran éteint pour la nuit)"
                   : (ecranWifiActif() || ecranSpecialActif()) ? " (après l'écran en cours)"
                   : (alerteEnCours() && !pageFigee) ? " (alerte en cours : elle revient ensuite une page sur deux)" : "";
  Console.printf("Écran : page %s%s%s\n", LIBELLES_PAGES[pageCourante], pageFigee ? ", figée" : "", note);
  return true;
}

// ---------- animations ----------
// La page courante affiche-t-elle cette mesure ? (pour ne redessiner que si ce qui bouge est visible)
bool mesureVisible(const Mesure &m) {
  if (pageCourante == PAGE_CO2)  return &m == &mCO2;
  if (pageCourante == PAGE_PM1)  return &m == &mPM1;
  if (pageCourante == PAGE_PM25) return &m == &mPM25;
  if (pageCourante == PAGE_PM10) return &m == &mPM10;
  return false;
}

// L'écran de connexion ou la page Wi-Fi bougent-ils ? (logo animé, nom de réseau qui défile)
bool ecranWifiAnime() {
  if (ecranWifiActif()) return true;
  if (pageCourante != PAGE_WIFI) return false;
#if WIFI_ACTIVE
  if (nbReseaux == 0) return true;
  if (wifiEnConnexion() && reseauCourant >= 0) return texteDefile(reseaux[reseauCourant].ssid.c_str());
#endif
  return false;
}

// Une animation change d'image quand ph (= now / sa période) n'est plus celui retenu dans phase : vrai, et on
// retient le nouveau.
static bool nouvelleImage(uint32_t &phase, uint32_t ph) {
  if (ph == phase) return false;
  phase = ph;
  return true;
}

// Appelée à chaque tour de loop() : une image d'animation toutes les 40 ms au plus, et on ne
// redessine l'écran que si quelque chose a réellement bougé sur la page affichée.
void animer(unsigned long now) {
  if (ecranEteint) return;
  if (now - tAnim < ANIM_PAS_MS) return;
  tAnim = now;
  bool maj = false;
  bool pageVisible = !ecranWifiActif();
  static uint32_t phaseWifi = 0, phasePulse = 0, phaseAerer = 0, phaseEtat = 0;

  // écran de connexion / page Wi-Fi : logo animé, texte défilant, secondes (une image toutes les 60 ms)
  if (ecranWifiAnime() && nouvelleImage(phaseWifi, now / 60UL)) maj = true;

  // éclair d'alerte : une image toutes les ALERTE_FLASH_MS, puis retour à la page normale
  if (tFlashDebut != 0) {
    static uint32_t imgFlash = 0xFFFFFFFF;
    if (flashEnCours()) {
      uint32_t img = (uint32_t)((now - tFlashDebut) / ALERTE_FLASH_MS);
      if (img != imgFlash) { imgFlash = img; maj = true; }
    } else {
      tFlashDebut = 0;
      imgFlash = 0xFFFFFFFF;
      maj = true;
    }
  }

  // page PM en alerte : la valeur pulse (même sans ANIMATIONS : c'est une alerte)
  if (pageVisible && pageCourante != PAGE_AERER && alertePage(pageCourante) &&
      nouvelleImage(phasePulse, now / ALERTE_PULSE_MS)) maj = true;

  // page AERER : rubans qui défilent (120 ms) et "AERER" qui pulse (0,6 s), même sans ANIMATIONS : c'est une alerte
  if (pageVisible && pageCourante == PAGE_AERER && nouvelleImage(phaseAerer, now / 120UL)) {
    phaseRuban = (uint16_t)(phaseRuban + 1);
    maj = true;
  }

  // page ÉTAT : l'heure (redessinée à chaque seconde, au cas où la minute change pendant les 3 s)
  if (pageVisible && pageCourante == PAGE_ETAT && nouvelleImage(phaseEtat, now / 1000UL)) maj = true;

#if ANIMATIONS
  // chiffres qui glissent en douceur vers la nouvelle valeur
  static Mesure* const tab[4] = {&mCO2, &mPM1, &mPM25, &mPM10};
  for (uint8_t i = 0; i < 4; i++) {
    Mesure &m = *tab[i];
    if (m.etat != CAPTEUR_OK) continue;
    float cible = valeurCorrigee(m);   // le chiffre affiché glisse vers la valeur corrigée (calibrage)
    if (!m.affInit) {
      m.aff = cible;
      m.affInit = true;
      if (pageVisible && mesureVisible(m)) maj = true;
      continue;
    }
    float d = cible - m.aff;
    if (d == 0.0f) continue;
    if (fabsf(d) < 0.05f) m.aff = cible;
    else                  m.aff += d * 0.3f;
    if (pageVisible && mesureVisible(m)) maj = true;
  }

  // clignement des yeux (pages de mesure et page ATMO : elles ont un visage)
  bool cl = yeuxFermes();
  if (cl != etatCligne) {
    etatCligne = cl;
    if (pageVisible && (pageCourante == PAGE_GLOBAL || mesureVisible(mCO2) || mesureVisible(mPM1) ||
                        mesureVisible(mPM25) || mesureVisible(mPM10))) maj = true;
  }

  // page courbe : le sommet de la barre en cours clignote (500 ms)
  if (pageCourante == PAGE_COURBE) {
    uint8_t p = (uint8_t)((now / 500UL) % 2UL);
    if (p != phasePoint) { phasePoint = p; maj = true; }
  }
#endif

  // préchauffage du CO2 : le compte à rebours change chaque seconde
  if (pageVisible && pageCourante == PAGE_CO2 && mCO2.etat == CAPTEUR_CHAUFFE &&
      nouvelleImage(phaseChauffe, now / 1000UL)) maj = true;

  if (maj) aRedessiner = true;
}

// ---------- écran d'accueil : logo "LA BONNE M'AIR" ----------
// La "Bonne Mère" (Notre-Dame-de-la-Garde) stylisée en pixel art, à gauche (x 0..14, toute la hauteur) :
// statue dorée au sommet du clocher, pierre rayée gris-bleu / vert comme les façades de la basilique, colline.
// À droite : "LA BONNE" (y 1..7), "M'AIR" en grand (y 10..23, "AIR" en vert = air sain),
// et la barre des 6 niveaux de qualité de l'air (y 27..29), aux couleurs des niveaux.
//   G statue (or) | S pierre | V bande verte | H colline | h colline sombre | . rien (noir)
static const char* LOGO_BASILIQUE[32] = {
  ".......G.......",  //  0  tête de la statue
  "......GGG......",  //  1
  ".....GGGG......",  //  2  l'enfant dans les bras
  "......GGG......",  //  3
  "......GGG......",  //  4
  ".....GGGGG.....",  //  5  robe
  "......SSS......",  //  6  socle
  ".....SSSSS.....",  //  7
  ".....S.S.S.....",  //  8  petites baies
  ".....S.S.S.....",  //  9
  ".....SSSSS.....",  // 10
  "....SSSSSSS....",  // 11  corniche du clocher
  "....SVVVVVS....",  // 12
  "....S..S..S....",  // 13  grandes baies du clocher
  "....S..S..S....",  // 14
  "....S..S..S....",  // 15
  "....SSSSSSS....",  // 16
  "....SVVVVVS....",  // 17  pierre rayée
  "....SSSSSSS....",  // 18
  "....SVVVVVS....",  // 19
  "..SSSSSSSSSSS..",  // 20  toit de la basilique
  "..SVVVVVVVVVS..",  // 21
  "..SS.SSSSS.SS..",  // 22  fenêtres
  "..SV.VVVVV.VS..",  // 23
  "..SSSSSSSSSSS..",  // 24
  ".SSSSSSSSSSSSS.",  // 25  terrasse
  ".HHHHHHHHHHHHH.",  // 26  colline
  "HHHHHHHHHHHHHHH",  // 27
  "hhhhhhhhhhhhhhh",  // 28
  "hhhhhhhhhhhhhhh",  // 29
  "hhhhhhhhhhhhhhh",  // 30
  "hhhhhhhhhhhhhhh",  // 31
};

// Dessine le logo dans le tampon, partiellement selon l'étape de l'animation :
//   rangs   : nombre de rangées de la basilique visibles, en partant du bas (0..32)
//   lettres : "LA BONNE" puis "M'AIR" écrits lettre à lettre (0..13)
//   niveaux : segments de la barre allumés (0..NB_NIVEAUX)
//   eclat   : petit scintillement à côté de la statue
void dessinerLogo(int rangs, int lettres, int niveaux, bool eclat) {
  static const uint16_t C_OR = rgb565(255, 170, 0), C_PIERRE = rgb565(90, 150, 175), C_VERT = rgb565(0, 150, 90);
  static const uint16_t C_COLLINE = rgb565(0, 140, 40), C_COLLINE_SOMBRE = rgb565(0, 70, 20);
  static const uint16_t COULEURS[5] = {C_OR, C_PIERRE, C_VERT, C_COLLINE, C_COLLINE_SOMBRE};   // G S V H h
  display.clearDisplay();
  display.setTextWrap(false);

  // basilique, révélée du bas vers le haut
  dessinerMotif(LOGO_BASILIQUE + (32 - rangs), 15, rangs, 0, 32 - rangs, "GSVHh", COULEURS);
  if (eclat) {                                           // étoile à 4 branches à droite de la statue
    uint16_t ce = rgb565(255, 240, 120);
    display.drawPixel(11, 1, ce);
    display.drawPixel(10, 1, C_OR); display.drawPixel(12, 1, C_OR);
    display.drawPixel(11, 0, C_OR); display.drawPixel(11, 2, C_OR);
  }

  // "LA BONNE" (8 caractères, x 16..62)
  char ligne1[9];
  int n1 = constrain(lettres, 0, 8);
  memcpy(ligne1, "LA BONNE", n1);
  ligne1[n1] = '\0';
  ecrireTexte(ligne1, 16, 1, 1, COL_TITRE);

  // "M'AIR" en taille 2, espacé à la main pour tenir dans x 16..63 (5 caractères normaux feraient 58 px)
  int n2 = lettres - 8;
  if (n2 >= 1) ecrireTexte("M", 16, 10, 2, COL_TITRE);             // x 16..25
  if (n2 >= 2) {                                                   // apostrophe : x 27..28, y 10..13
    display.fillRect(27, 10, 2, 3, COL_TITRE);
    display.drawPixel(27, 13, COL_TITRE);
  }
  if (n2 >= 3) ecrireTexte("A", 30, 10, 2, colNiv[0]);             // x 30..39
  if (n2 >= 4) ecrireTexte("I", 42, 10, 2, colNiv[0]);             // x 44..49 (glyphe étroit)
  if (n2 >= 5) ecrireTexte("R", 54, 10, 2, colNiv[0]);             // x 54..63

  // barre des niveaux (x 16..63, y 27..29)
  for (int i = 0; i < NB_NIVEAUX; i++) {
    int xs = 16 + (i * 49) / NB_NIVEAUX;
    int xe = 16 + ((i + 1) * 49) / NB_NIVEAUX - 2;
    display.fillRect(xs, 27, xe - xs + 1, 3, (i < niveaux) ? colNiv[i] : colFond[i]);
  }
}

// Animation de démarrage (~7 s) : la basilique monte, le nom s'écrit, la barre se remplit, la statue scintille, puis
// le logo complet reste affiché 2,5 s pour qu'on ait le temps de le regarder (avant : ~2,7 s en tout, 0,5 s à la fin).
static const uint16_t SPLASH_MONTEE_MS = 50, SPLASH_LETTRE_MS = 90, SPLASH_LETTRE_FIN_MS = 150, SPLASH_NIVEAU_MS = 180,
                      SPLASH_SCINTILLE_MS = 200, SPLASH_FIN_MS = 2500;
// Le Wi-Fi est lancé AVANT l'animation (setup) : pendant ses ~7 s, la connexion avance (gererWiFi ne bloque jamais).
// Avant, elle ne commençait qu'après : chaque démarrage, mise à jour comprise, rejoignait le relais 7 s plus tard.
static void attendreSplash(unsigned long ms) {
  const unsigned long t0 = millis();
  do { gererWiFi(millis()); delay(10); } while (millis() - t0 < ms);
}
void afficherSplash() {
  for (int r = 2; r <= 32; r += 2) { dessinerLogo(r, 0, 0, false); presenter(); attendreSplash(SPLASH_MONTEE_MS); }
  for (int l = 1; l <= 13; l++)    { dessinerLogo(32, l, 0, false); presenter(); attendreSplash(l <= 8 ? SPLASH_LETTRE_MS : SPLASH_LETTRE_FIN_MS); }
  for (int n = 1; n <= NB_NIVEAUX; n++) { dessinerLogo(32, 13, n, false); presenter(); attendreSplash(SPLASH_NIVEAU_MS); }
  for (int k = 0; k < 6; k++)      { dessinerLogo(32, 13, NB_NIVEAUX, k % 2 == 0); presenter(); attendreSplash(SPLASH_SCINTILLE_MS); }
  dessinerLogo(32, 13, NB_NIVEAUX, false); presenter();   // logo complet, au repos (sans éclat)
  attendreSplash(SPLASH_FIN_MS);
}

// Choisit la luminosité : niveau de jour ou de nuit (« lum »), bridée sur batterie ; peut aussi éteindre l'écran
// (ECRAN_ETEINT_NUIT). Appelée toutes les 10 s : la nuit commence au plus 10 s après l'heure, ou après la 1re heure
// reçue par Internet (avant, jusqu'à 1 min plus tard).
void majLuminosite() {
  bool nuit = estNuit();
  static int8_t nuitAvant = -1;   // pour annoncer le passage jour / nuit (une ligne au journal)
  if ((int8_t)nuit != nuitAvant) {
    if (nuitAvant >= 0 || nuit)
      Console.printf("Mode nuit : %s (luminosité %u/10)\n", nuit ? "activé" : "terminé", nuit ? niveauNuit : niveauJour);
    nuitAvant = nuit;
  }
  uint8_t lum = NIVEAUX_LUMI[(nuit ? niveauNuit : niveauJour) - 1];
  if (!estSurSecteur && lum > LUMINOSITE_BATTERIE) lum = LUMINOSITE_BATTERIE;  // économie sur batterie
  bool eteint = (ECRAN_ETEINT_NUIT && nuit);
  if (eteint != ecranEteint) { ecranEteint = eteint; aRedessiner = true; }
  luminositeCourante = lum;
  reglerLuminositeEcran(lum);   // un fondu en cours part de cette luminosité (refreshTask)
}

// =====================================================================
// ALIMENTATION SECTEUR, BOUTON, BUZZER
// =====================================================================
void surveillerSecteur(unsigned long now) {
  if (!DETECTION_SECTEUR_ACTIVE) return;

  // Lit la broche du pont diviseur : 1 = le secteur alimente la carte, 0 = elle est sur batterie.
  bool lecture = digitalRead(PIN_SECTEUR);
  // Anti-rebond : un changement n'est validé que s'il dure au moins 500 ms (évite les fausses alertes).
  if (lecture != etatCandidat) { etatCandidat = lecture; tChangementSecteur = now; }
  if (etatCandidat != estSurSecteur && now - tChangementSecteur >= ANTIREBOND_SECTEUR_MS) {
    estSurSecteur = etatCandidat;
    Console.println(estSurSecteur ? "RETOUR DU COURANT" : "COUPURE DE COURANT : passage sur batterie");
    majLuminosite();
    aRedessiner = true;
  }
}

#if PIN_BOUTON >= 0
bool boutonAppuye = false;
unsigned long tAppui = 0;
// Bouton optionnel : appui court = page suivante, appui long (>= 1,5 s) = mesure envoyée tout de suite.
void surveillerBouton(unsigned long now) {
  bool appuye = (digitalRead(PIN_BOUTON) == LOW);
  if (appuye && !boutonAppuye) {
    boutonAppuye = true;
    tAppui = now;
  } else if (!appuye && boutonAppuye) {
    boutonAppuye = false;
    unsigned long duree = now - tAppui;
    if (duree >= 1500) {  // appui long : on enregistre la mesure tout de suite
      Console.println("Bouton (appui long) : mesure immédiate.");
      tPeriode = now;
      finaliserPeriode();
    } else if (duree >= 50) {  // appui court : page suivante
      tPage = now;
      pageSuivante();
    }
  }
}
#endif

#if PIN_BUZZER >= 0
// Buzzer optionnel : un bip si le CO2 dépasse le seuil d'alarme, au plus toutes les 5 min, jamais la nuit.
void gererBuzzer(unsigned long now) {
  if (mCO2.etat != CAPTEUR_OK || valeurCorrigee(mCO2) <= SEUIL_ALARME_PPM) return;
  if (estNuit()) return;  // pas de bip la nuit
  if (tDernierBip != 0 && now - tDernierBip < BUZZER_PAUSE_MS) return;
  tDernierBip = now;
  digitalWrite(PIN_BUZZER, HIGH);
  delay(200);
  digitalWrite(PIN_BUZZER, LOW);
}
#endif

// =====================================================================
// COMMANDES SÉRIE (moniteur série)
// =====================================================================
// ---------- Écran : luminosité et mode nuit (« lum », « nuit ») ----------
// Câble USB et Bluetooth (téléphone appairé, donc à côté de la carte) ; jamais par la console du relais (Wi-Fi).
static bool lireEntier(const String &s, int mini, int maxi, int &v) {
  if (s.length() == 0 || s.length() > 2) return false;
  for (size_t i = 0; i < s.length(); i++) if (!isDigit(s[i])) return false;
  v = s.toInt();
  return v >= mini && v <= maxi;
}

void afficherLuminosite() {
  Console.printf("luminosité : jour %u/10 | nuit %u/10 | en ce moment : %s, %u/255\n", niveauJour, niveauNuit,
                 !heureValide() ? "jour (heure pas encore reçue)" : estNuit() ? "nuit" : "jour",
                 (unsigned)luminositeCourante);
  if (heureNuitDebut == heureNuitFin) Console.println("mode nuit : jamais ('nuit 22 7' pour le remettre)");
  else Console.printf("mode nuit : de %u h à %u h%s\n", heureNuitDebut, heureNuitFin, ECRAN_ETEINT_NUIT ? ", écran éteint" : "");
}

// Commande en minuscules, sans espace au début ni à la fin, espaces répétés réduits à un seul.
static void normaliserCommande(String &bas) {
  bas.toLowerCase();
  bas.trim();
  int i;
  while ((i = bas.indexOf("  ")) >= 0) bas.remove(i, 1);
}

// Reconnaît une commande d'écran ; l'exécute si executer. Faux = pas une commande d'écran valide (sert aussi à la
// liste blanche du Bluetooth : seules les formes exactes ci-dessous passent).
//   lum                      état
//   lum + | lum -            un niveau de plus / de moins pour la période en cours (jour ou nuit)
//   lum jour|nuit +|-|1..10  règle l'autre période, ou un niveau précis
//   lum defaut               jour 10, nuit 2
//   nuit | nuit <début> <fin> | nuit off   plage de nuit (heures 0..23)
bool commandeEcran(const String &commande, bool executer) {
  String bas = commande;
  normaliserCommande(bas);
  int sp = bas.indexOf(' ');
  String mot = (sp < 0) ? bas : bas.substring(0, sp);
  String reste = (sp < 0) ? String("") : bas.substring(sp + 1);
  bool lum = (mot == "lum");
  if (!lum && mot != "nuit") return false;
  if (reste.length() == 0) { if (executer) afficherLuminosite(); return true; }   // « lum » ou « nuit » seul : état

  if (lum) {
    if (reste == "defaut" || reste == "défaut") {
      if (!executer) return true;
      niveauJour = NIVEAU_JOUR_DEFAUT; niveauNuit = NIVEAU_NUIT_DEFAUT;
      prefs.putUChar("lum_j", niveauJour); prefs.putUChar("lum_n", niveauNuit);
      majLuminosite();
      afficherLuminosite();
      return true;
    }
    int cible = -1;                                   // -1 : période en cours | 0 : jour | 1 : nuit
    if (reste.startsWith("jour ")) { cible = 0; reste = reste.substring(5); }
    else if (reste.startsWith("nuit ")) { cible = 1; reste = reste.substring(5); }
    int pas = 0, n = 0;
    if (reste == "+") pas = 1;
    else if (reste == "-") pas = -1;
    else if (!lireEntier(reste, 1, 10, n)) return false;
    if (!executer) return true;
    if (cible < 0) cible = estNuit() ? 1 : 0;
    uint8_t &niv = cible ? niveauNuit : niveauJour;
    int nouveau = pas ? constrain((int)niv + pas, 1, 10) : n;
    const char* periode = cible ? "de nuit" : "de jour";
    if (pas && nouveau == niv) {
      Console.printf("Luminosité %s : déjà au %s (%u/10).\n", periode, pas > 0 ? "maximum" : "minimum", niv);
      return true;
    }
    if (nouveau != niv) { niv = (uint8_t)nouveau; prefs.putUChar(cible ? "lum_n" : "lum_j", niv); }
    majLuminosite();
    bool visible = (cible == 1) == estNuit();
    Console.printf("Luminosité %s : %u/10%s\n", periode, niv, visible ? "" : " (appliquée à la prochaine période)");
    return true;
  }

  // nuit
  int a = 0, b = 0;
  if (reste != "off") {
    int s2 = reste.indexOf(' ');
    if (s2 < 0 || !lireEntier(reste.substring(0, s2), 0, 23, a) || !lireEntier(reste.substring(s2 + 1), 0, 23, b))
      return false;
  }
  if (!executer) return true;
  heureNuitDebut = (uint8_t)a; heureNuitFin = (uint8_t)b;
  prefs.putUChar("nuit_d", heureNuitDebut); prefs.putUChar("nuit_f", heureNuitFin);
  majLuminosite();
  afficherLuminosite();
  return true;
}

// Aide du réglage de l'écran (lum, nuit) : « aide ecran », et toute commande lum / nuit mal tapée.
void aideEcran(uint8_t source) {
  static const char* const AIDE_ECRAN[] = {
    "Écran, luminosité et mode nuit :",
    "  lum                   luminosité de jour et de nuit (niveaux 1 à 10), et celle du moment",
    "  lum + | lum -         un niveau de plus / de moins pour la période en cours (jour ou nuit)",
    "  lum jour <1..10>      niveau de jour (lum jour + | lum jour - : un de plus / de moins) ; pareil : lum nuit ...",
    "  lum defaut            jour 10/10, nuit 2/10",
    "  nuit                  heures du mode nuit ; nuit <début> <fin> : ex. nuit 22 7 ; nuit off : jamais",
  };
  for (const char* ligne : AIDE_ECRAN) Console.println(ligne);
  if (source == SOURCE_RELAIS) Console.println("  (lum et nuit : câble USB ou Bluetooth seulement, pas depuis la console à distance)");
}

// Aide Wi-Fi : « aide wifi », et toute commande wifi refusée à distance.
void aideWifi(uint8_t source) {
  if (source != SOURCE_USB) {
    Console.println("Wi-Fi à distance : wifi scan (réseaux visibles, * = connu) | wifi connect (relance la connexion)");
    Console.println("  Ajouter, supprimer, lister les réseaux en mémoire : câble USB seulement ('aide wifi' au câble).");
    return;
  }
  static const char* const AIDE_WIFI[] = {
    "Wi-Fi (câble USB) :",
    "  wifi list             réseaux Wi-Fi en mémoire (5 au maximum)",
    "  wifi add <nom> [mdp]  ajoute / modifie un Wi-Fi classique (sans mdp = réseau ouvert)",
    "  wifi ent <nom> <identifiant> <mdp>   ajoute un WPA2 Entreprise (ex. eduroam)",
    "  wifi ent test         eduroam refusé : le certificat est-il en cause ? (un essai sans le vérifier)",
    "                        nom avec espaces : entre guillemets, ex. wifi add \"Box de Paul\" mdp",
    "  wifi del <n|nom>      supprime UN réseau : son numéro ('wifi list') ou son nom",
    "  wifi scan             liste les réseaux visibles (* = connu) ; aussi à distance",
    "  wifi connect          relance la connexion tout de suite ; aussi à distance",
  };
  for (const char* ligne : AIDE_WIFI) Console.println(ligne);
}

// Aide de la mise à jour : « aide maj », et toute commande maj mal tapée.
void aideMaj(uint8_t source) {
  Console.println("Mise à jour : maj (cherche la dernière version publiée) | maj installer (la télécharge et l'installe)");
  Console.println("  maj retour : reprend le programme de l'autre emplacement (la version d'avant), puis redémarre");
  Console.println(source == SOURCE_USB ? "  maj oublier : réautorise une version qui a échoué sur la carte"
                                       : "  maj oublier : câble USB seulement");
}

// Aide Bluetooth (câble USB seulement) : « aide bt ».
void aideBluetooth() {
  static const char* const AIDE_BT[] = {
    "Bluetooth (câble USB seulement) :",
    "  bt appairer           autorise un nouveau téléphone Bluetooth pendant 2 min",
    "  bt demarrage on|off   autorise aussi un nouveau téléphone 2 min après la mise sous tension",
    "  bt liste              téléphones Bluetooth appairés",
    "  bt oublier [n]        oublie le téléphone n ('bt liste'), ou tous sans numéro",
  };
  for (const char* ligne : AIDE_BT) Console.println(ligne);
}

// Aide d'un sujet (« aide page », « aide ecran »...) ; faux si le sujet est inconnu.
bool aideSujet(const String &sujet, uint8_t source) {
  if (sujet == "page" || sujet == "pages") { aidePage(); return true; }
  if (sujet == "ecran" || sujet == "écran" || sujet == "lum" || sujet == "nuit") { aideEcran(source); return true; }
  if (sujet == "wifi") { aideWifi(source); return true; }
  if (sujet == "maj") { aideMaj(source); return true; }
  if (sujet == "bt" || sujet == "bluetooth") { aideBluetooth(); return true; }
  return false;
}

// Aide de la console à distance et du Bluetooth : seulement ce qui y est possible (court : elle s'affiche aussi à
// chaque commande inconnue).
void afficherAideDistante(uint8_t source) {
  bool bt = (source == SOURCE_BLUETOOTH);
  Console.printf("Commandes possibles %s ('aide page', 'aide ecran', 'aide wifi', 'aide maj' : le détail) :\n",
                 bt ? "par Bluetooth" : "depuis la console à distance");
  Console.println("  Écran    page | page suivante | page precedente (ou + / -) | page fixe | page auto");
  Console.println("           page co2 | aerer | pm1 | pm2.5 | pm10 | atmo | courbe | wifi | etat");
  if (bt) Console.println("           lum | lum + | lum - | lum jour|nuit <1..10> | lum defaut | nuit <début> <fin> | nuit off");
  if (bt) Console.println("  Heure    heure | heure jj/mm/aaaa hh:mm (heure de France) | heure <secondes UTC>   (sans Internet)");
  Console.println("  Carte    status | verbose on | verbose off | reboot | plantages | plantages effacer");
  Console.println("           plantages detail | plantages reseau | plantages journal | diag lwip   (diagnostic des plantages)");
  Console.println("  Calibrage (station de référence)   correction | correction on | correction off");
  Console.println("  Mémoire  bt off | bt on   (Bluetooth coupé / rallumé au prochain démarrage, puis reboot)");
  Console.println("  Réseau   wifi scan | wifi connect | diag relais | diag tls");
  Console.println("  Mise à jour   maj | maj installer");
  Console.printf("Câble USB seulement : ajout / suppression de Wi-Fi, clé, relais, jeton, Bluetooth, effacements%s.\n",
                 bt ? "" : " ; lum, nuit et heure : câble USB ou Bluetooth");
}

// Commande « aide » (ou « help ») : complète au câble USB, réduite à ce qui est possible par Bluetooth ou à distance.
void afficherAide(uint8_t source) {
  if (source != SOURCE_USB) { afficherAideDistante(source); return; }
  static const char* const AIDE[] = {
    "Commandes (câble USB : toutes) | 'aide page', 'aide ecran', 'aide wifi', 'aide maj', 'aide bt' : le détail",
    " Écran",
    "  page                  page affichée ; page suivante | page precedente (ou page + / page -)",
    "  page <nom>            co2 aerer pm1 pm2.5 pm10 atmo courbe wifi etat ; page fixe | page auto",
    "  lum                   luminosité : lum + | lum - | lum jour|nuit <1..10> | lum defaut",
    "  nuit <début> <fin>    heures du mode nuit, ex. nuit 22 7 (nuit off : jamais)",
    " Carte",
    "  status                état de la carte (réseau, file d'attente, clé...)",
    "  verbose on|off        active / coupe l'affichage automatique des mesures",
    "  reboot                redémarre la carte",
    "  heure [jj/mm/aaaa hh:mm]   heure de la carte ; la règle (heure de France) si elle n'en a pas (sans Internet)",
    "  plantages             historique des plantages + résumé détaillé du dernier (tâche, registres, réseau)",
    "  plantages detail      dernier plantage : registres, pile, appels de chaque tâche, interface réseau, core dump",
    "  plantages reseau      dernier plantage : envoi UDP et résolution DNS en cours, appels lwIP hors tiT, derniers événements",
    "  plantages journal     dernier plantage : journal réseau d'avant (Wi-Fi, coupures, DHCP, DNS, UDP, à la ms)",
    "  plantages effacer     efface l'historique et le détail (câble USB / Bluetooth)",
    "  diag lwip             journal réseau du démarrage en cours, envois UDP / DNS, appels lwIP hors de la tâche tiT",
    "  correction [on|off]   calibrage de l'écran (station de référence, reçu par le relais) : état | active | coupe",
    "  bt off | bt on        Bluetooth coupé (mémoire rendue) / rallumé, au prochain démarrage ; aussi à distance",
    " Réseau",
    "  wifi list | wifi scan | wifi connect   réseaux en mémoire | visibles | relance la connexion",
    "  wifi add <nom> [mdp] | wifi ent <nom> <identifiant> <mdp> | wifi del <n|nom>   ('aide wifi')",
    "  set cle <clé>         clé du groupe AirCarto (32 caractères)",
    "  set relais <url>      adresse du relais Cloudflare (https://...workers.dev)",
    "  set jeton <jeton>     jeton secret de la carte auprès du relais (16 caractères au moins)",
    "  diag relais           (ou diag) rapport complet de la liaison avec le relais : cause des échecs, connexion gardée, mémoire, plantages, dernière mise à jour",
    "  envoi pause <min>     suspend l'envoi 1 à 30 min (mesures gardées en flash) ; envoi reprise : relance",
    "  diag tls              teste les connexions HTTPS (AirCarto, relais) et affiche la raison d'un échec",
    " Mise à jour",
    "  maj | maj installer   cherche | installe la dernière version publiée ; maj oublier : réautorise une version refusée",
    " Bluetooth",
    "  bt appairer | bt liste | bt oublier [n] | bt demarrage on|off   ('aide bt')",
    " Effacements",
    "  vider_file            supprime les mesures stockées en attente",
    "  pertes raz            remet à zéro les pertes cumulées (status)",
    "  oublier               efface réseaux Wi-Fi, identifiants, clé, jeton du relais et téléphones",
    "Saisie : Retour arrière = efface 1 caractère | Ctrl+U = efface toute la ligne",
    "Par Bluetooth et depuis la console à distance, 'aide' ne montre que ce qui y est possible.",
  };
  for (const char* ligne : AIDE) Console.println(ligne);
}

// Commande réservée au câble USB (elle existe, mais pas à distance) : réglages du Wi-Fi, clé, relais, jeton,
// Bluetooth, calibrage, effacements. (Wi-Fi : seuls « wifi scan » et « wifi connect » passent à distance.)
static bool commandeUsbSeule(const String &bas, const String &mot) {
  return mot == "set" || mot == "bt" || bas == "oublier" || bas == "vider_file" || bas == "pertes raz" ||
         bas == "maj oublier" || bas == "wifi" || bas == "wifi list" || bas.startsWith("wifi add") ||
         bas.startsWith("wifi ent") || bas.startsWith("wifi del");
}

// Commande à distance (Bluetooth, relais) refusée : on dit pourquoi, puis on montre l'aide qui va avec (jamais un simple
// « interdit ») : une commande à moitié fausse (« page 1 ») mène à l'aide de sa commande, une inconnue à l'aide de cette
// source. On ne recopie que le premier mot d'une commande qui pourrait contenir un mot de passe (wifi, set...).
static void expliquerRefus(const String &bas, uint8_t source) {
  const char* origine = (source == SOURCE_BLUETOOTH) ? "Bluetooth" : "console à distance";
  int sp = bas.indexOf(' ');
  String mot = (sp < 0) ? bas : bas.substring(0, sp);
  bool sansSecret = mot.startsWith("page") || mot.startsWith("lum") || mot == "nuit" || mot == "verbose" || mot == "maj" ||
                    mot == "aide" || mot == "help" || mot == "status" || mot == "reboot" || mot == "diag" || mot == "plantages" ||
                    mot == "correction" || mot == "heure";
  String montre = sansSecret ? bas.substring(0, 40) : ((sp < 0) ? bas.substring(0, 20) : mot.substring(0, 20) + " ...");
  if (mot.startsWith("page")) {   // aussi « page1 », « pages »
    Console.printf("> %s : forme inconnue (%s). Voici les formes possibles :\n", montre.c_str(), origine);
    aidePage();
    return;
  }
  if (mot.startsWith("lum") || mot == "nuit") {
    if (source == SOURCE_RELAIS) Console.printf("> %s : réglage de l'écran au câble USB ou par Bluetooth seulement.\n", montre.c_str());
    else Console.printf("> %s : forme inconnue (%s). Voici les formes possibles :\n", montre.c_str(), origine);
    aideEcran(source);
    return;
  }
  if (mot == "heure") {
    if (source == SOURCE_RELAIS) Console.printf("> %s : câble USB ou Bluetooth seulement (le relais règle déjà l'heure de la carte).\n", montre.c_str());
    else Console.printf("> %s : forme inconnue. heure | heure jj/mm/aaaa hh:mm (heure de France) | heure <secondes UTC>\n", montre.c_str());
    return;
  }
  if (commandeUsbSeule(bas, mot)) {
    Console.printf("> %s : réservée au câble USB (refusée depuis %s).\n", montre.c_str(), origine);
    if (mot == "wifi") aideWifi(source);
    else if (mot == "maj") aideMaj(source);
    else Console.println("  Tapez 'aide' pour les commandes possibles d'ici.");
    return;
  }
  if (mot == "wifi") { Console.printf("> %s : inconnue.\n", montre.c_str()); aideWifi(source); return; }
  if (mot == "maj") { Console.printf("> %s : forme inconnue.\n", montre.c_str()); aideMaj(source); return; }
  if (mot == "verbose") { Console.printf("> %s : forme inconnue. verbose on | verbose off\n", montre.c_str()); return; }
  Console.printf("> %s : commande inconnue (%s).\n", montre.c_str(), origine);
  afficherAideDistante(source);
}

// Résumé de l'état de la carte (réseau, clé, file d'attente...) à la demande, commande « status ».
void afficherStatus() {
  Console.println("--------- STATUS ---------");
  Console.printf("device_id : %s\n", deviceId.c_str());
  if (calEcran.version) Console.printf("calibrage écran : du %s, %s (commande correction)\n", calEcran.date,
                                       correctionCoupee ? "coupé" : "actif");
  else Console.println("calibrage écran : aucun");
  Console.printf("redémarrage : cause %d (%s) | boot %u\n", (int)esp_reset_reason(),
                 texteCauseRedemarrage(esp_reset_reason()), (unsigned)bootId);
  if (textePlantageDernier.length()) Console.printf("dernier plantage : %s\n", textePlantageDernier.c_str());
  historiquePlantagesAfficher(3);
  Console.printf("uptime / mémoire : %lu s | %u octets libres (plus grand bloc : %u)\n", millis() / 1000UL,
                (unsigned)ESP.getFreeHeap(), (unsigned)ESP.getMaxAllocHeap());
  Console.printf("mémoire libre la plus basse depuis le démarrage : %u octets | processeur %u MHz\n",
                 (unsigned)ESP.getMinFreeHeap(), (unsigned)getCpuFrequencyMhz());
  {
    Console.printf("creux mémoire par étape du démarrage (plus bas atteint jusque-là) :");
    for (uint8_t i = 0; i < nbEtapesMem; i++)
      Console.printf(" %s %u |", etapesMem[i].nom, (unsigned)etapesMem[i].plusBas);
    Console.printf(" maintenant %u\n", (unsigned)heap_caps_get_minimum_free_size(MALLOC_CAP_8BIT | MALLOC_CAP_INTERNAL));
    if (surveilleBas != UINT32_MAX)
      Console.printf("plus bas relevé toutes les 20 ms : %u octets libres (plus grand bloc %u) à %lu s | verrou HTTPS tenu par : %s | %lu mesures en attente | lot visé %lu octets\n",
                     (unsigned)surveilleBas, (unsigned)surveilleBloc, (unsigned long)surveilleS, surveilleDetenteur,
                     (unsigned long)surveilleFile, (unsigned long)surveilleLot);
    Console.printf("tampons de réception Wi-Fi : %d demandés par le programme, %d appliqués (plafond %u) | fixes : %d en réception, %d en émission\n",
                   wifiRxDynDemande, wifiRxDynApplique, (unsigned)wifiRxDynDefaut, wifiRxStatiques, wifiTxStatiques);
    Console.printf("demandes de mémoire refusées (tout le tas) : %lu", (unsigned long)nbEchecsAlloc);
    if (nbEchecsAlloc) Console.printf(" | la dernière : %lu octets par %s dans la tâche %s à %lu s", (unsigned long)echecAllocTaille,
                                      echecAllocFonction, echecAllocTache, (unsigned long)echecAllocS);
    Console.println();
    if (grossesCopiees) {
      Console.printf("demandes de 2 Ko ou plus avant le plus bas / le refus (copie à %lu s ; répétées = xN) :\n", (unsigned long)grossesCopieesS);
      afficherGrosses(grossesAuCreux);
    }
    if (aCapturePrecedente) {
      Console.printf("CAPTURE DU DÉMARRAGE PRÉCÉDENT : %s %u octets libres (plus grand bloc %u) à %lu s de fonctionnement\n",
                     capturePrecedente.bas == 0 ? "demande de mémoire refusée, plus bas relevé :" : "creux de", (unsigned)capturePrecedente.bas,
                     (unsigned)capturePrecedente.bloc, (unsigned long)capturePrecedente.secondes);
      afficherGrosses(capturePrecedente.grosses);
      Console.printf("  mbedTLS :");
      for (uint8_t i = 0; i < NB_DEMANDES_TLS; i++)
        if (capturePrecedente.tls[i].taille) Console.printf(" [%s%c %u -> %u]", capturePrecedente.tls[i].tache, capturePrecedente.tls[i].reserve,
                                                            (unsigned)capturePrecedente.tls[i].taille, (unsigned)capturePrecedente.tls[i].libreApres);
      Console.println();
    }
    if (tlsMinLibre != UINT32_MAX) {
      Console.printf("demandes de mbedTLS menant au plus bas (plus grand bloc alors : %u) :", (unsigned)blocAuCreux);
      for (uint8_t i = 0; i < NB_DEMANDES_TLS; i++)
        if (demandesCreux[i].taille) Console.printf(" [%s%c %u -> %u]", demandesCreux[i].tache, demandesCreux[i].reserve,
                                                    (unsigned)demandesCreux[i].taille, (unsigned)demandesCreux[i].libreApres);
      Console.println();
    }
    if (tlsMinLibre != UINT32_MAX)
      Console.printf("creux mémoire HTTPS : %u octets libres au plus bas pendant les poignées de main | échanges relais ayant créé un nouveau plus bas : %lu (dernier : %u octets à %lu s)\n",
                     (unsigned)tlsMinLibre, (unsigned long)nbCreuxRelais, (unsigned)creuxRelaisOctets, (unsigned long)creuxRelaisS);
  }
#if AIRCARTO_HTTPS
  afficherSessionTls("AirCarto", clientAircarto);
#endif
#if CONSOLE_DISTANTE
  afficherSessionTls("relais", clientRelais);
#endif
  Console.printf("réserve HTTPS : %u tampon(s) de %u octets, %u libre(s) | grands tampons hors réserve : %lu\n",
                 (unsigned)nbTamponsTls, (unsigned)TAMPON_TLS_OCTETS, (unsigned)tamponsTlsLibres(),
                 (unsigned long)nbGrandsHorsReserve);
  Console.printf("pile libre au plus bas : loop %u | envoi %u | relais %u | écran %u | memo %u octets\n",
                 hTacheLoop ? (unsigned)uxTaskGetStackHighWaterMark(hTacheLoop) : 0u,
                 hTacheEnvoi ? (unsigned)uxTaskGetStackHighWaterMark(hTacheEnvoi) : 0u,
                 hTacheRelais ? (unsigned)uxTaskGetStackHighWaterMark(hTacheRelais) : 0u,
                 hTacheEcran ? (unsigned)uxTaskGetStackHighWaterMark(hTacheEcran) : 0u,
                 hTacheMemo ? (unsigned)uxTaskGetStackHighWaterMark(hTacheMemo) : 0u);
  if (reseauOK()) {
    Console.printf("WiFi : connecté à %s (%s) | IP %s | %d dBm\n", nomAffichable(WiFi.SSID()).c_str(), typeReseau(reseauCourant),
                  WiFi.localIP().toString().c_str(), WiFi.RSSI());
  } else if (!WIFI_ACTIVE) {
    Console.println("WiFi : désactivé (WIFI_ACTIVE 0)");
  } else {
    static const char* ETATS[] = {"aucun réseau en mémoire", "recherche", "connexion en cours", "nouvel essai", "connecté", "en pause"};   // ordre d'EtatWifi
    Console.printf("WiFi : hors ligne (%s) | dernière raison : %s\n", ETATS[etatWifi], raisonLongue(raisonDeco));
  }
  Console.printf("réseaux en mémoire : %u / %u | coupures WiFi : %u\n", (unsigned)nbReseaux, (unsigned)NB_WIFI_MAX,
                (unsigned)nbCoupuresWifi);
#if WIFI_ACTIVE
  bool aEntreprise = false;
  for (uint8_t i = 0; i < nbReseaux; i++) if (estEntreprise(i)) aEntreprise = true;
  if (aEntreprise)
    Console.println(caEduroamValide == 1 ? "certificat du serveur ENT : vérifié (ca_eduroam.h)"
                    : caEduroamValide == 0 ? "certificat du serveur ENT : ca_eduroam.h ILLISIBLE (connexion impossible)"
                    : "certificat du serveur ENT : NON vérifié, mot de passe ENT exposé (voir src/ca_eduroam.h.exemple)");
#endif
  Console.printf("heure : %s | mode nuit : %s\n", heureValide() ? texteSourceHeure() : "pas encore ('heure' par Bluetooth)",
                 estNuit() ? "oui" : "non");
  // NextPM : version et classes de taille (voir lireClassesNextPM)
  if (versionNextPM) Console.printf("NextPM : micrologiciel %u (registre 0x%04X)", (unsigned)versionNextPM, (unsigned)versionNextPMBrute);
  else Console.print("NextPM : micrologiciel pas encore lu");
  switch (etatClasses) {
    case CLASSES_ACTIVES:
      Console.printf(" | classes de taille : envoyées (une mesure par minute), lues il y a %lu s\n", (millis() - tClasses) / 1000UL);
      break;
    case CLASSES_VERSION:  Console.println(" | classes de taille : non disponibles (micrologiciel trop ancien ou illisible)"); break;
    case CLASSES_LECTURE:  Console.println(" | classes de taille : illisibles (plus lues jusqu'au redémarrage)"); break;
    case CLASSES_REFUSEES: Console.println(" | classes de taille : refusées par AirCarto (plus envoyées jusqu'au redémarrage)"); break;
    default:               Console.println(" | classes de taille : première lecture en attente"); break;
  }
  afficherLuminosite();
  afficherPage();
  Console.printf("clé du groupe : %s%s\n", cleOK() ? "présente (32 car.)" : "ABSENTE ou mauvaise longueur",
                cleInvalide ? " | REFUSÉE par le serveur (nouvel essai toutes les 15 min)" : "");
  Console.printf("dernier envoi (%s) : code HTTP %d | état %u | écart %lu ms (dont marge %lu ms)",
                AIRCARTO_HTTPS ? "HTTPS" : "HTTP, clé lisible sur le réseau", dernierCodeHttp,
                (unsigned)etatEnvoi, ecartCourantMs(), margePushMs);
  if (nbReportsMemoire > 0) Console.printf(" | reportés (mémoire ou autre connexion HTTPS) : %u", (unsigned)nbReportsMemoire);
  Console.println();
  // Réserve hors ligne en DURÉE de coupure : les MESURES_FINES_HORS_LIGNE premières mesures couvrent 10 s chacune, les
  // suivantes 30 s. Le pourcentage de mesures seul trompait : 43 % des mesures après 16 h, alors que la réserve tient
  // 4 jours (96 h) en tout.
  {
    const uint32_t n = nbAttenteBin < CAPACITE_HORS_LIGNE ? nbAttenteBin : CAPACITE_HORS_LIGNE;
    const uint32_t s10 = PERIODE_MESURE_MS / 1000UL, s30 = PERIODE_MESURE_RETARD_MS / 1000UL;
    const uint32_t couvert = (n <= MESURES_FINES_HORS_LIGNE) ? n * s10
                                                             : MESURES_FINES_HORS_LIGNE * s10 + (n - MESURES_FINES_HORS_LIGNE) * s30;
    const uint32_t total = MESURES_FINES_HORS_LIGNE * s10 + (CAPACITE_HORS_LIGNE - MESURES_FINES_HORS_LIGNE) * s30;
    const uint32_t reste = total > couvert ? total - couvert : 0;
    Console.printf("file d'attente : %u mesures | réserve hors ligne : %lu h de coupure stockées sur %lu h (%u %% de la durée, "
                   "%u %% des %u mesures), encore ~%lu h à une mesure / %lu s",
                   (unsigned)nbLignesAttente, (unsigned long)(couvert / 3600UL), (unsigned long)(total / 3600UL),
                   (unsigned)((couvert * 100ULL + total - 1) / total),
                   (unsigned)((nbAttenteBin * 100UL + CAPACITE_HORS_LIGNE - 1) / CAPACITE_HORS_LIGNE), (unsigned)CAPACITE_HORS_LIGNE,
                   (unsigned long)(reste / 3600UL), (unsigned long)(n < MESURES_FINES_HORS_LIGNE ? s10 : s30));
    if (aSegmentsAnciens && segAncienFin >= segPremier)
      Console.printf(" | dont des mesures à l'ancien format (42 octets), renvoyées en premier");
  }
  if (nbAttenteTexte > 0) Console.printf(" | ancien format : %u", (unsigned)nbAttenteTexte);
  if (nbLignesAttente > 0 && reseauOK()) {
    float parS;
    float parLot = 0;
    if (lotsUtilisables()) {
      // Par lots : mesures stockées par envoi. Mesuré sur le dernier lot ; avant le premier : la taille visée divisée par
      // la taille d'un point (~185 octets en moyenne), LOT_MESURES_MAX au plus, moins la mesure fraîche du même envoi.
      parLot = dernierLot > 0 ? (float)dernierLot
                              : max(1.0f, min((float)LOT_MESURES_MAX, ((float)lotOctets - 100.0f) / 185.0f) - 1.0f);
      parS = parLot * 1000.0f / ecartCourantMs();
    } else {
      // une par une : créneaux libres pour le retard = 1 envoi / écart, moins les mesures fraîches (1 / période)
      parS = 1000.0f / ecartCourantMs() - 1000.0f / periodeMesureMs();
    }
    if (parS > 0) {
      unsigned minutes = (unsigned)(nbLignesAttente / parS / 60.0f + 0.99f);
      if (parLot > 0) Console.printf(" | rattrapé dans ~%u min (~%u envois de ~%u mesures, estimation)", minutes,
                                     (unsigned)(nbLignesAttente / parLot + 0.99f), (unsigned)(parLot + 0.5f));
      else Console.printf(" | rattrapé dans ~%u min (une mesure par envoi, estimation)", minutes);
    }
  }
  Console.println();
  // Envoi par lots : état, et ce que les lots ont déjà renvoyé depuis le démarrage
  Console.printf("envoi par lots : %s", lotsArretes ? (lotsFluxRates >= 3 ? "arrêté (envoi du lot en échec 3 fois : une par une jusqu'au redémarrage)"
                                                           : "arrêté (lots refusés par le serveur : une par une jusqu'au redémarrage)")
                 : unParUnRestant > 0 ? "en pause (un lot refusé repart une mesure à la fois)"
                 : !heureValide() ? "impossible pour l'instant (pas d'heure : les mesures stockées ne peuvent pas être datées)"
                 : nbAttenteTexte > 0 ? "après l'ancien fichier texte (renvoyé une mesure à la fois)" : "possible");
  if (unParUnRestant > 0 && !lotsArretes) Console.printf(", encore %u mesures", (unsigned)unParUnRestant);
  Console.printf(" | %u mesures au plus par envoi, taille visée %u Ko", (unsigned)LOT_MESURES_MAX, (unsigned)((lotOctets + 512) / 1024));
  if (nbLots > 0)
    Console.printf(" | %u lots acceptés, %u mesures renvoyées (dernier : %u mesures, %u octets)", (unsigned)nbLots,
                   (unsigned)nbMesuresEnLots, (unsigned)dernierLot, (unsigned)dernierLotOctets);
  Console.println();
  if (nbSansHeure > 0) Console.printf("mesures sans heure abandonnées (coupure de courant hors ligne) : %u\n", (unsigned)nbSansHeure);
  if (nbMesuresSacrifiees > 0 || nbMesuresIllisibles > 0)
    Console.printf("hors ligne : %u mesures anciennes supprimées (réserve pleine) | %u abîmées écartées\n",
                   (unsigned)nbMesuresSacrifiees, (unsigned)nbMesuresIllisibles);
  if (nbMesuresRefusees > 0) Console.printf("mesures refusées par le serveur et retirées : %u (dernière raison : %s)\n",
                                            (unsigned)nbMesuresRefusees, messageRefus[0] ? messageRefus : "sans explication");
  {
    uint32_t p[NB_TYPES_PERTE];
    portENTER_CRITICAL(&muxPertes);
    memcpy(p, pertesCumulees, sizeof(p));
    portEXIT_CRITICAL(&muxPertes);
    Console.printf("pertes cumulées (gardées d'un démarrage à l'autre, 'pertes raz' au câble USB) : sans heure %lu | réserve pleine %lu | "
                   "abîmées %lu | refusées par le serveur %lu | autres (écriture flash, file en RAM pleine) %lu\n",
                   (unsigned long)p[PERTE_SANS_HEURE], (unsigned long)p[PERTE_RESERVE_PLEINE], (unsigned long)p[PERTE_ABIMEE],
                   (unsigned long)p[PERTE_REFUSEE], (unsigned long)p[PERTE_AUTRE]);
    uint8_t exacts = 0, liens = 0;
    for (uint8_t i = 0; i < NB_REPERES; i++)
      if (reperes[i].boot != 0 && reperes[i].boot != bootId) { if (reperes[i].epoch != 0) exacts++; else liens++; }
    Console.printf("repères d'heure : ce démarrage %s | démarrages précédents datables : %u par l'heure réglée, %u par redémarrage logiciel\n",
                   repereExactNote ? "noté" : (heureValide() ? "noté sous 15 s" : "en attente de l'heure"), (unsigned)exacts, (unsigned)liens);
  }
  Console.printf("CO2 : %s%s | lectures impossibles écartées : %u%s\n",
                mCO2.etat == CAPTEUR_OK ? "ok" : (mCO2.etat == CAPTEUR_CHAUFFE ? "préchauffage" : "en erreur"),
                (mCO2.etat == CAPTEUR_ERREUR && codeMhz != RESULT_OK) ? (String(" (code ") + codeMhz + " : " + texteCodeMhz(codeMhz) + ")").c_str() : "",
                (unsigned)nbCO2HorsPlage, co2HorsPlage ? " (dernière lecture hors plage : 'calib' à l'air libre ?)" : "");
  if (nbCO2NonConfirmes > 0) Console.printf("CO2 > %d ppm non confirmés (ignorés) : %u\n", CO2_CONFIRMATION_PPM, (unsigned)nbCO2NonConfirmes);
  Console.printf("lecture des capteurs : toutes les %lu ms | période de mesure : %lu s%s\n", INTERVALLE_LECTURE_MS,
                periodeMesureMs() / 1000UL,
                !estSurSecteur ? " (batterie)" : !envoiPossible() ? " (hors ligne)"
                : nbLignesAttente == 0 ? " (en direct)" : lotsUtilisables() ? " (en direct, retard renvoyé par lots)" : " (rattrapage du retard)");
  Console.printf("alimentation : %s\n", estSurSecteur ? "secteur" : "batterie");
  Console.printf("affichage détaillé : %s\n", verbose ? "oui" : "non");
  Console.printf("empreinte du programme (ELF SHA256) : %s | fichier pour traduire les adresses : Firmware/elf/%lu_%s.elf\n",
                 diagElfSha(), (unsigned long)FW_VERSION, diagElfSha());
  Console.printf("version du programme : %lu", (unsigned long)FW_VERSION);
#if CONSOLE_DISTANTE
  const esp_partition_t* part = esp_ota_get_running_partition();
  Console.printf(" (emplacement %s)%s\n", part ? part->label : "?", otaEnEssai ? " | EN ESSAI : se valide après 1 min + un échange avec le relais" : "");
  Console.printf("mise à jour à distance : %s\n", OTA_POSSIBLE ? "possible (clé publique présente)" : "impossible (pas de cle_ota.h)");
  {
    const esp_partition_t* autre = esp_ota_get_next_update_partition(NULL);
    esp_app_desc_t descAutre;
    if (autre != NULL && esp_ota_get_partition_description(autre, &descAutre) == ESP_OK)
      Console.printf("emplacement précédent : %s | %s ('maj retour' pour y revenir)\n", autre->label, versionProgrammeAutre(autre).c_str());
    else Console.println("emplacement précédent : aucun programme (retour impossible)");
    unsigned long refusee = prefsOta.getULong("refusee", 0);
    if (refusee) Console.printf("version refusée à distance : %lu ('maj oublier' au câble USB pour l'autoriser)\n", refusee);
    Console.printf("mémoire flash : %u Ko | programme %u Ko sur %u Ko possibles par emplacement\n", (unsigned)(ESP.getFlashChipSize() / 1024),
                   (unsigned)(ESP.getSketchSize() / 1024), (unsigned)((ESP.getSketchSize() + ESP.getFreeSketchSpace()) / 1024));
  }
  if (!relaisConfigure) {
    Console.printf("console à distance : inactive (%s)\n", cfgRelais.length() == 0 ? "set relais <url>" : "set jeton <jeton>");
  } else {
    Console.printf("console à distance : %s | jeton présent | ", cfgRelais.c_str());
    if (tDernierSyncOK == 0) Console.printf("jamais joint (dernier code %d)", dernierCodeRelais);
    else Console.printf("dernier échange il y a %lu s%s", (millis() - tDernierSyncOK) / 1000UL, consoleLive ? " | console ouverte" : consoleVeille ? " | console en veille" : "");
    Console.printf(" | %u ok / %u échecs (+ %u rattrapés au 2e essai)\n", (unsigned)nbSyncOK, (unsigned)nbSyncEchecs,
                   (unsigned)nbSyncRattrapes);
    Console.printf("dernier échange avec le relais : %lu ms, connexion comprise (voir la page Réseau de la console)\n", (unsigned long)dureeEchangeMs);
    static const char* const ETATS[] = {"démarrage", "attend le Wi-Fi", "attend l'échange suivant", "attend le verrou HTTPS",
                                        "attend de la mémoire", "échange en cours", "mise à jour en cours"};
    unsigned long depuis = (millis() - tEtatRelais) / 1000UL;
    Console.printf("tâche du relais : %s depuis %lu s", etatRelais < 7 ? ETATS[etatRelais] : "?", depuis);
    if (etatRelais == RELAIS_ATTENTE) Console.printf(" (échanges toutes les %lu s)", attenteRelaisMs / 1000UL);
    Console.println();
  }
#else
  Console.println();
#endif
#if BLUETOOTH_ACTIF
  if (!btDemarre) {
    Console.printf("Bluetooth : COUPÉ ('bt off'), sa mémoire est rendue à la carte%s\n",
                   btCoupe ? " ; 'bt on' puis 'reboot' pour le rallumer" : " ; rallumé au prochain démarrage ('reboot')");
    return;
  }
  if (btCoupe) Console.println("Bluetooth : sera COUPÉ au prochain démarrage ('reboot'), 'bt on' pour annuler");
  Console.printf("Bluetooth : %s | %s | %d téléphone(s) appairé(s) ('bt liste')\n", btNom.c_str(),
                 btAutorise ? "téléphone appairé connecté" : btConnecte ? "connexion en cours" : "en attente",
                 NimBLEDevice::getNumBonds());
  Console.printf("Bluetooth : nouveau téléphone %s | à la mise sous tension : %s | Secure Connections seul : %s\n",
                 appairageOuvert() ? "ACCEPTÉ (fenêtre ouverte)" : "refusé ('bt appairer' au câble USB)",
                 btAppairageDemarrage ? "oui" : "non", ble_hs_cfg.sm_sc_only ? "oui" : "NON");
  {
    int nAbo = 0;
    ble_store_util_count(BLE_STORE_OBJ_TYPE_CCCD, &nAbo);
    nvs_stats_t nvs = {};
    nvs_get_stats(NULL, &nvs);
    Console.printf("Bluetooth : diffusion %s | abonnements mémorisés %d/%d | mémoire NVS libre %u/%u entrées\n",
                   NimBLEDevice::getAdvertising()->isAdvertising() ? "active" : btConnecte ? "arrêtée (connecté)" : "ARRÊTÉE",
                   nAbo, (int)CONFIG_BT_NIMBLE_MAX_CCCDS, (unsigned)nvs.free_entries, (unsigned)nvs.total_entries);
  }
#endif
}

#if CONSOLE_DISTANTE
// Adresse et jeton du relais, changés ensemble sous mutexEnvoi (la tâche du relais les lit) ; passer cfgRelais ou
// cfgJeton pour garder la valeur actuelle.
static void changerRelais(const String &relais, const String &jeton) {
  if (mutexEnvoi) xSemaphoreTake(mutexEnvoi, portMAX_DELAY);
  cfgRelais = relais;
  cfgJeton = jeton;
  majRelaisConfigure();
  if (mutexEnvoi) xSemaphoreGive(mutexEnvoi);
}
#endif

void definirParametre(const String &nom, const String &valeur) {
  if (nom == "ssid" || nom == "wifi_pwd" || nom == "eap_id" || nom == "eap_pwd") {
    Console.println("Commande remplacée par le cache Wi-Fi :");
    Console.println("  wifi ent eduroam <identifiant> <mdp>   ou   wifi add <nom> <mdp>   (tapez 'aide')");
    return;
  } else if (nom == "cle") {
    definirCle(valeur); prefs.putString("cle", valeur);
    cleInvalide = false;  // nouvelle clé : les envois reprennent
    if (!cleOK()) Console.printf("Attention : la clé fait %u caractères (32 attendus).\n", (unsigned)valeur.length());
#if CONSOLE_DISTANTE
  } else if (nom == "relais") {
    String url = valeur;
    while (url.endsWith("/")) url.remove(url.length() - 1);
    if (!url.startsWith("https://")) { Console.println("L'adresse du relais commence par https://"); return; }
    changerRelais(url, cfgJeton);
    prefs.putString("relais", url);
    Console.printf("Relais enregistré : %s\n", url.c_str());   // une adresse n'est pas un secret
    syncDemandee = true;
    return;
  } else if (nom == "jeton") {
    if (valeur.length() < 16) { Console.println("Jeton trop court : 16 caractères au moins (32 conseillés)."); return; }
    changerRelais(cfgRelais, valeur);
    prefs.putString("jeton", valeur);
    syncDemandee = true;
#endif
  } else {
    Console.println("Paramètre inconnu. Tapez 'aide'.");
    return;
  }
  // on n'affiche jamais la valeur : ce sont des secrets
  Console.printf("%s enregistré (%u caractères).\n", nom.c_str(), (unsigned)valeur.length());
}

// Mot suivant de s à partir de pos ; "entre guillemets" pour un nom qui contient des espaces.
String motSuivant(const String &s, int &pos) {
  int len = s.length();
  while (pos < len && s[pos] == ' ') pos++;
  if (pos >= len) return "";
  bool guillemets = (s[pos] == '"');
  int debut = guillemets ? pos + 1 : pos;
  int fin = s.indexOf(guillemets ? '"' : ' ', debut);   // guillemet fermant, ou espace après le mot
  if (fin < 0) fin = len;
  pos = (guillemets && fin < len) ? fin + 1 : fin;      // on saute le guillemet fermant
  return s.substring(debut, fin);
}

// Le reste de la ligne (mot de passe : peut contenir des espaces), guillemets autour retirés
String resteLigne(const String &s, int pos) {
  String r = s.substring(pos);
  r.trim();
  if (r.length() >= 2 && r[0] == '"' && r[r.length() - 1] == '"') r = r.substring(1, r.length() - 1);
  return r;
}

void listerReseaux() {
  if (nbReseaux == 0) { Console.println("Aucun réseau en mémoire. Tapez 'aide'."); return; }
  Console.printf("Réseaux en mémoire (%u / %u) :\n", (unsigned)nbReseaux, (unsigned)NB_WIFI_MAX);
  for (uint8_t i = 0; i < nbReseaux; i++) {
    bool actif = reseauOK() && reseauCourant == (int8_t)i;
    Console.printf("  %u) %-24s %-6s", (unsigned)(i + 1), nomAffichable(reseaux[i].ssid).c_str(), typeReseau(i));
    if (estEntreprise(i)) Console.printf(" id %s", nomAffichable(reseaux[i].eapId).c_str());
    if (actif) Console.print("  <- connecté");
    else if ((int8_t)i == dernierReseau) Console.print("  (dernier utilisé)");
    Console.println();
  }
}

void scannerReseaux() {
#if WIFI_ACTIVE
  if (etatWifi == WIFI_SCAN || wifiEnConnexion()) {
    Console.println("Connexion en cours : réessayez dans quelques secondes.");
    return;
  }
  Console.println("Recherche des réseaux visibles...");
  int n = WiFi.scanNetworks(false, false);
  if (n <= 0) { Console.println("Aucun réseau visible."); WiFi.scanDelete(); return; }
  // Le repère « * » (réseau enregistré dans la carte) n'est montré qu'au câble USB : à distance et en Bluetooth,
  // la liste des réseaux visibles ne révèle pas ceux que la carte connaît (commande sensible = sortie USB seule).
  bool montrerConnus = (sortieUsbSeule > 0);
  for (int j = 0; j < n; j++) {
    String ssid = WiFi.SSID(j);
    bool connu = false;
    if (montrerConnus) for (uint8_t i = 0; i < nbReseaux; i++) if (reseaux[i].ssid == ssid) connu = true;
    wifi_auth_mode_t securite = WiFi.encryptionType(j);
    bool ent = (securite == WIFI_AUTH_WPA2_ENTERPRISE), ouvert = (securite == WIFI_AUTH_OPEN);
    Console.printf(" %c %-28s %4d dBm  %s\n", connu ? '*' : ' ', nomAffichable(ssid).c_str(), WiFi.RSSI(j),
                  ent ? "ENTREPRISE (wifi ent)" : (ouvert ? "OUVERT" : "WPA (wifi add)"));
  }
  WiFi.scanDelete();
#else
  Console.println("WiFi désactivé (WIFI_ACTIVE 0).");
#endif
}

// Commandes "wifi ..." (s = la ligne d'origine, casse conservée)
void commandeWifi(const String &s) {
  int pos = 0;
  motSuivant(s, pos);                 // "wifi"
  String sous = motSuivant(s, pos);
  sous.toLowerCase();

  if (sous == "" || sous == "list") {
    listerReseaux();
  } else if (sous == "ent" && (resteLigne(s, pos).equalsIgnoreCase("test") || resteLigne(s, pos).equalsIgnoreCase("test oui"))) {
    // Diagnostic : eduroam refusé à cause du certificat, ou de l'identifiant / mot de passe ?
#if CA_EDUROAM_PRESENT
    bool oui = resteLigne(s, pos).equalsIgnoreCase("test oui");
    bool entreprise = false;
    for (uint8_t i = 0; i < nbReseaux; i++) if (estEntreprise(i)) entreprise = true;
    if (!entreprise) { Console.println("Aucun réseau entreprise enregistré ('wifi ent <nom> <identifiant> <mdp>')."); return; }
    if (!oui) {
      Console.println("Test : UN essai de connexion à eduroam SANS vérifier le certificat du serveur. Il dit si c'est le "
                      "certificat (ca_eduroam.h) qui bloque. Le mot de passe part alors vers un serveur non vérifié : "
                      "à faire uniquement sur le réseau eduroam officiel de l'établissement. Pour lancer : 'wifi ent test oui'.");
      return;
    }
    essaiSansCert = true;
    Console.println("Test sans certificat : connexion à eduroam...");
    relancerWifi(true);
#else
    Console.println("Pas de ca_eduroam.h : la carte ne vérifie déjà aucun certificat, le test n'apporterait rien.");
#endif
  } else if (sous == "add" || sous == "ent") {
    bool ent = (sous == "ent");
    String ssid = motSuivant(s, pos);
    String id = ent ? motSuivant(s, pos) : String("");
    String mdp = resteLigne(s, pos);
    if (ssid.length() == 0 || ssid.length() > 32) { Console.println("Nom de réseau absent ou trop long (32 max)."); return; }
    if (ent && (id.length() == 0 || mdp.length() == 0)) { Console.println("Usage : wifi ent <nom> <identifiant> <mdp>"); return; }
    if (ent && caEduroamValide != 1)
      Console.println("ATTENTION : sans certificat vérifié (src/ca_eduroam.h), un faux point d'accès peut capturer ce mot de passe. "
                      "Préfère un réseau dédié aux objets, ou ajoute le certificat.");
    if (!ent && mdp.length() > 0 && (mdp.length() < 8 || mdp.length() > 63)) {
      Console.println("Mot de passe Wi-Fi : 8 à 63 caractères."); return;
    }
    int i = ajouterReseau(ssid, mdp, id);
    if (i < 0) { Console.printf("Mémoire pleine (%u réseaux) : supprime-en un avec 'wifi del <n>'.\n", (unsigned)NB_WIFI_MAX); return; }
    Console.printf("Réseau %u enregistré : %s (%s). Connexion...\n", (unsigned)(i + 1), nomAffichable(ssid).c_str(), typeReseau(i));
    relancerWifi(true);
  } else if (sous == "del") {
    // « wifi del 2 » (numéro de 'wifi list') ou « wifi del MaBox » / « wifi del "Box de Paul" » (nom exact)
    String quoi = motSuivant(s, pos);
    int i = -1;
    bool chiffres = quoi.length() > 0;
    for (unsigned k = 0; k < quoi.length(); k++) if (!isDigit(quoi[k])) chiffres = false;
    int num = chiffres ? quoi.toInt() : 0;
    if (num >= 1 && num <= nbReseaux) i = num - 1;
    for (uint8_t k = 0; i < 0 && k < nbReseaux; k++) if (reseaux[k].ssid == quoi) i = k;
    if (i < 0) { Console.println("Réseau introuvable : donne son numéro ou son nom exact (voir 'wifi list')."); return; }
    Console.printf("Réseau %s supprimé.\n", nomAffichable(reseaux[i].ssid).c_str());
    for (int k = i + 1; k < nbReseaux; k++) reseaux[k - 1] = reseaux[k];
    nbReseaux--;
    reseaux[nbReseaux] = ReseauWifi();
    bool etaitCourant = (reseauCourant == i);
    if (dernierReseau == i) dernierReseau = -1;
    else if (dernierReseau > i) dernierReseau--;
    if (reseauCourant > i) reseauCourant--;
    sauverReseaux();
    if (etaitCourant || etatWifi != WIFI_CONNECTE) relancerWifi(true);
  } else if (sous == "scan") {
    scannerReseaux();
  } else if (sous == "connect") {
    Console.println("Relance de la connexion Wi-Fi...");
    relancerWifi(sortieUsbSeule > 0);   // à distance : pas d'écran de connexion ni de noms des réseaux essayés
  } else {
    Console.println("Commande wifi inconnue. Tapez 'aide'.");
  }
}

#if BLUETOOTH_ACTIF
// Filet de sécurité de « bt off » : sans Bluetooth, la console à distance est la seule sans câble. Si le relais ne
// répond plus depuis BT_RETOUR_SANS_RELAIS_MS (Wi-Fi perdu, relais en panne), le réglage est annulé : le Bluetooth
// revient au démarrage suivant (débrancher / rebrancher). Rien ne change pendant ce démarrage-ci.
static const unsigned long BT_RETOUR_SANS_RELAIS_MS = 30UL * 60000UL;
void surveillerBluetoothCoupe(unsigned long now) {
  static unsigned long tVerif = 0;
  if (!btCoupe || now - tVerif < 60000UL) return;
  tVerif = now;
#if CONSOLE_DISTANTE
  bool relaisMuet = !relaisConfigure || now - tDernierSyncOK >= BT_RETOUR_SANS_RELAIS_MS;   // 0 = jamais joint
#else
  bool relaisMuet = true;
#endif
  if (!relaisMuet) return;
  btCoupe = false;
  prefs.putBool("bt_off", false);
  Console.println("Relais muet depuis 30 min : le Bluetooth reviendra au prochain démarrage (débranchez / rebranchez la carte).");
}
#endif

// Calibrage reçu par la tâche du relais : appliqué ici (tâche loop, entre deux dessins) et gardé en mémoire.
void appliquerCalibrageRecu() {
  if (!calRecuPret) return;
  CalibrageCarte k;
  portENTER_CRITICAL(&verrouCal);
  k = calRecu;
  calRecuPret = false;
  portEXIT_CRITICAL(&verrouCal);
  if (k.version == calEcran.version) return;
  uint32_t avant = calEcran.version;
  calEcran = k;
  prefs.putBytes("cal", &calEcran, sizeof(calEcran));
  aRedessiner = true;
  // Pendant une colocalisation, il change toutes les heures (correction progressive) : une ligne seulement quand la
  // correction commence ou s'arrête, les mises à jour suivantes ne s'affichent qu'avec « verbose on ».
  if (calEcran.version == 0) Console.println("Calibrage : aucun calibrage en vigueur, l'écran affiche les mesures brutes.");
  else if (avant == 0) Console.printf("Calibrage du %s reçu (station de référence) : l'écran affiche les mesures corrigées. "
                                      "'correction' : le détail.\n", calEcran.date);
  else LOG("Calibrage mis à jour (%s, version %lu).\n", calEcran.date, (unsigned long)calEcran.version);
}

// Commande « correction » : calibrage de l'écran, coefficients et exemple « brut -> affiché » sur la mesure actuelle.
void afficherCorrection() {
  if (calEcran.version == 0) {
    Console.println("Calibrage : aucun pour l'instant (le site le recalcule toutes les heures pendant que le capteur est à côté");
    Console.println("de la station de référence, dès qu'il a assez de mesures communes ; il arrive ensuite par le relais).");
    return;
  }
  Console.printf("Calibrage du %s (version %lu) : écran %s ; mesures envoyées toujours brutes.\n", calEcran.date,
                 (unsigned long)calEcran.version, correctionCoupee ? "en valeurs BRUTES (correction on pour corriger)" : "CORRIGÉ");
  struct { const char* nom; const CoefPM* c; const Mesure* m; } pm[3] = {
    {"PM1", &calEcran.pm1, &mPM1}, {"PM2.5", &calEcran.pm25, &mPM25}, {"PM10", &calEcran.pm10, &mPM10}};
  for (auto &p : pm) {
    if (!p.c->actif) { Console.printf("  %-5s : pas de correction (la mesure brute était meilleure)\n", p.nom); continue; }
    Console.printf("  %-5s : %.4f x brut %+.3f", p.nom, p.c->a, p.c->b);
    if (p.c->k > 0) Console.printf(" (séché, k = %.2f)", p.c->k);
    if (p.c->c != 0) Console.printf(" %+.4f x (HR - %.0f)", p.c->c, p.c->h0);
    if (p.c->q != 0) Console.printf(" %+.5f x brut^2", p.c->q);
    if (p.c->dh != 0) Console.printf(" %+.5f x brut x (HR - %.0f)", p.c->dh, p.c->h0);
    if (p.m->etat == CAPTEUR_OK) Console.printf("  | maintenant %.1f -> %.1f ug/m3", p.m->valeur, valeurCorrigee(*p.m));
    Console.println();
  }
  if (calEcran.co2Actif) {
    if (calEcran.co2A != 1.0f) Console.printf("  CO2   : %.4f x brut %+.1f ppm", calEcran.co2A, calEcran.co2B);
    else Console.printf("  CO2   : brut %+.1f ppm", calEcran.co2B);
    if (calEcran.co2C != 0) Console.printf(" %+.3f x (HR - %.0f)", calEcran.co2C, calEcran.co2H0);
    if (calEcran.co2E != 0) Console.printf(" %+.3f x (T - %.1f)", calEcran.co2E, calEcran.co2T0);
    if (mCO2.etat == CAPTEUR_OK) Console.printf("  | maintenant %.0f -> %.0f ppm", mCO2.valeur, valeurCorrigee(mCO2));
    Console.println();
  } else {
    Console.println("  CO2   : pas de correction");
  }
}

void executerCommande(const String &cmd) {
  // Les mots-clés ne tiennent pas compte de la casse ("STATUS" marche) ;
  // les valeurs (mots de passe...) gardent leur casse d'origine.
  String bas = cmd;
  bas.toLowerCase();

  // Chaque branche ci-dessous correspond à une commande : aide, status, reboot, lum, nuit, page, verbose, set, calib,
  // vider_file, oublier.
  if (bas == "aide" || bas == "help") {
    afficherAide(sourceCommande);
  } else if (bas.startsWith("aide ") || bas.startsWith("help ")) {
    String sujet = bas.substring(5);
    sujet.trim();
    if (!aideSujet(sujet, sourceCommande)) {
      Console.printf("Pas d'aide sur « %s » : voici l'aide générale.\n", sujet.substring(0, 20).c_str());
      afficherAide(sourceCommande);
    }
  } else if (bas == "envoi" || bas == "envoi reprise" || bas.startsWith("envoi pause ")) {
    // Pause de l'envoi : aussi à distance (bornée à 30 min, effacée au redémarrage, les mesures sont gardées en flash)
    if (bas == "envoi reprise") {
      pauseEnvoiJusqua = 0;
      Console.println("Envoi repris : les mesures en attente repartent en lots.");
    } else if (bas.startsWith("envoi pause ")) {
      long n = bas.substring(12).toInt();
      if (n < 1 || n > 30) {
        Console.println("Usage : envoi pause <minutes de 1 à 30> | envoi reprise");
      } else {
        pauseEnvoiJusqua = (millis() + (unsigned long)n * 60000UL) | 1UL;
        Console.printf("Envoi suspendu %ld min : les mesures sont gardées en flash puis repartent en lots ('envoi reprise' pour reprendre tout de suite).\n", n);
      }
    } else if (envoiEnPause()) {
      Console.printf("Envoi suspendu encore %lu s (%u mesures en attente).\n", (pauseEnvoiJusqua - millis()) / 1000UL, (unsigned)nbLignesAttente);
    } else {
      Console.println("Envoi actif. 'envoi pause <minutes>' (1 à 30) le suspend, 'envoi reprise' le relance.");
    }
  } else if (bas == "status") {
    afficherStatus();
  } else if (bas == "reboot") {
    Console.println("Redémarrage de la carte en cours (retour en 30 s environ).");
    viderJournalAvantRedemarrage();   // ce message part au relais avant le redémarrage
    delay(200);
    ESP.restart();
  } else if (commandeEcran(bas, true)) {
    // lum ..., nuit ... (exécutée)
  } else if (bas == "lum" || bas.startsWith("lum ") || bas == "nuit" || bas.startsWith("nuit ")) {
    Console.printf("Écran : « %s » : forme inconnue.\n", bas.substring(0, 40).c_str());
    aideEcran(sourceCommande);
  } else if (commandeHeureForme(bas)) {
    commandeHeure(bas);   // heure, heure jj/mm/aaaa hh:mm, heure <secondes> (espaces répétés acceptés)
  } else if (commandePage(bas, true)) {
    // page, page suivante, page co2... (exécutée)
  } else if (bas.startsWith("page")) {
    Console.printf("Écran : « %s » : forme inconnue.\n", bas.substring(0, 40).c_str());
    aidePage();
  } else if (bas == "verbose on" || bas == "verbose off") {
    verbose = (bas == "verbose on");
    prefs.putBool("verbose", verbose);
    Console.printf("Affichage détaillé : %s\n", verbose ? "activé" : "désactivé");
  } else if (bas == "wifi rx" || bas.startsWith("wifi rx ")) {   // aussi à distance : plafond des tampons de réception Wi-Fi
    const int n = bas.length() > 8 ? bas.substring(8).toInt() : 0;
    if (n == 0) {
      Console.printf("Tampons de réception Wi-Fi : %d demandés par le programme, %d appliqués. Changer : 'wifi rx <6 à 32>' puis reboot (défaut %u).\n",
                     wifiRxDynDemande, wifiRxDynApplique, (unsigned)wifiRxDynDefaut);
    } else if (n < 6 || n > 32) {
      Console.println("wifi rx : valeur entre 6 et 32.");
    } else {
      Preferences pw;
      if (pw.begin("mairwifi", false)) { pw.putUChar("rxdyn", (uint8_t)n); pw.end(); }
      Console.printf("Tampons de réception Wi-Fi : %d au prochain démarrage (reboot). Plus de tampons = moins de paquets perdus, mais plus de mémoire prise en rafale.\n", n);
    }
  } else if (bas == "wifi" || bas.startsWith("wifi ")) {
    commandeWifi(cmd);
  } else if (bas.startsWith("set ")) {
    // Commande « set <nom> <valeur> » : on sépare le nom de la valeur au premier espace.
    String reste = cmd.substring(4);
    reste.trim();
    int sp = reste.indexOf(' ');
    if (sp < 0) { Console.println("Usage : set <nom> <valeur> (tapez 'aide')"); return; }
    String nom = reste.substring(0, sp);
    nom.toLowerCase();
    String valeur = reste.substring(sp + 1);
    valeur.trim();
    definirParametre(nom, valeur);
  } else if (bas == "correction" || bas == "correction on" || bas == "correction off") {
    if (bas != "correction") {
      correctionCoupee = (bas == "correction off");
      prefs.putBool("cor_off", correctionCoupee);
      aRedessiner = true;
    }
    afficherCorrection();
  } else if (bas.startsWith("correction")) {
    Console.println("Usage : correction | correction on | correction off");
  } else if (bas == "maj retour") {
#if CONSOLE_DISTANTE
    retourManuelAncienneVersion();
#else
    Console.println("Mise à jour à distance désactivée (CONSOLE_DISTANTE 0).");
#endif
  } else if (bas == "maj" || bas == "maj installer" || bas == "maj debit") {
#if CONSOLE_DISTANTE
    if (!relaisConfigure) { Console.println("Mise à jour : relais non configuré (set relais / set jeton, câble USB)."); return; }
    if (!reseauOK()) { Console.println("Mise à jour : pas de Wi-Fi."); return; }
    demandeMaj = (bas == "maj") ? 1 : (bas == "maj debit") ? 3 : 2;
    if (demandeMaj == 3) Console.println("Test de débit en cours (aucune mise à jour installée)...");
    else Console.println(demandeMaj == 2 ? "Recherche puis installation de la mise à jour en cours (signature vérifiée avant tout)..."
                                    : "Recherche d'une mise à jour en cours...");
#else
    Console.println("Mise à jour à distance désactivée (CONSOLE_DISTANTE 0).");
#endif
  } else if (bas == "plantages") {
    historiquePlantagesAfficher(HIST_PLANTAGES_MAX);
    diagAfficherResume(Console);
  } else if (bas == "plantages detail") {   // aussi à distance (lecture seule)
    diagAfficherDetail(Console);
  } else if (bas == "plantages reseau") {   // aussi à distance (lecture seule)
    diagAfficherReseauPlantage(Console);
  } else if (bas == "plantages journal") {  // aussi à distance (lecture seule)
    diagAfficherJournalPlantage(Console);
  } else if (bas == "diag lwip") {          // aussi à distance (lecture seule)
    diagAfficherLwipEnCours(Console);
  } else if (bas == "plantages effacer") {   // câble USB / Bluetooth seulement (pas dans la liste blanche à distance)
    historiquePlantagesEffacer();
    diagEffacer();
  } else if (bas == "diag" || bas == "diag relais") {   // aussi à distance : lecture seule, sans HTTPS, aucun secret
    diagnosticRelais();
  } else if (bas == "diag tls") {   // aussi à distance (lecture seule, aucun secret) : une fois par 5 min
    diagnosticTls();
  } else if (bas == "maj oublier") {   // câble USB seulement (pas dans la liste blanche)
#if CONSOLE_DISTANTE
    prefsOta.remove("refusee");
    Console.println("Mise à jour : plus aucune version refusée, 'maj installer' peut réinstaller la dernière publiée.");
#endif
  } else if (bas == "bt off" || bas == "bt on") {
#if BLUETOOTH_ACTIF
    btCoupe = (bas == "bt off");
    prefs.putBool("bt_off", btCoupe);
    if (btCoupe == !btDemarre) Console.printf("Bluetooth : déjà %s.\n", btCoupe ? "coupé" : "allumé");
    else if (btCoupe) Console.println("Bluetooth : coupé à partir du prochain démarrage ('reboot') ; sa mémoire sera rendue "
                                      "à la carte. 'bt on' pour annuler. Sécurité : si le relais ne répond plus pendant "
                                      "30 min, le Bluetooth revient au démarrage suivant.");
    else Console.println("Bluetooth : rallumé au prochain démarrage ('reboot').");
#else
    Console.println("Bluetooth désactivé (BLUETOOTH_ACTIF 0).");
#endif
  } else if (bas == "bt appairer") {
#if BLUETOOTH_ACTIF
    ouvrirAppairage();
#else
    Console.println("Bluetooth désactivé (BLUETOOTH_ACTIF 0).");
#endif
  } else if (bas == "bt demarrage on" || bas == "bt demarrage off") {
    btAppairageDemarrage = (bas == "bt demarrage on");
    prefs.putBool("bt_dem", btAppairageDemarrage);
    Console.println(btAppairageDemarrage
      ? "Bluetooth : un nouveau téléphone pourra s'appairer pendant 2 min après chaque mise sous tension."
      : "Bluetooth : nouveau téléphone seulement après 'bt appairer' (câble USB).");
  } else if (bas == "bt liste") {
#if BLUETOOTH_ACTIF
    listerTelephones();
#else
    Console.println("Bluetooth désactivé (BLUETOOTH_ACTIF 0).");
#endif
  } else if (bas.startsWith("bt oublier ")) {
#if BLUETOOTH_ACTIF
    oublierTelephone(bas.substring(11).toInt());
#else
    Console.println("Bluetooth désactivé (BLUETOOTH_ACTIF 0).");
#endif
  } else if (bas == "bt oublier") {
#if BLUETOOTH_ACTIF
    oublierTelephones();
#else
    Console.println("Bluetooth désactivé (BLUETOOTH_ACTIF 0).");
#endif
  } else if (bas == "pertes raz") {
    remettrePertesAZero();
    Console.println("Pertes cumulées remises à zéro.");
  } else if (bas == "vider_file") {
    demandeVider = true;  // c'est la tâche d'envoi qui touche au fichier
    Console.println("Vidage de la file d'attente demandé.");
  } else if (bas == "oublier") {
    prefs.remove("ssid"); prefs.remove("wifi_pwd"); prefs.remove("eap_id");
    prefs.remove("eap_pwd"); prefs.remove("cle");
    for (uint8_t i = 0; i < NB_WIFI_MAX; i++) reseaux[i] = ReseauWifi();
    nbReseaux = 0;
    dernierReseau = -1;
    sauverReseaux();
    definirCle("");
    cleInvalide = false;
#if CONSOLE_DISTANTE
    prefs.remove("relais"); prefs.remove("jeton");
    changerRelais("", "");
#endif
#if BLUETOOTH_ACTIF
    oublierTelephones();
#endif
    relancerWifi(false);
    Console.println("Réseaux Wi-Fi, identifiants, clé, jeton du relais et téléphones effacés de la carte.");
  } else {
    int sp = bas.indexOf(' ');
    Console.printf("Commande inconnue (« %s »). Tapez 'aide', ou 'aide page', 'aide ecran', 'aide wifi'...\n",
                   ((sp < 0) ? bas : bas.substring(0, sp)).substring(0, 20).c_str());
  }
}

// Commande « diag tls » (câble USB) : rejoue des connexions HTTPS en affichant ce que la bibliothèque
// WiFiClientSecure ne montre pas (elle efface tout dès l'échec). AUCUNE donnée n'est envoyée (ni clé, ni mesure,
// ni jeton) : poignée de main seulement, puis fermeture. Mémoire comptée en « 8 bits » : ESP.getFreeHeap() compte
// aussi la mémoire IRAM, inutilisable par mbedTLS.
static void memoireTls(const char* quand) {
  Console.printf("    mémoire %s : utilisable %u (plus grand bloc %u) | réserve HTTPS libre %u/%u | pile restante %u\n",
                 quand, (unsigned)heap_caps_get_free_size(MALLOC_CAP_8BIT | MALLOC_CAP_INTERNAL),
                 (unsigned)heap_caps_get_largest_free_block(MALLOC_CAP_8BIT | MALLOC_CAP_INTERNAL),
                 (unsigned)tamponsTlsLibres(), (unsigned)nbTamponsTls, (unsigned)uxTaskGetStackHighWaterMark(NULL));
}

// bundle == nullptr : SANS vérification (diagnostic seulement, la connexion est fermée aussitôt).
static void essaiTls(const char* hote, const uint8_t* bundle, const char* nom) {
  Console.printf("--- %s\n", nom);
  memoireTls("avant");
  IPAddress ip;
  if (!WiFi.hostByName(hote, ip)) { Console.println("    nom introuvable (DNS)"); return; }
  if (bundle) bundleCourant = bundle;
  sslclient_context* ctx = new sslclient_context;
  ssl_init(ctx);
  ctx->socket = -1;
  ctx->handshake_timeout = 15000;
  int ret = start_ssl_client(ctx, ip, 443, hote, 8000, nullptr, bundle != nullptr, nullptr, nullptr, nullptr, nullptr,
                             bundle == nullptr, nullptr);
  char texte[160];
  if (ret >= 0) {
    Console.printf("    connexion OK (%s, %s)\n", mbedtls_ssl_get_version(&ctx->ssl_ctx), mbedtls_ssl_get_ciphersuite(&ctx->ssl_ctx));
    memoireTls("pendant la connexion");
  } else {
    mbedtls_strerror(ret, texte, sizeof(texte));
    Console.printf("    ÉCHEC %d (-0x%04X) : %s\n", ret, (unsigned)-ret, texte);
  }
  uint32_t drapeaux = mbedtls_ssl_get_verify_result(&ctx->ssl_ctx);
  if (bundle != nullptr && drapeaux != 0 && drapeaux != (uint32_t)-1) {
    char info[300];
    mbedtls_x509_crt_verify_info(info, sizeof(info), "    raison : ", drapeaux);
    Console.printf("    drapeaux 0x%08lx\n%s", (unsigned long)drapeaux, info);
  }
  const mbedtls_x509_crt* c = nullptr;
  if (ctx->ssl_ctx.session_negotiate) c = ctx->ssl_ctx.session_negotiate->peer_cert;
  if (c == nullptr && ctx->ssl_ctx.session) c = ctx->ssl_ctx.session->peer_cert;
  for (int i = 0; c != nullptr && i < 5; c = c->next, i++) {
    if (c->raw.len == 0) continue;
    char sujet[100], emetteur[100];
    mbedtls_x509_dn_gets(sujet, sizeof(sujet), &c->subject);
    mbedtls_x509_dn_gets(emetteur, sizeof(emetteur), &c->issuer);
    Console.printf("    reçu %d : %s | émis par %s | %s %u bits | fin %04d-%02d-%02d\n", i, sujet, emetteur,
                   mbedtls_pk_get_name(&c->pk), (unsigned)mbedtls_pk_get_bitlen(&c->pk),
                   c->valid_to.year, c->valid_to.mon, c->valid_to.day);
  }
  stop_ssl_socket(ctx, nullptr, nullptr, nullptr);
  delete ctx;
  memoireTls("après");
}

void diagnosticTls() {
  if (!reseauOK()) { Console.println("diag tls : pas de Wi-Fi."); return; }
  if (mutexTls && xSemaphoreTake(mutexTls, pdMS_TO_TICKS(20000)) != pdTRUE) {
    Console.println("diag tls : une autre connexion HTTPS est en cours, réessayez.");
    return;
  }
  Console.printf("Diagnostic HTTPS v4 (racines en bundle, version %lu). Aucune donnée n'est envoyée.\n",
                 (unsigned long)FW_VERSION);
  Console.printf("    bundles : AirCarto %u racines (%u octets), relais %u racines (%u octets)\n",
                 (unsigned)(BUNDLE_AIRCARTO[0] << 8 | BUNDLE_AIRCARTO[1]), (unsigned)sizeof(BUNDLE_AIRCARTO),
                 (unsigned)(BUNDLE_TLS[0] << 8 | BUNDLE_TLS[1]), (unsigned)sizeof(BUNDLE_TLS));
  essaiTls("api.aircarto.fr", BUNDLE_AIRCARTO, "1) AirCarto, racines de Let's Encrypt (comme les envois)");
  esp_task_wdt_reset();
  // relais : son nom seulement (https://<nom>/...), jamais le jeton
  String hote = cfgRelais.startsWith("https://") ? cfgRelais.substring(8) : String("");
  int fin = hote.indexOf('/');
  if (fin >= 0) hote = hote.substring(0, fin);
  if (hote.length() > 0 && hote.indexOf(':') < 0) {
    essaiTls(hote.c_str(), BUNDLE_TLS, "2) relais, 10 racines (comme la console à distance)");
  } else {
    Console.println("--- 2) relais : pas d'adresse (set relais au câble USB), essai sauté");
  }
  esp_task_wdt_reset();
  essaiTls("api.aircarto.fr", nullptr, "3) AirCarto SANS vérification (diagnostic seulement)");
  if (mutexTls) xSemaphoreGive(mutexTls);
  Console.printf("Vérifications par bundle depuis le démarrage : %lu (0 = vérification La Bonne M'Air pas branchée)\n",
                 (unsigned long)nbVerifsBundle);
  Console.println("Fin du diagnostic : copie toutes ces lignes.");
}

// Commandes acceptées par Bluetooth et par la console à distance : rien qui touche aux mots de passe, à la clé,
// au jeton, au relais, rien qui efface, rien qui ait un effet durable. Comparaison sur la commande ENTIÈRE (en
// minuscules, espaces réduits). Les commandes « page » (changer la page de l'écran, sans effet durable) passent
// aussi, sous leurs formes exactes (commandePage).
// MÊME LISTE dans relais/src/index.js (COMMANDES_AUTORISEES).
bool commandeAutoriseeADistance(const String &bas) {
  static const char* const AUTORISEES[] = {
    "aide", "help", "status", "verbose on", "verbose off", "reboot",
    "wifi scan", "wifi connect", "wifi rx", "wifi rx 12", "wifi rx 24", "wifi rx 32", "maj", "maj installer", "maj debit", "maj retour", "diag", "diag relais", "diag tls", "plantages",
    "plantages detail", "plantages reseau", "plantages journal", "diag lwip",   // diagnostic des plantages : lecture seule
    "envoi", "envoi reprise",
    "correction", "correction on", "correction off",  // calibrage de l'ÉCRAN : sans effet sur les mesures envoyées
    "bt off", "bt on"   // Bluetooth coupé / rallumé au prochain démarrage (mémoire) ; il revient seul si le relais se tait
  };
  for (const char* a : AUTORISEES) if (bas == a) return true;
  if (bas.startsWith("aide ") || bas.startsWith("help ")) return bas.length() <= 30;   // aide d'un sujet (lecture seule)
  if (bas.startsWith("envoi pause ")) return bas.length() <= 15;   // pause bornée à 30 min (voir executerCommande)
  return commandePage(bas, false);
}

// Bluetooth : il faut un téléphone appairé, à portée de la carte. Il a la liste blanche du relais, plus le réglage
// de l'écran (« lum », « nuit »), refusé au relais : régler l'écran ne se fait pas à distance par le Wi-Fi.
// Aussi « heure » (voir commandeHeure) : la console à distance n'en a pas besoin (le relais donne lui-même l'heure).
bool commandeAutoriseeBluetooth(const String &bas) {
  return commandeAutoriseeADistance(bas) || commandeEcran(bas, false) || commandeHeureForme(bas);
}

// Commande dont la sortie ne doit pas quitter le câble USB (noms de réseaux, identifiant ENT, longueurs...).
bool commandeSensible(const String &bas) {
  return bas == "wifi" || bas.startsWith("wifi ") || bas.startsWith("set ") || bas == "oublier" ||
         (bas.startsWith("bt ") && bas != "bt off" && bas != "bt on");   // bt off / on : rien de sensible à afficher
}

// Limites des commandes à distance (Bluetooth, relais) : rien ne doit pouvoir tourner en boucle.
static const unsigned long ECART_COMMANDES_DISTANTES_MS = 1000UL;    // une commande par seconde (les suivantes attendent)
static const unsigned long ECART_RESEAU_DISTANT_MS      = 30000UL;   // wifi scan / wifi connect / maj : une fois par 30 s
static const unsigned long ECART_REBOOT_DISTANT_MS      = 300000UL;  // reboot : une fois par 5 min
static const unsigned long ECART_DIAG_DISTANT_MS        = 300000UL;  // diag tls (~20 s de connexions) : une fois par 5 min
static const uint32_t      MARQUE_REBOOT_DISTANT        = 0x52454244UL;
// Mémoire RTC : garde sa valeur pendant un redémarrage logiciel (pas après une coupure de courant). Elle dit si
// CE démarrage vient d'un « reboot » demandé à distance : un compteur en RAM repartirait de zéro à chaque redémarrage
// et n'empêcherait pas des redémarrages en boucle. (Pendant l'essai d'une nouvelle version, reboot et maj sont de
// toute façon refusés à distance : un seul redémarrage avant validation la ferait revenir à l'ancienne.)
RTC_NOINIT_ATTR uint32_t rebootDistant;
bool demarreParRebootDistant = false;
unsigned long tDerniereDistante = 0;   // dernière commande à distance exécutée (traiterCommandesAttente)

// Au démarrage (setup) : ce démarrage vient-il d'un reboot demandé à distance ?
void lireRebootDistant() {
  demarreParRebootDistant = (rebootDistant == MARQUE_REBOOT_DISTANT && esp_reset_reason() == ESP_RST_SW);
  rebootDistant = 0;
}

// Refuse une commande à distance trop rapprochée de la précédente du même genre (message, puis false).
bool commandeDistantePermise(const String &bas, const char* origine) {
  // Un délai PAR genre de commande : avant, « maj » (chercher) et « maj installer » partageaient le même délai de
  // 30 s, et « Installer » juste après « Chercher une mise à jour » était refusé alors qu'on n'avait appuyé qu'une fois.
  static unsigned long tWifiDistant = 0, tMajDistant = 0, tInstallDistant = 0;
  unsigned long now = millis();
  bool maj = bas.startsWith("maj");
  bool reseau = bas.startsWith("wifi ") || maj;
  unsigned long &tReseauDistant = bas.startsWith("wifi ") ? tWifiDistant : (bas == "maj installer" ? tInstallDistant : tMajDistant);
#if CONSOLE_DISTANTE
  // Nouvelle version en essai (1 min + un échange avec le relais) : le démarreur de l'ESP32 revient à l'ancienne
  // version au PREMIER redémarrage avant validation. Un reboot à distance pourrait donc annuler toute mise à jour.
  if (otaEnEssai && (bas == "reboot" || maj)) {
    Console.printf("> %s : refusée depuis %s pendant l'essai d'une nouvelle version (réessayez dans 1 min).\n",
                   bas.c_str(), origine);
    return false;
  }
#endif
  if (reseau && tReseauDistant != 0 && now - tReseauDistant < ECART_RESEAU_DISTANT_MS) {
    Console.printf("> %s : refusée depuis %s (une fois par %lu s au plus).\n", bas.c_str(), origine,
                   ECART_RESEAU_DISTANT_MS / 1000UL);
    return false;
  }
  if (bas == "reboot" && demarreParRebootDistant && now < ECART_REBOOT_DISTANT_MS) {
    Console.printf("> reboot : refusé depuis %s (déjà redémarrée à distance il y a moins de %lu min).\n", origine,
                   ECART_REBOOT_DISTANT_MS / 60000UL);
    return false;
  }
  // diag tls : ~20 s de connexions HTTPS pendant lesquelles les envois attendent (mesures gardées) ; sans secret.
  static unsigned long tDiagDistant = 0;
  if (bas == "diag tls") {
    if (tDiagDistant != 0 && now - tDiagDistant < ECART_DIAG_DISTANT_MS) {
      Console.printf("> diag tls : refusée depuis %s (une fois par %lu min au plus).\n", origine, ECART_DIAG_DISTANT_MS / 60000UL);
      return false;
    }
    tDiagDistant = now | 1UL;
  }
  if (reseau) tReseauDistant = now | 1UL;
  if (bas == "reboot") rebootDistant = MARQUE_REBOOT_DISTANT;   // relu au démarrage suivant (lireRebootDistant)
  return true;
}

// Point d'entrée de TOUTES les commandes (USB, Bluetooth, relais).
void executerCommandeSource(const String &cmd, uint8_t source) {
  String bas = cmd;
  normaliserCommande(bas);   // "verbose   on" = "verbose on"
  if (source != SOURCE_USB) {
    const char* origine = (source == SOURCE_BLUETOOTH) ? "Bluetooth" : "console à distance";
    bool permise = (source == SOURCE_BLUETOOTH) ? commandeAutoriseeBluetooth(bas) : commandeAutoriseeADistance(bas);
    if (!permise) { expliquerRefus(bas, source); return; }   // pourquoi, puis l'aide qui va avec
    if (!commandeDistantePermise(bas, origine)) return;
    Console.printf("> %s   (%s)\n", bas.c_str(), origine);
    sourceCommande = source;
    executerCommande(bas);
    sourceCommande = SOURCE_USB;
    return;
  }
  // USB : tout est permis. Seules les commandes de la liste blanche (sans secret) sont recopiées à distance avec ce
  // qu'elles affichent ; toutes les autres restent sur l'USB, y compris une commande mal tapée qui contiendrait un
  // mot de passe (« wfi ent eduroam id MDP »).
  if (commandeSensible(bas) || !commandeAutoriseeADistance(bas)) {
    sortieUsbSeule++;
    executerCommande(cmd);
    sortieUsbSeule--;
    return;
  }
  String echo = "> " + cmd + "   (USB)\n";
  ecrireADistance(echo.c_str());
  executerCommande(cmd);
}

// File des commandes reçues par Bluetooth ou par le relais : déposées par leur tâche, exécutées par loop()
// (comme une commande tapée au clavier, jamais en même temps qu'elle).
#define NB_COMMANDES_ATTENTE 8
struct CommandeAttente { char texte[104]; uint8_t source; };
CommandeAttente commandesAttente[NB_COMMANDES_ATTENTE];
uint8_t nbCommandesAttente = 0;
SemaphoreHandle_t mutexCommandes = NULL;

void deposerCommande(const char* texte, uint8_t source) {
  if (mutexCommandes == NULL) return;
  xSemaphoreTake(mutexCommandes, portMAX_DELAY);
  if (nbCommandesAttente < NB_COMMANDES_ATTENTE) {
    CommandeAttente &c = commandesAttente[nbCommandesAttente++];
    snprintf(c.texte, sizeof(c.texte), "%s", texte);
    c.source = source;
    texte = nullptr;
  }
  xSemaphoreGive(mutexCommandes);
  if (texte != nullptr) LOG("Commande ignorée : déjà %u en attente.\n", (unsigned)NB_COMMANDES_ATTENTE);
}

// Commande sans effet durable ni coût (page de l'écran, aide) : exécutée dès réception, sans attendre son tour d'une
// seconde. Avant, « page suivante » tapée deux fois de suite attendait 1 s de plus à chaque fois : l'écran changeait
// en retard, et parfois après que la rotation était passée d'elle-même à la page suivante (décalage).
static bool commandeImmediate(const char* texte) {
  String bas = texte;
  normaliserCommande(bas);
  return bas == "page" || bas.startsWith("page ") || bas == "aide" || bas == "help" ||
         bas.startsWith("aide ") || bas.startsWith("help ");
}

void traiterCommandesAttente() {
  if (mutexCommandes == NULL || nbCommandesAttente == 0) return;
  CommandeAttente c;
  xSemaphoreTake(mutexCommandes, portMAX_DELAY);
  c = commandesAttente[0];   // la première ne bouge pas tant que loop() ne la retire pas (on n'ajoute qu'à la fin)
  xSemaphoreGive(mutexCommandes);
  // Bluetooth et relais : une commande par seconde au plus (sauf page et aide) ; les suivantes attendent leur tour.
  if (!commandeImmediate(c.texte)) {
    if (tDerniereDistante != 0 && millis() - tDerniereDistante < ECART_COMMANDES_DISTANTES_MS) return;
    tDerniereDistante = millis() | 1UL;
  }
  xSemaphoreTake(mutexCommandes, portMAX_DELAY);
  for (uint8_t i = 1; i < nbCommandesAttente; i++) commandesAttente[i - 1] = commandesAttente[i];
  nbCommandesAttente--;
  xSemaphoreGive(mutexCommandes);
  String cmd = c.texte;
  cmd.trim();
  if (cmd.length() > 0) executerCommandeSource(cmd, c.source);
}

// La ligne en cours de saisie est-elle un mot de passe ? (pour l'afficher en ****)
bool saisieSecrete() {
#if MASQUER_SECRETS
  // on masque ce qui suit le nom du réseau (wifi add) ou l'identifiant (wifi ent)
  String b = ligneSerie;
  b.toLowerCase();
  int nbMots = b.startsWith("wifi add ") ? 3 : (b.startsWith("wifi ent ") ? 4 : 0);
  if (nbMots == 0) return false;
  int pos = 0;
  for (int i = 0; i < nbMots; i++) motSuivant(ligneSerie, pos);
  return pos < (int)ligneSerie.length();
#else
  return false;
#endif
}

// Lecture de la saisie caractère par caractère, avec ÉCHO : la carte renvoie le texte saisi
// (le moniteur PlatformIO n'affiche pas les touches tapées, il les envoie seulement).
// Retour arrière (0x08 / 0x7F) : efface 1 caractère. Ctrl+U (0x15) : efface toute la ligne.
// Les séquences des flèches / Suppr (ESC [ ...) sont ignorées.
void traiterSerie() {
  // On traite tous les caractères reçus depuis le dernier passage.
  while (Serial.available()) {
    char c = (char)Serial.read();

    // séquences d'échappement : on les avale
    if (etatEsc == 1) {
      if (c == '[' || c == 'O') { etatEsc = 2; continue; }
      etatEsc = 0;  // simple Échap : on traite le caractère normalement
    } else if (etatEsc == 2) {
      if ((uint8_t)c >= 0x40 && (uint8_t)c <= 0x7E) etatEsc = 0;  // octet final de la séquence
      continue;
    }
    if (c == 0x1B) { etatEsc = 1; continue; }

    // Touche Entrée : la ligne est terminée, on l'exécute comme une commande.
    if (c == '\r' || c == '\n') {
      if (ligneSerie.length() > 0) {
        String cmd = ligneSerie;
        ligneSerie = "";
        Serial.print("\r\n");  // retour à la ligne après ce qui a été tapé (écho : USB seulement)
        cmd.trim();
        if (cmd.length() > 0) executerCommandeSource(cmd, SOURCE_USB);
      }
    } else if (c == 0x08 || c == 0x7F || c == 0x15) {  // retour arrière | Ctrl+U : efface toute la ligne
      while (ligneSerie.length() > 0) {
        ligneSerie.remove(ligneSerie.length() - 1);
        Serial.print("\b \b");  // recule, efface, recule
        if (c != 0x15) break;     // retour arrière : un seul caractère
      }
    } else if ((uint8_t)c >= 32 && ligneSerie.length() < 120) {
      Serial.write(saisieSecrete() ? '*' : c);  // écho (masqué pour les mots de passe si MASQUER_SECRETS)
      ligneSerie += c;
    }
  }
}

// =====================================================================
// SETUP
// =====================================================================
void setup() {
  // Liaison série avec l'ordinateur (moniteur série à 115200 bauds).
  Serial.begin(115200);
  delay(10);
  Console.printf("\n=== La Bonne M'Air | démarrage : %s (cause %d) ===\n", texteCauseRedemarrage(esp_reset_reason()),
                 (int)esp_reset_reason());
  lireTracePlantage();   // cause 4 (plantage) : où, dans quelle tâche, avec quels appels
  {
    const esp_reset_reason_t r = esp_reset_reason();
    // détail du plantage (registres, tâches, journal réseau) : enregistré en NVS, écrit sur le câble USB ; puis le
    // journal réseau repart de zéro pour ce démarrage
    diagDemarrage(r == ESP_RST_PANIC || r == ESP_RST_INT_WDT || r == ESP_RST_TASK_WDT || r == ESP_RST_WDT, Console);
  }

  mutexEnvoi = xSemaphoreCreateMutex();  // avant tout : loop() et la tâche d'envoi s'en servent
  mutexCommandes = xSemaphoreCreateMutex();   // commandes reçues par Bluetooth / relais
  mutexTls = xSemaphoreCreateMutex();         // une seule connexion HTTPS à la fois (AirCarto / relais)
  hTacheLoop = xTaskGetCurrentTaskHandle();   // setup() et loop() tournent dans la même tâche
  // Réserve HTTPS : avant le Wi-Fi et le Bluetooth, tant que la mémoire est d'un seul tenant.
  if (!reserverTamponsTls())
    Console.println("HTTPS : réserve mémoire impossible avec cette version de mbedTLS (fonctionnement d'avant).");
  else
    LOG("HTTPS : %u tampon(s) de %u octets réservés.\n", (unsigned)nbTamponsTls, (unsigned)TAMPON_TLS_OCTETS);
  heap_caps_register_failed_alloc_callback(echecAllocation);
  xTaskCreatePinnedToCore(tacheSurveillanceMemoire, "memo", 4096, NULL, 1, &hTacheMemo, 0);
  lireCaptureRtc();   // creux sérieux du démarrage précédent (s'il y en a un) : affiché par status
  noterEtapeMem("après réserve");
  lireRebootDistant();                        // ce démarrage vient-il d'un « reboot » demandé à distance ?
#if CONSOLE_DISTANTE
  mutexJournal = xSemaphoreCreateMutex();     // journal à distance
  verifierDemarrageOta();                     // nouvelle version en essai ? (retour à l'ancienne si elle boucle)
#endif
  // Identifiant aléatoire de CE démarrage : permet de savoir si une mesure stockée date du même démarrage (voir calculerAge).
  bootId = esp_random();
  if (bootId == 0) bootId = 1;
  // Identifiant de la carte = son adresse MAC (unique).
  deviceId = lireMac();
  // Relit Wi-Fi, clé du groupe, position de rejeu... enregistrés en mémoire permanente.
  chargerConfig();
  initialiserReperes();   // repères d'heure des démarrages précédents, pertes cumulées (après chargerConfig : prefs ouvert)
  verifierCaEduroam();
  for (uint8_t i = 0; i < nbReseaux; i++)
    if (estEntreprise(i) && caEduroamValide != 1) {
      Console.println("ATTENTION : réseau entreprise sans certificat vérifié (ca_eduroam.h) : un faux point d'accès peut capturer le mot de passe ENT.");
      break;
    }
#if CONSOLE_DISTANTE
  majRelaisConfigure();
  Console.printf("Version du programme : %lu%s\n", (unsigned long)FW_VERSION, otaEnEssai ? " (nouvelle, en essai)" : "");
  Console.printf("Empreinte du programme (ELF SHA256) : %s\n", diagElfSha());
#endif

  // Monte la mémoire flash comme un petit disque (true = la formate si c'est le premier démarrage).
  fsOK = LittleFS.begin(true);
  if (!fsOK) Console.println("Erreur montage LittleFS : pas de stockage hors ligne.");
  // Compte les mesures qui attendent d'être renvoyées : ancien fichier texte (et compactage interrompu par une
  // coupure), puis mesures binaires.
  initialiserBacklog();
  initialiserStockageBinaire();
  Console.printf("Mesures en attente d'envoi : %u", (unsigned)nbLignesAttente);
  if (nbAttenteTexte > 0) Console.printf(" (dont %u à l'ancien format texte, renvoyées en premier)", (unsigned)nbAttenteTexte);
  Console.println();
  if (rebootMemoire[0] == MARQUE_REBOOT_MEMOIRE && esp_reset_reason() == ESP_RST_SW)
    Console.printf("Redémarrage précédent : récupération mémoire (aucune connexion HTTPS possible depuis %lu min, libre %lu, "
                   "plus grand bloc %lu octets). Si cela revient pendant les rattrapages : 'bt off' rend la mémoire du Bluetooth.\n",
                   (unsigned long)rebootMemoire[3], (unsigned long)rebootMemoire[1], (unsigned long)rebootMemoire[2]);
  rebootMemoire[0] = 0;

  // Broche de détection secteur (entrée seule) : on lit aussi l'état de départ.
  pinMode(PIN_SECTEUR, INPUT);
  if (DETECTION_SECTEUR_ACTIVE) {
    estSurSecteur = digitalRead(PIN_SECTEUR);
    etatCandidat = estSurSecteur;
  }
#if PIN_BOUTON >= 0
  pinMode(PIN_BOUTON, INPUT_PULLUP);
#endif
#if PIN_BUZZER >= 0
  pinMode(PIN_BUZZER, OUTPUT);
  digitalWrite(PIN_BUZZER, LOW);
#endif

  // Écran : initialisation, couleurs, luminosité, puis écran d'accueil (~1,3 s).
  noterEtapeMem("avant écran");
  setupDisplay();
  display.setTextWrap(false);
  initialiserCouleurs();
  majLuminosite();
#if BLUETOOTH_ACTIF
  // Bluetooth AVANT le Wi-Fi : la radio est partagée. Démarré pendant le scan ou la connexion (comme avant), il
  // coupait la radio au mauvais moment et le 1er essai Wi-Fi du démarrage échouait.
  // Coupé (« bt off ») : jamais démarré, et la mémoire réservée au contrôleur Bluetooth est rendue au tas (possible
  // seulement avant tout démarrage du Bluetooth, et définitif jusqu'au redémarrage suivant).
  if (btCoupe) {
    uint32_t avant = heap_caps_get_free_size(MALLOC_CAP_8BIT | MALLOC_CAP_INTERNAL);
    esp_err_t e = esp_bt_controller_mem_release(ESP_BT_MODE_BTDM);
    Console.printf("Bluetooth coupé ('bt on' pour le rallumer) : %s, mémoire utilisable %u -> %u octets.\n",
                   e == ESP_OK ? "mémoire rendue" : "mémoire non rendue",
                   (unsigned)avant, (unsigned)heap_caps_get_free_size(MALLOC_CAP_8BIT | MALLOC_CAP_INTERNAL));
  } else {
    initialiserBluetooth();
  }
#endif

  // Lance la connexion Wi-Fi en arrière-plan (scan puis meilleur réseau connu) : le programme n'attend pas. Lancée
  // AVANT l'animation de démarrage, qui la fait avancer (attendreSplash) ; l'écran montre ensuite le résultat.
  noterEtapeMem("après Bluetooth");
  initialiserWiFi();
  diagApresWifiInit();   // journal réseau du diagnostic : événements Wi-Fi
  if (!cleOK()) Console.println("Clé du groupe absente : les mesures seront gardées en mémoire. Tapez 'aide'.");

  noterEtapeMem("après Wi-Fi");
  afficherSplash();  // écran d'accueil : logo animé LA BONNE M'AIR (~7 s, pendant que le Wi-Fi se connecte)

  // NextPM : Modbus, 8E1 (parité paire !), adresse 1
  nextpmSerial.begin(115200, SERIAL_8E1, NEXTPM_RX, NEXTPM_TX);
  nextpm.begin(1, nextpmSerial);

#if MHZ_ACTIVE
  // MH-Z19C : liaison série à 9600 bauds ; l'auto-calibration (ABC) recale seule le zéro à 400 ppm.
  Serial2.begin(9600, SERIAL_8N1, MHZ_RX, MHZ_TX);
  mhz.begin(Serial2);
  mhz.autoCalibration(MHZ_ABC);  // ABC : 0 si la pièce n'est jamais aérée
#endif

  // Watchdog : la carte redémarre toute seule si loop() reste bloquée 60 s
  esp_task_wdt_init(WDT_TIMEOUT_S, true);
  esp_task_wdt_add(NULL);
#if AIRCARTO_HTTPS
  // HTTPS vers AirCarto : seules les racines de Let's Encrypt sont acceptées (BUNDLE_AIRCARTO), le nom
  // api.aircarto.fr et la date du certificat sont vérifiés ; poignée de main 10 s au plus.
  clientAircarto.racines(BUNDLE_AIRCARTO);   // racines de Let's Encrypt seulement
  clientAircarto.setHandshakeTimeout(10);
#endif
  // réseau + fichier hors ligne, cœur 1 comme loop(). Piles ajustées le 20/12 d'après « status » (pile libre au plus
  // bas, après une poignée de main HTTPS complète dans chaque tâche) : envoi 4,7 Ko utilisés, relais 6,1 Ko ; avant
  // 12 Ko chacune. Marge gardée : ~4 Ko. Si « pile libre au plus bas » descend sous 1500 octets, les ré-agrandir.
  // Le 20/12 (2e réglage) : envoi 9 Ko -> 8 Ko (4,7 Ko utilisés au plus, marge 3,5 Ko). Le relais garde 10 Ko : la
  // mise à jour (GitHub + vérification de la signature) passe par lui et n'a pas encore été mesurée.
  xTaskCreatePinnedToCore(tacheEnvoi, "envoi", 8192, NULL, 1, &hTacheEnvoi, 1);
#if CONSOLE_DISTANTE
  xTaskCreatePinnedToCore(tacheRelais, "relais", 10240, NULL, 1, &hTacheRelais, 0); // console à distance + mise à jour (HTTPS)
#endif

  noterEtapeMem("fin du démarrage");
  aTransition = true;  // fondu (court) du logo vers la première page
  fonduCourt = true;
  afficher();          // première page : CO2 en préchauffage
  Console.println("Prêt. Tapez 'aide' pour la liste des commandes.");
}

// =====================================================================
// LOOP
// =====================================================================
// loop() tourne sans arrêt sur le cœur 1. Chaque travail ci-dessous se déclenche quand son délai est écoulé.
// L'envoi au serveur n'est PAS ici : il est fait par tacheEnvoi, pour ne jamais figer l'écran.
void loop() {
  unsigned long now = millis();
  esp_task_wdt_reset();

  // À chaque tour : commandes tapées (USB), reçues (Bluetooth, relais), coupure de courant, bouton.
  traiterSerie();
  traiterCommandesAttente();
  appliquerCalibrageRecu();   // calibrage arrivé par le relais : appliqué entre deux dessins
  // Une commande vient peut-être de poser des horloges (tPage de « page ... ») : l'heure lue en début de tour est
  // alors en retard sur elles, et « now - tPage » (non signé) vaudrait ~4 milliards : la rotation avançait aussitôt
  // d'une page, décalant ou annulant la page demandée.
  now = millis();
#if BLUETOOTH_ACTIF
  btEnvoyer(now);
  surveillerBluetoothCoupe(now);
#endif
  surveillerSecteur(now);
#if PIN_BOUTON >= 0
  surveillerBouton(now);
#endif

  // À chaque tour : connexion Wi-Fi (machine à états, jamais bloquante).
  gererWiFi(now);

  // Toutes les 15 s : Wi-Fi absent depuis trop longtemps ? mémoire libre ?
  if (now - tReseau >= INTERVALLE_RESEAU_MS) {
    tReseau = now;
    surveillerWifiLongue(now);
    surveillerEnvois(now);
    verifierMemoire();
    memoriserHeureRtc();   // repère de l'heure pour dater un éventuel plantage (mémoire RTC, pas de flash)
    if (heureValide()) noterRepereCeDemarrage();   // une fois : dater les mesures sans heure même après un redémarrage
    sauverPertesSiBesoin(now);                     // pertes cumulées : au plus une écriture par minute
#if CONSOLE_DISTANTE
    // résumé du plantage précédent, une fois, dans la console à distance (au démarrage, seul le câble USB l'a reçu) :
    // après 1 min, quand le journal à distance a de la place
    diagSurveiller(relaisConfigure && now > 60000UL && journalLong < JOURNAL_TAILLE / 3, Console);
#endif
  }

  // Chaque seconde : lecture des capteurs, puis mise à jour des moyennes et des pics.
  if (now - tLecture >= INTERVALLE_LECTURE_MS) {
    noterFinDemarrage();   // fin de ce démarrage en mémoire RTC (lien avec le suivant après un redémarrage logiciel)
    tLecture = now;
    lireCapteurs();
    accumulerLectures();
    verifierAlertes(now);   // polluant hors norme : saut immédiat sur sa page + éclair
    aRedessiner = true;
  }

  // Toutes les minutes : une barre de plus dans l'histogramme CO2.
  if (now - tHist >= INTERVALLE_HIST_MS) {
    tHist = now;
    ajouterHistorique();
  }

  // Toutes les 10 s en direct (voir periodeMesureMs pour les autres cas) : la moyenne de la période
  // est prête, on la dépose pour l'envoi (en direct, calée sur le créneau du serveur : voir mesureDue).
  if (mesureDue(now, tPeriode)) {
    tPeriode = now;
    finaliserPeriode();
  }

  // Toutes les 5 s (3 s pour la page ÉTAT) : page suivante de l'écran, avec un fondu
  // (en pause pendant l'écran de connexion Wi-Fi, le code Bluetooth et la mise à jour : la page reste fixe,
  // sans fondu ni redessin toutes les 5 s, et la rotation reprend où elle en était).
  if (ecranWifiActif() || ecranSpecialActif()) tPage = now;
  maintenirPageFigee(now);   // « page fixe » : la rotation ne repart pas (les alertes passent quand même)
  if ((long)(now - tPage) >= (long)dureePage()) {   // signé : un tPage posé après « now » ne déclenche rien
    tPage = now;
    pageSuivante();
  }

  animer(now);  // animations (défilement, chiffres, yeux, préchauffage) : demande un redessin si besoin

  // Code Bluetooth ou progression d'une mise à jour : redessin dès que ça change (ou que ça disparaît)
  static uint32_t signatureSpeciale = 0;
  uint32_t sig = ecranSpecialActif() ? (codeAppairage ^ ((uint32_t)majProgression << 24) ^ (majFige() ? 0x00800000UL : 0UL)) + 1 : 0;
  if (sig != signatureSpeciale) {
    if (sig == 0) { aTransition = true; fonduCourt = true; }   // code / mise à jour finis : retour en douceur (~0,15 s)
    signatureSpeciale = sig;
    aRedessiner = true;
  }

  // Un seul redessin, même si lecture + changement de page + animation tombent ensemble
  if (aRedessiner) {
    aRedessiner = false;
    afficher();
  }

  // Toutes les 10 s : ajuste la luminosité (jour / nuit / batterie).
  if (now - tLumi >= INTERVALLE_LUMI_MS) {
    tLumi = now;
    majLuminosite();
  }

#if PIN_BUZZER >= 0
  gererBuzzer(now);
#endif

  // Petite pause : laisse respirer le processeur (et le Wi-Fi) entre deux tours.
  delay(20);
}