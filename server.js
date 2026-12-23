import express from 'express';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { phase2Router, phase2Status } from './server/phase2-auth.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 3000;

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

// FASE 2 — Autenticación real (Discord con secreto en servidor → Firebase
// custom token → request.auth). Se registra ANTES del catch-all. Si faltan
// las variables de entorno, el router responde phase2:false y el cliente
// sigue usando la Fase 1 sin cambios.
app.use(phase2Router());
app.get('/api/phase2/status', (_req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json(phase2Status());
});

// Cuando Fase 2 está activa, se inyecta la bandera en el HTML servido para
// que el cliente sepa que SÍ existe backend y consulte /api/auth/config.
// Si Fase 2 está apagada, este middleware no toca nada: el hosting estático
// sigue exactamente igual y no genera peticiones 404.
app.use((req, res, next) => {
  if (!phase2Status().enabled) return next();
  const ruta = String(req.path || '');
  if (!/\.html?$/i.test(ruta) && ruta !== '/') return next();
  const relativo = ruta === '/' ? 'index.html' : ruta.replace(/^\/+/, '');
  const absoluto = path.join(__dirname, relativo);
  if (!absoluto.startsWith(__dirname) || !fs.existsSync(absoluto)) return next();
  fs.readFile(absoluto, 'utf8', (err, html) => {
    if (err) return next();
    const bandera = '<script>window.PANTER_PHASE2_API = window.location.origin;</script>';
    const conBandera = /<\/head>/i.test(html)
      ? html.replace(/<\/head>/i, bandera + '</head>')
      : bandera + html;
    res.set('Cache-Control', 'no-store');
    res.type('html').send(conBandera);
  });
});

// Serve all static files (index.html, pages/*.html, assets, recursos, etc.)
app.use(express.static(__dirname, { extensions: ['html', 'htm'] }));

// Pages routes for clean URLs (e.g. /actualizaciones -> pages/actualizaciones.html)
const pages = [
  'actualizaciones',
  'betatester',
  'dashboard',
  'donaciones',
  'eliminacion-datos',
  'foro',
  'imagenes',
  'meinteresa',
  'nuestra-tierra',
  'perfil',
  'personal',
  'preregistro',
  'privacidad',
  'proyecto',
  'soporte',
  'terminos',
  'videos'
];

app.get(['/minijuegos', '/pages/minijuegos.html'], (req, res) => {
  res.redirect(301, '/');
});

pages.forEach(page => {
  app.get(`/${page}`, (req, res) => {
    const htmlPath = path.join(__dirname, 'pages', `${page}.html`);
    if (fs.existsSync(htmlPath)) {
      res.sendFile(htmlPath);
    } else {
      res.render(`pages/${page}`);
    }
  });
});

// Wiki routes
app.get('/wiki', (req, res) => {
  const wikiHtml = path.join(__dirname, 'pages', 'wiki.html');
  if (fs.existsSync(wikiHtml)) {
    res.sendFile(wikiHtml);
  } else {
    res.redirect('/pages/wiki/como-comenzar.html');
  }
});

const wikiPages = [
  'como-comenzar',
  'dispositivo-movil',
  'faq',
  'mecanicas',
  'mensajero',
  'trabajos',
  'vehiculos',
  'mapas'
];

wikiPages.forEach(page => {
  app.get(`/wiki/${page}`, (req, res) => {
    const wikiPagePath = path.join(__dirname, 'pages', 'wiki', `${page}.html`);
    if (fs.existsSync(wikiPagePath)) {
      res.sendFile(wikiPagePath);
    } else {
      res.render(`wiki/${page}`);
    }
  });
});

// Telemetría en vivo del servidor del juego (proxy local hacia nt-signaling)
let _liveStudioCache = { ts: 0, data: null };
app.get('/api/live-studio', async (_req, res) => {
  res.set('Cache-Control', 'no-store');
  const now = Date.now();
  if (_liveStudioCache.data && now - _liveStudioCache.ts < 5000) {
    return res.json(_liveStudioCache.data);
  }
  const fetchJson = async (url) => {
    const ac = new AbortController();
    const t = setTimeout(() => ac.abort(), 1600);
    try {
      const r = await fetch(url, { signal: ac.signal });
      return r.ok ? await r.json() : null;
    } catch {
      return null;
    } finally {
      clearTimeout(t);
    }
  };
  const [healthRes, onlineRes] = await Promise.all([
    fetchJson('http://127.0.0.1:8080/health'),
    fetchJson('http://127.0.0.1:8080/online'),
  ]);
  const players = Array.isArray(onlineRes?.players) ? onlineRes.players : [];
  const onlineCount = Number(onlineRes?.count ?? players.length ?? healthRes?.online_players ?? 0);
  const roomsCount = Number(healthRes?.rooms ?? healthRes?.active_rooms ?? 0);
  const payload = {
    ok: true,
    server_online: Boolean(healthRes || onlineRes),
    online_players: onlineCount,
    active_rooms: roomsCount,
    updated_at: new Date().toISOString(),
  };
  _liveStudioCache = { ts: now, data: payload };
  res.json(payload);
});

// Catch-all route fallback to index.html or 404
app.use((req, res) => {
  const indexHtml = path.join(__dirname, 'index.html');
  if (fs.existsSync(indexHtml)) {
    res.sendFile(indexHtml);
  } else {
    res.status(404).send('Página no encontrada');
  }
});

const ports = process.env.PORT ? [Number(process.env.PORT)] : [8080, 5000, 3000];

ports.forEach(port => {
  const server = app.listen(port, () => {
    console.log(`Server is running at http://localhost:${port}`);
  });
  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
      console.warn(`Port ${port} is in use, skipping...`);
    } else {
      console.error(`Error on port ${port}:`, err.message);
    }
  });
});

