// Flat 202 headset viewer: WebXR passthrough (Quest Browser) with two-corner alignment saved as a persistent anchor,
// an in-headset menu, movable furniture (writes Studio layout codes), a tape measure and labelled electrical points.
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

// inside wall corners you can touch, from the 24 Oct 2026 tape measurements (plans/electrical.py)
const CORNERS = [
  { name: 'Front-door corner', hint: 'kitchen wall meets the stair-side wall, beside the front door', X: 6.81, Y: 0.0 },
  { name: 'Living-room far corner', hint: 'TV wall meets the stair-side wall', X: 6.81, Y: -8.47 },
  { name: 'Kitchen corner', hint: 'hob wall meets the kitchen wall (touch above the counter)', X: 3.86, Y: 0.0 },
  { name: 'Bedroom corner by the bathroom', hint: 'window wall meets the bathroom wall', X: 0.0, Y: -1.40 },
  { name: 'Bedroom corner by the balcony', hint: 'window wall meets the balcony-side wall', X: 0.0, Y: -5.45 },
];
// rough room outlines for the little map on the menu
const ROOMS2D = [[0, 3.40, 0, -1.28], [0, 3.52, -1.40, -5.45], [3.86, 6.81, 0, -5.68], [3.80, 6.81, -5.68, -8.47], [2.07, 3.57, -5.68, -8.68]];
const ROOMS = [['door', 'Front door'], ['C', 'Dining'], ['lSofa', 'Living room'], ['bBed', 'Bedroom'], ['bath', 'Bathroom'], ['balcony', 'Balcony']];
const WALLN = { occlude: 'Hidden', ghost: 'Ghost', solid: 'Solid', off: 'Off' };
const ELECN = { off: 'Off', points: 'Points', labels: 'Labels' };

const S = Object.assign({ walls: 'occlude', floor: true, builtins: true, furniture: true, elec: 'off', see: 1, ca: 0, cb: 1 }, store.get('settings', {}));
const saveS = () => store.set('settings', S);

// ------------------------------------------------------------------ renderer, scene
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.xr.enabled = true;
renderer.xr.setReferenceSpaceType('local-floor');
$('stage').appendChild(renderer.domElement);

const scene = new THREE.Scene();
const PREVIEW_BG = new THREE.Color('#1d2621'), VR_BG = new THREE.Color('#cfe0e6');
scene.background = PREVIEW_BG;
const camera = new THREE.PerspectiveCamera(55, innerWidth / innerHeight, 0.03, 300);
camera.position.set(9.5, 13, 11);
scene.add(camera);
const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(3.4, 0.6, 4.3);
controls.update();
addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); });

scene.add(new THREE.HemisphereLight('#fff8ee', '#8c8174', 1.7));
const sun = new THREE.DirectionalLight('#fff1dc', 1.6);
sun.position.set(-4, 9, 6);
scene.add(sun);

const world = new THREE.Group();   // the flat; in passthrough this is what the alignment moves
scene.add(world);

// ------------------------------------------------------------------ text sprites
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

// ------------------------------------------------------------------ model
const layers = { structure: [], ceiling: [], floor: [], builtins: [], furniture: [], elec: [] };
const pieces = [];               // movable pivots (userData.piece = Studio layout id)
const home = new Map();          // original pivot transforms
let ORIG_LAYOUT = {}, house = null, outside = null, elecGroup = null;
const labels = new THREE.Group(); labels.name = 'Electrical labels'; world.add(labels);
const ELEC_COL = { sb: '#2f5d8a', board: '#a8262c', ceil: '#c48414', other: '#347848' };

const nm = (o) => o.name.replace(/_/g, ' ');   // GLTFLoader turns spaces in names into underscores
function topGroup(o) { let p = o; while (p.parent && nm(p.parent) !== 'Flat 202') p = p.parent; return p; }
function pieceOf(o) { for (let p = o; p; p = p.parent) if (p.userData && p.userData.piece) return p; return null; }

async function loadModel() {
  const meta = await fetch('model/meta.json', { cache: 'no-cache' }).then((r) => r.json()).catch(() => ({ v: '0' }));
  try { const m = /F202:([A-Za-z0-9+/=]+)/.exec(meta.layout || ''); if (m) ORIG_LAYOUT = JSON.parse(atob(m[1])); } catch (e) { ORIG_LAYOUT = {}; }
  const loader = new GLTFLoader();
  const gltf = await loader.loadAsync('model/house.glb?v=' + meta.v, (e) => {
    if (e.lengthComputable) { const p = Math.round(100 * e.loaded / e.total); $('pct').textContent = p + '%'; $('barFill').style.width = p + '%'; }
  });
  house = gltf.scene;
  world.add(house);
  house.traverse((o) => {
    if (o.userData.piece && !pieces.includes(o)) { pieces.push(o); home.set(o, { p: o.position.clone(), r: o.rotation.y }); }
    if (!o.isMesh) return;
    let mat = o.material.clone();
    if (mat.transmission > 0) { mat.transmission = 0; mat.transparent = true; mat.opacity = Math.min(mat.opacity, 0.35); }   // glass: no extra render pass on the headset
    o.material = mat;
    o.userData.base = { t: mat.transparent, o: mat.opacity, dw: mat.depthWrite };
    const top = nm(topGroup(o));
    let renovated = false; for (let p = o; p && p !== house; p = p.parent) if (/renovated/i.test(p.name)) renovated = true;
    if (top === 'Electrical points') layers.elec.push(o);
    else if (top === 'Floors') layers.floor.push(o);
    else if (top === 'Architecture' && !renovated) (/Ceiling.slab/.test(o.name) ? layers.ceiling : layers.structure).push(o);
    else if (pieceOf(o)) layers.furniture.push(o);
    else layers.builtins.push(o);
  });
  elecGroup = house.getObjectByName('Electrical_points');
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
    s.userData.draw();
    const pos = P2T(e.X, e.Y, e.Z);
    if (e.ceil) pos.y -= 0.14; else if ('nx' in e) pos.add(new THREE.Vector3(e.nx, 0, -e.ny).multiplyScalar(0.07)).add(new THREE.Vector3(0, 0.09, 0));
    s.position.copy(pos);
    labels.add(s);
  }
  applyLayers();
  window.__xrTest && (window.__xrTest.layers = Object.fromEntries(Object.entries(layers).map(([k, v]) => [k, v.length])));
  return meta;
}

function setMat(o, opacityMul, forceTransparent) {
  const m = o.material, b = o.userData.base;
  m.colorWrite = true; o.renderOrder = 0;
  m.opacity = b.o * opacityMul; m.transparent = b.t || forceTransparent || opacityMul < 1;
  m.depthWrite = opacityMul < 1 ? false : b.dw; m.needsUpdate = true;
}
let isAR = false, inXR = false;
function applyLayers() {
  const walls = !inXR ? 'solid' : (!isAR && S.walls === 'occlude') ? 'solid' : S.walls;
  for (const o of layers.structure) {
    o.visible = walls !== 'off';
    if (walls === 'occlude') { o.material.colorWrite = false; o.material.depthWrite = true; o.material.transparent = false; o.renderOrder = -1; o.material.needsUpdate = true; }
    else setMat(o, walls === 'ghost' ? 0.22 : 1, walls === 'ghost');
  }
  for (const o of layers.ceiling) o.visible = inXR && !isAR && walls === 'solid';
  for (const o of layers.floor) { o.visible = S.floor; setMat(o, S.see, false); }
  for (const o of layers.builtins) { o.visible = S.builtins; setMat(o, S.see, false); }
  for (const o of layers.furniture) { o.visible = S.furniture; setMat(o, S.see, false); }
  if (elecGroup) elecGroup.visible = S.elec !== 'off';
  labels.visible = S.elec === 'labels';
  if (outside) outside.visible = inXR && !isAR;
  scene.background = inXR ? (isAR ? null : VR_BG) : PREVIEW_BG;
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
const PW = 900, PH = 1180;
const pc = document.createElement('canvas'); pc.width = PW; pc.height = PH;
const pg = pc.getContext('2d');
const panelTex = new THREE.CanvasTexture(pc); panelTex.colorSpace = THREE.SRGBColorSpace;
const panel = new THREE.Mesh(new THREE.PlaneGeometry(0.54, 0.54 * PH / PW), new THREE.MeshBasicMaterial({ map: panelTex, transparent: true, depthTest: false, toneMapped: false }));
panel.renderOrder = 1000; panel.visible = false; panel.name = 'Menu';
scene.add(panel);
let page = 'main', btns = [], hover = null, mode = 'menu', status = '', aligned = false, roomIdx = 0;

function pageButtons() {
  const B = (id, label, on) => ({ id, label, on });
  if (page === 'align') return [B('swapA', 'Change corner A'), B('swapB', 'Change corner B'), B('cancel', 'Cancel')];
  if (page === 'aligned') return [B('adjust', 'Fine-tune'), B('done', 'Done')];
  if (page === 'adjust') return [B('doneAdj', 'Done: save alignment'), B('undoAdj', 'Undo fine-tune')];
  const L = isAR ? [B('align', 'Align to the flat', mode === 'align'), B('adjust', 'Fine-tune alignment', mode === 'adjust')]
                 : [B('room', 'Go to: ' + ROOMS[roomIdx][1]), B('roomNext', 'Next room')];
  return L.concat([
    B('walls', 'Walls: ' + WALLN[S.walls]), B('floor', 'New floor: ' + (S.floor ? 'On' : 'Off'), S.floor),
    B('builtins', 'Built-ins: ' + (S.builtins ? 'On' : 'Off'), S.builtins), B('furniture', 'Furniture: ' + (S.furniture ? 'On' : 'Off'), S.furniture),
    B('elec', 'Electrical: ' + ELECN[S.elec], S.elec !== 'off'), B('see', 'Solidity: ' + Math.round(S.see * 100) + '%'),
    B('move', 'Move furniture', mode === 'move'), B('measure', 'Tape measure', mode === 'measure'),
    B('undo', 'Undo move'), B('reset', 'Reset furniture'),
    B('close', 'Hide menu (B/Y)'), B('exit', 'Exit'),
  ]);
}
function wrap(g, text, x, y, maxW, lh) {
  for (const para of String(text).split('\n')) {
    let line = '';
    for (const w of para.split(' ')) { const t = line ? line + ' ' + w : w; if (g.measureText(t).width > maxW && line) { g.fillText(line, x, y); y += lh; line = w; } else line = t; }
    g.fillText(line, x, y); y += lh;
  }
  return y;
}
function drawMap(g, x, y, w, h) {
  const sx = w / 7.4, s = Math.min(sx, h / 9.2), ox = x + (w - 6.81 * s) / 2, oy = y + 0.3 * s;
  const px = (X) => ox + X * s, py = (Y) => oy - Y * s;
  g.strokeStyle = '#6f8277'; g.lineWidth = 3;
  for (const [x0, x1, y0, y1] of ROOMS2D) g.strokeRect(px(x0), py(y0), (x1 - x0) * s, (y0 - y1) * s);
  CORNERS.forEach((c, i) => {
    const sel = i === S.ca ? 'A' : i === S.cb ? 'B' : '';
    g.fillStyle = sel ? '#e08a4a' : '#9fb0a6'; g.beginPath(); g.arc(px(c.X), py(c.Y), sel ? 15 : 9, 0, Math.PI * 2); g.fill();
    if (sel) { g.fillStyle = '#fff'; g.font = 'bold 30px system-ui, sans-serif'; g.fillText(sel, px(c.X) + (c.X > 3 ? -42 : 20), py(c.Y) + (c.Y > -1 ? 34 : -10)); }
  });
}
function drawPanel() {
  const g = pg; g.clearRect(0, 0, PW, PH);
  pill(g, 0, 0, PW, PH, 40, 'rgba(29,38,33,0.94)');
  g.fillStyle = '#f4efe6'; g.font = 'bold 50px system-ui, sans-serif'; g.fillText(page === 'main' ? 'Flat 202' : page === 'adjust' ? 'Fine-tune alignment' : 'Align to the flat', 40, 78);
  g.font = '30px system-ui, sans-serif'; g.fillStyle = '#b9c2bb';
  let y = 126;
  if (page === 'align' || page === 'aligned') {
    const A = CORNERS[S.ca], Bc = CORNERS[S.cb];
    g.fillStyle = '#ffd9b8'; g.font = 'bold 32px system-ui, sans-serif';
    y = wrap(g, page === 'aligned' ? 'Aligned.' : alignState.step === 0 ? 'Step 1 of 2: corner A' : 'Step 2 of 2: corner B', 40, y, PW - 80, 42);
    g.fillStyle = '#e6ece8'; g.font = '30px system-ui, sans-serif';
    y = wrap(g, page === 'aligned' ? status : `Put the orange dot on the ${(alignState.step === 0 ? A : Bc).name.toLowerCase()} (${(alignState.step === 0 ? A : Bc).hint}) and pull the trigger.`, 40, y, PW - 80, 40);
    drawMap(g, 40, y + 10, PW - 80, 470); y += 500;
  } else if (page === 'adjust') {
    g.fillStyle = '#e6ece8';
    y = wrap(g, 'Left stick: slide the model. Right stick left and right: turn it. Right stick up and down: raise or lower the floor. The orange poles should sit on the real corners.', 40, y, PW - 80, 40);
  } else {
    y = wrap(g, status || (isAR ? (aligned ? 'Aligned to the flat.' : 'Not aligned yet: choose Align to the flat.') : 'Left stick to walk, right stick to turn.'), 40, y, PW - 80, 40);
  }
  y += 18;
  btns = [];
  const list = pageButtons(), cw = (PW - 40 * 2 - 20) / 2, bh = 82;
  list.forEach((b, i) => {
    const x = 40 + (i % 2) * (cw + 20), by = y + Math.floor(i / 2) * (bh + 16);
    pill(g, x, by, cw, bh, 18, b.id === hover ? '#e08a4a' : b.on ? '#3f6b47' : '#33423a');
    g.fillStyle = b.id === hover ? '#1b1b1b' : '#f4efe6'; g.font = 'bold 32px system-ui, sans-serif';
    g.fillText(fitText(g, b.label, cw - 36), x + 20, by + 52);
    btns.push({ ...b, x, y: by, w: cw, h: bh });
  });
  panelTex.needsUpdate = true;
}
function placePanel() {
  const xc = renderer.xr.getCamera(), p = new THREE.Vector3(), d = new THREE.Vector3();
  xc.getWorldPosition(p); xc.getWorldDirection(d); d.y = 0; d.normalize();
  panel.position.copy(p).addScaledVector(d, 0.62); panel.position.y = p.y - 0.12;
  panel.lookAt(p.x, panel.position.y, p.z);
  panel.visible = true; drawPanel();
}

// ------------------------------------------------------------------ controllers
const ray = new THREE.Raycaster();
const tmpM = new THREE.Matrix4(), V = () => new THREE.Vector3();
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
  return { dist: h.distance, btn: btns.find((b) => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) || null };
}
function pulse(c) { try { c.userData.src?.gamepad?.hapticActuators?.[0]?.pulse(0.4, 25); } catch (e) { /* no haptics */ } }

function onSelect(e) {
  const c = e.target; if (!c.userData.src) return;
  window.__xrTest && window.__xrTest.selects++;
  const h = panelHit(c);
  if (h && h.btn) { pulse(c); click(h.btn.id); return; }
  if (h && mode === 'menu') return;   // in align, measure and move modes only a button on the menu takes the trigger
  if (!panel.visible && mode === 'menu') { placePanel(); return; }   // hands have no B/Y button: a pinch brings the menu back
  if (mode === 'align') return alignPoint(c);
  if (mode === 'measure') return measurePoint(c);
  if (mode === 'move') return grab(c);
}
function onSelectEnd(e) { if (grabbed && grabbed.c === e.target) release(); }

// ------------------------------------------------------------------ alignment
const alignState = { step: 0, ra: null };
const corners3 = new THREE.Group(); corners3.visible = false; world.add(corners3);
CORNERS.forEach((c) => { const m = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 2.6, 8), new THREE.MeshBasicMaterial({ color: '#ff7a3d', depthTest: false, transparent: true, opacity: 0.9 })); m.renderOrder = 998; m.position.copy(P2T(c.X, c.Y, 1.3)); corners3.add(m); });
let anchor = null, pendingAnchor = false, adjustBefore = null;

function startAlign() { mode = 'align'; page = 'align'; alignState.step = 0; alignState.ra = null; anchor = null; corners3.visible = true; drawPanel(); }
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
  world.quaternion.copy(q); world.position.set(midR.x - midM.x, world.position.y, midR.z - midM.z);
  const err = vr.length() - vm.length();
  status = `Corners ${vm.length().toFixed(2)} m apart on the plan, ${vr.length().toFixed(2)} m measured (${Math.abs(err * 100).toFixed(0)} cm ${err >= 0 ? 'longer' : 'shorter'}). The orange poles should stand on the real corners.`;
  mode = 'menu'; page = 'aligned'; aligned = true; pendingAnchor = true; saveS(); drawPanel();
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
function startAdjust() { mode = 'adjust'; page = 'adjust'; anchor = null; corners3.visible = true; adjustBefore = { p: world.position.clone(), q: world.quaternion.clone() }; drawPanel(); }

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
function dragUpdate(dt) {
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
  measLabel.userData.draw(meas.a.distanceTo(meas.b)); measLabel.visible = true;
}

// ------------------------------------------------------------------ hint under the view (head-locked)
const hint = labelSprite((g, w, h, text) => { if (!text) return; g.font = '34px system-ui, sans-serif'; pill(g, 0, 0, w, h, 26, 'rgba(18,24,21,0.82)'); g.fillStyle = '#f4efe6'; wrap(g, text, 26, 52, w - 52, 42); }, 900, 140, 0.42, false);
hint.renderOrder = 1003; hint.position.set(0, -0.2, -0.75); hint.visible = false; camera.add(hint);
let hintText = null;
function setHint(t) { if (t === hintText) return; hintText = t; hint.visible = !!t; hint.userData.draw(t); }
function currentHint() {
  if (mode === 'align') return alignState.step === 0 ? `Orange dot on corner A (${CORNERS[S.ca].name}), then trigger.` : `Now corner B (${CORNERS[S.cb].name}), then trigger.`;
  if (mode === 'adjust') return 'Sticks to fine-tune. Press B/Y for the menu, then Done.';
  if (mode === 'move') return grabbed ? 'Move the controller to slide it. Stick left/right turns it. A/X turns it 90°.' : 'Point at a piece and hold the trigger to move it.';
  if (mode === 'measure') return !meas || meas.done ? 'Dot on the first point, trigger. Then the second point.' : 'Dot on the second point, trigger.';
  return null;
}

// ------------------------------------------------------------------ menu actions
function click(id) {
  const cyc = (list, v) => list[(list.indexOf(v) + 1) % list.length];
  switch (id) {
    case 'align': startAlign(); break;
    case 'swapA': do S.ca = (S.ca + 1) % CORNERS.length; while (S.ca === S.cb); alignState.step = 0; break;
    case 'swapB': do S.cb = (S.cb + 1) % CORNERS.length; while (S.cb === S.ca); if (alignState.step > 1) alignState.step = 1; break;
    case 'cancel': mode = 'menu'; page = 'main'; corners3.visible = false; break;
    case 'done': page = 'main'; corners3.visible = false; break;
    case 'adjust': startAdjust(); break;
    case 'doneAdj': mode = 'menu'; page = 'main'; corners3.visible = false; pendingAnchor = true; status = 'Saving alignment…'; break;
    case 'undoAdj': if (adjustBefore) { world.position.copy(adjustBefore.p); world.quaternion.copy(adjustBefore.q); } break;
    case 'walls': S.walls = cyc(isAR ? ['occlude', 'ghost', 'solid', 'off'] : ['solid', 'ghost', 'off'], S.walls); break;
    case 'floor': S.floor = !S.floor; break;
    case 'builtins': S.builtins = !S.builtins; break;
    case 'furniture': S.furniture = !S.furniture; break;
    case 'elec': S.elec = cyc(['off', 'points', 'labels'], S.elec); break;
    case 'see': S.see = cyc([1, 0.6, 0.3], S.see); break;
    case 'move': mode = mode === 'move' ? 'menu' : 'move'; break;
    case 'measure': mode = mode === 'measure' ? 'menu' : 'measure'; if (mode !== 'measure') { meas = null; measUpdate(); } break;
    case 'undo': { const u = undo.pop(); if (u) { u.piece.position.copy(u.p); u.piece.rotation.y = u.r; saveLayout(); } break; }
    case 'reset': for (const p of pieces) { const h = home.get(p); p.position.copy(h.p); p.rotation.y = h.r; } undo.length = 0; store.set('layout', {}); showLayoutCode(); break;
    case 'room': goTo(ROOMS[roomIdx][0]); break;
    case 'roomNext': roomIdx = (roomIdx + 1) % ROOMS.length; goTo(ROOMS[roomIdx][0]); break;
    case 'close': panel.visible = false; break;
    case 'exit': renderer.xr.getSession()?.end(); break;
  }
  applyLayers(); if (panel.visible) drawPanel();
}
window.__xrTest = { selects: 0, click, S, world, pieces, CORNERS, layoutCode, ctrls, labels, get anchor() { return anchor; }, get hint() { return hintText; }, get mode() { return mode; }, get page() { return page; }, panel, get aligned() { return aligned; }, get status() { return status; } };

// ------------------------------------------------------------------ VR: rooms and walking
let views = {};
function goTo(key) {
  const v = views[key]; if (!v) return;
  const xc = renderer.xr.getCamera(), head = xc.getWorldPosition(V()), d = xc.getWorldDirection(V());
  const pm = P2T(v.pos[0], v.pos[1]), lm = P2T(v.look[0], v.look[1]).sub(pm);
  const phi = heading(d.x, d.z) - heading(lm.x, lm.z);
  world.quaternion.setFromAxisAngle(UP, phi);
  const pr = pm.applyQuaternion(world.quaternion);
  world.position.set(head.x - pr.x, 0, head.z - pr.z);
}
function viewAxes() { const d = renderer.xr.getCamera().getWorldDirection(V()); d.y = 0; d.normalize(); return [d, new THREE.Vector3().crossVectors(d, UP)]; }
function walk(dx, dz, dt) {   // you move dx right and dz forward: the world moves the other way
  const [d, right] = viewAxes();
  world.position.addScaledVector(d, -dz * 1.4 * dt).addScaledVector(right, -dx * 1.4 * dt);
}
function rotateWorldAround(pt, a) { const q = new THREE.Quaternion().setFromAxisAngle(UP, a); world.position.sub(pt).applyQuaternion(q).add(pt); world.quaternion.premultiply(q); }
function cornersMid() { const A = CORNERS[S.ca], B = CORNERS[S.cb]; return world.localToWorld(P2T((A.X + B.X) / 2, (A.Y + B.Y) / 2)); }
function turnAroundHead(a) { const head = renderer.xr.getCamera().getWorldPosition(V()); head.y = 0; rotateWorldAround(head, a); }

// ------------------------------------------------------------------ frame loop
let last = 0;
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
    } else if (!isAR) {
      if (left) walk(sx, -sy, dt);
      else if (Math.abs(ax) > 0.7 && !c.userData.turned) { turnAroundHead(ax > 0 ? -Math.PI / 6 : Math.PI / 6); c.userData.turned = true; }
      else if (Math.abs(ax) < 0.3) c.userData.turned = false;
    }
    c.userData.prev = b;
  }
}
function xrFrame(frame, dt) {
  const ref = renderer.xr.getReferenceSpace();
  if (needPanel) { needPanel = false; placePanel(); if (!isAR) goTo(ROOMS[0][0]); else if (!aligned) goTo('door'); }
  if (pendingAnchor && isAR) makeAnchor(frame);
  if (anchor && mode !== 'adjust' && mode !== 'align') {
    const pose = frame.getPose(anchor.anchorSpace, ref);
    if (pose) { const t = pose.transform; world.position.set(t.position.x, t.position.y, t.position.z); world.quaternion.set(t.orientation.x, t.orientation.y, t.orientation.z, t.orientation.w); }
  }
  poll(dt);
  let newHover = null;
  for (const c of ctrls) {
    if (!c.userData.src) continue;
    const h = panelHit(c);
    let len = h ? h.dist : 3;
    if (h && h.btn) newHover = h.btn.id;
    if (!h && mode === 'move' && !grabbed) { const p = pieceUnder(c); if (p) { hoverPiece = p.piece; len = c.getWorldPosition(V()).distanceTo(p.point); } }
    c.userData.line.scale.z = len;
  }
  if (newHover !== hover) { hover = newHover; if (panel.visible) drawPanel(); }
  if (grabbed) dragUpdate(dt);
  const sel = grabbed ? grabbed.piece : mode === 'move' ? hoverPiece : null;
  box.visible = !!sel; if (sel) { box.setFromObject(sel); }
  if (meas && !meas.done) measUpdate();
  setHint(panel.visible && mode !== 'move' && mode !== 'measure' ? null : currentHint());
}
let needPanel = false;
renderer.setAnimationLoop((t, frame) => {
  const dt = Math.min(0.05, (t - last) / 1000) || 0.016; last = t;
  if (frame) xrFrame(frame, dt); else controls.update();
  renderer.render(scene, camera);
});

// ------------------------------------------------------------------ sessions
async function start(ar) {
  const type = ar ? 'immersive-ar' : 'immersive-vr';
  try {
    const session = await navigator.xr.requestSession(type, { requiredFeatures: ['local-floor'], optionalFeatures: ['anchors', 'hand-tracking', 'hit-test', 'plane-detection', 'bounded-floor'] });
    isAR = ar; inXR = true; mode = 'menu'; page = 'main'; aligned = false; anchor = null; status = '';
    if (!isAR && !outside) loadOutside();
    renderer.setClearColor(0x000000, ar ? 0 : 1);
    if (isAR && S.walls !== 'occlude' && S.walls !== 'ghost') S.walls = 'occlude';
    if (!isAR && S.walls === 'occlude') S.walls = 'solid';
    applyLayers();
    await renderer.xr.setSession(session);
    world.position.set(0, 0, 0); world.quaternion.identity();
    needPanel = true;
    session.addEventListener('end', () => { inXR = false; isAR = false; anchor = null; panel.visible = false; setHint(null); world.position.set(0, 0, 0); world.quaternion.identity(); camera.position.set(9.5, 13, 11); controls.update(); applyLayers(); showLayoutCode(); });
    if (isAR) {
      const h = store.get('anchor', null);
      if (h && session.restorePersistentAnchor) {
        session.restorePersistentAnchor(h).then((a) => { anchor = a; aligned = true; status = 'Back in place from your saved alignment. Choose Align again if it looks off.'; drawPanel(); })
          .catch(() => { store.set('anchor', null); status = 'The saved alignment is gone: choose Align to the flat.'; drawPanel(); });
      }
    }
  } catch (e) { $('msg').hidden = false; $('msg').textContent = 'Could not start: ' + (e.message || e); }
}
async function loadOutside() {
  try { const g = await new GLTFLoader().loadAsync('model/outside.glb?v=' + META.v); outside = g.scene; world.add(outside); applyLayers(); } catch (e) { /* the flat works without its surroundings */ }
}

// ------------------------------------------------------------------ boot
let META = { v: '0' };
(async () => {
  try {
    META = await loadModel();
    views = await fetch('model/scene.json?v=' + META.v).then((r) => r.json()).then((j) => j.views).catch(() => ({}));
  } catch (e) { $('status').textContent = 'The model did not load: ' + (e.message || e); return; }
  showLayoutCode();
  const xr = navigator.xr;
  const [ar, vr] = xr ? await Promise.all([xr.isSessionSupported('immersive-ar').catch(() => false), xr.isSessionSupported('immersive-vr').catch(() => false)]) : [false, false];
  $('btnAR').disabled = !ar; $('btnVR').disabled = !vr;
  $('status').textContent = ar || vr ? 'Ready.' : 'Ready to look at here. To see it in the flat, open this page in the Quest Browser on the headset.';
  $('bar').hidden = true;
  $('btnAR').addEventListener('click', () => start(true));
  $('btnVR').addEventListener('click', () => start(false));
})();
