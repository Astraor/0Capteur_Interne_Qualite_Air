// Application installable : manifeste, icônes et un « service worker » minimal (il ne met RIEN en cache : la console
// doit toujours montrer l'état réel, et ses réponses contiennent des données privées). Fichiers publics, sans secret.
import { ICONE_180, ICONE_192, ICONE_512 } from "./icones.js";

const MANIFESTE = JSON.stringify({
  name: "La Bonne M'Air · Console",
  short_name: "M'Air",
  description: "Console de la carte de surveillance de l'air La Bonne M'Air",
  lang: "fr",
  start_url: "/",
  scope: "/",
  display: "standalone",
  background_color: "#0f1c2b",
  theme_color: "#0f1c2b",
  icons: [
    { src: "/icone-192.png", sizes: "192x192", type: "image/png", purpose: "any maskable" },
    { src: "/icone-512.png", sizes: "512x512", type: "image/png", purpose: "any maskable" },
  ],
});
const SERVICE_WORKER = `self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", () => {});
`;
const IMAGES = { "/icone-180.png": ICONE_180, "/icone-192.png": ICONE_192, "/icone-512.png": ICONE_512 };
const octets = {};

export function reponsePwa(p) {
  const commun = { "X-Content-Type-Options": "nosniff", "Strict-Transport-Security": "max-age=31536000" };
  if (p === "/manifest.webmanifest")
    return new Response(MANIFESTE, { headers: { ...commun, "Content-Type": "application/manifest+json", "Cache-Control": "public, max-age=3600" } });
  if (p === "/sw.js")
    return new Response(SERVICE_WORKER, { headers: { ...commun, "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "no-cache", "Service-Worker-Allowed": "/" } });
  if (IMAGES[p]) {
    octets[p] ||= Uint8Array.from(atob(IMAGES[p]), (c) => c.charCodeAt(0));
    return new Response(octets[p], { headers: { ...commun, "Content-Type": "image/png", "Cache-Control": "public, max-age=86400" } });
  }
  return null;
}
