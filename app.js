// Flat 202 headset viewer: WebXR passthrough and VR in the Quest Browser.
// - Passthrough: two-corner alignment saved as a persistent anchor, fine-tune with the sticks.
// - Getting around: a Go to page with a map you can tap, every viewpoint by room, thumbstick teleport, a tabletop dollhouse.
// - Finishes and layout options switch live (floor tiles, wall paint, bathroom tiles, grout, lamps, sofa, kitchen, island panel,
//   bedroom storage), plus Evening with the electrical plan's light points lit.
// - Movable furniture (writes Studio layout codes), a tape measure and labelled electrical points.
// Plan coordinates: metres, X east, Y north, origin = inside NW corner of the bathroom. three.js: (X, height, -Y).
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const $ = (id) => document.getElementById(id);
const store = {
  get(k, d) { try { const v = localStorage.getItem('f202xr.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem('f202xr.' + k, JSON.stringify(v)); } catch (e) { /* storage unavailable */ } },
};
const UP = new THREE.Vector3(0, 1, 0);
const r3 = (v) => Math.round(v * 1000) / 1000;
const heading = (x, z) => Math.atan2(x, z);
const P2T = (X, Y, Z = 0) => new THREE.Vector3(X, Z, -Y);
const V = () => new THREE.Vector3();

// inside wall corners you can touch, from the 24 Oct 2026 tape measurements (plans/electrical.py)
const CORNERS = [
  { name: 'Front-door corner', hint: 'kitchen wall meets the stair-side wall, beside the front door', X: 6.81, Y: 0.0 },
  { name: 'Living-room far corner', hint: 'TV wall meets the stair-side wall', X: 6.81, Y: -8.47 },
  { name: 'Kitchen corner', hint: 'hob wall meets the kitchen wall (touch above the counter)', X: 3.86, Y: 0.0 },
  { name: 'Bedroom corner by the bathroom', hint: 'window wall meets the bathroom wall', X: 0.0, Y: -1.40 },
  { name: 'Bedroom corner by the balcony', hint: 'window wall meets the balcony-side wall', X: 0.0, Y: -5.45 },
];
// rooms on the menu map: outline [x0, x1, y0, y1], label position
const ROOMS = [
  { key: 'kitchen', name: 'Kitchen', box: [3.86, 6.81, 0, -2.68], at: [5.33, -1.2] },
  { key: 'dining', name: 'Dining', box: [3.86, 6.81, -2.68, -5.45], at: [5.33, -4.1] },
  { key: 'living', name: 'Living', box: [3.86, 6.81, -5.45, -8.47], at: [5.33, -7.0] },
  { key: 'bedroom', name: 'Bedroom', box: [0, 3.52, -1.40, -5.45], at: [1.7, -3.4] },
  { key: 'bath', name: 'Bathroom', box: [0, 3.40, 0, -1.28], at: [1.7, -0.64] },
  { key: 'balcony', name: 'Balcony', box: [2.07, 3.57, -5.68, -8.68], at: [2.82, -7.3] },
];
const WALLN = { occlude: 'Hidden', ghost: 'Ghost', solid: 'Solid', off: 'Off' };
const ELECN = { off: 'Off', points: 'Points', labels: 'Labels' };
const TITLE = { screen: 'Island panel (two counters)', sofaMode: 'Sofa or bed', sofaCol: 'Sofa colour' };
const FIN_KEYS = ['floor', 'wall', 'bathTile', 'grout', 'lamp', 'sofaCol'], LAY_KEYS = ['kitchen', 'screen', 'bedStore', 'sofaMode'];

const S = Object.assign({ walls: 'occlude', floor: true, builtins: true, furniture: true, elec: 'off', see: 1, ca: 0, cb: 1, light: 'day', tab: 'go', room: 'kitchen' }, store.get('settings', {}));
const saveS = () => store.set('settings', S);
let OPT = {};   // option key -> value (floor: 'blue', kitchen: 'galley', ...)

// ------------------------------------------------------------------ renderer, scene
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.xr.enabled = true;
renderer.xr.setReferenceSpaceType('local-floor');
renderer.localClippingEnabled = true;
$('stage').appendChild(renderer.domElement);

const scene = new THREE.Scene();
const PREVIEW_BG = new THREE.Color('#1d2621'), VR_BG = new THREE.Color('#cfe0e6'), NIGHT_BG = new THREE.Color('#141b2c');
scene.background = PREVIEW_BG;
const camera = new THREE.PerspectiveCamera(55, innerWidth / innerHeight, 0.03, 300);
camera.position.set(9.5, 13, 11);
scene.add(camera);
const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(3.4, 0.6, 4.3);
controls.update();
addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); });

const hemi = new THREE.HemisphereLight('#fff8ee', '#8c8174', 1.7); scene.add(hemi);
const sun = new THREE.DirectionalLight('#fff1dc', 1.6); sun.position.set(-4, 9, 6); scene.add(sun);

const world = new THREE.Group();   // the flat; alignment, teleport and the dollhouse move and scale this
scene.add(world);

// ------------------------------------------------------------------ canvas helpers
function labelSprite(draw, w = 512, h = 160, scale = 0.24, depthTest = true) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest, toneMapped: false }));
  s.scale.set(scale, scale * h / w, 1);
  s.userData.draw = (...a) => { const g = c.getContext('2d'); g.clearRect(0, 0, w, h); draw(g, w, h, ...a); tex.needsUpdate = true; };
  return s;
}
function pill(g, x, y, w, h, r, fill) { g.fillStyle = fill; g.beginPath(); g.roundRect(x, y, w, h, r); g.fill(); }
function fitText(g, t, maxW) { if (g.measureText(t).width <= maxW) return t; while (t.length > 1 && g.measureText(t + '…').width > maxW) t = t.slice(0, -1); return t + '…'; }
function wrap(g, text, x, y, maxW, lh) {
  for (const para of String(text).split('\n')) {
    let line = '';
    for (const w of para.split(' ')) { const t = line ? line + ' ' + w : w; if (g.measureText(t).width > maxW && line) { g.fillText(line, x, y); y += lh; line = w; } else line = t; }
    g.fillText(line, x, y); y += lh;
  }
  return y;
}

// ------------------------------------------------------------------ model
const layers = { structure: [], ceiling: [], floor: [], builtins: [], furniture: [], elec: [] };
const pieces = [], home = new Map(), flagged = [], MAT = new Map();
let ORIG_LAYOUT = {}, house = null, outside = null, XRD = { options: [], finishes: {}, planLights: [], lamps: [] };
const labels = new THREE.Group(); labels.name = 'Electrical labels'; world.add(labels);
const ELEC_COL = { sb: '#2f5d8a', board: '#a8262c', ceil: '#c48414', other: '#347848' };

const nm = (o) => o.name.replace(/_/g, ' ');   // GLTFLoader turns spaces in names into underscores
function topGroup(o) { let p = o; while (p.parent && nm(p.parent) !== 'Flat 202') p = p.parent; return p; }
function pieceOf(o) { for (let p = o; p; p = p.parent) if (p.userData && p.userData.piece) return p; return null; }
const isFlagged = (u) => u.ok || u.kit || u.opt || u.elec || u.noElec;
function optVis(o) {   // the Studio page's rules for what each option shows
  const u = o.userData, elecOn = S.elec !== 'off';
  if (u.opt === 'screen' && OPT.screen === 'off') return false;
  if (u.ok && OPT[u.ok] !== u.ov) return false;
  if (u.kit && u.kit !== OPT.kitchen) return false;
  if (u.elec && !elecOn) return false;
  if (u.noElec && elecOn) return false;
  return true;
}

async function loadModel() {
  const meta = await fetch('model/meta.json', { cache: 'no-cache' }).then((r) => r.json()).catch(() => ({ v: '0' }));
  try { const m = /F202:([A-Za-z0-9+/=]+)/.exec(meta.layout || ''); if (m) ORIG_LAYOUT = JSON.parse(atob(m[1])); } catch (e) { ORIG_LAYOUT = {}; }
  XRD = await fetch('model/xr.json?v=' + meta.v).then((r) => r.json()).catch(() => XRD);
  const defs = Object.fromEntries(XRD.options.map((o) => [o.key, o.now])), defKey = JSON.stringify(defs);
  if (store.get('optsBase', '') !== defKey) { store.set('opts', {}); store.set('optsBase', defKey); }   // the design's defaults changed: start from them again
  OPT = Object.assign(defs, store.get('opts', {}));
  const gltf = await new GLTFLoader().loadAsync('model/house.glb?v=' + meta.v, (e) => {
    if (e.lengthComputable) { const p = Math.round(100 * e.loaded / e.total); $('pct').textContent = p + '%'; $('barFill').style.width = p + '%'; }
  });
  house = gltf.scene;
  world.add(house);
  house.traverse((o) => {
    if (o.userData.elec && (/AC (indoor|outdoor) unit/.test(nm(o)) || nm(o) === 'Electrical points')) delete o.userData.elec;   // its points switch one by one (layers.elec); the ACs stay   // the ACs are part of the design, not just points: always shown
    if (o.userData.ceil) ceilHung.push(o);   // fans and ceiling lights: hidden when you look down from above
    if (o.userData.piece && !pieces.includes(o)) { pieces.push(o); home.set(o, { p: o.position.clone(), r: o.rotation.y }); }
    if (isFlagged(o.userData)) flagged.push(o);
    if (!o.isMesh) return;
    const mat = o.material.clone();
    if (mat.transmission > 0) { mat.transmission = 0; mat.transparent = true; mat.opacity = Math.min(mat.opacity, 0.35); }   // glass: no extra render pass on the headset
    o.material = mat;
    if (mat.userData.mk) { if (!MAT.has(mat.userData.mk)) MAT.set(mat.userData.mk, []); MAT.get(mat.userData.mk).push(mat); }
    o.userData.base = { t: mat.transparent, o: mat.opacity, dw: mat.depthWrite };
    const top = nm(topGroup(o));
    let renovated = false; for (let p = o; p && p !== house; p = p.parent) if (/renovated/i.test(p.name)) renovated = true;
    let pt = o; while (pt.parent && pt.parent !== house && nm(pt.parent) !== 'Electrical points') pt = pt.parent;
    if (top === 'Electrical points' && /AC (indoor|outdoor) unit/.test(nm(pt))) layers.builtins.push(o);   // the ACs are part of the design: they stay when Electrical is off
    else if (top === 'Electrical points') layers.elec.push(o);
    else if (top === 'Floors') layers.floor.push(o);
    else if (top === 'Architecture' && !renovated) (/Ceiling.slab/.test(o.name) ? layers.ceiling : layers.structure).push(o);
    else if (pieceOf(o)) layers.furniture.push(o);
    else layers.builtins.push(o);
  });
  const moved = store.get('layout', {});
  for (const p of pieces) { const a = moved[p.userData.piece]; if (a) { p.position.x = a[0]; p.position.z = a[1]; p.rotation.y = a[2]; } }
  const pts = await fetch('model/elec.json?v=' + meta.v).then((r) => r.json()).catch(() => []);
  for (const e of pts) {
    const kind = e.id.startsWith('SB') ? 'sb' : (e.id === 'DB' || e.id === 'INV') ? 'board' : e.ceil ? 'ceil' : 'other';
    const s = labelSprite((g, w, h) => {
      pill(g, 0, 0, w, h, 26, 'rgba(18,24,21,0.88)'); pill(g, 0, 0, 16, h, 8, ELEC_COL[kind]);
      g.fillStyle = '#fff'; g.font = 'bold 64px system-ui, sans-serif'; g.fillText(e.id, 34, 70);
      const idw = g.measureText(e.id).width; g.font = '40px system-ui, sans-serif'; g.fillStyle = '#ffd9a8';
      g.fillText(e.ceil ? 'ceiling' : e.Z.toFixed(2) + ' m', 34 + idw + 22, 68);
      g.fillStyle = '#e6ece8'; g.font = '36px system-ui, sans-serif'; g.fillText(fitText(g, e.name, w - 50), 34, 128);
    });
    s.userData.draw(); s.userData.kit = e.kit || null;
    const pos = P2T(e.X, e.Y, e.Z);
    if (e.ceil) pos.y -= 0.14; else if ('nx' in e) pos.add(new THREE.Vector3(e.nx, 0, -e.ny).multiplyScalar(0.07)).add(new THREE.Vector3(0, 0.09, 0));
    s.position.copy(pos);
    labels.add(s);
  }
  buildLights();
  for (const k of FIN_KEYS) if (OPT[k]) await applyFinish(k, OPT[k]);
  applyLayers();
  window.__xrTest && (window.__xrTest.layers = Object.fromEntries(Object.entries(layers).map(([k, v]) => [k, v.length])));
  return meta;
}

// ------------------------------------------------------------------ finishes (material looks exported per option value)
const imgCache = new Map();
function loadImg(name) {
  if (!imgCache.has(name)) imgCache.set(name, new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = 'model/' + name + '?v=' + META.v; }));
  return imgCache.get(name);
}
async function applyFinish(key, v) {
  const look = XRD.finishes[key] && XRD.finishes[key][v]; if (!look) return;
  for (const [mk, L] of Object.entries(look)) {
    const img = L.img ? await loadImg(L.img).catch(() => null) : null;
    const done = new Set();
    for (const m of MAT.get(mk) || []) {
      if (L.c && m.color) m.color.set('#' + L.c);
      if (L.r != null && 'roughness' in m) m.roughness = L.r;
      if (m.map && !done.has(m.map)) {
        done.add(m.map);
        if (img) { m.map.image = img; m.map.flipY = true; m.map.needsUpdate = true; }   // the page's canvas, the right way up
        if (L.rep) m.map.repeat.set(L.rep[0], L.rep[1]);
      }
    }
  }
}
function setOpt(key, v) {
  OPT[key] = v; store.set('opts', OPT);
  if (FIN_KEYS.includes(key)) applyFinish(key, v);
  applyLayers();
}

// ------------------------------------------------------------------ Evening: the electrical plan's light points (sheet E-01) as lights
const lightsG = new THREE.Group(); lightsG.name = 'Plan lights'; world.add(lightsG);
function buildLights() {
  for (const L of XRD.planLights.concat(XRD.lamps.map((l) => ({ ...l, kit: null })))) {
    const p = P2T(L.pos[0], L.pos[1], L.pos[2]);
    let light;
    if (L.type === 'SpotLight') { light = new THREE.SpotLight(L.color, L.intensity, 0, L.angle || 1, L.penumbra ?? 0.8, 2); const t = new THREE.Object3D(); t.position.copy(L.target ? P2T(L.target[0], L.target[1], L.target[2]) : p.clone().setY(0)); lightsG.add(t); light.target = t; }
    else light = new THREE.PointLight(L.color, L.intensity, 0, 2);
    light.position.copy(p); light.userData.kit = L.kit; lightsG.add(light);
  }
  lightsG.visible = false;
}

function setMat(o, opacityMul, forceTransparent) {
  const m = o.material, b = o.userData.base;
  m.colorWrite = true; o.renderOrder = 0;
  m.opacity = b.o * opacityMul; m.transparent = b.t || forceTransparent || opacityMul < 1;
  m.depthWrite = opacityMul < 1 ? false : b.dw; m.needsUpdate = true;
}
let isAR = false, inXR = false, doll = null;
const ceilHung = [];
const CUT = new THREE.Plane(new THREE.Vector3(0, -1, 0), 1.2);
const SV = { on: true, yaw: 0, pitch: -0.08, fov: 72, pos: new THREE.Vector3(5.6, 1.55, 1.0), glide: null, keys: new Set() };   // the walk view on a computer or phone
function applyLayers() {
  const walls = doll ? (S.walls === 'off' ? 'off' : 'solid') : !inXR ? 'solid' : (!isAR && S.walls === 'occlude') ? 'solid' : S.walls;
  for (const o of flagged) o.visible = optVis(o);
  for (const o of layers.structure) {
    o.visible = walls !== 'off';
    if (walls === 'occlude') { o.material.colorWrite = false; o.material.depthWrite = true; o.material.transparent = false; o.renderOrder = -1; o.material.needsUpdate = true; }
    else setMat(o, walls === 'ghost' ? 0.22 : 1, walls === 'ghost');
  }
  const walk2d = !inXR && SV.on;
  for (const o of layers.ceiling) o.visible = (inXR && !isAR && !doll && walls === 'solid') || walk2d;
  const vis = (o, on) => { o.visible = on && (!isFlagged(o.userData) || optVis(o)); };
  for (const o of layers.floor) { vis(o, S.floor); setMat(o, S.see, false); }
  for (const o of layers.builtins) { vis(o, S.builtins); setMat(o, S.see, false); }
  for (const o of layers.furniture) { vis(o, S.furniture); setMat(o, S.see, false); }
  for (const o of layers.elec) vis(o, S.elec !== 'off');
  for (const o of ceilHung) o.visible = inXR || SV.on;
  const cut = !inXR && SV.orbit;   // Orbit: walls cut at 1.2 m, like an architect's cutaway, so you see into every room as it turns
  for (const o of layers.structure) if (o.material && (!!o.material.clippingPlanes?.length) !== cut) { o.material.clippingPlanes = cut ? [CUT] : []; o.material.needsUpdate = true; }   // from above (Orbit, Dollhouse) they only get in the way
  labels.visible = S.elec === 'labels';
  for (const s of labels.children) s.visible = !s.userData.kit || s.userData.kit === OPT.kitchen;
  const eve = S.light === 'evening';
  lightsG.visible = eve; for (const l of lightsG.children) if (l.isLight) l.visible = !l.userData.kit || l.userData.kit === OPT.kitchen;
  hemi.intensity = eve ? 0.32 : 1.7; sun.intensity = eve ? 0 : 1.6;
  if (outside) outside.visible = (inXR && !isAR && !doll) || walk2d;
  scene.background = inXR ? (isAR ? null : eve ? NIGHT_BG : VR_BG) : walk2d ? (eve ? NIGHT_BG : VR_BG) : PREVIEW_BG;
  if (!inXR) syncFinSheet();
  saveS();
}

// ------------------------------------------------------------------ layout codes
function saveLayout() {
  const o = {};
  for (const p of pieces) { const h = home.get(p); if (Math.abs(p.position.x - h.p.x) > 1e-3 || Math.abs(p.position.z - h.p.z) > 1e-3 || Math.abs(p.rotation.y - h.r) > 1e-3) o[p.userData.piece] = [r3(p.position.x), r3(p.position.z), r3(p.rotation.y)]; }
  store.set('layout', o);
  showLayoutCode();
}
function layoutCode() {
  const o = { ...ORIG_LAYOUT };
  for (const p of pieces) o[p.userData.piece] = [r3(p.position.x), r3(p.position.z), r3(p.rotation.y), r3(p.position.y), 0];
  return 'F202:' + btoa(JSON.stringify(o));
}
function showLayoutCode() {
  const moved = Object.keys(store.get('layout', {})).length > 0;
  $('layoutCard').hidden = !moved;
  if (moved) $('code').value = layoutCode();
}
$('copy').addEventListener('click', async () => { try { await navigator.clipboard.writeText($('code').value); $('copy').textContent = 'Copied'; } catch (e) { $('code').select(); } });

// ------------------------------------------------------------------ the in-headset menu
const PW = 960, PH = 1400, PANEL_W = 0.62;
const pc = document.createElement('canvas'); pc.width = PW; pc.height = PH;
const pg = pc.getContext('2d');
const panelTex = new THREE.CanvasTexture(pc); panelTex.colorSpace = THREE.SRGBColorSpace;
const panel = new THREE.Mesh(new THREE.PlaneGeometry(PANEL_W, PANEL_W * PH / PW), new THREE.MeshBasicMaterial({ map: panelTex, transparent: true, depthTest: false, toneMapped: false }));
panel.renderOrder = 1000; panel.visible = false; panel.name = 'Menu';
scene.add(panel);
let page = 'main', btns = [], hover = null, mode = 'menu', status = '', aligned = false, pinned = true, mapBox = null;
const C = { bg: 'rgba(27,35,31,0.95)', ink: '#f4efe6', muted: '#b9c2bb', btn: '#33423a', on: '#3f6b47', hot: '#e08a4a', soft: '#ffd9b8' };
const TABS = () => [['go', isAR ? 'Place' : 'Go to'], ['look', 'Finishes'], ['layout', 'Layout'], ['show', 'Show'], ['tools', 'Tools']];

function viewsIn(room) { return Object.entries(views).filter(([, v]) => v.room === room); }
function roomAt(X, Y) { return ROOMS.find((r) => X >= r.box[0] && X <= r.box[1] && Y <= r.box[2] && Y >= r.box[3]); }
function headPlan() { const h = renderer.xr.getCamera().getWorldPosition(V()); const l = world.worldToLocal(h); return { X: l.x, Y: -l.z }; }

function drawMap(g, x, y, w, h) {
  const s = Math.min(w / 7.0, h / 8.9), ox = x + (w - 6.81 * s) / 2, oy = y + 0.08 * s;
  const px = (X) => ox + X * s, py = (Y) => oy - Y * s;
  mapBox = { x, y, w, h, ox, oy, s };
  pill(g, x, y, w, h, 18, 'rgba(255,255,255,0.04)');
  for (const r of ROOMS) {
    const [x0, x1, y0, y1] = r.box, sel = r.key === S.room;
    g.fillStyle = sel ? 'rgba(224,138,74,0.20)' : 'rgba(255,255,255,0.05)'; g.fillRect(px(x0), py(y0), (x1 - x0) * s, (y0 - y1) * s);
    g.strokeStyle = sel ? C.hot : '#6f8277'; g.lineWidth = 3; g.strokeRect(px(x0), py(y0), (x1 - x0) * s, (y0 - y1) * s);
    g.fillStyle = sel ? C.soft : C.muted; g.font = 'bold 24px system-ui, sans-serif'; g.textAlign = 'center'; g.fillText(r.name, px(r.at[0]), py(r.at[1]) - 2); g.textAlign = 'left';
  }
  if (page === 'align' || page === 'aligned') {
    CORNERS.forEach((c, i) => {
      const sel = i === S.ca ? 'A' : i === S.cb ? 'B' : '';
      g.fillStyle = sel ? C.hot : '#9fb0a6'; g.beginPath(); g.arc(px(c.X), py(c.Y), sel ? 15 : 9, 0, Math.PI * 2); g.fill();
      if (sel) { g.fillStyle = '#fff'; g.font = 'bold 30px system-ui, sans-serif'; g.fillText(sel, px(c.X) + (c.X > 3 ? -42 : 20), py(c.Y) + (c.Y > -1 ? 34 : -10)); }
    });
    return;
  }
  for (const [k, v] of Object.entries(views)) {   // every viewpoint: a dot with a tick towards where it looks
    const X = v.pos[0], Y = v.pos[1], a = Math.atan2(v.look[1] - Y, v.look[0] - X), sel = v.room === S.room;
    g.strokeStyle = sel ? C.hot : '#9fb0a6'; g.lineWidth = 4; g.beginPath(); g.moveTo(px(X), py(Y)); g.lineTo(px(X) + Math.cos(a) * 22, py(Y) - Math.sin(a) * 22); g.stroke();
    g.fillStyle = sel ? C.hot : '#9fb0a6'; g.beginPath(); g.arc(px(X), py(Y), sel ? 9 : 6, 0, Math.PI * 2); g.fill();
    btns.push({ id: 'view:' + k, x: px(X) - 22, y: py(Y) - 22, w: 44, h: 44, dot: true });
  }
  if (inXR && !doll) {   // you are here
    const hp = headPlan(), d = renderer.xr.getCamera().getWorldDirection(V()); const ld = d.clone().applyQuaternion(world.quaternion.clone().invert());
    const a = Math.atan2(-ld.z, ld.x);
    if (hp.X > -1 && hp.X < 8 && hp.Y < 1 && hp.Y > -10) {
      g.save(); g.translate(px(hp.X), py(hp.Y)); g.rotate(-a); g.fillStyle = '#7fd1ff';
      g.beginPath(); g.moveTo(18, 0); g.lineTo(-10, 11); g.lineTo(-4, 0); g.lineTo(-10, -11); g.closePath(); g.fill(); g.restore();
    }
  }
  btns.push({ id: 'map', x, y, w, h, map: true });   // tapping anywhere else on the map takes you there
}

function chipRow(g, list, x, y, maxW) {   // option values as chips that wrap onto more lines
  const ch = 64, gap = 12; let cx = x, cy = y;
  g.font = 'bold 28px system-ui, sans-serif';
  for (const b of list) {
    const tw = g.measureText(b.label).width, w = Math.min(maxW, tw + (b.sw ? 90 : 44));
    if (cx + w > x + maxW && cx > x) { cx = x; cy += ch + gap; }
    btns.push({ ...b, x: cx, y: cy, w, h: ch, chip: true });
    cx += w + gap;
  }
  return cy + ch;
}
function gridBtns(list, x, y, cols = 2, bh = 80) {
  const cw = (PW - 2 * x - (cols - 1) * 18) / cols;
  list.forEach((b, i) => btns.push({ ...b, x: x + (i % cols) * (cw + 18), y: y + Math.floor(i / cols) * (bh + 14), w: cw, h: bh }));
  return y + Math.ceil(list.length / cols) * (bh + 14);
}
function optRows(g, keys, y) {
  for (const key of keys) {
    const o = XRD.options.find((x) => x.key === key); if (!o) continue;
    if (key === 'screen' && OPT.kitchen !== 'galley') continue;   // the island panel belongs to the two-counter kitchen
    g.fillStyle = C.muted; g.font = 'bold 26px system-ui, sans-serif'; g.fillText((TITLE[key] || o.title).toUpperCase(), 44, y + 26);
    y = chipRow(g, o.values.map((v) => ({ id: `opt:${key}:${v.v}`, label: v.label, sw: v.sw, on: OPT[key] === v.v })), 44, y + 40, PW - 88) + 22;
  }
  return y;
}

function drawPanel() {
  const g = pg; g.clearRect(0, 0, PW, PH); btns = [];
  pill(g, 0, 0, PW, PH, 44, C.bg);
  const sub = page !== 'main';
  g.fillStyle = C.ink; g.font = 'bold 50px system-ui, sans-serif';
  g.fillText(page === 'adjust' ? 'Fine-tune alignment' : sub ? 'Align to the flat' : 'Flat 202', 44, 80);
  if (!sub) btns.push({ id: 'close', label: '×', x: PW - 120, y: 26, w: 80, h: 70, close: true });
  g.font = '28px system-ui, sans-serif'; g.fillStyle = C.muted;
  let y = 126;
  if (sub) {
    if (page === 'align' || page === 'aligned') {
      const A = CORNERS[S.ca], Bc = CORNERS[S.cb], cur = alignState.step === 0 ? A : Bc;
      g.fillStyle = C.soft; g.font = 'bold 32px system-ui, sans-serif';
      y = wrap(g, page === 'aligned' ? 'Aligned.' : alignState.step === 0 ? 'Step 1 of 2: corner A' : 'Step 2 of 2: corner B', 44, y, PW - 88, 42);
      g.fillStyle = '#e6ece8'; g.font = '30px system-ui, sans-serif';
      y = wrap(g, page === 'aligned' ? status : `Put the orange dot on the ${cur.name.toLowerCase()} (${cur.hint}) and pull the trigger.`, 44, y, PW - 88, 40);
      drawMap(g, 44, y + 10, PW - 88, 520); y += 550;
      gridBtns(page === 'aligned' ? [{ id: 'adjust', label: 'Fine-tune' }, { id: 'done', label: 'Done' }] : [{ id: 'swapA', label: 'Change corner A' }, { id: 'swapB', label: 'Change corner B' }, { id: 'cancel', label: 'Cancel' }], 44, y);
    } else {
      g.fillStyle = '#e6ece8'; g.font = '30px system-ui, sans-serif';
      y = wrap(g, 'Left stick: slide the model. Right stick left and right: turn it. Right stick up and down: raise or lower the floor. The orange poles should stand on the real corners.', 44, y, PW - 88, 42);
      gridBtns([{ id: 'doneAdj', label: 'Done: save alignment' }, { id: 'undoAdj', label: 'Undo fine-tune' }], 44, y + 20);
    }
  } else {
    y = wrap(g, status || (isAR ? (aligned ? (pinned ? 'Aligned to the flat.' : 'Moved away from the real flat. Choose Back in place to return.') : 'Not aligned yet: choose Align to the flat.') : doll ? 'Tabletop model. Point at a floor and pull the trigger to step in there.' : 'Left stick walks. Push the right stick forward to aim a teleport, let go to jump.'), 44, y, PW - 88, 38);
    // tabs
    const tabs = TABS(), tw = (PW - 88 - 4 * 10) / 5; y += 6;
    tabs.forEach(([id, label], i) => btns.push({ id: 'tab:' + id, label, x: 44 + i * (tw + 10), y, w: tw, h: 70, tab: true, on: S.tab === id }));
    y += 96;
    if (S.tab === 'go') {
      if (isAR) y = gridBtns([{ id: 'align', label: 'Align to the flat', on: mode === 'align' }, { id: aligned && !pinned ? 'pin' : 'adjust', label: aligned && !pinned ? 'Back in place' : 'Fine-tune alignment', on: mode === 'adjust' }], 44, y, 2, 72);
      drawMap(g, 44, y, PW - 88, isAR ? 430 : 480); y += (isAR ? 430 : 480) + 18;
      y = chipRow(g, ROOMS.map((r) => ({ id: 'room:' + r.key, label: r.name, on: S.room === r.key })), 44, y, PW - 88) + 16;
      y = gridBtns(viewsIn(S.room).map(([k, v]) => ({ id: 'view:' + k, label: v.label })), 44, y, 2, 64);
      gridBtns([{ id: 'doll', label: doll ? 'Back to full size' : 'Tabletop model', on: !!doll }], 44, Math.max(y, PH - 110), 1, 70);
    } else if (S.tab === 'look') {
      y = optRows(g, FIN_KEYS, y);
      g.fillStyle = C.muted; g.font = 'bold 26px system-ui, sans-serif'; g.fillText('LIGHT', 44, y + 26);
      chipRow(g, [{ id: 'light:day', label: 'Daylight', on: S.light === 'day' }, { id: 'light:evening', label: 'Evening: plan lights on', on: S.light === 'evening' }], 44, y + 40, PW - 88);
    } else if (S.tab === 'layout') {
      y = optRows(g, LAY_KEYS, y);
      gridBtns([{ id: 'move', label: 'Move furniture', on: mode === 'move' }, { id: 'undo', label: 'Undo move' }, { id: 'reset', label: 'Reset furniture' }], 44, y + 6, 3, 72);
    } else if (S.tab === 'show') {
      gridBtns([
        { id: 'walls', label: 'Walls: ' + WALLN[S.walls] }, { id: 'see', label: 'Solidity: ' + Math.round(S.see * 100) + '%' },
        { id: 'floor', label: 'New floor: ' + (S.floor ? 'On' : 'Off'), on: S.floor }, { id: 'builtins', label: 'Built-ins: ' + (S.builtins ? 'On' : 'Off'), on: S.builtins },
        { id: 'furniture', label: 'Furniture: ' + (S.furniture ? 'On' : 'Off'), on: S.furniture }, { id: 'elec', label: 'Electrical: ' + ELECN[S.elec], on: S.elec !== 'off' },
      ], 44, y);
    } else if (S.tab === 'tools') {
      y = gridBtns([{ id: 'measure', label: 'Tape measure', on: mode === 'measure' }, { id: 'move', label: 'Move furniture', on: mode === 'move' },
        ...(isAR ? [{ id: 'align', label: 'Align to the flat' }, { id: 'adjust', label: 'Fine-tune alignment' }] : []), { id: 'close', label: 'Hide menu' }, { id: 'exit', label: 'Exit' }], 44, y);
      g.fillStyle = C.muted; g.font = '27px system-ui, sans-serif';
      wrap(g, 'B or Y: menu on or off (with hands, pinch).\nTrigger: choose, or use the tool you picked.\n' + (isAR ? 'In the flat, just walk around.' : 'Left stick: walk. Right stick: forward to teleport, left or right to turn.\nA or X: next viewpoint in this room.'), 44, y + 30, PW - 88, 38);
    }
  }
  // draw the buttons
  for (const b of btns) {
    if (b.map || b.dot) continue;
    const hot = b.id === hover;
    if (b.close) { g.fillStyle = hot ? C.hot : C.muted; g.font = 'bold 60px system-ui, sans-serif'; g.textAlign = 'center'; g.fillText('×', b.x + b.w / 2, b.y + 56); g.textAlign = 'left'; continue; }
    pill(g, b.x, b.y, b.w, b.h, b.chip ? b.h / 2 : 18, hot ? C.hot : b.on ? (b.tab ? '#f4efe6' : C.on) : C.btn);
    let tx = b.x + 20;
    if (b.sw) { g.fillStyle = b.sw; g.beginPath(); g.arc(b.x + 34, b.y + b.h / 2, 17, 0, Math.PI * 2); g.fill(); g.strokeStyle = 'rgba(255,255,255,0.5)'; g.lineWidth = 2; g.stroke(); tx = b.x + 62; }
    g.fillStyle = hot || (b.on && b.tab) ? '#1b1b1b' : C.ink; g.font = `bold ${b.chip ? 28 : b.tab ? 28 : 31}px system-ui, sans-serif`;
    if (b.tab) { g.textAlign = 'center'; g.fillText(fitText(g, b.label, b.w - 16), b.x + b.w / 2, b.y + b.h / 2 + 10); g.textAlign = 'left'; }
    else g.fillText(fitText(g, b.label, b.w - (tx - b.x) - 16), tx, b.y + b.h / 2 + 11);
  }
  if (hover && hover.startsWith('view:')) {   // name of the viewpoint under the pointer
    const v = views[hover.slice(5)], b = btns.find((x) => x.id === hover && x.dot);
    if (v && b) { g.font = 'bold 26px system-ui, sans-serif'; const t = v.label, w = g.measureText(t).width + 28; const bx = Math.min(PW - w - 10, Math.max(10, b.x + 22 - w / 2)); pill(g, bx, b.y - 44, w, 40, 12, C.hot); g.fillStyle = '#1b1b1b'; g.fillText(t, bx + 14, b.y - 15); }
  }
  panelTex.needsUpdate = true;
}
function placePanel() {
  const xc = renderer.xr.getCamera(), p = new THREE.Vector3(), d = new THREE.Vector3();
  xc.getWorldPosition(p); xc.getWorldDirection(d); d.y = 0; d.normalize();
  panel.position.copy(p).addScaledVector(d, 0.66); panel.position.y = p.y - 0.14;
  panel.lookAt(p.x, panel.position.y, p.z);
  panel.visible = true; drawPanel();
}

// ------------------------------------------------------------------ controllers
const ray = new THREE.Raycaster();
const tmpM = new THREE.Matrix4();
const ctrls = [0, 1].map((i) => {
  const c = renderer.xr.getController(i);
  const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints([V(), new THREE.Vector3(0, 0, -1)]), new THREE.LineBasicMaterial({ color: '#f6dcae', transparent: true, opacity: 0.75, depthTest: false }));
  line.renderOrder = 999; line.scale.z = 3; c.add(line);
  const tip = new THREE.Mesh(new THREE.SphereGeometry(0.009, 16, 12), new THREE.MeshBasicMaterial({ color: '#ff7a3d', depthTest: false }));
  tip.renderOrder = 1001; c.add(tip);
  c.userData = { i, line, tip, src: null, prev: [] };
  c.addEventListener('connected', (e) => { c.userData.src = e.data; });
  c.addEventListener('disconnected', () => { c.userData.src = null; });
  c.addEventListener('selectstart', onSelect);
  c.addEventListener('selectend', onSelectEnd);
  scene.add(c);
  return c;
});
function rayFrom(c) { tmpM.identity().extractRotation(c.matrixWorld); ray.ray.origin.setFromMatrixPosition(c.matrixWorld); ray.ray.direction.set(0, 0, -1).applyMatrix4(tmpM); return ray; }
function tipPos(c) { return c.userData.tip.getWorldPosition(V()); }
function panelHit(c) {
  if (!panel.visible) return null;
  const h = rayFrom(c).intersectObject(panel)[0]; if (!h) return null;
  const x = h.uv.x * PW, y = (1 - h.uv.y) * PH;
  const inside = (b) => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h;
  const btn = btns.find((b) => !b.map && inside(b)) || btns.find((b) => b.map && inside(b)) || null;
  return { dist: h.distance, btn, x, y };
}
function pulse(c, s = 0.4) { try { c.userData.src?.gamepad?.hapticActuators?.[0]?.pulse(s, 25); } catch (e) { /* no haptics */ } }

function onSelect(e) {
  const c = e.target; if (!c.userData.src) return;
  window.__xrTest && window.__xrTest.selects++;
  const h = panelHit(c);
  if (h && h.btn) { pulse(c); if (h.btn.map) mapTap(h.x, h.y); else click(h.btn.id); return; }
  if (h) return;   // the menu's background takes the trigger
  if (doll && mode === 'menu') return dollStepIn(c);
  if (mode === 'menu' && !c.userData.src.hand && (!isAR || !pinned || !aligned)) { teleAim(c); if (tele.ok) { pulse(c); teleGo(); return; } ring.visible = false; }   // point at a floor, pull the trigger: you are there
  if (!panel.visible && mode === 'menu') { placePanel(); return; }   // hands have no B/Y button: a pinch brings the menu back
  if (mode === 'align') return alignPoint(c);
  if (mode === 'measure') return measurePoint(c);
  if (mode === 'move') return grab(c);
}
function onSelectEnd(e) { if (grabbed && grabbed.c === e.target) release(); }

// ------------------------------------------------------------------ alignment (passthrough)
const alignState = { step: 0, ra: null };
const corners3 = new THREE.Group(); corners3.visible = false; world.add(corners3);
CORNERS.forEach((c) => { const m = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 2.6, 8), new THREE.MeshBasicMaterial({ color: '#ff7a3d', depthTest: false, transparent: true, opacity: 0.9 })); m.renderOrder = 998; m.position.copy(P2T(c.X, c.Y, 1.3)); corners3.add(m); });
let anchor = null, pendingAnchor = false, adjustBefore = null;

function startAlign() { if (doll) dollOff(); mode = 'align'; page = 'align'; alignState.step = 0; alignState.ra = null; anchor = null; pinned = true; corners3.visible = true; drawPanel(); }
function alignPoint(c) {
  pulse(c);
  const p = tipPos(c);
  if (alignState.step === 0) { alignState.ra = p; alignState.step = 1; drawPanel(); return; }
  solveAlign(alignState.ra, p);
}
function solveAlign(ra, rb) {
  const A = CORNERS[S.ca], B = CORNERS[S.cb];
  const mA = P2T(A.X, A.Y), mB = P2T(B.X, B.Y), rA = ra.clone().setY(0), rB = rb.clone().setY(0);
  const vm = mB.clone().sub(mA), vr = rB.clone().sub(rA);
  const phi = heading(vr.x, vr.z) - heading(vm.x, vm.z);
  const q = new THREE.Quaternion().setFromAxisAngle(UP, phi);
  const midM = mA.add(mB).multiplyScalar(0.5).applyQuaternion(q), midR = rA.add(rB).multiplyScalar(0.5);
  world.scale.setScalar(1); world.quaternion.copy(q); world.position.set(midR.x - midM.x, 0, midR.z - midM.z);
  const err = vr.length() - vm.length();
  status = `Corners ${vm.length().toFixed(2)} m apart on the plan, ${vr.length().toFixed(2)} m measured (${Math.abs(err * 100).toFixed(0)} cm ${err >= 0 ? 'longer' : 'shorter'}). The orange poles should stand on the real corners.`;
  mode = 'menu'; page = 'aligned'; aligned = true; pinned = true; pendingAnchor = true; saveS(); drawPanel();
  if (window.__xrTest) { world.updateMatrixWorld(true); window.__xrTest.lastAlign = { phi, err, ra: ra.toArray(), rb: rb.toArray(), A: world.localToWorld(P2T(A.X, A.Y)).toArray(), B: world.localToWorld(P2T(B.X, B.Y)).toArray() }; }
}
async function makeAnchor(frame) {
  pendingAnchor = false;
  const ref = renderer.xr.getReferenceSpace(), session = renderer.xr.getSession();
  if (!frame.createAnchor) { status = 'Aligned for this visit. (This browser cannot save it; align again next time.)'; drawPanel(); return; }
  try {
    const p = world.position, q = world.quaternion;
    const a = await frame.createAnchor(new XRRigidTransform({ x: p.x, y: p.y, z: p.z }, { x: q.x, y: q.y, z: q.z, w: q.w }), ref);
    anchor = a;
    if (a.requestPersistentHandle) {
      const old = store.get('anchor', null);
      if (old && session.deletePersistentAnchor) session.deletePersistentAnchor(old).catch(() => {});
      const h = await a.requestPersistentHandle(); store.set('anchor', h);
      status = 'Alignment saved in the headset: it comes back on its own next time.';
    } else status = 'Aligned for this visit.';
  } catch (e) { status = 'Aligned for this visit (saving failed: ' + (e.message || e) + ').'; }
  drawPanel();
}
function startAdjust() { if (doll) dollOff(); mode = 'adjust'; page = 'adjust'; anchor = null; pinned = true; corners3.visible = true; adjustBefore = { p: world.position.clone(), q: world.quaternion.clone() }; drawPanel(); }

// ------------------------------------------------------------------ moving furniture
let grabbed = null, hoverPiece = null;
const undo = [];
const box = new THREE.BoxHelper(undefined, '#e08a4a'); box.visible = false; box.material.depthTest = false; box.renderOrder = 997; scene.add(box);
function visibleChain(o) { for (let p = o; p; p = p.parent) if (!p.visible) return false; return true; }
function pieceUnder(c) {
  const hits = rayFrom(c).intersectObjects(pieces, true);
  for (const h of hits) { if (!visibleChain(h.object)) continue; const p = pieceOf(h.object); if (p) return { piece: p, point: h.point }; }
  return null;
}
function grab(c) {
  const h = pieceUnder(c); if (!h) return;
  pulse(c);
  grabbed = { c, piece: h.piece, planeY: h.point.y, off: h.piece.getWorldPosition(V()).sub(h.point), before: { p: h.piece.position.clone(), r: h.piece.rotation.y } };
}
function release() { undo.push({ piece: grabbed.piece, ...grabbed.before }); grabbed = null; saveLayout(); }
function dragUpdate() {
  const r = rayFrom(grabbed.c).ray; if (Math.abs(r.direction.y) < 1e-3) return;
  const t = (grabbed.planeY - r.origin.y) / r.direction.y; if (t < 0 || t > 30) return;
  const target = r.origin.clone().addScaledVector(r.direction, t).add(grabbed.off);
  const local = grabbed.piece.parent.worldToLocal(target);
  grabbed.piece.position.x = local.x; grabbed.piece.position.z = local.z;
}

// ------------------------------------------------------------------ tape measure
let meas = null;
const measLine = new THREE.Line(new THREE.BufferGeometry().setFromPoints([V(), V()]), new THREE.LineBasicMaterial({ color: '#ffd24a', depthTest: false }));
measLine.renderOrder = 1001; measLine.visible = false; scene.add(measLine);
const measLabel = labelSprite((g, w, h, d) => { pill(g, 0, 0, w, h, 30, 'rgba(18,24,21,0.9)'); g.fillStyle = '#ffd24a'; g.font = 'bold 76px system-ui, sans-serif'; g.textAlign = 'center'; g.fillText(d < 1 ? (d * 100).toFixed(1) + ' cm' : d.toFixed(3) + ' m', w / 2, 104); }, 480, 150, 0.16, false);
measLabel.renderOrder = 1002; measLabel.visible = false; scene.add(measLabel);
function measurePoint(c) {
  pulse(c);
  const p = tipPos(c);
  if (!meas || meas.done) meas = { a: p, b: p.clone(), c, done: false };
  else { meas.b = p; meas.done = true; }
  measUpdate();
}
function measUpdate() {
  if (!meas) { measLine.visible = measLabel.visible = false; return; }
  if (!meas.done) meas.b = tipPos(meas.c);
  measLine.geometry.setFromPoints([meas.a, meas.b]); measLine.visible = true;
  measLabel.position.copy(meas.a).add(meas.b).multiplyScalar(0.5).add(new THREE.Vector3(0, 0.05, 0));
  measLabel.userData.draw(meas.a.distanceTo(meas.b) / (doll ? world.scale.x : 1)); measLabel.visible = true;
}

// ------------------------------------------------------------------ hint under the view (head-locked)
const hint = labelSprite((g, w, h, text) => { if (!text) return; g.font = '34px system-ui, sans-serif'; pill(g, 0, 0, w, h, 26, 'rgba(18,24,21,0.82)'); g.fillStyle = '#f4efe6'; wrap(g, text, 26, 52, w - 52, 42); }, 900, 140, 0.42, false);
hint.renderOrder = 1003; hint.position.set(0, -0.2, -0.75); hint.visible = false; camera.add(hint);
let hintText = null;
function setHint(t) { if (t === hintText) return; hintText = t; hint.visible = !!t; hint.userData.draw(t); }
function currentHint() {
  if (mode === 'align') return alignState.step === 0 ? `Orange dot on corner A (${CORNERS[S.ca].name}), then trigger.` : `Now corner B (${CORNERS[S.cb].name}), then trigger.`;
  if (mode === 'adjust') return 'Sticks to fine-tune. Press B/Y for the menu, then Done.';
  if (mode === 'move') return grabbed ? 'Move the controller to slide it. Stick left/right turns it. A/X turns it 90°.' : 'Point at a piece and hold the trigger to move it. B/Y: menu.';
  if (mode === 'measure') return !meas || meas.done ? 'Dot on the first point, trigger. Then the second point.' : 'Dot on the second point, trigger.';
  if (doll) return 'Right stick: turn and zoom the model. Point at a floor and pull the trigger to step in.';
  if (tele.aim) return tele.ok ? 'Let go of the stick to jump there.' : 'Point the controller at the floor.';
  return null;
}

// ------------------------------------------------------------------ menu actions
function click(id) {
  const cyc = (list, v) => list[(list.indexOf(v) + 1) % list.length];
  const [kind, a, b] = id.split(':');
  if (kind === 'tab') { S.tab = a; saveS(); drawPanel(); return; }
  if (kind === 'opt') { setOpt(a, b); drawPanel(); return; }
  if (kind === 'light') { S.light = a; applyLayers(); drawPanel(); return; }
  if (kind === 'room') { S.room = a; saveS(); const first = viewsIn(a)[0]; if (first) jumpView(first[0]); drawPanel(); return; }
  if (kind === 'view') { jumpView(a); drawPanel(); return; }
  switch (id) {
    case 'align': startAlign(); break;
    case 'swapA': do S.ca = (S.ca + 1) % CORNERS.length; while (S.ca === S.cb); alignState.step = 0; break;
    case 'swapB': do S.cb = (S.cb + 1) % CORNERS.length; while (S.cb === S.ca); if (alignState.step > 1) alignState.step = 1; break;
    case 'cancel': mode = 'menu'; page = 'main'; corners3.visible = false; break;
    case 'done': page = 'main'; corners3.visible = false; break;
    case 'adjust': startAdjust(); break;
    case 'pin': pinned = true; status = 'Back in place.'; break;
    case 'doneAdj': mode = 'menu'; page = 'main'; corners3.visible = false; pendingAnchor = true; status = 'Saving alignment…'; break;
    case 'undoAdj': if (adjustBefore) { world.position.copy(adjustBefore.p); world.quaternion.copy(adjustBefore.q); } break;
    case 'walls': S.walls = cyc(isAR ? ['occlude', 'ghost', 'solid', 'off'] : ['solid', 'ghost', 'off'], S.walls); break;
    case 'floor': S.floor = !S.floor; break;
    case 'builtins': S.builtins = !S.builtins; break;
    case 'furniture': S.furniture = !S.furniture; break;
    case 'elec': S.elec = cyc(['off', 'points', 'labels'], S.elec); break;
    case 'see': S.see = cyc([1, 0.6, 0.3], S.see); break;
    case 'move': if (doll) dollOff(); mode = mode === 'move' ? 'menu' : 'move'; if (mode === 'move') panel.visible = false; break;
    case 'measure': if (doll) dollOff(); mode = mode === 'measure' ? 'menu' : 'measure'; if (mode !== 'measure') { meas = null; measUpdate(); } else panel.visible = false; break;
    case 'undo': { const u = undo.pop(); if (u) { u.piece.position.copy(u.p); u.piece.rotation.y = u.r; saveLayout(); } break; }
    case 'reset': for (const p of pieces) { const h = home.get(p); p.position.copy(h.p); p.rotation.y = h.r; } undo.length = 0; store.set('layout', {}); showLayoutCode(); break;
    case 'doll': if (doll) dollOff(); else dollOn(); break;
    case 'close': panel.visible = false; break;
    case 'exit': renderer.xr.getSession()?.end(); break;
  }
  applyLayers(); if (panel.visible) drawPanel();
}

// ------------------------------------------------------------------ getting around: viewpoints, the map, teleport, the dollhouse
let views = {}, viewKey = 'door';
function unpin() { if (isAR && aligned && pinned) { pinned = false; status = ''; } }
function jumpView(key) { if (doll) dollOff(true); unpin(); goTo(key); }
function goTo(key) {
  const v = views[key]; if (!v) return;
  viewKey = key; S.room = v.room;
  const xc = renderer.xr.getCamera(), head = xc.getWorldPosition(V()), d = xc.getWorldDirection(V());
  const pm = P2T(v.pos[0], v.pos[1]), lm = P2T(v.look[0], v.look[1]).sub(pm);
  const phi = heading(d.x, d.z) - heading(lm.x, lm.z);
  world.scale.setScalar(1); world.quaternion.setFromAxisAngle(UP, phi);
  const pr = pm.applyQuaternion(world.quaternion);
  world.position.set(head.x - pr.x, 0, head.z - pr.z);
}
function placeHeadAt(local) {   // move the flat so that this point of it (model coordinates) is under your head, keeping your heading
  const head = renderer.xr.getCamera().getWorldPosition(V()), wp = world.localToWorld(local.clone());
  world.position.x += head.x - wp.x; world.position.z += head.z - wp.z;
  const r = roomAt(local.x, -local.z); if (r) S.room = r.key;
}
function mapTap(cx, cy) {
  const m = mapBox; if (!m) return;
  const X = (cx - m.ox) / m.s, Y = -(cy - m.oy) / m.s, r = roomAt(X, Y);
  if (!r) return;
  if (doll) dollOff(true);
  unpin(); world.scale.setScalar(1); world.position.y = 0; placeHeadAt(P2T(X, Y)); S.room = r.key; drawPanel();
}
// teleport: push the right stick forward, aim at the floor, let go
const tele = { aim: false, ok: false, c: null, p: V() };
const ring = new THREE.Mesh(new THREE.RingGeometry(0.16, 0.22, 40).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#e08a4a', transparent: true, opacity: 0.9, depthTest: false }));
ring.renderOrder = 996; ring.visible = false; scene.add(ring);
function teleAim(c) {
  const r = rayFrom(c).ray, fy = world.position.y;
  tele.ok = false;
  if (r.direction.y < -0.05) { const t = (fy - r.origin.y) / r.direction.y; if (t > 0 && t < 12) { tele.p.copy(r.origin).addScaledVector(r.direction, t); tele.ok = true; } }
  ring.visible = tele.ok; if (tele.ok) ring.position.set(tele.p.x, fy + 0.01, tele.p.z);
}
function teleGo() {
  ring.visible = false; tele.aim = false; if (!tele.ok) return;
  const head = renderer.xr.getCamera().getWorldPosition(V());
  world.position.x += head.x - tele.p.x; world.position.z += head.z - tele.p.z;
  const l = world.worldToLocal(head.clone().setY(0)); const r = roomAt(l.x, -l.z); if (r) S.room = r.key;
  if (panel.visible) drawPanel();
}
// the dollhouse: the whole flat at 1:14 (about 60 cm long) on a table in front of you
const DOLL_C = P2T(3.4, -4.34);
function dollOn() {
  const xc = renderer.xr.getCamera(), head = xc.getWorldPosition(V()), d = xc.getWorldDirection(V()); d.y = 0; d.normalize();
  doll = { s: 1 / 14, wasPinned: pinned }; pinned = false;
  world.scale.setScalar(doll.s);
  const c = head.clone().addScaledVector(d, 0.85); c.y = Math.max(0.6, head.y - 0.55);
  world.position.copy(c).sub(DOLL_C.clone().multiplyScalar(doll.s).applyQuaternion(world.quaternion));
  if (S.walls === 'occlude') S.walls = 'solid';
  applyLayers();
}
function dollOff(silent) {
  if (!doll) return;
  const wasPinned = doll.wasPinned; doll = null; world.scale.setScalar(1);
  if (isAR && aligned && wasPinned) { pinned = true; if (S.walls === 'solid') S.walls = 'occlude'; }
  else if (!silent) goTo(viewKey);
  applyLayers();
}
function dollStepIn(c) {
  const hits = rayFrom(c).intersectObjects(layers.floor.filter(visibleChain).concat(layers.builtins.filter((o) => visibleChain(o) && /floor/i.test(o.name))), false);
  if (!hits.length) return;
  pulse(c);
  const local = world.worldToLocal(hits[0].point.clone()); local.y = 0;
  dollOff(true); unpin(); world.position.y = 0; placeHeadAt(local);
}
function dollTurnZoom(sx, sy, dt) {
  const ctr = world.localToWorld(DOLL_C.clone());
  if (sx) { const q = new THREE.Quaternion().setFromAxisAngle(UP, -sx * 1.2 * dt); world.position.sub(ctr).applyQuaternion(q).add(ctr); world.quaternion.premultiply(q); }
  if (sy) { const f = Math.exp(-sy * 0.9 * dt), ns = THREE.MathUtils.clamp(world.scale.x * f, 1 / 60, 1 / 8), k = ns / world.scale.x; world.scale.setScalar(ns); world.position.sub(ctr).multiplyScalar(k).add(ctr); doll.s = ns; }
}
function viewAxes() { const d = renderer.xr.getCamera().getWorldDirection(V()); d.y = 0; d.normalize(); return [d, new THREE.Vector3().crossVectors(d, UP)]; }
function walk(dx, dz, dt) {   // you move dx right and dz forward: the world moves the other way
  const [d, right] = viewAxes();
  world.position.addScaledVector(d, -dz * 1.4 * dt).addScaledVector(right, -dx * 1.4 * dt);
}
function rotateWorldAround(pt, a) { const q = new THREE.Quaternion().setFromAxisAngle(UP, a); world.position.sub(pt).applyQuaternion(q).add(pt); world.quaternion.premultiply(q); }
function cornersMid() { const A = CORNERS[S.ca], B = CORNERS[S.cb]; return world.localToWorld(P2T((A.X + B.X) / 2, (A.Y + B.Y) / 2)); }
function turnAroundHead(a) { const head = renderer.xr.getCamera().getWorldPosition(V()); head.y = 0; rotateWorldAround(head, a); }
function nextView() { const list = viewsIn(S.room).map(([k]) => k); if (!list.length) return; const i = list.indexOf(viewKey); jumpView(list[(i + 1) % list.length]); if (panel.visible) drawPanel(); }

// ------------------------------------------------------------------ frame loop
let last = 0, mapRedraw = 0;
function poll(dt) {
  for (const c of ctrls) {
    const src = c.userData.src, gp = src && src.gamepad; if (!gp) continue;
    const b = gp.buttons.map((x) => x.pressed), prev = c.userData.prev, edge = (i) => b[i] && !prev[i];
    const ax = gp.axes[2] || 0, ay = gp.axes[3] || 0, sx = Math.abs(ax) > 0.15 ? ax : 0, sy = Math.abs(ay) > 0.15 ? ay : 0;
    const left = src.handedness === 'left';
    if (edge(5)) { if (panel.visible) panel.visible = false; else placePanel(); }
    if (mode === 'move' && grabbed) {
      if (sx) grabbed.piece.rotation.y -= sx * 1.6 * dt;
      if (edge(4)) grabbed.piece.rotation.y -= Math.PI / 2;
    } else if (isAR && mode === 'adjust') {
      if (left) { const [d, right] = viewAxes(); world.position.addScaledVector(right, sx * 0.12 * dt).addScaledVector(d, -sy * 0.12 * dt); }   // slide the model, 12 cm/s
      else { if (sx) rotateWorldAround(cornersMid(), -sx * 0.1 * dt); if (sy) world.position.y -= sy * 0.04 * dt; }   // turn about the two corners, 6°/s; floor 4 cm/s
    } else if (doll) {
      if (!left) dollTurnZoom(sx, sy, dt);
    } else if (!isAR || !pinned || !aligned) {   // VR, or passthrough away from the real flat
      if (b[1] && mode === 'menu') {   // grip held: grab the flat and sweep it round you
        const head = renderer.xr.getCamera().getWorldPosition(V()), hp = c.getWorldPosition(V()), a = Math.atan2(hp.x - head.x, hp.z - head.z);
        if (c.userData.gripA != null) { const d = Math.atan2(Math.sin(a - c.userData.gripA), Math.cos(a - c.userData.gripA)); head.y = 0; rotateWorldAround(head, d * 1.5); }
        c.userData.gripA = a;
      } else c.userData.gripA = null;
      if (left) walk(sx, -sy, dt);
      else {
        if (ay < -0.6 && Math.abs(ax) < 0.5) { tele.aim = true; tele.c = c; teleAim(c); }
        else if (tele.aim && tele.c === c && ay > -0.3) teleGo();
        if (!tele.aim) {
          if (Math.abs(ax) > 0.7 && !c.userData.turned) { turnAroundHead(ax > 0 ? -Math.PI / 6 : Math.PI / 6); c.userData.turned = true; }
          else if (Math.abs(ax) < 0.3) c.userData.turned = false;
        }
      }
      if (edge(4) && mode === 'menu') nextView();
    }
    c.userData.prev = b;
  }
}
function xrFrame(frame, dt) {
  const ref = renderer.xr.getReferenceSpace();
  if (needPanel) { needPanel = false; if (!isAR) goTo('door'); else if (!aligned) goTo('door'); placePanel(); }
  if (pendingAnchor && isAR) makeAnchor(frame);
  if (anchor && pinned && !doll && mode !== 'adjust' && mode !== 'align') {
    const pose = frame.getPose(anchor.anchorSpace, ref);
    if (pose) { const t = pose.transform; world.position.set(t.position.x, t.position.y, t.position.z); world.quaternion.set(t.orientation.x, t.orientation.y, t.orientation.z, t.orientation.w); }
  }
  poll(dt);
  let newHover = null;
  for (const c of ctrls) {
    if (!c.userData.src) continue;
    const h = panelHit(c);
    let len = h ? h.dist : 3;
    if (h && h.btn && !h.btn.map) newHover = h.btn.id;
    if (!h && mode === 'move' && !grabbed) { const p = pieceUnder(c); if (p) { hoverPiece = p.piece; len = c.getWorldPosition(V()).distanceTo(p.point); } }
    if (tele.aim && tele.c === c && tele.ok) len = c.getWorldPosition(V()).distanceTo(tele.p);
    c.userData.line.scale.z = len;
  }
  if (newHover !== hover) { hover = newHover; if (panel.visible) drawPanel(); }
  else if (panel.visible && S.tab === 'go' && page === 'main' && (mapRedraw += dt) > 0.5) { mapRedraw = 0; drawPanel(); }   // keep "you are here" current
  if (grabbed) dragUpdate();
  const sel = grabbed ? grabbed.piece : mode === 'move' ? hoverPiece : null;
  box.visible = !!sel; if (sel) { box.setFromObject(sel); }
  if (meas && !meas.done) measUpdate();
  setHint(panel.visible && mode !== 'move' && mode !== 'measure' ? null : currentHint());
}
let needPanel = false;
renderer.setAnimationLoop((t, frame) => {
  const dt = Math.min(0.05, (t - last) / 1000) || 0.016; last = t;
  if (frame) xrFrame(frame, dt); else if (SV.on) svFrame(dt); else controls.update();
  renderer.render(scene, camera);
});

// ------------------------------------------------------------------ sessions
async function start(ar) {
  const type = ar ? 'immersive-ar' : 'immersive-vr';
  try {
    const session = await navigator.xr.requestSession(type, { requiredFeatures: ['local-floor'], optionalFeatures: ['anchors', 'hand-tracking', 'hit-test', 'plane-detection', 'bounded-floor'] });
    isAR = ar; inXR = true; mode = 'menu'; page = 'main'; aligned = false; pinned = true; anchor = null; status = ''; doll = null;
    if (!isAR && !outside) loadOutside();
    renderer.setClearColor(0x000000, ar ? 0 : 1);
    if (isAR && S.walls !== 'occlude' && S.walls !== 'ghost') S.walls = 'occlude';
    if (!isAR && S.walls === 'occlude') S.walls = 'solid';
    applyLayers();
    await renderer.xr.setSession(session);
    world.position.set(0, 0, 0); world.quaternion.identity(); world.scale.setScalar(1);
    needPanel = true;
    session.addEventListener('end', () => { inXR = false; isAR = false; anchor = null; doll = null; panel.visible = false; ring.visible = false; setHint(null); world.position.set(0, 0, 0); world.quaternion.identity(); world.scale.setScalar(1); setView2d(SV.on); applyLayers(); showLayoutCode(); });
    if (isAR) {
      const h = store.get('anchor', null);
      if (h && session.restorePersistentAnchor) {
        session.restorePersistentAnchor(h).then((a) => { anchor = a; aligned = true; pinned = true; status = 'Back in place from your saved alignment. Choose Align again if it looks off.'; drawPanel(); })
          .catch(() => { store.set('anchor', null); status = 'The saved alignment is gone: choose Align to the flat.'; drawPanel(); });
      }
    }
  } catch (e) { $('msg').hidden = false; $('msg').textContent = 'Could not start: ' + (e.message || e); }
}
async function loadOutside() {
  try { const g = await new GLTFLoader().loadAsync('model/outside.glb?v=' + META.v); outside = g.scene; world.add(outside); applyLayers(); } catch (e) { /* the flat works without its surroundings */ }
}

window.__xrTest = { selects: 0, SV, svGo, svPick, setView2d, click, S, get OPT() { return OPT; }, world, pieces, CORNERS, layoutCode, ctrls, labels, MAT, lightsG, mapTap, get mapBox() { return mapBox; }, get btns() { return btns; }, get views() { return views; }, get doll() { return doll; }, get anchor() { return anchor; }, get hint() { return hintText; }, get mode() { return mode; }, get page() { return page; }, panel, get aligned() { return aligned; }, get pinned() { return pinned; }, get status() { return status; } };

// ------------------------------------------------------------------ on a computer or phone: walk through the flat like Street View
// Drag to look, click the floor (or anything: you land on the floor under it) to glide there, arrow keys / WASD to walk, wheel or pinch to zoom.
// No collisions: you pass through furniture and can reach every corner. The map (bottom right) and room chips jump anywhere.
const EYE = 1.55, svRay = new THREE.Raycaster();
const cursor = new THREE.Group(); cursor.visible = false; scene.add(cursor);
{ const disc = new THREE.Mesh(new THREE.CircleGeometry(0.26, 40), new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.22, depthWrite: false, toneMapped: false }));
  const rim = new THREE.Mesh(new THREE.RingGeometry(0.24, 0.27, 48), new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.9, depthWrite: false, toneMapped: false }));
  for (const m of [disc, rim]) { m.rotation.x = -Math.PI / 2; m.renderOrder = 990; cursor.add(m); } }
function inFlat(X, Y) { return !!roomAt(X, Y) || (X > 0 && X < 6.81 && Y < 0 && Y > -8.47 && !(X < 3.86 && Y < -5.45 && (X < 2.07 || Y < -8.68))); }
function svFace(dx, dz) { SV.yaw = Math.atan2(-dx, -dz); }
function svGo(view) {
  const v = views[view]; if (!v) return;
  viewKey = view; S.room = v.room;
  const from = SV.pos.clone(), to = P2T(v.pos[0], v.pos[1], EYE), d = P2T(v.look[0], v.look[1], v.look[2] ?? 1.2).sub(P2T(v.pos[0], v.pos[1], v.pos[2] ?? EYE));
  const yaw = Math.atan2(-d.x, -d.z), pitch = THREE.MathUtils.clamp(Math.atan2(d.y, Math.hypot(d.x, d.z)), -0.6, 0.4);
  SV.lock = to.clone();   // keep the chosen room selected while standing at its viewpoint
  SV.glide = { from, to, y0: SV.yaw, y1: yaw + Math.round((SV.yaw - yaw) / (2 * Math.PI)) * 2 * Math.PI, p0: SV.pitch, p1: pitch, t: 0, dur: Math.min(1.4, 0.35 + from.distanceTo(to) / 5) };
  svUI();
}
function svGlideTo(X, Y) { const to = P2T(X, Y, EYE), from = SV.pos.clone(); SV.glide = { from, to, y0: SV.yaw, y1: SV.yaw, p0: SV.pitch, p1: SV.pitch, t: 0, dur: Math.min(1.2, 0.3 + from.distanceTo(to) / 5) }; }
function svPick(cx, cy) {   // where a click would take you: the floor under whatever is under the pointer
  if (!house) return null;
  const r = renderer.domElement.getBoundingClientRect();
  svRay.setFromCamera(new THREE.Vector2(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1), camera);
  const hits = svRay.intersectObject(house, true);
  for (const h of hits) {
    if (!visibleChain(h.object) || (h.object.material && h.object.material.transparent && h.object.material.opacity < 0.5)) continue;
    const n = h.face ? h.face.normal.clone().transformDirection(h.object.matrixWorld) : UP;
    let p = h.point.clone();
    if (n.y < 0.6) p.addScaledVector(svRay.ray.direction.clone().setY(0).normalize(), -0.35);   // a wall or the side of something: step back from it
    const X = p.x, Y = -p.z;
    if (!inFlat(X, Y) || h.distance > 14) return null;
    return { X, Y, surf: n.y >= 0.6 ? h.point : null };
  }
  return null;
}
let svDown = null, pinch = null;
const stageEl = $('stage'), cvs = renderer.domElement;
cvs.addEventListener('pointerdown', (e) => {
  if (!SV.on || inXR) return;
  cvs.setPointerCapture(e.pointerId);
  if (svDown && svDown.id !== e.pointerId) { pinch = { a: svDown, b: { id: e.pointerId, x: e.clientX, y: e.clientY }, fov: SV.fov, d0: Math.hypot(e.clientX - svDown.x, e.clientY - svDown.y) }; return; }
  svDown = { id: e.pointerId, x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, moved: 0 };
  stageEl.classList.add('dragging'); hideHint();
});
cvs.addEventListener('pointermove', (e) => {
  if (!SV.on || inXR) return;
  if (pinch) { const p = pinch.a.id === e.pointerId ? pinch.a : pinch.b.id === e.pointerId ? pinch.b : null; if (p) { p.x = e.clientX; p.y = e.clientY; SV.fov = THREE.MathUtils.clamp(pinch.fov * pinch.d0 / Math.max(20, Math.hypot(pinch.a.x - pinch.b.x, pinch.a.y - pinch.b.y)), 35, 90); } return; }
  if (svDown && svDown.id === e.pointerId) {
    const dx = e.clientX - svDown.x, dy = e.clientY - svDown.y, k = 0.0042 * SV.fov / 72;
    SV.yaw += dx * k; SV.pitch = THREE.MathUtils.clamp(SV.pitch + dy * k, -1.35, 1.35); svDown.x = e.clientX; svDown.y = e.clientY; svDown.moved += Math.abs(dx) + Math.abs(dy);
    SV.glide = null; cursor.visible = false; return;
  }
  if (e.pointerType === 'mouse') { const t = svPick(e.clientX, e.clientY); cursor.visible = !!t; if (t) cursor.position.set(t.X, (t.surf ? t.surf.y : 0) + 0.012, -t.Y); }
});
function svUp(e) {
  if (pinch && (pinch.a.id === e.pointerId || pinch.b.id === e.pointerId)) { pinch = null; svDown = null; stageEl.classList.remove('dragging'); return; }
  if (!svDown || svDown.id !== e.pointerId) return;
  const click = svDown.moved < 6; svDown = null; stageEl.classList.remove('dragging');
  if (click) { const t = svPick(e.clientX, e.clientY); if (t) { svGlideTo(t.X, t.Y); const r = roomAt(t.X, t.Y); if (r) S.room = r.key; svUI(); } }
}
cvs.addEventListener('pointerup', svUp); cvs.addEventListener('pointercancel', svUp);
cvs.addEventListener('pointerleave', () => { cursor.visible = false; });
cvs.addEventListener('wheel', (e) => { if (!SV.on || inXR) return; e.preventDefault(); SV.fov = THREE.MathUtils.clamp(SV.fov * Math.exp(e.deltaY * 0.0012), 35, 90); hideHint(); }, { passive: false });
addEventListener('keydown', (e) => { if (!SV.on || inXR || e.target.closest('textarea, input')) return; const k = e.key.toLowerCase(); if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', 'w', 'a', 's', 'd', 'q', 'e'].includes(k)) { SV.keys.add(k); SV.glide = null; hideHint(); e.preventDefault(); } });
const keyAt = {};   // a quick tap still moves a step: each key counts as held for at least 0.2 s
addEventListener('keydown', (e) => { const k = e.key.toLowerCase(); if (!e.repeat) keyAt[k] = performance.now(); }, true);
addEventListener('keyup', (e) => { const k = e.key.toLowerCase(), left = 200 - (performance.now() - (keyAt[k] || 0)); if (left > 0) setTimeout(() => SV.keys.delete(k), left); else SV.keys.delete(k); });
addEventListener('blur', () => SV.keys.clear());
const ease = (t) => t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
let svRoomT = 0;
function svFrame(dt) {
  const K = SV.keys, f = (K.has('w') || K.has('arrowup') ? 1 : 0) - (K.has('s') || K.has('arrowdown') ? 1 : 0), st = (K.has('d') ? 1 : 0) - (K.has('a') ? 1 : 0), turn = (K.has('arrowleft') || K.has('q') ? 1 : 0) - (K.has('arrowright') || K.has('e') ? 1 : 0);
  if (turn) SV.yaw += turn * 1.6 * dt;
  if (f || st) { const fw = new THREE.Vector3(-Math.sin(SV.yaw), 0, -Math.cos(SV.yaw)), rt = new THREE.Vector3(Math.cos(SV.yaw), 0, -Math.sin(SV.yaw)); const np = SV.pos.clone().addScaledVector(fw, f * 1.5 * dt).addScaledVector(rt, st * 1.5 * dt); if (inFlat(np.x, -np.z)) SV.pos.copy(np); }
  if (SV.glide) { const g = SV.glide; g.t = Math.min(1, g.t + dt / g.dur); const e2 = ease(g.t); SV.pos.lerpVectors(g.from, g.to, e2); SV.yaw = g.y0 + (g.y1 - g.y0) * e2; SV.pitch = g.p0 + (g.p1 - g.p0) * e2; if (g.t >= 1) SV.glide = null; }
  camera.position.copy(SV.pos); camera.rotation.set(SV.pitch, SV.yaw, 0, 'YXZ');
  if (camera.fov !== SV.fov) { camera.fov = SV.fov; camera.updateProjectionMatrix(); }
  if ((svRoomT += dt) > 0.25) { svRoomT = 0; const r = roomAt(SV.pos.x, -SV.pos.z); if (SV.lock && SV.pos.distanceTo(SV.lock) > 0.05 && !SV.glide) SV.lock = null; if (r && r.key !== S.room && !SV.lock) { S.room = r.key; svUI(); } drawMini(); }
}
function setView2d(walk, orbit) {
  if (!walk && !orbit && SV.orbit) SV.orbit = false;
  if (walk && SV.orbit) { const d = controls.target.clone().sub(camera.position); SV.yaw = Math.atan2(-d.x, -d.z); SV.pitch = -0.08; SV.orbit = false; SV.pos.set(controls.target.x, EYE, controls.target.z); }
  SV.orbit = !!orbit; SV.on = walk; controls.enabled = !walk; stageEl.classList.toggle('walk', walk);
  $('vWalk').setAttribute('aria-pressed', String(walk)); $('vOrbit').setAttribute('aria-pressed', String(!!orbit)); $('vDoll').setAttribute('aria-pressed', String(!walk && !orbit));
  $('pad').hidden = !walk;
  if (orbit) {   // the whole flat turns around the spot you were standing on
    const t = new THREE.Vector3(SV.pos.x, 0.9, SV.pos.z), back = new THREE.Vector3(Math.sin(SV.yaw), 0, Math.cos(SV.yaw));
    // the camera stays above the walls (3.3 m up or more) looking down at your spot, so no wall gets in the way as it turns
    camera.fov = 60; camera.updateProjectionMatrix(); controls.minDistance = 3.0; controls.maxDistance = 10; controls.maxPolarAngle = 0.82;
    camera.position.copy(t).addScaledVector(back, 2.4).add(new THREE.Vector3(0, 3.0, 0)); controls.target.copy(t); controls.update();
    cursor.visible = true; cursor.position.set(t.x, 0.012, t.z);
  } else if (!walk) { camera.fov = 55; camera.updateProjectionMatrix(); controls.minDistance = 1; controls.maxDistance = 40; controls.maxPolarAngle = Math.PI; camera.position.set(9.5, 13, 11); controls.target.set(3.4, 0.6, 4.3); controls.update(); cursor.visible = false; }
  $('room').textContent = walk ? (ROOMS.find((r) => r.key === S.room)?.name || '') : '';
  applyLayers(); drawMini();
}
// room and viewpoint chips
function svUI() {
  const rooms = $('rooms'), vs = $('views');
  rooms.replaceChildren(...ROOMS.map((r) => { const b = document.createElement('button'); b.textContent = r.name; b.setAttribute('aria-pressed', String(S.room === r.key)); b.onclick = () => { if (!SV.on) setView2d(true); S.room = r.key; const f = viewsIn(r.key)[0]; if (f) svGo(f[0]); svUI(); }; return b; }));
  vs.replaceChildren(...viewsIn(S.room).map(([k, v]) => { const b = document.createElement('button'); b.textContent = v.label; b.setAttribute('aria-pressed', String(viewKey === k)); b.onclick = () => { if (!SV.on) setView2d(true); svGo(k); }; return b; }));
  $('room').textContent = SV.on ? (ROOMS.find((r) => r.key === S.room)?.name || '') : '';
  saveS();
}
// the little map: rooms, viewpoints, you and where you look
const mm = $('minimap'), mg = mm.getContext('2d'), MM = { s: 0, ox: 0, oy: 0 };
function drawMini() {
  const W = mm.width, H2 = mm.height, s = Math.min((W - 24) / 6.81, (H2 - 24) / 8.68), ox = (W - 6.81 * s) / 2, oy = 12;
  Object.assign(MM, { s, ox, oy });
  const px = (X) => ox + X * s, py = (Y) => oy - Y * s;
  mg.clearRect(0, 0, W, H2);
  for (const r of ROOMS) {
    const [x0, x1, y0, y1] = r.box, sel = r.key === S.room;
    mg.fillStyle = sel ? 'rgba(224,138,74,0.22)' : 'rgba(255,255,255,0.06)'; mg.fillRect(px(x0), py(y0), (x1 - x0) * s, (y0 - y1) * s);
    mg.strokeStyle = sel ? '#e08a4a' : '#6f8277'; mg.lineWidth = 3; mg.strokeRect(px(x0), py(y0), (x1 - x0) * s, (y0 - y1) * s);
    mg.fillStyle = sel ? '#ffd9b8' : '#b9c2bb'; mg.font = 'bold 22px system-ui, sans-serif'; mg.textAlign = 'center'; mg.fillText(r.name, px(r.at[0]), py(r.at[1]) + 8);
  }
  for (const v of Object.values(views)) { mg.fillStyle = v.room === S.room ? '#e08a4a' : '#8fa097'; mg.beginPath(); mg.arc(px(v.pos[0]), py(v.pos[1]), 6, 0, Math.PI * 2); mg.fill(); }
  if ((SV.on || SV.orbit) && !inXR) {
    const X = SV.pos.x, Y = -SV.pos.z, half = THREE.MathUtils.degToRad(SV.fov) * 0.5 * (innerWidth / innerHeight), a = Math.PI / 2 + SV.yaw;   // view cone: yaw 0 looks north (up the map)
    mg.fillStyle = 'rgba(127,209,255,0.28)'; mg.beginPath(); mg.moveTo(px(X), py(Y)); mg.arc(px(X), py(Y), 60, -a - Math.min(half, 1.2), -a + Math.min(half, 1.2)); mg.closePath(); mg.fill();
    mg.fillStyle = '#7fd1ff'; mg.strokeStyle = '#0b2530'; mg.lineWidth = 3; mg.beginPath(); mg.arc(px(X), py(Y), 10, 0, Math.PI * 2); mg.fill(); mg.stroke();
  }
}
mm.addEventListener('click', (e) => {
  const r = mm.getBoundingClientRect(), cx = (e.clientX - r.left) * mm.width / r.width, cy = (e.clientY - r.top) * mm.height / r.height;
  const X = (cx - MM.ox) / MM.s, Y = -(cy - MM.oy) / MM.s;
  let best = null, bd = 0.35; for (const [k, v] of Object.entries(views)) { const d = Math.hypot(v.pos[0] - X, v.pos[1] - Y); if (d < bd) { bd = d; best = k; } }
  if (SV.orbit && inFlat(X, Y)) { orbitTo(X, Y); return; }
  if (!SV.on) setView2d(true);
  if (best) svGo(best); else if (inFlat(X, Y)) { svGlideTo(X, Y); const rm = roomAt(X, Y); if (rm) S.room = rm.key; svUI(); }
});
// in Orbit, a click (not a drag) on a floor moves the centre the flat turns around
function orbitTo(X, Y) {
  const nt = new THREE.Vector3(X, 0.9, -Y), off = nt.clone().sub(controls.target);
  controls.target.add(off); camera.position.add(off); controls.update(); SV.pos.set(X, EYE, -Y); cursor.position.set(X, 0.012, -Y);
  const r = roomAt(X, Y); if (r) { S.room = r.key; svUI(); } drawMini();
}
let obDown = null;
cvs.addEventListener('pointerdown', (e) => { if (SV.orbit) obDown = { x: e.clientX, y: e.clientY }; });
cvs.addEventListener('pointerup', (e) => {
  if (!SV.orbit || !obDown) return; const moved = Math.abs(e.clientX - obDown.x) + Math.abs(e.clientY - obDown.y); obDown = null;
  if (moved < 6) { const t = svPick(e.clientX, e.clientY); if (t) orbitTo(t.X, t.Y); }
});
// on-screen walk and turn buttons for touch screens: hold to move
for (const b of document.querySelectorAll('#pad button')) {
  const k = b.dataset.k, on = (e) => { e.preventDefault(); SV.glide = null; SV.keys.add(k); hideHint(); }, off = () => SV.keys.delete(k);
  b.addEventListener('pointerdown', on); for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) b.addEventListener(ev, off);
}
// finishes and layout sheet
function syncFinSheet() {
  const body = $('finBody'); if (!body || $('finSheet').hidden) return;
  const group = (title, items) => { const h = document.createElement('h3'); h.textContent = title; const d = document.createElement('div'); d.className = 'opts'; d.append(...items); return [h, d]; };
  const chip = (label, on, fn, sw) => { const b = document.createElement('button'); b.setAttribute('aria-pressed', String(on)); if (sw) { const i = document.createElement('i'); i.className = 'sw'; i.style.background = sw; b.append(i); } b.append(label); b.onclick = fn; return b; };
  const nodes = [];
  for (const key of [...FIN_KEYS, ...LAY_KEYS]) {
    const o = XRD.options.find((x) => x.key === key); if (!o || (key === 'screen' && OPT.kitchen !== 'galley')) continue;
    nodes.push(...group(TITLE[key] || o.title, o.values.map((v) => chip(v.label, OPT[key] === v.v, () => setOpt(key, v.v), v.sw))));
  }
  nodes.push(...group('Light', [chip('Daylight', S.light === 'day', () => { S.light = 'day'; applyLayers(); }), chip('Evening: plan lights on', S.light === 'evening', () => { S.light = 'evening'; applyLayers(); })]));
  nodes.push(...group('Electrical points', Object.entries(ELECN).map(([k, l]) => chip(l, S.elec === k, () => { S.elec = k; applyLayers(); }))));
  body.replaceChildren(...nodes);
}
function toggleSheet(id, btn) { for (const [sid, bid] of [['finSheet', 'finBtn'], ['xrSheet', 'xrBtn']]) { const open = sid === id && $(sid).hidden; $(sid).hidden = !open; $(bid).setAttribute('aria-expanded', String(open)); } syncFinSheet(); }
$('finBtn').onclick = () => toggleSheet('finSheet'); $('xrBtn').onclick = () => toggleSheet('xrSheet');
for (const b of document.querySelectorAll('[data-close]')) b.onclick = () => toggleSheet(null);
$('vWalk').onclick = () => setView2d(true); $('vOrbit').onclick = () => setView2d(false, true); $('vDoll').onclick = () => setView2d(false);
let hintT = setTimeout(hideHint, 9000);
function hideHint() { $('hint').classList.add('gone'); clearTimeout(hintT); }

// ------------------------------------------------------------------ boot
let META = { v: '0' };
(async () => {
  try {
    const meta = await fetch('model/meta.json', { cache: 'no-cache' }).then((r) => r.json()).catch(() => ({ v: '0' }));
    META = meta;
    await loadModel();
    views = await fetch('model/scene.json?v=' + META.v).then((r) => r.json()).then((j) => j.views).catch(() => ({}));
  } catch (e) { $('status').textContent = 'The model did not load: ' + (e.message || e); return; }
  showLayoutCode();
  const xr = navigator.xr;
  const [ar, vr] = xr ? await Promise.all([xr.isSessionSupported('immersive-ar').catch(() => false), xr.isSessionSupported('immersive-vr').catch(() => false)]) : [false, false];
  $('btnAR').disabled = !ar; $('btnVR').disabled = !vr;
  $('status').textContent = ar || vr ? 'Headset ready: press Headset.' : 'Walk through: drag, click, explore.';
  $('bar').hidden = true;
  document.body.classList.add('ready');
  if (ar || vr) toggleSheet('xrSheet');
  svUI(); svGo(views[S.room] ? viewKey : 'door'); SV.glide && (SV.glide.t = 1); setView2d(true);
  $('btnAR').addEventListener('click', () => start(true));
  $('btnVR').addEventListener('click', () => start(false));
})();
