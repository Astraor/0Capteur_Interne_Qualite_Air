/* js/logique/pont.mjs : rend les modules ES de js/logique/ disponibles aux scripts classiques de js/.
   Les scripts classiques (amorce.js … demarrage.js) appellent ces fonctions par leur nom, comme avant l'extraction ; ce pont
   les pose sur `window`. Il est chargé AVANT eux dans index.html : un module et un script `defer` s'exécutent dans l'ordre
   de la page, et tous après l'analyse du HTML.
   ?v=… : à garder identique dans les import ci-dessous, dans js/logique/*.mjs et dans index.html (cache du navigateur). */
import * as commun from "./commun.mjs?v=20261209d";
import * as seuils from "./seuils.mjs?v=20261209d";
import * as mesures from "./mesures.mjs?v=20261209d";
import * as correction from "./correction.mjs?v=20261213c";
import * as colocation from "./colocation.mjs?v=20261216a";
import * as periodes from "./periodes.mjs?v=20261216p";

Object.assign(globalThis, commun, seuils, mesures, correction, colocation, periodes);
