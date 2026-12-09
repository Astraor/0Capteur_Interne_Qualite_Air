/* js/graphes-zoom.js : Zoom et échelle des graphes.
   Script classique (pas un module) : il partage la portée globale avec les autres fichiers de js/, chargés dans l'ordre
   indiqué par les <script> de index.html. Ne pas changer cet ordre. */
// =====================================================================
// Zoom et échelle des graphes
// =====================================================================
// - Zoom horizontal : on garde la période affichée en TEMPS (début, fin), pas en numéros de points : elle survit au
//   rafraîchissement automatique et au changement de pas. Si la fenêtre touche la dernière mesure, elle suit le direct
//   (même durée, toujours collée à la fin). Une nouvelle période (6 h, 24 h…) remet tout à zéro.
// - Outils : aperçu sous le graphe (fenêtre à déplacer, bords à étirer : souris et doigt), glisser sur le graphe à la
//   souris pour choisir une plage, molette (ou pincement du pavé tactile) autour du curseur, boutons − / + /
//   Tout voir, double-clic pour tout revoir, clavier sur la fenêtre de l'aperçu (flèches, + / −, Échap).
// - Échelle verticale, par axe : Auto (particules depuis 0, CO₂ ajusté), Serrée (au plus près des courbes affichées,
//   pratique après un zoom) ou Manuelle (min / max). Mémorisée dans le navigateur.
// Avec un zoom, l'axe vertical « Auto » ou « Serrée » ne tient compte que de la partie affichée (Chart.js ignore les
// points hors de la plage horizontale).
const zooms = {};                                                  // idCanvas -> { t0, t1, direct }
const reglagesEchelle = Object.assign({}, lireMemoire("echelle-graphes"));   // "idCanvas:axe" -> { mode, min, max }

function reglageAxe(id, axe) {
  return reglagesEchelle[id + ":" + axe] || { mode: "auto" };
}

// Le zoom est gardé en HEURES et avec des fractions de point : un petit coup de molette qui ne change pas encore le
// nombre de points affichés s'accumule quand même, au lieu d'être arrondi (et perdu) à chaque cran.
function tempsDe(temps, i) {                  // numéro de point fractionnaire -> heure
  const n = temps.length;
  i = Math.max(0, Math.min(n - 1, i));
  const k = Math.floor(i);
  return k >= n - 1 ? temps[n - 1] : temps[k] + (temps[k + 1] - temps[k]) * (i - k);
}
function indiceDe(temps, t) {                 // heure -> numéro de point fractionnaire
  const n = temps.length;
  if (t <= temps[0]) return 0;
  if (t >= temps[n - 1]) return n - 1;
  let bas = 0, haut = n - 1;
  while (haut - bas > 1) { const m = (bas + haut) >> 1; if (temps[m] <= t) bas = m; else haut = m; }
  return bas + (t - temps[bas]) / ((temps[haut] - temps[bas]) || 1);
}

// Fenêtre affichée, en numéros de point fractionnaires [début, fin] (null : toute la période).
function fenetreZoom(id, temps) {
  const z = zooms[id];
  const n = temps.length;
  if (!z || n < 4) return null;
  let t0 = z.t0, t1 = z.t1;
  if (z.direct) { t1 = temps[n - 1]; t0 = t1 - (z.t1 - z.t0); }
  let a = indiceDe(temps, t0), b = indiceDe(temps, t1);
  if (b - a < 2) { const c = (a + b) / 2; a = Math.max(0, Math.min(n - 3, c - 1)); b = a + 2; }   // au moins 3 points
  if (a <= 1e-6 && b >= n - 1 - 1e-6) return null;
  return [a, b];
}

// Numéros ENTIERS du premier et du dernier point affichés (null : toute la période) : l'axe du graphe est par catégories.
function bornesZoom(id, temps) {
  const f = fenetreZoom(id, temps);
  if (!f) return null;
  const n = temps.length;
  let i0 = Math.round(f[0]), i1 = Math.round(f[1]);
  if (i1 - i0 < 2) { i0 = Math.max(0, Math.min(n - 3, Math.round((f[0] + f[1]) / 2) - 1)); i1 = i0 + 2; }
  if (i0 <= 0 && i1 >= n - 1) return null;
  return [i0, i1];
}

// Écrit le zoom et les échelles dans les options d'axes (avant création ou avant mise à jour du graphe).
function appliquerVue(id, temps, echelles, zeros) {
  const b = bornesZoom(id, temps);
  echelles.x.min = b ? b[0] : undefined;
  echelles.x.max = b ? b[1] : undefined;
  ["y", "y1"].forEach(axe => {
    const o = echelles[axe];
    if (!o) return;
    const r = reglageAxe(id, axe);
    o.min = undefined; o.max = undefined; o.grace = 0; o.bounds = "ticks"; o.beginAtZero = !!zeros[axe];   // zeros : réglage « Auto » de l'axe
    // Serrée : l'axe épouse exactement les valeurs affichées (+ 4 % de marge), sans arrondir aux graduations ni partir de 0 ;
    // en Auto, Chart.js arrondit aux graduations « rondes », ce qui laissait l'axe presque identique (surtout pour le CO₂).
    if (r.mode === "serre") { o.beginAtZero = false; o.bounds = "data"; o.grace = "4%"; }
    else if (r.mode === "manuel" && estNombre(r.min) && estNombre(r.max) && r.max > r.min) { o.min = r.min; o.max = r.max; }
  });
}

// Change le zoom d'un graphe à partir de numéros de points (i0, i1), puis redessine.
function zoomerIndices(chart, i0, i1) {
  const temps = chart.__temps, n = temps.length;
  i0 = Math.max(0, i0); i1 = Math.min(n - 1, i1);
  if (i1 - i0 < 2) { const c = (i0 + i1) / 2; i0 = Math.max(0, Math.min(n - 3, c - 1)); i1 = i0 + 2; }
  const id = chart.canvas.id;
  if (i0 <= 1e-6 && i1 >= n - 1 - 1e-6) delete zooms[id];
  else zooms[id] = { t0: tempsDe(temps, i0), t1: tempsDe(temps, i1), direct: i1 >= n - 1 - 1e-6 };
  rafraichirVue(chart);
}

// Zoom d'un facteur (< 1 : zoomer, > 1 : dézoomer). p : position du curseur dans le graphe (0 = bord gauche,
// 1 = bord droit, 0,5 par défaut) : le point qui est sous le curseur reste sous le curseur.
function zoomerFacteur(chart, facteur, p) {
  const n = chart.__temps.length;
  const f = fenetreZoom(chart.canvas.id, chart.__temps) || [0, n - 1];
  if (p === undefined) p = 0.5;
  const largeur = f[1] - f[0];
  const nouvelle = Math.min(n - 1, Math.max(2, largeur * facteur));
  const c = f[0] + p * largeur;
  let i0 = c - p * nouvelle, i1 = i0 + nouvelle;
  if (i0 < 0) { i1 -= i0; i0 = 0; }
  if (i1 > n - 1) { i0 -= i1 - (n - 1); i1 = n - 1; }
  zoomerIndices(chart, Math.max(0, i0), i1);
}

// « Réinitialiser la vue » : toute la période, échelles verticales en Auto.
function reinitialiserVue(chart) {
  const id = chart.canvas.id;
  delete zooms[id];
  ["y", "y1"].forEach(axe => { delete reglagesEchelle[id + ":" + axe]; });
  ecrireMemoire("echelle-graphes", reglagesEchelle);
  rafraichirVue(chart);
}

// Une molette ou un pincement envoie des dizaines d'événements par seconde, plus vite que l'écran ne se redessine : le
// premier est traité tout de suite, les suivants de la même image sont fusionnés en un seul passage (le zoom, lui, est
// déjà à jour dans zooms[] : rien n'est perdu).
function rafraichirVue(chart) {
  if (chart.__vueAttente) { chart.__vueRefaire = true; return; }
  chart.__vueAttente = true;
  appliquerVue(chart.canvas.id, chart.__temps, chart.options.scales, chart.__zeros);
  chart.update("none");
  chart.__idx = undefined;
  relireSousSouris(chart);
  majNav(chart);
  requestAnimationFrame(() => {
    chart.__vueAttente = false;
    if (chart.__vueRefaire) { chart.__vueRefaire = false; if (graphes[chart.canvas.id] === chart) rafraichirVue(chart); }
  });
}

// Après un zoom, la souris n'a pas bougé : aucun événement ne dit à Chart.js quel point elle survole maintenant, et le
// cadre de lecture retombait sur le texte d'aide jusqu'au prochain mouvement. On retrouve donc le point sous la
// dernière position connue de la souris (chart.__souris, tenue à jour par initZoomGraphe) et on le relit.
function relireSousSouris(chart) {
  const m = chart.__souris, z = chart.chartArea, s = chart.scales.x;
  const k = chart.data.datasets.findIndex((d, i) => chart.isDatasetVisible(i));
  if (!m || !z || !s || k < 0 || m.x < z.left || m.x > z.right || m.y < z.top || m.y > z.bottom) {
    if (chart.tooltip && chart.tooltip.getActiveElements().length) {
      chart.setActiveElements([]);
      chart.tooltip.setActiveElements([], { x: 0, y: 0 });
      chart.draw();                  // le trait vertical du curseur disparaît (les données, elles, n'ont pas changé)
      chart.__idx = undefined;
    }
    ecrireLecture(chart, null);
    return;
  }
  const bas = Math.round(s.min), haut = Math.round(s.max);
  const idx = Math.max(bas, Math.min(haut, Math.round(s.min + (m.x - z.left) / (z.right - z.left) * (s.max - s.min))));
  const actifs = [{ datasetIndex: k, index: idx }];
  chart.setActiveElements(actifs);
  if (chart.tooltip) chart.tooltip.setActiveElements(actifs, { x: m.x, y: m.y });
  chart.draw();                       // redessine le trait vertical à la nouvelle place (pas de nouvelle mise à jour : le zoom vient d'en faire une)
  ecrireLecture(chart, idx);
}

function navDe(chart) {
  return document.querySelector('.graphe-nav[data-graphe="' + chart.canvas.id + '"]');
}

// Met à jour l'aperçu (courbes en petit + fenêtre), les boutons, le texte d'état et le panneau d'échelle.
function majNav(chart) {
  const nav = navDe(chart);
  if (!nav) return;
  nav.hidden = false;
  const temps = chart.__temps, n = temps.length;
  const b = bornesZoom(chart.canvas.id, temps);
  const fl = fenetreZoom(chart.canvas.id, temps);
  const f0 = fl ? fl[0] / (n - 1) : 0, f1 = fl ? fl[1] / (n - 1) : 1;
  const apercu = nav.querySelector(".apercu");
  // Toutes les LECTURES de dimensions d'abord, puis les écritures : lire après avoir écrit force le navigateur à refaire
  // toute la mise en page à chaque cran de molette (sur cette page, ~7 ms par lecture, 40 ms sur un téléphone lent).
  const largeurApercu = apercu.clientWidth;
  const fond = nav.querySelector(".apercu-fond");
  const dimsFond = { l: fond.clientWidth, h: fond.clientHeight };
  apercu.style.setProperty("--f0", (f0 * 100).toFixed(3) + "%");
  apercu.style.setProperty("--f1", (f1 * 100).toFixed(3) + "%");
  apercu.classList.toggle("etroite", (f1 - f0) * largeurApercu < 2.5 * tolerancePoignee(ecranTactile() ? "touch" : "mouse"));
  const fenetre = nav.querySelector(".apercu-fenetre");
  fenetre.setAttribute("aria-valuenow", Math.round(f0 * 100));
  const courtes = chart.__courtes || [];
  const texte = b ? (courtes[b[0]] + " → " + courtes[b[1]]) : trad("graphe.zoom_tout_affiche");
  fenetre.setAttribute("aria-valuetext", texte);
  nav.querySelector(".zoom-etat").textContent = b ? trad("graphe.zoom_etat", { de: chart.data.labels[b[0]], a: chart.data.labels[b[1]] }) : "";
  const id = chart.canvas.id;
  const echelleChangee = ["y", "y1"].some(a => chart.options.scales[a] && reglageAxe(id, a).mode !== "auto");
  nav.querySelector('[data-zoom="moins"]').disabled = !b;
  nav.querySelector('[data-zoom="tout"]').disabled = !zooms[id] && !echelleChangee;
  nav.querySelector('[data-zoom="plus"]').disabled = !!b && b[1] - b[0] <= 2;
  nav.querySelector(".aide-zoom").textContent = trad(ecranTactile() ? "graphe.aide_zoom_tactile" : "graphe.aide_zoom_souris");
  dessinerApercu(chart, nav, dimsFond);
  majPanneauEchelle(chart, nav);
}

// Les courbes cochées, chacune ramenée à sa propre hauteur (unités différentes), sur toute la période.
function dessinerApercu(chart, nav, dims) {
  const canvas = nav.querySelector(".apercu-fond");
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  const l = dims ? dims.l : canvas.clientWidth, h = dims ? dims.h : canvas.clientHeight;
  if (!l || !h) return;
  if (canvas.width !== Math.round(l * ratio) || canvas.height !== Math.round(h * ratio)) {
    canvas.width = Math.round(l * ratio); canvas.height = Math.round(h * ratio);
  }
  // Les courbes de l'aperçu ne changent ni au zoom ni au survol (seule la fenêtre bouge) : on ne les redessine que si les
  // données (tableaux remplacés à chaque actualisation), les courbes cochées ou la taille ont changé.
  const visibles = chart.data.datasets.map((d, k) => chart.isDatasetVisible(k) && !d.ref && !d.exp);
  const ancienne = chart.__apercu;
  if (ancienne && ancienne.l === l && ancienne.h === h && ancienne.ratio === ratio && ancienne.visibles.every((v, k) => v === visibles[k])
      && ancienne.donnees.length === chart.data.datasets.length && ancienne.donnees.every((x, k) => x === chart.data.datasets[k].data)) return;
  chart.__apercu = { l, h, ratio, visibles, donnees: chart.data.datasets.map(d => d.data) };
  const ctx = canvas.getContext("2d");
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.clearRect(0, 0, l, h);
  const n = chart.__temps.length;
  if (n < 2) return;
  chart.data.datasets.forEach((d, k) => {
    if (!visibles[k]) return;   // l'aperçu ne montre que le capteur
    let mini = Infinity, maxi = -Infinity;
    d.data.forEach(v => { if (v != null) { if (v < mini) mini = v; if (v > maxi) maxi = v; } });
    if (!Number.isFinite(mini)) return;
    const etendue = (maxi - mini) || 1;
    ctx.strokeStyle = d.borderColor;
    ctx.globalAlpha = .85;
    ctx.lineWidth = 1.3;
    ctx.lineJoin = "round";
    ctx.beginPath();
    const yDe = v => h - 5 - (v - mini) / etendue * (h - 10);
    if (n > 2 * l) {
      // plus de points que de pixels : pour chaque colonne de pixels, un trait du plus bas au plus haut des points qu'elle couvre
      let xPrec = -1;
      for (let c = 0; c < l; c++) {
        const a = Math.floor(c / l * (n - 1)), b = Math.min(n - 1, Math.floor((c + 1) / l * (n - 1)));
        let lo = Infinity, hi = -Infinity;
        for (let i = a; i <= b; i++) { const v = d.data[i]; if (v != null) { if (v < lo) lo = v; if (v > hi) hi = v; } }
        if (lo === Infinity) { xPrec = -1; continue; }
        if (xPrec < 0) ctx.moveTo(c, yDe(lo)); else ctx.lineTo(c, yDe(lo));
        ctx.lineTo(c, yDe(hi));
        xPrec = c;
      }
    } else {
      let trou = true;
      d.data.forEach((v, i) => {
        if (v == null) { trou = true; return; }
        const x = i / (n - 1) * l, y = yDe(v);
        if (trou) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        trou = false;
      });
    }
    ctx.stroke();
  });
  ctx.globalAlpha = 1;
}

// Panneau « Échelle verticale » : une ligne par axe (nom, Auto / Serrée / Manuelle, et min / max en mode manuel).
function majPanneauEchelle(chart, nav) {
  const panneau = nav.querySelector(".panneau-echelle");
  const id = chart.canvas.id;
  const axes = ["y", "y1"].filter(a => chart.options.scales[a]);
  const nomAxe = axe => {
    const champs = chart.data.datasets.filter(d => d.yAxisID === axe && !d.ref);
    return champs.map(d => d.label).join(" · ") + " (" + (champs[0] ? champs[0].unite : "") + ")";
  };
  const signature = axes.map(nomAxe).join("|") + "|" + I18N.langue();
  if (panneau.dataset.signature !== signature) {
    panneau.dataset.signature = signature;
    panneau.replaceChildren();
    axes.forEach(axe => {
      const ligne = el("div", "ech-ligne");
      ligne.dataset.axe = axe;
      const modes = el("div", "ech-modes");
      modes.setAttribute("role", "radiogroup");
      modes.setAttribute("aria-label", nomAxe(axe));
      ["auto", "serre", "manuel"].forEach(m => {
        const bouton = el("button", "", trad("graphe.ech_" + m));
        bouton.type = "button";
        bouton.dataset.mode = m;
        bouton.setAttribute("role", "radio");
        bouton.title = trad("graphe.ech_" + m + "_titre");
        // le graphe est retrouvé AU CLIC : il est détruit puis recréé (seuils, langue, largeur…) alors que ce panneau,
        // lui, est gardé ; les boutons pointaient alors vers un graphe mort et ne répondaient plus.
        bouton.addEventListener("click", () => { const c = graphes[id]; if (c) choisirModeEchelle(c, axe, m); });
        modes.append(bouton);
      });
      const manuel = el("span", "ech-manuel");
      ["min", "max"].forEach(cote => {
        const etiquette = el("label", "", trad("graphe.ech_" + cote) + " ");
        const champ = el("input");
        champ.type = "number";
        champ.step = "any";
        champ.inputMode = "decimal";
        champ.dataset.cote = cote;
        champ.addEventListener("input", () => { const c = graphes[id]; if (c) lireManuel(c, axe, ligne); });
        etiquette.append(champ);
        manuel.append(etiquette);
      });
      ligne.append(el("span", "ech-nom", nomAxe(axe)), modes, manuel);
      panneau.append(ligne);
    });
  }
  // état des boutons et des champs
  let resume = [];
  panneau.querySelectorAll(".ech-ligne").forEach(ligne => {
    const r = reglageAxe(id, ligne.dataset.axe);
    ligne.querySelectorAll(".ech-modes button").forEach(b => b.setAttribute("aria-checked", String(b.dataset.mode === r.mode)));
    const manuel = ligne.querySelector(".ech-manuel");
    manuel.hidden = r.mode !== "manuel";
    if (r.mode === "manuel") {
      manuel.querySelectorAll("input").forEach(c => {
        if (document.activeElement !== c && estNombre(r[c.dataset.cote])) c.value = r[c.dataset.cote];
      });
    }
    resume.push(trad("graphe.ech_" + r.mode));
  });
  resume = [...new Set(resume)];
  // Le bouton garde toujours la même taille (sinon la page entière descend puis remonte quand on change de mode) :
  // un simple point signale qu'une échelle n'est pas en Auto ; le détail est dans le panneau.
  const point = nav.querySelector(".zb-mode");
  const change = resume.some(m => m !== trad("graphe.ech_auto"));
  point.classList.toggle("actif", change);
  nav.querySelector(".zb-echelle").title = trad("graphe.echelle") + " : " + resume.join(" / ");
}

function choisirModeEchelle(chart, axe, mode) {
  const cle = chart.canvas.id + ":" + axe;
  const r = Object.assign({}, reglagesEchelle[cle] || {}, { mode });
  if (mode === "manuel" && !(estNombre(r.min) && estNombre(r.max) && r.max > r.min)) {
    // première fois : on part de l'échelle affichée, arrondie
    const sc = chart.scales[axe];
    if (sc) {
      const pas = pasRond(Math.max(sc.max - sc.min, Math.abs(sc.max) * 0.02, 1e-6), 5);
      r.min = +(Math.floor(sc.min / pas) * pas).toFixed(6);
      r.max = +(Math.ceil(sc.max / pas) * pas).toFixed(6);
      if (r.max <= r.min) r.max = r.min + pas;
    }
  }
  reglagesEchelle[cle] = r;
  ecrireMemoire("echelle-graphes", reglagesEchelle);
  rafraichirVue(chart);
  if (mode === "manuel") {
    const champ = navDe(chart).querySelector('.ech-ligne[data-axe="' + axe + '"] input');
    if (champ) champ.focus();
  }
}

function lireManuel(chart, axe, ligne) {
  const champs = ligne.querySelectorAll(".ech-manuel input");
  const min = parseFloat(champs[0].value.replace(",", ".")), max = parseFloat(champs[1].value.replace(",", "."));
  const valide = estNombre(min) && estNombre(max) && max > min;
  champs.forEach(c => c.setAttribute("aria-invalid", String(!valide)));
  if (!valide) return;
  reglagesEchelle[chart.canvas.id + ":" + axe] = { mode: "manuel", min, max };
  ecrireMemoire("echelle-graphes", reglagesEchelle);
  appliquerVue(chart.canvas.id, chart.__temps, chart.options.scales, chart.__zeros);
  chart.update("none");
}

// Branche les commandes de zoom d'un graphe (une seule fois : elles retrouvent le graphe courant dans « graphes »).
function initZoomGraphe(id) {
  const canvas = document.getElementById(id);
  const nav = document.querySelector('.graphe-nav[data-graphe="' + id + '"]');
  if (!canvas || !nav) return;
  const graphe = () => graphes[id];

  // --- boutons
  nav.querySelectorAll("[data-zoom]").forEach(b => b.addEventListener("click", () => {
    const chart = graphe();
    if (!chart) return;
    if (b.dataset.zoom === "tout") reinitialiserVue(chart);
    else zoomerFacteur(chart, b.dataset.zoom === "plus" ? 0.5 : 2);
  }));
  const boutonEchelle = nav.querySelector(".zb-echelle");
  const panneau = nav.querySelector(".panneau-echelle");
  boutonEchelle.addEventListener("click", () => {
    panneau.hidden = !panneau.hidden;
    boutonEchelle.setAttribute("aria-expanded", String(!panneau.hidden));
  });

  // --- aperçu : déplacer la fenêtre, étirer ses bords, ou cliquer à côté pour y centrer la vue
  const apercu = nav.querySelector(".apercu");
  let geste = null, attente = false, dernier = null;
  const fraction = e => { const r = apercu.getBoundingClientRect(); return Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)); };
  const appliquerFractions = (f0, f1) => {
    const chart = graphe();
    if (!chart) return;
    const n = chart.__temps.length;
    dernier = [f0 * (n - 1), f1 * (n - 1)];
    if (attente) return;
    attente = true;
    requestAnimationFrame(() => { attente = false; if (dernier) zoomerIndices(chart, dernier[0], dernier[1]); });
  };
  apercu.addEventListener("pointerdown", e => {
    const chart = graphe();
    if (!chart || (e.pointerType === "mouse" && e.button !== 0)) return;
    const n = chart.__temps.length;
    const b = bornesZoom(id, chart.__temps) || [0, n - 1];
    let f0 = b[0] / (n - 1), f1 = b[1] / (n - 1);
    const f = fraction(e);
    const r = apercu.getBoundingClientRect();
    let mode = zoneAppui(e.clientX - r.left, f0 * r.width, f1 * r.width, tolerancePoignee(e.pointerType));
    if (mode === "sauter") {
      // clic hors de la fenêtre : la vue s'y centre (sans zoom, on part d'un quart de la période)
      const largeur = (f1 - f0 >= 0.999) ? 0.25 : (f1 - f0);
      f0 = Math.min(1 - largeur, Math.max(0, f - largeur / 2)); f1 = f0 + largeur;
      appliquerFractions(f0, f1);
      mode = "deplacer";
    }
    geste = { mode, depart: f, f0, f1, pointeur: e.pointerId };
    apercu.setPointerCapture(e.pointerId);
    apercu.classList.add("glisse");
    if (mode === "g" || mode === "d") apercu.classList.add("saisi-" + mode);
    e.preventDefault();
  });
  apercu.addEventListener("pointermove", e => {
    if (!geste) {
      // survol à la souris : le curseur annonce ce que fera le clic
      if (e.pointerType !== "mouse") return;
      const chart = graphe();
      if (!chart) return;
      const n = chart.__temps.length, b = bornesZoom(id, chart.__temps) || [0, n - 1];
      const r = apercu.getBoundingClientRect();
      const z = zoneAppui(e.clientX - r.left, b[0] / (n - 1) * r.width, b[1] / (n - 1) * r.width, tolerancePoignee("mouse"));
      apercu.style.cursor = z === "g" || z === "d" ? "ew-resize" : z === "deplacer" ? "grab" : "pointer";
      return;
    }
    if (e.pointerId !== geste.pointeur) return;
    const chart = graphe();
    if (!chart) return;
    const mini = 2 / Math.max(3, chart.__temps.length - 1);
    const df = fraction(e) - geste.depart;
    let { f0, f1 } = geste;
    if (geste.mode === "deplacer") {
      const largeur = f1 - f0;
      f0 = Math.min(1 - largeur, Math.max(0, f0 + df)); f1 = f0 + largeur;
    } else if (geste.mode === "g") f0 = Math.min(f1 - mini, Math.max(0, f0 + df));
    else f1 = Math.max(f0 + mini, Math.min(1, f1 + df));
    appliquerFractions(f0, f1);
  });
  // Double clic (ou double toucher) sur l'aperçu : toute la période, comme sur le graphe. Détecté à la main : le double
  // toucher n'envoie pas toujours « dblclick » sur une zone qui bloque les gestes du navigateur.
  let dernierToucher = null;
  const finGeste = e => {
    if (!geste || e.pointerId !== geste.pointeur) return;
    const bougé = Math.abs(fraction(e) - geste.depart) > 0.01;
    geste = null;
    apercu.classList.remove("glisse", "saisi-g", "saisi-d");
    const maintenant = performance.now();
    if (!bougé && dernierToucher && maintenant - dernierToucher.t < 400 && Math.abs(e.clientX - dernierToucher.x) < 24) {
      dernierToucher = null; dernier = null;
      const chart = graphe();
      if (chart && zooms[id]) { delete zooms[id]; rafraichirVue(chart); }
      return;
    }
    dernierToucher = bougé ? null : { t: maintenant, x: e.clientX };
  };
  apercu.addEventListener("pointerup", finGeste);
  apercu.addEventListener("pointercancel", finGeste);

  // --- clavier sur la fenêtre de l'aperçu
  nav.querySelector(".apercu-fenetre").addEventListener("keydown", e => {
    const chart = graphe();
    if (!chart) return;
    const n = chart.__temps.length;
    const b = bornesZoom(id, chart.__temps) || [0, n - 1];
    const largeur = b[1] - b[0], pas = Math.max(1, Math.round(largeur / 5));
    let fait = true;
    if (e.key === "ArrowLeft") zoomerIndices(chart, Math.max(0, b[0] - pas), Math.max(0, b[0] - pas) + largeur);
    else if (e.key === "ArrowRight") zoomerIndices(chart, Math.min(n - 1, b[1] + pas) - largeur, Math.min(n - 1, b[1] + pas));
    else if (e.key === "+" || e.key === "=") zoomerFacteur(chart, 0.5);
    else if (e.key === "-" || e.key === "_") zoomerFacteur(chart, 2);
    else if (e.key === "Home") zoomerIndices(chart, 0, largeur);
    else if (e.key === "End") zoomerIndices(chart, n - 1 - largeur, n - 1);
    else if (e.key === "Escape") { delete zooms[id]; rafraichirVue(chart); }
    else fait = false;
    if (fait) e.preventDefault();
  });

  // --- souris sur le graphe : glisser pour choisir une plage, double-clic pour tout revoir, molette
  const selection = canvas.parentElement.querySelector(".selection-zoom");
  let choix = null;
  // numéro de point (fractionnaire) sous une abscisse du canvas : l'axe est linéaire entre ses bornes entières
  const indiceSous = (chart, x) => {
    const echelleX = chart.scales.x, zone = chart.chartArea;
    return echelleX.min + (x - zone.left) / (zone.right - zone.left) * (echelleX.max - echelleX.min);
  };
  const xDans = (chart, e) => {
    const r = canvas.getBoundingClientRect(), zone = chart.chartArea;
    return Math.min(zone.right, Math.max(zone.left, e.clientX - r.left));
  };
  canvas.addEventListener("pointerdown", e => {
    const chart = graphe();
    if (!chart || e.pointerType !== "mouse" || e.button !== 0) return;
    if (!molette) return;     // graphe pas encore activé : ce premier clic sert seulement à l'activer (pas de sélection involontaire)
    const r = canvas.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, zone = chart.chartArea;
    if (x < zone.left || x > zone.right || y < zone.top || y > zone.bottom) return;
    choix = { x0: x, x1: x, pointeur: e.pointerId };
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener("pointermove", e => {
    const chart = graphe();
    if (!choix || !chart || e.pointerId !== choix.pointeur) return;
    choix.x1 = xDans(chart, e);
    const g = Math.min(choix.x0, choix.x1), largeur = Math.abs(choix.x1 - choix.x0);
    if (largeur < 4) { selection.hidden = true; return; }
    const zone = chart.chartArea;
    Object.assign(selection.style, { left: g + "px", width: largeur + "px", top: zone.top + "px", height: (zone.bottom - zone.top) + "px" });
    selection.hidden = false;
  });
  const finChoix = e => {
    const chart = graphe();
    if (!choix || e.pointerId !== choix.pointeur) return;
    const { x0, x1 } = choix;
    choix = null;
    selection.hidden = true;
    if (!chart || Math.abs(x1 - x0) < 8) return;       // simple clic : rien
    zoomerIndices(chart, indiceSous(chart, Math.min(x0, x1)), indiceSous(chart, Math.max(x0, x1)));
  };
  // Doigt sur le graphe : l'axe du geste est verrouillé dès les premiers pixels. Horizontal (ou en diagonale) : on parcourt
  // les mesures et la page ne bouge PAS, même si le doigt dérive vers le haut ou le bas. Vertical : la page défile à la main
  // (avec un peu d'élan) comme partout ailleurs. (touch-action: none sur téléphone ; la souris n'est pas concernée.)
  {
    let t = null, elan = 0, tElan = 0;
    const stopElan = () => { elan = 0; };
    const lancerElan = () => {
      tElan = performance.now();
      const pas = now => {
        const dt = now - tElan; tElan = now;
        if (Math.abs(elan) < 0.02) { elan = 0; return; }
        window.scrollBy({ top: elan * dt, behavior: "instant" });
        elan *= Math.pow(0.995, dt);
        requestAnimationFrame(pas);
      };
      requestAnimationFrame(pas);
    };
    canvas.addEventListener("pointerdown", e => {
      if (e.pointerType !== "touch") return;
      stopElan();
      document.documentElement.style.overflowAnchor = "none";   // la lecture au-dessus du graphe peut changer de hauteur : la page ne doit pas suivre
      t = { id: e.pointerId, x: e.clientX, y: e.clientY, yPrec: e.clientY, axe: 0, tPrec: performance.now(), v: 0 };
    });
    canvas.addEventListener("pointermove", e => {
      if (!t || e.pointerId !== t.id) return;
      const dx = e.clientX - t.x, dy = e.clientY - t.y;
      if (!t.axe) {
        if (Math.abs(dx) + Math.abs(dy) < 10) return;
        t.axe = Math.abs(dy) > Math.abs(dx) * 1.5 ? 2 : 1;   // 1 : horizontal / diagonale, 2 : franchement vertical
        if (t.axe === 2) t.yPrec = t.y;                        // rattrape ce qui a déjà été parcouru
      }
      if (t.axe !== 2) return;
      const now = performance.now(), d = t.yPrec - e.clientY;
      window.scrollBy({ top: d, behavior: "instant" });
      const dt = Math.max(1, now - t.tPrec);
      t.v = 0.8 * (d / dt) + 0.2 * t.v;
      t.yPrec = e.clientY; t.tPrec = now;
    });
    const finTouch = e => {
      if (!t || e.pointerId !== t.id) return;
      document.documentElement.style.overflowAnchor = "";
      const ok = t.axe === 2 && e.type === "pointerup" && performance.now() - t.tPrec < 80 && Math.abs(t.v) > 0.1;
      if (ok) { elan = Math.max(-4, Math.min(4, t.v)); lancerElan(); }
      t = null;
    };
    canvas.addEventListener("pointerup", finTouch);
    canvas.addEventListener("pointercancel", finTouch);
  }
  canvas.addEventListener("pointerup", finChoix);
  canvas.addEventListener("pointercancel", e => { if (choix && e.pointerId === choix.pointeur) { choix = null; selection.hidden = true; } });
  canvas.addEventListener("dblclick", () => { const chart = graphe(); if (molette && chart && zooms[id]) { delete zooms[id]; rafraichirVue(chart); } });
  // dernière position de la souris sur le graphe (pour relire la valeur sous le curseur après un zoom sans bouger)
  const noterSouris = e => {
    const chart = graphe();
    if (!chart || (e.pointerType && e.pointerType !== "mouse")) return;
    const r = canvas.getBoundingClientRect();
    chart.__souris = { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  canvas.addEventListener("pointermove", noterSouris);
  canvas.addEventListener("pointerenter", noterSouris);
  canvas.addEventListener("pointerleave", () => { const chart = graphe(); if (chart) chart.__souris = null; });
  // Molette : le graphe occupe maintenant toute la largeur de la page, une molette qui zoomerait en permanence empêcherait de
  // descendre. La molette fait donc DÉFILER LA PAGE, comme partout. Pour zoomer à la molette ou choisir une plage en
  // glissant, on CLIQUE d'abord sur le graphe : il est alors « actif » (cadre en pointillés). On en sort en faisant sortir la
  // souris du graphe, et seulement ainsi (Échap garde son rôle habituel, comme quitter le plein écran). Une étiquette noire
  // l'indique en haut à droite : « Cliquez pour activer » au survol, puis « Graphe actif » une fois dedans. Le pincement du
  // pavé tactile (qui arrive avec Ctrl) et Ctrl + molette zooment toujours ; sur écran tactile, rien de tout cela.
  const zone = canvas.parentElement;
  const etiquette = el("span", "molette-etat");
  etiquette.setAttribute("aria-hidden", "true");
  zone.append(etiquette);
  // Bandeau « graphe actif » : hors du graphe, sous lui, pour ne cacher aucune courbe
  const bandeau = el("p", "bandeau-actif");
  bandeau.setAttribute("aria-hidden", "true");
  zone.after(bandeau);
  let molette = false;
  // « Cliquez pour activer » est affiché tout le temps tant que le graphe n'est pas actif (même souris ailleurs), sauf sur
  // écran tactile ; le cadre bleu, lui, n'apparaît qu'au survol.
  let survol = false;
  const afficherEtat = () => {
    const souris = !ecranTactile();
    zone.classList.toggle("molette-active", molette);
    zone.classList.toggle("molette-invite", !molette && souris);
    zone.classList.toggle("molette-survol", !molette && survol);
    etiquette.textContent = molette ? "" : souris ? trad("graphe.molette_astuce") : "";
    bandeau.textContent = molette ? trad("graphe.molette_actif") : "";
    // le graphe actif prend toute la largeur de la page (voir initGrapheLarge) ; il se resserre en le quittant
    if (canvas.id === "graphe-air") window.dispatchEvent(new CustomEvent("graphe-actif", { detail: molette }));
  };
  canvas.addEventListener("pointerenter", e => { if (e.pointerType === "mouse") { survol = true; afficherEtat(); } });
  canvas.addEventListener("click", () => { if (!ecranTactile()) { molette = true; afficherEtat(); } });
  // La souris peut quitter le graphe : il reste actif (large). On en sort par un clic n'importe où ailleurs sur la page,
  // sauf sur le bandeau du haut et sa languette, ni sur le graphe lui-même et ses boutons de zoom.
  canvas.addEventListener("pointerleave", () => { survol = false; afficherEtat(); });
  document.addEventListener("click", e => {
    if (!molette) return;
    const t = e.target;
    if (!(t instanceof Element) || t.closest(".zone-graphe, .graphe-nav, #mesures, #barre-pliage, .bandeau-actif")) return;
    molette = false; afficherEtat();
  });
  afficherEtat();
  I18N.surChangement(afficherEtat);
  canvas.addEventListener("wheel", e => {
    const chart = graphe();
    if (!chart) return;
    noterSouris(e);
    if (!e.ctrlKey && !molette) return;   // défilement normal de la page
    // Zoom actif : jusqu'au bout, même quand tout est déjà affiché (ou au zoom maximal), la page ne défile pas.
    // Seul un geste surtout horizontal est laissé au navigateur.
    if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
    e.preventDefault();
    // Cran de molette ≈ 13 % (avant : 65 %, trop brusque) ; le pincement du pavé tactile, qui envoie de petits deltas,
    // zoome en continu. deltaMode 1 / 2 : Firefox compte parfois en lignes ou en pages.
    let dy = e.deltaY;
    if (e.deltaMode === 1) dy *= 33; else if (e.deltaMode === 2) dy *= 400;
    const k = Math.max(-0.3, Math.min(0.3, dy * 0.0012));
    const r = canvas.getBoundingClientRect(), zone = chart.chartArea;
    const p = Math.min(1, Math.max(0, (e.clientX - r.left - zone.left) / (zone.right - zone.left)));
    zoomerFacteur(chart, Math.exp(k), p);
  }, { passive: false });

  // la police arrive souvent après le premier dessin du graphe : la hauteur du cadre de lecture est alors remesurée
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { const chart = graphe(); if (chart) fixerHauteurLecture(chart); });
  // l'aperçu se redessine, et la hauteur du cadre de lecture est recalculée, quand la largeur change
  if ("ResizeObserver" in window) {
    const enMouvement = () => !!document.querySelector("#chapitre-air.largeur-gele");
    new ResizeObserver(() => { if (enMouvement()) return; const chart = graphe(); if (chart) dessinerApercu(chart, nav); }).observe(apercu);
    window.addEventListener("largeur-fin", () => { const chart = graphe(); if (!chart) return; dessinerApercu(chart, nav); fixerHauteurLecture(chart); });
    let largeurAvant = canvas.parentElement.clientWidth, attente = 0;
    new ResizeObserver(() => {
      const l = canvas.parentElement.clientWidth;
      if (l === largeurAvant || enMouvement()) return;
      largeurAvant = l;
      cancelAnimationFrame(attente);
      attente = requestAnimationFrame(() => { const chart = graphe(); if (chart) fixerHauteurLecture(chart); });
    }).observe(canvas.parentElement);
  }
}
