import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";

let renderer = null;
let scene = null;
let camera = null;
let controls = null;
let resizeObs = null;
let rafId = null;
let currentMount = null;
let gyroSync = true;
let activeKey = "";

let rootGroup = null;
let activeRig = null;
const rigs = {};
const gltfRigs = {};
const gltfChecked = {};
const gltfLoader = new GLTFLoader();
let mappingsConfig = null;
let highlightRestore = null;

// Heuristic regex patterns to auto-rig arbitrary downloaded .glb files
const ROLE_PATTERNS = {
  cross: /(^|[^a-z])(cross|btn_?x|button_?x|x_?button)([^a-z]|$)/i,
  circle: /(^|[^a-z])(circle|btn_?o|button_?o|o_?button)([^a-z]|$)/i,
  square: /(^|[^a-z])(square|btn_?sq|square_?btn)([^a-z]|$)/i,
  triangle: /(^|[^a-z])(triangle|btn_?tri|tri_?btn)([^a-z]|$)/i,
  du: /(dpad_?up|d_?up|arrow_?up|hat_?up)/i,
  dd: /(dpad_?down|d_?down|arrow_?down|hat_?down)/i,
  dl: /(dpad_?left|d_?left|arrow_?left|hat_?left)/i,
  dr: /(dpad_?right|d_?right|arrow_?right|hat_?right)/i,
  l1: /(^|[^a-z])(l1|lb|bumper_?l|left_?bumper|shoulder_?l)([^a-z]|$)/i,
  r1: /(^|[^a-z])(r1|rb|bumper_?r|right_?bumper|shoulder_?r)([^a-z]|$)/i,
  l2: /(^|[^a-z])(l2|lt|trigger_?l|left_?trigger)([^a-z]|$)/i,
  r2: /(^|[^a-z])(r2|rt|trigger_?r|right_?trigger)([^a-z]|$)/i,
  share: /(share|create|btn_?share)/i,
  options: /(options|option|start|menu_?btn)/i,
  ps: /(^|[^a-z])(ps_?btn|ps_?button|playstation_?btn|home_?btn|btn_?ps)([^a-z]|$)/i,
  mute: /(mute_?btn|mute_?button|mic_?btn)/i,
  tpad: /(touchpad|touch_?pad|trackpad)/i,
  stickL: /(left_?stick|l_?stick|stick_?l|joystick_?l|thumbstick_?l|analog_?l)/i,
  stickR: /(right_?stick|r_?stick|stick_?r|joystick_?r|thumbstick_?r|analog_?r)/i,
  lightbar: /(light_?bar|led_?bar|led_?strip|emissive_?led|light_?strip)/i,
  muteLed: /(mute_?led|mic_?led)/i,
};

function makeFaceIconTexture(symbol, color, bg = "#15181d") {
  const c = document.createElement("canvas");
  c.width = 256; c.height = 256;
  const ctx = c.getContext("2d");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 256, 256);
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 18;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  const cx = 128, cy = 128;
  if (symbol === "triangle") {
    ctx.beginPath();
    ctx.moveTo(cx, 58); ctx.lineTo(198, 184); ctx.lineTo(58, 184); ctx.closePath();
    ctx.stroke();
  } else if (symbol === "circle") {
    ctx.beginPath(); ctx.arc(cx, cy, 62, 0, Math.PI * 2); ctx.stroke();
  } else if (symbol === "cross") {
    ctx.beginPath();
    ctx.moveTo(72, 72); ctx.lineTo(184, 184);
    ctx.moveTo(184, 72); ctx.lineTo(72, 184);
    ctx.stroke();
  } else if (symbol === "square") {
    ctx.strokeRect(72, 72, 112, 112);
  } else if (symbol === "ps") {
    ctx.font = "bold 92px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("PS", cx, cy + 4);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function makeMicroGrainBump(dotColor = "#ffffff", bgColor = "#808080", spacing = 10, radius = 2.0, repeat = 6) {
  const c = document.createElement("canvas");
  c.width = 128; c.height = 128;
  const ctx = c.getContext("2d");
  ctx.fillStyle = bgColor;
  ctx.fillRect(0, 0, 128, 128);
  ctx.fillStyle = dotColor;
  for (let y = spacing / 2; y < 128; y += spacing) {
    for (let x = (Math.floor(y / spacing) % 2 === 0 ? spacing / 2 : spacing); x < 128; x += spacing) {
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat, repeat);
  return tex;
}

function buildShellShape(widthScale = 1.0, gripSpread = 1.0) {
  const s = new THREE.Shape();
  const w = widthScale, g = gripSpread;
  s.moveTo(-1.35 * w, 1.52);
  s.lineTo(1.35 * w, 1.52);
  s.bezierCurveTo(2.45 * w, 1.52, 2.88 * w, 0.96, 2.98 * w, 0.22);
  s.bezierCurveTo(3.16 * w, -0.68, 3.04 * g, -1.92, 2.38 * g, -2.08);
  s.bezierCurveTo(1.88 * g, -2.2, 1.56 * g, -1.16, 1.18 * w, -0.72);
  s.lineTo(-1.18 * w, -0.72);
  s.bezierCurveTo(-1.56 * g, -1.16, -1.88 * g, -2.2, -2.38 * g, -2.08);
  s.bezierCurveTo(-3.04 * g, -1.92, -3.16 * w, -0.68, -2.98 * w, 0.22);
  s.bezierCurveTo(-2.88 * w, 0.96, -2.45 * w, 1.52, -1.35 * w, 1.52);
  return s;
}

function buildProceduralRig(family, variant) {
  const isPS5 = family === "ds5";
  const isEdge = variant === "edge";
  const group = new THREE.Group();

  const microBump = makeMicroGrainBump("#c8c8c8", "#686868", 8, 1.6, 5);
  const rubberBump = makeMicroGrainBump("#dcdcdc", "#555555", 12, 2.4, 3);

  const shellMat = new THREE.MeshPhysicalMaterial({
    color: isPS5 ? (isEdge ? 0xe5e9ee : 0xe0e5eb) : 0x1c2026,
    roughness: isPS5 ? 0.36 : 0.50,
    metalness: isPS5 ? 0.04 : 0.08,
    clearcoat: isPS5 ? 0.28 : 0.16,
    clearcoatRoughness: isPS5 ? 0.38 : 0.55,
    bumpMap: isPS5 ? microBump : null,
    bumpScale: isPS5 ? 0.008 : 0,
    envMapIntensity: isPS5 ? 0.95 : 0.85,
  });

  const trimMat = new THREE.MeshPhysicalMaterial({
    color: isEdge ? 0x0b0d10 : 0x15181e,
    roughness: isEdge ? 0.10 : 0.42,
    metalness: isEdge ? 0.18 : 0.12,
    clearcoat: isEdge ? 0.95 : 0.28,
    clearcoatRoughness: isEdge ? 0.08 : 0.40,
    envMapIntensity: isEdge ? 1.35 : 0.9,
  });

  const gripMat = new THREE.MeshPhysicalMaterial({
    color: isPS5 ? 0x20242b : 0x171a20,
    roughness: 0.78,
    metalness: 0.04,
    bumpMap: microBump,
    bumpScale: 0.024,
    envMapIntensity: 0.55,
  });

  const rubberMat = new THREE.MeshPhysicalMaterial({
    color: 0x191c21,
    roughness: 0.92,
    metalness: 0.02,
    bumpMap: rubberBump,
    bumpScale: 0.018,
    envMapIntensity: 0.35,
  });

  const btnSideMat = new THREE.MeshPhysicalMaterial({
    color: isPS5 ? 0x282d35 : 0x181c22,
    roughness: 0.22,
    metalness: 0.14,
    clearcoat: 0.8,
    clearcoatRoughness: 0.12,
    envMapIntensity: 1.15,
  });

  const padMat = new THREE.MeshPhysicalMaterial({
    color: isPS5 ? 0xeef1f6 : 0x12151a,
    roughness: isPS5 ? 0.32 : 0.48,
    metalness: 0.04,
    clearcoat: 0.24,
    clearcoatRoughness: 0.42,
    bumpMap: isPS5 ? null : microBump,
    bumpScale: isPS5 ? 0 : 0.006,
    envMapIntensity: 0.9,
  });

  // Main contoured body
  const shellGeo = new THREE.ExtrudeGeometry(buildShellShape(isPS5 ? 1.04 : 1.0, isPS5 ? 1.08 : 1.0), {
    depth: isPS5 ? 0.72 : 0.64,
    bevelEnabled: true,
    bevelThickness: 0.24,
    bevelSize: 0.16,
    bevelSegments: 8,
    curveSegments: 32,
  });
  shellGeo.translate(0, 0, isPS5 ? -0.36 : -0.32);
  const body = new THREE.Mesh(shellGeo, shellMat);
  body.castShadow = true;
  body.receiveShadow = true;
  group.add(body);

  // Palm grips
  [-1, 1].forEach((side) => {
    const grip = new THREE.Mesh(
      new THREE.CapsuleGeometry(isPS5 ? 0.61 : 0.56, isPS5 ? 1.38 : 1.26, 12, 24),
      isPS5 ? shellMat : gripMat
    );
    grip.position.set(side * (isPS5 ? 2.28 : 2.12), -0.92, -0.22);
    grip.rotation.z = side * (isPS5 ? 0.28 : 0.24);
    grip.rotation.x = 0.18;
    grip.castShadow = true;
    group.add(grip);

    if (isPS5) {
      const palmInlay = new THREE.Mesh(new THREE.CapsuleGeometry(0.47, 0.96, 10, 20), gripMat);
      palmInlay.position.set(side * 2.02, -1.04, -0.27);
      palmInlay.rotation.z = side * 0.26;
      palmInlay.rotation.x = 0.22;
      group.add(palmInlay);
    }
  });

  const faceZ = isPS5 ? 0.60 : 0.56;
  if (isPS5) {
    const collarShape = new THREE.Shape();
    collarShape.moveTo(-1.35, 1.56);
    collarShape.lineTo(1.35, 1.56);
    collarShape.lineTo(1.78, -0.45);
    collarShape.bezierCurveTo(1.35, -0.94, 0.65, -0.98, 0, -0.98);
    collarShape.bezierCurveTo(-0.65, -0.98, -1.35, -0.94, -1.78, -0.45);
    collarShape.closePath();
    const collarGeo = new THREE.ExtrudeGeometry(collarShape, {
      depth: 0.08, bevelEnabled: true, bevelThickness: 0.04, bevelSize: 0.04, bevelSegments: 4,
    });
    collarGeo.translate(0, 0, 0.50);
    group.add(new THREE.Mesh(collarGeo, trimMat));
  }

  // Touchpad
  let touchpad;
  if (isPS5) {
    const ps = new THREE.Shape();
    ps.moveTo(-1.14, 1.48); ps.lineTo(1.14, 1.48);
    ps.lineTo(0.95, 0.42); ps.lineTo(-0.95, 0.42); ps.closePath();
    const pg = new THREE.ExtrudeGeometry(ps, {
      depth: 0.06, bevelEnabled: true, bevelThickness: 0.03, bevelSize: 0.03, bevelSegments: 4,
    });
    pg.translate(0, 0, faceZ - 0.01);
    touchpad = new THREE.Mesh(pg, padMat);
  } else {
    touchpad = new THREE.Mesh(new THREE.BoxGeometry(2.06, 1.02, 0.07), padMat);
    touchpad.position.set(0, 0.90, faceZ + 0.02);
  }
  group.add(touchpad);

  const touchDots = [0x86be43, 0x58a6ff].map((col) => {
    const d = new THREE.Mesh(new THREE.SphereGeometry(0.082, 16, 16), new THREE.MeshBasicMaterial({ color: col }));
    d.visible = false;
    d.position.z = faceZ + 0.10;
    group.add(d);
    return d;
  });

  // Lightbar
  const ledMat = new THREE.MeshStandardMaterial({
    color: 0x00a8ff, emissive: 0x00a8ff, emissiveIntensity: 2.3, roughness: 0.15,
  });
  if (isPS5) {
    [-1, 1].forEach((side) => {
      const strip = new THREE.Mesh(new THREE.BoxGeometry(0.078, 1.12, 0.09), ledMat);
      strip.position.set(side * 1.10, 0.94, faceZ + 0.015);
      strip.rotation.z = side * -0.17;
      group.add(strip);
    });
  } else {
    const topBar = new THREE.Mesh(new THREE.BoxGeometry(2.14, 0.22, 0.24), ledMat);
    topBar.position.set(0, 1.56, -0.05);
    group.add(topBar);
    if (variant !== "v1") {
      const frontSlit = new THREE.Mesh(new THREE.BoxGeometry(1.94, 0.06, 0.05), ledMat);
      frontSlit.position.set(0, 1.40, faceZ + 0.06);
      group.add(frontSlit);
    }
  }
  const ledLight = new THREE.PointLight(0x00a8ff, 3.6, 7.0, 1.7);
  ledLight.position.set(0, 1.28, isPS5 ? 1.55 : 0.95);
  group.add(ledLight);

  // DualSense player & mute LEDs
  const playerLedMeshes = [];
  let muteLedMesh = null;
  if (isPS5) {
    for (let i = 0; i < 5; i++) {
      const m = new THREE.Mesh(
        new THREE.BoxGeometry(0.11, 0.032, 0.03),
        new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 0, roughness: 0.2 })
      );
      m.position.set((i - 2) * 0.20, 0.28, faceZ + 0.048);
      group.add(m);
      playerLedMeshes.push(m);
    }
    muteLedMesh = new THREE.Mesh(
      new THREE.BoxGeometry(0.28, 0.075, 0.06),
      new THREE.MeshStandardMaterial({ color: 0x333942, emissive: 0xff7b00, emissiveIntensity: 0, roughness: 0.25 })
    );
    muteLedMesh.position.set(0, -0.63, faceZ + 0.052);
    group.add(muteLedMesh);
  }

  // Speaker grille holes
  for (let r = 0; r < 2; r++) {
    for (let c = -3; c <= 3; c++) {
      const hole = new THREE.Mesh(new THREE.CircleGeometry(0.025, 10), new THREE.MeshBasicMaterial({ color: 0x07080a }));
      hole.position.set(c * 0.095, (isPS5 ? 0.06 : 0.20) - r * 0.08, faceZ + 0.058);
      group.add(hole);
    }
  }

  // Sticks
  const sticks = {};
  [["l", isPS5 ? -1.02 : -1.06, isPS5 ? -0.34 : -0.36], ["r", isPS5 ? 1.02 : 1.06, isPS5 ? -0.34 : -0.36]].forEach(([side, sx, sy]) => {
    const well = new THREE.Mesh(
      new THREE.RingGeometry(0.42, 0.56, 36),
      new THREE.MeshPhysicalMaterial({ color: isPS5 ? 0x0f1216 : 0x262c34, roughness: 0.42, clearcoat: 0.35 })
    );
    well.position.set(sx, sy, faceZ + 0.032);
    group.add(well);

    const pivot = new THREE.Group();
    pivot.position.set(sx, sy, faceZ - 0.02);

    const dome = new THREE.Mesh(new THREE.SphereGeometry(0.40, 28, 18, 0, Math.PI * 2, 0, Math.PI * 0.5), trimMat);
    dome.rotation.x = Math.PI / 2;
    pivot.add(dome);

    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, 0.34, 18), trimMat);
    stem.rotation.x = Math.PI / 2;
    stem.position.z = 0.22;
    pivot.add(stem);

    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.37, 0.35, 0.10, 32), rubberMat);
    cap.rotation.x = Math.PI / 2;
    cap.position.z = 0.40;
    pivot.add(cap);

    const capRim = new THREE.Mesh(new THREE.TorusGeometry(0.31, 0.038, 12, 32), rubberMat);
    capRim.position.z = 0.45;
    pivot.add(capRim);

    group.add(pivot);
    sticks[side] = { pivot, baseZ: faceZ - 0.02 };
  });

  // Buttons
  const buttons = {};
  function registerBtn(name, mesh, restZ, activeColor = 0x86be43) {
    mesh.position.z = restZ;
    group.add(mesh);
    buttons[name] = { mesh, restZ, mat: mesh.material, baseColor: mesh.material.color.getHex(), activeColor };
  }

  const faceCenter = [isPS5 ? 2.02 : 1.98, 0.54];
  [
    ["triangle", 0, 0.48, isPS5 ? "#cfd6df" : "#3ec8a7"],
    ["circle", 0.48, 0, isPS5 ? "#cfd6df" : "#f06d7a"],
    ["cross", 0, -0.48, isPS5 ? "#cfd6df" : "#6b9ef5"],
    ["square", -0.48, 0, isPS5 ? "#cfd6df" : "#d88be8"],
  ].forEach(([name, dx, dy, symCol]) => {
    const tex = makeFaceIconTexture(name, symCol, isPS5 ? "#dfe5ec" : "#151920");
    const sideMat = btnSideMat.clone();
    const topMat = new THREE.MeshPhysicalMaterial({
      map: tex, roughness: 0.18, metalness: 0.08, clearcoat: 0.92, clearcoatRoughness: 0.08, envMapIntensity: 1.15,
    });
    const m = new THREE.Mesh(new THREE.CylinderGeometry(0.20, 0.22, 0.14, 28), [sideMat, topMat, sideMat]);
    m.rotation.x = Math.PI / 2;
    m.position.set(faceCenter[0] + dx, faceCenter[1] + dy, faceZ + 0.08);
    group.add(m);
    buttons[name] = { mesh: m, restZ: faceZ + 0.08, mat: topMat, activeColor: 0x86be43, isTextured: true };
  });

  const dCenter = [isPS5 ? -2.02 : -1.98, 0.54];
  const dCol = isPS5 ? 0xe6ebf0 : 0x1b1f26;
  [["du", 0, 0.36, 0.28, 0.42], ["dd", 0, -0.36, 0.28, 0.42], ["dl", -0.36, 0, 0.42, 0.28], ["dr", 0.36, 0, 0.42, 0.28]].forEach(([name, dx, dy, bw, bh]) => {
    const m = new THREE.Mesh(
      new THREE.BoxGeometry(bw, bh, 0.14),
      new THREE.MeshPhysicalMaterial({ color: dCol, roughness: 0.28, clearcoat: 0.55, clearcoatRoughness: 0.22 })
    );
    m.position.set(dCenter[0] + dx, dCenter[1] + dy, faceZ + 0.08);
    registerBtn(name, m, faceZ + 0.08, 0x86be43);
  });

  const shareM = new THREE.Mesh(
    new THREE.CapsuleGeometry(0.065, 0.19, 8, 12),
    new THREE.MeshPhysicalMaterial({ color: isPS5 ? 0xc8d0da : 0x2d333c, roughness: 0.30, clearcoat: 0.45 })
  );
  shareM.position.set(isPS5 ? -1.46 : -1.36, 1.06, faceZ + 0.06);
  if (isPS5) shareM.rotation.z = 0.22;
  registerBtn("share", shareM, faceZ + 0.06, 0x86be43);

  const optM = new THREE.Mesh(
    new THREE.CapsuleGeometry(0.065, 0.19, 8, 12),
    new THREE.MeshPhysicalMaterial({ color: isPS5 ? 0xc8d0da : 0x2d333c, roughness: 0.30, clearcoat: 0.45 })
  );
  optM.position.set(isPS5 ? 1.46 : 1.36, 1.06, faceZ + 0.06);
  if (isPS5) optM.rotation.z = -0.22;
  registerBtn("options", optM, faceZ + 0.06, 0x86be43);

  const psTopMat = new THREE.MeshPhysicalMaterial({
    map: makeFaceIconTexture("ps", isPS5 ? "#e9edf2" : "#cfd6df", "#14181e"),
    roughness: 0.22, metalness: 0.12, clearcoat: 0.78, clearcoatRoughness: 0.14,
  });
  const psM = new THREE.Mesh(new THREE.CylinderGeometry(0.20, 0.20, 0.10, 28), [btnSideMat.clone(), psTopMat, btnSideMat.clone()]);
  psM.rotation.x = Math.PI / 2;
  psM.position.set(0, isPS5 ? -0.34 : -0.38, faceZ + 0.055);
  group.add(psM);
  buttons.ps = { mesh: psM, restZ: faceZ + 0.055, mat: psTopMat, activeColor: 0x86be43, isTextured: true };

  // L1/R1 bumpers & hinged L2/R2 triggers + Edge metal paddles
  const triggers = {};
  [-1, 1].forEach((side) => {
    const bName = side === -1 ? "l1" : "r1";
    const bumper = new THREE.Mesh(
      new THREE.BoxGeometry(1.12, 0.20, 0.62),
      new THREE.MeshPhysicalMaterial({ color: 0x1e232a, roughness: 0.38, clearcoat: 0.32 })
    );
    bumper.position.set(side * (isPS5 ? 1.98 : 1.88), 1.56, 0.06);
    bumper.rotation.z = side * -0.10;
    group.add(bumper);
    buttons[bName] = { mesh: bumper, restY: 1.56, mat: bumper.material, baseColor: 0x1e232a, activeColor: 0x86be43, axis: "y" };

    const tName = side === -1 ? "l2" : "r2";
    const pivot = new THREE.Group();
    pivot.position.set(side * (isPS5 ? 1.96 : 1.86), 1.50, -0.30);
    const tMesh = new THREE.Mesh(
      new THREE.BoxGeometry(0.96, 0.44, 0.34),
      new THREE.MeshPhysicalMaterial({ color: 0x242a33, roughness: 0.34, clearcoat: 0.38 })
    );
    tMesh.position.set(0, -0.16, -0.22);
    tMesh.rotation.x = 0.24;
    pivot.add(tMesh);
    group.add(pivot);
    triggers[tName] = { pivot, mat: tMesh.material };

    if (isEdge) {
      const paddle = new THREE.Mesh(
        new THREE.BoxGeometry(0.22, 0.90, 0.08),
        new THREE.MeshPhysicalMaterial({ color: 0xc8d0da, roughness: 0.16, metalness: 0.92, clearcoat: 0.4, envMapIntensity: 1.4 })
      );
      paddle.position.set(side * 1.18, -0.68, -0.64);
      paddle.rotation.z = side * 0.26;
      group.add(paddle);
    }
  });

  return {
    type: "procedural",
    group,
    sticks,
    buttons,
    triggers,
    ledMat,
    ledLight,
    touchDots,
    playerLedMeshes,
    muteLedMesh,
    isPS5,
    nodes: [],
    matched: {},
  };
}

function collectMeshMaterials(obj) {
  const mats = [];
  obj.traverse((child) => {
    if (!child.isMesh || !child.material) return;
    if (Array.isArray(child.material)) {
      child.material = child.material.map((m) => m.clone());
      mats.push(...child.material);
    } else {
      child.material = child.material.clone();
      mats.push(child.material);
    }
  });
  return mats;
}

function bindGlbRig(sceneRoot, family, fileName, cfg = {}) {
  const wrapper = new THREE.Group();

  // Normalize size and center
  const box = new THREE.Box3().setFromObject(sceneRoot);
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);
  const maxDim = Math.max(size.x, size.y, size.z) || 1;
  const userScale = typeof cfg.scale === "number" ? cfg.scale : 1.0;
  sceneRoot.scale.setScalar((6.1 / maxDim) * userScale);
  sceneRoot.position.sub(center.multiplyScalar((6.1 / maxDim) * userScale));

  if (Array.isArray(cfg.rotation) && cfg.rotation.length === 3) {
    wrapper.rotation.set(cfg.rotation[0], cfg.rotation[1], cfg.rotation[2]);
  }
  wrapper.add(sceneRoot);

  const byName = new Map();
  const nodeNames = [];
  sceneRoot.traverse((obj) => {
    if (obj.name && (obj.isMesh || obj.isGroup || obj.isObject3D)) {
      if (!byName.has(obj.name)) {
        byName.set(obj.name, obj);
        if (obj.isMesh || obj.children.length > 0) nodeNames.push(obj.name);
      }
    }
    if (obj.isMesh) {
      obj.castShadow = true;
      obj.receiveShadow = true;
    }
  });

  const partsOverride = cfg.parts || {};
  const matched = {};
  const roleObjects = {};

  Object.keys(ROLE_PATTERNS).forEach((role) => {
    let target = null;
    if (partsOverride[role] && byName.has(partsOverride[role])) {
      target = byName.get(partsOverride[role]);
    } else {
      for (const [name, obj] of byName.entries()) {
        if (ROLE_PATTERNS[role].test(name)) {
          target = obj;
          break;
        }
      }
    }
    if (target) {
      matched[role] = target.name;
      const isInteractiveMat = role === "lightbar" || role === "muteLed" || (!role.startsWith("stick") && role !== "tpad");
      roleObjects[role] = {
        obj: target,
        restPos: target.position.clone(),
        restRot: target.rotation.clone(),
        mats: isInteractiveMat ? collectMeshMaterials(target) : [],
      };
    }
  });

  const ledLight = new THREE.PointLight(0x00a8ff, 2.8, 7.0, 1.7);
  ledLight.position.set(0, 1.35, 1.6);
  wrapper.add(ledLight);

  return {
    type: "glb",
    fileName,
    family,
    group: wrapper,
    byName,
    nodes: nodeNames.sort((a, b) => a.localeCompare(b)),
    matched,
    roleObjects,
    pressAxis: cfg.pressAxis || "z",
    pressSign: typeof cfg.pressSign === "number" ? cfg.pressSign : -1,
    pressDepth: typeof cfg.pressDepth === "number" ? cfg.pressDepth : 0.04,
    stickTilt: typeof cfg.stickTilt === "number" ? cfg.stickTilt : 0.42,
    triggerAngle: typeof cfg.triggerAngle === "number" ? cfg.triggerAngle : 0.42,
    ledLight,
    isPS5: family === "ds5",
  };
}

async function loadMappingsConfig() {
  if (mappingsConfig !== null) return mappingsConfig;
  try {
    const res = await fetch("models/mappings.json", { cache: "no-store" });
    mappingsConfig = res.ok ? await res.json() : {};
  } catch {
    mappingsConfig = {};
  }
  return mappingsConfig;
}

async function tryLoadCustomGlb(family, variant) {
  const key = `${family}:${variant}`;
  if (gltfChecked[key]) return gltfRigs[key] || null;
  gltfChecked[key] = true;

  const candidates =
    variant === "edge"
      ? ["dualsense_edge.glb", "dualsense.glb"]
      : family === "ds5"
      ? ["dualsense.glb"]
      : ["ds4.glb"];

  const mapCfg = await loadMappingsConfig();
  for (const fileName of candidates) {
    const url = `models/${fileName}`;
    try {
      const head = await fetch(url, { method: "HEAD", cache: "no-store" });
      if (!head.ok) continue;
      const loaded = await new Promise((resolve) => {
        gltfLoader.load(url, (gltf) => resolve(gltf.scene), undefined, () => resolve(null));
      });
      if (!loaded) continue;
      const cfgKey = fileName.replace(/\.glb$/i, "");
      const rig = bindGlbRig(loaded, family, fileName, mapCfg[cfgKey] || mapCfg[family] || {});
      rig.group.visible = false;
      rootGroup.add(rig.group);
      gltfRigs[key] = rig;
      window.dispatchEvent(new CustomEvent("ds4deck:modelloaded", { detail: getLoadedModelInfo() }));
      return rig;
    } catch {
      continue;
    }
  }
  gltfRigs[key] = null;
  return null;
}

function initScene() {
  if (renderer) return;

  renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;
  renderer.shadowMap.enabled = true;

  scene = new THREE.Scene();

  // Studio environment reflections (PMREM + RoomEnvironment)
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  pmrem.dispose();

  camera = new THREE.PerspectiveCamera(34, 16 / 9, 0.1, 50);
  camera.position.set(0, 1.8, 7.6);

  controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.07;
  controls.minDistance = 3.5;
  controls.maxDistance = 12.5;
  controls.target.set(0, -0.15, 0);

  scene.add(new THREE.HemisphereLight(0xdde8f8, 0x1b222c, 0.55));
  const key = new THREE.DirectionalLight(0xffffff, 1.65);
  key.position.set(4.5, 5.5, 6.2);
  key.castShadow = true;
  scene.add(key);
  const rim = new THREE.DirectionalLight(0x88b8ff, 0.9);
  rim.position.set(-5.0, 2.5, -5.0);
  scene.add(rim);

  const shadowFloor = new THREE.Mesh(new THREE.PlaneGeometry(18, 18), new THREE.ShadowMaterial({ opacity: 0.28 }));
  shadowFloor.rotation.x = -Math.PI / 2;
  shadowFloor.position.y = -2.35;
  shadowFloor.receiveShadow = true;
  scene.add(shadowFloor);

  rootGroup = new THREE.Group();
  rootGroup.rotation.x = -0.32;
  scene.add(rootGroup);

  rigs["ds4:v2"] = buildProceduralRig("ds4", "v2");
  rigs["ds4:v1"] = buildProceduralRig("ds4", "v1");
  rigs["ds5:standard"] = buildProceduralRig("ds5", "standard");
  rigs["ds5:edge"] = buildProceduralRig("ds5", "edge");

  Object.values(rigs).forEach((r) => {
    r.group.visible = false;
    rootGroup.add(r.group);
  });

  selectModel("ds4", "v2");
  startLoop();
}

function selectModel(family, variant) {
  const key = `${family}:${variant}`;
  if (activeKey === key) return;
  activeKey = key;

  Object.values(rigs).forEach((r) => (r.group.visible = false));
  Object.values(gltfRigs).forEach((g) => { if (g) g.group.visible = false; });

  if (gltfRigs[key]) {
    activeRig = gltfRigs[key];
    activeRig.group.visible = true;
    window.dispatchEvent(new CustomEvent("ds4deck:modelloaded", { detail: getLoadedModelInfo() }));
    return;
  }

  activeRig = rigs[key] || rigs[`${family}:standard`] || rigs["ds4:v2"];
  activeRig.group.visible = true;
  window.dispatchEvent(new CustomEvent("ds4deck:modelloaded", { detail: getLoadedModelInfo() }));

  tryLoadCustomGlb(family, variant).then((loaded) => {
    if (loaded && activeKey === key) {
      activeRig.group.visible = false;
      activeRig = loaded;
      activeRig.group.visible = true;
      window.dispatchEvent(new CustomEvent("ds4deck:modelloaded", { detail: getLoadedModelInfo() }));
    }
  });
}

function updateGlbRig(rig, frame) {
  const { r, g, b } = frame.lightbar;
  const col = new THREE.Color(r / 255, g / 255, b / 255);
  rig.ledLight.color.copy(col);
  rig.ledLight.intensity = 0.5 + ((r + g + b) / (255 * 3)) * 3.8;

  const axis = rig.pressAxis;
  const sign = rig.pressSign;
  const depth = rig.pressDepth;

  const btnRoles = ["du", "dd", "dl", "dr", "triangle", "circle", "cross", "square", "l1", "r1", "share", "options", "ps", "mute", "tpad"];
  btnRoles.forEach((role) => {
    const entry = rig.roleObjects[role];
    if (!entry) return;
    const pressed = Boolean(frame.buttons[role]);
    entry.obj.position[axis] = entry.restPos[axis] + (pressed ? sign * depth : 0);
    entry.mats.forEach((mat) => {
      if (mat.emissive) {
        mat.emissive.setHex(pressed ? 0x86be43 : 0x000000);
        mat.emissiveIntensity = pressed ? 0.65 : 0;
      }
    });
  });

  [["stickL", frame.sticks.lx, frame.sticks.ly, frame.buttons.l3], ["stickR", frame.sticks.rx, frame.sticks.ry, frame.buttons.r3]].forEach(([role, rx, ry, l3r3]) => {
    const entry = rig.roleObjects[role];
    if (!entry) return;
    const nx = (rx - 128) / 128;
    const ny = (ry - 128) / 128;
    entry.obj.rotation.y = entry.restRot.y + nx * rig.stickTilt;
    entry.obj.rotation.x = entry.restRot.x + ny * rig.stickTilt;
    entry.obj.position[axis] = entry.restPos[axis] + (l3r3 ? sign * depth * 1.2 : 0);
  });

  [["l2", frame.triggers.l2], ["r2", frame.triggers.r2]].forEach(([role, val]) => {
    const entry = rig.roleObjects[role];
    if (!entry) return;
    const pct = val / 255;
    entry.obj.rotation.x = entry.restRot.x - pct * rig.triggerAngle;
  });

  if (rig.roleObjects.lightbar) {
    rig.roleObjects.lightbar.mats.forEach((mat) => {
      if (mat.emissive) {
        mat.emissive.copy(col);
        mat.emissiveIntensity = 2.0;
      } else if (mat.color) {
        mat.color.copy(col);
      }
    });
  }

  if (rig.roleObjects.muteLed && frame.ds5) {
    rig.roleObjects.muteLed.mats.forEach((mat) => {
      if (mat.emissive) {
        mat.emissive.setHex(0xff7b00);
        mat.emissiveIntensity = frame.ds5.muteLed ? 2.5 : 0;
      }
    });
  }
}

function updateProceduralRig(rig, frame) {
  const { r, g, b } = frame.lightbar;
  const col = new THREE.Color(r / 255, g / 255, b / 255);
  rig.ledMat.color.copy(col);
  rig.ledMat.emissive.copy(col);
  rig.ledLight.color.copy(col);
  rig.ledLight.intensity = 0.6 + ((r + g + b) / (255 * 3)) * 4.2;

  const lx = (frame.sticks.lx - 128) / 128;
  const ly = (frame.sticks.ly - 128) / 128;
  const rx = (frame.sticks.rx - 128) / 128;
  const ry = (frame.sticks.ry - 128) / 128;
  rig.sticks.l.pivot.rotation.y = lx * 0.42;
  rig.sticks.l.pivot.rotation.x = ly * 0.42;
  rig.sticks.l.pivot.position.z = rig.sticks.l.baseZ - (frame.buttons.l3 ? 0.065 : 0);
  rig.sticks.r.pivot.rotation.y = rx * 0.42;
  rig.sticks.r.pivot.rotation.x = ry * 0.42;
  rig.sticks.r.pivot.position.z = rig.sticks.r.baseZ - (frame.buttons.r3 ? 0.065 : 0);

  const l2 = frame.triggers.l2 / 255;
  const r2 = frame.triggers.r2 / 255;
  rig.triggers.l2.pivot.rotation.x = -l2 * 0.48;
  rig.triggers.r2.pivot.rotation.x = -r2 * 0.48;
  rig.triggers.l2.mat.color.setHex(0x242a33).lerp(new THREE.Color(0x86be43), l2 * 0.8);
  rig.triggers.r2.mat.color.setHex(0x242a33).lerp(new THREE.Color(0x86be43), r2 * 0.8);

  Object.entries(rig.buttons).forEach(([key, entry]) => {
    const pressed = Boolean(frame.buttons[key]);
    if (entry.axis === "y") entry.mesh.position.y = entry.restY - (pressed ? 0.045 : 0);
    else entry.mesh.position.z = entry.restZ - (pressed ? 0.05 : 0);
    if (entry.isTextured) {
      entry.mat.emissive.setHex(pressed ? 0x86be43 : 0x000000);
      entry.mat.emissiveIntensity = pressed ? 0.85 : 0;
    } else {
      entry.mat.color.setHex(pressed ? entry.activeColor : entry.baseColor);
    }
  });

  rig.touchDots.forEach((dot, idx) => {
    const p = frame.touch?.[idx];
    if (p && p.active) {
      dot.visible = true;
      dot.position.x = -0.92 + (p.x / 1920) * 1.84;
      dot.position.y = 1.38 - (p.y / (rig.isPS5 ? 1080 : 942)) * 0.90;
    } else dot.visible = false;
  });

  if (rig.isPS5 && frame.ds5) {
    const patterns = { 0: [], 1: [2], 2: [1, 3], 3: [0, 2, 4], 4: [0, 1, 3, 4] };
    const lit = patterns[frame.ds5.playerLed] || [2];
    rig.playerLedMeshes.forEach((m, i) => (m.material.emissiveIntensity = lit.includes(i) ? 2.6 : 0));
    if (rig.muteLedMesh) rig.muteLedMesh.material.emissiveIntensity = frame.ds5.muteLed ? 2.8 : 0;
  }
}

function update(frame) {
  if (!activeRig || !renderer) return;
  selectModel(frame.family || "ds4", frame.variant || (frame.family === "ds5" ? "standard" : "v2"));

  if (activeRig.type === "glb") updateGlbRig(activeRig, frame);
  else updateProceduralRig(activeRig, frame);

  if (gyroSync && rootGroup && frame.gyro) {
    const tx = -0.32 + frame.gyro.x / 1200;
    const ty = frame.gyro.y / 1200;
    const tz = frame.gyro.z / 1600;
    rootGroup.rotation.x += (tx - rootGroup.rotation.x) * 0.08;
    rootGroup.rotation.y += (ty - rootGroup.rotation.y) * 0.08;
    rootGroup.rotation.z += (tz - rootGroup.rotation.z) * 0.08;
  }
}

function getLoadedModelInfo() {
  if (!activeRig) return { source: "procedural", fileName: null, nodes: [], matched: {} };
  return {
    source: activeRig.type,
    fileName: activeRig.fileName || null,
    nodes: activeRig.nodes || [],
    matched: activeRig.matched || {},
    roles: Object.keys(ROLE_PATTERNS),
  };
}

function highlightNode(name) {
  if (highlightRestore) { highlightRestore(); highlightRestore = null; }
  if (!activeRig || activeRig.type !== "glb") return;
  const target = activeRig.byName.get(name);
  if (!target) return;

  const saved = [];
  target.traverse((c) => {
    if (!c.isMesh || !c.material) return;
    const mats = Array.isArray(c.material) ? c.material : [c.material];
    mats.forEach((m) => {
      if (!m.emissive) return;
      saved.push({ m, em: m.emissive.clone(), int: m.emissiveIntensity });
      m.emissive.setHex(0x86be43);
      m.emissiveIntensity = 1.6;
    });
  });

  const timer = setTimeout(() => {
    saved.forEach(({ m, em, int }) => {
      m.emissive.copy(em);
      m.emissiveIntensity = int;
    });
    highlightRestore = null;
  }, 1100);

  highlightRestore = () => {
    clearTimeout(timer);
    saved.forEach(({ m, em, int }) => {
      m.emissive.copy(em);
      m.emissiveIntensity = int;
    });
  };
}

async function reloadCustomModels() {
  Object.values(gltfRigs).forEach((g) => { if (g && rootGroup) rootGroup.remove(g.group); });
  Object.keys(gltfRigs).forEach((k) => delete gltfRigs[k]);
  Object.keys(gltfChecked).forEach((k) => delete gltfChecked[k]);
  mappingsConfig = null;
  const prev = activeKey.split(":");
  activeKey = "";
  if (prev.length === 2) selectModel(prev[0], prev[1]);
}

function startLoop() {
  if (rafId !== null) return;
  const tick = () => {
    rafId = requestAnimationFrame(tick);
    if (!currentMount || !renderer) return;
    controls.update();
    renderer.render(scene, camera);
  };
  tick();
}

function handleResize() {
  if (!currentMount || !renderer || !camera) return;
  const w = currentMount.clientWidth || 640;
  const h = currentMount.clientHeight || 390;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h, false);
}

function mount(container) {
  initScene();
  currentMount = container;
  container.innerHTML = "";
  container.appendChild(renderer.domElement);

  const hint = document.createElement("div");
  hint.className = "stage-hint";
  hint.textContent = "Drag to orbit • Scroll to zoom • Drop ds4.glb / dualsense.glb into frontend/models/";
  container.appendChild(hint);

  if (resizeObs) resizeObs.disconnect();
  resizeObs = new ResizeObserver(handleResize);
  resizeObs.observe(container);
  handleResize();
  startLoop();
}

function unmount() {
  if (resizeObs) { resizeObs.disconnect(); resizeObs = null; }
  if (rafId !== null) { cancelAnimationFrame(rafId); rafId = null; }
  currentMount = null;
}

function resetCamera() {
  if (!camera || !controls) return;
  camera.position.set(0, 1.8, 7.6);
  controls.target.set(0, -0.15, 0);
  controls.update();
}

function setGyroSync(enabled) {
  gyroSync = Boolean(enabled);
  if (!gyroSync && rootGroup) rootGroup.rotation.set(-0.32, 0, 0);
}

window.DS43D = {
  mount,
  unmount,
  update,
  resetCamera,
  setGyroSync,
  getLoadedModelInfo,
  highlightNode,
  reloadCustomModels,
};
window.dispatchEvent(new CustomEvent("ds4deck:3dready"));
