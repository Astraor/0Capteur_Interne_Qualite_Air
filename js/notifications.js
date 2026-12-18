/* js/notifications.js : notifications éphémères (toasts) visibles partout sur la page.
   Usage : notifier("Texte", { type: "erreur" | "info", duree: 10000 }). Les messages s'empilent, disparaissent seuls
   (10 s par défaut, la minuterie est suspendue au survol et au focus) et se ferment à la main (bouton ou Échap). */
(function () {
  const DUREE_DEFAUT_MS = 10000;
  const MAX_VISIBLES = 4;
  let zone = null;

  function creerZone() {
    if (zone) return zone;
    zone = document.createElement("div");
    zone.className = "toasts";
    zone.id = "toasts";
    zone.setAttribute("role", "region");
    zone.setAttribute("aria-label", "Notifications");
    document.body.appendChild(zone);
    document.addEventListener("keydown", e => {
      if (e.key === "Escape" && zone.lastElementChild) zone.lastElementChild.dispatchEvent(new Event("toast-fermer"));
    });
    return zone;
  }

  function libelleFermer() {
    return typeof trad === "function" ? trad("toast.fermer") : "Close";
  }

  window.notifier = function notifier(texte, opts) {
    if (!texte) return null;
    const o = opts || {};
    const erreur = o.type === "erreur";
    const z = creerZone();
    // Même message déjà affiché : on relance simplement sa minuterie au lieu de l'empiler une seconde fois.
    const existant = [...z.children].find(t => t.dataset.texte === texte);
    if (existant) { existant.dispatchEvent(new Event("toast-relancer")); return existant; }
    while (z.children.length >= MAX_VISIBLES) z.firstElementChild.remove();

    const t = document.createElement("div");
    t.className = "toast" + (erreur ? " erreur" : "");
    t.dataset.texte = texte;
    t.setAttribute("role", erreur ? "alert" : "status");   // annoncé par les lecteurs d'écran à l'apparition
    const p = document.createElement("p");
    p.className = "toast-texte";
    p.textContent = texte;
    const b = document.createElement("button");
    b.type = "button";
    b.className = "toast-fermer";
    b.setAttribute("aria-label", libelleFermer());
    b.textContent = "×";
    t.append(p, b);

    const duree = o.duree > 0 ? o.duree : DUREE_DEFAUT_MS;
    let minuterie = 0, pause = false;
    const fermer = () => {
      clearTimeout(minuterie);
      if (t.classList.contains("sortie")) return;
      t.classList.add("sortie");
      setTimeout(() => t.remove(), 300);
    };
    const armer = () => { clearTimeout(minuterie); if (!pause) minuterie = setTimeout(fermer, duree); };
    b.addEventListener("click", fermer);
    t.addEventListener("toast-fermer", fermer);
    t.addEventListener("toast-relancer", () => { t.classList.remove("sortie"); armer(); });
    t.addEventListener("pointerenter", () => { pause = true; clearTimeout(minuterie); });
    t.addEventListener("pointerleave", () => { pause = false; armer(); });
    t.addEventListener("focusin", () => { pause = true; clearTimeout(minuterie); });
    t.addEventListener("focusout", () => { pause = false; armer(); });
    z.appendChild(t);
    armer();
    return t;
  };
})();
