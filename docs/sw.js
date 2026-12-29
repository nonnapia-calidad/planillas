/*
 * Service worker: permite instalar la app en la tablet y guarda una copia de la pantalla.
 * Siempre intenta traer la versión nueva de internet; si no hay conexión usa la copia.
 * (El uso completo sin internet se hace en una fase posterior.)
 * Al publicar cambios, subí el número de VERSION.
 */
const VERSION = 'planillas-v39';
const ARCHIVOS = [
  './', 'index.html', 'estilos.css', 'app.js', 'ayuda.js', 'config.js', 'manifest.webmanifest',
  'img/logo.png', 'img/icono-app-192.png', 'img/icono-app-512.png', 'img/favicon-32.png'
];

self.addEventListener('install', ev => {
  ev.waitUntil(caches.open(VERSION).then(c => c.addAll(ARCHIVOS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', ev => {
  ev.waitUntil(caches.keys()
    .then(claves => Promise.all(claves.filter(k => k !== VERSION).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', ev => {
  const url = new URL(ev.request.url);
  if (ev.request.method !== 'GET' || url.origin !== self.location.origin) return; // el servidor no se toca
  ev.respondWith(
    fetch(ev.request)
      .then(resp => {
        const copia = resp.clone();
        caches.open(VERSION).then(c => c.put(ev.request, copia));
        return resp;
      })
      .catch(() => caches.match(ev.request).then(r => r || caches.match('index.html')))
  );
});
