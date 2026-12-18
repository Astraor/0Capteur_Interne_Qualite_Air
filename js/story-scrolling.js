/* js/story-scrolling.js : Story scrolling : chapitres, sommaire, défilement par crans, révélations, particules.
   Script classique (pas un module) : il partage la portée globale avec les autres fichiers de js/, chargés dans l'ordre
   indiqué par les <script> de index.html. Ne pas changer cet ordre. */
// =====================================================================
// Story scrolling : chapitres numérotés, sommaire et sortie du bandeau
// =====================================================================
// lienPied : dernier point du sommaire (numéro suivant le dernier chapitre), il mène au pied de page ; piedActif : le pied
// de page est ce qu'on lit (il n'est pas un chapitre : ni numéro « / total », ni remplissage, ni éclairage de chapitre).
const sommaire = { signature: "", sections: [], liens: [], actif: "ouverture", lienPied: null, piedActif: false, pPied: -1 };
let majDefilement = function () {};
let majEtoilesOuverture = function () {};

// 00 : l'introduction (ouverture, manifeste, points forts) ; 01 : l'accueil (verdict « L'air est… ») ;
// puis les chapitres actuellement visibles (un chapitre sans données est masqué : il n'a pas de numéro).
function listeChapitres() {
  const intro = document.getElementById("ouverture");
  const hero = document.getElementById("hero");
  const chapitres = Array.from(document.querySelectorAll("main > .chapitre")).filter(s => !s.hidden);
  return [intro, hero].filter(Boolean).concat(chapitres);
}

// Haut de la piste du bandeau (l'accueil y est épinglé) : c'est là qu'on l'arrive en entier à l'écran.
function hautAccueil() {
  const piste = document.getElementById("piste");
  return piste ? piste.getBoundingClientRect().top + window.scrollY : 0;
}

function construireSommaire(sections) {
  const nav = document.getElementById("sommaire");
  const liste = document.getElementById("sommaire-liste");
  if (!nav || !liste) return;
  liste.replaceChildren();
  sommaire.liens = sections.map((section, i) => {
    const titre = section.dataset.titre || (i === 0 ? trad("chap.intro") : trad("nav.chapitre", { i, titre: "" }));
    const lien = el("a", "point-story");
    const accueil = section.id === "hero";
    lien.href = "#" + (accueil && document.getElementById("piste") ? "piste" : section.id);
    lien.dataset.cible = section.id;
    if (i === 0 && section.id === "ouverture") lien.addEventListener("click", e => {
      e.preventDefault();
      if (document.documentElement.classList.contains("intro-masquee")) { revoirIntro(); return; }
      window.scrollTo({ top: 0, behavior: reduit() ? "auto" : "smooth" });
    });
    // l'accueil est épinglé (sticky) : l'ancre #hero ne mène pas au début de sa scène, on vise le haut de la piste
    if (accueil) lien.addEventListener("click", e => {
      e.preventDefault();
      window.scrollTo({ top: hautAccueil(), behavior: reduit() ? "auto" : "smooth" });
    });
    lien.setAttribute("aria-label", i === 0 ? titre : trad("nav.chapitre", { i, titre }));
    lien.append(el("span", "p-num", String(i).padStart(2, "0")), el("span", "p-titre", titre));
    const item = el("li");
    item.append(lien);
    liste.append(item);
    return lien;
  });
  // Dernier point : le pied de page (05 quand il y a 4 chapitres)
  sommaire.lienPied = null;
  const pied = document.getElementById("pied");
  if (pied && sections.length >= 2) {
    const titre = trad("nav.pied");
    const lien = el("a", "point-story");
    lien.href = "#pied";
    lien.dataset.cible = "pied";
    lien.addEventListener("click", e => {
      e.preventDefault();
      window.scrollTo({ top: pied.getBoundingClientRect().top + window.scrollY, behavior: reduit() ? "auto" : "smooth" });
    });
    lien.setAttribute("aria-label", titre);
    lien.append(el("span", "p-num", String(sections.length).padStart(2, "0")), el("span", "p-titre", titre));
    const item = el("li");
    item.append(lien);
    liste.append(item);
    sommaire.lienPied = lien;
    sommaire.pPied = -1;   // la jauge du nouveau point est à écrire
  }
  nav.hidden = sections.length < 2;
}

// Marque le chapitre en cours : sommaire, texte d'état (téléphone) et éclairage du chapitre.
function appliquerActif(id) {
  const total = sommaire.liens.length - 1;
  const index = sommaire.liens.findIndex(l => l.dataset.cible === id);
  const surPied = !!sommaire.lienPied && sommaire.piedActif;
  sommaire.liens.forEach((lien, i) => {
    lien.classList.toggle("actif", !surPied && i === index);
    lien.classList.toggle("passe", surPied || (index >= 0 && i < index));
    if (!surPied && i === index) lien.setAttribute("aria-current", "step"); else lien.removeAttribute("aria-current");
  });
  if (sommaire.lienPied) {
    sommaire.lienPied.classList.toggle("actif", surPied);
    if (surPied) sommaire.lienPied.setAttribute("aria-current", "step"); else sommaire.lienPied.removeAttribute("aria-current");
  }
  document.querySelectorAll("main > .chapitre").forEach(s => s.classList.toggle("en-cours", s.id === id));
  const section = document.getElementById(id);
  const etat = document.getElementById("sommaire-etat");
  if (etat && surPied) {
    etat.textContent = String(total + 1).padStart(2, "0") + " · " + trad("nav.pied");
  } else if (etat && section && index >= 0) {
    etat.textContent = index === 0
      ? (section.dataset.titre || trad("chap.intro"))
      : String(index).padStart(2, "0") + " / " + String(total).padStart(2, "0") + " · " + (section.dataset.titre || "");
  }
}

// À rappeler dès que des chapitres apparaissent ou disparaissent : renumérote, reconstruit le sommaire.
function actualiserChapitres() {
  const sections = listeChapitres();
  const total = sections.length - 1;
  sections.forEach((section, i) => {
    if (i === 0) return;
    const n = section.querySelector("[data-n]");
    const t = section.querySelector("[data-total]");
    if (n) n.textContent = String(i).padStart(2, "0");
    if (t) t.textContent = "/ " + String(total).padStart(2, "0");
  });
  sommaire.sections = sections;
  const signature = sections.map(s => s.id).join("|");
  if (signature !== sommaire.signature) {
    sommaire.signature = signature;
    construireSommaire(sections);
    if (!sections.some(s => s.id === sommaire.actif)) sommaire.actif = sections[0].id;
    appliquerActif(sommaire.actif);
  }
  majDefilement();
}

// Moteur de défilement.
// La géométrie est mesurée UNE fois (au chargement, au redimensionnement, quand la page change de
// hauteur), puis chaque image ne lit que window.scrollY, calcule, et écrit en dernier, uniquement des
// transform / opacity sur les éléments concernés (le navigateur les traite sur le processeur graphique).
function initStoryScrolling() {
  const barre = document.getElementById("progression-remplissage");
  const hero = document.getElementById("hero");
  const piste = document.getElementById("piste");
  const manifeste = document.getElementById("manifeste");
  const texteM = document.getElementById("manifeste-texte");
  const motsM = [];
  let allumes = -1;
  // Une étiquette <span> par mot, pour les allumer un à un. Le texte vient du dictionnaire (manifeste.texte).
  // Le japonais s'écrit sans espaces : il est découpé avec Intl.Segmenter (ou, à défaut, par groupes de 2 caractères).
  function decouperMots(phrase) {
    if (I18N.langue() !== "ja") return phrase.split(/\s+/);
    const mots = [];
    if (window.Intl && Intl.Segmenter) {
      try {
        const segmenteur = new Intl.Segmenter(I18N.locale(), { granularity: "word" });
        Array.from(segmenteur.segment(phrase)).forEach(seg => {
          const texte = seg.segment.trim();
          if (!texte) return;
          if (!seg.isWordLike && mots.length) mots[mots.length - 1] += texte;   // la ponctuation reste collée au mot qui précède
          else mots.push(texte);
        });
        if (mots.length) return mots;
      } catch (e) { mots.length = 0; /* on passe au découpage de secours */ }
    }
    const lettres = Array.from(phrase);
    for (let k = 0; k < lettres.length; k += 2) mots.push(lettres.slice(k, k + 2).join(""));
    return mots;
  }
  function ecrireManifeste() {
    if (!texteM) return;
    const sansEspaces = I18N.langue() === "ja";
    texteM.textContent = "";
    motsM.length = 0;
    decouperMots(trad("manifeste.texte").trim()).forEach(mot => {
      const m = document.createElement("span");
      m.className = "mot-m"; m.textContent = mot;
      texteM.append(m);
      if (!sansEspaces) texteM.append(document.createTextNode(" "));
      motsM.push(m);
    });
    allumes = -1;   // les mots sont tous éteints : le prochain calcul les rallume comme il faut
  }
  ecrireManifeste();

  const scene = hero ? {
    disque: hero.querySelector(".hero-disque"),
    haut: hero.querySelector(".hero-haut"),
    bas: hero.querySelector(".hero-bas"),
    titre: hero.querySelector(".titre"),
    canvas: hero.querySelector("canvas"),
  } : null;
  // Le flou (titre, affiche, nom) est coûteux : réservé aux ordinateurs (souris), pas aux écrans tactiles. Ni à Firefox :
  // il recalcule le flou sur le fil principal à chaque image (Chrome et Safari le font jouer par la carte graphique).
  const flou = !!(window.matchMedia && window.matchMedia("(hover: hover) and (pointer: fine)").matches) && !/Firefox\//.test(navigator.userAgent);
  const borne = v => (v < 0 ? 0 : v > 1 ? 1 : v);

  const memo = { barre: -1, scene: -1, ouv: -1, dansOuv: null, intro: null, reel: -1, visMarque: null };

  // ---------- Écriture des styles : directe, ou confiée au navigateur sous forme d'animation ----------
  // Pendant un cran (molette, clavier, doigt), la transition est connue d'avance : position de départ, d'arrivée, durée,
  // courbe. Réécrire à chaque image le style de chaque élément saccaderait sous Firefox (ordinateur et Android), qui
  // recalcule alors une partie de la page sur le processeur à chaque image. Au début d'un cran, la scène est calculée pour
  // ~une position par image du trajet, et chaque élément reçoit une animation (Web Animations) avec ces valeurs : le
  // navigateur la joue lui-même, sur la carte graphique (transform, opacity, scale, translate), comme une animation CSS.
  // Le fil principal ne fait plus que défiler la page et changer ce qui ne peut pas être animé ainsi (classes, mots du
  // manifeste, visibilité), seulement quand ça change.
  //   mode 0 : normal, tout est écrit dans le style de l'élément ;
  //   mode 1 : enregistrement d'un trajet (rien n'est écrit, les valeurs « carte graphique » sont notées) ;
  //   mode 2 : cran en cours, joué par les animations (seul le reste est écrit).
  // pose() : écriture d'une propriété « carte graphique » ; ecrit() : le reste peut-il être écrit (modes 0 et 2) ?
  let mode = 0, prises = null, indexPrise = 0;
  const pose = (el, prop, val) => {
    if (!el || mode === 2) return;
    if (mode === 0) { el.style[prop] = val; return; }
    let m = prises.get(el);
    if (!m) { m = {}; prises.set(el, m); }
    (m[prop] || (m[prop] = []))[indexPrise] = val;
  };
  const ecrit = () => mode !== 1;

  // Coins arrondis du bandeau pendant son passage vers les mesures : changer border-radius à chaque image obligerait à
  // repeindre tout le bandeau (plein écran) et son masque. À la place, quatre quarts de cercle de la couleur
  // de la page sont posés dans les coins et agrandis (scale 0 → 1) : la carte graphique les déplace sans rien repeindre.
  const coins = hero ? ["hg", "hd", "bg", "bd"].map(c => {
    const d = document.createElement("span");
    d.className = "hero-coin " + c;
    d.setAttribute("aria-hidden", "true");
    hero.append(d);
    return d;
  }) : [];

  // Ouverture « La Bonne M'air » et cartes des points forts
  const ouv = document.getElementById("ouverture");
  const ouvEl = ouv ? {
    image: document.getElementById("ouv-image"),
    marque: document.getElementById("ouv-marque"),
    legende: document.getElementById("ouv-legende"),
    defiler: document.getElementById("ouv-defiler"),
    etoiles: document.getElementById("ouv-etoiles"),
  } : null;
  const reel = document.getElementById("atouts");
  const reelPiste = document.getElementById("reel-piste");
  const reelAvance = document.getElementById("reel-avance");
  const lisse = t => t * t * (3 - 2 * t);

  const fiches = new WeakMap();   // éléments utiles de chaque chapitre, cherchés une seule fois
  let geo = null;
  let horsJeu = false;            // vrai : le bandeau a commencé à se ranger, le mode « jeu » n'a plus lieu d'être
  let geoSale = true;             // vrai : la géométrie doit être remesurée à la prochaine image
  let enAttente = false;
  let largeurRef = window.innerWidth, hauteurRef = window.innerHeight;

  function fiche(section) {
    let f = fiches.get(section);
    if (!f) {
      f = {
        el: section,
        numero: section.querySelector(".numero-chapitre"),
        n: section.querySelector(".numero-chapitre .n"),
        corps: section.querySelector(".bloc-corps"),
        cle: "", anime: false, top: 0, h: 1,
      };
      fiches.set(section, f);
    }
    return f;
  }

  // Seul endroit qui lit la mise en page. Toutes les positions sont converties en coordonnées de la page.
  function mesurer() {
    // Cartes des points forts : la section est aussi haute qu'il faut pour faire défiler toute la rangée de cartes.
    // (Écriture avant les lectures ci-dessous : la mise en page n'est recalculée qu'une fois.)
    let reelDelta = 0;
    if (reel && reelPiste) {
      reelDelta = Math.max(0, reelPiste.offsetWidth - document.documentElement.clientWidth);
      reel.style.height = reduit() ? "" : Math.round(window.innerHeight + reelDelta * 1.2) + "px";
    }
    const y0 = window.scrollY;
    // Un élément masqué (display: none, ex. introduction déjà vue) renvoie getBoundingClientRect().top = 0 : sa « position »
    // devenait alors la position de défilement du moment de la mesure. L'ouverture semblait commencer là où l'on était, et
    // la barre des chapitres (00, 01…) s'effaçait dès qu'on remontait de plus d'une demi-hauteur d'écran sous ce point,
    // jusqu'à ce qu'on atteigne de nouveau le bas de la page. Un élément absent a donc une position et une hauteur nulles.
    const present = e => !!e && e.offsetHeight > 0;
    const hautDe = e => (present(e) ? e.getBoundingClientRect().top + y0 : 0);
    const hauteurDe = e => (present(e) ? e.offsetHeight : 0);
    geo = {
      reelDelta,
      reelTop: hautDe(reel),
      reelH: hauteurDe(reel),
      ouvTop: hautDe(ouv),
      ouvH: hauteurDe(ouv),
      doc: document.documentElement.scrollHeight,
      pisteTop: piste ? hautDe(piste) : 0,
      pisteH: piste ? piste.offsetHeight : 0,
      heroH: hero ? hero.offsetHeight : 0,
      manifTop: hautDe(manifeste),
      manifH: hauteurDe(manifeste),
      piedTop: (() => { const p = document.getElementById("pied"); return p ? hautDe(p) : Infinity; })(),
      secs: sommaire.sections.map((s, i) => {
        const f = fiche(s);
        // l'accueil est épinglé dans sa piste : sa position à l'écran varie, celle de la piste non
        const ref = (s === hero && piste) ? piste : s;
        if (i > 0) { f.top = hautDe(ref); f.h = Math.max(1, ref.offsetHeight); }
        return f;
      }),
      pasCartes: reelPiste && reelPiste.children.length > 1
        ? Math.max(1, reelPiste.children[1].getBoundingClientRect().left - reelPiste.children[0].getBoundingClientRect().left) : 0,
    };
    // la barre des mesures suit directement la piste ; elle est collante, sa position à l'écran ne dit donc rien
    geo.mesuresTop = geo.pisteTop + geo.pisteH;
    largeurRef = window.innerWidth;
    hauteurRef = window.innerHeight;
  }

  // Bandeau épinglé : p (0 → 1) pilote toute la scène. Une écriture par élément, jamais de lecture.
  function ecrireScene(p) {
    const hors = p > 0.04;
    if (ecrit() && hors !== horsJeu) {
      horsJeu = hors;
      hero.classList.toggle("hors-jeu", hors);
      if (hors) hero.dispatchEvent(new Event("horsjeu"));
    }
    pose(hero, "scale", (1 - p * 0.07).toFixed(4));
    const coin = p.toFixed(4);   // rayon des coins : 40 px × p
    coins.forEach(c => pose(c, "scale", coin));
    if (!scene) return;
    if (scene.disque) {
      pose(scene.disque, "scale", (1 + p * 2.4).toFixed(3));
      pose(scene.disque, "translate", "0 " + (p * 16).toFixed(2) + "vmin");
      pose(scene.disque, "opacity", (0.07 + p * 0.09).toFixed(3));
    }
    if (scene.haut) {
      pose(scene.haut, "opacity", borne(1 - p * 4).toFixed(3));
      pose(scene.haut, "translate", "0 " + (p * -40).toFixed(1) + "px");
    }
    if (scene.bas) {
      pose(scene.bas, "opacity", borne(1 - p * 3).toFixed(3));
      pose(scene.bas, "translate", "0 " + (p * -120).toFixed(1) + "px");
    }
    if (scene.titre) {
      // le titre ne change plus de taille (un texte qui grandit est redessiné à chaque image et paraît trembler) : il monte et s'efface
      pose(scene.titre, "translate", "0 " + (p * -60).toFixed(1) + "px");
      pose(scene.titre, "opacity", borne((0.95 - p) * 2.2).toFixed(3));
      pose(scene.titre, "filter", (flou && p > 0.45) ? "blur(" + ((p - 0.45) * 18).toFixed(1) + "px)" : "");
    }
    if (scene.canvas) pose(scene.canvas, "opacity", borne(1.25 - p).toFixed(3));
  }

  // Ouverture : p (0 → 1) le long de la scène épinglée.
  //   0    → 0,3  : le nom « La Bonne M'air » est seul à l'écran, puis s'efface en montant ;
  //   0,16 → 0,5  : l'affiche se dévoile (fondu, léger zoom arrière, flou qui se dissipe sur ordinateur) ;
  //   0,5  → 0,84 : la phrase « Comme la Bonne Mère… » ;
  //   0,84 → 1    : l'affiche s'efface vers le bandeau des mesures.
  let marqueCachee = false;
  function ecrireOuverture(p) {
    const e = ouvEl;
    const sortie = borne((p - 0.1) / 0.2);
    // on remonte jusqu'au nom après l'avoir dépassé : le logo de la carte se rallume
    const cachee = sortie >= 1;
    if (ecrit() && cachee !== marqueCachee) {
      marqueCachee = cachee;
      if (!cachee && introLed && introLed.etat !== "eteint" && !reduit()) introLed.demarrer();
    }
    if (e.marque) {
      pose(e.marque, "opacity", (1 - sortie).toFixed(3));
      pose(e.marque, "translate", "0 " + (-sortie * 70).toFixed(1) + "px");
      pose(e.marque, "filter", (flou && sortie > 0 && sortie < 1) ? "blur(" + (sortie * 8).toFixed(1) + "px)" : "");
      const vis = sortie >= 1 ? "hidden" : "";
      if (ecrit() && vis !== memo.visMarque) { memo.visMarque = vis; e.marque.style.visibility = vis; }
    }
    const entree = lisse(borne((p - 0.16) / 0.34));
    const fin = borne((p - 0.84) / 0.16);
    if (e.image) {
      pose(e.image, "opacity", (entree * (1 - fin)).toFixed(3));
      pose(e.image, "scale", (1.22 - 0.22 * entree + 0.1 * fin).toFixed(4));
      pose(e.image, "filter", (flou && entree < 1) ? "blur(" + ((1 - entree) * 14).toFixed(1) + "px)" : "");
    }
    if (e.legende) {
      const arrivee = borne((p - 0.5) / 0.1);
      pose(e.legende, "opacity", (arrivee * (1 - borne((p - 0.76) / 0.08))).toFixed(3));
      pose(e.legende, "translate", "0 " + ((1 - arrivee) * 26).toFixed(1) + "px");
    }
    if (e.defiler) pose(e.defiler, "opacity", (1 - borne(p / 0.06)).toFixed(3));
    if (e.etoiles) {
      // Le ciel reste en place d'une page de l'introduction à l'autre : il glissait de 12 px vers le haut (effet de profondeur),
      // ce qui donnait l'impression que les étoiles changeaient de place.
      pose(e.etoiles, "opacity", (1 - fin * 0.8).toFixed(3));
    }
  }

  // Un chapitre se déploie en entrant (e : 0 → 1) ; p = avancement de sa lecture (trait sous le numéro).
  function ecrireChapitre(f, p, e) {
    if (f.numero && ecrit()) f.numero.style.setProperty("--p", p);
    const anime = e < 1;
    if (f.el.id === "aller-plus-loin" && f.numero && ecrit()) {
      // place disponible dans la marge, à gauche du texte (le rail du sommaire occupe les ~110 premiers pixels)
      const titre = f.titreEl || (f.titreEl = f.el.querySelector("h2"));
      const gout = titre ? Math.max(0, Math.round(titre.getBoundingClientRect().left - 120)) : 0;
      const ok = gout >= f.numero.offsetWidth + 24;   // le bloc du numéro doit tenir dans la marge
      if (ok !== f.gutterOk) { f.gutterOk = ok; f.el.classList.toggle("gutter-ok", ok); }
      if (ok && gout !== f.gout) { f.gout = gout; f.el.style.setProperty("--gout", gout + "px"); }
      // marge trop étroite : les intitulés des lignes se calent sous le bloc collé (voir controle.css)
      const hb = ok ? f.hautBadge : f.numero.offsetHeight;
      if (hb !== f.hautBadge) { f.hautBadge = hb; f.el.style.setProperty("--haut-badge", hb + "px"); }
      const colle = ok && f.numero.getBoundingClientRect().top <= 97;   // badge collé en haut (sticky)
      if (colle !== f.colle) { f.colle = colle; f.el.classList.toggle("badge-colle", colle); }
    }
    // le grand numéro (02, 03, 04…) arrive gros puis rétrécit jusqu'à sa taille normale ; le texte, lui, garde sa taille
    if (f.n) pose(f.n, "scale", anime ? (1 + (1 - e) * 0.9).toFixed(3) : "");
    if (f.corps) {
      pose(f.corps, "translate", anime ? "0 " + ((1 - e) * 70).toFixed(1) + "px" : "");
      if (ecrit() && f.anime !== anime) { f.anime = anime; f.corps.style.willChange = anime ? "transform" : ""; }
    }
  }

  function image() {
    enAttente = false;
    if (geoSale) { mesurer(); geoSale = false; }
    calculer(window.scrollY);
  }

  // La scène à la position y. Mode 1 (enregistrement d'un cran) : chaque élément est calculé, mémos et effets ignorés.
  function calculer(y) {
    const g = geo, vh = window.innerHeight, fixe = reduit();   // innerHeight : lecture sans coût, toujours à jour
    const tout = mode === 1;

    // Ouverture « La Bonne M'air »
    if (ouvEl) {
      const q = fixe ? 0.6 : borne((y - g.ouvTop) / Math.max(1, g.ouvH - vh));
      const qq = Math.round(q * 1000) / 1000;
      if (tout) ecrireOuverture(qq);
      else if (qq !== memo.ouv) { memo.ouv = qq; ecrireOuverture(qq); }
    }
    // Scènes noires plein écran (ouverture, points forts) : les barres de la page s'effacent
    const libre = !fixe && !!((ouvEl && g.ouvH > 0 && y < g.ouvTop + g.ouvH - vh * 0.6) || (reel && g.reelH > 0 && y > g.reelTop - vh * 0.3 && y < g.reelTop + g.reelH - vh * 0.7));
    if (!tout && libre !== memo.dansOuv) { memo.dansOuv = libre; document.documentElement.classList.toggle("scene-libre", libre); }
    // Toute l'introduction (ouverture, manifeste, points forts) : sur téléphone la carte « Introduction » du bas s'efface
    const intro = !fixe && !!(ouvEl && g.ouvH > 0 && y < ((reel && g.reelH > 0) ? g.reelTop + g.reelH - vh * 0.7 : g.ouvTop + g.ouvH));
    if (!tout && intro !== memo.intro) { memo.intro = intro; document.documentElement.classList.toggle("scene-intro", intro); }

    // Points forts : la rangée de cartes glisse vers la gauche (petite pause au début et à la fin)
    if (reelPiste && g.reelDelta > 0 && !fixe) {
      const r = borne((borne((y - g.reelTop) / Math.max(1, g.reelH - vh)) - 0.06) / 0.88);
      const rq = Math.round(r * 1000) / 1000;
      if (tout || rq !== memo.reel) {
        if (!tout) memo.reel = rq;
        pose(reelPiste, "transform", "translate3d(" + (-rq * g.reelDelta).toFixed(1) + "px, 0, 0)");
        if (reelAvance) pose(reelAvance, "transform", "scaleX(" + rq + ")");
      }
    }

    // Barre de progression de la page
    const maximum = g.doc - vh;
    // Cocher une case allonge ou raccourcit la page (légende, note, graphique) : y / maximum bougeait alors sans que l'on
    // défile. Quand la hauteur change sans défilement, on garde la valeur affichée (decal compense l'écart), puis cet écart
    // s'efface au fil du défilement (il est nul après 2 écrans) et la jauge est toujours à 0 en haut et à 1 en bas.
    const brut = maximum > 0 ? y / maximum : 0;
    if (memo.maxBarre !== undefined) {
      if (maximum !== memo.maxBarre && y === memo.yBarre) memo.decal += memo.brutBarre - brut;
      memo.decal *= Math.max(0, 1 - Math.abs(y - memo.yBarre) / (2 * vh));
    } else memo.decal = 0;
    // Interrupteur coché / décoché : la page se recale (figerPosition) pour garder l'interrupteur au même endroit, ce qui
    // change y ET la hauteur à la fois. Tant que ce recalage est actif (il est abandonné au premier geste de la personne),
    // tout défilement vient de lui : la jauge garde la valeur qu'elle avait avant le clic. Ensuite l'écart s'efface au fil
    // du défilement, comme ci-dessus.
    if (ancrePage) {
      if (memo.fige === undefined) memo.fige = memo.valeurBarre !== undefined ? memo.valeurBarre : brut;
      memo.decal = memo.fige - brut;
    } else memo.fige = undefined;
    memo.maxBarre = maximum; memo.yBarre = y; memo.brutBarre = brut;
    if (y <= 0 || y >= maximum) memo.decal = 0;
    memo.valeurBarre = brut + memo.decal;
    const pb = maximum > 0 ? Math.round(borne(brut + memo.decal) * 2000) / 2000 : 0;
    if (barre && (tout || pb !== memo.barre)) { if (!tout) memo.barre = pb; pose(barre, "transform", "scaleX(" + pb + ")"); }

    // Bandeau
    const longueur = g.pisteH - g.heroH;
    const ps = (fixe || longueur <= 0) ? 0 : borne((y - g.pisteTop) / longueur);
    const pq = Math.round(ps * 1000) / 1000;
    if (hero && (tout || pq !== memo.scene)) { if (!tout) memo.scene = pq; ecrireScene(pq); }

    // Manifeste : les mots s'allument un à un.
    if (motsM.length && !tout) {
      const q = fixe ? 1 : borne(((y - g.manifTop) / Math.max(1, g.manifH - vh) - 0.05) / 0.75);
      const n = Math.round(q * motsM.length);
      if (n !== allumes) { allumes = n; motsM.forEach((m, i) => m.classList.toggle("allume", i < n)); }
    }

    // Chapitres : chapitre en cours (le dernier dont le haut a passé la ligne des 40 % de l'écran), sommaire, progression.
    const secs = g.secs;
    if (secs.length > 1) {
      const ligne = vh * 0.4;
      let id = secs[0].el.id;
      if (y + vh >= g.doc - 4) id = secs[secs.length - 1].el.id;
      else for (let i = 1; i < secs.length; i++) if (secs[i].top - y <= ligne) id = secs[i].el.id;
      // le pied de page prend le relais dès que son haut passe la même ligne (ou tout en bas de la page)
      const surPied = !!sommaire.lienPied && (y + vh >= g.doc - 4 || g.piedTop - y <= ligne);
      if (!tout && (id !== sommaire.actif || surPied !== sommaire.piedActif)) { sommaire.actif = id; sommaire.piedActif = surPied; appliquerActif(id); }

      const auBas = y + vh >= g.doc - 4;   // tout en bas : on ne peut plus défiler
      for (let i = 0; i < secs.length; i++) {
        const f = secs[i];
        let p, e = 1;
        if (i === 0) {
          // 00 : 100 % au moment exact où le chapitre 01 devient le chapitre en cours (juste avant d'y passer)
          const fin = secs[1].top - ligne;
          p = borne(y / Math.max(1, fin));
        } else {
          const haut = f.top - y;
          const dernier = i === secs.length - 1;
          const debut0 = f.top - ligne;                          // le chapitre commence à se remplir quand il devient « en cours »
          // … et il est plein quand le suivant prend le relais ; le dernier est plein en bas de page, quand on ne peut plus défiler
          // le dernier chapitre est plein pile quand le pied de page prend le relais (même ligne des 40 %), et la jauge du
          // pied de page part de zéro à cet instant ; sans point de pied de page : quand sa fin atteint le bas de l'écran
          const finDernier = Math.min(maximum, sommaire.lienPied ? g.piedTop - ligne : f.top + f.h - vh);
          const fin = dernier ? finDernier : Math.min(secs[i + 1].top - ligne, maximum);
          const debut = dernier ? Math.min(debut0, fin - Math.max(40, vh * 0.3)) : debut0;
          p = (dernier && (auBas || y >= finDernier)) ? 1 : borne((y - debut) / Math.max(1, fin - debut));
          if (!fixe) e = borne((vh - haut) / (vh * 0.55));
        }
        p = Math.round(p * 100) / 100;      // pas de 1 % : inutile de repeindre plus souvent
        e = Math.round(e * 200) / 200;
        const cle = p + "|" + e;
        if (!tout) {
          if (f.cle === cle) continue;
          f.cle = cle;
        }
        if (i > 0) ecrireChapitre(f, p, e);
        const lien = sommaire.liens[i];
        if (lien && !tout) lien.style.setProperty("--p", p);
      }
      // Jauge du pied de page : elle se remplit du moment où il devient « en cours » jusqu'au bas de la page
      if (sommaire.lienPied && !tout) {
        const debutPied = Math.min(g.piedTop - ligne, maximum - Math.max(40, vh * 0.3));
        const pp = surPied ? Math.round(borne(auBas ? 1 : (y - debutPied) / Math.max(1, maximum - debutPied)) * 100) / 100 : 0;
        if (pp !== sommaire.pPied) { sommaire.pPied = pp; sommaire.lienPied.style.setProperty("--p", pp); }
      }
    }
  }

  // ---------- Défilement par crans dans l'introduction (molette, clavier et doigt) ----------
  // Une distance quelconque par coup de molette laisserait souvent les scènes au milieu d'un fondu (affiche encore floue,
  // nom à moitié effacé). Ici, de l'ouverture jusqu'à la barre des mesures, un cran
  // de molette mène à l'étape suivante de la scène, en un mouvement continu et adouci : on ne s'arrête que sur des
  // images nettes. Au-delà de la barre des mesures, le défilement redevient normal. Au doigt (téléphone, tablette),
  // même règle : un glissement = une étape, avec le même mouvement adouci (voir plus bas, « crans au doigt »).
  function arrets() {
    if (geoSale) { mesurer(); geoSale = false; }
    const g = geo, vh = window.innerHeight, liste = [];
    const visible = e => e && e.offsetHeight > 0;
    if (visible(ouv) && g.ouvH > vh) {
      const L = g.ouvH - vh;
      // 0 : le nom seul ; 0,5 : l'affiche nette ; 0,68 : la phrase « Comme la Bonne Mère… »
      [0, 0.5, 0.68].forEach(q => liste.push(g.ouvTop + q * L));
    }
    if (visible(manifeste) && g.manifH > vh) {
      const L = g.manifH - vh;
      [0, 0.425, 0.8].forEach(q => liste.push(g.manifTop + q * L));   // phrase éteinte, à moitié, entièrement allumée
    }
    if (visible(reel) && g.reelH > vh) {
      const L = g.reelH - vh;
      const n = g.reelDelta > 0 && g.pasCartes ? Math.max(1, Math.round(g.reelDelta / g.pasCartes)) : 1;
      for (let k = 0; k <= n; k++) liste.push(g.reelTop + (0.06 + 0.88 * k / n) * L);   // une carte par cran
    }
    if (piste) liste.push(g.pisteTop);   // l'accueil en entier
    liste.push(g.mesuresTop);            // la barre des mesures en haut : fin des crans
    return liste.map(Math.round).filter((v, i, t) => i === 0 || v > t[i - 1] + 4);
  }

  let animCran = 0, cibleCran = 0;
  // Suivi de la molette : dernier événement, dernier cran accepté, force maximale du geste en cours, sens du dernier cran
  let dernierEvt = -1e9, dernierAccept = -1e9, picGeste = 0, dernierSens = 0, derniereTouche = -1e9;
  const adoucir = t => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  // Pendant un cran : window.__cranAnime = vrai (ciel étoilé et poussière de l'accueil figés, chapitres et compteurs
  // qui attendent la fin, voir window.__cranFin) et le défilement doux du CSS (html { scroll-behavior: smooth }) est
  // coupé, pour que chaque scrollTo soit immédiat sur tous les navigateurs.
  const racineDoc = document.documentElement;
  // Animations du cran en cours (voir « Écriture des styles » plus haut)
  const WAAPI = typeof Element !== "undefined" && typeof Element.prototype.animate === "function";
  const NEUTRE = { opacity: "1", scale: "none", translate: "none", transform: "none", filter: "none" };
  let animsCran = [];
  // Fin (ou interruption) d'un cran : la scène est écrite pour la position atteinte, puis les animations sont retirées
  // (dans la même tâche : aucune image intermédiaire, donc aucun saut).
  function poserEtatReel() {
    if (mode !== 2 && !animsCran.length) return;
    mode = 0;
    memo.ouv = memo.reel = memo.barre = memo.scene = -1;
    if (geo) geo.secs.forEach(f => { f.cle = ""; });
    image();
    animsCran.forEach(a => { try { a.cancel(); } catch (e) { /* déjà retirée */ } });
    animsCran = [];
  }
  // Enregistre le trajet (une position par image, avec la même courbe que le défilement) et prépare une animation par
  // élément qui bouge. Elles démarrent à la première image du cran (voir allerA).
  function lancerAnimations(depart, ecart, duree) {
    if (!WAAPI || reduit()) return;
    if (geoSale) { mesurer(); geoSale = false; }
    const n = Math.max(6, Math.min(40, Math.round(duree / 16)));
    prises = new Map();
    mode = 1;
    try {
      for (indexPrise = 0; indexPrise <= n; indexPrise++) calculer(Math.round(depart + ecart * adoucir(indexPrise / n)));
    } finally { mode = 0; }
    const liste = [];
    try {
      prises.forEach((props, el) => {
        const noms = [];
        Object.keys(props).forEach(nom => {
          const v = props[nom];
          for (let i = 0; i <= n; i++) {
            if (v[i] === undefined) v[i] = i ? v[i - 1] : (el.style[nom] || NEUTRE[nom]);
            else if (v[i] === "") v[i] = NEUTRE[nom];
          }
          if (v.some(x => x !== v[0])) noms.push(nom);
        });
        if (!noms.length) return;
        const images = [];
        for (let i = 0; i <= n; i++) {
          const k = { offset: i / n };
          noms.forEach(nom => { k[nom] = props[nom][i]; });
          images.push(k);
        }
        liste.push(el.animate(images, { duration: duree, fill: "forwards" }));
      });
    } catch (e) {
      // navigateur trop ancien (propriétés scale / translate inconnues…) : la scène sera écrite à chaque image, comme avant
      liste.forEach(a => a.cancel());
      return;
    } finally { prises = null; }
    animsCran = liste;
    if (liste.length) mode = 2;
  }
  function finCran() {
    animCran = 0;
    window.__cranAnime = false;
    racineDoc.style.scrollBehavior = "";
    poserEtatReel();
  }
  function allerA(cible) {
    if (animCran) { cancelAnimationFrame(animCran); animCran = 0; }
    poserEtatReel();   // cran précédent interrompu : on repart de la scène telle qu'elle est à l'écran
    const depart = window.scrollY, ecart = cible - depart;
    if (Math.abs(ecart) < 1) { finCran(); return; }
    // ~0,4 s pour un petit pas, 0,6 s au plus pour un long trajet (avant : jusqu’à 1 s, trop lent)
    const duree = Math.min(600, 340 + Math.abs(ecart) / window.innerHeight * 110);
    window.__cranAnime = true;
    window.__cranFin = performance.now() + 16 + duree;   // fin prévue (recalée à la première image)
    racineDoc.style.scrollBehavior = "auto";
    lancerAnimations(depart, ecart, duree);
    // Départ à la première image : le défilement et les animations partent du même instant de l'horloge des images
    // (celle de requestAnimationFrame, qui est aussi celle des animations), et restent au même point du trajet.
    let t0 = -1;
    const pas = t => {
      if (t0 < 0) { t0 = t; window.__cranFin = t + duree; animsCran.forEach(a => { try { a.startTime = t; } catch (e) { /* retirée */ } }); }
      const k = Math.max(0, Math.min(1, (t - t0) / duree));
      window.scrollTo(0, Math.round(depart + ecart * adoucir(k)));
      // Dans la même image que le défilement : ce que les animations ne jouent pas (classes, mots du manifeste…), ou
      // toute la scène si le navigateur ne sait pas jouer ces animations.
      image();
      if (k < 1) animCran = requestAnimationFrame(pas);
      else finCran();
    };
    animCran = requestAnimationFrame(pas);
  }
  const arreterCran = () => { if (animCran) { cancelAnimationFrame(animCran); finCran(); } };
  const cransPossibles = () => {
    const r = document.documentElement.classList;
    return !reduit() && !r.contains("jeu-actif") && !r.contains("gate-ouvert");
  };
  // sens : +1 (descendre) ou -1 (monter). Renvoie vrai si le cran a été pris en charge.
  function cran(sens) {
    const y = window.scrollY, liste = arrets();
    if (liste.length < 2) return false;
    const fin = liste[liste.length - 1];
    if (y > fin + 3) return false;                 // dans les chapitres : défilement normal
    if (sens > 0 && y >= fin - 3) return false;    // sur la barre des mesures, en descendant : défilement normal
    const reference = animCran ? cibleCran : y;
    let cible = sens > 0 ? liste.find(v => v > reference + 3) : [...liste].reverse().find(v => v < reference - 3);
    if (cible === undefined) cible = sens > 0 ? fin : 0;
    cibleCran = cible;
    allerA(cible);
    return true;
  }
  window.addEventListener("wheel", e => {
    if (!cransPossibles() || e.ctrlKey || Math.abs(e.deltaY) < Math.abs(e.deltaX) || !e.deltaY) return;
    const y = window.scrollY, liste = arrets(), fin = liste[liste.length - 1];
    if (y > fin + 3 || (e.deltaY > 0 && y >= fin - 3 && !animCran)) return;   // hors de l'introduction : rien ne change
    e.preventDefault();
    // Un seul geste envoie des dizaines d'événements (ignorer tout événement arrivé moins de 160 ms après le précédent
    // ne prendrait AUCUN cran en compte en tournant la molette sans s'arrêter). Règle :
    //  - un événement après une pause (≥ 160 ms) ou dans l'autre sens = un nouveau cran, tout de suite (même si le
    //    mouvement précédent n'est pas fini : on enchaîne vers l'étape suivante) ;
    //  - pendant un défilement continu, un cran de plus toutes les 420 ms, tant que la force reste au moins à 60 %
    //    de celle du geste. L'inertie d'un pavé tactile (force qui retombe vite) n'ajoute donc pas de crans en trop,
    //    alors qu'une molette tournée en continu (force constante) avance d'étape en étape.
    const t = performance.now();
    const force = Math.abs(e.deltaY) * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? window.innerHeight : 1);
    const sens = e.deltaY > 0 ? 1 : -1;
    const pause = t - dernierEvt >= 160;
    dernierEvt = t;
    const depuis = t - dernierAccept;
    const accepter = pause || (sens !== dernierSens && depuis >= 120) || (depuis >= 420 && force >= picGeste * 0.6);
    picGeste = pause ? force : Math.max(picGeste, force);
    if (accepter && cran(sens)) { dernierAccept = t; dernierSens = sens; picGeste = force; }
  }, { passive: false });
  window.addEventListener("keydown", e => {
    if (!cransPossibles() || e.altKey || e.ctrlKey || e.metaKey) return;
    const cibleTouche = e.target;
    if (cibleTouche && cibleTouche.closest && cibleTouche.closest("input, select, textarea, [contenteditable], button, a")) {
      if (e.key === " " || e.key === "Spacebar") return;   // espace sur un bouton : c'est un clic
    }
    let sens = 0;
    if (e.key === "ArrowDown" || e.key === "PageDown" || ((e.key === " " || e.key === "Spacebar") && !e.shiftKey)) sens = 1;
    else if (e.key === "ArrowUp" || e.key === "PageUp" || ((e.key === " " || e.key === "Spacebar") && e.shiftKey)) sens = -1;
    if (!sens) return;
    if (cibleTouche && cibleTouche.closest && cibleTouche.closest("input, select, textarea, [contenteditable]")) return;
    // Touche maintenue enfoncée : une étape toutes les 420 ms (sinon la répétition du clavier sautait toutes les étapes)
    const t = performance.now();
    if (e.repeat && t - derniereTouche < 420) { if (window.scrollY <= (arrets().pop() || 0) - 3) e.preventDefault(); return; }
    if (cran(sens)) { e.preventDefault(); derniereTouche = t; }
  });
  // Un clic (barre de défilement) interrompt le mouvement en cours. Le doigt est traité juste en dessous.
  window.addEventListener("mousedown", arreterCran, { passive: true });

  // ---------- Crans au doigt (téléphone, tablette) ----------
  // Le défilement libre du navigateur, avec son élan, arrêterait n'importe où, souvent au milieu d'un fondu, et les scènes
  // défileraient par à-coups. Dans l'introduction, un glissement vertical
  // (au moins SEUIL_DOIGT_PX) mène à l'étape suivante ou précédente, exactement comme un cran de molette : même
  // liste d'arrêts, même animation (allerA), un seul cran par glissement, quelle que soit sa longueur ou sa vitesse.
  // Un glissement pendant le mouvement enchaîne vers l'étape d'après (comme une molette tournée). Ailleurs, rien ne
  // change : glissement horizontal, pincement (2 doigts), chapitres, et la barre des mesures vers le bas restent au
  // navigateur. Mouvement réduit, jeu de poussière et écran d'entrée : pas de crans (cransPossibles).
  const SEUIL_DOIGT_PX = 28;
  let doigt = null;          // geste en cours : { x, y, decide, gere, sens, fait }
  let elanLibre = false;     // le dernier geste était libre (chapitres) : l'élan peut finir au milieu de l'introduction
  window.addEventListener("touchstart", e => {
    doigt = null;
    if (e.touches.length !== 1 || !cransPossibles()) { arreterCran(); return; }
    const liste = arrets(), fin = liste[liste.length - 1];
    if (liste.length < 2 || window.scrollY > fin + 3) { arreterCran(); elanLibre = true; return; }   // chapitres : libre
    elanLibre = false;
    const t = e.touches[0];
    // pas d'arreterCran : un nouveau glissement pendant le mouvement enchaîne vers l'étape suivante (cran part de cibleCran)
    doigt = { x: t.clientX, y: t.clientY, decide: false, gere: false, sens: 0, fait: false };
  }, { passive: true });
  window.addEventListener("touchmove", e => {
    if (!doigt) return;
    if (e.touches.length !== 1) { doigt = null; return; }   // un 2e doigt : pincement, laissé au navigateur
    const t = e.touches[0], dx = t.clientX - doigt.x, dy = t.clientY - doigt.y;
    // Décision au PREMIER déplacement : un défilement déjà commencé par le navigateur ne peut plus être annulé.
    if (!doigt.decide) {
      if (!dx && !dy) { if (e.cancelable) e.preventDefault(); return; }
      doigt.decide = true;
      if (Math.abs(dx) > Math.abs(dy)) { doigt = null; return; }   // geste horizontal : laissé au navigateur
      const sens = dy < 0 ? 1 : -1;                                  // doigt vers le haut = descendre dans la page
      const fin = arrets().pop();
      if (sens > 0 && window.scrollY >= fin - 3 && !animCran) { doigt = null; return; }   // barre des mesures : libre
      doigt.gere = true;
    }
    if (!doigt.gere) return;
    if (e.cancelable) e.preventDefault();          // pas de défilement natif : c'est le cran qui fait bouger la page
    if (!doigt.fait && Math.abs(dy) >= SEUIL_DOIGT_PX) {
      doigt.fait = true;                            // un seul cran par glissement, dès le seuil (pas besoin de lever le doigt)
      cran(dy < 0 ? 1 : -1);
    }
  }, { passive: false });
  ["touchend", "touchcancel"].forEach(t => window.addEventListener(t, () => { doigt = null; }, { passive: true }));

  // Élan d'un glissement libre (depuis les chapitres, vers le haut) qui s'arrête au milieu de l'introduction : on finit
  // sur l'étape la plus proche, pour ne jamais rester sur une image à moitié fondue.
  let minuterieElan = 0;
  window.addEventListener("scroll", () => {
    if (!elanLibre || animCran) return;
    clearTimeout(minuterieElan);
    minuterieElan = setTimeout(() => {
      if (!elanLibre || animCran || doigt || !cransPossibles()) return;
      elanLibre = false;
      const y = window.scrollY, liste = arrets(), fin = liste[liste.length - 1];
      if (liste.length < 2 || y >= fin - 3) return;   // toujours dans les chapitres (ou sur la barre) : rien à faire
      const proche = liste.reduce((a, v) => Math.abs(v - y) < Math.abs(a - y) ? v : a, liste[0]);
      if (Math.abs(proche - y) > 3) { cibleCran = proche; allerA(proche); }
    }, 160);
  }, { passive: true });

  const planifier = () => { if (!enAttente) { enAttente = true; requestAnimationFrame(image); } };
  majDefilement = () => { geoSale = true; planifier(); };
  majManifeste = () => { ecrireManifeste(); geoSale = true; planifier(); };   // la phrase n'a plus la même hauteur

  // Filet de sécurité : une dernière image 120 ms après le dernier événement de défilement, pour que l'état final
  // (chapitre actif, bandeau) soit toujours juste, même si le navigateur n'envoie pas d'événement à l'arrêt.
  let minuterieFin = 0;
  window.addEventListener("scroll", () => {
    // Pendant un cran, allerA recalcule déjà les scènes à chaque image (image()) : inutile de les recalculer une 2e fois.
    if (animCran) return;
    planifier();
    clearTimeout(minuterieFin);
    minuterieFin = setTimeout(planifier, 120);
  }, { passive: true });
  window.addEventListener("resize", () => {
    // Sur téléphone, la barre d'adresse qui se range modifie la hauteur pendant le défilement :
    // on ne remesure que si la largeur change ou si la hauteur change vraiment.
    if (window.innerWidth !== largeurRef || Math.abs(window.innerHeight - hauteurRef) > 160) { geoSale = true; planifier(); }
  });
  if ("ResizeObserver" in window) {
    new ResizeObserver(() => { geoSale = true; planifier(); }).observe(document.body);   // la page grandit quand les chapitres apparaissent
  }
  geoSale = true;
  image();
}

// Les éléments apparaissent en glissant quand on arrive dessus en défilant.
// Téléphone : un canvas hors de l'écran est caché (visibility: hidden). Sinon, à chaque image d'un défilement, le
// navigateur renvoyait son image à la carte graphique même sans qu'il ait été redessiné (ciel étoilé, poussière de
// l'accueil, logo du pied de page : ~5 % du processeur pendant tout défilement, mesuré sur un téléphone simulé). Marge
// d'un quart d'écran : il réapparaît avant d'entrer dans l'écran. Ordinateur : rien ne change.
function cacherHorsEcran(canvas, zone) {
  if (!canvas || !("IntersectionObserver" in window) || !window.matchMedia || !window.matchMedia("(pointer: coarse)").matches) return;
  new IntersectionObserver(([e]) => { canvas.style.visibility = e.isIntersecting ? "" : "hidden"; }, { rootMargin: "25% 0px" })
    .observe(zone || canvas);
}

function initRevelations() {
  const cibles = Array.from(document.querySelectorAll(".revele, .bloc"));
  // Un élément qui arrive à l'écran pendant un cran de l'introduction n'apparaît qu'à la fin du mouvement.
  // Sinon, à la fin du passage « accueil → mesures », l'apparition du chapitre « Dernière mesure » (glissement des
  // blocs, jauges qui se placent, compteurs, première peinture de tout son contenu) tombait pendant les dernières
  // images de la transition et la faisait saccader.
  const montrer = e => {
    // ~150 ms avant la fin du cran : le fondu commence pendant les derniers pixels (très lents) du mouvement, sans que
    // le chapitre reste vide un instant une fois la page arrêtée.
    const reste = window.__cranAnime ? (window.__cranFin || 0) - performance.now() : 0;
    if (reste > 150) { setTimeout(() => montrer(e), reste - 150); return; }
    e.classList.add("vu");
    // l'en-tête d'un chapitre ne reste jamais caché alors que son contenu est à l'écran (arrivée par un lien, défilement rapide)
    if (e.classList.contains("bloc")) e.querySelectorAll(".revele").forEach(c => c.classList.add("vu"));
    if (e.id === "chapitre-mesures") rejouerCompteurs();
  };
  if (!("IntersectionObserver" in window)) { cibles.forEach(montrer); return; }

  const observateur = new IntersectionObserver(entrees => {
    entrees.forEach(en => {
      if (en.isIntersecting) { montrer(en.target); observateur.unobserve(en.target); }
    });
  }, { rootMargin: "0px 0px -6% 0px", threshold: 0 });
  cibles.forEach(c => observateur.observe(c));

  // Filet de sécurité : arrivé au pied de page, tout ce qui reste caché s'affiche.
  const pied = document.querySelector(".pied");
  if (pied) {
    const obsPied = new IntersectionObserver(entrees => {
      if (entrees.some(en => en.isIntersecting)) {
        document.querySelectorAll(".revele:not(.vu), .bloc:not(.vu)").forEach(montrer);
        obsPied.disconnect();
      }
    });
    obsPied.observe(pied);
  }
}

// Figure « Comprendre les mesures » : PM1, PM2.5 et PM10 s'agitent chacune dans leur case. Plus la particule est
// fine, plus elle s'agite (marche au hasard rappelée vers le centre, d'où un mouvement brownien fluide) et une traînée
// garde la trace de son trajet. Les diamètres restent à l'échelle (1 µm = 2 px). Les points fixes du HTML servent de
// repli : sans JavaScript ou avec « mouvement réduit », ce sont eux qui s'affichent.
function initFigureParticules() {
  const figure = document.querySelector(".tailles");
  if (!figure || reduit()) return;
  const defs = [
    { classe: "pm1",  couleur: "#2347a8", diametre: 2,  agitation: 0.55, trace: 56, fil: 1 },
    { classe: "pm25", couleur: "#2347a8", diametre: 5,  agitation: 0.33, trace: 48, fil: 1.2 },
    { classe: "pm10", couleur: ENCRE,     diametre: 20, agitation: 0.12, trace: 30, fil: 2 },
    // Molécule de CO₂ (agrandie) : bien plus petite, elle s'agite bien plus, et tourne sur elle-même.
    { classe: "co2",  couleur: "#8a959c", diametre: 44, agitation: 0.12, trace: 30, fil: 2, molecule: true },
  ];
  // Couleurs conventionnelles des modèles moléculaires (code CPK) : carbone gris anthracite, oxygène rouge.
  const OXYGENE = ["#ff7a6e", "#e0261d", "#9e140e"];   // reflet, couleur, ombre
  const CARBONE = ["#7a7f85", "#3a3d42", "#1c1e21"];
  const ECART_ATOMES = 13;   // px entre le carbone et chaque oxygène (les sphères se chevauchent, comme un modèle compact)
  // Atome dessiné comme une petite sphère éclairée en haut à gauche.
  function atome(c, x, y, r, teintes) {
    const g = c.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.1, x, y, r);
    g.addColorStop(0, teintes[0]);
    g.addColorStop(0.45, teintes[1]);
    g.addColorStop(1, teintes[2]);
    c.fillStyle = g;
    c.beginPath(); c.arc(x, y, r, 0, 6.2832); c.fill();
  }
  const PAS = 1000 / 60;   // la simulation avance par pas de 1/60 s, quelle que soit la fréquence de l'écran
  const AMORTI = 0.85;     // part de la vitesse conservée à chaque pas
  const RAPPEL = 0.004;    // rappel vers le centre de la case : la particule reste dans son cadre
  const particules = [];

  defs.forEach(d => {
    const point = figure.querySelector(".rond." + d.classe);
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext ? canvas.getContext("2d") : null;
    if (!point || !ctx) return;
    const zone = point.parentElement;
    canvas.setAttribute("aria-hidden", "true");
    zone.append(canvas);
    zone.classList.add("anime");
    particules.push(Object.assign({ zone, canvas, ctx, x: 0, y: 0, vx: 0, vy: 0, ang: Math.random() * 6.2832, va: 0, l: 0, h: 0, chemin: [] }, d));
  });
  if (!particules.length) return;

  const gauss = () => (Math.random() + Math.random() + Math.random() - 1.5) * 2;   // ≈ loi normale, écart-type 1

  function dessiner() {
    particules.forEach(p => {
      if (!p.l || !p.h) return;
      const c = p.ctx;
      c.clearRect(-p.l / 2, -p.h / 2, p.l, p.h);
      const n = p.chemin.length / 2;
      c.strokeStyle = p.couleur;
      c.lineWidth = p.fil;
      c.lineCap = "round";
      for (let i = 1; i < n; i++) {   // la traînée s'efface vers le passé
        c.globalAlpha = (i / n) * 0.5;
        c.beginPath();
        c.moveTo(p.chemin[2 * i - 2], p.chemin[2 * i - 1]);
        c.lineTo(p.chemin[2 * i], p.chemin[2 * i + 1]);
        c.stroke();
      }
      c.globalAlpha = 1;
      if (p.molecule) {   // O=C=O : molécule linéaire, deux oxygènes (rouges) de part et d'autre du carbone (gris)
        const ux = Math.cos(p.ang) * ECART_ATOMES, uy = Math.sin(p.ang) * ECART_ATOMES;
        atome(c, p.x - ux, p.y - uy, 8, OXYGENE);
        atome(c, p.x + ux, p.y + uy, 8, OXYGENE);
        atome(c, p.x, p.y, 7.2, CARBONE);   // dessiné en dernier : au premier plan
        return;
      }
      c.fillStyle = p.couleur;
      c.beginPath();
      c.arc(p.x, p.y, p.diametre / 2, 0, 6.2832);
      c.fill();
    });
  }

  function avancer(p) {
    const bx = Math.max(0, p.l / 2 - p.diametre / 2 - 4);
    const by = Math.max(0, p.h / 2 - p.diametre / 2 - 4);
    p.vx = p.vx * AMORTI + gauss() * p.agitation - p.x * RAPPEL;
    p.vy = p.vy * AMORTI + gauss() * p.agitation - p.y * RAPPEL;
    p.x += p.vx;
    p.y += p.vy;
    if (p.molecule) { p.va = p.va * 0.92 + gauss() * 0.004; p.ang += p.va; }   // rotation lente
    if (p.x > bx) { p.x = bx; p.vx = -Math.abs(p.vx) * 0.5; } else if (p.x < -bx) { p.x = -bx; p.vx = Math.abs(p.vx) * 0.5; }
    if (p.y > by) { p.y = by; p.vy = -Math.abs(p.vy) * 0.5; } else if (p.y < -by) { p.y = -by; p.vy = Math.abs(p.vy) * 0.5; }
    p.chemin.push(p.x, p.y);
    if (p.chemin.length > p.trace * 2) p.chemin.splice(0, 2);
  }

  function mesurer() {
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    particules.forEach(p => {
      p.l = p.zone.clientWidth;
      p.h = p.zone.clientHeight;
      p.canvas.width = Math.max(1, Math.round(p.l * ratio));
      p.canvas.height = Math.max(1, Math.round(p.h * ratio));
      p.ctx.setTransform(ratio, 0, 0, ratio, p.l * ratio / 2, p.h * ratio / 2);   // origine au centre de la case
    });
    dessiner();
  }

  let visible = true, tourne = false, image = 0, precedent = 0, reste = 0;
  function boucle(temps) {
    image = 0;
    if (!tourne) return;
    reste += Math.min(100, precedent ? temps - precedent : PAS);
    precedent = temps;
    let pas = 0;
    while (reste >= PAS && pas < 4) { particules.forEach(avancer); reste -= PAS; pas++; }
    if (reste >= PAS) reste = 0;   // après un long retard (onglet en veille), on ne rattrape pas
    dessiner();
    image = requestAnimationFrame(boucle);
  }
  function actualiser() {
    const doitTourner = visible && !document.hidden && !reduit() && !animationsSuspendues;
    if (doitTourner && !tourne) {
      tourne = true; precedent = 0; reste = 0;
      image = requestAnimationFrame(boucle);
    } else if (!doitTourner && tourne) {
      tourne = false;
      if (image) cancelAnimationFrame(image);
      image = 0;
    }
  }

  mesurer();
  for (let i = 0; i < 90; i++) particules.forEach(avancer);   // chaque particule démarre avec une traînée déjà formée
  dessiner();
  if ("ResizeObserver" in window) new ResizeObserver(mesurer).observe(figure);
  else window.addEventListener("resize", mesurer);
  if ("IntersectionObserver" in window) {
    new IntersectionObserver(entrees => { visible = entrees[entrees.length - 1].isIntersecting; actualiser(); }).observe(figure);
  }
  document.addEventListener("visibilitychange", actualiser);
  relanceursAnimations.push(actualiser);
  actualiser();
}

// Ciel étoilé de l'ouverture : prolonge les étoiles de l'affiche sur toute la largeur de l'écran et les fait scintiller.
// Ne tourne que lorsque l'ouverture est à l'écran (et jamais en « mouvement réduit » : une seule image fixe).
function initEtoilesOuverture() {
  const canvas = document.getElementById("ouv-etoiles");
  const ctx = canvas && canvas.getContext ? canvas.getContext("2d") : null;
  if (!ctx) return;
  cacherHorsEcran(canvas, document.getElementById("ouverture"));
  let larg = 0, haut = 0, etoiles = [], visible = true, tourne = false, image = 0;

  // Deux mouvements par étoile : une respiration lente (douce), et de temps en temps un bref éclat (le scintillement),
  // chacune à son rythme. La plupart des étoiles sont minuscules et pâles : le ciel reste calme malgré leur nombre.
  const TEINTES = ["#ffffff", "#dbe8ff", "#fff1dc"];   // blanc, bleuté, chaud : à peine perceptible
  // Générateur à graine fixe (mulberry32) : le ciel est toujours le même, à chaque semis (redimensionnement, plein écran,
  // retour de l'introduction). Avec Math.random(), chaque semis tirait un autre ciel et les étoiles changeaient de place.
  function hasardCiel() {
    let s = 20261204;
    return function () {
      s = (s + 0x6D2B79F5) | 0;
      let t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function semer() {
    const hasard = hasardCiel();
    const n = Math.round(Math.min(650, larg * haut / 2600));
    etoiles = [];
    for (let i = 0; i < n; i++) {
      const brillante = hasard() < 0.05;
      const minuscule = !brillante && hasard() < 0.7;
      etoiles.push({
        u: hasard(), v: hasard(),   // position en fraction de la largeur et de la hauteur : le ciel garde sa forme à toute taille
        r: brillante ? 1.1 + hasard() * 0.8 : minuscule ? 0.3 + hasard() * 0.35 : 0.6 + hasard() * 0.6,
        base: brillante ? 0.55 + hasard() * 0.3 : minuscule ? 0.15 + hasard() * 0.3 : 0.3 + hasard() * 0.4,
        phase: hasard() * 6.2832, vitesse: 0.0005 + hasard() * 0.0015,
        eclat: 0.0003 + hasard() * 0.0009, phaseEclat: hasard() * 6.2832,   // un éclat toutes les ~4 à 20 s
        teinte: hasard() < 0.8 ? 0 : (hasard() < 0.5 ? 1 : 2), brillante,
      });
    }
  }
  function dessiner(t) {
    ctx.clearRect(0, 0, larg, haut);
    for (let teinte = 0; teinte < TEINTES.length; teinte++) {   // une couleur à la fois : moins de changements de pinceau
      ctx.fillStyle = TEINTES[teinte];
      for (let i = 0; i < etoiles.length; i++) {
        const e = etoiles[i];
        if (e.teinte !== teinte) continue;
        const s = Math.sin(t * e.eclat + e.phaseEclat);
        const eclat = s > 0 ? Math.pow(s, 18) : 0;            // bref pic, le reste du temps nul
        let a = e.base * (0.72 + 0.28 * Math.sin(t * e.vitesse + e.phase)) + 0.5 * eclat;
        if (a > 1) a = 1;
        ctx.globalAlpha = a;
        const x = e.u * larg, y = e.v * haut;
        ctx.beginPath();
        ctx.arc(x, y, e.r * (1 + 0.5 * eclat), 0, 6.2832);
        ctx.fill();
        if (e.brillante || eclat > 0.35) {   // petite croix de lumière, comme sur l'affiche (plus longue pendant l'éclat)
          const l = (e.brillante ? e.r * 4.5 : e.r * 5) * (1 + eclat);
          ctx.globalAlpha = a * 0.45;
          ctx.fillRect(x - l, y - 0.35, 2 * l, 0.7);
          ctx.fillRect(x - 0.35, y - l, 0.7, 2 * l);
        }
      }
    }
    ctx.globalAlpha = 1;
  }
  // Téléphone : ciel plein écran redessiné à chaque image. En 2x, ~1,5 million de pixels à envoyer à la carte graphique
  // à chaque image, en plein défilement : résolution 1,5x (des points de lumière, la différence ne se voit pas),
  // 25 images/s pour le scintillement (lent : la différence ne se voit pas), pause complète pendant un cran (la page
  // bouge : priorité au défilement) et tant que l'écran d'entrée ou le voile de chargement le recouvre (il tournait
  // dessous, invisible, pendant tout le chargement).
  const tactileCiel = !!(window.matchMedia && window.matchMedia("(pointer: coarse)").matches);
  let dernierDessin = 0;
  function mesurer() {
    const ratio = Math.min(window.devicePixelRatio || 1, tactileCiel ? 1.5 : 2);
    if (canvas.clientWidth === larg && canvas.clientHeight === haut && canvas.width > 1) return;   // rien n'a changé
    larg = canvas.clientWidth; haut = canvas.clientHeight;
    canvas.width = Math.max(1, Math.round(larg * ratio));
    canvas.height = Math.max(1, Math.round(haut * ratio));
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    semer();
    dessiner(performance.now());
  }
  function boucle(t) {
    image = 0;
    if (!tourne) return;
    const r = document.documentElement.classList;
    if (!window.__cranAnime && !r.contains("gate-ouvert") && !r.contains("charge-led") && (!tactileCiel || t - dernierDessin >= 40)) {
      dernierDessin = t; dessiner(t);
    }
    image = requestAnimationFrame(boucle);
  }
  function actualiser() {
    const doitTourner = visible && !document.hidden && !reduit() && !animationsSuspendues;
    if (doitTourner && !tourne) { tourne = true; image = requestAnimationFrame(boucle); }
    else if (!doitTourner && tourne) { tourne = false; if (image) cancelAnimationFrame(image); image = 0; }
  }
  mesurer();
  majEtoilesOuverture = mesurer;   // l'introduction masquée réapparaît : le ciel était de taille nulle
  // Les positions sont des fractions de la taille du ciel : le redimensionner (fenêtre, rotation, plein écran) l'étire sans
  // déplacer une étoile par rapport aux autres. mesurer() ne fait rien tant que la taille du ciel n'a pas changé (la barre
  // d'adresse du téléphone, qui n'agit que sur la hauteur dynamique, ne le touche pas : voir .ouv-etoiles).
  window.addEventListener("resize", mesurer);
  if ("IntersectionObserver" in window) {
    new IntersectionObserver(e => { visible = e[e.length - 1].isIntersecting; actualiser(); }).observe(document.getElementById("ouverture"));
  }
  document.addEventListener("visibilitychange", actualiser);
  relanceursAnimations.push(actualiser);
  actualiser();
}

// Le fond noir des boutons de période glisse de l'un à l'autre.
function placerCurseur() {
  const actif = document.querySelector(".periode.actif");
  const curseur = document.getElementById("curseur");
  if (!actif || !curseur) return;
  curseur.style.width = actif.offsetWidth + "px";
  curseur.style.transform = "translateX(" + actif.offsetLeft + "px)";
}
