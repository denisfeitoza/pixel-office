/*
 * White-label office engine — a config-driven fork of office/swarm.js.
 *
 * Same fake-host technique (mock acquireVsCodeApi → PostMessageTransport), driving the REAL
 * pixel-agents renderer. The difference: instead of a hardcoded swarm, this frame receives a
 * TENANT config from the parent window (the white-label console) and renders THAT client's
 * office — their company sign, their uniform color baked onto every bot's shirt, their agent
 * roster. The parent can live-update name / sign / uniform without a reload.
 *
 * office/ stays pristine; this is a parallel engine for the multi-tenant mockup.
 */

import { ROOM_TEMPLATES } from './rooms.js';

// ── constants (mirror core/src/assets/constants.ts) ──────────────────────────
const PNG_ALPHA_THRESHOLD = 2;
const CHAR_FRAME_W = 16, CHAR_FRAME_H = 32, CHAR_FRAMES_PER_ROW = 7;
const CHARACTER_DIRECTIONS = ['down', 'up', 'right'];
const FLOOR_TILE_SIZE = 16;
const WALL_PIECE_WIDTH = 16, WALL_PIECE_HEIGHT = 32, WALL_GRID_COLS = 4, WALL_BITMASK_COUNT = 16;
// Assets + bundle live under office/ ; this frame is served from the project root.
const BASE = 'office/';

// ── color + png decode (mirror browserMock.ts) ───────────────────────────────
function h2(n) { return n.toString(16).padStart(2, '0').toUpperCase(); }
function rgbaToHex(r, g, b, a) {
  if (a < PNG_ALPHA_THRESHOLD) return '';
  const rgb = `#${h2(r)}${h2(g)}${h2(b)}`;
  return a >= 255 ? rgb : `${rgb}${h2(a)}`;
}

async function decodePng(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`fetch ${url} → ${res.status}`);
  const bitmap = await createImageBitmap(await res.blob());
  const cv = document.createElement('canvas');
  cv.width = bitmap.width; cv.height = bitmap.height;
  const ctx = cv.getContext('2d');
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();
  const { data } = ctx.getImageData(0, 0, cv.width, cv.height);
  return { width: cv.width, height: cv.height, data };
}

function readSprite(png, w, h, ox = 0, oy = 0) {
  const sprite = [];
  for (let y = 0; y < h; y++) {
    const row = [];
    for (let x = 0; x < w; x++) {
      const idx = ((oy + y) * png.width + (ox + x)) * 4;
      row.push(rgbaToHex(png.data[idx], png.data[idx + 1], png.data[idx + 2], png.data[idx + 3]));
    }
    sprite.push(row);
  }
  return sprite;
}

const indexed = (kind, rel) => (rel.startsWith(`${kind}/`) ? rel : `${kind}/${rel}`);

async function decodeCharacters(index) {
  const out = [];
  for (const rel of index.characters) {
    const png = await decodePng(`${BASE}assets/${indexed('characters', rel)}`);
    const byDir = { down: [], up: [], right: [] };
    for (let d = 0; d < CHARACTER_DIRECTIONS.length; d++) {
      const frames = [];
      for (let f = 0; f < CHAR_FRAMES_PER_ROW; f++) {
        frames.push(readSprite(png, CHAR_FRAME_W, CHAR_FRAME_H, f * CHAR_FRAME_W, d * CHAR_FRAME_H));
      }
      byDir[CHARACTER_DIRECTIONS[d]] = frames;
    }
    out.push(byDir);
  }
  return out;
}

async function decodeFloors(index) {
  const out = [];
  for (const rel of index.floors) {
    const png = await decodePng(`${BASE}assets/${indexed('floors', rel)}`);
    out.push(readSprite(png, FLOOR_TILE_SIZE, FLOOR_TILE_SIZE));
  }
  return out;
}

async function decodeWalls(index) {
  const out = [];
  for (const rel of index.walls) {
    const png = await decodePng(`${BASE}assets/${indexed('walls', rel)}`);
    const set = [];
    for (let mask = 0; mask < WALL_BITMASK_COUNT; mask++) {
      const ox = (mask % WALL_GRID_COLS) * WALL_PIECE_WIDTH;
      const oy = Math.floor(mask / WALL_GRID_COLS) * WALL_PIECE_HEIGHT;
      set.push(readSprite(png, WALL_PIECE_WIDTH, WALL_PIECE_HEIGHT, ox, oy));
    }
    out.push(set);
  }
  return out;
}

async function decodeFurniture(catalog) {
  const sprites = {};
  for (const entry of catalog) {
    try {
      const png = await decodePng(`${BASE}assets/${entry.furniturePath}`);
      sprites[entry.id] = readSprite(png, entry.width, entry.height);
    } catch (err) {
      console.warn('[wl] skip furniture', entry.id, err);
    }
  }
  return sprites;
}

async function loadAllAssets() {
  const [index, catalog] = await Promise.all([
    fetch(`${BASE}assets/asset-index.json`).then((r) => r.json()),
    fetch(`${BASE}assets/furniture-catalog.json`).then((r) => r.json()),
  ]);
  const [characters, floorSprites, wallSets, furnitureSprites] = await Promise.all([
    decodeCharacters(index),
    decodeFloors(index),
    decodeWalls(index),
    decodeFurniture(catalog),
  ]);
  const layout = index.defaultLayout
    ? await fetch(`${BASE}assets/${index.defaultLayout}`).then((r) => r.json())
    : null;
  return { characters, floorSprites, wallSets, furnitureCatalog: catalog, furnitureSprites, layout };
}

// ── uniform recolor (proven in /tmp/uniform-spritedata-proof — operates on SpriteData) ──
// Recolor the torso/shirt band (y 15..23 of the 32px sprite) to the company uniform hue/sat,
// keeping a NORMALIZED lightness so every bot reads the same color but folds still shade.
// Skin (held hands) and the dark outline are detected and preserved, so faces stay intact.
const SHIRT_Y0 = 15, SHIRT_Y1 = 23;
function hexToRgb(hex) {
  if (!hex) return null;
  return [
    parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16),
    hex.length >= 9 ? parseInt(hex.slice(7, 9), 16) : 255,
  ];
}
function hsl2rgb(h, s, l) {
  h /= 360; let r, g, b;
  if (s === 0) { r = g = b = l; } else {
    const f = (p, q, t) => { if (t < 0) t += 1; if (t > 1) t -= 1;
      if (t < 1 / 6) return p + (q - p) * 6 * t; if (t < 1 / 2) return q; if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6; return p; };
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
    r = f(p, q, h + 1 / 3); g = f(p, q, h); b = f(p, q, h - 1 / 3);
  }
  return [Math.round(r * 255), Math.round(g * 255), Math.round(b * 255)];
}
function lum(r, g, b) { return (0.299 * r + 0.587 * g + 0.114 * b) / 255; }
function rgbDist(a, b) { return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]); }

// dominant face color on the idle DOWN frame → treat as skin, exclude from recolor
function detectSkin(byDir) {
  const idle = byDir.down[1]; const counts = {};
  for (let y = 13; y <= 14; y++) for (let x = 4; x <= 11; x++) {
    const px = idle[y] && idle[y][x]; if (!px) continue; counts[px] = (counts[px] || 0) + 1;
  }
  const top = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
  return top ? hexToRgb(top[0]) : [233, 163, 132];
}
function uniformFrame(frame, skin, hue, sat) {
  const out = frame.map((r) => r.slice());
  for (let y = SHIRT_Y0; y <= SHIRT_Y1; y++) for (let x = 0; x < CHAR_FRAME_W; x++) {
    const px = out[y] && out[y][x]; if (!px) continue;
    const rgb = hexToRgb(px);
    if (rgbDist(rgb, skin) < 55) continue;             // hand / skin → keep
    const L = lum(rgb[0], rgb[1], rgb[2]);
    if (L < 0.10) continue;                            // outline → keep
    const nl = 0.30 + L * 0.42;                         // normalize lightness 0.30..0.72
    const [nr, ng, nb] = hsl2rgb(hue, sat, nl);
    out[y][x] = rgbaToHex(nr, ng, nb, rgb[3]);          // preserve original alpha
  }
  return out;
}
// base char set + uniform → a fresh {down,up,right} template wearing the uniform
function withUniform(baseByDir, uniform) {
  if (!uniform) return baseByDir; // uniform OFF → original colors
  const skin = detectSkin(baseByDir);
  const out = { down: [], up: [], right: [] };
  for (const dir of CHARACTER_DIRECTIONS) {
    out[dir] = baseByDir[dir].map((frame) => uniformFrame(frame, skin, uniform.hue, uniform.sat));
  }
  return out;
}

// ── per-tenant "different room" seed ─────────────────────────────────────────
// Cheap, visible differentiation: rotate the floor/wall tile HUE to the tenant theme while
// keeping saturation/brightness/contrast (so the texture + shading survive). The structure,
// furniture and walls stay put — only the color theme changes. A tenant that has edited and
// saved its own layout uses THAT instead (config.layout), so this is only the starting room.
function tintLayout(base, floorHue) {
  if (floorHue == null || !base || !Array.isArray(base.tileColors)) return base;
  return { ...base, tileColors: base.tileColors.map((c) => (c ? { ...c, h: floorHue } : c)) };
}

// Resolve which office a tenant renders, by priority:
//   1) config.layout      — the client edited this room in the native editor (saved per tenant)
//   2) tpl.layout          — a full multi-room floor plan (its own walls/floor)
//   3) tpl.furniture        — a single-room arrangement composed on the default shell
//   4) tinted default       — the shipped room, recolored to the tenant theme
function resolveLayout(config) {
  if (config.layout) return config.layout;
  const tpl = ROOM_TEMPLATES[config.roomTemplate];
  let base = ASSETS.layout;
  if (tpl && tpl.layout) {
    base = tpl.layout; // full floor plan (multi-room) ships its own tiles + walls
  } else if (tpl && tpl.furniture) {
    base = { ...ASSETS.layout, furniture: tpl.furniture };
    if (tpl.open) base = openInterior(base); // drop the inner divider → ONE open room
  }
  return tintLayout(base, config.floorHue);
}

// The shipped shell has an internal divider wall (col 10, rows 11–13 & 18–20) that makes every
// room read as "two rooms". For open templates, convert those 6 wall cells into floor — copying
// the adjacent floor cell (col 9) so the tile pattern + color stay seamless. The wall auto-tiler
// re-derives the perimeter from adjacency, so no floating wall pieces are left behind.
function openInterior(layout) {
  const cols = layout.cols;
  const tiles = layout.tiles.slice();
  const tileColors = layout.tileColors ? layout.tileColors.slice() : null;
  for (const r of [11, 12, 13, 18, 19, 20]) {
    const idx = r * cols + 10, adj = r * cols + 9;
    tiles[idx] = tiles[adj];
    if (tileColors) tileColors[idx] = tileColors[adj];
  }
  return { ...layout, tiles, ...(tileColors ? { tileColors } : {}) };
}

// ── message injection (window 'message' → PostMessageTransport) ──────────────
function dispatch(data) { window.dispatchEvent(new MessageEvent('message', { data })); }

// ── activity loop (per-bot scripted "work") ──────────────────────────────────
const WRITE_TOOLS = ['Write', 'Edit', 'Bash'];
const READ_TOOLS = ['Read', 'Grep', 'Glob'];
const rand = (a, b) => a + Math.random() * (b - a);
const pick = (arr) => arr[(Math.random() * arr.length) | 0];

let paused = false;
let seq = 1;
let ASSETS = null;
let BASE_CHARS = null;   // the 6 raw decoded char templates (no uniform)
let CONFIG = null;       // current tenant config
let liveBots = [];       // [{id, name, role, look, lead, tasks}]
let started = false;

function tick(a) {
  if (paused) { setTimeout(() => tick(a), 600); return; }
  if (!liveBots.find((b) => b.id === a.id)) return; // bot removed → stop its loop
  const toolId = 't' + seq++;
  const write = Math.random() < 0.6;
  const toolName = pick(write ? WRITE_TOOLS : READ_TOOLS);
  const status = pick(a.tasks && a.tasks.length ? a.tasks : ['trabalhando']);
  dispatch({ type: 'agentStatus', id: a.id, status: 'active' });
  dispatch({ type: 'agentToolStart', id: a.id, toolId, status, toolName });
  setTimeout(() => {
    dispatch({ type: 'agentToolDone', id: a.id, toolId });
    const r = Math.random();
    if (!a.lead && r < 0.14) {
      dispatch({ type: 'agentStatus', id: a.id, status: 'waiting' });
      setTimeout(() => tick(a), rand(3200, 5200));
    } else if (!a.lead && r < 0.45) {
      dispatch({ type: 'agentToolsClear', id: a.id });
      setTimeout(() => tick(a), rand(2600, 5200));
    } else {
      setTimeout(() => tick(a), rand(900, 2400));
    }
  }, rand(2400, 5200));
}

// ── render a tenant config into the office ───────────────────────────────────
function injectTenant(config) {
  CONFIG = config;
  liveBots = config.bots.map((b, i) => ({ ...b, slot: i }));

  // 1) per-bot character templates: base look + uniform baked onto the shirt.
  //    palette index = slot, hueShift = 0 (uniform already baked; no whole-sprite rotation).
  const chars = liveBots.map((b) =>
    withUniform(BASE_CHARS[(b.look || 0) % BASE_CHARS.length], b.uniform || config.uniform),
  );
  dispatch({ type: 'characterSpritesLoaded', characters: chars });
  dispatch({ type: 'floorTilesLoaded', sprites: ASSETS.floorSprites });
  dispatch({ type: 'wallTilesLoaded', sets: ASSETS.wallSets });
  dispatch({ type: 'furnitureAssetsLoaded', catalog: ASSETS.furnitureCatalog, sprites: ASSETS.furnitureSprites });
  dispatch({
    type: 'settingsLoaded', soundEnabled: false, alwaysShowLabels: true, hooksInfoShown: true,
    extensionVersion: '1.3.0', lastSeenVersion: '1.3',
  });

  // 2) agents BEFORE layout — buffered, then seated when layoutLoaded builds the seats.
  const agentMeta = {}, folderNames = {};
  liveBots.forEach((b) => { agentMeta[b.id] = { palette: b.slot, hueShift: 0 }; folderNames[b.id] = b.role; });
  dispatch({ type: 'existingAgents', agents: liveBots.map((b) => b.id), agentMeta, folderNames });

  // 3) the office layout: client edit › room template › tinted default (see resolveLayout)
  const layout = resolveLayout(config);
  dispatch({ type: 'layoutLoaded', layout });
  // tell the sign + zoom the real dimensions (templates can be bigger than the default 21×22)
  signCols = layout.cols; signRows = layout.rows; signTopRow = topRowOf(layout);

  // 4) names (top label line)
  liveBots.forEach((b) => dispatch({ type: 'agentTeamInfo', id: b.id, agentName: b.name }));

  // sign reads the company name + accent from config
  signCompany = config.company || '';
  signColor = config.signColor || '#ffd23f';

  const boot = document.getElementById('boot');
  if (boot) { boot.classList.add('hide'); setTimeout(() => boot.remove(), 700); }

  // fit the office to the frame — works for any layout size (zooms in for the small default,
  // out for a big multi-room floor) by clicking the app's zoom buttons toward a computed target.
  setTimeout(() => fitZoom(0), 1100);

  // 5) bring it to life (staggered)
  if (!started) {
    started = true;
    setTimeout(() => {
      liveBots.forEach((b) => setTimeout(() => tick(b), rand(0, b.lead ? 600 : 3200)));
    }, 1000);
  } else {
    liveBots.forEach((b) => setTimeout(() => tick(b), rand(0, 1800)));
  }

  postToParent({ type: 'pa-rendered', tenant: config.id, bots: liveBots.length });
}

// ── live updates (no reload) ─────────────────────────────────────────────────
function applyLiveUniform(uniform) {
  if (!CONFIG) return;
  CONFIG.uniform = uniform;
  const chars = liveBots.map((b) => withUniform(BASE_CHARS[(b.look || 0) % BASE_CHARS.length], b.uniform || uniform));
  // re-inject templates: the webview's setCharacterTemplates() clears the sprite cache,
  // so every seated bot re-decodes its sprite next frame and picks up the new uniform live.
  dispatch({ type: 'characterSpritesLoaded', characters: chars });
}
function applyLiveName(id, name) {
  const b = liveBots.find((x) => x.id === id); if (b) b.name = name;
  dispatch({ type: 'agentTeamInfo', id, agentName: name });
}

// ── parent ⇄ frame bridge ────────────────────────────────────────────────────
function postToParent(msg) { try { window.parent.postMessage(msg, '*'); } catch (_e) { /* sandboxed */ } }

// Outgoing messages the REAL webview emits (via our mocked acquireVsCodeApi). The native layout
// editor auto-emits `saveLayout` on every edit — capture it, keep it in the frame session, and
// hand it to the console to persist per tenant. Without this, client environment edits vanish.
function handleOutgoing(msg) {
  if (!msg || !msg.type) return;
  if (msg.type === 'saveLayout' && msg.layout) {
    if (CONFIG) CONFIG.layout = msg.layout;
    postToParent({ type: 'pa-layout-saved', tenant: CONFIG ? CONFIG.id : null, layout: msg.layout });
  }
  // saveAgentSeats / exportLayout / importLayout: not needed here — seats re-derive from chairs.
}
window.__pixelHostMessage = handleOutgoing;
(window.__pixelOutbox || []).forEach(handleOutgoing); // drain anything buffered before we attached
window.__pixelOutbox = [];
window.addEventListener('message', (e) => {
  const m = e.data;
  if (!m || typeof m !== 'object') return;
  switch (m.type) {
    case 'pa-config': // full (re)render for a tenant
      if (ASSETS) injectTenant(m.config);
      else PENDING_CONFIG = m.config;
      break;
    case 'pa-uniform': applyLiveUniform(m.uniform); break;        // {hue,sat} or null (off)
    case 'pa-rename': applyLiveName(m.id, m.name); break;          // {id, name}
    case 'pa-sign': signCompany = m.company; if (m.color) signColor = m.color; break; // {company, color}
    case 'pa-pause': paused = !!m.paused; break;
    default: break;
  }
});

let PENDING_CONFIG = null;

async function main() {
  ASSETS = await loadAllAssets();
  BASE_CHARS = ASSETS.characters; // raw 6 templates, recolored per-bot on inject
  console.log('[wl] assets decoded — waiting for webviewReady…');
  await window.__pixelReady;       // webview booted + listening
  postToParent({ type: 'pa-frame-ready' }); // ask the console for our tenant config
  if (PENDING_CONFIG) { injectTenant(PENDING_CONFIG); PENDING_CONFIG = null; }
  console.log('[wl] frame ready');
}

window.addEventListener('keydown', (e) => {
  if (e.key === 'p' || e.key === 'P') { paused = !paused; }
});

main().catch((err) => {
  console.error('[wl] fatal', err);
  const boot = document.getElementById('boot');
  if (boot) { const d = boot.querySelector('div:last-child'); if (d) d.textContent = 'Erro ao montar: ' + err.message; }
});

// ── zoom tracking (mirror the app's "{N}x" indicator into label + sign scale) ─
let currentZoom = Math.round(2 * (window.devicePixelRatio || 1));
function setZoom(z) {
  if (!z || z === currentZoom) return;
  currentZoom = z;
  document.documentElement.style.setProperty('--label-zoom', String(z));
}
document.documentElement.style.setProperty('--label-zoom', String(currentZoom));
setInterval(() => {
  for (const el of document.querySelectorAll('.pixel-panel')) {
    const mt = /^(\d+)x$/.exec((el.textContent || '').trim());
    if (mt) { setZoom(parseInt(mt[1], 10)); break; }
  }
}, 150);

// ── company wall sign (parametrized — reads signCompany / signColor / layout dims) ──
const SIGN_TILE = 16;
let signCols = 21, signRows = 22, signTopRow = 10; // updated per layout (templates can be bigger)
let signCompany = '';
let signColor = '#ffd23f';
// first row that has any wall/floor tile (the top wall) — anchors the sign above it
function topRowOf(layout) {
  for (let r = 0; r < layout.rows; r++) {
    for (let c = 0; c < layout.cols; c++) { const v = layout.tiles[r * layout.cols + c]; if (v !== 255) return r; }
  }
  return 10;
}
// Fit the office to the frame by clicking the app's zoom buttons toward a target zoom that
// keeps the whole map on screen. Iterates (one click per tick) since each click re-renders.
function fitZoom(tries) {
  const app = document.querySelector('#root canvas');
  if ((!app || !app.width) && tries < 24) { setTimeout(() => fitZoom(tries + 1), 250); return; }
  if (!app || !app.width) return;
  const target = Math.max(1, Math.min(10, Math.floor(Math.min(
    app.width / (signCols * SIGN_TILE), app.height / (signRows * SIGN_TILE),
  ))));
  if (currentZoom === target || tries > 28) return;
  const dir = target > currentZoom ? 'in' : 'out';
  const btn = document.querySelector(`button[title^="Zoom ${dir}"]`);
  if (btn) btn.click();
  setTimeout(() => fitZoom(tries + 1), 200); // > the 150ms indicator poll, so currentZoom updates
}
const sign = document.createElement('canvas');
sign.style.cssText = 'position:fixed;inset:0;z-index:7;pointer-events:none;';
document.body.appendChild(sign);
const sctx = sign.getContext('2d');
function hexToRgbTriplet(hex) {
  const h = (hex || '#ffd23f').replace('#', '');
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}
function drawSign() {
  requestAnimationFrame(drawSign);
  const app = document.querySelector('#root canvas');
  if (!app || !app.width) return;
  const dpr = window.devicePixelRatio || 1;
  const w = window.innerWidth, h = window.innerHeight;
  if (sign.width !== Math.round(w * dpr)) {
    sign.width = Math.round(w * dpr); sign.height = Math.round(h * dpr);
    sign.style.width = w + 'px'; sign.style.height = h + 'px';
  }
  sctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  sctx.clearRect(0, 0, w, h);
  if (!signCompany) return;

  const z = currentZoom;
  const r = app.getBoundingClientRect();
  const mapWdev = signCols * SIGN_TILE * z, mapHdev = signRows * SIGN_TILE * z;
  const offX = (app.width - mapWdev) / 2;
  const offY = (app.height - mapHdev) / 2;
  const worldX = (signCols * SIGN_TILE) / 2;
  const worldY = (signTopRow - 1.5) * SIGN_TILE; // just above the top wall, whatever row it's on
  const cx = r.left + (offX + worldX * z) / dpr;
  const cy = r.top + (offY + worldY * z) / dpr;
  const text = signCompany.toUpperCase();
  const [sr, sg, sb] = hexToRgbTriplet(signColor);

  const font = Math.max(13, (mapWdev / dpr) * 0.125);
  sctx.font = `700 ${font}px "FS Pixel Sans", ui-monospace, monospace`;
  sctx.textAlign = 'center';
  sctx.textBaseline = 'middle';
  sctx.lineJoin = 'round';
  try { sctx.letterSpacing = `${font * 0.12}px`; } catch (_e) { /* older browsers */ }
  sctx.lineWidth = Math.max(2, font * 0.16);
  sctx.strokeStyle = 'rgba(20,14,2,.92)';
  sctx.shadowColor = `rgba(${sr},${sg},${sb},.9)`;
  sctx.shadowBlur = font * 0.55;
  sctx.strokeText(text, cx, cy);
  sctx.shadowBlur = font * 0.35;
  sctx.fillStyle = signColor;
  sctx.fillText(text, cx, cy);
  sctx.shadowBlur = 0;
}
requestAnimationFrame(drawSign);
