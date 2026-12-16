/* js/graphes.js : 4) Graphes : construction et dessin.
   Script classique (pas un module) : il partage la portée globale avec les autres fichiers de js/, chargés dans l'ordre
   indiqué par les <script> de index.html. Ne pas changer cet ordre. */
// =====================================================================
// 4) GRAPHES
// =====================================================================

// Seuils sur les graphes, chacun sur l'axe de sa mesure (particules à gauche, CO₂ à droite). Un seuil n'est montré
// que si l'une de ses courbes est cochée.
// - Rien d'écrit dans le graphe : les étiquettes (sur fond opaque) cachaient les courbes. Il reste un fin pointillé,
//   tracé SOUS les courbes, et la valeur du seuil dans une pastille de sa couleur, sur l'axe, à côté du graphe. Les
//   graduations trop proches d'une pastille s'effacent pour lui laisser la place.
// - Légende sous le graphe : quel seuil est lequel (mesure, valeurs, unité, source). Un seuil hors de l'échelle
//   affichée y est signalé d'une flèche (↑ au-dessus, ↓ au-dessous).
// - Échelle : si un seuil est juste au-dessus (ou au-dessous) des courbes, l'axe s'étire pour le montrer (au plus
//   +120 % de l'étendue des valeurs, sinon les courbes seraient écrasées en bas du graphe).
// Renvoie le plugin, et les deux rappels à poser sur les axes verticaux (graduations effacées, axe assez large).
function outilsSeuils(lignes) {
  const ETIRE_MAX = 1.2;
  const visibleSur = (chart, l) => chart.data.datasets.some((d, i) => l.champs.includes(d.champ) && chart.isDatasetVisible(i));
  const taille = chart => (chart.width < 480 ? 10 : 11);
  const police = chart => "700 " + taille(chart) + "px " + POLICE_MONO;
  const hauteur = chart => taille(chart) + 5;                       // hauteur d'une pastille
  const surAxe = (chart, id) => lignes.filter(l => l.axe === id && visibleSur(chart, l));

  // Graduations trop proches d'un seuil (la pastille les couvrirait à moitié) : effacées. Appelé pendant le calcul de
  // l'axe, avant que ses pixels ne soient connus : on passe par l'échelle (hauteur du graphe / étendue des valeurs).
  function graduations(scale) {
    const chart = scale.chart, etendue = scale.max - scale.min;
    if (!scale.ticks || !scale.ticks.length || !(etendue > 0)) return;
    const valeurs = surAxe(chart, scale.id).map(l => l.valeur).filter(v => v >= scale.min && v <= scale.max);
    if (!valeurs.length) return;
    const zone = chart.chartArea;
    const h = zone && zone.bottom > zone.top ? zone.bottom - zone.top : Math.max(60, scale.maxHeight - 40);
    const marge = (hauteur(chart) / 2 + 7) * etendue / h;             // demi-pastille + demi-graduation, en valeur
    scale.ticks.forEach(t => { if (valeurs.some(v => Math.abs(t.value - v) < marge)) t.label = ""; });
  }

  // L'axe doit être assez large pour la pastille la plus longue (ex. « 1 000 »), en plus de son titre.
  function largeur(scale) {
    const chart = scale.chart, liste = surAxe(chart, scale.id);
    if (!liste.length || scale.isHorizontal()) return;
    const ctx = scale.ctx;
    ctx.save();
    ctx.font = police(chart);
    const w = Math.max(...liste.map(l => ctx.measureText(nb(l.valeur)).width)) + 8;
    ctx.restore();
    const titre = scale.options.title;
    const blocTitre = titre && titre.display ? ((titre.font && titre.font.size) || 11) * 1.2 + 8 : 0;
    if (scale.width < w + blocTitre + 1) scale.width = Math.ceil(w + blocTitre + 1);
  }

  // Légende sous le graphe (réécrite seulement si quelque chose a changé : courbes cochées, zoom, échelle).
  function legende(chart) {
    const p = legendeDe(chart.canvas);
    if (!p) return;
    const vus = lignes.filter(l => visibleSur(chart, l)).map(l => {
      const e = chart.scales[l.axe];
      const etat = !e ? "" : l.valeur > e.max ? "haut" : l.valeur < e.min ? "bas" : "";
      return { l, etat };
    });
    const sig = vus.map(v => v.l.groupe + v.l.valeur + v.etat).join("|");
    if (sig === chart.__sigLegende) return;
    chart.__sigLegende = sig;
    p.replaceChildren();
    p.hidden = !vus.length;
    if (!vus.length) return;
    p.append(el("span", "sl-titre", trad("seuil.legende")));
    const groupes = [];
    vus.forEach(v => {
      let g = groupes.find(x => x.nom === v.l.groupe);
      if (!g) groupes.push(g = { nom: v.l.groupe, unite: v.l.unite, atmo: v.l.atmo, vus: [] });
      g.vus.push(v);
    });
    groupes.forEach(g => {
      const bloc = el("span", "sl-groupe", g.nom + deuxPoints());
      g.vus.sort((a, b) => a.l.valeur - b.l.valeur).forEach(v => {
        const val = el("b", v.etat ? "hors" : "");
        val.style.setProperty("--c", v.l.couleur);
        val.append(el("i"), (v.etat === "haut" ? "↑ " : v.etat === "bas" ? "↓ " : "") + nb(v.l.valeur));
        if (v.etat) val.title = trad(v.etat === "haut" ? "seuil.hors_haut" : "seuil.hors_bas");
        bloc.append(" ", val);
      });
      bloc.append(" " + g.unite + (g.atmo ? trad("seuil.source") : ""));
      p.append(bloc);
    });
  }

  const plugin = {
    id: "seuils",
    afterDataLimits(chart, args) {
      const echelle = args.scale;
      if (!echelle || !lignes.length) return;
      // Échelle « Manuelle » ou « Serrée » : c'est la personne qui décide de la plage. Sans cette sortie, l'axe était étiré
      // jusqu'au seuil le plus proche (ex. 0–50 devenait 0–106 à cause du seuil à 100) et le réglage semblait sans effet.
      if (echelle.id !== "x" && reglageAxe(chart.canvas.id, echelle.id).mode !== "auto") return;
      const min = echelle.min, max = echelle.max;
      if (!Number.isFinite(min) || !Number.isFinite(max)) return;
      const etendue = Math.max(max - min, 1e-6);
      let haut = max, bas = min;
      lignes.forEach(l => {
        if (l.axe !== echelle.id || !visibleSur(chart, l)) return;
        if (l.valeur > max && l.valeur <= max + etendue * ETIRE_MAX) haut = Math.max(haut, l.valeur + etendue * 0.12);
        if (l.valeur < min && l.valeur >= min - etendue * ETIRE_MAX) bas = Math.min(bas, l.valeur - etendue * 0.12);
      });
      if (haut !== max) echelle.max = haut;
      if (bas !== min) echelle.min = Math.max(bas, min >= 0 && bas < 0 ? 0 : bas);
    },
    afterUpdate(chart) { legende(chart); },
    // Pointillés fins, sous les courbes (au-dessus de la grille)
    beforeDatasetsDraw(chart) {
      if (!lignes.length) return;
      const { ctx, chartArea } = chart;
      ctx.save();
      ctx.setLineDash([3, 4]);
      ctx.lineWidth = 1.3;
      ctx.globalAlpha = 0.85;
      lignes.forEach(l => {
        const echelle = chart.scales[l.axe];
        if (!echelle || !visibleSur(chart, l)) return;
        const y = echelle.getPixelForValue(l.valeur);
        if (y < chartArea.top - 0.5 || y > chartArea.bottom + 0.5) return;
        ctx.strokeStyle = l.couleur;
        ctx.beginPath();
        ctx.moveTo(chartArea.left, y);
        ctx.lineTo(chartArea.right, y);
        ctx.stroke();
      });
      ctx.restore();
    },
    // Pastilles sur les axes, hors du graphe, au bout de chaque pointillé
    afterDraw(chart) {
      if (!lignes.length) return;
      const { ctx, chartArea } = chart;
      const H = hauteur(chart);
      const parAxe = {};
      lignes.forEach(l => {
        const echelle = chart.scales[l.axe];
        if (!echelle || !visibleSur(chart, l)) return;
        const y = echelle.getPixelForValue(l.valeur);
        if (y < chartArea.top - 0.5 || y > chartArea.bottom + 0.5) return;
        (parAxe[l.axe] = parAxe[l.axe] || []).push({ l, y, yc: y });
      });
      ctx.save();
      ctx.font = police(chart);
      ctx.textBaseline = "middle";
      ctx.textAlign = "left";
      Object.keys(parAxe).forEach(axe => {
        const echelle = chart.scales[axe];
        const droite = echelle.position === "right";
        const haut = Math.max(chartArea.top, H / 2), bas = Math.min(chartArea.bottom, chart.height - H / 2);
        // deux seuils trop proches : les pastilles s'écartent (vers le bas, puis vers le haut si ça déborde)
        const liste = parAxe[axe].sort((a, b) => a.y - b.y);
        liste.forEach((p, i) => { p.yc = Math.max(p.yc, haut, i ? liste[i - 1].yc + H + 1 : -Infinity); });
        for (let i = liste.length - 1; i >= 0; i--) liste[i].yc = Math.min(liste[i].yc, i < liste.length - 1 ? liste[i + 1].yc - H - 1 : bas);
        liste.forEach(p => {
          const texte = nb(p.l.valeur);
          const w = Math.ceil(ctx.measureText(texte).width) + 8;
          const x = droite ? chartArea.right : chartArea.left - w;
          const y0 = Math.round(p.yc - H / 2);
          ctx.fillStyle = p.l.couleur;
          ctx.beginPath();
          if (ctx.roundRect) ctx.roundRect(x, y0, w, H, 3); else ctx.rect(x, y0, w, H);
          ctx.fill();
          ctx.fillStyle = "#ffffff";
          ctx.fillText(texte, x + 4, y0 + H / 2 + 0.5);
        });
      });
      ctx.restore();
    },
  };
  return { plugin, axe: { afterTickToLabelConversion: graduations, afterFit: largeur } };
}

// Légende des seuils, juste sous le graphe (créée au premier besoin).
function legendeDe(canvas) {
  const zone = canvas && canvas.parentElement;
  if (!zone) return null;
  let p = zone.nextElementSibling;
  if (!p || !p.classList.contains("seuils-legende")) {
    p = el("p", "seuils-legende");
    p.hidden = true;
    zone.after(p);
  }
  return p;
}

// Vrai sur un écran tactile (doigt) : l'info-bulle se range alors en haut du graphe.
// Distance (px) au bord de la fenêtre de l'aperçu sous laquelle on saisit ce bord : large au doigt, fine à la souris.
function tolerancePoignee(type) { return type === "mouse" ? 12 : 26; }

// Ce que fait un appui sur l'aperçu à l'abscisse x (px depuis son bord gauche) : « g » / « d » (étirer un bord),
// « deplacer » (glisser la fenêtre) ou « sauter » (centrer la vue ici). xg / xd : bords de la fenêtre en px.
// Fenêtre large : le bord le plus proche gagne s'il est à portée, le milieu déplace. Fenêtre étroite : l'intérieur
// déplace, la zone juste à gauche étire le bord gauche, celle juste à droite le bord droit (sinon impossible au doigt).
function zoneAppui(x, xg, xd, tol) {
  if (xd - xg < 2.5 * tol) {
    if (x >= xg - 2 && x <= xd + 2) return "deplacer";
    if (x < xg && xg - x <= tol + 6) return "g";
    if (x > xd && x - xd <= tol + 6) return "d";
    return "sauter";
  }
  const dg = Math.abs(x - xg), dd = Math.abs(x - xd);
  if (dg <= tol && dg <= dd) return "g";
  if (dd <= tol) return "d";
  return (x > xg && x < xd) ? "deplacer" : "sauter";
}

function ecranTactile() {
  return !!(window.matchMedia && window.matchMedia("(pointer: coarse)").matches);
}

// Cadre de lecture placé juste au-dessus du graphe : nom de la mesure, valeur, unité, niveau et date du point parcouru.
function lectureDe(canvas) {
  const zone = canvas.parentElement;
  let cadre = zone.previousElementSibling;
  if (!cadre || !cadre.classList.contains("lecture-graphe")) {
    cadre = el("div", "lecture-graphe vide");
    cadre.setAttribute("aria-hidden", "true");   // lecture visuelle : le résumé du graphe est déjà donné aux lecteurs d'écran
    zone.before(cadre);
  }
  return cadre;
}

// Le cadre de lecture au-dessus du graphe change de contenu quand la souris le survole (aide → valeurs, avec les pastilles
// de niveau) : plus haut de ~17 px, il poussait tout le graphe vers le bas à l'entrée de la souris, et le ramenait à la
// sortie. On essaie donc tous les contenus possibles (aide + quelques mesures) et on réserve la hauteur du plus grand.
function fixerHauteurLecture(chart) {
  const cadre = chart.__lecture;
  if (!cadre || !chart.data.labels.length) return;
  const sauve = chart.__idx === undefined ? null : chart.__idx;
  cadre.style.boxSizing = "border-box";
  cadre.style.minHeight = "";
  const n = chart.data.labels.length, pas = Math.max(1, Math.floor(n / 8));
  const essais = [null];
  for (let i = 0; i < n; i += pas) essais.push(i);
  essais.push(n - 1);
  let h = 0;
  essais.forEach(i => {
    chart.__idx = undefined;
    ecrireLecture(chart, i);
    h = Math.max(h, cadre.getBoundingClientRect().height);
  });
  // Page en colonne (téléphone, tablette) : pire cas, chaque mesure avec ses trois sources (capteur, station, modèle
  // expérimental). La hauteur ne dépend donc ni des interrupteurs ni des courbes cochées : activer ou couper une option ne
  // fait plus bouger le graphe. En SCÈNE (ordinateur : le graphe prend toute la hauteur que la lecture lui laisse), on réserve
  // seulement ce que les interrupteurs actuels peuvent afficher : un cadre de 190 px presque vide mangeait la place du graphe.
  // Changer un interrupteur redessine le graphe, qui se cale alors sur la nouvelle hauteur de la lecture.
  const enScene = !!(window.matchMedia && window.matchMedia("(min-width: 900px) and (min-height: 540px)").matches) && !!cadre.closest(".air-scene");
  const plein = enScene ? null : lecturePleine(chart, cadre);
  if (plein) { ecrireLecture(plein, 0); h = Math.max(h, cadre.getBoundingClientRect().height); }
  // et la ligne « pic local » en plus (elle n'apparaît qu'au-dessus d'un pic : sans elle, la réserve était dépassée la première
  // fois qu'on passait sur un pic, et le cadre grandissait en poussant le graphe)
  const optionPics = document.getElementById("option-pics");
  if (chart.canvas && chart.canvas.id === "graphe-air" && (!enScene || (optionPics && !optionPics.hidden))) { const note = el("p", "lg-pic", trad("pic.lecture")); cadre.append(note); h = Math.max(h, cadre.getBoundingClientRect().height); note.remove(); }
  chart.__idx = undefined;
  ecrireLecture(chart, sauve);
  cadre.style.minHeight = Math.ceil(h) + "px";
}
// Graphe factice (mêmes mesures, mais toutes les sources, valeur au niveau le plus long) pour réserver la hauteur maximale
function lecturePleine(chart, cadre) {
  if (!chart.canvas || chart.canvas.id !== "graphe-air") return null;
  const champs = [];
  chart.data.datasets.forEach(d => { if (d.champ && !champs.includes(d.champ)) champs.push(d.champ); });
  const optionPics = document.getElementById("option-pics");
  const avecPics = !!(optionPics && !optionPics.hidden);
  const jeux = [];
  const correctionPossible = !!document.querySelector('[data-option="correction"]:not([hidden])');   // en-tête « Capteur corrigé » + colonne « Capteur brut » : plus larges
  champs.forEach((c, i) => {
    const grand = c === "co2" ? 1200 : c === "pm10" ? 60 : 30;   // niveau « Mauvais » : un nom de niveau de longueur courante (le garde-fou rehausserLecture relève au besoin)
    // valeurs choisies pour que les écarts affichés soient les plus larges (+100 %, +200 %)
    const base = { champ: c, label: nomChamp(c), data: [grand], brut: correctionPossible ? [grand * 0.7] : undefined, decimales: CHAMPS[c].decimales, unite: CHAMPS[c].unite, borderColor: CHAMPS[c].couleur, pics: avecPics && i === 0 ? [true] : null };
    jeux.push(base, { ...base, data: [grand / 2], ref: true, pics: null });
    if (CHAMPS_PIC.includes(c) && experimentalDisponible()) jeux.push({ ...base, data: [grand * 1.5], exp: true, pics: null });
  });
  if (!jeux.some(d => d.ref)) return null;
  return { __lecture: cadre, __idx: undefined, __pire: correctionPossible, data: { labels: ["—"], datasets: jeux }, isDatasetVisible: () => true };
}

function ecrireLecture(chart, idx) {
  const cadre = chart.__lecture;
  if (!cadre || idx === chart.__idx) return;
  chart.__idx = idx;
  cadre.replaceChildren();
  const affiches = chart.data.datasets.filter((d, i) => chart.isDatasetVisible(i));
  cadre.classList.toggle("vide", !affiches.length);
  if (!affiches.length) { cadre.textContent = trad("graphe.aucune_serie"); return; }
  // Au repos (rien de survolé), le cadre n'est plus un cadre vide qui explique quoi faire : il affiche la DERNIÈRE mesure du
  // graphe, avec la consigne en petit sur la même ligne que l'heure. Ainsi les valeurs sont lisibles dès l'arrivée sur le
  // graphe, et le cadre garde la même forme (donc la même hauteur) qu'au survol.
  const repos = idx == null;
  if (repos) {
    idx = chart.data.labels.length - 1;
    while (idx > 0 && !affiches.some(d => d.data[idx] != null)) idx--;
  }
  cadre.classList.toggle("repos", repos);
  const titre = el("div", "lg-titre");
  titre.append(el("span", "", repos ? trad("graphe.lecture_derniere", { heure: chart.data.labels[idx] }) : chart.data.labels[idx]));
  if (repos) titre.append(el("span", "lg-astuce", trad(ecranTactile() ? "graphe.aide_tactile" : "graphe.aide_souris")));
  cadre.append(titre);
  let picVu = false;
  // Station ou modèle expérimental affichés : une ligne par mesure, une colonne par source (capteur, station,
  // modèle expérimental). En vrac, une dizaine de valeurs s'entassaient et débordaient du cadre.
  if (affiches.some(d => d.ref || d.exp || d.brut)) {
    const sources = [["base", (chart.__pire || correctionAppliquee()) ? "lg.corrige" : "lg.capteur"], ["brut", "lg.brut"], ["ref", "lg.station"], ["exp", "lg.exp_court"]]
      .filter(([s]) => affiches.some(d => (s === "ref" ? d.ref : s === "exp" ? d.exp : s === "brut" ? (!d.ref && !d.exp && d.brut) : !d.ref && !d.exp)));
    const grille = el("div", "lg-grille");
    grille.style.setProperty("--n", sources.length);
    grille.append(el("span", "lg-coin"));
    sources.forEach(([s, cle]) => {
      const tete = el("span", "lg-col");
      tete.append(el("i", "lg-trait " + s), document.createTextNode(trad(cle)));
      grille.append(tete);
    });
    const champs = [];
    affiches.forEach(d => { if (d.champ && !champs.includes(d.champ)) champs.push(d.champ); });
    champs.forEach(c => {
      const nom = el("span", "lg-ligne");
      const pastille = el("i");
      pastille.style.background = CHAMPS[c].couleur;
      nom.append(pastille, el("b", "", nomChamp(c)), el("small", "", CHAMPS[c].unite));
      grille.append(nom);
      sources.forEach(([s]) => {
        const d = affiches.find(x => x.champ === c && (s === "ref" ? x.ref : s === "exp" ? x.exp : !x.ref && !x.exp));
        const cellule = el("span", "lg-cellule");
        const v = d ? (s === "brut" ? (d.brut ? d.brut[idx] : null) : d.data[idx]) : null;
        if (v == null) cellule.append(el("span", "lg-unite", d ? "—" : ""));
        else {
          cellule.append(el("b", "", nb(v, d.decimales)));
          // écart (%) avec la valeur de la station au même instant : colonnes capteur / corrigé et modèle expérimental
          if (s !== "ref") {
            const dRef = affiches.find(x => x.champ === c && x.ref);
            const e = dRef ? ecartPct(v, dRef.data[idx]) : null;
            if (e !== null) { const badge = el("em", "lg-ecart", texteEcart(e)); badge.title = trad("lg.ecart_titre"); cellule.append(badge); }
          }
          if (d.pics && d.pics[idx]) { picVu = true; cellule.append(el("em", "lg-niv pic", trad("pic.badge"))); }
          else {
            const n = niveau(c, v);
            if (n) { const badge = el("em", "lg-niv", n.nom); badge.style.color = n.couleur; badge.style.background = n.fond; cellule.append(badge); }
          }
        }
        grille.append(cellule);
      });
    });
    cadre.append(grille);
    if (picVu) cadre.append(el("p", "lg-pic", trad("pic.lecture")));
    rehausserLecture(cadre);
    return;
  }
  const liste = el("div", "lg-valeurs");
  affiches.forEach(d => {
    const v = d.data[idx];
    const item = el("div", "lg-val");
    const pastille = el("i", d.ref ? "ref" : d.exp ? "exp" : "");
    if (d.ref || d.exp) pastille.style.setProperty("--c", d.borderColor);
    else pastille.style.background = d.borderColor;
    item.append(pastille, el("span", "lg-nom", d.label));
    if (v == null) {
      item.append(el("span", "lg-unite", trad("graphe.pas_de_mesure")));
    } else {
      item.append(el("b", "", nb(v, d.decimales)), el("span", "lg-unite", d.unite));
      const n = d.champ ? niveau(d.champ, v) : null;
      if (d.pics && d.pics[idx]) {   // pic local : pas de niveau ATMO (la mesure est écartée de l'indice)
        picVu = true;
        item.append(el("em", "lg-niv pic", trad("pic.badge")));
      } else if (n) {
        const badge = el("em", "lg-niv", n.nom);
        badge.style.color = n.couleur;
        badge.style.background = n.fond;
        item.append(badge);
      }
    }
    liste.append(item);
  });
  cadre.append(liste);
  if (picVu) cadre.append(el("p", "lg-pic", trad("pic.lecture")));
  rehausserLecture(cadre);
}

// Garde-fou : si un contenu dépasse la hauteur réservée (police arrivée après la mesure, ligne en plus…), on la relève
// pour de bon : la page ne bouge au plus qu'une fois, jamais à chaque survol.
function rehausserLecture(cadre) {
  const h = cadre.getBoundingClientRect().height;
  if (h > (parseFloat(cadre.style.minHeight) || 0) + 0.5) cadre.style.minHeight = Math.ceil(h) + "px";
}

// Trait vertical sur le point parcouru : utile au doigt, qui cache le point lui-même.
const pluginCurseur = {
  id: "curseurVertical",
  afterDatasetsDraw(chart) {
    const actifs = chart.tooltip ? chart.tooltip.getActiveElements() : [];
    if (!actifs.length) return;
    const x = actifs[0].element.x;
    const { ctx, chartArea } = chart;
    ctx.save();
    ctx.globalAlpha = 0.4;
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = ENCRE;
    ctx.beginPath();
    ctx.moveTo(x, chartArea.top);
    ctx.lineTo(x, chartArea.bottom);
    ctx.stroke();
    ctx.restore();
  },
};

// Un point isolé (entouré de trous) serait invisible : on le dessine quand même.
function pointIsole(contexte) {
  const d = contexte.dataset.data;
  const i = contexte.dataIndex;
  return (d[i - 1] == null && d[i + 1] == null) ? 3 : 0;
}

// Pics locaux sur le graphe : le jeu de données porte pics[] (case par case, null s'il n'y en a pas).
const picEn = (jeu, i) => !!(jeu.pics && jeu.pics[i]);

// Beaucoup de points (pas de 1 min sur 24 h ou plus : jusqu'à 44 000 cases par courbe). Au-delà de POINTS_DENSE, les
// options « calculées point par point » (rayon, couleurs, lissage) sont remplacées par des valeurs constantes, que
// Chart.js partage entre tous les points : il les relit à chaque zoom, glissement ou survol, et résoudre des options
// différentes pour chaque point faisait durer chaque mise à jour 200 à 3 000 ms sur un téléphone (graphe qui saccade, zoom
// qui « colle »). Mesuré (processeur 4 fois plus lent) : 629 ms -> 66 ms pour 10 000 points x 4 courbes, 2 653 -> 255 ms
// pour 44 000. Les rares ronds qu'il faut quand même (cases isolées, perles du modèle expérimental) sont dessinés par
// pluginMarques, à part.
const POINTS_DENSE = 400;
const POINTS_SANS_ANIMATION = 600;   // au-delà : pas d'animation d'apparition (1 200 ms d'images saccadées pour rien)
// Ronds à dessiner sur une courbe dense : cases isolées (sans voisine : sinon rien ne les montre) et, si perle > 0, un
// rond creux toutes les « perle » cases (modèle expérimental). pics : couleur grise pour les cases de pic.
function marquesPoints(data, pics, perle, couleur) {
  const m = [];
  for (let i = 0; i < data.length; i++) {
    if (data[i] == null) continue;
    const gris = !!(pics && pics[i]);
    if (perle && i % perle === 0) m.push({ i, r: 3.2, fond: "#ffffff", bord: couleur, l: 1.8 });
    else if (data[i - 1] == null && data[i + 1] == null) m.push({ i, r: gris ? 2.5 : 3, fond: gris ? PIC_GRIS : couleur, bord: gris ? PIC_GRIS : couleur, l: 0 });
  }
  return m;
}
const pluginMarques = {
  id: "marquesPoints",
  afterDatasetsDraw(chart) {
    const { ctx, chartArea, scales } = chart;
    if (!chartArea || !scales.x) return;
    chart.data.datasets.forEach((d, k) => {
      if (!d.marques || !d.marques.length || !chart.isDatasetVisible(k)) return;
      const ay = scales[d.yAxisID];
      if (!ay) return;
      ctx.save();
      ctx.beginPath();
      ctx.rect(chartArea.left - 4, chartArea.top - 4, chartArea.right - chartArea.left + 8, chartArea.bottom - chartArea.top + 8);
      ctx.clip();
      d.marques.forEach(m => {
        const x = scales.x.getPixelForValue(m.i);
        if (x < chartArea.left - 4 || x > chartArea.right + 4) return;
        ctx.beginPath();
        ctx.arc(x, ay.getPixelForValue(d.data[m.i]), m.r, 0, 2 * Math.PI);
        ctx.fillStyle = m.fond; ctx.fill();
        if (m.l) { ctx.lineWidth = m.l; ctx.strokeStyle = m.bord; ctx.stroke(); }
      });
      ctx.restore();
    });
  },
};

// Dégradé sous la courbe quand le graphe n'en montre qu'une.
function degrade(chart, couleur) {
  const zone = chart.chartArea;
  if (!zone) return hexVersRgba(couleur, .12);
  const g = chart.ctx.createLinearGradient(0, zone.top, 0, zone.bottom);
  g.addColorStop(0, hexVersRgba(couleur, .26));
  g.addColorStop(1, hexVersRgba(couleur, 0));
  return g;
}

// Formats de date des graphes (le même objet est réutilisé : le moteur garde un formateur par objet et par langue).
const OPT_DATE_LONGUE = { weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" };
const OPT_DATE_COURTE = { weekday: "short", hour: "2-digit", minute: "2-digit" };

// Détruit le graphe d'un canvas (et son cadre de lecture ; la légende des seuils est cachée).
function detruireGraphe(idCanvas) {
  const canvas = document.getElementById(idCanvas);
  const cadre = canvas && canvas.parentElement && canvas.parentElement.previousElementSibling;
  if (cadre && cadre.classList.contains("lecture-graphe")) cadre.remove();
  const legende = canvas && canvas.parentElement && canvas.parentElement.nextElementSibling;
  if (legende && legende.classList.contains("seuils-legende")) legende.hidden = true;
  if (graphes[idCanvas]) {
    graphes[idCanvas].destroy();
    delete graphes[idCanvas];
  }
}

// Boîte des cases à cocher d'un graphe (dans le même chapitre que son canvas).
function boitePuces(idCanvas) {
  const canvas = document.getElementById(idCanvas);
  const corps = canvas && canvas.closest(".bloc-corps");
  return corps ? corps.querySelector(".puces") : null;
}

// Une case par mesure du graphe : cocher / décocher affiche ou masque la courbe, sans redessiner le graphe.
// Le choix est mémorisé dans le navigateur.
function construirePuces(idCanvas, utiles) {
  const boite = boitePuces(idCanvas);
  if (!boite) return;
  const signature = utiles.join(",") + "|" + I18N.langue();
  if (boite.dataset.signature === signature) return;
  boite.dataset.signature = signature;
  boite.replaceChildren();
  utiles.forEach(c => {
    const puce = el("label", "puce");
    const caseC = el("input");
    caseC.type = "checkbox";
    caseC.checked = serieVisible(c);
    const pastille = el("i");
    pastille.style.setProperty("--c", CHAMPS[c].couleur);
    puce.classList.toggle("off", !caseC.checked);
    puce.append(caseC, pastille, el("span", "", nomChamp(c)));
    caseC.addEventListener("change", () => {
      visibles[c] = caseC.checked;
      ecrireMemoire("courbes-graphes", visibles);
      puce.classList.toggle("off", !caseC.checked);
      const chart = graphes[idCanvas];
      if (!chart) return;
      let trouve = false;
      chart.data.datasets.forEach((d, i) => { if (d.champ === c) { chart.setDatasetVisibility(i, caseC.checked); trouve = true; } });
      if (!trouve) return;
      chart.update();
      majResumeGraphe(idCanvas);   // le résumé en texte suit les cases cochées
      chart.__idx = undefined;
      fixerHauteurLecture(chart);
      ecrireLecture(chart, null);
      majNav(chart);
    });
    boite.append(puce);
  });
}

function viderPuces(idCanvas) {
  const boite = boitePuces(idCanvas);
  if (boite) { boite.replaceChildren(); delete boite.dataset.signature; }
}

// Résumé en texte d'un graphe, pour les lecteurs d'écran (le canvas n'est qu'une image pour eux) : nombre de points, période,
// puis pour chaque courbe visible du capteur la dernière valeur, le minimum, le maximum et la moyenne. Écrit dans un paragraphe
// masqué (#resume-<graphe>) que le canvas référence par aria-describedby. Relu à chaque dessin, donc aussi à chaque changement
// de période, de mesures affichées ou de langue.
function majResumeGraphe(idCanvas) {
  const zone = document.getElementById("resume-" + idCanvas), chart = graphes[idCanvas];
  if (!zone) return;
  const labels = chart && chart.data && chart.data.labels;
  if (!chart || !labels || !labels.length) { zone.textContent = ""; return; }
  const phrases = [trad("graphe.resume_intro", { n: nb(labels.length, 0), debut: labels[0], fin: labels[labels.length - 1] })];
  chart.data.datasets.forEach((jeu, i) => {
    if (jeu.ref || jeu.exp || !jeu.champ || !chart.isDatasetVisible(i)) return;   // seulement les courbes du capteur actuellement affichées
    const v = jeu.data.filter(estNombre);
    if (!v.length) return;
    const d = jeu.decimales, somme = v.reduce((a, b) => a + b, 0);
    phrases.push(trad("graphe.resume_serie", {
      nom: jeu.label, unite: jeu.unite, dernier: nb(v[v.length - 1], d),
      min: nb(Math.min(...v), d), max: nb(Math.max(...v), d), moy: nb(somme / v.length, d),
    }));
  });
  zone.textContent = phrases.join(" ");
}
