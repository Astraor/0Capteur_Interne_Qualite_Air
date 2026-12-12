// Diagnostic des plantages : voir diag_plantage.h.
//
// Règles suivies pour ne pas dégrader la stabilité :
//  - le code appelé au plantage est en IRAM, ne fait aucune allocation, ne prend aucun verrou, ne lit la mémoire qu'à
//    des adresses vérifiées (mémoire de données interne, alignée) et n'appelle de fonction en flash que si le cache
//    flash est actif ; un second plantage pendant la capture est évité par un drapeau ;
//  - les fonctions lwIP « enveloppées » font exactement le même appel qu'avant ; elles notent seulement quelques mots
//    en mémoire RTC sous un verrou de quelques instructions, sans allocation ni écriture en flash ;
//  - mémoire : ~2,8 Ko de RTC (pas de mémoire vive), 1 tampon temporaire de ~2,8 Ko au démarrage qui suit un plantage
//    et pendant les commandes d'affichage, rendu aussitôt.
#include "diag_plantage.h"
#include <WiFi.h>
#include <Preferences.h>
#include <esp_timer.h>
#include <esp_ota_ops.h>
#include <esp_spi_flash.h>
#include <esp_heap_caps.h>
#include <esp_core_dump.h>
#include <esp_partition.h>
#include <freertos/FreeRTOS.h>
#include <freertos/task.h>
#include <freertos/task_snapshot.h>
#include <xtensa/xtensa_context.h>
#include <lwip/netif.h>
#include <lwip/udp.h>
#include <lwip/dns.h>
#include <lwip/dhcp.h>
#include <lwip/timeouts.h>
#include <lwip/pbuf.h>
#include <stddef.h>

// Le cadre d'exception est lu mot par mot (copie brute) : on vérifie ici la place de chaque registre.
static_assert(offsetof(XtExcFrame, pc) == 1 * 4 && offsetof(XtExcFrame, a0) == 3 * 4 && offsetof(XtExcFrame, a1) == 4 * 4 &&
              offsetof(XtExcFrame, sar) == 19 * 4 && offsetof(XtExcFrame, exccause) == 20 * 4 &&
              offsetof(XtExcFrame, excvaddr) == 21 * 4 && offsetof(XtExcFrame, lcount) == 24 * 4, "cadre d'exception Xtensa inattendu");

// ======================================================================================================================
// Structures gardées en mémoire RTC
// ======================================================================================================================
static const uint16_t FORMAT_DIAG = 3;           // à changer si une structure ci-dessous change (NVS : lecture refusée sinon)

// Événements du journal réseau
enum TypeEvt : uint8_t {
  EV_RIEN = 0,
  EV_WIFI_START, EV_WIFI_STOP, EV_WIFI_ASSOCIE, EV_WIFI_DECO, EV_IP_OBTENUE, EV_IP_PERDUE, EV_SCAN_FIN,
  EV_COUPURE_DEBUT, EV_COUPURE_FIN, EV_WIFI_BEGIN, EV_SCAN_LANCE, EV_WIFI_PERDU, EV_RECONNEXION_SERVEUR,
  EV_CONNEXION_REUSSIE, EV_TLS_PRIS, EV_TLS_RENDU,
  EV_NETIF_UP, EV_NETIF_DOWN, EV_NETIF_ADRESSE, EV_NETIF_RETIREE,
  EV_DHCP_START, EV_DHCP_STOP, EV_DHCP_RELEASE, EV_DHCP_CLEANUP,
  EV_DNS_APPEL, EV_UDP_ENVOI, EV_UDP_ERREUR, EV_HORS_TIT,
  EV_NB
};
static const char* const NOMS_EVT[EV_NB] = {
  "?", "wifi start", "wifi stop", "wifi associé", "wifi déconnecté", "IP obtenue", "IP perdue", "scan fini",
  "coupure début", "coupure fin", "WiFi.begin", "scan lancé", "wifi perdu (gererWiFi)", "reconnexion (serveur muet)",
  "connexion réussie", "verrou HTTPS pris", "verrou HTTPS rendu",
  "netif up", "netif down", "netif adresse", "netif retirée",
  "dhcp start", "dhcp stop", "dhcp release", "dhcp cleanup",
  "DNS appel", "UDP envoi", "UDP erreur", "appel lwIP hors tiT"
};
static const char* const NOMS_COUPURE[COUPURE_NB] = {
  "?", "lancerConnexion", "lancerScan", "finTentatives", "relancerWifi (aucun réseau)", "échec de connexion"
};

struct Evt {                 // 16 octets
  uint32_t ms;               // instant (ms depuis le démarrage, même base que millis())
  uint32_t val;              // valeur (adresse IP, appelant, raison...)
  uint16_t arg;              // argument court (port, raison, code)
  uint8_t  type;             // TypeEvt
  uint8_t  coeur;
  char     tache[4];         // 4 premiers caractères du nom de la tâche qui agit
};

// Fonctions lwIP observées (envois UDP, DNS, appels hors tiT)
enum FonctionLwip : uint8_t { F_UDP_SENDTO = 1, F_UDP_SENDTO_IF, F_DNS_GETHOSTBYNAME, F_SYS_TIMEOUT, F_SYS_UNTIMEOUT,
                              F_DHCP, F_NETIF, F_UDP_SENDTO_IF_SRC, F_NB };
static const char* const NOMS_FONCTION[F_NB] = { "?", "udp_sendto", "udp_sendto_if", "dns_gethostbyname", "sys_timeout",
                                                 "sys_untimeout", "dhcp_*", "netif_*", "udp_sendto_if_src" };

struct EnvoiUdp {            // un envoi UDP (en cours ou dernier fini), par cœur
  uint32_t ms, pcb, p, pNext, dstIp, netif, netifIp, appelant;
  uint16_t dstPort, portLocal, totLen, len;
  uint8_t  ref, netifFlags, fonction, actif;
  int8_t   err;
  char     tache[4];
  uint8_t  pad[3];
};
struct AppelDns {            // une résolution DNS (dns_gethostbyname), par cœur
  uint32_t ms, appelant;
  int8_t   err;
  uint8_t  actif;
  char     tache[4];
  char     verrouTls[4];     // tâche qui tenait alors le verrou HTTPS (vide : personne)
  char     hote[22];
};
struct HorsTit {             // appels au cœur de lwIP faits par une autre tâche que tiT
  uint32_t total;
  uint16_t parFonction[F_NB];
  uint32_t dernierMs, dernierAppelant, dernierArg;
  uint8_t  dernierFonction, pad[3];
  char     dernierTache[4];
};

static const uint8_t NB_EVTS = 48;
struct JournalRtc {
  uint32_t magie;
  uint32_t total;                   // événements notés depuis le démarrage (le journal garde les NB_EVTS derniers)
  Evt      evts[NB_EVTS];
  Evt      derniers[EV_NB];         // le dernier de chaque sorte (même ceux sortis du journal)
  EnvoiUdp udpEnCours[2], udpDernier[2];
  AppelDns dnsEnCours[2], dnsDernier[2];
  HorsTit  horsTit;
  char     verrouTls[4];            // tâche qui tient le verrou HTTPS en ce moment
};

// Pile des appels d'une tâche au moment du plantage
static const uint8_t NB_TACHES = 16, PROF_TACHE = 8, PROF_FAUTIVE = 32, MOTS_PILE = 48;
enum EtatTache : uint8_t { T_ATTENTE = 1, T_AUTRE_COEUR = 2, T_FAUTIVE = 3, T_PRETE = 4 };
struct TacheTrace {          // 48 octets
  char     nom[10];
  uint8_t  etat, n;
  uint16_t pileLibre;        // marge de pile la plus basse jamais vue (octets)
  uint8_t  priorite, pad;
  uint32_t bt[PROF_TACHE];
};
struct PaniqueRtc {
  uint32_t magie, somme;
  uint32_t fwVersion;
  uint8_t  elfSha[8];
  uint64_t us;                      // instant du plantage (µs depuis le démarrage)
  uint32_t regs[25];                // cadre d'exception : exit, pc, ps, a0..a15, sar, exccause, excvaddr, lbeg, lend, lcount
  uint32_t coeur, cacheOk, libre, libreMin, plusGrandBloc;
  char     tache[16], autreCoeur[16];
  uint32_t nbAppels;
  uint32_t appels[PROF_FAUTIVE];    // tâche fautive : 1re = pc, puis adresses d'appel (retour - 3), comme esp_backtrace
  uint32_t pileDebut;               // adresse du premier mot copié
  uint32_t pile[MOTS_PILE];         // pile de la tâche fautive à partir de sp - 16
  // interface réseau par défaut (netif_default) au plantage
  uint32_t netif, netifIp, netifMasque, netifPasserelle, dhcp;
  uint8_t  netifFlags, netifNum, dhcpEtat, dhcpEssais, nbNetif, pad[3];
  char     netifNom[4];
  uint32_t nbTaches;
  TacheTrace taches[NB_TACHES];
};

// Ce qui est gardé en NVS (et relu par les commandes)
struct DetailPlantage {
  uint16_t format, raison;          // FORMAT_DIAG, esp_reset_reason du démarrage qui a suivi
  uint32_t fwVersionDemarrage;      // version qui a relu (normalement la même)
  uint8_t  paniqueValide, journalValide, pad[2];
  PaniqueRtc panique;
  JournalRtc journal;
};

static const uint32_t MAGIE_JOURNAL = 0x4A524E31UL;   // « JRN1 »
static const uint32_t MAGIE_PANIQUE = 0x50414E33UL;   // « PAN3 »
static RTC_NOINIT_ATTR JournalRtc rtcJournal;
static RTC_NOINIT_ATTR PaniqueRtc rtcPanique;
static RTC_NOINIT_ATTR TaskSnapshot_t rtcInstantanes[NB_TACHES + 8];   // brouillon du plantage (pas de pile utilisée)

static portMUX_TYPE verrouDiag = portMUX_INITIALIZER_UNLOCKED;
static volatile bool journalActif = false;        // vrai une fois le journal remis à zéro (setup)
static DRAM_ATTR uint8_t elfShaRam[8];            // copie en RAM : lue au plantage sans passer par la flash
static char elfShaTexte[17] = "";
static bool detailAAfficher = false;              // plantage relu au démarrage, pas encore montré à distance
static DRAM_ATTR volatile bool dansPanique = false;

#if !defined(FW_VERSION) && __has_include("version_fw.h")
#include "version_fw.h"   // (fabriqué par outils/ota.py à chaque compilation)
#endif
#ifndef FW_VERSION
#define FW_VERSION 0UL
#endif

// ======================================================================================================================
// Petits outils
// ======================================================================================================================
static inline bool IRAM_ATTR adresseDonnees(uint32_t a, uint32_t taille) {     // mémoire interne de données, alignée
  return a >= 0x3FFAE000UL && a <= 0x40000000UL - taille && (a & 3) == 0;
}
static inline bool IRAM_ATTR pileSaine(uint32_t sp) {                        // comme esp_stack_ptr_is_sane
  return sp >= 0x3FFAE010UL && sp <= 0x3FFFFFF0UL && (sp & 0xF) == 0;
}
static inline bool IRAM_ATTR adresseCode(uint32_t pc) {                      // ROM, IRAM, flash (IROM)
  return pc >= 0x40000000UL && pc < 0x40400000UL;
}
static inline uint32_t IRAM_ATTR adresseRetour(uint32_t ra) {                // a0 : 2 bits de fenêtre en tête
  return ((ra & 0x3FFFFFFFUL) | 0x40000000UL) - 3;
}
static uint32_t IRAM_ATTR sommeOctets(const void* d, size_t n) {
  const uint8_t* b = (const uint8_t*)d;
  uint32_t h = 2166136261UL;
  for (size_t i = 0; i < n; i++) h = (h ^ b[i]) * 16777619UL;
  return h;
}
static uint32_t IRAM_ATTR sommePanique(const PaniqueRtc* p) {
  return sommeOctets((const uint8_t*)p + offsetof(PaniqueRtc, fwVersion), sizeof(PaniqueRtc) - offsetof(PaniqueRtc, fwVersion));
}
static inline void IRAM_ATTR copierNom(char* dst, size_t taille, const char* src) {
  size_t i = 0;
  if (src) for (; i < taille - 1 && src[i]; i++) dst[i] = src[i];
  for (; i < taille; i++) dst[i] = 0;
}
static inline uint32_t maintenantMs() { return (uint32_t)(esp_timer_get_time() / 1000LL); }

// Pile des appels à partir d'un pc, du registre de retour a0 et de la pile a1 (fenêtres Xtensa déjà vidées sur la pile).
// Même méthode qu'esp_backtrace : l'adresse de retour et la pile de l'appelant sont sous la pile courante (sp-16, sp-12).
static uint8_t IRAM_ATTR remonterAppels(uint32_t pc, uint32_t a0, uint32_t sp, uint32_t* sortie, uint8_t max, bool premierEstPc) {
  uint8_t n = 0;
  if (max == 0) return 0;
  sortie[n++] = premierEstPc ? pc : adresseRetour(pc);
  uint32_t suivant = a0;
  while (n < max) {
    if (suivant == 0 || !pileSaine(sp)) break;
    const uint32_t p = adresseRetour(suivant);
    if (!adresseCode(p)) break;
    sortie[n++] = p;
    const uint32_t sp2 = *(volatile uint32_t*)(sp - 12);
    suivant = *(volatile uint32_t*)(sp - 16);
    if (sp2 <= sp) break;            // la pile doit monter vers l'appelant
    sp = sp2;
  }
  return n;
}

// ======================================================================================================================
// Journal réseau
// ======================================================================================================================
static void nomTache4(char* dst) {
  const char* t = (xTaskGetSchedulerState() == taskSCHEDULER_RUNNING) ? pcTaskGetTaskName(NULL) : "boot";
  bool fin = (t == nullptr);
  for (uint8_t i = 0; i < 4; i++) { if (!fin && t[i] == 0) fin = true; dst[i] = fin ? 0 : t[i]; }
}
static inline bool tacheEstTiT() {
  if (xTaskGetSchedulerState() != taskSCHEDULER_RUNNING) return false;
  const char* t = pcTaskGetTaskName(NULL);
  return t && t[0] == 't' && t[1] == 'i' && t[2] == 'T' && t[3] == 0;
}
// dansJournal = false : seulement « le dernier de chaque sorte » (événements fréquents, pour ne pas user le journal)
static void noterEvt(uint8_t type, uint16_t arg, uint32_t val, bool dansJournal = true) {
  if (!journalActif || type >= EV_NB || xPortInIsrContext()) return;
  Evt e;
  e.ms = maintenantMs(); e.val = val; e.arg = arg; e.type = type; e.coeur = (uint8_t)xPortGetCoreID();
  nomTache4(e.tache);
  portENTER_CRITICAL(&verrouDiag);
  if (dansJournal) { rtcJournal.evts[rtcJournal.total % NB_EVTS] = e; rtcJournal.total++; }
  rtcJournal.derniers[type] = e;
  portEXIT_CRITICAL(&verrouDiag);
}
static uint32_t ip4De(const ip_addr_t* a) {
  if (a == nullptr || !adresseDonnees((uint32_t)a, sizeof(ip_addr_t))) return 0;
  return IP_IS_V4(a) ? ip_2_ip4(a)->addr : 0xFFFFFFFFUL;   // FFFFFFFF : adresse IPv6
}
static void noterHorsTit(uint8_t fonction, uint32_t appelant, uint32_t arg) {
  if (!journalActif || xPortInIsrContext() || xTaskGetSchedulerState() != taskSCHEDULER_RUNNING) return;
  if (tacheEstTiT()) return;
  char t[4]; nomTache4(t);
  const uint32_t ms = maintenantMs();
  portENTER_CRITICAL(&verrouDiag);
  HorsTit& h = rtcJournal.horsTit;
  h.total++;
  if (fonction < F_NB && h.parFonction[fonction] < 0xFFFF) h.parFonction[fonction]++;
  h.dernierMs = ms; h.dernierAppelant = appelant; h.dernierArg = arg; h.dernierFonction = fonction;
  memcpy(h.dernierTache, t, 4);
  portEXIT_CRITICAL(&verrouDiag);
  // dans le journal aussi, sauf DNS (déjà noté par son propre événement, avec la même tâche)
  if (fonction != F_DNS_GETHOSTBYNAME) noterEvt(EV_HORS_TIT, fonction, appelant);
}

// ----------------------------------------------------------------------------------------------------------------------
// Fonctions lwIP enveloppées (platformio.ini : -Wl,--wrap=...). Chacune appelle la vraie avec les mêmes arguments.
// ----------------------------------------------------------------------------------------------------------------------
extern "C" {
err_t __real_udp_sendto(struct udp_pcb* pcb, struct pbuf* p, const ip_addr_t* dst_ip, u16_t dst_port);
err_t __real_udp_sendto_if(struct udp_pcb* pcb, struct pbuf* p, const ip_addr_t* dst_ip, u16_t dst_port, struct netif* netif);
err_t __real_udp_sendto_if_src(struct udp_pcb* pcb, struct pbuf* p, const ip_addr_t* dst_ip, u16_t dst_port, struct netif* netif,
                               const ip_addr_t* src_ip);
err_t __real_dns_gethostbyname(const char* hostname, ip_addr_t* addr, dns_found_callback found, void* callback_arg);
void  __real_sys_timeout(u32_t msecs, sys_timeout_handler handler, void* arg);
void  __real_sys_untimeout(sys_timeout_handler handler, void* arg);
err_t __real_dhcp_start(struct netif* netif);
void  __real_dhcp_stop(struct netif* netif);
err_t __real_dhcp_release(struct netif* netif);
void  __real_dhcp_cleanup(struct netif* netif);
void  __real_netif_set_up(struct netif* netif);
void  __real_netif_set_down(struct netif* netif);
void  __real_netif_remove(struct netif* netif);
void  __real_netif_set_addr(struct netif* netif, const ip4_addr_t* ipaddr, const ip4_addr_t* netmask, const ip4_addr_t* gw);
}

static void debutEnvoiUdp(uint8_t fonction, struct udp_pcb* pcb, struct pbuf* p, const ip_addr_t* dst, u16_t port,
                          struct netif* netif, uint32_t appelant) {
  EnvoiUdp e;
  memset(&e, 0, sizeof(e));
  e.ms = maintenantMs(); e.pcb = (uint32_t)pcb; e.p = (uint32_t)p; e.dstIp = ip4De(dst); e.dstPort = port;
  e.appelant = appelant; e.fonction = fonction; e.actif = 1;
  if (adresseDonnees((uint32_t)pcb, sizeof(struct udp_pcb))) e.portLocal = pcb->local_port;
  if (adresseDonnees((uint32_t)p, sizeof(struct pbuf))) {
    e.pNext = (uint32_t)p->next; e.totLen = p->tot_len; e.len = p->len; e.ref = p->ref;
  }
  struct netif* n = netif ? netif : netif_default;   // udp_sendto : l'interface sera choisie par ip_route (défaut ici)
  e.netif = (uint32_t)n;
  if (adresseDonnees((uint32_t)n, sizeof(struct netif))) { e.netifFlags = n->flags; e.netifIp = ip4De(&n->ip_addr); }
  nomTache4(e.tache);
  const uint8_t c = (uint8_t)xPortGetCoreID();
  portENTER_CRITICAL(&verrouDiag);
  rtcJournal.udpEnCours[c] = e;
  portEXIT_CRITICAL(&verrouDiag);
  noterEvt(EV_UDP_ENVOI, port, e.dstIp);
}
static void finEnvoiUdp(err_t r) {
  const uint8_t c = (uint8_t)xPortGetCoreID();
  portENTER_CRITICAL(&verrouDiag);
  rtcJournal.udpEnCours[c].err = (int8_t)r;
  rtcJournal.udpEnCours[c].actif = 0;
  rtcJournal.udpDernier[c] = rtcJournal.udpEnCours[c];
  portEXIT_CRITICAL(&verrouDiag);
  if (r != ERR_OK) noterEvt(EV_UDP_ERREUR, (uint16_t)(int16_t)r, 0);
}

extern "C" {
err_t __wrap_udp_sendto(struct udp_pcb* pcb, struct pbuf* p, const ip_addr_t* dst_ip, u16_t dst_port) {
  const uint32_t appelant = adresseRetour((uint32_t)__builtin_return_address(0));
  if (!journalActif) return __real_udp_sendto(pcb, p, dst_ip, dst_port);
  noterHorsTit(F_UDP_SENDTO, appelant, dst_port);
  debutEnvoiUdp(F_UDP_SENDTO, pcb, p, dst_ip, dst_port, nullptr, appelant);
  const err_t r = __real_udp_sendto(pcb, p, dst_ip, dst_port);
  finEnvoiUdp(r);
  return r;
}
err_t __wrap_udp_sendto_if(struct udp_pcb* pcb, struct pbuf* p, const ip_addr_t* dst_ip, u16_t dst_port, struct netif* netif) {
  const uint32_t appelant = adresseRetour((uint32_t)__builtin_return_address(0));
  if (!journalActif) return __real_udp_sendto_if(pcb, p, dst_ip, dst_port, netif);
  noterHorsTit(F_UDP_SENDTO_IF, appelant, dst_port);
  debutEnvoiUdp(F_UDP_SENDTO_IF, pcb, p, dst_ip, dst_port, netif, appelant);
  const err_t r = __real_udp_sendto_if(pcb, p, dst_ip, dst_port, netif);
  finEnvoiUdp(r);
  return r;
}
// DHCP (dhcp_discover, dhcp_select) appelle directement udp_sendto_if_src. (L'appel interne de udp_sendto_if vers
// udp_sendto_if_src, dans le même fichier de lwIP, n'est pas enveloppé : un envoi n'est jamais noté deux fois.)
err_t __wrap_udp_sendto_if_src(struct udp_pcb* pcb, struct pbuf* p, const ip_addr_t* dst_ip, u16_t dst_port, struct netif* netif,
                               const ip_addr_t* src_ip) {
  const uint32_t appelant = adresseRetour((uint32_t)__builtin_return_address(0));
  if (!journalActif) return __real_udp_sendto_if_src(pcb, p, dst_ip, dst_port, netif, src_ip);
  noterHorsTit(F_UDP_SENDTO_IF_SRC, appelant, dst_port);
  debutEnvoiUdp(F_UDP_SENDTO_IF_SRC, pcb, p, dst_ip, dst_port, netif, appelant);
  const err_t r = __real_udp_sendto_if_src(pcb, p, dst_ip, dst_port, netif, src_ip);
  finEnvoiUdp(r);
  return r;
}
// Arduino-ESP32 2.0.x (WiFiGenericClass::hostByName) appelle dns_gethostbyname directement depuis la tâche qui
// demande la connexion (envoi, relais, loopTask), hors de tiT : c'est noté (« appels lwIP hors tiT »).
err_t __wrap_dns_gethostbyname(const char* hostname, ip_addr_t* addr, dns_found_callback found, void* callback_arg) {
  const uint32_t appelant = adresseRetour((uint32_t)__builtin_return_address(0));
  if (!journalActif) return __real_dns_gethostbyname(hostname, addr, found, callback_arg);
  noterHorsTit(F_DNS_GETHOSTBYNAME, appelant, 0);
  AppelDns d;
  memset(&d, 0, sizeof(d));
  d.ms = maintenantMs(); d.appelant = appelant; d.actif = 1;
  nomTache4(d.tache);
  if (hostname) strncpy(d.hote, hostname, sizeof(d.hote) - 1);
  uint32_t debut4 = 0;
  if (hostname) for (uint8_t i = 0; i < 4 && hostname[i]; i++) debut4 |= (uint32_t)(uint8_t)hostname[i] << (8 * i);
  const uint8_t c = (uint8_t)xPortGetCoreID();
  portENTER_CRITICAL(&verrouDiag);
  memcpy(d.verrouTls, rtcJournal.verrouTls, 4);
  rtcJournal.dnsEnCours[c] = d;
  portEXIT_CRITICAL(&verrouDiag);
  noterEvt(EV_DNS_APPEL, 0xFFFF, debut4);
  const err_t r = __real_dns_gethostbyname(hostname, addr, found, callback_arg);
  portENTER_CRITICAL(&verrouDiag);
  rtcJournal.dnsEnCours[c].err = (int8_t)r;
  rtcJournal.dnsEnCours[c].actif = 0;
  rtcJournal.dnsDernier[c] = rtcJournal.dnsEnCours[c];
  rtcJournal.derniers[EV_DNS_APPEL].arg = (uint16_t)(int16_t)r;   // code rendu (0 : déjà connu, -5 : demande envoyée)
  portEXIT_CRITICAL(&verrouDiag);
  return r;
}
// Les minuteries de lwIP ne doivent être touchées que par tiT : seuls les appels d'une autre tâche sont notés.
void __wrap_sys_timeout(u32_t msecs, sys_timeout_handler handler, void* arg) {
  if (journalActif) noterHorsTit(F_SYS_TIMEOUT, adresseRetour((uint32_t)__builtin_return_address(0)), (uint32_t)handler);
  __real_sys_timeout(msecs, handler, arg);
}
void __wrap_sys_untimeout(sys_timeout_handler handler, void* arg) {
  if (journalActif) noterHorsTit(F_SYS_UNTIMEOUT, adresseRetour((uint32_t)__builtin_return_address(0)), (uint32_t)handler);
  __real_sys_untimeout(handler, arg);
}
err_t __wrap_dhcp_start(struct netif* netif) {
  if (journalActif) noterHorsTit(F_DHCP, adresseRetour((uint32_t)__builtin_return_address(0)), 1);
  const err_t r = __real_dhcp_start(netif);
  noterEvt(EV_DHCP_START, (uint16_t)(int16_t)r, (uint32_t)netif);
  return r;
}
void __wrap_dhcp_stop(struct netif* netif) {
  if (journalActif) noterHorsTit(F_DHCP, adresseRetour((uint32_t)__builtin_return_address(0)), 2);
  noterEvt(EV_DHCP_STOP, 0, (uint32_t)netif);
  __real_dhcp_stop(netif);
}
err_t __wrap_dhcp_release(struct netif* netif) {
  if (journalActif) noterHorsTit(F_DHCP, adresseRetour((uint32_t)__builtin_return_address(0)), 3);
  noterEvt(EV_DHCP_RELEASE, 0, (uint32_t)netif);
  return __real_dhcp_release(netif);
}
void __wrap_dhcp_cleanup(struct netif* netif) {
  if (journalActif) noterHorsTit(F_DHCP, adresseRetour((uint32_t)__builtin_return_address(0)), 4);
  noterEvt(EV_DHCP_CLEANUP, 0, (uint32_t)netif);
  __real_dhcp_cleanup(netif);
}
void __wrap_netif_set_up(struct netif* netif) {
  if (journalActif) noterHorsTit(F_NETIF, adresseRetour((uint32_t)__builtin_return_address(0)), 1);
  noterEvt(EV_NETIF_UP, 0, (uint32_t)netif);
  __real_netif_set_up(netif);
}
void __wrap_netif_set_down(struct netif* netif) {
  if (journalActif) noterHorsTit(F_NETIF, adresseRetour((uint32_t)__builtin_return_address(0)), 2);
  noterEvt(EV_NETIF_DOWN, 0, (uint32_t)netif);
  __real_netif_set_down(netif);
}
void __wrap_netif_remove(struct netif* netif) {
  if (journalActif) noterHorsTit(F_NETIF, adresseRetour((uint32_t)__builtin_return_address(0)), 3);
  noterEvt(EV_NETIF_RETIREE, 0, (uint32_t)netif);
  __real_netif_remove(netif);
}
void __wrap_netif_set_addr(struct netif* netif, const ip4_addr_t* ipaddr, const ip4_addr_t* netmask, const ip4_addr_t* gw) {
  if (journalActif) noterHorsTit(F_NETIF, adresseRetour((uint32_t)__builtin_return_address(0)), 4);
  noterEvt(EV_NETIF_ADRESSE, 0, (ipaddr && adresseDonnees((uint32_t)ipaddr, 4)) ? ipaddr->addr : 0);
  __real_netif_set_addr(netif, ipaddr, netmask, gw);
}
}

// Événements Wi-Fi (tâche arduino_events)
static void surEvenementWifi(WiFiEvent_t ev, WiFiEventInfo_t info) {
  switch (ev) {
    case ARDUINO_EVENT_WIFI_STA_START:        noterEvt(EV_WIFI_START, 0, 0); break;
    case ARDUINO_EVENT_WIFI_STA_STOP:         noterEvt(EV_WIFI_STOP, 0, 0); break;
    case ARDUINO_EVENT_WIFI_STA_CONNECTED:    noterEvt(EV_WIFI_ASSOCIE, info.wifi_sta_connected.channel, 0); break;
    case ARDUINO_EVENT_WIFI_STA_DISCONNECTED: noterEvt(EV_WIFI_DECO, info.wifi_sta_disconnected.reason, 0); break;
    case ARDUINO_EVENT_WIFI_STA_GOT_IP:       noterEvt(EV_IP_OBTENUE, info.got_ip.ip_changed, info.got_ip.ip_info.ip.addr); break;
    case ARDUINO_EVENT_WIFI_STA_LOST_IP:      noterEvt(EV_IP_PERDUE, 0, 0); break;
    case ARDUINO_EVENT_WIFI_SCAN_DONE:        noterEvt(EV_SCAN_FIN, info.wifi_scan_done.status, info.wifi_scan_done.number); break;
    default: break;
  }
}

void diagNoterCoupure(bool debut, uint8_t appelant, bool verrouPris) {
  noterEvt(debut ? EV_COUPURE_DEBUT : EV_COUPURE_FIN, appelant, verrouPris ? 1 : 0);
}
void diagNoterAction(uint8_t action, int32_t valeur) {
  switch (action) {
    case ACTION_WIFI_BEGIN:          noterEvt(EV_WIFI_BEGIN, 0, (uint32_t)valeur); break;
    case ACTION_SCAN_LANCE:          noterEvt(EV_SCAN_LANCE, 0, (uint32_t)valeur); break;
    case ACTION_WIFI_PERDU:          noterEvt(EV_WIFI_PERDU, 0, (uint32_t)valeur); break;
    case ACTION_RECONNEXION_SERVEUR: noterEvt(EV_RECONNEXION_SERVEUR, 0, 0); break;
    case ACTION_CONNEXION_REUSSIE:   noterEvt(EV_CONNEXION_REUSSIE, 0, (uint32_t)valeur); break;
    case ACTION_VERROU_TLS_PRIS:
    case ACTION_VERROU_TLS_RENDU: {
      if (!journalActif) return;
      char t[4]; nomTache4(t);
      portENTER_CRITICAL(&verrouDiag);
      if (action == ACTION_VERROU_TLS_PRIS) memcpy(rtcJournal.verrouTls, t, 4);
      else memset(rtcJournal.verrouTls, 0, 4);
      portEXIT_CRITICAL(&verrouDiag);
      noterEvt(action == ACTION_VERROU_TLS_PRIS ? EV_TLS_PRIS : EV_TLS_RENDU, 0, 0, false);
      break;
    }
    default: break;
  }
}

// ======================================================================================================================
// Au plantage (IRAM)
// ======================================================================================================================
// (en flash : n'est appelée que si le cache flash est actif)
static void __attribute__((noinline)) tracerTaches(PaniqueRtc* P, void* tcbFautif) {
  UBaseType_t tailleTcb = 0;
  const UBaseType_t n = uxTaskGetSnapshotAll(rtcInstantanes, NB_TACHES + 8, &tailleTcb);
  const void* courant[2] = { xTaskGetCurrentTaskHandleForCPU(0), xTaskGetCurrentTaskHandleForCPU(1) };
  uint32_t k = 0;
  for (UBaseType_t i = 0; i < n && k < NB_TACHES; i++) {
    void* tcb = rtcInstantanes[i].pxTCB;
    if (!adresseDonnees((uint32_t)tcb, 64)) continue;
    const char* nom = pcTaskGetTaskName((TaskHandle_t)tcb);
    // tâches du système sans intérêt ici (toujours les mêmes) : place gardée pour les autres
    if (nom && ((nom[0] == 'I' && nom[1] == 'D' && nom[2] == 'L' && nom[3] == 'E') || (nom[0] == 'i' && nom[1] == 'p' && nom[2] == 'c')))
      continue;
    TacheTrace& t = P->taches[k++];
    memset(&t, 0, sizeof(t));
    copierNom(t.nom, sizeof(t.nom), nom);
    t.priorite = (uint8_t)uxTaskPriorityGet((TaskHandle_t)tcb);
    const UBaseType_t marge = uxTaskGetStackHighWaterMark((TaskHandle_t)tcb);   // (en octets sur ESP-IDF)
    t.pileLibre = marge > 0xFFFF ? 0xFFFF : (uint16_t)marge;
    if (tcb == tcbFautif) { t.etat = T_FAUTIVE; continue; }        // sa pile des appels est plus bas, en entier
    if (tcb == courant[0] || tcb == courant[1]) { t.etat = T_AUTRE_COEUR; continue; }   // registres inaccessibles d'ici
    t.etat = T_ATTENTE;
    const uint32_t haut = (uint32_t)rtcInstantanes[i].pxTopOfStack;
    if (!adresseDonnees(haut, sizeof(XtExcFrame))) continue;
    const XtExcFrame* f = (const XtExcFrame*)haut;
    if (f->exit != 0) {   // interrompue (préemption) : cadre d'exception complet
      t.n = remonterAppels((uint32_t)f->pc, (uint32_t)f->a0, (uint32_t)f->a1, t.bt, PROF_TACHE, true);
    } else {              // s'est mise en attente elle-même (cadre « sollicité »)
      const XtSolFrame* s = (const XtSolFrame*)haut;
      t.n = remonterAppels((uint32_t)s->pc, (uint32_t)s->a0, (uint32_t)s->a1, t.bt, PROF_TACHE, false);
    }
  }
  P->nbTaches = k;
}

void IRAM_ATTR diagIramPanique(void* frame) {
  if (frame == nullptr || dansPanique) return;
  dansPanique = true;
  PaniqueRtc* P = &rtcPanique;
  P->magie = 0;                                     // invalide pendant l'écriture
  const uint32_t* f = (const uint32_t*)frame;
  for (uint8_t i = 0; i < 25; i++) P->regs[i] = f[i];
  P->fwVersion = (uint32_t)FW_VERSION;
  for (uint8_t i = 0; i < 8; i++) P->elfSha[i] = elfShaRam[i];
  P->us = (uint64_t)esp_timer_get_time();
  P->coeur = (uint32_t)xPortGetCoreID();
  const bool cache = spi_flash_cache_enabled();
  P->cacheOk = cache ? 1 : 0;
  // pile des appels longue de la tâche fautive
  const XtExcFrame* x = (const XtExcFrame*)frame;
  P->nbAppels = remonterAppels((uint32_t)x->pc, (uint32_t)x->a0, (uint32_t)x->a1, P->appels, PROF_FAUTIVE, true);
  // copie brute de la pile (variables locales, arguments sauvegardés)
  uint32_t debut = (uint32_t)x->a1 - 16;
  P->pileDebut = debut;
  for (uint8_t i = 0; i < MOTS_PILE; i++) {
    const uint32_t a = debut + 4 * i;
    P->pile[i] = adresseDonnees(a, 4) ? *(volatile uint32_t*)a : 0xDEADDEADUL;
  }
  // interface réseau par défaut
  struct netif* n = netif_default;
  P->netif = (uint32_t)n;
  P->nbNetif = 0;
  for (struct netif* m = netif_list; m != nullptr && adresseDonnees((uint32_t)m, sizeof(struct netif)) && P->nbNetif < 8; m = m->next)
    P->nbNetif++;
  P->netifFlags = 0; P->netifIp = 0; P->netifMasque = 0; P->netifPasserelle = 0; P->dhcp = 0; P->dhcpEtat = 0xFF;
  P->dhcpEssais = 0; P->netifNum = 0; P->netifNom[0] = 0;
  if (adresseDonnees((uint32_t)n, sizeof(struct netif))) {
    P->netifFlags = n->flags; P->netifNum = n->num;
    P->netifNom[0] = n->name[0]; P->netifNom[1] = n->name[1]; P->netifNom[2] = 0;
    P->netifIp = IP_IS_V4(&n->ip_addr) ? ip_2_ip4(&n->ip_addr)->addr : 0xFFFFFFFFUL;
    P->netifMasque = ip_2_ip4(&n->netmask)->addr;
    P->netifPasserelle = ip_2_ip4(&n->gw)->addr;
    struct dhcp* d = netif_dhcp_data(n);
    P->dhcp = (uint32_t)d;
    if (adresseDonnees((uint32_t)d, sizeof(struct dhcp))) { P->dhcpEtat = d->state; P->dhcpEssais = d->tries; }
  }
  // ce qui demande la flash (noms des tâches, mémoire) : seulement si le cache est actif
  P->nbTaches = 0; P->libre = 0; P->libreMin = 0; P->plusGrandBloc = 0;
  for (uint8_t i = 0; i < sizeof(P->tache); i++) { P->tache[i] = 0; P->autreCoeur[i] = 0; }   // (pas de texte en flash ici)
  P->tache[0] = '?'; P->autreCoeur[0] = '?';
  if (cache) {
    copierNom(P->tache, sizeof(P->tache), pcTaskGetTaskName(NULL));
    TaskHandle_t autre = xTaskGetCurrentTaskHandleForCPU(P->coeur ? 0 : 1);
    copierNom(P->autreCoeur, sizeof(P->autreCoeur), autre ? pcTaskGetTaskName(autre) : "(aucune)");
    P->libre = heap_caps_get_free_size(MALLOC_CAP_8BIT | MALLOC_CAP_INTERNAL);
    P->libreMin = heap_caps_get_minimum_free_size(MALLOC_CAP_8BIT | MALLOC_CAP_INTERNAL);
    // (heap_caps_get_largest_free_block prend un verrou : pas ici, plusGrandBloc reste à 0)
    tracerTaches(P, xTaskGetCurrentTaskHandle());
  }
  P->somme = sommePanique(P);
  P->magie = MAGIE_PANIQUE;
}

// ======================================================================================================================
// Démarrage
// ======================================================================================================================
static void lireElfSha() {
  const esp_app_desc_t* d = esp_ota_get_app_description();
  if (d == nullptr) return;
  for (uint8_t i = 0; i < 8; i++) elfShaRam[i] = d->app_elf_sha256[i];
  for (uint8_t i = 0; i < 8; i++) snprintf(elfShaTexte + 2 * i, 3, "%02x", d->app_elf_sha256[i]);
}
const char* diagElfSha() { return elfShaTexte; }

static void remettreJournalAZero() {
  portENTER_CRITICAL(&verrouDiag);
  memset(&rtcJournal, 0, sizeof(rtcJournal));
  rtcJournal.magie = MAGIE_JOURNAL;
  portEXIT_CRITICAL(&verrouDiag);
  journalActif = true;
}

static const char* const NVS_ESPACE = "diagplant";
static bool lireDetail(DetailPlantage* d) {
  Preferences p;
  if (!p.begin(NVS_ESPACE, true)) return false;
  const size_t n = p.getBytesLength("dernier");
  bool ok = (n == sizeof(DetailPlantage)) && p.getBytes("dernier", d, sizeof(DetailPlantage)) == sizeof(DetailPlantage);
  p.end();
  return ok && d->format == FORMAT_DIAG;
}

static void afficherDetailComplet(Print& out, const DetailPlantage& d, bool resume);
static void afficherDate(Print& out);
static bool detailEnregistreCeDemarrage = false;
void diagMajDate(const char* date) {
  if (!detailEnregistreCeDemarrage) return;
  Preferences p;
  if (p.begin(NVS_ESPACE, false)) { p.putString("date", date); p.end(); }
}
static void afficherJournal(Print& out, const JournalRtc& j, uint64_t finUs, bool toutLeJournal);
static void afficherVidageFlash(Print& out);

void diagDemarrage(bool apresPlantage, Print& out) {
  lireElfSha();
  const bool paniqueValide = rtcPanique.magie == MAGIE_PANIQUE && rtcPanique.somme == sommePanique(&rtcPanique);
  const bool journalValide = rtcJournal.magie == MAGIE_JOURNAL;
  if (apresPlantage && (paniqueValide || journalValide)) {
    DetailPlantage* d = (DetailPlantage*)calloc(1, sizeof(DetailPlantage));
    if (d != nullptr) {
      d->format = FORMAT_DIAG;
      d->raison = (uint16_t)esp_reset_reason();
      d->fwVersionDemarrage = (uint32_t)FW_VERSION;
      d->paniqueValide = paniqueValide;
      d->journalValide = journalValide;
      if (paniqueValide) d->panique = rtcPanique;
      if (journalValide) d->journal = rtcJournal;
      Preferences p;
      bool enregistre = false;
      if (p.begin(NVS_ESPACE, false)) {
        enregistre = p.putBytes("dernier", d, sizeof(DetailPlantage)) == sizeof(DetailPlantage);
        if (enregistre) p.putString("date", datePlantageActuelle());
        p.end();
        detailEnregistreCeDemarrage = enregistre;
      }
      out.println("---------- Détail du plantage précédent (aussi : « plantages detail », « plantages reseau », « plantages journal ») ----------");
      out.printf("[diag] date du plantage : %s\n", datePlantageActuelle()[0] ? datePlantageActuelle() : "inconnue");
      afficherDetailComplet(out, *d, false);
      if (journalValide) afficherJournal(out, d->journal, paniqueValide ? d->panique.us : 0, true);
      afficherVidageFlash(out);
      if (!enregistre) out.println("[diag] ATTENTION : détail non enregistré en NVS (place ?) : seule cette copie existe.");
      out.println("---------- Fin du détail ----------");
      free(d);
      detailAAfficher = true;
    }
  } else if (apresPlantage) {
    out.println("[diag] aucun détail en mémoire RTC (plantage avant l'initialisation, ou mémoire non conservée).");
    afficherVidageFlash(out);
  }
  rtcPanique.magie = 0;
  remettreJournalAZero();
}

void diagApresWifiInit() {
  WiFi.onEvent(surEvenementWifi);
}

void diagSurveiller(bool consoleDistantePrete, Print& out) {
  if (!detailAAfficher || !consoleDistantePrete) return;
  detailAAfficher = false;
  out.println("Plantage précédent (rappel pour la console à distance) :");
  diagAfficherResume(out);
  out.println("Suite : « plantages detail » (registres, pile, tâches), « plantages reseau » (UDP, DNS, derniers événements), "
              "« plantages journal » (journal réseau à la ms).");
}

// ======================================================================================================================
// Affichage
// ======================================================================================================================
static void texteIp(char* s, size_t n, uint32_t ip) {
  if (ip == 0xFFFFFFFFUL) { snprintf(s, n, "IPv6"); return; }
  snprintf(s, n, "%u.%u.%u.%u", (unsigned)(ip & 0xFF), (unsigned)((ip >> 8) & 0xFF), (unsigned)((ip >> 16) & 0xFF),
           (unsigned)(ip >> 24));
}
static void texteTache4(char* s, const char t[4]) {
  uint8_t i = 0;
  for (; i < 4 && t[i]; i++) s[i] = t[i];
  s[i] = 0;
  if (i == 0) { s[0] = '-'; s[1] = 0; }
}
static const char* texteEtatDhcp(uint8_t e) {
  static const char* const N[] = { "OFF", "REQUESTING", "INIT", "REBOOTING", "REBINDING", "RENEWING", "SELECTING",
                                   "INFORMING", "CHECKING", "PERMANENT", "BOUND", "RELEASING", "BACKING_OFF" };
  if (e == 0xFF) return "(pas de DHCP)";
  return e < sizeof(N) / sizeof(N[0]) ? N[e] : "?";
}
static void texteFlagsNetif(char* s, size_t n, uint8_t f) {
  snprintf(s, n, "0x%02x%s%s%s", f, (f & NETIF_FLAG_UP) ? " UP" : " DOWN", (f & NETIF_FLAG_LINK_UP) ? " LIEN" : " SANS-LIEN",
           (f & NETIF_FLAG_ETHARP) ? " ETHARP" : "");
}
static const char* texteException(uint32_t c) {
  switch (c) {
    case 0:  return "instruction illégale (abort/assert ?)";
    case 2:  return "erreur de lecture d'instruction";
    case 3:  return "erreur mémoire (load/store)";
    case 6:  return "division par zéro";
    case 9:  return "accès mal aligné";
    case 28: return "LoadProhibited : lecture à une adresse interdite";
    case 29: return "StoreProhibited : écriture à une adresse interdite";
    default: return "autre";
  }
}
// Durée « il y a » entre un instant (ms) et la fin (ms), ou « - »
static void texteIlYa(char* s, size_t n, uint32_t ms, uint32_t finMs) {
  if (ms == 0 && finMs > 0) { snprintf(s, n, "jamais"); return; }
  const int32_t d = (int32_t)(finMs - ms);
  snprintf(s, n, "%ld.%03lu s avant", (long)(d / 1000), (unsigned long)((d < 0 ? -d : d) % 1000));
}
static void afficherEnvoiUdp(Print& out, const char* titre, const EnvoiUdp& e) {
  if (e.ms == 0 && e.fonction == 0) { out.printf("  %s : aucun\n", titre); return; }
  char dst[18], nip[18], t[6], fl[40];
  texteIp(dst, sizeof(dst), e.dstIp); texteIp(nip, sizeof(nip), e.netifIp); texteTache4(t, e.tache);
  texteFlagsNetif(fl, sizeof(fl), e.netifFlags);
  char fin[24];
  if (e.actif) snprintf(fin, sizeof(fin), " | EN COURS");
  else snprintf(fin, sizeof(fin), " | résultat %d", (int)e.err);
  out.printf("  %s : %s @%lu ms, tâche %s, appelant 0x%08lx, vers %s:%u (port local %u), pcb 0x%08lx, pbuf 0x%08lx"
             " (suivant 0x%08lx, tot_len %u, len %u, ref %u), netif 0x%08lx (%s, IP %s)%s\n",
             titre, e.fonction < F_NB ? NOMS_FONCTION[e.fonction] : "?", (unsigned long)e.ms, t, (unsigned long)e.appelant,
             dst, (unsigned)e.dstPort, (unsigned)e.portLocal, (unsigned long)e.pcb, (unsigned long)e.p, (unsigned long)e.pNext,
             (unsigned)e.totLen, (unsigned)e.len, (unsigned)e.ref, (unsigned long)e.netif, fl, nip, fin);
}
static void afficherDns(Print& out, const char* titre, const AppelDns& d) {
  if (d.ms == 0) { out.printf("  %s : aucune\n", titre); return; }
  char t[6], v[6];
  texteTache4(t, d.tache); texteTache4(v, d.verrouTls);
  char h[sizeof(d.hote) + 1];
  memcpy(h, d.hote, sizeof(d.hote)); h[sizeof(d.hote)] = 0;
  char fin[24];
  if (d.actif) snprintf(fin, sizeof(fin), " | EN COURS");
  else snprintf(fin, sizeof(fin), " | résultat %d", (int)d.err);
  out.printf("  %s : « %s » @%lu ms, tâche %s, appelant 0x%08lx, verrou HTTPS tenu par %s%s\n", titre, h,
             (unsigned long)d.ms, t, (unsigned long)d.appelant, v, fin);
}
static void afficherEvt(Print& out, const Evt& e, uint32_t finMs) {
  char t[6], v[24] = "";
  texteTache4(t, e.tache);
  switch (e.type) {
    case EV_IP_OBTENUE: case EV_NETIF_ADRESSE: case EV_UDP_ENVOI: texteIp(v, sizeof(v), e.val); break;
    case EV_DNS_APPEL: for (uint8_t i = 0; i < 4; i++) { char c = (char)((e.val >> (8 * i)) & 0xFF); v[i] = (c >= 32 && c < 127) ? c : 0; }
                       v[4] = 0; break;
    default: snprintf(v, sizeof(v), "0x%lx", (unsigned long)e.val); break;
  }
  char extra[48] = "";
  if (e.type == EV_COUPURE_DEBUT || e.type == EV_COUPURE_FIN)
    snprintf(extra, sizeof(extra), " par %s%s", e.arg < COUPURE_NB ? NOMS_COUPURE[e.arg] : "?",
             e.type == EV_COUPURE_DEBUT ? (e.val ? " (verrou HTTPS pris)" : " (verrou HTTPS NON pris)") : "");
  else if (e.type == EV_HORS_TIT) snprintf(extra, sizeof(extra), " : %s", e.arg < F_NB ? NOMS_FONCTION[e.arg] : "?");
  else if (e.type == EV_WIFI_DECO) snprintf(extra, sizeof(extra), " raison %u", (unsigned)e.arg);
  else if (e.type == EV_UDP_ENVOI) snprintf(extra, sizeof(extra), " port %u", (unsigned)e.arg);
  else if (e.type == EV_WIFI_ASSOCIE) snprintf(extra, sizeof(extra), " canal %u", (unsigned)e.arg);
  else if (e.type == EV_DHCP_START || e.type == EV_UDP_ERREUR || e.type == EV_SCAN_FIN)
    snprintf(extra, sizeof(extra), " code %d", (int)(int16_t)e.arg);
  else if (e.type == EV_DNS_APPEL && e.arg != 0xFFFF) snprintf(extra, sizeof(extra), " résultat %d", (int)(int16_t)e.arg);
  const int32_t d = finMs ? (int32_t)(finMs - e.ms) : 0;
  char ecart[24] = "";
  if (finMs) snprintf(ecart, sizeof(ecart), " (-%ld.%03lds)", (long)(d / 1000), (long)((d < 0 ? -d : d) % 1000));
  out.printf("  %9lu ms%s c%u %-4s %s%s | %s\n", (unsigned long)e.ms, ecart, (unsigned)e.coeur, t,
             e.type < EV_NB ? NOMS_EVT[e.type] : "?", extra, v);
}
static void afficherHorsTit(Print& out, const HorsTit& h) {
  out.printf("[diag] appels au cœur de lwIP hors de la tâche tiT : %lu", (unsigned long)h.total);
  if (h.total) {
    out.print(" (");
    bool premier = true;
    for (uint8_t f = 1; f < F_NB; f++) if (h.parFonction[f]) {
      out.printf("%s%s x%u", premier ? "" : ", ", NOMS_FONCTION[f], (unsigned)h.parFonction[f]); premier = false;
    }
    char t[6]; texteTache4(t, h.dernierTache);
    out.printf(") ; dernier : %s par %s @%lu ms, appelant 0x%08lx, arg 0x%lx", h.dernierFonction < F_NB ? NOMS_FONCTION[h.dernierFonction] : "?",
               t, (unsigned long)h.dernierMs, (unsigned long)h.dernierAppelant, (unsigned long)h.dernierArg);
  }
  out.println();
}
static void afficherJournal(Print& out, const JournalRtc& j, uint64_t finUs, bool toutLeJournal) {
  const uint32_t finMs = (uint32_t)(finUs / 1000ULL);
  out.printf("[diag] journal réseau : %lu événements notés, les %u derniers%s :\n", (unsigned long)j.total,
             (unsigned)min<uint32_t>(j.total, toutLeJournal ? NB_EVTS : 16), finMs ? " (écart avant le plantage entre parenthèses)" : "");
  const uint32_t nb = min<uint32_t>(j.total, toutLeJournal ? NB_EVTS : 16);
  for (uint32_t k = j.total - nb; k < j.total; k++) afficherEvt(out, j.evts[k % NB_EVTS], finMs);
}
static void afficherDerniers(Print& out, const JournalRtc& j, uint32_t finMs) {
  out.println("[diag] dernier événement de chaque sorte :");
  static const uint8_t ORDRE[] = { EV_COUPURE_DEBUT, EV_COUPURE_FIN, EV_WIFI_DECO, EV_WIFI_PERDU, EV_WIFI_BEGIN, EV_WIFI_ASSOCIE,
                                   EV_IP_OBTENUE, EV_IP_PERDUE, EV_NETIF_DOWN, EV_NETIF_UP, EV_NETIF_ADRESSE, EV_DHCP_START,
                                   EV_DHCP_STOP, EV_DHCP_RELEASE, EV_DNS_APPEL, EV_UDP_ENVOI, EV_UDP_ERREUR, EV_TLS_PRIS,
                                   EV_TLS_RENDU, EV_SCAN_LANCE, EV_RECONNEXION_SERVEUR, EV_HORS_TIT };
  for (uint8_t i = 0; i < sizeof(ORDRE); i++) {
    const Evt& e = j.derniers[ORDRE[i]];
    if (e.type == EV_RIEN) continue;
    afficherEvt(out, e, finMs);
  }
}
static void afficherReseauDetail(Print& out, const JournalRtc& j, uint32_t finMs, bool avecDerniers) {
  char v[6]; texteTache4(v, j.verrouTls);
  out.printf("[diag] verrou HTTPS tenu par : %s\n", v);
  for (uint8_t c = 0; c < 2; c++) {
    char titre[40];
    snprintf(titre, sizeof(titre), "envoi UDP en cours cœur %u", (unsigned)c);
    afficherEnvoiUdp(out, titre, j.udpEnCours[c]);
    snprintf(titre, sizeof(titre), "dernier envoi UDP fini cœur %u", (unsigned)c);
    afficherEnvoiUdp(out, titre, j.udpDernier[c]);
    snprintf(titre, sizeof(titre), "résolution DNS en cours cœur %u", (unsigned)c);
    afficherDns(out, titre, j.dnsEnCours[c]);
    snprintf(titre, sizeof(titre), "dernière résolution DNS finie cœur %u", (unsigned)c);
    afficherDns(out, titre, j.dnsDernier[c]);
  }
  afficherHorsTit(out, j.horsTit);
  if (avecDerniers) afficherDerniers(out, j, finMs);
}
static void afficherAdresses(Print& out, const char* titre, const uint32_t* a, uint32_t n) {
  out.printf("%s", titre);
  for (uint32_t i = 0; i < n; i++) out.printf("%s0x%08lx", (i % 8 == 0 && i) ? "\n    " : " ", (unsigned long)a[i]);
  out.println();
}

static void afficherDetailComplet(Print& out, const DetailPlantage& d, bool resume) {
  const PaniqueRtc& P = d.panique;
  const uint32_t finMs = d.paniqueValide ? (uint32_t)(P.us / 1000ULL) : 0;
  if (d.paniqueValide) {
    char sha[17];
    for (uint8_t i = 0; i < 8; i++) snprintf(sha + 2 * i, 3, "%02x", P.elfSha[i]);
    out.printf("[diag] programme planté : version %lu, ELF SHA256 %s (fichier Firmware/elf/*_%s.elf)\n",
               (unsigned long)P.fwVersion, sha, sha);
    out.printf("[diag] tâche « %s », cœur %lu, %lu.%03lu s après le démarrage | autre cœur : « %s » | cache flash %s\n", P.tache,
               (unsigned long)P.coeur, (unsigned long)(P.us / 1000000ULL), (unsigned long)((P.us / 1000ULL) % 1000ULL),
               P.autreCoeur, P.cacheOk ? "actif" : "COUPÉ");
    out.printf("[diag] exception %lu (%s), adresse visée 0x%08lx, pc 0x%08lx | mémoire libre %lu (plus basse %lu)\n",
               (unsigned long)P.regs[20], texteException(P.regs[20]), (unsigned long)P.regs[21], (unsigned long)P.regs[1],
               (unsigned long)P.libre, (unsigned long)P.libreMin);
    afficherAdresses(out, "[diag] appels (tâche fautive) :", P.appels, min<uint32_t>(P.nbAppels, PROF_FAUTIVE));
    if (!resume) {
      out.printf("[diag] registres pc=0x%08lx ps=0x%08lx sar=0x%08lx lbeg=0x%08lx lend=0x%08lx lcount=0x%08lx\n",
                 (unsigned long)P.regs[1], (unsigned long)P.regs[2], (unsigned long)P.regs[19], (unsigned long)P.regs[22],
                 (unsigned long)P.regs[23], (unsigned long)P.regs[24]);
      for (uint8_t i = 0; i < 16; i += 4)
        out.printf("[diag] registres a%u=0x%08lx a%u=0x%08lx a%u=0x%08lx a%u=0x%08lx\n", i, (unsigned long)P.regs[3 + i],
                   i + 1, (unsigned long)P.regs[4 + i], i + 2, (unsigned long)P.regs[5 + i], i + 3, (unsigned long)P.regs[6 + i]);
      for (uint8_t i = 0; i < MOTS_PILE; i += 8) {
        out.printf("[diag] pile 0x%08lx :", (unsigned long)(P.pileDebut + 4 * i));
        for (uint8_t k = i; k < i + 8 && k < MOTS_PILE; k++) out.printf(" %08lx", (unsigned long)P.pile[k]);
        out.println();
      }
    }
    char ip[18], m[18], g[18], fl[40];
    texteIp(ip, sizeof(ip), P.netifIp); texteIp(m, sizeof(m), P.netifMasque); texteIp(g, sizeof(g), P.netifPasserelle);
    texteFlagsNetif(fl, sizeof(fl), P.netifFlags);
    out.printf("[diag] netif par défaut 0x%08lx « %s%u » : %s, IP %s, masque %s, passerelle %s | DHCP 0x%08lx état %s, essais %u | %u netif\n",
               (unsigned long)P.netif, P.netifNom, (unsigned)P.netifNum, fl, ip, m, g, (unsigned long)P.dhcp,
               texteEtatDhcp(P.dhcpEtat), (unsigned)P.dhcpEssais, (unsigned)P.nbNetif);
    if (!resume) {
      out.printf("[diag] tâches (%lu) : nom, état, priorité, marge de pile (octets), appels\n", (unsigned long)P.nbTaches);
      for (uint32_t i = 0; i < P.nbTaches && i < NB_TACHES; i++) {
        const TacheTrace& t = P.taches[i];
        char nom[sizeof(t.nom) + 1]; memcpy(nom, t.nom, sizeof(t.nom)); nom[sizeof(t.nom)] = 0;
        const char* etat = t.etat == T_FAUTIVE ? "FAUTIVE (voir plus haut)" : t.etat == T_AUTRE_COEUR ? "EN COURS sur l'autre cœur" : "en attente";
        out.printf("  %-10s %s, prio %u, marge %u :", nom, etat, (unsigned)t.priorite, (unsigned)t.pileLibre);
        for (uint8_t k = 0; k < t.n && k < PROF_TACHE; k++) out.printf(" 0x%08lx", (unsigned long)t.bt[k]);
        out.println();
      }
    }
  } else {
    out.println("[diag] pas de capture des registres (plantage sans passage par le gestionnaire, ou chien de garde).");
  }
  if (d.journalValide) {
    const JournalRtc& j = d.journal;
    if (!resume) { afficherReseauDetail(out, j, finMs, true); return; }
    // l'essentiel pour un plantage réseau : ce qui tournait, et depuis quand chaque chose a eu lieu
    for (uint8_t c = 0; c < 2; c++) {
      char titre[40];
      if (j.udpEnCours[c].actif) { snprintf(titre, sizeof(titre), "envoi UDP EN COURS cœur %u", (unsigned)c); afficherEnvoiUdp(out, titre, j.udpEnCours[c]); }
      if (j.dnsEnCours[c].actif) { snprintf(titre, sizeof(titre), "résolution DNS EN COURS cœur %u", (unsigned)c); afficherDns(out, titre, j.dnsEnCours[c]); }
    }
    if (!j.udpEnCours[0].actif && !j.udpEnCours[1].actif) out.println("[diag] aucun envoi UDP en cours au plantage.");
    if (!j.dnsEnCours[0].actif && !j.dnsEnCours[1].actif) out.println("[diag] aucune résolution DNS en cours au plantage.");
    afficherHorsTit(out, j.horsTit);
    {
      const uint8_t CLES[] = { EV_COUPURE_DEBUT, EV_WIFI_DECO, EV_IP_OBTENUE, EV_DHCP_START, EV_DNS_APPEL, EV_UDP_ENVOI };
      for (uint8_t i = 0; i < sizeof(CLES); i++) {
        const Evt& e = j.derniers[CLES[i]];
        char il[32]; texteIlYa(il, sizeof(il), e.ms, finMs);
        if (e.type == EV_RIEN) out.printf("[diag] dernier « %s » : aucun depuis le démarrage\n", NOMS_EVT[CLES[i]]);
        else if (CLES[i] == EV_COUPURE_DEBUT) out.printf("[diag] dernière coupure Wi-Fi voulue : %s (par %s)\n", finMs ? il : "",
                                                       e.arg < COUPURE_NB ? NOMS_COUPURE[e.arg] : "?");
        else out.printf("[diag] dernier « %s » : %s (@%lu ms)\n", NOMS_EVT[CLES[i]], finMs ? il : "", (unsigned long)e.ms);
      }
    }
  }
}

// Vidage mémoire complet d'ESP-IDF (core dump) : écrit en flash à chaque plantage par ESP-IDF lui-même (partition
// « coredump » de partitions_mair.csv). Il contient TOUTES les tâches, leurs registres et leurs piles : c'est la preuve
// la plus complète. Lecture au câble USB : outils/plantage.py vidage (ou « pio run -t plantage »).
static void afficherVidageFlash(Print& out) {
#if CONFIG_ESP_COREDUMP_ENABLE_TO_FLASH && CONFIG_ESP_COREDUMP_DATA_FORMAT_ELF
  size_t adr = 0, taille = 0;
  if (esp_core_dump_image_get(&adr, &taille) != ESP_OK || taille == 0) {
    out.println("[diag] vidage mémoire complet (core dump) : aucun en flash.");
    return;
  }
  esp_core_dump_summary_t* s = (esp_core_dump_summary_t*)calloc(1, sizeof(esp_core_dump_summary_t));
  if (s == nullptr) return;
  if (esp_core_dump_get_summary(s) == ESP_OK) {
    s->exc_task[sizeof(s->exc_task) - 1] = 0;
    s->app_elf_sha256[sizeof(s->app_elf_sha256) - 1] = 0;
    out.printf("[diag] vidage mémoire complet (core dump) en flash : %u octets à 0x%06x | ELF %s | tâche « %s », pc 0x%08lx, "
               "exception %lu, adresse 0x%08lx%s\n", (unsigned)taille, (unsigned)adr, (const char*)s->app_elf_sha256, s->exc_task,
               (unsigned long)s->exc_pc, (unsigned long)s->ex_info.exc_cause, (unsigned long)s->ex_info.exc_vaddr,
               s->exc_bt_info.corrupted ? " | pile des appels abîmée" : "");
    afficherAdresses(out, "[diag] core dump, appels :", s->exc_bt_info.bt, min<uint32_t>(s->exc_bt_info.depth, 16));
    out.println("[diag] lecture complète (toutes les tâches) : câble USB, « python outils/plantage.py vidage » dans Firmware.");
  } else {
    out.printf("[diag] vidage mémoire complet (core dump) : %u octets en flash, illisible ici (« python outils/plantage.py vidage »).\n",
               (unsigned)taille);
  }
  free(s);
#else
  out.println("[diag] vidage mémoire complet (core dump) : désactivé dans cette version d'ESP-IDF.");
#endif
}

// Date du plantage détaillé enregistré (NVS). Pas de date : détail enregistré par une version qui ne la notait pas.
static void afficherDate(Print& out) {
  Preferences p;
  String date = "";
  if (p.begin(NVS_ESPACE, true)) { date = p.getString("date", ""); p.end(); }
  if (date.length() > 0) out.printf("[diag] date du plantage : %s\n", date.c_str());
  else out.println("[diag] date du plantage : non enregistrée (détail enregistré avant la mise à jour qui date les plantages)");
}

static DetailPlantage* chargerDetail(Print& out) {
  DetailPlantage* d = (DetailPlantage*)malloc(sizeof(DetailPlantage));
  if (d == nullptr) { out.println("[diag] mémoire insuffisante pour relire le détail."); return nullptr; }
  if (!lireDetail(d)) { free(d); out.println("[diag] aucun plantage détaillé enregistré (depuis cette version)."); return nullptr; }
  return d;
}
void diagAfficherResume(Print& out) {
  DetailPlantage* d = chargerDetail(out);
  if (d == nullptr) return;
  out.printf("[diag] dernier plantage détaillé (cause %u au redémarrage, relu par la version %lu) :\n", (unsigned)d->raison,
             (unsigned long)d->fwVersionDemarrage);
  afficherDate(out);
  afficherDetailComplet(out, *d, true);
  free(d);
}
void diagAfficherDetail(Print& out) {
  DetailPlantage* d = chargerDetail(out);
  if (d == nullptr) return;
  d->journalValide = false;   // (le journal : « plantages reseau »)
  afficherDate(out);
  afficherDetailComplet(out, *d, false);
  free(d);
  afficherVidageFlash(out);
}
// (deux commandes séparées : chacune tient dans le journal à distance, ~6 Ko)
void diagAfficherReseauPlantage(Print& out) {
  DetailPlantage* d = chargerDetail(out);
  if (d == nullptr) return;
  afficherDate(out);
  if (!d->journalValide) out.println("[diag] pas de journal réseau pour ce plantage.");
  else afficherReseauDetail(out, d->journal, d->paniqueValide ? (uint32_t)(d->panique.us / 1000ULL) : 0, true);
  free(d);
}
void diagAfficherJournalPlantage(Print& out) {
  DetailPlantage* d = chargerDetail(out);
  if (d == nullptr) return;
  afficherDate(out);
  if (!d->journalValide) out.println("[diag] pas de journal réseau pour ce plantage.");
  else afficherJournal(out, d->journal, d->paniqueValide ? d->panique.us : 0, true);
  free(d);
}
void diagAfficherLwipEnCours(Print& out) {
  JournalRtc* j = (JournalRtc*)malloc(sizeof(JournalRtc));
  if (j == nullptr) { out.println("[diag] mémoire insuffisante."); return; }
  portENTER_CRITICAL(&verrouDiag);
  memcpy(j, &rtcJournal, sizeof(JournalRtc));
  portEXIT_CRITICAL(&verrouDiag);
  out.printf("[diag] programme : version %lu, ELF SHA256 %s | maintenant : %lu ms\n", (unsigned long)FW_VERSION, elfShaTexte,
             (unsigned long)maintenantMs());
  afficherReseauDetail(out, *j, maintenantMs(), false);
  afficherJournal(out, *j, 0, false);
  free(j);
}
void diagEffacer() {
  Preferences p;
  if (p.begin(NVS_ESPACE, false)) { p.clear(); p.end(); }
#if CONFIG_ESP_COREDUMP_ENABLE_TO_FLASH
  esp_core_dump_image_erase();   // le vidage mémoire complet aussi : le prochain sera forcément celui du prochain plantage
#endif
}
