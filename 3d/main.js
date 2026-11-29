// Прогулка по площадке ТСК: аватар (3-е лицо / 1-е лицо), WASD + мышь, два джойстика на телефоне,
// столкновения с конструкциями (three-mesh-bvh), граница участка.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { MeshBVH } from 'three-mesh-bvh';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
// режим карточки сайта (/3d/model.html): одна площадка посреди двора, своя конструкция, орбитальная камера;
// дальний план (здания, город, деревья за зоной) — панорама из той же сцены Blender на «стене» радиусом CARD.wall
const VIEW = window.__VIEW || null;

const CFG = {
  model: './models/yard.glb.wasm', groundJson: './models/ground/ground.json', groundDir: './models/ground/', variants: './models/variants.json', varDir: './models/variants/', motion: './models/motion.glb.wasm', avatar: './models/avatar.glb.wasm', hedges: './models/hedges.json', leaf: './models/leafcard.png', firs: './models/firs/', ground: './models/ground.webp',
  sky: './models/sky.jpg', env: './models/sky_env.hdr.wasm',
  card: { dir: './models/card/', pad: [70, -19.85], height: 6, wall: 75 },
  // зона с запечённой землёй (координаты three: x, z) — она же граница прогулки
  zone: { x0: -4, x1: 180, z0: -47, z1: 37 }, groundY: 0.0,
  spawn: new THREE.Vector3(70, 0, -6), spawnYaw: 0,         // на дорожке у ТСК 2, лицом к конструкции
  radius: 0.32, height: 1.75, eye: 1.62,
  walk: 1.6, run: 4.2, turnSens: 0.0024,
  bounds: [-2, 178, -45, 35],                                  // [minX, maxX, minZ, maxZ] — граница прогулки
  obstacleMinHeight: 0.28,                                   // ниже — пол (покрытия, дорожки, газон)
};

if (VIEW) { CFG.groundJson = CFG.card.dir + 'ground/ground.json'; CFG.groundDir = CFG.card.dir + 'ground/'; }
const canvas = document.getElementById('c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.AgXToneMapping; renderer.toneMappingExposure = 1.0;
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
const scene = new THREE.Scene();
scene.background = new THREE.Color(0xa9c8e4);
scene.fog = new THREE.Fog(0xcad9e6, 160, 700);
const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 2000);
const pmrem = new THREE.PMREMGenerator(renderer);
const SKY_ROT = window.__SKY_ROT ?? 0;                        // поворот фото-неба (как в Blender)
new HDRLoader().load(CFG.env, t => { t.mapping = THREE.EquirectangularReflectionMapping; const e = pmrem.fromEquirectangular(t).texture; scene.environment = e; scene.environmentIntensity = 0.9; scene.environmentRotation.y = SKY_ROT; t.dispose(); });
new THREE.TextureLoader().load(CFG.sky, t => { t.mapping = THREE.EquirectangularReflectionMapping; t.colorSpace = THREE.SRGBColorSpace; scene.background = t; scene.backgroundRotation.y = SKY_ROT; scene.backgroundIntensity = 1.0; });

scene.add(new THREE.HemisphereLight(0xdfeeff, 0x6b7a55, 0.55));
const sun = new THREE.DirectionalLight(0xffeed1, 2.6);
const SH = matchMedia('(pointer: coarse)').matches ? 2048 : 4096;   // тени конструкций — в реальном времени вокруг игрока
sun.castShadow = true; sun.shadow.mapSize.set(SH, SH); sun.shadow.bias = -0.0003; sun.shadow.normalBias = 0.02;
Object.assign(sun.shadow.camera, { left: -30, right: 30, top: 30, bottom: -30, near: 1, far: 300 });
scene.add(sun, sun.target);
const SUN_DIR = new THREE.Vector3(...(window.__SUN_DIR || [-0.362, 0.766, 0.531])).normalize();

// ---------- запечённая земля зоны (вид сверху из Cycles: покрытия, газон, тени конструкций и деревьев) ----------
const Z = CFG.zone;
// плитки запечённой земли (Cycles, вид сверху; тени деревьев, изгородей, зданий и стационарных конструкций)
const groundTiles = [];
fetch(CFG.groundJson).then(r => r.json()).then(g => {
  const tl = new THREE.TextureLoader(), maxA = renderer.capabilities.getMaxAnisotropy();
  for (const t of g.tiles) {
    const x0 = t.x0, x1 = t.x1, z0 = -t.y1, z1 = -t.y0;
    const tex = tl.load(CFG.groundDir + t.file.replace('.png', '.webp')); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = maxA;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(x1 - x0, z1 - z0).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ map: tex, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
    m.position.set((x0 + x1) / 2, CFG.groundY + 0.01, (z0 + z1) / 2); m.renderOrder = -1; scene.add(m); groundTiles.push(m);
  }
});
const shadowCatch = new THREE.Mesh(new THREE.PlaneGeometry(Z.x1 - Z.x0, Z.z1 - Z.z0).rotateX(-Math.PI / 2),
  new THREE.ShadowMaterial({ opacity: 0.42, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -4 }));
shadowCatch.position.set((Z.x0 + Z.x1) / 2, CFG.groundY + 0.012, (Z.z0 + Z.z1) / 2); shadowCatch.receiveShadow = true; scene.add(shadowCatch);
const inZone = (b, m = 0.5) => b.min.x >= Z.x0 - m && b.max.x <= Z.x1 + m && b.min.z >= Z.z0 - m && b.max.z <= Z.z1 + m;
// покрытия сайта (большие общие сетки газона и дорожек) внутри зоны вырезаем в шейдере — там лежит запечённая земля
function cutZone(mat) {
  const m = mat.clone();
  m.onBeforeCompile = sh => {
    sh.uniforms.uZone = { value: new THREE.Vector4(Z.x0, Z.x1, Z.z0, Z.z1) };
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vZW;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvZW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vZW; uniform vec4 uZone;')
      .replace('void main() {', 'void main() {\nif (vZW.x > uZone.x && vZW.x < uZone.y && vZW.z > uZone.z && vZW.z < uZone.w) discard;');
  };
  m.customProgramCacheKey = () => 'cutZone';
  return m;
}
const overlapsZone = b => !(b.max.x < Z.x0 || b.min.x > Z.x1 || b.max.z < Z.z0 || b.min.z > Z.z1);

// ---------- аватар (временный манекен; в пилоте заменится человеком MakeHuman) ----------
function mannequin() {
  const g = new THREE.Group();
  const skin = new THREE.MeshStandardMaterial({ color: 0xe2b896, roughness: .7 });
  const top = new THREE.MeshStandardMaterial({ color: 0x2f6fb5, roughness: .8 });
  const pants = new THREE.MeshStandardMaterial({ color: 0x1d2230, roughness: .85 });
  const shoe = new THREE.MeshStandardMaterial({ color: 0xf2f2f2, roughness: .6 });
  const part = (geo, mat, x, y, z) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; return m; };
  const torso = part(new THREE.CapsuleGeometry(0.17, 0.42, 6, 12), top, 0, 1.22, 0);
  const head = part(new THREE.SphereGeometry(0.115, 20, 16), skin, 0, 1.66, 0);
  const limb = (r, l, mat) => { const p = new THREE.Group(); const m = part(new THREE.CapsuleGeometry(r, l, 4, 10), mat, 0, -l / 2 - r, 0); p.add(m); return p; };
  const legL = limb(0.075, 0.72, pants), legR = limb(0.075, 0.72, pants);
  legL.position.set(-0.1, 0.92, 0); legR.position.set(0.1, 0.92, 0);
  for (const L of [legL, legR]) L.add(part(new THREE.BoxGeometry(0.11, 0.08, 0.24), shoe, 0, -0.9, 0.05));
  const armL = limb(0.055, 0.52, top), armR = limb(0.055, 0.52, top);
  armL.position.set(-0.24, 1.45, 0); armR.position.set(0.24, 1.45, 0);
  g.add(torso, head, legL, legR, armL, armR);
  g.userData = { legL, legR, armL, armR, head };
  return g;
}
const avatar = new THREE.Group(); avatar.rotation.y = Math.PI; scene.add(avatar);
const dummy = mannequin(); avatar.add(dummy);                 // пока грузится человек
// человек MakeHuman (MPFB) со скелетом; шаг — процедурно поворотами костей
const RIG = { ok: false, bones: {}, base: {} };
// пары «кость MPFB ← кость Mixamo», с дочерними костями для направления (родители раньше детей)
const MOCAP_MAP = [
  ['root', 'Hips'],
  ['spine05', 'Spine', 'spine03', 'Spine1'], ['spine03', 'Spine1', 'spine01', 'Spine2'], ['spine01', 'Spine2', 'neck01', 'Neck'],
  ['neck01', 'Neck', 'head', 'Head'], ['head', 'Head'],
  ['clavicle.L', 'LeftShoulder', 'upperarm01.L', 'LeftArm'], ['upperarm01.L', 'LeftArm', 'lowerarm01.L', 'LeftForeArm'],
  ['lowerarm01.L', 'LeftForeArm', 'wrist.L', 'LeftHand'], ['wrist.L', 'LeftHand', 'finger3-1.L', 'LeftHandMiddle1'],
  ['clavicle.R', 'RightShoulder', 'upperarm01.R', 'RightArm'], ['upperarm01.R', 'RightArm', 'lowerarm01.R', 'RightForeArm'],
  ['lowerarm01.R', 'RightForeArm', 'wrist.R', 'RightHand'], ['wrist.R', 'RightHand', 'finger3-1.R', 'RightHandMiddle1'],
  ['upperleg01.L', 'LeftUpLeg', 'lowerleg01.L', 'LeftLeg'], ['lowerleg01.L', 'LeftLeg', 'foot.L', 'LeftFoot'], ['foot.L', 'LeftFoot', 'toe3-1.L', 'LeftToeBase'],
  ['upperleg01.R', 'RightUpLeg', 'lowerleg01.R', 'RightLeg'], ['lowerleg01.R', 'RightLeg', 'foot.R', 'RightFoot'], ['foot.R', 'RightFoot', 'toe3-1.R', 'RightToeBase'],
];
const BONES = [...new Set(['upperleg01.L', 'upperleg01.R', 'lowerleg01.L', 'lowerleg01.R', 'foot.L', 'foot.R', 'upperarm01.L', 'upperarm01.R', 'lowerarm01.L', 'lowerarm01.R', 'spine03', 'pelvis.L', 'root',
  ...MOCAP_MAP.flatMap(m => [m[0], m[2]]).filter(Boolean)])];
function loadAvatar(loader) {
  loader.load(CFG.avatar, g => {
    const h = g.scene; h.traverse(o => { if (o.isMesh) { o.castShadow = true; o.frustumCulled = false; } if (o.isBone) { const k = BONES.find(n => n.replace(/[.\s]/g, '') === o.name.replace(/[.\s]/g, '')); if (k) { RIG.bones[k] = o; RIG.base[k] = o.quaternion.clone(); } } });
    const bb = new THREE.Box3().setFromObject(h); window.__avatarH = bb.max.y - bb.min.y;
    h.traverse(o => { if (!o.isMesh) return; for (const m of [].concat(o.material)) if (m) {   // MPFB отдаёт всё как BLEND — иначе тело «просвечивает» сквозь одежду
      m.side = THREE.DoubleSide;
      if (/eyebrow|eyelash/i.test(m.name)) { m.transparent = true; m.depthWrite = false; o.renderOrder = 2; }
      else if (/short0|hair/i.test(m.name)) { m.transparent = false; m.alphaTest = 0.5; }
      else { m.transparent = false; m.alphaTest = 0.5; m.depthWrite = true; }
      // футболку чуть «подтягиваем» к камере по глубине: на пояснице брюки на сантиметр-другой пробивали её
      if (/shirt|polo|tee|t-shirt/i.test(m.name)) { m.polygonOffset = true; m.polygonOffsetFactor = -2; m.polygonOffsetUnits = -6000; }
    } });
    dressUp(h);
    avatar.remove(dummy); avatar.add(h); RIG.ok = true; RIG.root = h; window.__rigBones = Object.keys(RIG.bones); tryBind();
  });
}
// ---------- одежда без дыр: брюки под футболкой и верх ботинок под брюками утапливаем внутрь,
// швы (вершины в одной точке) получают одинаковые веса скелета — тогда при ходьбе они не расходятся ----------
function floatPos(g) {
  const a = g.attributes.position; if (a.array instanceof Float32Array && !a.normalized) return a;
  const f = new Float32Array(a.count * 3); for (let i = 0; i < a.count; i++) { f[i * 3] = a.getX(i); f[i * 3 + 1] = a.getY(i); f[i * 3 + 2] = a.getZ(i); }
  const b = new THREE.BufferAttribute(f, 3); g.setAttribute('position', b); return b;
}
function weldSkin(m) {
  const g = m.geometry, p = g.attributes.position, si = g.attributes.skinIndex, sw = g.attributes.skinWeight; if (!si || !sw) return;
  const first = new Map(); let n = 0;
  for (let i = 0; i < p.count; i++) {
    const k = Math.round(p.getX(i) * 2e4) + ',' + Math.round(p.getY(i) * 2e4) + ',' + Math.round(p.getZ(i) * 2e4);
    const j = first.get(k); if (j === undefined) { first.set(k, i); continue; }
    for (let c = 0; c < 4; c++) { si.setComponent(i, c, si.getComponent(j, c)); sw.setComponent(i, c, sw.getComponent(j, c)); } n++;
  }
  si.needsUpdate = sw.needsUpdate = true; return n;
}
// у квантованной модели масштаб сидит в обратных матрицах костей: в позе покоя кость·обратная·bind — единая матрица меша
const restM = o => { const sk = o.skeleton; sk.bones[0].updateWorldMatrix(true, false); return new THREE.Matrix4().multiplyMatrices(sk.bones[0].matrixWorld, sk.boneInverses[0]).multiply(o.bindMatrix); };
// линия низа футболки: прямая; сзади «рваная» кромка (полоса 3 см) опущена на одну линию, между перёдом и спинкой плавно
const hemAt = (D, z) => { const t = THREE.MathUtils.smoothstep(z - D.zc, -0.06, 0.06); return D.hemB + (D.hemF - D.hemB) * t; };
function tuck(inner, D, sp) {     // брюки выше низа футболки не выходят за её контур: по каждому направлению — на 1 см внутри
  const NB = 72, NY = 20, DY = 0.02, R = new Float32Array(NB * NY).fill(Infinity);
  const ang = (x, z) => Math.floor(((Math.atan2(z - D.zc, x) / Math.PI + 1) / 2) * NB) % NB, sl = v => Math.floor((v.y - hemAt(D, v.z) + 0.01) / DY);
  for (const v of sp) { const j = sl(v); if (j < 0 || j >= NY) continue; const r = Math.hypot(v.x, v.z - D.zc), k = j * NB + ang(v.x, v.z); if (r < R[k]) R[k] = r; }
  for (let j = 0; j < NY; j++) for (let pass = 0; pass < 3; pass++) for (let k = 0; k < NB; k++) { const i = j * NB + k; if (!isFinite(R[i])) R[i] = Math.min(R[j * NB + (k + NB - 1) % NB], R[j * NB + (k + 1) % NB]); }
  const g = inner.geometry, p = floatPos(g), B = restM(inner), Bi = B.clone().invert(), v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i).applyMatrix4(B); let j = sl(v); if (j < 0) continue; if (j >= NY) j = NY - 1;
    const r = Math.hypot(v.x, v.z - D.zc), lim = R[j * NB + ang(v.x, v.z)] - 0.01;
    const deep = THREE.MathUtils.clamp((v.y - hemAt(D, v.z) - 0.012) / 0.015, 0, 1);      // выше — прячем внутрь корпуса целиком
    let sh = (isFinite(lim) && r > lim) ? lim / r : 1; sh *= 1 - 0.45 * deep * (1 - THREE.MathUtils.smoothstep(v.z - D.zc, -0.06, 0.02)); if (sh >= 1) continue;   // глубоко — только сзади (там пояс выпирает)
    v.x *= sh; v.z = D.zc + (v.z - D.zc) * sh;
    v.applyMatrix4(Bi); p.setXYZ(i, v.x, v.y, v.z);
  }
  p.needsUpdate = true; g.computeBoundingSphere();
}
// брюки под футболкой двигаются вместе с ней: веса скелета берём у ближайшей точки футболки (иначе пояс на ходу пробивает ткань)
function followShirt(o, shirts, D) {
  const src = []; for (const sh of shirts) { const p = sh.geometry.attributes.position, M = restM(sh), si = sh.geometry.attributes.skinIndex, sw = sh.geometry.attributes.skinWeight;
    const map = sh.skeleton.bones.map(b => o.skeleton.bones.indexOf(b));
    for (let i = 0; i < p.count; i++) src.push([new THREE.Vector3().fromBufferAttribute(p, i).applyMatrix4(M), [0, 1, 2, 3].map(c => map[si.getComponent(i, c)]), [0, 1, 2, 3].map(c => sw.getComponent(i, c))]); }
  const g = o.geometry, p = g.attributes.position, si = g.attributes.skinIndex, sw = g.attributes.skinWeight, M = restM(o), v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i).applyMatrix4(M); const y0 = hemAt(D, v.z); if (v.y < y0 + 0.01) continue;
    let best = null, bd = Infinity; for (const s of src) { const d = s[0].distanceToSquared(v); if (d < bd) { bd = d; best = s; } }
    if (!best || best[1].some((b, c) => b < 0 && best[2][c] > 0)) continue;
    for (let c = 0; c < 4; c++) { si.setComponent(i, c, Math.max(0, best[1][c])); sw.setComponent(i, c, best[2][c]); }
  }
  si.needsUpdate = sw.needsUpdate = true;
}
function tuckShoes(inner, y0, depth) {
  const g = inner.geometry, p = floatPos(g), nr = g.attributes.normal; if (!nr) return;
  const B = restM(inner), Bi = B.clone().invert(), v = new THREE.Vector3(), q = new THREE.Vector3(), nm = new THREE.Matrix3().getNormalMatrix(B);
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i).applyMatrix4(B); if (v.y < y0) continue;
    const k = Math.min(1, (v.y - y0) / 0.015); q.fromBufferAttribute(nr, i).applyMatrix3(nm).normalize();
    v.addScaledVector(q, -depth * k).applyMatrix4(Bi); p.setXYZ(i, v.x, v.y, v.z);
  }
  p.needsUpdate = true; g.computeBoundingSphere();
}
function cut(o, D) {
  const p = floatPos(o.geometry), M = restM(o), Mi = M.clone().invert(), v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i).applyMatrix4(M); const y0 = hemAt(D, v.z), t = THREE.MathUtils.smoothstep(v.z - D.zc, -0.06, 0.06), band = D.bandB + (D.bandF - D.bandB) * t; if (v.y >= y0 + band) continue; v.y = y0; v.applyMatrix4(Mi); p.setXYZ(i, v.x, v.y, v.z); }
  p.needsUpdate = true; o.geometry.computeBoundingSphere();
}
function dressUp(h) {
  const meshes = []; h.traverse(o => { if (o.isSkinnedMesh) meshes.push(o); }); h.updateMatrixWorld(true);
  const find = re => meshes.filter(o => [].concat(o.material).some(m => re.test(m.name)));
  const pts = list => { const r = []; for (const o of list) { const p = o.geometry.attributes.position, M = restM(o);
    for (let i = 0; i < p.count; i++) r.push(new THREE.Vector3().fromBufferAttribute(p, i).applyMatrix4(M)); } return r; };
  const shirt = find(/shirt|polo/i), pants = find(/pants/i), shoes = find(/shoes/i);
  for (const o of [...shirt, ...pants, ...shoes]) weldSkin(o);
  const box = new THREE.Box3().setFromObject(h), H = box.max.y - box.min.y, s = H / 1.8;
  const sp = pts(shirt), zc = sp.reduce((a, v) => a + v.z, 0) / sp.length;
  const lowF = Math.min(...sp.filter(v => v.z > zc).map(v => v.y)), lowB = Math.min(...sp.filter(v => v.z <= zc).map(v => v.y));
  const D = { zc, hemF: lowF - 0.02 * s, hemB: lowB - 0.02 * s, bandF: 0.032 * s, bandB: 0.05 * s };   // ровный низ на 2 см ниже прежнего
  const cuff = Math.min(...pts(pants).map(v => v.y));
  for (const o of shirt) cut(o, D);
  for (const o of pants) tuck(o, D, pts(shirt));
  for (const o of pants) followShirt(o, shirt, D);
  for (const o of shoes) tuckShoes(o, cuff + 0.02 * s, 0.03 * s);
  // кожа под одеждой (от щиколотки до пояса) не нужна: если на бегу ткань чуть разойдётся, видна будет изнанка брюк, а не тело
  for (const o of find(/body/i)) {
    const g = o.geometry, p = g.attributes.position, M = restM(o), v = new THREE.Vector3(), I = g.index; if (!I) continue;
    const hid = new Uint8Array(p.count);
    for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i).applyMatrix4(M); hid[i] = v.y > cuff + 0.06 * s && v.y < hemAt(D, v.z) + 0.1 * s && Math.abs(v.x) < 0.2 * s ? 1 : 0; }
    const out = []; for (let t = 0; t < I.count; t += 3) { const a = I.getX(t), b = I.getX(t + 1), c = I.getX(t + 2); if (!(hid[a] && hid[b] && hid[c])) out.push(a, b, c); }
    g.setIndex(out);
  }
  window.__dress = { ...D, lowF, lowB, cuff, H };
}
// ---------- живая походка: захват движения (Mixamo: стоит / идёт / бежит), перенесённый на скелет MPFB ----------
const MOCAP = { ok: false };
const _gq = new THREE.Quaternion(), _pq = new THREE.Quaternion(), _t1 = new THREE.Vector3(), _t2 = new THREE.Vector3();
const gQuat = (o, out) => o.getWorldQuaternion(out).premultiply(_gq);        // ориентация в осях аватара
const gPos = (o, out) => avatar.worldToLocal(o.getWorldPosition(out));
function loadMotion(loader) {
  loader.load(CFG.motion, g => {
    const src = g.scene; src.visible = false; avatar.add(src); avatar.updateMatrixWorld(true);
    const sb = {}; src.traverse(o => { if (o.isBone) sb[o.name.replace(/^mixamorig:?/, '')] = o; });
    MOCAP.src = src; MOCAP.sb = sb; MOCAP.clips = g.animations; MOCAP.mixer = new THREE.AnimationMixer(src);
    const act = n => { const c = g.animations.find(a => a.name === n); const a = MOCAP.mixer.clipAction(c); a.play(); a.setEffectiveWeight(0); return a; };
    MOCAP.idle = act('idle'); MOCAP.walk = act('walk'); MOCAP.run = act('run'); MOCAP.idle.setEffectiveWeight(1);
    MOCAP.walkDur = MOCAP.walk.getClip().duration; MOCAP.runDur = MOCAP.run.getClip().duration;
    tryBind();
  });
}
function tryBind() {                                                         // когда загружены и человек, и мокап
  if (!RIG.ok || !MOCAP.src || MOCAP.ok) return;
  avatar.updateMatrixWorld(true); _gq.copy(avatar.getWorldQuaternion(new THREE.Quaternion())).invert();
  MOCAP.pairs = [];
  for (const [tn, sn, tc, sc] of MOCAP_MAP) {
    const t = RIG.bones[tn], s = MOCAP.sb[sn]; if (!t || !s) continue;
    const tRest = gQuat(t, new THREE.Quaternion()), sRest = gQuat(s, new THREE.Quaternion());
    let A = tRest.clone();
    if (tc && sc && RIG.bones[tc] && MOCAP.sb[sc]) {                         // выравниваем направление кости (А-поза MPFB ↔ Т-поза Mixamo)
      const td = gPos(RIG.bones[tc], new THREE.Vector3()).sub(gPos(t, new THREE.Vector3())).normalize();
      const sd = gPos(MOCAP.sb[sc], new THREE.Vector3()).sub(gPos(s, new THREE.Vector3())).normalize();
      A = new THREE.Quaternion().setFromUnitVectors(td, sd).multiply(tRest);
    }
    MOCAP.pairs.push({ t, s, A, sRestInv: sRest.clone().invert() });
  }
  const hip = MOCAP.sb.Hips;
  MOCAP.hipRest = gPos(hip, new THREE.Vector3());
  MOCAP.hipScale = (gPos(RIG.bones.root, new THREE.Vector3()).y) / Math.max(0.01, MOCAP.hipRest.y);
  MOCAP.ok = true; window.__mocap = MOCAP.pairs.length;
}
const _d = new THREE.Quaternion(), _w = new THREE.Quaternion();
function applyMocap() {
  _gq.copy(avatar.getWorldQuaternion(_w)).invert();
  for (const p of MOCAP.pairs) {
    gQuat(p.s, _d).multiply(p.sRestInv);                                     // поворот кости-источника от покоя
    _w.copy(_d).multiply(p.A);                                              // нужная ориентация кости MPFB (в осях аватара)
    gQuat(p.t.parent, _pq).invert();
    p.t.quaternion.copy(_pq.multiply(_w));
    p.t.updateMatrixWorld(true);
  }
  const hp = gPos(MOCAP.sb.Hips, _t1).sub(MOCAP.hipRest).multiplyScalar(MOCAP.hipScale);
  RIG.root.position.set(hp.x * 0.6, hp.y, 0);
}
// скорость (м/с) → веса и темп клипов
function driveMocap(dt, speed, dir) {
  const m = MOCAP, walkW = Math.max(0, Math.min(1, speed / CFG.walk)) * (1 - Math.max(0, Math.min(1, (speed - CFG.walk) / (CFG.run - CFG.walk))));
  const runW = Math.max(0, Math.min(1, (speed - CFG.walk) / (CFG.run - CFG.walk)));
  const idleW = Math.max(0, 1 - walkW - runW);
  m.wW = (m.wW ?? 0) + (walkW - (m.wW ?? 0)) * Math.min(1, dt * 8); m.rW = (m.rW ?? 0) + (runW - (m.rW ?? 0)) * Math.min(1, dt * 8);
  m.iW = Math.max(0, 1 - m.wW - m.rW);
  m.idle.setEffectiveWeight(m.iW); m.walk.setEffectiveWeight(m.wW); m.run.setEffectiveWeight(m.rW);
  // темп шага под фактическую скорость, чтобы ноги не «скользили»
  m.walk.setEffectiveTimeScale(dir * Math.max(0.6, speed / 1.45)); m.run.setEffectiveTimeScale(dir * Math.max(0.7, speed / 4.0));
  m.mixer.update(dt);
  applyMocap();
}
const _q = new THREE.Quaternion(), _ax = new THREE.Vector3();
function bend(name, axis, ang) { const b = RIG.bones[name]; if (!b) return; _ax.copy(axis); b.quaternion.copy(RIG.base[name]).multiply(_q.setFromAxisAngle(_ax, ang)); }
const _q2 = new THREE.Quaternion();
function bend2(name, a1, g1, a2, g2) { const b = RIG.bones[name]; if (!b) return; b.quaternion.copy(RIG.base[name]).multiply(_q.setFromAxisAngle(a1, g1)).multiply(_q2.setFromAxisAngle(a2, g2)); }
const AX = { x: new THREE.Vector3(1, 0, 0), y: new THREE.Vector3(0, 1, 0), z: new THREE.Vector3(0, 0, 1) };
// параметры шага (оси костей MPFB подобраны по пробным кадрам); window.__WALK — для отладки
const WALK0 = { legSign: -1, kneeSign: 1, footSign: -1, armSign: -1, foreSign: -1, downL: -0.62, downR: 0.62, only: '' };
// ph — фаза шага, a — сила шага 0…1 (0 — стоит), run — 0…1 доля бега, t — время для «дыхания»
function poseWalk(ph, a, run = 0, t = 0) {
  if (!RIG.ok) { const u = dummy.userData, sw = Math.sin(ph) * a * 0.6; u.legL.rotation.x = sw; u.legR.rotation.x = -sw; u.armL.rotation.x = -sw * 0.8; u.armR.rotation.x = sw * 0.8; return; }
  const W = Object.assign({}, WALK0, window.__WALK || {});
  const sL = Math.sin(ph), sR = -sL;                                  // бедро вперёд при s>0
  const cL = Math.cos(ph), cR = -cL;                                  // нога идёт вперёд (перенос) при c>0
  const hip = (0.36 + 0.16 * run) * a, knee = (0.95 + 0.35 * run) * a;
  const side = (n, s_, c_) => {
    if (W.only && W.only !== n) return;
    bend('upperleg01.' + n, AX.x, W.legSign * (s_ * hip + 0.04 * a));
    // колено: сгибается в переносе ноги, чуть согнуто на опоре
    bend('lowerleg01.' + n, AX.x, W.kneeSign * (0.06 * a + knee * Math.max(0, c_) * (0.6 + 0.4 * Math.max(0, s_ + 0.3))));
    bend('foot.' + n, AX.x, W.footSign * (0.25 * a * Math.max(0, -s_) - 0.15 * a * Math.max(0, s_)));
  };
  side('L', sL, cL); side('R', sR, cR);
  // руки: опущены вдоль тела, мах противоположен ноге своей стороны, локоть слегка согнут
  const arm = (0.32 + 0.25 * run) * a, breath = 0.012 * Math.sin(t * 1.7) * (1 - Math.min(1, a * 2));
  const armSide = (n, down, s_) => {
    if (W.only && W.only !== n) return;
    bend2('upperarm01.' + n, AX.z, down + (n === 'L' ? -breath : breath), AX.x, W.armSign * (-s_ * arm + 0.05));
    bend('lowerarm01.' + n, AX.x, W.foreSign * (0.18 + 0.5 * run * a + 0.22 * a * Math.max(0, -s_)));
  };
  armSide('L', W.downL, sL); armSide('R', W.downR, sR);
  // корпус: лёгкий наклон вперёд при беге, покачивание вверх-вниз
  bend('spine03', AX.x, 0.10 * run * a);
  if (RIG.root) RIG.root.position.y = -(0.018 + 0.02 * run) * a * Math.abs(Math.sin(ph));
}

// ---------- загрузка сцены, коллайдер ----------
// только позиции, всегда float32 и без индекса (сжатые meshopt сетки хранят координаты целыми числами)
function posOnly(src) {
  const a = src.attributes.position, idx = src.index, n = idx ? idx.count : a.count, out = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { const j = idx ? idx.getX(i) : i; out[i * 3] = a.getX(j); out[i * 3 + 1] = a.getY(j); out[i * 3 + 2] = a.getZ(j); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(out, 3)); return g;
}
let collider = null; const varColliders = {};            // конструкции верхнего ряда — свой коллайдер на каждый вариант
const allColliders = () => [collider, ...Object.values(varColliders)].filter(Boolean);
const loader = new GLTFLoader(); loader.setMeshoptDecoder(MeshoptDecoder);
if (!VIEW) { loadAvatar(loader); loadMotion(loader); } else avatar.visible = false;
const loadEl = document.getElementById('load'), startText = document.getElementById('startText'), goBtn = document.getElementById('go');
loader.load(CFG.model, gltf => {
  const root = gltf.scene; scene.add(root); root.updateMatrixWorld(true);
  const geos = []; const box = new THREE.Box3(), all = new THREE.Box3();
  const hide = [];
  root.traverse(o => {
    if (!o.isMesh) return;
    box.setFromObject(o);
    const h = box.max.y - box.min.y, size = box.getSize(new THREE.Vector3());
    const isGrass = [].concat(o.material).some(m => m && /GRASS/.test(m.name));
    if (o.isInstancedMesh && isGrass) {                       // изгороди и туи сайта, размноженные экземплярами: гасим те, что рядом с зоной
      o.geometry.computeBoundingBox(); const ib = new THREE.Box3(), im = new THREE.Matrix4(), zero = new THREE.Matrix4().makeScale(0, 0, 0); let k = 0;
      for (let i = 0; i < o.count; i++) { o.getMatrixAt(i, im); ib.copy(o.geometry.boundingBox).applyMatrix4(im).applyMatrix4(o.matrixWorld);
        const sz = ib.getSize(new THREE.Vector3());
        if (ib.max.y >= 0.35 && Math.min(sz.x, sz.z) < 2.5 && inZone(ib, 2)) { o.setMatrixAt(i, zero); k++; } }
      if (k) { o.instanceMatrix.needsUpdate = true; o.computeBoundingSphere(); o.computeBoundingBox?.(); window.__hiddenInst = (window.__hiddenInst || 0) + k; }
      box.setFromObject(o);
    }
    if (VIEW && cardHide(box, size)) { hide.push(o); return; }
    if (VIEW && Math.max(size.x, size.z) > 40 && !o.isInstancedMesh) cardCut(o);   // сборные меши: вырезаем треугольники на площадках и у коробок школы/ФОК
    if (overlapsZone(box) && box.max.y < 0.35 && Math.max(size.x, size.z) > 1.5 && inZone(box, 1.0)) { hide.push(o); return; }   // покрытие внутри зоны (опорные плиты стоек не трогаем)
    const small = Math.max(size.x, size.z) <= 1.5;
    if (overlapsZone(box) && box.max.y < 0.35 && !small) o.material = Array.isArray(o.material) ? o.material.map(cutZone) : cutZone(o.material);
    else if (overlapsZone(box) && box.min.y < 0.05) {          // то, что стоит на земле (опорные плиты, основания): рисуем поверх запечённой земли
      const lift = m => { const c = m.clone(); c.polygonOffset = true; c.polygonOffsetFactor = -4; c.polygonOffsetUnits = -8; return c; };
      o.material = Array.isArray(o.material) ? o.material.map(lift) : lift(o.material);
    }
    if (isGrass && box.max.y >= 0.35 && Math.min(size.x, size.z) < 2.5 && inZone(box, 2)) { hide.push(o); return; } // изгороди и туи сайта рядом с зоной — их заменяют сканы
    o.receiveShadow = false; o.castShadow = false;
    if (size.x > 600 || size.z > 600) return;                  // земля-подложка и небо не в счёт
    all.union(box);
    for (const m of [].concat(o.material)) if (m && m.map) { m.map.anisotropy = renderer.capabilities.getMaxAnisotropy(); }
    if (h < CFG.obstacleMinHeight && box.max.y < 0.4) return;  // пол
    const g = posOnly(o.geometry); g.applyMatrix4(o.matrixWorld);
    geos.push(g);
  });
  for (const o of hide) o.visible = false;
  window.__hidden = hide.length;
  CFG.bounds = CFG.bounds || [all.min.x + 2, all.max.x - 2, all.min.z + 2, all.max.z - 2];
  // живые изгороди и кусты: плотная «шуба» из листовых карточек на подстриженной форме + тёмная сердцевина
  loadHedges().then(loadFirs).then(() => { buildCollider(); window.__vegLoaded = true; });
  initExhibits();
  async function loadHedges() {
    let meta = [];
    try { meta = await (await fetch(CFG.hedges)).json(); } catch (e) { return; }
    const leaf = new THREE.TextureLoader().load(CFG.leaf); leaf.colorSpace = THREE.SRGBColorSpace; leaf.anisotropy = renderer.capabilities.getMaxAnisotropy();
    const coreTex = leaf.clone(); coreTex.wrapS = coreTex.wrapT = THREE.RepeatWrapping; coreTex.repeat.set(4, 2); coreTex.needsUpdate = true;
    const coreMat = new THREE.MeshStandardMaterial({ color: 0x5f7a46, map: coreTex, roughness: 1 });
    const cardMat = new THREE.MeshStandardMaterial({ map: leaf, alphaTest: 0.5, alphaToCoverage: true, side: THREE.DoubleSide, roughness: 1, metalness: 0, color: 0xa3b98e, envMapIntensity: 0.35 });
    const rnd = (() => { let x = 12345; return () => (x = (x * 16807) % 2147483647) / 2147483647; })();
    const pts = [];                                           // [позиция, нормаль] на поверхности
    const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), V = new THREE.Vector3(), N = new THREE.Vector3(), S = new THREE.Vector3(), up = new THREE.Vector3(0, 0, 1);
    for (const h of meta) {
      const g = new THREE.Group(); g.position.set(h.cx, 0, -h.cy); g.rotation.y = h.ang; scene.add(g); g.updateMatrixWorld(true);
      const long = h.L / Math.max(0.3, h.T) > 3;
      const L = Math.max(0.6, h.L - 0.15), T = long ? Math.max(0.55, h.T * 0.8) : h.T * 0.85, H = long ? Math.max(0.75, h.H * 1.05) : h.H * 0.95;
      const ox = h.mx, oz = -h.my;
      let core;
      if (long) { core = new THREE.Mesh(new THREE.BoxGeometry(L - 0.16, H - 0.08, T - 0.16), coreMat); core.position.set(ox, (H - 0.08) / 2, oz); }
      else { core = new THREE.Mesh(new THREE.SphereGeometry(0.5, 20, 12, 0, Math.PI * 2, 0, Math.PI / 2), coreMat); core.scale.set(L * 0.92, H * 0.92 * 2, T * 0.92); core.position.set(ox, 0, oz); }
      g.add(core);
      // коллайдер — сердцевина
      const cg = posOnly(core.geometry); core.updateMatrixWorld(true); cg.applyMatrix4(core.matrixWorld); geos.push(cg);
      // карточки листвы
      const area = long ? (2 * L * H + L * T + 2 * T * H) : (Math.PI * L * T * 0.5 + Math.PI * (L + T) * H * 0.5);
      const n = Math.round(area * 95);
      for (let i = 0; i < n; i++) {
        let px, py, pz;
        if (long) {                                           // боковые грани, торцы, верх — пропорционально площади
          const r = rnd() * area;
          if (r < 2 * L * H) { const sd = r < L * H ? 1 : -1; px = (rnd() - 0.5) * L; py = rnd() * H; pz = sd * T / 2; N.set(0, 0.15, sd); }
          else if (r < 2 * L * H + L * T) { px = (rnd() - 0.5) * L; py = H; pz = (rnd() - 0.5) * T; N.set(0, 1, 0); }
          else { const sd = rnd() < 0.5 ? 1 : -1; px = sd * L / 2; py = rnd() * H; pz = (rnd() - 0.5) * T; N.set(sd, 0.15, 0); }
          // скруглённые кромки: точку у края слегка утапливаем
          const ex = Math.max(0, Math.abs(px) - (L / 2 - 0.12)), ey = Math.max(0, py - (H - 0.12)), ez = Math.max(0, Math.abs(pz) - (T / 2 - 0.12));
          py -= (ex + ez) * 0.6 * (py > H - 0.2 ? 1 : 0); px -= Math.sign(px) * ey * 0.6 * (Math.abs(px) > L / 2 - 0.2 ? 1 : 0); pz -= Math.sign(pz) * ey * 0.6 * (Math.abs(pz) > T / 2 - 0.2 ? 1 : 0);
        } else {                                              // купол-эллипсоид
          const u = rnd() * Math.PI * 2, v = Math.acos(1 - rnd() * 0.97);
          const sx = Math.sin(v) * Math.cos(u), sy = Math.cos(v), sz = Math.sin(v) * Math.sin(u);
          px = sx * L / 2; py = sy * H; pz = sz * T / 2; N.set(sx / (L / 2), sy / H, sz / (T / 2));
        }
        N.normalize(); const j = 0.04 * (rnd() - 0.3);
        V.set(px + ox + N.x * j, py + N.y * j, pz + oz + N.z * j).applyMatrix4(g.matrixWorld);
        N.applyQuaternion(g.quaternion);
        // карточка смотрит наружу, со случайным наклоном и поворотом
        const tilt = new THREE.Vector3(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5).multiplyScalar(1.1);
        Q.setFromUnitVectors(up, N.clone().add(tilt).normalize()).multiply(new THREE.Quaternion().setFromAxisAngle(up, rnd() * Math.PI * 2));
        const sc = 0.26 + rnd() * 0.16; S.set(sc, sc, sc);
        pts.push(M.compose(V.clone(), Q.clone(), S.clone()).clone());
      }
    }
    const im = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), cardMat, pts.length);
    const col = new THREE.Color();
    pts.forEach((m, i) => { im.setMatrixAt(i, m); const k = 0.78 + rnd() * 0.32; im.setColorAt(i, col.setRGB(k * (0.95 + rnd() * 0.1), k, k * (0.9 + rnd() * 0.1))); });
    im.instanceMatrix.needsUpdate = true; im.computeBoundingSphere(); scene.add(im);
    window.__hedgeCards = pts.length;
  }
  // ели — «щиты» из трёх крест-накрест снимков настоящей ели-скана (Cycles, фон прозрачный)
  async function loadFirs() {
    let meta = [];
    try { meta = await (await fetch(CFG.firs + 'firs.json')).json(); } catch (e) { return; }
    const tl = new THREE.TextureLoader(), maxA = renderer.capabilities.getMaxAnisotropy();
    for (const f of meta) {
      const g = new THREE.Group(); g.position.set(f.x, f.z0 + f.H / 2, -f.y); scene.add(g);
      for (const ang of [0, 60, 120]) {
        const t = tl.load(CFG.firs + `fir_${String(f.i).padStart(2, '0')}_${ang}.webp`); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = maxA;
        const m = new THREE.Mesh(new THREE.PlaneGeometry(f.W, f.H), new THREE.MeshBasicMaterial({ map: t, color: new THREE.Color(1.12, 1.12, 1.12), alphaTest: 0.45, alphaToCoverage: true, side: THREE.DoubleSide, toneMapped: false }));
        m.rotation.y = THREE.MathUtils.degToRad(ang); g.add(m);
      }
      // ствол и нижние лапы — непроходимы
      const c = posOnly(new THREE.CylinderGeometry(0.45, 0.45, 2.2, 10));
      c.translate(f.x, 1.1, -f.y); geos.push(c);
    }
    window.__firs = meta.length;
  }
  function buildCollider() {
    if (VIEW) { loadEl.hidden = true; return; }
    const merged = mergeGeometries(geos, false);
    merged.boundsTree = new MeshBVH(merged);
    collider = new THREE.Mesh(merged); collider.visible = false;
    loadEl.hidden = true; goBtn.hidden = false;
    startText.textContent = 'Компьютер: щёлкните «Начать», затем WASD — идти, мышь — обзор, Shift — бег, колесо — приблизить камеру, V — 1-е/3-е лицо. Телефон: левый джойстик — идти, правый — смотреть.';
  }
  startText.textContent = 'Загрузка деревьев…';
}, p => { if (p.total) loadEl.textContent = 'Загрузка… ' + Math.round(p.loaded / p.total * 100) + '%'; },
  err => { startText.textContent = 'Не удалось загрузить сцену: ' + err.message; });


// ---------- конструкции и стендики ----------
// габариты из каталога сайта: [длина, ширина, ниток]
const CATALOG = {
  'tsk-1': { '6/24': [25, 6.7, 8], '6/30': [31, 6.7, 8], '9/24': [25, 9.7, 12], '9/30': [31, 9.7, 12], '12/30': [30, 13.55, 16] },
  'tsk-2': { '6/24': [25, 6.7, 8], '6/30': [31, 6.7, 8], '9/24': [25, 9.7, 12], '9/30': [31, 9.7, 12], '12/30': [30, 13.55, 16] },
  'tsk-kombi': { '6/24': [25, 7, 8], '12/30': [31.2, 13, 18] },
  'tsk-pp': { '3/15': [15.4, 4.1, 4], '6/15': [15.4, 7.1, 8], '9/15': [15.4, 10.1, 12] },
};
const ST_TOP = { 'tsk-1-st': 5.23, 'tsk-2-st': 6.23, 'tsk-3-st': 5.23, 'tsk-4-st': 5.23 };
const fmt = x => String(Math.round(x * 100) / 100).replace('.', ',');
const isTouch = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
const EXH = []; let nearStand = null;
const standPanel = document.getElementById('stand'), busyEl = document.getElementById('busy');
function drawBoard(ex) {
  const c = ex.canvas, g = c.getContext('2d'), W = c.width, H = c.height;
  g.fillStyle = '#f4f7fa'; g.fillRect(0, 0, W, H);
  g.fillStyle = '#1d4f86'; g.fillRect(0, 0, W, 132);
  g.fillStyle = '#fff'; g.font = '700 64px system-ui, -apple-system, Segoe UI, Arial'; g.textBaseline = 'middle'; g.fillText(ex.name, 44, 68);
  g.fillStyle = '#1d3044';
  if (ex.alu) {
    const lab = ex.labels[ex.vi], d = (CATALOG[ex.id] || {})[lab];
    g.font = '600 46px system-ui, -apple-system, Segoe UI, Arial'; g.fillText('Размер ' + lab, 44, 196);
    if (d) { g.font = '400 38px system-ui, -apple-system, Segoe UI, Arial'; g.fillText(`${fmt(d[0])} × ${fmt(d[1])} м · до ${d[2]} ниток`, 44, 252); }
    // кнопки размеров
    let x = 44; const y = 312, bh = 84;
    ex.labels.forEach((l, i) => { g.font = '700 40px system-ui, -apple-system, Segoe UI, Arial'; const w = Math.max(120, g.measureText(l).width + 48);
      g.fillStyle = i === ex.vi ? '#1d4f86' : '#dde6ee'; roundRect(g, x, y, w, bh, 18); g.fill();
      g.fillStyle = i === ex.vi ? '#fff' : '#1d3044'; g.fillText(l, x + 24, y + bh / 2 + 2); x += w + 18; });
    g.fillStyle = '#5c7187'; g.font = '400 32px system-ui, -apple-system, Segoe UI, Arial';
    g.fillText(isTouch ? 'Подойдите к стенду и выберите размер внизу экрана' : 'Подойдите к стенду: клавиши 1–' + ex.labels.length + ' меняют размер', 44, 452);
  } else {
    const d = ex.size;
    g.font = '600 46px system-ui, -apple-system, Segoe UI, Arial'; g.fillText('Стационарный комплекс · ' + (ex.labels[0] || ''), 44, 196);
    g.font = '400 40px system-ui, -apple-system, Segoe UI, Arial';
    g.fillText(`Габариты: ${fmt(d[0])} × ${fmt(d[1])} м`, 44, 262);
    if (ST_TOP[ex.id]) g.fillText(`Высота: ${fmt(ST_TOP[ex.id])} м`, 44, 318);
    g.fillText(`Площадка: ${fmt(ex.padL)} × ${fmt(ex.padW)} м`, 44, 374);
  }
  ex.tex.needsUpdate = true;
}
function roundRect(g, x, y, w, h, r) { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }
function makeStand(ex) {
  const side = ex.row === 0 ? 1 : -1;                                   // стенд у входа на площадку, лицом к аллее
  const g = new THREE.Group(); g.position.set(ex.px + 4.2, 0, ex.pz + side * (ex.padW / 2 + 1.1)); g.rotation.y = side > 0 ? 0 : Math.PI; scene.add(g);
  const metal = new THREE.MeshStandardMaterial({ color: 0x9aa4ad, metalness: 0.8, roughness: 0.35 });
  for (const x of [-0.62, 0.62]) { const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 1.25, 12), metal); leg.position.set(x, 0.62, 0); leg.castShadow = true; g.add(leg); }
  ex.canvas = document.createElement('canvas'); ex.canvas.width = 1024; ex.canvas.height = 512;
  ex.tex = new THREE.CanvasTexture(ex.canvas); ex.tex.colorSpace = THREE.SRGBColorSpace; ex.tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
  const board = new THREE.Group(); board.position.set(0, 1.28, 0); board.rotation.x = -0.32; g.add(board);
  const back = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.78, 0.04), metal); back.position.z = -0.025; back.castShadow = true; board.add(back);
  const face = new THREE.Mesh(new THREE.PlaneGeometry(1.44, 0.72), new THREE.MeshBasicMaterial({ map: ex.tex, toneMapped: false })); board.add(face);
  ex.stand = g; ex.standPos = new THREE.Vector3(g.position.x, 0, g.position.z);
  const cg = posOnly(new THREE.BoxGeometry(1.5, 1.6, 0.35)); cg.translate(0, 0.8, 0); cg.applyMatrix4(g.matrixWorld.compose(g.position, g.quaternion, g.scale)); ex.standGeo = cg;
  drawBoard(ex);
}
function loadVariant(ex, vi) {
  if (ex.loading) return; ex.loading = true; busyEl.hidden = false;
  loader.load(CFG.varDir + ex.files[vi].replace('.glb', '.glb.wasm'), gl => {
    const root = gl.scene; root.updateMatrixWorld(true);
    const geos = [ex.standGeo.clone()], bb = new THREE.Box3();
    root.traverse(o => { if (!o.isMesh) return; o.castShadow = true; o.receiveShadow = false;
      for (const m of [].concat(o.material)) if (m && m.isMeshStandardMaterial) m.envMapIntensity = 1.0;
      bb.setFromObject(o); if (bb.max.y < 0.3) return;
      const g = posOnly(o.geometry); g.applyMatrix4(o.matrixWorld); geos.push(g); });
    if (ex.group) { scene.remove(ex.group); ex.group.traverse(o => { if (o.isMesh) { o.geometry.dispose(); } }); }
    scene.add(root); ex.group = root; ex.vi = vi;
    const merged = mergeGeometries(geos, false); merged.boundsTree = new MeshBVH(merged);
    varColliders[ex.id] = new THREE.Mesh(merged);
    ex.loading = false; busyEl.hidden = true; drawBoard(ex); showStand(nearStand);
    collide();                                                           // если новая конструкция «наехала» на игрока — отодвигаем
  }, undefined, () => { ex.loading = false; busyEl.hidden = true; });
}
async function initExhibits() {
  let meta; try { meta = await (await fetch(CFG.variants)).json(); } catch (e) { return; }
  if (VIEW) { cardExhibit(meta); return; }
  const alu = Object.fromEntries(meta.exhibits.map(e => [e.id, e]));
  for (const a of meta.all) {
    const ex = { id: a.id, name: a.name, row: a.row, px: a.px, pz: a.pz, padL: a.padL, padW: a.padW, labels: a.labels, size: a.size, alu: !!alu[a.id] };
    if (ex.alu) { ex.files = alu[a.id].variants.map(v => v.file); ex.vi = alu[a.id].vi; }
    makeStand(ex); EXH.push(ex);
    if (ex.alu) loadVariant(ex, ex.vi); else varColliders['stand-' + ex.id] = (() => { const m = ex.standGeo.clone(); m.boundsTree = new MeshBVH(m); return new THREE.Mesh(m); })();
  }
  window.__exh = EXH.length;
}
function showStand(ex) {
  if (!ex) { standPanel.hidden = true; return; }
  let html = `<b>${ex.name}</b>`;
  if (ex.alu) {
    const d = (CATALOG[ex.id] || {})[ex.labels[ex.vi]];
    html += `<small>${d ? `${fmt(d[0])} × ${fmt(d[1])} м · до ${d[2]} ниток` : ''}</small><div class="sz">` +
      ex.labels.map((l, i) => `<button type="button" data-vi="${i}" aria-pressed="${i === ex.vi}">${isTouch ? '' : `<kbd>${i + 1}</kbd>`}${l}</button>`).join('') + '</div>';
  } else {
    html += `<small>Стационарный · габариты ${fmt(ex.size[0])} × ${fmt(ex.size[1])} м${ST_TOP[ex.id] ? ` · высота ${fmt(ST_TOP[ex.id])} м` : ''}</small>`;
  }
  standPanel.innerHTML = html; standPanel.hidden = false;
  standPanel.querySelectorAll('[data-vi]').forEach(b => b.onclick = e => { e.stopPropagation(); const vi = +b.dataset.vi; if (vi !== ex.vi) loadVariant(ex, vi); });
}
function updateStands() {
  let best = null, bd = 3.4;
  for (const ex of EXH) { const d = Math.hypot(pos.x - ex.standPos.x, pos.z - ex.standPos.z); if (d < bd) { bd = d; best = ex; } }
  if (best !== nearStand) { nearStand = best; showStand(best); }
}
addEventListener('keydown', e => { if (!nearStand || !nearStand.alu) return; const m = /^(Digit|Numpad)(\d)$/.exec(e.code); if (!m) return;
  const vi = +m[2] - 1; if (vi >= 0 && vi < nearStand.labels.length && vi !== nearStand.vi) loadVariant(nearStand, vi); });

// ---------- управление ----------
if (isTouch) { document.body.classList.add('touch'); document.getElementById('hint').textContent = 'Левый джойстик — идти, правый — смотреть'; }
const keys = {}; addEventListener('keydown', e => { keys[e.code] = true; if (e.code === 'KeyV') toggleView(); });
addEventListener('keyup', e => { keys[e.code] = false; });
let yaw = CFG.spawnYaw, pitch = -0.12, dist = 4.2, firstPerson = false;
const viewBtn = document.getElementById('view');
function toggleView() { firstPerson = !firstPerson; viewBtn.textContent = 'Вид: ' + (firstPerson ? '1-е лицо' : '3-е лицо'); avatar.visible = !firstPerson; }
viewBtn.addEventListener('click', e => { e.stopPropagation(); toggleView(); });
goBtn.addEventListener('click', () => { document.getElementById('start').hidden = true; if (!isTouch) canvas.requestPointerLock?.(); });
canvas.addEventListener('click', () => { if (!VIEW && !isTouch && document.pointerLockElement !== canvas) canvas.requestPointerLock?.(); });
addEventListener('mousemove', e => { if (document.pointerLockElement !== canvas) return; yaw -= e.movementX * CFG.turnSens; pitch -= e.movementY * CFG.turnSens; pitch = Math.max(-1.25, Math.min(1.1, pitch)); });
addEventListener('wheel', e => { if (VIEW) return; dist = Math.max(1.6, Math.min(9, dist * (e.deltaY > 0 ? 1.1 : 0.9))); }, { passive: true });

// джойстики
function joystick(el) {
  const st = { x: 0, y: 0, id: null }, knob = el.querySelector('i');
  const set = (cx, cy) => { const r = el.getBoundingClientRect(), R = r.width / 2; let dx = cx - (r.left + R), dy = cy - (r.top + R); const l = Math.hypot(dx, dy); if (l > R) { dx *= R / l; dy *= R / l; } st.x = dx / R; st.y = dy / R; knob.style.transform = `translate(${dx}px,${dy}px)`; };
  el.addEventListener('pointerdown', e => { st.id = e.pointerId; el.setPointerCapture(e.pointerId); set(e.clientX, e.clientY); });
  el.addEventListener('pointermove', e => { if (e.pointerId === st.id) set(e.clientX, e.clientY); });
  const end = e => { if (e.pointerId !== st.id) return; st.id = null; st.x = st.y = 0; knob.style.transform = ''; };
  el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
  return st;
}
const joyL = joystick(document.getElementById('joyL')), joyR = joystick(document.getElementById('joyR'));

// ---------- движение и столкновения ----------
const pos = CFG.spawn.clone(), seg = new THREE.Line3(), tBox = new THREE.Box3(), tri1 = new THREE.Vector3(), tri2 = new THREE.Vector3();
function collide() {
  const cols = allColliders(); if (!cols.length) return;
  const r = CFG.radius;
  seg.start.set(pos.x, r + 0.12, pos.z); seg.end.set(pos.x, CFG.height - r, pos.z);   // капсула от колен до макушки: бордюры не мешают
  for (let it = 0; it < 3; it++) {
    tBox.makeEmpty(); tBox.expandByPoint(seg.start); tBox.expandByPoint(seg.end); tBox.min.addScalar(-r); tBox.max.addScalar(r);
    let pushed = false;
    for (const col of cols) col.geometry.boundsTree.shapecast({
      intersectsBounds: b => b.intersectsBox(tBox),
      intersectsTriangle: tri => {
        const d = tri.closestPointToSegment(seg, tri1, tri2);
        if (d < r) { const dir = tri2.sub(tri1); dir.y = 0; const l = dir.length(); if (l < 1e-6) return; dir.multiplyScalar((r - d) / l); seg.start.add(dir); seg.end.add(dir); pushed = true; }
      }
    });
    if (!pushed) break;
  }
  pos.x = seg.start.x; pos.z = seg.start.z;
  const B = CFG.bounds; if (B) { pos.x = Math.max(B[0], Math.min(B[1], pos.x)); pos.z = Math.max(B[2], Math.min(B[3], pos.z)); }
}

const camRay = new THREE.Raycaster(); camRay.firstHitOnly = true;
let walkPhase = 0, stepAmp = 0, clock = new THREE.Clock();
function update(dt) {
  if (VIEW) { orbit.update(); return; }
  // поворот камеры правым джойстиком
  yaw -= joyR.x * dt * 2.4; pitch -= joyR.y * dt * 1.6; pitch = Math.max(-1.25, Math.min(1.1, pitch));
  let f = (keys.KeyW || keys.ArrowUp ? 1 : 0) - (keys.KeyS || keys.ArrowDown ? 1 : 0) - joyL.y;
  let s = (keys.KeyD || keys.ArrowRight ? 1 : 0) - (keys.KeyA || keys.ArrowLeft ? 1 : 0) + joyL.x;
  const mag = Math.min(1, Math.hypot(f, s));
  const speed = (keys.ShiftLeft || keys.ShiftRight || Math.hypot(joyL.x, joyL.y) > 0.95 ? CFG.run : CFG.walk) * mag;
  // человек всегда разворачивается вслед за камерой (мышь / правый джойстик);
  // вбок и назад идёт, слегка доворачивая корпус, назад — пятясь
  const camFace = Math.atan2(-Math.sin(yaw), -Math.cos(yaw));        // MPFB смотрит в +z
  let bodyOff = 0, dir = 1;
  if (mag > 0.05) {
    const fwd = new THREE.Vector3(-Math.sin(yaw), 0, -Math.cos(yaw)), right = new THREE.Vector3(-fwd.z, 0, fwd.x);
    const mv = fwd.multiplyScalar(f).add(right.multiplyScalar(s)).normalize().multiplyScalar(speed * dt);
    const steps = Math.ceil(mv.length() / 0.12);
    for (let i = 0; i < steps; i++) { pos.addScaledVector(mv, 1 / steps); collide(); }
    let th = Math.atan2(s, f);                                        // 0 — вперёд, +π/2 — вправо
    if (Math.abs(th) > Math.PI / 2 + 0.2) { dir = -1; th = th - Math.PI * Math.sign(th); }
    bodyOff = -th * 0.8;
  }
  let d = camFace + bodyOff - avatar.rotation.y; d = Math.atan2(Math.sin(d), Math.cos(d));
  const turn = d * Math.min(1, dt * 9); avatar.rotation.y += turn;
  const turnStep = mag > 0.05 ? 0 : Math.min(0.35, Math.abs(turn) / Math.max(dt, 1e-3) * 0.12);   // переступает, разворачиваясь на месте
  const run = Math.max(0, Math.min(1, (speed - CFG.walk) / (CFG.run - CFG.walk)));
  const a = mag > 0.05 ? Math.min(1, 0.55 + 0.45 * mag) : turnStep;
  walkPhase += dir * dt * (mag > 0.05 ? (5.2 + 3.2 * run) * Math.max(0.5, mag) : turnStep * 14);
  stepAmp += (a - stepAmp) * Math.min(1, dt * 8);
  avatar.position.copy(pos); updateStands();
  if (MOCAP.ok) driveMocap(dt, mag > 0.05 ? speed : Math.min(0.5, turnStep * 2), dir);
  else poseWalk(walkPhase, stepAmp, run, clock.elapsedTime);

  // камера
  const head = new THREE.Vector3(pos.x, CFG.eye, pos.z);
  const look = new THREE.Vector3(-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch));
  if (firstPerson) { camera.position.copy(head); camera.lookAt(head.clone().add(look)); }
  else {
    const pivot = new THREE.Vector3(pos.x, 1.55, pos.z);
    let want = dist;
    camRay.set(pivot, look.clone().negate()); for (const col of allColliders()) { const hit = col.geometry.boundsTree.raycastFirst(camRay.ray, THREE.DoubleSide); if (hit && hit.distance < want) want = Math.max(0.6, hit.distance - 0.25); }
    camera.position.copy(pivot).addScaledVector(look, -want); camera.position.y = Math.max(0.3, camera.position.y);
    camera.lookAt(pivot.clone().addScaledVector(look, 2));
  }
  sun.position.copy(pos).addScaledVector(SUN_DIR, 120); sun.target.position.copy(pos);
}

// ---------- карточка сайта ----------
let orbit = null, VIEWS = null; const vgroups = { ropes: [], bars: [] };
const CARD_PADS = [[23, -20.275, 38, 23.55], [70, -19.85, 38, 22.7], [116.85, -19.85, 37.7, 22.7], [155.885, -18.185, 22.37, 19.37],
  [29.48, 17.07, 37.74, 17.14], [77.22, 18.32, 39.74, 19.64], [117.275, 17.95, 22.37, 18.9], [148.96, 17.07, 23, 17.14]];   // three: x, z, длина, ширина
const CARD_BOXES = [[-16, 57, -80, -50], [64, 105, -86, -50]];   // простые коробки школы и ФОК (в панораме — подробные)
function cardHide(b, size) {
  const [cx, cz] = CFG.card.pad, mx = (b.min.x + b.max.x) / 2, mz = (b.min.z + b.max.z) / 2;
  if (Math.hypot(mx - cx, mz - cz) > CFG.card.wall + 25 && Math.max(size.x, size.z) < 300) return true;     // за «стеной» — не нужно
  for (const [x, z, l, w] of CARD_PADS) if (b.min.x >= x - l / 2 - 1.6 && b.max.x <= x + l / 2 + 1.6 && b.min.z >= z - w / 2 - 1.6 && b.max.z <= z + w / 2 + 1.6 && b.max.y > 0.25) return true;
  for (const [x0, x1, z0, z1] of CARD_BOXES) if (b.min.x >= x0 && b.max.x <= x1 && b.min.z >= z0 && b.max.z <= z1 && b.max.y > 1) return true;
  return false;
}
function cardCut(o) {
  const g = o.geometry, pos = g.attributes.position, idx = g.index; if (!pos) return;
  o.updateMatrixWorld(true); const v = new THREE.Vector3(), c = new THREE.Vector3(), keep = [];
  const n = idx ? idx.count : pos.count; let cut = 0;
  const inside = (x, y, z) => { if (y > 0.25) for (const [px, pz, l, w] of CARD_PADS) if (Math.abs(x - px) < l / 2 + 1.6 && Math.abs(z - pz) < w / 2 + 1.6) return true;
    if (y > 1) for (const [x0, x1, z0, z1] of CARD_BOXES) if (x >= x0 && x <= x1 && z >= z0 && z <= z1) return true; return false; };
  for (let i = 0; i < n; i += 3) { c.set(0, 0, 0);
    for (let k = 0; k < 3; k++) { v.fromBufferAttribute(pos, idx ? idx.getX(i + k) : i + k).applyMatrix4(o.matrixWorld); c.add(v); }
    c.multiplyScalar(1 / 3); if (inside(c.x, c.y, c.z)) { cut++; continue; }
    for (let k = 0; k < 3; k++) keep.push(idx ? idx.getX(i + k) : i + k); }
  if (!cut) return;
  const ng = g.clone(); ng.setIndex(keep); o.geometry = ng;
}
function panoWall(tex) {     // направление из точки съёмки → точка на «стене» (цилиндр радиуса wall, сверху — купол)
  const { height: h, wall: R } = CFG.card, Rs = 400, nu = 256, nv = 128, pos = [], uv = [], idx = [];
  for (let j = 0; j <= nv; j++) { const th = j / nv * Math.PI;      // 0 — зенит
    for (let i = 0; i <= nu; i++) { const ph = i / nu * Math.PI * 2;
      const d = new THREE.Vector3(-Math.sin(th) * Math.sin(ph), Math.cos(th), Math.sin(th) * Math.cos(ph));   // u=0.5 — вперёд (−Z), вправо — +X, как у панорамы Blender
      const hz = Math.hypot(d.x, d.z); let t = Math.min(hz > 1e-6 ? R / hz : Rs, Rs);
      if (d.y < 0) t = Math.min(t, (h + 0.05) / -d.y);
      pos.push(d.x * t, h + d.y * t, d.z * t); uv.push(i / nu, 1 - j / nv); } }
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) { const a = j * (nu + 1) + i, b = a + nu + 1; idx.push(a, a + 1, b, b, a + 1, b + 1); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx);
  const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide, toneMapped: false, fog: false }));
  m.position.set(CFG.card.pad[0], 0, CFG.card.pad[1]); m.rotation.y = CFG.card.rot ?? 0; m.renderOrder = -2; m.frustumCulled = false; return m;
}
if (VIEW) {
  document.body.classList.add('viewer'); scene.fog = null;
  camera.fov = 42; camera.updateProjectionMatrix();
  orbit = new OrbitControls(camera, canvas); orbit.enableDamping = true; orbit.maxPolarAngle = Math.PI / 2 - 0.05; orbit.minDistance = 4; orbit.maxDistance = 60;
  const [cx, cz] = CFG.card.pad; orbit.target.set(cx, 2.2, cz); camera.position.set(cx - 18, 12, cz + 22);
  const big = renderer.capabilities.maxTextureSize >= 8192 && !isTouch;
  new THREE.TextureLoader().load(CFG.card.dir + 'pano_' + (big ? '8k' : '4k') + '.jpg', t => {
    t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = renderer.capabilities.getMaxAnisotropy(); scene.add(panoWall(t)); window.__pano = true; });
  addEventListener('message', e => { const d = e.data || {}; if (d.tsk3d !== 'cmd') return; cardCmd(d); });
  window.__cmd = cardCmd;
}
function cardCmd(d) {
  if (d.view) viewSet(d.view);
  if (d.toggle && vgroups[d.toggle]) vgroups[d.toggle].forEach(o => o.visible = !!d.on);
  if ('spin' in d) { orbit.autoRotate = !!d.spin; orbit.autoRotateSpeed = 1.0; }
}
function viewSet(k) { const p = VIEWS && VIEWS[k]; if (!p) return;
  const f = Math.min(2.2, Math.max(1, Math.pow(1.6 / camera.aspect, 0.85)));     // узкий (вертикальный) экран — камера дальше, чтобы конструкция вошла целиком
  camera.position.copy(p[1]).addScaledVector(p[0].clone().sub(p[1]), f); orbit.target.copy(p[1]); orbit.update(); }
function cardExhibit(meta) {
  const ex = meta.exhibits.find(e => e.id === VIEW.id) || meta.exhibits[0]; const vi = Math.min(VIEW.v || 0, ex.variants.length - 1);
  const [cx, cz] = CFG.card.pad, D = Math.max(ex.padL - 6, 21), t = new THREE.Vector3(cx, 2.2, cz);
  VIEWS = { iso: [new THREE.Vector3(cx - 0.6 * D, 0.36 * D, cz + 0.7 * D), t], side: [new THREE.Vector3(cx, 4.2, cz + 0.85 * D), t],
    top: [new THREE.Vector3(cx, 1.25 * D, cz + 0.01), new THREE.Vector3(cx, 0, cz)], along: [new THREE.Vector3(cx - 0.95 * D, 4.5, cz + 0.06 * D), t], scheme: [new THREE.Vector3(cx - 0.62 * D, 0.5 * D, cz + 0.92 * D), new THREE.Vector3(cx + 0.03 * D, 1.6, cz)] };
  const S = D * 0.7 + 4; Object.assign(sun.shadow.camera, { left: -S, right: S, top: S, bottom: -S }); sun.shadow.camera.updateProjectionMatrix();
  sun.target.position.set(cx, 0, cz); sun.position.copy(sun.target.position).addScaledVector(SUN_DIR, 120);
  viewSet('iso');
  loader.load(CFG.varDir + ex.variants[vi].file.replace('.glb', '.glb.wasm'), gl => {
    const root = gl.scene; root.position.set(cx - ex.px, 0, cz - ex.pz);
    const near = (c, r, g, b) => Math.abs(c.r - r) < 0.012 && Math.abs(c.g - g) < 0.012 && Math.abs(c.b - b) < 0.012;
    root.traverse(o => { if (!o.isMesh) return; o.castShadow = true; o.receiveShadow = false;
      for (const m of [].concat(o.material)) if (m && m.isMeshStandardMaterial) m.envMapIntensity = 1.0;
      const m = [].concat(o.material)[0]; if (!m || !m.color) return;
      if (near(m.color, 0.784, 0.271, 0.184)) vgroups.ropes.push(o);
      else if (near(m.color, 0.761, 0.227, 0.173) || near(m.color, 0.106, 0.114, 0.122)) vgroups.bars.push(o); });
    scene.add(root); document.getElementById('start').hidden = true; window.__ready = true;
    if (parent !== window) parent.postMessage({ tsk3d: 'ready' }, '*');
  });
}

function resize() { const w = innerWidth, h = innerHeight; renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); }
addEventListener('resize', resize); resize();
const TEST = new URLSearchParams(location.search).has('test');
if (VIEW && TEST) window.__shot = () => { orbit.update(); renderer.render(scene, camera); return canvas.toDataURL('image/jpeg', 0.9); };
if (TEST) { renderer.setPixelRatio(1); if (!VIEW) renderer.shadowMap.enabled = false; }
function frame(dt) { update(dt); renderer.render(scene, camera); }
if (!TEST) renderer.setAnimationLoop(() => frame(Math.min(0.05, clock.getDelta())));
window.__walk = { EXH, loadVariant, scene, camera, renderer, RIG, MOCAP, driveMocap, poseWalk, avatar, step: (n, dt) => { for (let i = 0; i < n; i++) update(dt); renderer.render(scene, camera); }, pos, get yaw() { return yaw; }, set yaw(v) { yaw = v; }, keys, toggleView, CFG };
