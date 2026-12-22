/* js/affichage.js : 5) Affichage : jauges, verdict, cartes de mesures.
   Script classique (pas un module) : il partage la portée globale avec les autres fichiers de js/, chargés dans l'ordre
   indiqué par les <script> de index.html. Ne pas changer cet ordre. */
// =====================================================================
// 5) AFFICHAGE
// =====================================================================

// Vrai quand le chapitre « Dernière mesure » est déjà apparu à l'écran (ou si les animations d'apparition sont coupées).
function chapitreMesuresVu() {
  if (!document.documentElement.classList.contains("js")) return true;
  const bloc = document.getElementById("chapitre-mesures");
  return !bloc || bloc.classList.contains("vu");
}

// Fait « compter » un chiffre de son ancienne valeur à la nouvelle.
// Tant que le chapitre n'est pas visible, on pose la valeur finale : le décompte se joue à l'apparition.
function animerNombre(carte, vers, decimales) {
  const de = carte.valeur === null ? 0 : carte.valeur;
  carte.valeur = vers;
  carte.cible = vers;
  carte.decimales = decimales;
  if (carte.anim) cancelAnimationFrame(carte.anim);
  carte.anim = 0;
  if (reduit() || de === vers) {
    carte.nombreEl.textContent = nb(vers, decimales);
    return;
  }
  if (!chapitreMesuresVu()) {
    carte.nombreEl.textContent = nb(vers, decimales);
    carte.rejouer = true;
    return;
  }
  const debut = performance.now();
  const duree = 1300;
  const pas = temps => {
    const k = Math.min(1, (temps - debut) / duree);
    const adoucie = 1 - Math.pow(1 - k, 3);
    carte.nombreEl.textContent = nb(de + (vers - de) * adoucie, decimales);
    carte.anim = k < 1 ? requestAnimationFrame(pas) : 0;
  };
  carte.anim = requestAnimationFrame(pas);
}

// Au moment où le chapitre apparaît, les chiffres comptent de 0 à leur valeur.
// Si le chapitre apparaît pendant un cran de l'introduction, le décompte attend, comme l'apparition, les derniers pixels du
// mouvement (il réécrit 6 nombres à chaque image, donc recalcule la mise en page : pas au milieu de la transition).
function rejouerCompteurs() {
  const reste = window.__cranAnime ? (window.__cranFin || 0) - performance.now() : 0;
  if (reste > 150) {   // en même temps que l'apparition du chapitre (voir initRevelations)
    setTimeout(rejouerCompteurs, reste - 150);
    return;
  }
  Object.keys(cartes).forEach(c => {
    const carte = cartes[c];
    if (!carte.rejouer) return;
    carte.rejouer = false;
    carte.valeur = 0;
    animerNombre(carte, carte.cible, carte.decimales);
  });
}

// La jauge : un segment de couleur par niveau (6 pour les particules, 4 pour le CO₂), les limites en dessous,
// un repère qui glisse jusqu'à la dernière mesure, et au-dessus le minimum et le maximum de la période.
function creerEchelle(champ) {
  const echelle = el("div", "echelle");
  echelle.setAttribute("role", "img");
  const barre = el("div", "echelle-barre");
  const segments = SEUILS[champ].limites.length + 1;
  NIVEAUX.slice(0, segments).forEach(n => {
    const segment = el("i");
    segment.style.width = (100 / segments) + "%";
    segment.style.background = n.ciel;
    barre.append(segment);
  });
  echelle.append(barre);
  const graduations = SEUILS[champ].limites.map((limite, i) => {
    const graduation = el("span", "graduation", nb(limite));
    graduation.style.left = ((i + 1) * 100 / segments) + "%";
    echelle.append(graduation);
    return graduation;
  });
  const plage = el("span", "plage");
  const plageTexte = el("span", "plage-texte");
  const bande = el("span", "incert-bande");   // incertitude du capteur autour de la dernière mesure
  const repere = el("span", "repere");
  // Mesures corrigées actives : le repère noir montre la mesure BRUTE ; deux repères d'une autre forme montrent la
  // valeur corrigée (losange cobalt) et celle du modèle expérimental (anneau). Voir variantesDerniere().
  const repCor = el("span", "repere-v cor"), repExp = el("span", "repere-v exp");
  repCor.hidden = repExp.hidden = true;
  repExp.style.setProperty("--c", CHAMPS[champ].couleur);   // anneau de la couleur de la mesure (comme les ronds creux du graphe)
  // Station de référence (Longchamp) : trait en tirets qui traverse la barre ; son étiquette est au-dessus (creerCarte)
  const repRef = el("span", "repere-ref");
  repRef.hidden = true;
  echelle.append(plageTexte, plage, bande, repere, repRef, repCor, repExp);

  // Loupe : seconde jauge, agrandie et linéaire, qui n'apparaît que lorsque la mesure, son incertitude et le min/max
  // tiennent dans un petit bout de la jauge (ou en débordent, ex. CO₂ sous 400 ppm). Voir majLoupe().
  const fenetre = el("span", "loupe-fenetre");      // zone agrandie, repérée sur la jauge principale
  const lien = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  lien.setAttribute("class", "loupe-lien");
  lien.setAttribute("viewBox", "0 0 100 10");
  lien.setAttribute("preserveAspectRatio", "none");
  lien.setAttribute("aria-hidden", "true");
  lien.innerHTML = '<path d=""></path>';
  const loupe = el("div", "loupe");
  loupe.hidden = true;
  loupe.setAttribute("aria-hidden", "true");     // mêmes informations que la jauge et le texte (lus une seule fois)
  const loupeTitre = el("span", "loupe-titre");
  const loupeBarre = el("div", "loupe-barre");
  const loupePlage = el("span", "plage");
  const loupeBande = el("span", "incert-bande");
  const loupeRepere = el("span", "repere");
  const loupeGrad = el("div", "loupe-graduations");
  const loupeCor = el("span", "repere-v cor"), loupeExp = el("span", "repere-v exp");
  loupeCor.hidden = loupeExp.hidden = true;
  loupeExp.style.setProperty("--c", CHAMPS[champ].couleur);
  const loupeRef = el("span", "repere-ref"), loupePin = creerPin();
  loupeRef.hidden = true;
  loupe.append(loupeTitre, loupePlage, loupeBarre, loupeBande, loupeRepere, loupeRef, loupeCor, loupeExp, loupeGrad, loupePin.racine);
  echelle.append(fenetre, lien, loupe);
  echelle.loupe = { boite: loupe, titre: loupeTitre, barre: loupeBarre, plage: loupePlage, bande: loupeBande, repere: loupeRepere, cor: loupeCor, exp: loupeExp, ref: loupeRef, pin: loupePin, grad: loupeGrad, fenetre, lien };
  return { echelle, repere, graduations, plage, plageTexte, bande, repCor, repExp, repRef };
}

// Étiquette de la station de référence : « LONGCHAMP 25,9 » sur fond noir, avec une pointe vers la valeur (au-dessus de
// la jauge, ou sous la loupe). Remplie par majRepereStation().
function creerPin() {
  const racine = el("span", "ref-pin");
  const nom = el("small", "", trad("carte.pin_ref")), val = el("b", "", "");
  const etiquette = el("span", "ref-pin-etiq");
  etiquette.append(nom, val);
  racine.append(etiquette);
  racine.hidden = true;
  return { racine, nom, val };
}

// Pas « rond » (1, 2, 2,5 ou 5 × 10^k) pour découper une étendue en environ n intervalles.
function pasRond(etendue, n) {
  const brut = etendue / n;
  const p = Math.pow(10, Math.floor(Math.log10(brut)));
  const m = brut / p;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10) * p;
}

// Loupe automatique sous la jauge.
// La jauge principale couvre toute l'échelle ATMO (ex. CO₂ de 400 à 2 500 ppm) : un air calme y tient dans quelques
// pixels, le min et le max se chevauchent, et l'incertitude sous 400 ppm sortait de la jauge (invisible).
// Quand la zone utile (min, max, mesure ± incertitude) occupe moins de 30 % de la jauge ou en déborde, une seconde
// jauge apparaît dessous : linéaire, bornée à cette zone (+ marge, bornes rondes), avec les mêmes couleurs de niveaux
// et ses propres graduations. Un cadre pointillé et deux traits montrent quelle partie de la jauge est agrandie.
function majLoupe(carte, s, v, u, autres) {
  const L = carte.echelleEl.loupe;
  if (!L) return;
  const champ = carte.champ, S = SEUILS[champ], info = CHAMPS[champ];
  const extra = [autres && autres.cor, autres && autres.exp, autres && autres.ref].filter(estNombre);
  const bas = Math.min(s.min, v - u, ...extra), haut = Math.max(s.max, v + u, ...extra);
  const plein = S.plafond - S.plancher;
  const etendue = Math.max(haut - bas, plein / 60);   // jamais plus de ~×60 : une loupe trop forte ne montre que du bruit
  let a = bas - etendue * 0.18, b = haut + etendue * 0.18;
  const pas = pasRond(b - a, 4);
  a = Math.max(0, Math.floor(a / pas) * pas);
  b = Math.ceil(b / pas) * pas;
  const pa = positionJauge(champ, a), pb = positionJauge(champ, b);
  // La loupe est toujours affichée (avant : seulement quand la zone utile tenait dans un petit bout de la jauge) : on y voit
  // la mesure, la station Longchamp et les variantes corrigées de près, et la hauteur de la jauge ne change plus.
  L.boite.hidden = false;
  L.fenetre.hidden = false;
  L.lien.style.display = "";
  carte.echelleEl.classList.add("avec-loupe");

  const pos = x => ((x - a) / (b - a) * 100);
  const borne = x => Math.min(100, Math.max(0, pos(x))).toFixed(2) + "%";
  // couleurs des niveaux, à leur vraie place (séparées par un filet de la couleur du fond, comme sur la jauge)
  const couleurs = NIVEAUX.slice(0, S.limites.length + 1).map(n => n.ciel);
  let i = 0;
  while (i < S.limites.length && S.limites[i] < a) i++;
  const arrets = [couleurs[i] + " 0%"];
  for (; i < S.limites.length && S.limites[i] < b; i++) {
    const p = pos(S.limites[i]).toFixed(2);
    arrets.push(`${couleurs[i]} calc(${p}% - 1.5px)`, `var(--fond) calc(${p}% - 1.5px)`, `var(--fond) calc(${p}% + 1.5px)`, `${couleurs[i + 1]} calc(${p}% + 1.5px)`);
  }
  arrets.push(couleurs[i] + " 100%");
  L.barre.style.background = "linear-gradient(90deg, " + arrets.join(", ") + ")";

  L.repere.style.setProperty("--pos", borne(v));
  [["cor", L.cor], ["exp", L.exp]].forEach(([k, r]) => {
    const x = autres && autres[k];
    r.hidden = !estNombre(x);
    if (estNombre(x)) r.style.setProperty("--pos", borne(x));
  });
  const xr = autres && autres.ref;
  L.ref.hidden = !estNombre(xr);
  L.pin.racine.hidden = !estNombre(xr);
  if (estNombre(xr)) {
    L.ref.style.setProperty("--pos", borne(xr));
    L.pin.racine.style.setProperty("--pos", borne(xr));
    L.pin.racine.classList.toggle("d", pos(xr) > 55);
    L.pin.nom.textContent = trad("carte.pin_ref");
    L.pin.val.textContent = nb(xr, info.decimales);
  }
  L.bande.style.setProperty("--a", borne(v - u));
  L.bande.style.setProperty("--b", borne(v + u));
  L.bande.hidden = !(u > 0);
  L.plage.style.setProperty("--min", borne(s.min));
  L.plage.style.setProperty("--max", borne(s.max));

  const decimales = pas >= 1 ? 0 : pas >= 0.1 ? 1 : 2;
  L.grad.replaceChildren();
  for (let x = a; x <= b + pas / 1000; x += pas) {
    const g = el("span", "graduation", nb(x, decimales));
    g.style.left = pos(x).toFixed(2) + "%";
    L.grad.append(g);
  }
  const facteur = 100 / Math.max(pb - pa, 0.5);
  L.titre.textContent = trad("carte.loupe", { x: nb(facteur, facteur < 10 ? 1 : 0) });

  // cadre sur la jauge principale (au moins 6 px de large pour rester visible) et traits vers les bords de la loupe
  L.fenetre.style.setProperty("--wa", pa.toFixed(2) + "%");
  L.fenetre.style.setProperty("--wb", pb.toFixed(2) + "%");
  L.lien.firstChild.setAttribute("d", `M${pa.toFixed(2)} 0L0 10M${pb.toFixed(2)} 0L100 10`);
}

// Les jauges montrent-elles des mesures prises pendant la colocation ? Sinon l'interrupteur « Station Longchamp » des
// jauges est masqué et aucune référence ni écart n'est affiché (voir afficherDerniere).
let jaugesEnColoc = true;
// Dernière valeur de la station de référence pour une mesure (interrupteur « Station Longchamp » actif et données
// reçues) : { v, t, res } ; t = début de l'intervalle (15 min, ou 1 h sur les longues périodes).
function derniereStation(champ, t) {
  if (!jaugesEnColoc) return null;
  const pts = refActive && refDonnees && refDonnees.series && refDonnees.series[champ];
  if (!pts || !pts.length) return null;
  // Même période que la mesure affichée (instant t) : l'intervalle de la station qui la contient, et pendant la colocation.
  // Sans lui (pas encore publié par AtmoSud), pas de référence ni d'écart : on ne compare pas des moments différents.
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i];
    if (p.t <= t && t < p.t + refDonnees.res) return enColoc(t) ? { v: p.v, t: p.t, res: refDonnees.res } : null;
    if (p.t + refDonnees.res <= t) break;
  }
  return null;
}
// Écart relatif (en %) d'une valeur à celle de la station : (valeur − station) / station. Null si la station est trop
// basse (< 0,5) pour qu'un pourcentage ait un sens.
const ecartPct = (v, ref) => (estNombre(v) && estNombre(ref) && ref >= 0.5 ? 100 * (v - ref) / ref : null);
function texteEcart(e) {
  const r = Math.round(e);
  return (r > 0 ? "+" : r < 0 ? "\u2212" : "") + nb(Math.abs(r), 0) + (I18N.langue() === "fr" ? "\u00a0%" : "%");
}
// Étiquette et trait de la station sur la jauge principale (la loupe est mise à jour par majLoupe)
function majRepereStation(carte, ref, info) {
  carte.repRefEl.hidden = !ref;
  carte.pinRef.racine.hidden = !ref;
  if (!ref) return;
  const p = positionJauge(carte.champ, ref.v);
  carte.repRefEl.style.setProperty("--pos", p + "%");
  carte.pinRef.racine.style.setProperty("--pos", p + "%");
  carte.pinRef.racine.classList.toggle("d", p > 55);
  carte.pinRef.nom.textContent = trad("carte.pin_ref");
  carte.pinRef.val.textContent = nb(ref.v, info.decimales);
}
// Légende sous le chiffre : une ligne par valeur affichée sur la jauge, avec son écart (en %) à la station Longchamp.
function ecrireLegendeJauge(carte, info, base, corrigee, va, ref) {
  const boite = carte.variantesEl;
  boite.replaceChildren();
  const heure = ref ? I18N.date(ref.t + ref.res, { hour: "2-digit", minute: "2-digit" }) : "";
  const ligne = (classe, cle, v, couleur) => {
    const x = el("span", "rl " + classe);
    if (couleur) x.style.setProperty("--c", couleur);
    x.append(el("i"), el("span", "rl-nom", trad(cle)), el("b", "", nb(v, info.decimales)));
    const e = ref && classe !== "ref" ? ecartPct(v, ref.v) : null;
    if (e !== null) {
      const badge = el("em", "ecart", texteEcart(e));
      badge.title = trad("carte.ecart_titre", { ref: nb(ref.v, info.decimales), unite: info.unite, heure });
      x.append(badge);
    }
    return x;
  };
  if (va) {
    boite.append(ligne("brut", "carte.v_brut", base), ligne("cor", "carte.v_corrige", corrigee));
    if (estNombre(va.exp)) boite.append(ligne("exp", "carte.v_exp", va.exp, info.couleur));
  } else if (ref) {
    boite.append(ligne("brut", "carte.v_capteur", corrigee));
  }
  if (ref) {
    const l = ligne("ref", "carte.v_ref", ref.v);
    l.append(el("small", "rl-heure", trad("carte.ref_heure", { heure })));
    boite.append(l);
  }
}

function creerCarte(champ) {
  const info = CHAMPS[champ];
  const carte = { champ, valeur: null, anim: 0 };
  carte.nomEl = el("span", "mesure-nom", nomChamp(champ));
  const nom = carte.nomEl;
  carte.nombreEl = el("span", "", nb(0, info.decimales));
  const chiffre = el("span", "chiffre");
  chiffre.append(carte.nombreEl, el("small", "", info.unite));
  carte.detailEl = el("span", "mesure-detail", detailChamp(champ));

  if (SEUILS[champ]) {
    carte.badgeEl = el("span", "badge");
    carte.incertEl = INCERTITUDES[champ] ? el("span", "incert") : null;
    const tete = el("div", "rangee-tete");
    tete.append(nom, chiffre);
    if (carte.incertEl) tete.append(carte.incertEl);
    tete.append(carte.badgeEl, carte.detailEl);
    carte.variantesEl = el("span", "reperes-legende");
    tete.append(carte.variantesEl);
    const jauge = creerEchelle(champ);
    carte.echelleEl = jauge.echelle;
    carte.repereEl = jauge.repere;
    carte.graduationsEls = jauge.graduations;
    carte.plageEl = jauge.plage;
    carte.plageTexteEl = jauge.plageTexte;
    carte.bandeEl = jauge.bande;
    carte.repCorEl = jauge.repCor;
    carte.repExpEl = jauge.repExp;
    carte.repRefEl = jauge.repRef;
    // ligne réservée au-dessus de la jauge pour l'étiquette de la station (toujours là : rien ne bouge quand on l'active)
    carte.pinRef = creerPin();
    const refLigne = el("div", "ref-ligne");
    refLigne.append(carte.pinRef.racine);
    const boite = el("div", "jauge-boite");
    boite.append(refLigne, jauge.echelle);
    carte.racine = el("div", "rangee");
    carte.racine.append(tete, boite);
  } else {
    carte.racine = el("div", "stat-tete");
    carte.racine.append(nom, chiffre, carte.detailEl);
  }
  return carte;
}

// s : statistiques du champ ({ min, max, derniere: { valeur, t } }).
// va : variantes (mesures corrigées actives) { brut: { valeur, min, max }, exp } ou null : voir variantesDerniere().
// Le chiffre et le niveau restent ceux de la mesure affichée (corrigée) ; sur la jauge, le repère noir, le trait
// min–max et l'incertitude du capteur portent sur la mesure BRUTE, et deux repères montrent la valeur corrigée et
// celle du modèle expérimental.
function majCarte(carte, s, perime, va) {
  const info = CHAMPS[carte.champ];
  const d = s.derniere;
  animerNombre(carte, d.valeur, info.decimales);
  if (carte.badgeEl) {
    const niv = niveau(carte.champ, d.valeur);
    carte.badgeEl.textContent = niv.nom;
    carte.badgeEl.style.background = niv.fond;
    carte.badgeEl.style.color = niv.couleur;
    const base = va ? va.brut.valeur : d.valeur;
    const sj = va ? { min: va.brut.min, max: va.brut.max } : s;
    carte.repereEl.style.setProperty("--pos", positionJauge(carte.champ, base) + "%");
    const pMin = positionJauge(carte.champ, sj.min), pMax = positionJauge(carte.champ, sj.max);
    const valMin = nb(sj.min, info.decimales), valMax = nb(sj.max, info.decimales);
    const ref = derniereStation(carte.champ, d.t);   // station Longchamp (ou null)
    carte.plageEl.style.setProperty("--min", pMin.toFixed(2) + "%");
    carte.plageEl.style.setProperty("--max", pMax.toFixed(2) + "%");
    carte.plageTexteEl.style.setProperty("--c", ((pMin + pMax) / 2).toFixed(2) + "%");
    carte.plageTexteEl.textContent = trad("carte.plage", { min: valMin, max: valMax });
    carte.echelleEl.setAttribute("aria-label", trad("carte.aria", {
      nom: nomChamp(carte.champ), val: nb(d.valeur, info.decimales), unite: info.unite, niveau: niv.nom.toLowerCase() })
      + " " + trad("carte.aria_plage", { min: valMin, max: valMax, unite: info.unite })
      + (va ? " " + trad("carte.v_aria", { brut: nb(base, info.decimales), cor: nb(d.valeur, info.decimales), unite: info.unite,
        exp: estNombre(va.exp) ? trad("carte.v_aria_exp", { v: nb(va.exp, info.decimales) }) : "" }) : "")
      + (ref ? trad("carte.v_aria_ref", { v: nb(ref.v, info.decimales), unite: info.unite }) : ""));
    // repères « corrigé » et « modèle expérimental », et leur légende sous le chiffre
    carte.repCorEl.hidden = !va;
    carte.repExpEl.hidden = !(va && estNombre(va.exp));
    if (va) carte.repCorEl.style.setProperty("--pos", positionJauge(carte.champ, d.valeur) + "%");
    if (va && estNombre(va.exp)) carte.repExpEl.style.setProperty("--pos", positionJauge(carte.champ, va.exp) + "%");
    majRepereStation(carte, ref, info);
    ecrireLegendeJauge(carte, info, base, d.valeur, va, ref);
    SEUILS[carte.champ].limites.forEach((limite, i) => { carte.graduationsEls[i].textContent = nb(limite); });
    const inc = INCERTITUDES[carte.champ];
    if (inc && carte.incertEl) {
      const u = incertitude(carte.champ, base);
      carte.incertEl.textContent = trad("carte.incert", { u: nb(u, info.decimales), unite: info.unite });
      carte.incertEl.title = trad("carte.incert_titre." + inc.cle);
      carte.bandeEl.style.setProperty("--a", positionJauge(carte.champ, base - u).toFixed(2) + "%");
      carte.bandeEl.style.setProperty("--b", positionJauge(carte.champ, base + u).toFixed(2) + "%");
      carte.bandeEl.title = carte.incertEl.title;
      carte.echelleEl.setAttribute("aria-label", carte.echelleEl.getAttribute("aria-label") + " " + carte.incertEl.textContent + ".");
    }
    majLoupe(carte, sj, base, inc ? incertitude(carte.champ, base) : 0,
      { cor: va ? d.valeur : undefined, exp: va ? va.exp : undefined, ref: ref ? ref.v : undefined });
  }
  carte.nomEl.textContent = nomChamp(carte.champ);
  carte.detailEl.textContent = perime ? trad("carte.derniere", { depuis: depuis(Date.now() - d.t) }) : detailChamp(carte.champ);
}

// Blocs « dernière mesure ». Renvoie l'heure de la mesure la plus récente.
function afficherDerniere(stats, pasMs, variantes) {
  const rangees = document.getElementById("rangees");
  const autres = document.getElementById("autres");
  let plusRecent = 0;
  Object.keys(stats).forEach(c => { plusRecent = Math.max(plusRecent, stats[c].derniere.t); });
  const perime = Math.max(2 * pasMs, 30 * 60000);   // au-delà, on signale que la valeur est ancienne

  Object.keys(CHAMPS).forEach(c => {
    const s = stats[c];
    if (!s) {
      if (cartes[c]) { cartes[c].racine.remove(); delete cartes[c]; }
      return;
    }
    if (!cartes[c]) {
      cartes[c] = creerCarte(c);
      (SEUILS[c] ? rangees : autres).append(cartes[c].racine);
      void cartes[c].racine.offsetWidth;   // le repère part de 0 puis glisse jusqu'à sa place
    }
    majCarte(cartes[c], s, plusRecent - s.derniere.t > perime, variantes && variantes[c]);
  });

  document.getElementById("note-derniere").textContent = texteNote(plusRecent);
  return plusRecent;
}

// Le verdict du bandeau suit la règle de l'indice ATMO (arrêté du 10 juillet 2020) : chaque polluant a un sous-indice
// sur SA propre échelle et l'indice est le sous-indice LE PLUS DÉGRADÉ. Pas de moyenne ni de pondération : le poids
// de chaque polluant est déjà dans ses seuils (PM2.5 « mauvais » dès 26 µg/m³, PM10 dès 51 µg/m³).
// PM2.5, PM10 et PM1 entrent dans l'indice ; PM1 n'a pas de seuil ATMO propre et suit ceux des PM2.5 (SEUILS.pm1).
// Ordre : à égalité, le premier de la liste reste « décisif » (PM2.5 avant PM1, qui en est une partie).
// Le CO₂ est un indicateur d'aération (pas un polluant de l'indice) : affiché à part (ligne « Aération »). Justification
// détaillée pour le visiteur : section « Comprendre les mesures » (clés comp.indice.*).
const CHAMPS_INDICE = ["pm25", "pm10", "pm1"];

// La mesure la plus mauvaise parmi celles de l'indice (et qui sont assez récentes).
function calculerPire(stats, plusRecent, pasMs) {
  const perime = Math.max(2 * pasMs, 30 * 60000);
  let pire = null;
  CHAMPS_INDICE.forEach(c => {
    const d = stats[c] && stats[c].derniere;
    if (!d || plusRecent - d.t > perime) return;
    const indice = indiceNiveau(c, d.valeur);
    const score = positionJauge(c, d.valeur);
    if (!pire || indice > pire.indice || (indice === pire.indice && score > pire.score)) {
      pire = { champ: c, valeur: d.valeur, indice, score };
    }
  });
  return pire;
}

// ---------- Le grand verdict du bandeau ----------
function classeTaille(mot) {
  const n = mot.length;
  return n <= 4 ? "s1" : n <= 6 ? "s2" : n <= 11 ? "s3" : "s4";
}

// Écrit le mot lettre par lettre (chaque lettre arrive avec un léger décalage).
function ecrireMot(texte) {
  const conteneur = document.getElementById("verdict-lettres");
  conteneur.replaceChildren();
  let i = 0;
  const mots = texte.split(" ");
  mots.forEach((mot, k) => {
    const groupe = el("span", "mot-un");
    Array.from(mot).forEach(caractere => {
      const lettre = el("span", "lettre", caractere);
      lettre.style.setProperty("--i", i++);
      groupe.append(lettre);
    });
    conteneur.append(groupe);
    if (k < mots.length - 1) conteneur.append(" ");
  });
}

// Taille du verdict : facteur (1 = taille normale, moins sur un écran trop bas), puis réduction si le plus long mot
// dépasse la largeur disponible (utile quand les polices du site n'ont pas pu se charger).
function ajusterVerdict(facteur) {
  const zone = document.getElementById("verdict");
  zone.style.fontSize = "";
  let base = parseFloat(getComputedStyle(zone).fontSize);
  if (facteur && facteur < 1) { base = Math.max(24, Math.floor(base * facteur)); zone.style.fontSize = base + "px"; }
  const dispo = zone.parentElement.clientWidth;
  let large = 0;
  zone.querySelectorAll(".mot-un").forEach(g => { large = Math.max(large, g.offsetWidth); });
  if (large > dispo && large > 0) {
    zone.style.fontSize = Math.max(24, Math.floor(base * dispo / large * 0.97)) + "px";
  }
}

// Sur un écran bas (téléphone), le bandeau débordait et cachait le bas de son contenu, dont « Voir les mesures ».
// On essaie des mises en page de plus en plus serrées (CSS : .hero[data-serre]) et un verdict de plus en plus petit,
// jusqu'à ce que tout tienne. Recalculé au chargement, au changement de largeur, de langue ou de verdict
// (pas quand seule la hauteur change : la barre d'adresse du téléphone ferait sauter la page en plein défilement).
// [niveau de resserrement, facteur de taille du verdict]. Téléphone : on cache d'abord les lignes sous le verdict
// (empilées, elles prennent beaucoup de hauteur) ; grand écran : on réduit d'abord le grand mot.
const ETAPES_HERO_ETROIT = [[0, 1], [1, 1], [1, 0.82], [2, 0.82], [2, 0.66], [3, 0.66], [3, 0.5], [3, 0.4]];
const ETAPES_HERO_LARGE = [[0, 1], [1, 1], [1, 0.85], [1, 0.72], [1, 0.6], [2, 0.6], [2, 0.5], [3, 0.5], [3, 0.4]];
function ajusterHero() {
  const hero = document.getElementById("hero");
  const contenu = hero && hero.querySelector(".hero-contenu");
  const bas = contenu && contenu.lastElementChild;
  if (!bas) return;
  const etapes = window.innerWidth < 640 ? ETAPES_HERO_ETROIT : ETAPES_HERO_LARGE;
  for (let e = 0; e < etapes.length; e++) {
    hero.dataset.serre = etapes[e][0];
    ajusterVerdict(etapes[e][1]);
    // offsetTop / offsetHeight : positions de mise en page, sans les animations d'apparition (transform)
    if (bas.offsetTop + bas.offsetHeight <= contenu.clientHeight + 2) return;
  }
}

// Le texte du verdict est mémorisé sous forme de fonction : il se réécrit si la langue change.
let bandeauCourant = null;
// Vrai pendant afficherVerdict : ajusterHero (plusieurs mises en page forcées du bandeau) n'y est fait qu'une fois, à la
// fin, une fois les lignes sous le verdict écrites (le premier résultat serait aussitôt recalculé).
let ajusterHeroDiffere = false;   // { fabrique: () => ({ prefixe, mot, titre }) }

// Écrit le préfixe, le grand mot et le titre de l'onglet dans la langue courante.
function ecrireTextesBandeau() {
  if (!bandeauCourant) return;
  const { prefixe, mot, titre } = bandeauCourant.fabrique();
  document.title = titre;
  document.getElementById("verdict-prefixe").textContent = prefixe;
  document.getElementById("verdict").className = "mot " + classeTaille(mot);
  document.getElementById("verdict-sr").textContent = mot;
  ecrireMot(mot);
  if (!ajusterHeroDiffere) ajusterHero();
}

// Logo de l'onglet : le logo LED de la carte (js/logo-led.js), qui s'allume au chargement comme l'écran de la carte au
// démarrage. Comme la jauge de la carte, sa barre des niveaux n'allume que le niveau ATMO du verdict (les autres restent
// en sourdine) ; sans verdict (aucune mesure, mesure trop ancienne), toute la barre est allumée.
function majFavicon(niveau) {
  if (window.LogoLED) LogoLED.onglet.niveau(niveau);
}

function majBandeau(cle, fabrique, couleurs, indiceGrains) {
  bandeauCourant = { fabrique };
  if (cle === verdictAffiche) { document.title = fabrique().titre; return; }
  verdictAffiche = cle;
  majFavicon(couleurs === NEUTRE ? -1 : indiceGrains);

  const hero = document.getElementById("hero");
  hero.style.setProperty("--ciel", couleurs.ciel);
  hero.style.setProperty("--ciel-texte", couleurs.texte);
  document.documentElement.style.setProperty("--accent", couleurs.couleur || "#b74716");   // barre de progression, numéros, traits
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", couleurs.ciel);

  ecrireTextesBandeau();

  // Le trait se redessine à chaque nouveau verdict
  const trait = document.getElementById("verdict").querySelector(".souligne");
  if (trait) {
    trait.classList.remove("dessine");
    void trait.getBoundingClientRect();
    trait.classList.add("dessine");
  }
  if (nuage) nuage.regler(indiceGrains);
}

// Les lignes sous le verdict : mesure décisive (indice ATMO), aération (CO₂, à part), heure, conseil.
const LIGNES_LECTURE = ["decisif", "aeration", "mesure", "conseil"];

// CO₂ : hors de l'indice, mais affiché à part. null si pas de mesure de CO₂ assez récente.
let aerationCourante = null;
function calculerAeration(stats, plusRecent, pasMs) {
  const d = stats.co2 && stats.co2.derniere;
  if (!d || plusRecent - d.t > Math.max(2 * pasMs, 30 * 60000)) return null;
  return { valeur: d.valeur, indice: indiceNiveau("co2", d.valeur) };
}

function majLecture(pire, plusRecent, ancien) {
  const dl = document.getElementById("lecture");
  if (!ligneLecture.decisif) {
    LIGNES_LECTURE.forEach((cle, i) => {
      const ligne = el("div", "apparait");
      ligne.style.setProperty("--d", i + 4);
      const dt = el("dt");
      const dd = el("dd");
      ligne.append(dt, dd);
      dl.append(ligne);
      ligneLecture[cle] = { ligne, dt, dd };
    });
  }
  LIGNES_LECTURE.forEach(cle => { ligneLecture[cle].dt.textContent = trad("lecture." + cle); });
  dl.hidden = false;
  ligneLecture.mesure.dd.textContent = plusRecent ? depuis(Date.now() - plusRecent) : "—";
  if (pire) {
    const info = CHAMPS[pire.champ];
    ligneLecture.decisif.dd.textContent =
      nomChamp(pire.champ) + " · " + nb(pire.valeur, info.decimales) + " " + info.unite + " · " + NIVEAUX[pire.indice].nom;
    ligneLecture.conseil.dd.textContent = conseil("pm", pire.indice);
    ligneLecture.conseil.ligne.hidden = !!ancien;   // pas de conseil sur une mesure ancienne
  } else {
    ligneLecture.decisif.dd.textContent = trad("lecture.aucune");
    ligneLecture.conseil.ligne.hidden = true;
  }
  // Aération (CO₂) : jamais mélangée à l'indice ; valeur, niveau et consigne d'aération si besoin
  const a = aerationCourante;
  ligneLecture.aeration.ligne.hidden = !a || !!ancien;
  if (a) {
    ligneLecture.aeration.dd.textContent = "CO₂ · " + nb(a.valeur, 0) + " ppm · " + NIVEAUX[a.indice].nom
      + (a.indice > 0 ? " · " + conseil("co2", a.indice) : "");
  }
}

// ancien : la dernière mesure date de trop longtemps pour parler de l'air « en ce moment ».
function afficherVerdict(pire, plusRecent, ancien) {
  ajusterHeroDiffere = true;
  try { afficherVerdictSansAjuster(pire, plusRecent, ancien); } finally { ajusterHeroDiffere = false; }
  ajusterHero();   // les lignes sous le verdict changent la hauteur du bandeau
}
function afficherVerdictSansAjuster(pire, plusRecent, ancien) {
  if (ancien) {
    majBandeau("ancien", () => ({ prefixe: trad("verdict.pas_de"), mot: trad("verdict.ancienne"), titre: trad("meta.titre") }), NEUTRE, 0);
  } else if (pire) {
    const n = NIVEAUX[pire.indice];
    majBandeau("n" + pire.indice, () => ({
      prefixe: trad("verdict.air_est"), mot: n.mot, titre: trad("verdict.titre_page", { mot: n.mot }),
    }), n, pire.indice);
  } else {
    majBandeau("inconnu", () => ({ prefixe: trad("verdict.qualite"), mot: trad("verdict.inconnue"), titre: trad("meta.titre") }), NEUTRE, 0);
  }
  majLecture(pire, plusRecent, ancien);
}

function afficherVerdictVide() {
  majBandeau("vide", () => ({ prefixe: trad("verdict.pas_de"), mot: trad("verdict.aucune"), titre: trad("meta.titre") }), NEUTRE, 0);
  document.getElementById("lecture").hidden = true;
  ajusterHero();
}

// Vrai si la dernière mesure est trop ancienne pour parler de l'air « en ce moment ».
function capteurMuet(tDerniere, pasMs) {
  return tDerniere > 0 && Date.now() - tDerniere > pasMs + 2 * 3600000;
}

// Âge maximal de la dernière mesure pour dire « capteur en ligne ». Il dépend de la cadence réelle de la carte
// (une mesure toutes les 10 à 60 s) et PAS du pas des graphes : avec un pas d'1 h ou de 6 h, le capteur restait « en
// ligne » plus d'une heure après son arrêt. 10 min = même seuil que la surveillance GitHub (SEUIL_MIN). On y ajoute
// la finesse des données reçues : une moyenne du serveur (5 ou 15 min) est datée du DÉBUT de sa tranche.
const SEUIL_EN_LIGNE_MS = 10 * 60000;
function seuilEnLigne() {
  return SEUIL_EN_LIGNE_MS + (pointsBruts && pointsBruts.freq ? enMs(pointsBruts.freq) : 0);
}

// La carte a deux capteurs indépendants : les particules (PM1, PM2.5, PM10 : NextPM) et le CO₂ (MH-Z19C). L'un peut
// se taire pendant que l'autre continue d'envoyer : la carte reste alors « en ligne » alors qu'une mesure manque.
const GROUPES_CAPTEUR = [
  { cle: "pm",  champs: ["pm1", "pm25", "pm10"] },
  { cle: "co2", champs: ["co2"] },
];
// Groupes dont la dernière mesure est trop ancienne (t = 0 : aucune mesure sur la période affichée).
function groupesManquants() {
  const stats = (cache && cache.stats) || {};
  const maintenant = Date.now(), seuil = seuilEnLigne();
  return GROUPES_CAPTEUR
    .map(g => ({ cle: g.cle, t: Math.max(0, ...g.champs.map(c => (stats[c] ? stats[c].derniere.t : 0))) }))
    .filter(g => maintenant - g.t > seuil);
}

// Pastille d'en-tête : capteur en ligne, en retard ou muet.
function majStatut(tDerniere, pasMs) {
  // Plage de dates passée : on regarde une archive, l'état du capteur en ce moment n'a pas de sens ici
  if (periodeArchivee(periodeActuelle, Date.now())) {
    definirStatut("archive", () => trad("statut.archive", { plage: libellePlage(periodeActuelle, "moyen") }));
    return;
  }
  if (!tDerniere) {
    definirStatut("erreur", () => trad("statut.aucune"));
    return;
  }
  const age = Date.now() - tDerniere;
  const depuisMaintenant = () => depuis(Date.now() - tDerniere);   // recalculé à chaque réécriture du message
  if (capteurMuet(tDerniere, pasMs)) {
    definirStatut("erreur", () => trad("statut.muet", { depuis: depuisMaintenant() }));
  } else if (age <= seuilEnLigne()) {
    const manquants = groupesManquants();
    if (manquants.length) {
      // En ligne, mais un des deux capteurs ne mesure plus : on dit lequel et depuis quand
      definirStatut("alerte", () => trad("statut.manque", {
        quoi: manquants.map(g => {
          const nom = trad("statut.groupe." + g.cle);
          return g.t ? trad("statut.manque_item", { nom, depuis: depuis(Date.now() - g.t) }) : trad("statut.manque_aucune", { nom });
        }).join(" ; "),
      }));
    } else {
      definirStatut("ok", () => trad("statut.ok", { depuis: depuisMaintenant() }));
    }
  } else {
    definirStatut("alerte", () => trad("statut.retard", { depuis: depuisMaintenant() }));
  }
}

const OPT_NOTE = { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" };
const OPT_HEURE = { hour: "2-digit", minute: "2-digit", second: "2-digit" };

function texteNote(t) {
  if (!t) return trad("note.aucune");
  return trad("note.mesure", { quand: I18N.date(t, OPT_NOTE), depuis: depuis(Date.now() - t) });
}

// Entre deux mises à jour (5 min), les « il y a X min » continuent de s'écouler : on les rafraîchit sans nouvelle requête.
function majTempsRelatif() {
  if (!tDerniere || document.hidden) return;
  majStatut(tDerniere, pasAffiche);
  if (ligneLecture.mesure) ligneLecture.mesure.dd.textContent = depuis(Date.now() - tDerniere);
  document.getElementById("note-derniere").textContent = texteNote(tDerniere);
}

function majPiedMaj() {
  const e = document.getElementById("pied-maj");
  if (e && derniereMaj) e.textContent = I18N.date(derniereMaj, OPT_HEURE);
}

// Ces deux textes sont écrits par le script, mais ils se trouvent à l'intérieur d'un élément traduit par data-i18n-html
// (« Actualisation » du pied de page) : la traduction les recrée, il faut donc les réécrire après chaque changement de langue.
function majTextesFixes() {
  const f = document.getElementById("frequence");
  if (f) f.textContent = libelleFrequence(RAFRAICHISSEMENT_MS);
  majPiedMaj();
}

// Tableau des seuils, construit à partir de SEUILS (une seule source de vérité).
function remplirSeuils() {
  const corps = document.getElementById("seuils-corps");
  corps.replaceChildren();
  NIVEAUX.forEach((n, i) => {
    const tr = el("tr", "ligne");
    tr.style.setProperty("--i", i);
    const th = el("th");
    th.scope = "row";
    const badge = el("span", "badge", n.nom);
    badge.style.background = n.fond;
    badge.style.color = n.couleur;
    th.append(badge);
    tr.append(th);

    ["pm25", "pm10", "co2"].forEach(c => {
      const l = SEUILS[c].limites;
      let texte;
      if (i > l.length) texte = "—";   // le CO₂ n'a que 4 niveaux
      else if (i === 0) texte = trad("seuil.bas", { a: nb(l[0]) });
      else if (i < l.length) texte = trad("seuil.entre", { a: nb(l[i - 1]), b: nb(l[i]) });
      else texte = trad("seuil.haut", { a: nb(l[l.length - 1]) });
      tr.append(el("td", "", texte));
    });
    corps.append(tr);
  });
}

function viderGraphes() {
  Object.keys(graphes).forEach(id => { graphes[id].destroy(); delete graphes[id]; });
}

// Les sections qui dépendent des mesures (tout sauf « Comprendre les mesures »).
function sectionsDonnees() {
  return document.querySelectorAll("main > .bloc:not(#aller-plus-loin)");
}

function viderTout() {
  cache = null;
  tDerniere = 0;
  viderGraphes();
  sectionsDonnees().forEach(s => { s.hidden = true; });
  Object.keys(cartes).forEach(c => { cartes[c].racine.remove(); delete cartes[c]; });
  document.getElementById("note-derniere").textContent = "";
  actualiserChapitres();
}

// Redessine toute la page à partir des dernières données reçues (sans nouvelle requête).
// Les moyennes des graphes sont recalculées ici, au pas choisi : changer de pas est donc instantané.
function afficherTout() {
  if (!cache) return;
  // Pics locaux : repérés une fois par lot de mesures (et à l'arrivée des données de la station), puis statistiques
  if (cache.picsLus !== cache.lus || cache.picsRef !== refDonnees) {
    cache.nbPics = marquerPics(cache.lus, refDonnees);
    cache.stats = statistiques(cache.lus, "vc");
    cache.picsLus = cache.lus;
    cache.picsRef = refDonnees;
  }
  const { periode, nbPoints, lus, stats, rejouees, sansAge, nbPics } = cache;
  const optionPics = document.getElementById("option-pics");
  if (optionPics) optionPics.hidden = !nbPics;
  const pasRef = enMs(reglagesPeriode(periode).moyenne);   // pas automatique : sert à juger si le capteur est en retard
  const moyenne = pasEffectif(periode);
  const serie = regrouper(lus, enMs(moyenne), masquerPics);
  const animer = animerProchain && !reduit();
  animerProchain = false;

  document.getElementById("squelette").hidden = true;
  finChargement();
  // Mesures corrigées : jauges avec la mesure brute, la valeur corrigée et celle du modèle expérimental
  if (experimentalDisponible() && (cache.expLus !== lus || cache.expCal !== calibrage)) {
    predireExperimental(lus); cache.expLus = lus; cache.expCal = calibrage;
  }
  if (cache.varLus !== lus || cache.varStats !== stats || cache.varCal !== calibrage) {
    cache.variantes = variantesDerniere(lus, stats);
    cache.varLus = lus; cache.varStats = stats; cache.varCal = calibrage;
  }
  // Colocation : l'interrupteur « Longchamp » (jauges et graphe) est proposé si la période affichée contient des mesures prises à
  // côté de la station. Activé alors que les dernières mesures sont hors colocation, les jauges montrent la dernière
  // mesure de la colocation (la station n'a de sens que là).
  const lusColoc = lus.filter(l => enColoc(l.t));
  jaugesEnColoc = lusColoc.length > 0;
  const outilsJauges = document.getElementById("outils-jauges");
  if (outilsJauges) outilsJauges.hidden = !jaugesEnColoc;
  const optionStation = document.getElementById("option-station");
  if (optionStation) optionStation.hidden = !jaugesEnColoc;
  const dernierT = Math.max(0, ...Object.keys(stats).map(c => stats[c].derniere.t));
  let statsJ = stats, variantesJ = cache.variantes;
  if (refActive && jaugesEnColoc && !enColoc(dernierT)) {
    if (cache.colocLus !== lus || cache.colocCal !== calibrage) {
      cache.colocStats = statistiques(lusColoc, "vc");
      cache.colocVar = variantesDerniere(lusColoc, cache.colocStats);
      cache.colocLus = lus; cache.colocCal = calibrage;
    }
    statsJ = cache.colocStats; variantesJ = cache.colocVar;
  }
  const tJauges = afficherDerniere(statsJ, pasRef, variantesJ);
  const plusRecent = statsJ !== stats ? dernierT : tJauges;
  tDerniere = plusRecent;
  pasAffiche = pasRef;
  majStatut(plusRecent, pasRef);
  aerationCourante = calculerAeration(stats, plusRecent, pasRef);
  afficherVerdict(calculerPire(stats, plusRecent, pasRef), plusRecent, capteurMuet(plusRecent, pasRef));

  // Les sections de mesures n'apparaissent qu'une fois les données reçues
  sectionsDonnees().forEach(s => { s.hidden = false; });
  const refs = refActive && jaugesEnColoc ? serieRef(serie, enMs(moyenne), periode) : null;   // station de référence (pointillés)
  refsAffichees = refs;
  // Modèle expérimental : prédictions de chaque mesure (une fois par lot de mesures et par calibrage), puis moyennes
  // sur les mêmes cases que le graphe
  let exps = null;
  if (modeleExpVoulu && experimentalDisponible()) {
    if (cache.expLus !== lus || cache.expCal !== calibrage) { predireExperimental(lus); cache.expLus = lus; cache.expCal = calibrage; }
    const cases = regrouper(lus.map(l => ({ t: l.t, v: l.e || {}, pic: l.pic })), enMs(moyenne), masquerPics);
    exps = {};
    CHAMPS_PIC.forEach(k => {
      const valeurs = cases.map(c => (c.p && estNombre(c.p[k]) ? c.p[k] : null));
      if (valeurs.some(v => v !== null) && valeurs.length === serie.length) exps[k] = valeurs;
    });
    if (!Object.keys(exps).length) exps = null;
  }
  // Mesures corrigées affichées : mesures brutes du capteur sur les mêmes cases, pour la colonne « Capteur brut » du cadre de lecture
  let bruts = null;
  if (correctionAppliquee()) {
    const cases = regrouper(lus.map(l => ({ t: l.t, v: l.b || {}, pic: l.pic })), enMs(moyenne), masquerPics);
    bruts = {};
    CHAMPS_PIC.concat("co2").forEach(k => {
      const valeurs = cases.map(c => (c.p && estNombre(c.p[k]) ? c.p[k] : null));
      if (valeurs.some(v => v !== null) && valeurs.length === serie.length) bruts[k] = valeurs;
    });
    if (!Object.keys(bruts).length) bruts = null;
  }
  [["graphe-air", ["pm1", "pm25", "pm10", "co2"]],
   ["graphe-meteo", ["temp", "hum"]]].forEach(([id, champs]) => {
    const canvas = document.getElementById(id);
    if (!canvas) return;                      // chapitre absent de la page (mis en commentaire)
    const bloc = canvas.closest(".bloc");
    bloc.hidden = false;                      // visible pendant le dessin, pour que Chart.js mesure la place
    const n = dessiner(id, serie, champs, animer, id === "graphe-air" ? refs : null, id === "graphe-air" ? exps : null, id === "graphe-air" ? bruts : null);
    bloc.hidden = (n === 0);                  // pas de mesure : on cache la section
    majResumeGraphe(id);                      // résumé en texte du graphe (lecteurs d'écran)
  });

  majEtat("etat", () => {
    const phrases = [trad("etat.points", { n: nbPoints, duree: libelleDuree(moyenne) })];
    // au moins 1 min : quelques mesures isolées arrivées en retard ne valent pas une phrase
    if (rejouees >= 60000) phrases.push(trad("etat.rejouees", { duree: libelleCle("-" + Math.round(rejouees / 60000) + "m") }));
    if (sansAge === nbPoints) phrases.push(trad("etat.sans_age_tous", { champ: CHAMP_AGE }));
    else if (sansAge > 0) phrases.push(tradp("etat.sans_age", sansAge, { n: sansAge, champ: CHAMP_AGE }));
    if (nbPics > 0) phrases.push(tradp(masquerPics ? "etat.pics_masques" : "etat.pics", nbPics, { n: nbPics }));
    // pas fin demandé (ex. 1 min sur 7 jours) mais refusé par le serveur : on le dit, sinon le pas semble ignoré
    const ordinaire = reglagesPeriodeBase(periode).freq;
    if (pasFinRefuse && pasChoisi !== "auto" && ordinaire && enMs(pasChoisi) < enMs(ordinaire)) {
      phrases.push(trad("etat.pas_refuse", { pas: libelleDuree(pasChoisi), base: libelleDuree(ordinaire) }));
    }
    if (typeof Chart === "undefined") phrases.push(trad(window.__chartKO ? "etat.chart_ko" : "etat.chart_attente"));
    return phrases.join(I18N.langue() === "ja" ? "" : " ");   // le japonais s'écrit sans espace entre les phrases
  });
  ecrireEtatRef();
  actualiserChapitres();
  reajusterAncre();
}
