# Journal des changements : La Bonne M’air (site)

## Architecture du site (depuis le 9 décembre 2026)

`index.html` ne contient plus que la structure de la page. Le style et le script sont dans des fichiers à part,
chargés dans l'ordre indiqué par les balises `<link>` et `<script>` de `index.html`.

```
index.html                    structure de la page (HTML seulement)
css/                          style, dans l'ordre de la cascade
  base.css · hero.css · intro.css · controle.css · mesures.css · footer.css · adaptatif.css
js/
  demarrage-tete.js           petit script du <head> (classes posées avant le premier affichage, événements de chargement)
  vendor/chart.umd.js         Chart.js 4.4.1 (MIT), copie non modifiée du paquet npm « chart.js »
  i18n.js · logo-led.js       moteur de traduction · logo LED animé (inchangés)
  logique/                    MODULES ES, sans DOM (testés par tests/) :
    commun.mjs                  estNombre, minuit, jourDecale
    seuils.mjs                  SEUILS ATMO, INCERTITUDES, indiceNiveau, positionJauge
    mesures.mjs                 mesures isolées, doublons, durée rejouée, pics locaux, regroupement par pas
    correction.mjs              correction par le calibrage et incertitude (l'état arrive en paramètre : `etat`)
    periodes.mjs                plages de dates du bouton « Sur mesure » (clés "@AAAA-MM-JJ_AAAA-MM-JJ", raccourcis)
    pont.mjs                    pose ces fonctions sur `window` pour les scripts classiques (mêmes noms qu'avant)
  amorce.js                   repli du moteur de traduction
  console-bluetooth.js        page bluetooth.html : console Bluetooth de la carte (Web Bluetooth), envoie l'heure du terminal
  config.js                   réglages : adresse de l'API (URL_API), périodes, champs, couleurs
  outils.js                   petits outils partagés (mémoire du navigateur, pause des animations…)
  lecture-mesures.js          lecture de l'API, séries (la logique pure est dans logique/mesures.mjs)
  graphes.js · graphes-zoom.js   graphes (canvas) et zoom
  station-calibrage.js        station de référence, correction des mesures, incertitude, modèle expérimental
  affichage.js                jauges, verdict, cartes
  animations.js · chargement-plein-ecran.js · story-scrolling.js   animations, chargement, plein écran, défilement par crans
  mise-a-jour.js · export-controles.js · demarrage.js   mise à jour, export CSV, barre de contrôle, démarrage (demarrer())
  recap.js · recap.css        Récap'air (chargés au premier clic)
lang/                         textes : fr.js, en.js, ja.js (mêmes clés ; le japonais n'a pas de formes « .one »)
tests/site.test.mjs           tests de la logique pure : `node --test tests/site.test.mjs`
```

- Les fichiers `js/*.js` sont des **scripts classiques** : ils partagent la portée globale, comme lorsque tout était dans
  `index.html`. Ils sont chargés avec `defer`, après le module `js/logique/pont.mjs` : modules et scripts `defer` s'exécutent
  dans l'ordre de la page. L'ordre des `<script>` compte ; ne le changez pas sans vérifier.
- La logique pure vit dans `js/logique/*.mjs` (modules ES) et reçoit tout ce dont elle a besoin en paramètres : c'est ce
  qui la rend testable sans navigateur. Pour y ajouter une fonction : l'exporter, l'importer dans `pont.mjs` si elle doit
  rester appelable par son nom depuis les scripts classiques.
- `?v=…` sur chaque fichier : à changer quand le fichier change, sinon le navigateur peut garder l'ancienne version.
- Tester en local : servir le dossier en HTTP (`python3 -m http.server`) et ouvrir `http://localhost:8000/`.
- Publication (`.github/workflows/pages.yml`) : copie `index.html css js lang img` dans le site. Un nouveau dossier
  utilisé par la page doit être ajouté à cette ligne.
- `.github/scripts/calibrer.mjs` et `surveiller-capteur.mjs` lisent `const URL_API = "…"` dans `js/config.js`.

## 26 décembre 2026 : 60 mesures au plus par envoi groupé (firmware)

- Au retour du réseau, un envoi groupé porte **60 mesures au plus**, la mesure du moment comprise. Avant, seule la taille était
  limitée (13 Ko), soit environ 70 mesures par envoi. La limite de taille reste en place ; un lot de 60 pèse environ 11 Ko.
- La mémoire utilisée ne change pas : le lot est fabriqué au fil de l'envoi.
- 4 jours de coupure sont renvoyés en 1 h 40 environ. L'estimation donnée par `status` tient compte de la limite, qui y est affichée.
Fichier : `Firmware/src/main.cpp` (`LOT_MESURES_MAX`) ; la carte doit être mise à jour.

## 23 décembre 2026 : flèche de tendance du CO2 plus juste (firmware)

- **Avant** : la flèche comparait deux moyennes d'une minute à 3 minutes d'écart et restait « stable » sous 30 ppm de différence.
  Une hausse de 9 ppm par minute (plus de 500 ppm en une heure) n'était jamais signalée, et la flèche réagissait tard.
- **Maintenant** : pente calculée sur les 2 dernières minutes (12 points de 10 s, tous pris en compte), remise à jour toutes les 10 s.
  La flèche monte ou descend à partir de 4 ppm par minute et redevient « stable » sous 2 ppm par minute.
- Pas de flèche tant qu'il n'y a pas 2 minutes de mesures d'affilée, ni quand le capteur ne répond plus.
- Concerne la page CO2, la courbe d'une heure et la page AERER. La détection d'aération garde sa règle (chute de 100 ppm en 2 min),
  sur des moyennes de 10 s au lieu de lectures isolées.
Fichier : `Firmware/src/main.cpp` ; la carte doit être mise à jour.

## 23 décembre 2026 : 10 réseaux Wi-Fi en mémoire, écran hors ligne plus clair (firmware)

- **10 réseaux Wi-Fi** au lieu de 5. Ceux déjà enregistrés sont conservés (mêmes clés en mémoire permanente).
- Les réseaux non vus au scan sont essayés par 5 au plus à chaque série en arrière-plan, à tour de rôle : la radio, partagée avec
  le Bluetooth, n'est pas occupée plus longtemps qu'avant.
- **Page Wi-Fi plus rare hors ligne** : après 2 séries d'essais ratées, elle ne passe plus que toutes les 10 minutes. Au démarrage,
  l'écran de connexion rend la place aux mesures après 3 essais ratés ; les essais continuent en arrière-plan.
- **« DECO » (déconnecté) remplace « OFF »** sous le logo Wi-Fi et sur la page Wi-Fi : le Wi-Fi n'est pas éteint, il n'est pas connecté.
- Page Wi-Fi : « MEMO 10 » remplace « 10 CONNUS », qui dépassait de l'écran.
- Commande `status` hors ligne : l'état du Wi-Fi affiché était décalé d'un cran, et illisible pendant une pause.
Fichier : `Firmware/src/main.cpp` ; la carte doit être mise à jour.

## 22 décembre 2026 : classes de taille du NextPM gardées hors ligne (firmware)

Les 5 classes de taille n'étaient envoyées qu'en direct : elles manquaient pour toute mesure passée par la mémoire flash (coupure
Wi-Fi, envoi raté, pause). Elles sont maintenant rangées avec la mesure, une fois par minute, et partent au renvoi.
- Valeurs arrondies à environ 6 % près (7 bits par classe, échelle logarithmique) ; CO₂ et PM restent exacts.
- Taille inchangée (22 octets par mesure, environ 4 jours d'autonomie) : les classes occupent des places qui ne servaient plus.
- Les mesures déjà en mémoire au moment de la mise à jour restent lues et renvoyées (sans classes).
- Si AirCarto refuse une mesure stockée à cause des classes, elle repart sans elles au lieu d'être écartée.
Fichier : `Firmware/src/main.cpp` ; la carte doit être reflashée.

## 22 décembre 2026 : interrupteur « Station Longchamp » masqué hors colocalisation

Dans le chapitre 03, comme dans le 02, l'interrupteur n'apparaît que si la période affichée contient des mesures prises à côté de la
station. Sinon, il est masqué avec sa note, et les données de la station ne sont pas demandées ; le choix de la personne reste mémorisé.
Fichiers : `index.html`, `js/affichage.js` (version `20261222a`), `js/station-calibrage.js` (version `20261222b`).

## 22 décembre 2026 : pied de page et autres textes remis à jour

Même vérification que pour le chapitre 04, sur le pied de page, les points forts et les notes du graphe.
- Pied de page : environ 4 jours de mesures gardées sans réseau (au lieu de ~10 h), renvoyées par lots avec leur date réelle ; le pic
  n'est plus envoyé ; une mesure toutes les 10 s même hors ligne ; la carte connaît aussi la clé AirCarto ; recalcul du calibrage,
  incertitude, contenu de l'export CSV et réouverture au dernier chapitre lu précisés ; arrêté du 27 décembre 2022 ajouté aux sources.
- Note de la station : la colocalisation étant terminée, elle indique ses dates de début et de fin (nouvelle clé `ref.coloc_finie`).
Fichiers : `index.html`, `js/station-calibrage.js` (version `20261222a`), `lang/*.js` (version `20261222b`).

## 22 décembre 2026 : chapitre 04 « Comprendre les mesures » remis à jour

Chaque affirmation a été vérifiée par rapport au code de la carte, du site et du calibrage, et aux sources officielles.
- Ajoutée : la ligne « Le calibrage » (station AtmoSud de Marseille-Longchamp, 1er au 14 décembre 2026, valeurs corrigées à l'écran
  et sur le site, mesures brutes conservées).
- Corrigées : l'incertitude de la fiche technique porte sur la mesure brute ; le verdict est calculé sur les valeurs corrigées des
  5 dernières minutes, sans les pics locaux ; air extérieur à environ 425 ppm de CO₂ (NOAA, moyenne mondiale 2026) au lieu de 400.
- Précisées : message « AÉRER » au-dessus de 1 000 ppm ; 800 et 1 500 ppm sont aussi les repères de l'arrêté du 27 décembre 2022
  (source ajoutée) ; mêmes niveaux sur l'écran LED, avec des teintes adaptées.
- Seuils ATMO inchangés (vérifiés dans l'arrêté du 10 juillet 2020 et le guide de calcul). Le texte de repli de `index.html`, resté sur
  une ancienne version, est de nouveau identique à `lang/fr.js`.
Fichiers : `index.html`, `lang/fr.js`, `lang/en.js`, `lang/ja.js` (version `20261222a`).

## 18 décembre 2026 : le plein écran est mémorisé au rechargement

- Un navigateur interdit d'entrer en plein écran sans geste de la personne, et le rechargement de la page quitte le plein écran
  de l'API : la page ne peut donc pas le rétablir toute seule. Elle retient le choix (`localStorage` « plein-ecran » : « 1 » en plein
  écran, « 0 » si la personne en sort ou le refuse) ; à la visite suivante, **le premier clic, toucher ou touche** (même pendant
  l'écran de chargement) rétablit le plein écran, et un petit message en bas à droite le dit. Le mode jeu ne change pas ce choix.
- Le plein écran du navigateur (F11) survit seul au rechargement. Aucune API web de « fenêtre maximisée » n'existe sur Firefox :
  Firefox 162 ajoute seulement l'option de lancement `--start-maximized`.

## 16 décembre 2026 : « Sur mesure » accepte une plage de dates

- Le panneau « Sur mesure » garde sa durée glissante par défaut ; le bouton **Du … au …** (enfoncé / relâché) bascule vers une plage de dates.
- Plage de dates : raccourcis (Aujourd'hui, Hier, Cette semaine, Semaine dernière, Ce mois-ci, Mois dernier) et le même
  calendrier que l'export (jours sans mesure en noir). Premier clic = premier jour ; sans second clic, la plage va
  **jusqu'à aujourd'hui** et suit les nouvelles mesures. Même jour deux fois = un seul jour. 31 jours au plus.
- Le bouton affiche la plage choisie (« 7–13 déc. », « 9 déc. → ») ; elle est retrouvée à la visite suivante.
- Plage entièrement passée : la pastille d'état indique « Archive » au lieu de l'état du capteur, et aucune requête
  n'est refaite toutes les 5 minutes. Export « Période affichée », station de référence et menu « Pas » suivent la plage.
- Menu « Pas » : largeur plafonnée (il renvoyait « Export CSV » à la ligne sur les longues périodes). FR / EN / JA, tests ajoutés.

## 16 décembre 2026 : chapitre 03 (graphe) refondu en « scène »

- **Tout tient à l'écran.** Sur ordinateur, la scène du graphe (titre, mesures cochées, lecture, graphe, aperçu et commandes)
  est épinglée en haut et s'adapte à la hauteur de la fenêtre, plein écran ou non : la lecture des valeurs n'est plus
  masquée et on n'est plus « trop bas » après un clic.
- **Le graphe grandit au défilement**, comme dans l'introduction, jusqu'aux bords de la fenêtre, puis se resserre en
  remontant. Plus de clic pour l'élargir.
- **Zoom sans « activer » le graphe** : glisser sur le graphe choisit une plage, double-clic pour tout voir, Ctrl + molette,
  boutons − / + / réinitialiser, aperçu et interrupteur « Molette » (la molette zoome tant que la souris est sur le graphe).
  Le bandeau et l'étiquette « cliquez pour activer » sont supprimés ; une ligne d'aide discrète les remplace.
- Le cadre de lecture affiche la dernière mesure au repos (au lieu d'un cadre vide) et ne réserve plus que la hauteur utile.
- Aperçu et commandes de zoom sur une seule ligne ; panneau d'échelle flottant. FR / EN / JA mis à jour, tests ajoutés.

## 16 décembre 2026 : modèle expérimental débloqué (borne sur la pente effective, plage de f)

Cause : le modèle expérimental (enrichi) était refusé pour PM1 et PM2.5 (« coefficients hors des bornes physiques ») alors qu'il réduit l'erreur validée
jour par jour d'environ 45 à 50 % par rapport à la correction retenue. Le coefficient d du terme d·x·(f − f₀) était borné à [−10 ; 10], or f (part en
nombre des particules de moins de 1 µm) ne varie que de ≈ 0,99 à 1 : un d de plusieurs centaines est normal. Correction : la borne porte sur la pente
effective a + d·(f − f₀), qui doit rester dans [0,2 ; 5] (comme a) sur toute la plage de f apprise ; et cette plage est désormais celle des centiles
10-90 % de f (et non min-max), car dans la queue la pente devenait négative. Le site et le relais ramenaient déjà f dans la plage publiée : leur code et la
formule ne changent pas. PM10 passe aussi les garde-fous (gain d'environ 5 % sur le calibrage actuel, validé jour par jour, mais l'intervalle de confiance
inclut 0). Fichiers : `.github/scripts/calibrage-calcul.mjs`, `tests/calibrage.test.mjs`.

## 16 décembre 2026 : points forts de l'introduction revus d'après le firmware

Chaque carte des points forts a été vérifiée par rapport au code de la carte et du site.
- Retirée : la détection d'aération (chute de 100 ppm en ~2 min). Elle est calculée par la carte, mais n'est ni affichée ni envoyée.
- Corrigée : « 10 s ». Le pic de la période n'est plus envoyé ; chaque mesure envoyée est la moyenne des 10 lectures.
- Ajoutée : le calibrage face à la station AtmoSud de Marseille-Longchamp (valeurs corrigées sur l'écran et sur le site).
- Précisées : l'alerte « AÉRER » (affichée aussitôt, puis répétée tant que le CO₂ reste au-dessus de 1 000 ppm) et les 6 niveaux ATMO
  (mêmes niveaux sur l'écran et sur le site). Nouvel ordre : mesures, capteurs, rythme, indice, alerte, calibrage, hors ligne.
- Température et humidité retirées de la présentation (manifeste), de l'accueil, de la description de la page et du tampon de
  chargement : le site ne les affiche plus. Elles restent mentionnées là où elles servent réellement (calibrage, export, pied de page).
Fichiers : `index.html`, `lang/fr.js`, `lang/en.js`, `lang/ja.js` (version `20261216a`).

## 13 décembre 2026 : calibrage refusé par une carte au programme ancien

Depuis l'arrivée des modèles étendus (`quadratique`, `interaction`, `complet`), le bloc envoyé à la carte pouvait contenir 7 nombres
pour une particule. Une carte dont le programme est antérieur à la version 2612131015 ne lit que 5 nombres et refuse alors TOUT le
calibrage (« Calibrage … reçu du relais : illisible ou hors bornes, ignoré. », le nombre affiché étant l'empreinte du bloc).
`calibration.json` contient désormais deux blocs : `carte`, lisible par tous les programmes (5 nombres par particule, 2 pour le CO2 ;
un modèle étendu y est remplacé par le meilleur modèle à 5 nombres, `repli_carte`, choisi avec les mêmes règles et garde-fous, ou
absent s'il n'y en a pas), et `carte_etendu`, le calibrage complet, publié seulement quand il diffère. Le relais remet le bloc complet
aux cartes qui savent le lire (en-tête `X-Version` ≥ 2612131015, sans CO2 à 10 nombres) et le bloc compatible aux autres ; un ancien
fichier aux tableaux trop longs est réduit à ce que la carte lit, sous une autre empreinte.
Sans redéploiement, le relais actuel lit déjà le bloc `carte` : l'ancienne carte reçoit un calibrage qu'elle accepte dès la
prochaine publication du site. Relais à redéployer (`npx wrangler deploy` dans `relais/`) pour que les cartes à jour reçoivent le
modèle étendu. Firmware inchangé.
Fichiers : `.github/scripts/calibrage-calcul.mjs` (`repliCarte`, `blocsCarte`), `.github/scripts/calibrer.mjs`, `relais/src/index.js`
(`blocCalibrage`, `calibragePourCarte`), tests.

## 13 décembre 2026 : CO2, température de la station et humidité du NextPM pour decalage_th

`decalage_th` revient : y = x + b + c·(h − h₀) + e·(T − T₀), avec T = température de l'air à la station AtmoSud et h = humidité interne
du NextPM (la station ne mesure pas l'humidité). Comme `decalage_t`, c'est un **témoin** de la comparaison (Récap'air), jamais candidat au
calibrage appliqué : la carte et le site ne connaissent pas la température de la station au moment de corriger. Disponible à partir de
3 jours, si T et h sont connues sur au moins 80 % des heures ; mêmes garde-fous (plages apprises, terme plafonné à ±100 ppm).
Fichiers : `.github/scripts/calibrage-calcul.mjs`, `.github/scripts/calibrer.mjs`, `js/export-controles.js`, `lang/*.js`, tests.

## 13 décembre 2026 : CO2, température de la station de référence à la place du NextPM

La température et l'humidité internes du NextPM (air chauffé dans le capteur) ne servent plus au CO2 ; elles restent utilisées pour les
particules. Le script de calibrage lit désormais la température de l'air mesurée par la station AtmoSud (code 54, au quart d'heure, même
datation que les polluants) et l'utilise comme variable T de `decalage_t`. La station ne mesure pas l'humidité : `decalage_th` est retiré.
`decalage_t` devient un **témoin** : il figure dans la comparaison du Récap'air (marqué `temoin`) pour montrer l'effet de la température,
mais il n'est jamais candidat au calibrage appliqué, car ni la carte ni le site ne connaissent la température de la station au moment de
corriger, et hors colocalisation le capteur est dans une pièce. Le calibrage appliqué choisit entre `decalage`, `proportionnel`,
`lineaire_co2` et `derive` (même parcimonie stricte, mêmes garde-fous) et la carte reçoit toujours `[b, a]`. Le firmware n'est pas modifié :
le format à 10 nombres reste lisible par la carte et le relais, mais n'est plus produit.
Fichiers : `.github/scripts/calibrer.mjs`, `.github/scripts/calibrage-calcul.mjs`, `js/recap.js`, `js/export-controles.js`, `lang/*.js`,
tests.

## 13 décembre 2026 : quatre nouvelles corrections en compétition pour le CO2

Le calibrage du CO2 essaie désormais six formules (avant : deux) : `decalage` (y = x + b), `proportionnel` (y = a·x, pente bornée
[0,8 ; 1,25]), `lineaire_co2` (y = a·x + b), `derive` (y = x + b + g·(t − t_fin), dérive lente du MH-Z19C, |g| ≤ 10 ppm/jour, appliquée
comme le décalage estimé à la fin de la colocalisation, jamais prolongée), `decalage_t` (y = x + b + e·(T − T₀)) et `decalage_th`
(y = x + b + c·(h − h₀) + e·(T − T₀)), T et h étant la température et l'humidité internes du NextPM. Garde-fous : dérive et
température/humidité seulement à partir de 3 jours et si T (et h) sont mesurées sur au moins 80 % des heures ; h et T ramenées dans la
plage apprise, terme plafonné à ±100 ppm ; valeur corrigée jamais sous 350 ppm ; candidat hors bornes écarté du concours ; pas de budget
d'incertitude pour les modèles température/humidité. Choix par **parcimonie stricte** : un modèle doit battre d'au moins 3 % le décalage
ET chacun des modèles qui ont moins de paramètres que lui. Les modèles température/humidité sont envoyés à la carte en 10 nombres
`[b, a, c, h0, e, T0, h_min, h_max, T_min, T_max]` ; les autres restent `[b, a]`.
Fichiers : script de calibrage, `js/logique/correction.mjs` (`corrigerCO2`), `relais/src/index.js`, `Firmware/src/main.cpp`
(`corrigerCO2`, `recevoirCalibrage`, `CAL_FORMAT` 3), `js/recap.js`, `js/export-controles.js`, `lang/*.js`, tests.
**Relais à redéployer et carte à reflasher** pour un modèle température/humidité : un relais ou une carte non mis à jour ignore ce
calibrage et garde le précédent.

## 13 décembre 2026 : trois formules étendues (courbure, interaction humidité, modèle complet)

Le concours des particules passe à neuf formules : `quadratique` (y = ax + b + q·x²), `interaction` (y = ax + b + c·(h − h₀) + dh·x·(h − h₀)) et
`complet` (masse sèche + courbure + humidité + interaction, κ cherché sur grille). Deux coefficients de plus, `q` et `dh`, publiés dans
`calibration.json` seulement pour ces modèles et envoyés à la carte en 6e et 7e position (7 nombres au lieu de 5). Garde-fous : bornes
q ∈ [−0,05 ; 0,05] et dh ∈ [−0,2 ; 0,2], valeur corrigée plafonnée à 5 × la mesure brute (plancher 20 % inchangé), `complet` seulement à
pleine confiance, pas de budget d'incertitude pour ces modèles. Récap'air : les 6 meilleures formules (plus celle du site) sont montrées.
Fichiers : script de calibrage, `js/logique/correction.mjs`, `relais/src/index.js`, `Firmware/src/main.cpp` (`CoefPM`, `corrigerPM`,
`lireCoefPM`, `CAL_FORMAT` 2), `js/recap.js`, `js/export-controles.js`, `lang/*.js`, tests.
**Carte à reflasher** pour appliquer un modèle étendu ; une carte non reflashée ignore le calibrage à 7 nombres et garde le précédent.

## 13 décembre 2026 : deux nouvelles formules en compétition pour les particules

Le calibrage essaie désormais six formules pour PM1, PM2.5 et PM10 (avant : quatre) : en plus de la règle de trois, de la droite, de la
régression multiple (humidité) et de la correction hygroscopique, `ratio_sec` (y = a·x_sec, règle de trois sur la masse sèche) et
`hygro_hr` (y = a·x_sec + b + c·(h − h₀), masse sèche et écart d'humidité). Elles gardent les coefficients (a, b, c, k, h₀) : le site, le relais
et la carte les appliquent sans changement. Comme pour la correction hygroscopique, elles ne sont retenues qu'à pleine confiance (w ≥ 0,98),
et une formule plus riche ne remplace la plus simple que si elle réduit l'erreur validée d'au moins 3 %. Libellés FR/EN/JA, Récap'air
et fiche de métrologie mis à jour. Fichiers : `.github/scripts/calibrage-calcul.mjs`, `js/recap.js`, `js/export-controles.js`, `lang/*.js`, `tests/calibrage.test.mjs`.

## 11 décembre 2026 : modèle expérimental à 0 quand l'air est très propre

Cause : le modèle enrichi est une droite y = a·x + b + … ajustée sur la colocalisation. Quand les particules chutent sous le niveau
où l'ordonnée à l'origine b (négative) l'emporte, la droite passe sous zéro : la valeur était ramenée à 0, ou le point supprimé si elle
descendait sous −1 µg/m³. Correction : la valeur du modèle ne descend plus sous 20 % de la mesure brute (`PLANCHER_ENRICHI`, site et
script de calibrage). Même plancher sur la correction simple (`js/logique/correction.mjs`, script et firmware `corrigerPM`, `PLANCHER_PM`) : la carte doit être reflashée. Fichiers : `js/station-calibrage.js`, `.github/scripts/calibrage-calcul.mjs`.

## 10 décembre 2026 : export CSV complété pour recalculer l'étalonnage dans un tableur

L'export CSV contient désormais, quand ils existent :
- `temp_nextpm_C` : température interne du NextPM (et `hum_nextpm_pct` même sans correction) ;
- `n_0_3-0_5um_par_L` … `n_5-10um_par_L` : les 5 classes de taille (particules par litre ; une mesure sur six porte les classes) ;
- `station_<grandeur>_<unité>` : valeurs de la station de référence AtmoSud sur la période de colocalisation (intervalle qui contient
  la ligne, ou moyenne des intervalles de la case si le pas est plus large). Si AtmoSud ne répond pas, le fichier est fait sans ces colonnes.

Une requête de l'export refusée par le serveur avec une erreur 5xx est refaite sur deux moitiés de la plage (8 échecs au plus) avant d'abandonner.

La fiche de métrologie décrit ces colonnes. Fichiers : `js/station-calibrage.js` (classes conservées), `js/export-controles.js`, `lang/*.js`.

## 9 décembre 2026 (8e étape) : console en temps réel, outils et application installable

- **Temps réel (WebSocket)** : la console reçoit l'état dès qu'il change, avec repli automatique sur l'interrogation classique.
- **Palette de commandes** (Ctrl+K) et **historique** des commandes envoyées, avec l'heure de prise en charge par la carte.
- **Commandes planifiées** (dans un délai, une fois, chaque jour) exécutées par le relais via une alarme.
- **Historique des mises à jour** avec les phases chronométrées et la commande `maj retour` (retour à la version précédente).
- **Diagnostic réseau** : durée des échanges et signal Wi-Fi, en graphiques.
- **`status` complet** : mémoire, fréquence, partitions, tailles, durée du dernier échange.
- **Application installable (PWA)** : manifeste, icônes, service worker minimal sans cache.
- **Suivi de mise à jour piloté par le journal de la carte** : dès que la signature est vérifiée, la console passe à
  l'étape de préparation (point au début de la barre, effacement de la mémoire), puis au téléchargement. Une recherche
  sans installation (« à jour », « Pour l'installer ») ou un refus (signature, relais injoignable...) termine le suivi
  tout de suite, avec la raison : plus de blocage sur « Vérification ».
- **Barres des étapes proportionnelles au travail fait** : chaque segment du haut (Vérification, Téléchargement,
  Installation, Redémarrage, Validation) se remplit progressivement. Téléchargement : octets reçus ; autres étapes : temps
  écoulé rapproché de la durée habituelle (médiane des mises à jour déjà faites). Un point au début de la barre indique
  une étape imminente qui n'a pas commencé.
- **Bandeau du haut** : le voyant et l'état se recalculent avec l'horloge (une carte qui se tait passe en « Silencieuse »
  sans recharger la page) ; pendant le téléchargement, il indique l'âge du dernier octet reçu.
- **Accusé de réception avant le redémarrage** : `reboot`, `maj retour`, `maj` et `maj installer` écrivent leur message, et la
  carte l'envoie au relais AVANT de redémarrer (ou de commencer le long travail de vérification et de téléchargement),
  au lieu de le livrer après. Retour automatique à l'ancienne version : même envoi du journal avant le redémarrage.
- **Suivi de mise à jour jusqu'à la validation** : une recherche de mise à jour faite par la carte pendant la validation
  ne remplace plus le suivi ; le bandeau reste affiché jusqu'à « validée » ou « échec ».
- **Commande `calib` / `calib oui` (calibrage du zéro CO₂) retirée** de la carte, du relais et de la console (l'auto-calibration
  ABC du capteur reste active).
- **Mise à jour : « Vérification » ne reste plus affiché pendant que la carte prépare puis télécharge** : la carte prévient
  le relais (`/carte/maj-etape`) juste avant d'effacer son emplacement (2 à 10 s sans aucun échange), et garde la connexion
  du manifeste ouverte jusqu'au téléchargement (plus de seconde poignée de main de 6 à 7 s).
- **Liaison carte ↔ relais : la connexion gardée l'était en théorie seulement** : le destructeur de `HTTPClient` ferme le
  client prêté, et un `HTTPClient` local était détruit à la fin de chaque échange, donc la poignée de main chiffrée (~6 s)
  était refaite à chaque fois malgré `setReuse(true)`. L'objet est maintenant persistant (`static`) pour les échanges, et la
  mise à jour utilise un seul `HTTPClient` du manifeste au téléchargement. Si le serveur ferme quand même la connexion, la
  carte l'écrit une fois toutes les 10 min dans la console au lieu de rester silencieuse.
- **Mise à jour réussie affichée « arrêtée »** : un échec déclaré sur simple délai (90 s sans téléchargement, 2 min sans octet,
  3 min sans redémarrage) est désormais provisoire. Si la carte redémarre ensuite dans la version attendue, le suivi reprend à
  « redémarrée » puis « validée », et l'historique n'enregistre l'échec qu'au bout de 10 min sans démenti.
- **Barre de téléchargement fidèle** : le relais comptait les octets au moment où il les remettait à Cloudflare, qui les garde
  en mémoire tampon en une seconde : la barre sautait à 100 %. La carte demande maintenant le programme par tranches de
  16 Ko sur la connexion gardée (`/carte/firmware?de=…&n=…`) ; chaque tranche n'est donnée qu'une fois la précédente reçue
  et écrite, donc la barre suit ce que la carte a réellement reçu. Le relais lit le fichier chez GitHub une seule fois. Une
  tranche qui échoue est redemandée exactement où l'écriture s'est arrêtée (reprise sur coupure). La taille des tranches
  s'adapte au débit (16 à 64 Ko) : chaque tranche coûte un aller-retour, qui dominait sur une liaison lente. Un ancien relais sans
  tranches reste compatible (un seul flux).
- **Panne Internet : plus de nouvel essai toutes les 3 s** : le journal à moitié plein force un échange sans attendre, mais
  pendant une panne ce sont les messages d'échec (et le diagnostic réseau) qui le remplissaient : la carte réessayait en boucle
  malgré « nouvel essai dans 300 s » et perdait 500 lignes de journal. Ce déclencheur est désactivé tant que les échanges échouent.
- **Connexion non gardée : le message donne maintenant l'en-tête `Connection` renvoyé par le relais** et la taille annoncée de la
  réponse, pour savoir si le serveur ferme la connexion ou si la bibliothèque ne la réutilise pas.
- **Diagnostic complet de la liaison avec le relais** : commande `diag relais` (ou `diag`, aussi à distance, bouton « Diagnostic
  de la liaison » dans la console, sans aucune connexion HTTPS donc utilisable même quand le relais ne répond plus). Elle
  affiche : configuration (jeton présent, longueur), Wi-Fi (signal, canal, coupures subies et leur raison), heure réglée ou non,
  mémoire (libre, plus grand bloc, minimum, pile de la tâche), état de la tâche du relais, compteurs d'échanges, **connexion
  gardée** (échanges gardés / neufs, durée moyenne de chacun, en-tête `Connection` du relais, fois où elle s'est fermée), échecs
  **par cause** (connexion impossible, certificat / TLS, mémoire, délai, connexion coupée, jeton, quota, erreur du relais) avec
  les 5 derniers incidents complets (code, explication, étape, durées, mémoire, Wi-Fi, texte TLS) et le conseil pour la cause
  probable, la cause du dernier redémarrage, l'historique des plantages, et la **dernière mise à jour** (étape atteinte, octets,
  tranches refaites, raison de l'arrêt).
- **Raisons détaillées** : chaque échange échoué écrit au journal sa cause, son code expliqué en clair, l'étape où il a échoué
  et les durées ; chaque arrêt de mise à jour dit précisément pourquoi (manifeste incomplet ou illisible, signature, emplacement
  trop petit, effacement refusé, tranche refusée 3 fois, fichier incomplet, empreinte différente, image refusée par la mémoire
  flash). Le relais reconnaît aussi « téléchargement interrompu ».
- **Connexion gardée : le 1er échange de chaque série demandait « Connection: close »** : le diagnostic a montré un en-tête
  `Connection: close` renvoyé par le relais, qui répondait simplement à la demande de la carte (elle ne savait pas encore que la
  console était ouverte). La carte demande maintenant toujours `keep-alive` et ferme elle-même la connexion au repos.
- **Connexion gardée : série de 4 échanges seulement** : le diagnostic donnait 14 échanges gardés (335 ms) contre 133 neufs
  (6,4 s). La série était bornée à 4 échanges pour laisser la place à AirCarto, ce qui refaisait une poignée de main tous les 4
  échanges. La connexion reste maintenant gardée tant que la console est ouverte et se ferme dès qu'une autre tâche attend le
  verrou HTTPS (AirCarto, mise à jour), à la fin de l'échange en cours (1 à 2 s) ; borne de sécurité : 60 échanges.
- **Téléchargement de la mise à jour trop lent (~12 Ko/s)** : les tranches s'adaptent mieux (jusqu'à 128 Ko quand chaque tranche
  doit rouvrir une connexion, 64 Ko sinon) et `diag relais` détaille le téléchargement : débit moyen, nombre de connexions
  neuves, en-tête `Connection` de la dernière tranche, temps passé sur les tranches et temps passé à écrire en flash, pour
  savoir si le temps part dans la poignée de main, le réseau ou l'écriture.
- **Téléchargement de la mise à jour : Wi-Fi sans veille et Bluetooth au repos** : pendant le téléchargement seulement, la carte
  coupe l'économie d'énergie du Wi-Fi (le point d'accès retenait chaque paquet jusqu'à la balise suivante, ce qui bridait le
  débit) et cesse d'annoncer sa présence en Bluetooth (radio partagée) ; tout est remis à la fin. Si un téléphone est connecté
  en Bluetooth, le Wi-Fi garde son économie d'énergie. Un résumé (débit, tranches, connexions neuves, temps d'écriture en flash)
  est écrit dans le journal à la fin du téléchargement, car `diag relais` est effacé par le redémarrage.
- **Téléchargement de la mise à jour : lecture par blocs** : la carte lisait la réponse HTTPS octet par octet (chaque octet
  coûtait un contrôle et une lecture chiffrée), ce qui plafonnait le débit vers 20 Ko/s même avec un bon signal Wi-Fi. Elle lit
  maintenant des blocs de 1460 octets (même mémoire temporaire qu'avant) ; l'ancienne méthode reste en secours.
- **Commande `maj debit`** (aussi à distance) : mesure le débit du relais vers la carte sans rien écrire en flash, une fois écran
  allumé puis une fois écran éteint, pour savoir si l'écran ou l'écriture en flash ralentit le téléchargement. Aucune mise à jour
  n'est installée.
- **Téléchargement de la mise à jour : tranches qui doublent jusqu'à 512 Ko** : mesuré, un gros morceau servi d'un coup arrive
  presque instantanément alors que des tranches de 16 à 64 Ko restaient à ~20 Ko/s (chaque tranche repart d'un débit TCP
  lent). La tranche double à chaque fois (16, 32, 64... 512 Ko) ; la barre de l'écran de la carte suit toujours les octets écrits.
  Un relais plus ancien (limite de 128 Ko) est détecté : la taille retombe à 64 Ko.
- **Commande `wifi rx`** (aussi à distance) : règle le plafond des tampons de réception Wi-Fi (6 à 32, 12 par défaut), effectif
  au redémarrage suivant, pour tester s'il limite le débit du téléchargement. Sans argument : affiche la valeur appliquée.
- **« maj debit » sans état de mise à jour** : le test de débit n'ouvre plus de suivi (vérification, téléchargement, installation)
  dans la console et ne laisse plus de bande bloquée. Il utilise une tranche de test (`essai=1`) que le relais sert sans rien
  modifier du suivi.
- **Messages de commande plus sobres** : le préfixe « Bien reçu : » est retiré ; le message d'accusé (redémarrage, recherche ou
  installation de mise à jour, retour arrière) est conservé, sans ce préfixe.
- **Bandeau « Prochain en retard »** : ambre foncé en thème clair (le jaune de l'indice était illisible sur fond blanc).
- **Page Réseau et bandeau : fin du faux « retard »** : le relais annonce le temps réel entre deux échanges (délai annoncé
  + durée mesurée d'un échange, médiane des 7 derniers) ; le bandeau (« Prochain dans… », voyant) et le graphique jugent
  d'après lui. Avant, un échange de 6,7 s comparé à un délai de 2 s s'affichait en ambre.
- **Carte : connexion chiffrée gardée ouverte quand la console est ouverte** : la poignée de main (6 à 7 s) n'est faite
  qu'une fois pour 4 échanges au plus, puis la connexion est fermée et le verrou HTTPS rendu (AirCarto, mises à jour).
  Interrupteur : `RELAIS_CONNEXION_GARDEE` (0 = une connexion par échange comme avant). Non compilé ni testé sur carte.

## 9 décembre 2026 (7e étape) : barre de progression des mises à jour plus fiable

À déployer : le relais (`npx wrangler deploy` dans `relais/`) et le programme de la carte.

- **Relais :** les octets sont comptés au moment où la carte les demande (par morceaux de 8 Ko), pas quand le relais les lit chez GitHub : l'avance du compteur sur la carte est de l'ordre de 8 Ko. Si GitHub n'annonce pas de taille, celle du manifeste sert de repli. La taille reste annoncée à la carte. Un téléchargement coupé par la carte, ou sans aucun octet depuis 2 min, est déclaré arrêté.
- **Console :** la barre reste affichée, pleine, pendant l'installation. Elle passe à l'or quand plus rien n'arrive depuis 5 s, devient une barre « en cours » si aucune taille n'est connue, et saute à zéro sans glisser quand la carte relance le téléchargement.
- **Écran de la carte :** la barre du bas passe de cyan à or quand plus un octet n'arrive depuis 4 s.

## 9 décembre 2026 (6e étape) : console de la carte refaite, échanges carte ↔ relais plus rapides

À déployer : le relais (`npx wrangler deploy` dans `relais/`) et le programme de la carte (flash USB ou `maj installer`).
Les deux restent compatibles avec l'ancienne version de l'autre.

- **Console (`relais/src/console.html`), refaite entièrement.** Mêmes touches et mêmes commandes qu'avant ; tout le reste
  est nouveau : bandeau avec l'état de la carte et une **frise des échanges** (une LED par seconde : chaque échange de
  la carte avec le relais, et le prochain attendu, avec un compte à rebours), pupitre de commandes, journal avec
  **filtre texte**, quota en jauges dans le menu « Session et quota », alertes (relais injoignable, pause, quota) dans le
  bandeau. Thème sombre par défaut, clair si le système le demande ; deux onglets sur téléphone.
- **Suivi d'une mise à jour, étape par étape.** Pendant le téléchargement la carte ne peut rien envoyer d'autre (une
  seule connexion HTTPS à la fois) : c'est maintenant le **relais** qui compte les octets qu'il lui transmet. La console
  affiche vérification, téléchargement (pourcentage, débit, temps restant), installation et redémarrage, reconnexion,
  validation, et un chronomètre de l'appui sur « Installer » à la validation. Plus de longue attente sans nouvelles.
  Pendant une mise à jour, la console relève toutes les secondes et ne se met pas en pause.
- **Carte plus réactive** (`Firmware/src/main.cpp`) :
  - repos à **20 s** au lieu de 30 s : une console qu'on ouvre attend la carte 20 s au plus ;
  - nouveau rythme **veille** (5 s) pendant les 3 minutes qui suivent la dernière visite de la console (onglet caché,
    page rechargée) : au retour, le direct reprend en 5 s au plus au lieu de 30 s ;
  - après un échec de **connexion** (réseau, TLS), nouvel essai après 5 s, 10 s, 20 s… (5 min au plus) au lieu de 30 s,
    60 s, 90 s : le 1er échange qui suit un redémarrage échoue souvent parce que le réseau n'est pas encore prêt. Une
    erreur renvoyée par le relais (jeton refusé, quota) garde l'ancien espacement ;
  - le **Wi-Fi démarre avant l'animation du logo** (~7 s) et se connecte pendant qu'elle se joue : chaque démarrage,
    mise à jour comprise, rejoint le relais jusqu'à 7 s plus tôt ;
  - en-tête `X-Proto: 2` : le relais sait quel rythme suit la carte (une carte plus ancienne reste affichée à 30 s).
- **Relais (`relais/src/index.js`)** : champ `veille` dans la réponse de `/carte/sync` ; `/api/journal` renvoie aussi le
  rythme annoncé à la carte, ses derniers échanges et le suivi de mise à jour (`maj`). Ces valeurs sont gardées dans la
  ligne `memoire` déjà écrite à chaque réveil du Durable Object : **aucune écriture en plus** sur le quota.
- Coût : au repos, ~4 300 échanges par jour au lieu de ~2 900 (quota gratuit : 100 000 requêtes par jour).
- Testé : relais lancé en local (`wrangler dev`) avec une carte simulée (rythmes, commandes, mise à jour complète avec
  téléchargement ralenti, redémarrage, validation), console vérifiée dans Chrome sur ordinateur et téléphone, thèmes
  sombre et clair. Le programme de la carte n'a **pas pu être compilé ici** (registre PlatformIO inaccessible) : à
  compiler avant de le publier.

## 9 décembre 2026 (5e étape) : accessibilité

- **Titres :** le h1 de la page est « La Bonne M'air » (introduction). La question du bandeau (« Quelle est la qualité de l'air ici ? »)
  devient un h2 de même apparence (`font-size: 2em` conservé dans `.titre`) ; le titre de l'écran d'entrée (une boîte de dialogue)
  n'est plus un titre. Plus aucun titre avant le h1. Vérifié : mêmes tailles et mêmes boîtes qu'avant.
- **Résumé des graphes :** un paragraphe masqué (`#resume-graphe-air`, relié au canvas par `aria-describedby`) donne en texte le nombre de
  points, la période, et pour chaque courbe visible la dernière valeur, le minimum, le maximum et la moyenne (`majResumeGraphe`,
  js/graphes.js). Mis à jour à chaque dessin, à chaque case cochée ou décochée et à chaque changement de langue (clés
  `graphe.resume_*` en fr, en, ja). Le chapitre température / humidité, en commentaire dans le HTML, aura le sien dès qu'il sera remis.
- **Cibles tactiles :** `css/adaptatif.css`, bloc `@media (pointer: coarse)` : « Continuer sans plein écran » à 44 px, zone de toucher
  agrandie (élément invisible, sans changer la mise en page) pour « Voir les mesures » et « Haut de page ». Les autres boutons avaient
  déjà 44 px ; les pastilles du sommaire (34 px, espacées) et le bandeau (déjà élargi) restent tels quels.
- **Contrastes :** audit de tous les textes visibles (couleur, opacité, fond) : aucun défaut réel (seuls restent les boutons
  désactivés, exemptés, et du texte peint en dégradé, mesuré à tort).
- **Stress test :** testé sous la CSP : les workers `blob:` démarrent ; un worker externe et un script en ligne sont bloqués.
- Numéro de version des fichiers (`?v=`) passé à `20261209d`.
- **Dépôt :** les commits sont signés (SSH) et portent l'adresse GitHub du propriétaire ; les balises d'aperçu de partage (Open Graph, Twitter) ont été retirées.

## 9 décembre 2026 (4e étape) : polices hébergées

- Archivo (variable : graisse et largeur), Chivo Mono (400, 500, 600) et Cinzel Decorative (700) sont servies depuis `fonts/` et
  déclarées dans `css/polices.css` (sous-ensemble latin, `font-display: swap`). Plus aucune requête vers Google Fonts au chargement.
  Archivo et Chivo Mono 500 sont préchargées. Fichiers issus des paquets npm `@fontsource`, licence SIL OFL.
- Noto Sans JP (japonais) est hébergée aussi (`fonts/noto-sans-jp/`, `css/polices-ja.css`) : police variable en 124 morceaux (5,5 Mo
  au total), dont le navigateur ne télécharge que ceux utilisés par le texte du site, soit 53 morceaux et environ 1,1 Mo. Elle n'est
  chargée que si la langue japonaise est choisie ou mémorisée (js/i18n.js, `I18N.policeJaponaise()`) ; en français ou en anglais, aucune
  requête. Au passage en japonais, si le téléchargement dépasse 250 ms, le voile de chargement LED du site est remis à l'écran
  (js/chargement-plein-ecran.js, `voileLangue`) jusqu'à ce que la police soit prête (au moins 700 ms une fois affiché, 8 s au plus).
  Ouverture directe en japonais : la police fait partie de l'étape « polices » du premier chargement.
- La CSP n'autorise plus aucun domaine externe pour les polices (`style-src 'self' 'unsafe-inline'`, `font-src 'self'`).
- `fonts/` ajouté à la copie de `.github/workflows/pages.yml`.

## 9 décembre 2026 (3e étape) : politique de sécurité

- `<meta http-equiv="Content-Security-Policy">` : scripts du site uniquement (plus de script en ligne ni de CDN), connexions limitées
  au relais, à l'API AtmoSud et à GitHub, `worker-src blob:` pour le stress test. Testée dans Chrome (chargement, Récap'air, langue,
  export, période, worker) : aucune violation. Le style en ligne reste permis (attributs `style` du HTML).
- Contraste du texte atténué (`--doux` #52616b sur #f2f4f0) : 5,8 : 1, conforme (minimum 4,5 : 1). Rien à changer.

## 9 décembre 2026 (2e étape) : logique pure en modules ES

- `js/logique/` : `commun`, `seuils`, `mesures`, `correction` (modules ES) et `pont.mjs`. Les fonctions déplacées gardent leurs
  noms et leurs arguments pour les scripts classiques ; `corrigerMesure`, `coefCorrection`, `incertitudeMesure` et
  `incertitudeDisponible` restent dans `js/station-calibrage.js` comme petites enveloppes qui passent l'état de la page
  (`calibrage`, `correctionVoulue`) aux versions pures (`…Avec(etat, …)`).
- Les tests importent directement les modules (plus de contexte factice).
- `?v=…` aussi dans les `import` des modules : à changer en même temps que dans `index.html`.

## 9 décembre 2026 (1re étape)

- Séparation de `index.html` (9 730 lignes) en `css/` (7 fichiers) et `js/` (14 fichiers) : rendu et comportement identiques
  (comparaison avant/après dans Chrome, PC et téléphone).
- Chart.js servi par le site (`js/vendor/chart.umd.js`) au lieu de jsDelivr : plus de requête vers un CDN.
- Plus d'attributs `onload` / `onerror` dans le HTML (ils sont posés par `js/demarrage-tete.js`).
- `<meta name="referrer" content="no-referrer">`, balises Open Graph et Twitter (aperçu des liens partagés).
- Lien d'évitement « Aller aux mesures » (visible au premier appui sur Tab) ; clé de traduction `a11y.eviter` (fr, en, ja).
- La requête à l'API GitHub du pied de page (détection d'une mise en ligne en cours) ne part que lorsque le pied de page
  arrive à l'écran, et une seule fois.
- Tests de la logique pure : indice ATMO, correction, incertitude, regroupement, mesures isolées, pics locaux.
- Historique « Avant : … Désormais : … » des commentaires déplacé ici (voir plus bas).

## Historique des choix de conception

Texte d'origine des commentaires du code qui racontaient l'état précédent (le code garde seulement la règle actuelle).

### Verdict : une seule mise en page du bandeau (js/affichage.js)

> Vrai pendant afficherVerdict : ajusterHero (plusieurs mises en page forcées du bandeau) n'y est fait qu'une fois, à la
> fin, une fois les lignes sous le verdict écrites. Avant, il était fait deux fois de suite (le premier résultat était
> aussitôt recalculé) : ~7 ms de gagnés au téléphone à chaque nouveau verdict, dont l'arrivée des mesures au chargement.

### Zoom des graphes : événements fusionnés par image (js/graphes-zoom.js)

> déjà à jour dans zooms[] : rien n'est perdu). Avant, chaque événement relançait toute la mise à jour du graphe.

### Station de référence : rafraîchissement partiel (js/station-calibrage.js)

> Rafraîchissement : seules les dernières heures sont redemandées et raccordées aux données déjà reçues. Avant, toute
> la période l'était toutes les 5 minutes (sur un an : ~50 s de requête, pendant laquelle un échec effaçait la station).

### Modèle expérimental : ronds creux (js/station-calibrage.js)

> Avant : trait large et translucide (gris et flou à l'écran) ; avant encore, pointillés confondus avec les tirets de
> la station : les ronds se distinguent de l'un comme de l'autre, sans dépendre de la couleur.

### Mise à jour automatique des graphes (js/station-calibrage.js)

> Avant, les 3 graphes étaient détruits puis reconstruits entièrement, ce qui figeait la page un instant,
> y compris en plein défilement.

### Point d'état et onde : un seul repère SVG (css/hero.css)

> le même repère, donc restent parfaitement concentriques. Avant, Firefox arrondissait au pixel séparément le point
> (9 px dans le pied de page) et la zone de l'onde (28,8 px) : l'onde était décalée d'un demi-pixel à un pixel. */

### Jeu de particules : inertie (js/chargement-plein-ecran.js)

> Avant : 0,96 par image (la moitié de la vitesse perdue en 0,3 s) et une lueur éteinte en 0,2 s,
> donc tout était figé moins d'une seconde après le geste.

### Moteur de défilement : géométrie mesurée une fois (js/story-scrolling.js)

> Avant : à chaque image, le script relisait la position de chaque section (getBoundingClientRect) en alternant
> avec des écritures de styles, ce qui forçait le navigateur à recalculer la mise en page plusieurs fois par image.
> Maintenant : la géométrie est mesurée UNE fois

### Crans : animation précalculée (Web Animations) (js/story-scrolling.js)

> courbe. Avant, le script réécrivait à chaque image le style de chaque élément de la scène. Chrome confie ces
> changements à la carte graphique, mais Firefox (ordinateur et Android) recalcule alors une partie de la page sur le
> processeur à chaque image : les transitions saccadaient. Désormais, au début d'un cran,

### Coins arrondis du bandeau (js/story-scrolling.js)

> Coins arrondis du bandeau pendant son passage vers les mesures. Avant : border-radius changé à chaque image, ce qui
> obligeait à repeindre tout le bandeau (plein écran) et son masque. Désormais, quatre quarts

### Défilement par crans (molette, clavier, doigt) (js/story-scrolling.js)

> Avant, chaque coup de molette avançait les scènes d'une distance quelconque : on s'arrêtait souvent au milieu d'un
> fondu (affiche encore floue, nom à moitié effacé). Désormais, de l'ouverture

### Molette : un cran par geste (js/story-scrolling.js)

> Un seul geste envoie des dizaines d'événements. Avant, tout événement arrivé moins de 160 ms après le précédent
> était ignoré : en tournant la molette sans s'arrêter, AUCUN cran n'était pris en compte avant une pause.
> Désormais :

### Crans au doigt (js/story-scrolling.js)

> Avant, le doigt gardait le défilement libre du navigateur : avec l'élan, on s'arrêtait n'importe où, souvent au
> milieu d'un fondu, et les scènes défilaient par à-coups. Désormais, dans l'introduction, un glissement vertical

### Récap'air : disque qui s'ouvre (js/recap.js)

> Avant : un disque de 120 px
> agrandi jusqu'à ×20 par transform, que Firefox redessinait flou et par à-coups (taille arrondie au pixel).

