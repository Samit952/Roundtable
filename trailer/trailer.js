// The Roundtable trailer. Every frame is a pure function of the time t (seconds), so the
// render script can step through it frame by frame: window.renderAt(t). Open index.html
// through `npm.cmd run preview` to watch it play in a browser.
import * as THREE from "three";

import { DURATION as TRAILER_LENGTH, STORY_END, locate } from "./timeline.js";

// The story runs on its own 0 to 50 second clock (see timeline.js). clk is the trailer's real
// clock, used for motion that should never stop: bobbing orbs, spinning rings, drifting dust.
const DURATION = STORY_END;
let clk = 0;
let camShiftX = 0;
const W = 1920;
const H = 1080;

// ---------------------------------------------------------------- timing helpers
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const lerp = (a, b, u) => a + (b - a) * u;
const seg = (t, a, b) => clamp((t - a) / (b - a));
const ease = (u) => (u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2);
const easeOut = (u) => 1 - Math.pow(1 - u, 3);
const backOut = (u) => 1 + 2.70158 * Math.pow(u - 1, 3) + 1.70158 * Math.pow(u - 1, 2);
/** 0 outside [a, b], eased up to 1 over `fi` seconds and back down over the last `fo`. */
const win = (t, a, b, fi = 0.45, fo = 0.4) => (t < a || t > b ? 0 : easeOut(Math.min(seg(t, a, a + fi), 1 - seg(t, b - fo, b))));
/** Picks the last [time, value] pair whose time has passed. */
const at = (list, t) => {
  let v = list[0][1];
  for (const [k, val] of list) if (t >= k) v = val;
  return v;
};

// ---------------------------------------------------------------- look (web/src/tokens.css)
const C = {
  bg: "#141311",
  surface: "#1b1a18",
  raised: "#23221f",
  line: "#2e2c28",
  ink: "#edebe6",
  ink3: "#8a857d",
  attention: "#e9b25b",
  danger: "#ef7d6e",
  good: "#7fc79a",
  merged: "#b49af2",
};
const SEATS = [
  { name: "Claude Code", role: "Website and app code", c: "#e08a68", angle: -90 },
  { name: "Antigravity CLI", role: "Writing and research", c: "#7fa2f5", angle: 30 },
  { name: "Codex CLI", role: "Tests and fixes", c: "#7cc79a", angle: 150 },
];
const CLAUDE = 0;
const AGY = 1;
const CODEX = 2;

// ---------------------------------------------------------------- icons (Lucide shapes, ISC license)
const P = {
  check: '<path d="M20 6 9 17l-5-5"/>',
  x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  crown:
    '<path d="M11.562 3.266a.5.5 0 0 1 .876 0L15.39 8.87a1 1 0 0 0 1.516.294L21.183 5.5a.5.5 0 0 1 .798.519l-2.834 10.246a1 1 0 0 1-.956.734H5.81a1 1 0 0 1-.957-.734L2.02 6.02a.5.5 0 0 1 .798-.519l4.276 3.664a1 1 0 0 0 1.516-.294z"/><path d="M5 21h14"/>',
  hourglass:
    '<path d="M5 22h14"/><path d="M5 2h14"/><path d="M17 22v-4.172a2 2 0 0 0-.586-1.414L12 12l-4.414 4.414A2 2 0 0 0 7 17.828V22"/><path d="M7 2v4.172a2 2 0 0 0 .586 1.414L12 12l4.414-4.414A2 2 0 0 0 17 6.172V2"/>',
  pr: '<circle cx="18" cy="18" r="3"/><circle cx="6" cy="6" r="3"/><path d="M13 6h3a2 2 0 0 1 2 2v7"/><path d="M6 9v12"/>',
  merge: '<circle cx="18" cy="18" r="3"/><circle cx="6" cy="6" r="3"/><path d="M6 21V9a9 9 0 0 0 9 9"/>',
  branch: '<path d="M6 3v12"/><circle cx="18" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M18 9a9 9 0 0 1-9 9"/>',
  moon: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/>',
  bell: '<path d="M10.268 21a2 2 0 0 0 3.464 0"/><path d="M3.262 15.326A1 1 0 0 0 4 17h16a1 1 0 0 0 .74-1.673C19.41 13.956 18 12.499 18 8A6 6 0 0 0 6 8c0 4.499-1.411 5.956-2.738 7.326"/>',
  star: '<path d="M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.123 2.123 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.123 2.123 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.122 2.122 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.122 2.122 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.122 2.122 0 0 0 1.597-1.16z"/>',
  alert: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
  right: '<path d="M5 12h14"/><path d="m12 5 7 7-7 7"/>',
  up: '<path d="m5 12 7-7 7 7"/><path d="M12 19V5"/>',
  laptop:
    '<path d="M18 5a2 2 0 0 1 2 2v8.526a2 2 0 0 0 .212.897l1.068 2.127a1 1 0 0 1-.9 1.45H3.62a1 1 0 0 1-.9-1.45l1.068-2.127A2 2 0 0 0 4 15.526V7a2 2 0 0 1 2-2z"/><path d="M20.054 15.987H3.946"/>',
  shield:
    '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/><path d="m9 12 2 2 4-4"/>',
  key: '<path d="M2.586 17.414A2 2 0 0 0 2 18.828V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.172a2 2 0 0 0 1.414-.586l.814-.814a6.5 6.5 0 1 0-4-4z"/><circle cx="16.5" cy="7.5" r=".5"/>',
  sparkles:
    '<path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z"/>',
  play: '<path d="M6 3l14 9-14 9z"/>',
  download: '<path d="M12 15V3"/><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/>',
  folder: '<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>',
  issue: '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="1"/>',
  spin: '<path d="M21 12a9 9 0 1 1-6.219-8.56"/>',
  redo: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/>',
  copy: '<rect width="14" height="14" x="8" y="8" rx="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
  flask:
    '<path d="M10 2v7.527a2 2 0 0 1-.211.896L4.72 20.55a1 1 0 0 0 .9 1.45h12.76a1 1 0 0 0 .9-1.45l-5.069-10.127A2 2 0 0 1 14 9.527V2"/><path d="M8.5 2h7"/><path d="M7 16h10"/>',
  move: '<path d="M15 10l5 5-5 5"/><path d="M4 4v7a4 4 0 0 0 4 4h12"/>',
  gauge: '<path d="m12 14 4-4"/><path d="M3.34 19a10 10 0 1 1 17.32 0"/>',
  phone: '<rect width="14" height="20" x="5" y="2" rx="2"/><path d="M12 18h.01"/>',
};
const icon = (name, cls = "") =>
  `<svg class="i ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${P[name]}</svg>`;
/** The app's mark (web/src/components/Shell.tsx): one ring, three seats in their colours. */
const MARK = `<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="7.5" fill="none" stroke="${C.ink}" stroke-width="1.8"/>${[0, 120, 240]
  .map((deg, i) => {
    const r = ((deg - 90) * Math.PI) / 180;
    return `<circle cx="${12 + Math.cos(r) * 10.2}" cy="${12 + Math.sin(r) * 10.2}" r="1.7" fill="${[SEATS[0].c, SEATS[1].c, SEATS[2].c][i]}"/>`;
  })
  .join("")}</svg>`;
const chip = (s) => `<span class="chip" style="--c:${SEATS[s].c}"><i></i>${SEATS[s].name}</span>`;

// ================================================================= 3D scene
const canvas = document.getElementById("gl");
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(1);
renderer.setSize(W, H, false);
renderer.outputColorSpace = THREE.SRGBColorSpace;
const scene = new THREE.Scene();
scene.background = new THREE.Color(C.bg);
const camera = new THREE.PerspectiveCamera(40, W / H, 0.1, 200);

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const col = (hex) => new THREE.Color(hex);

function glowTexture() {
  const c = document.createElement("canvas");
  c.width = c.height = 256;
  const g = c.getContext("2d");
  const gr = g.createRadialGradient(128, 128, 0, 128, 128, 128);
  gr.addColorStop(0, "rgba(255,255,255,1)");
  gr.addColorStop(0.18, "rgba(255,255,255,0.55)");
  gr.addColorStop(0.5, "rgba(255,255,255,0.12)");
  gr.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = gr;
  g.fillRect(0, 0, 256, 256);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
const GLOW = glowTexture();
const glowSprite = (hex, size) => {
  const s = new THREE.Sprite(
    new THREE.SpriteMaterial({ map: GLOW, color: col(hex), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }),
  );
  s.scale.set(size, size, 1);
  return s;
};

// Lights
scene.add(new THREE.AmbientLight(0xffffff, 0.55));
const key = new THREE.DirectionalLight(0xfff1e0, 1.4);
key.position.set(4, 10, 6);
scene.add(key);
const rimLight = new THREE.DirectionalLight(0x8fb4ff, 0.35);
rimLight.position.set(-6, 4, -8);
scene.add(rimLight);

// Floor: the workflow canvas's dot grid, with soft pools of light under each seat.
const floorMat = new THREE.ShaderMaterial({
  uniforms: {
    uBg: { value: col(C.bg) },
    uDot: { value: col("#3a3732") },
    uDots: { value: 1 },
    uGlowPos: { value: [V(0, 0, 0), V(0, 0, 0), V(0, 0, 0)] },
    uGlowCol: { value: SEATS.map((s) => col(s.c)) },
    uGlow: { value: [0, 0, 0] },
    uCenter: { value: 0 },
    uCenterCol: { value: col(C.attention) },
  },
  vertexShader: `varying vec3 vW; void main(){ vec4 w = modelMatrix*vec4(position,1.0); vW = w.xyz; gl_Position = projectionMatrix*viewMatrix*w; }`,
  fragmentShader: `
    uniform vec3 uBg, uDot, uCenterCol; uniform float uDots, uCenter;
    uniform vec3 uGlowPos[3]; uniform vec3 uGlowCol[3]; uniform float uGlow[3];
    varying vec3 vW;
    void main(){
      vec2 g = fract(vW.xz/0.6) - 0.5;
      float dotm = smoothstep(0.07, 0.035, length(g));
      float dist = length(vW.xz);
      float fade = 1.0 - smoothstep(5.0, 17.0, dist);
      vec3 c = mix(uBg, uDot, dotm*fade*uDots);
      for (int i = 0; i < 3; i++) {
        vec2 d = vW.xz - uGlowPos[i].xz;
        c += uGlowCol[i] * uGlow[i] * exp(-dot(d,d)/3.2) * 0.16;
      }
      c += uCenterCol * uCenter * exp(-dist*dist/14.0) * 0.07;
      gl_FragColor = vec4(c, 1.0);
      #include <colorspace_fragment>
    }`,
  toneMapped: false,
});
const floor = new THREE.Mesh(new THREE.PlaneGeometry(90, 90), floorMat);
floor.rotation.x = -Math.PI / 2;
scene.add(floor);

// The round table.
const table = new THREE.Group();
scene.add(table);
const tableBody = new THREE.Mesh(
  new THREE.CylinderGeometry(3, 3.08, 0.3, 128),
  new THREE.MeshStandardMaterial({ color: "#1f1e1b", roughness: 0.85, metalness: 0.05 }),
);
tableBody.position.y = 0.15;
table.add(tableBody);
const tableTop = new THREE.Mesh(new THREE.CircleGeometry(2.97, 128), new THREE.MeshStandardMaterial({ color: "#23221f", roughness: 0.6, metalness: 0.1 }));
tableTop.rotation.x = -Math.PI / 2;
tableTop.position.y = 0.302;
table.add(tableTop);
const arcMat = (hex, opacity) =>
  new THREE.ShaderMaterial({
    uniforms: { uColor: { value: col(hex) }, uArc: { value: 0 }, uAlpha: { value: opacity } },
    vertexShader: `varying float vA; void main(){ vA = atan(position.y, position.x); gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
    fragmentShader: `uniform vec3 uColor; uniform float uArc, uAlpha; varying float vA;
      void main(){ float f = fract((vA + 1.5707963)/6.2831853 + 1.0); if (f > uArc) discard; gl_FragColor = vec4(uColor, uAlpha);
      #include <colorspace_fragment>
      }`,
    transparent: true,
    toneMapped: false,
  });
const rim = new THREE.Mesh(new THREE.TorusGeometry(3.0, 0.032, 16, 220), arcMat("#d9d4ca", 0.8));
rim.rotation.x = Math.PI / 2;
rim.position.y = 0.3;
table.add(rim);
const innerRing = new THREE.Mesh(new THREE.TorusGeometry(2.1, 0.012, 8, 200), arcMat("#5a564f", 0.9));
innerRing.rotation.x = Math.PI / 2;
innerRing.position.y = 0.31;
table.add(innerRing);
const rimGlow = glowSprite(C.ink, 9);
rimGlow.position.y = 0.35;
rimGlow.material.opacity = 0;
table.add(rimGlow);

// Seats: a small stool with a glowing orb, one colour each.
const SEAT_R = 4.2;
const tablePos = (i) => {
  const a = (SEATS[i].angle * Math.PI) / 180;
  return V(Math.cos(a) * SEAT_R, 0, Math.sin(a) * SEAT_R);
};
const scatterPos = [V(0, 0, -1.6), V(5.8, 0, 0.9), V(-5.8, 0, 0.9)];
const seatObjs = SEATS.map((s) => {
  const g = new THREE.Group();
  const stool = new THREE.Mesh(
    new THREE.CylinderGeometry(0.42, 0.55, 0.45, 48),
    new THREE.MeshStandardMaterial({ color: "#24231f", roughness: 0.7, metalness: 0.1 }),
  );
  stool.position.y = 0.225;
  g.add(stool);
  const stoolRing = new THREE.Mesh(new THREE.TorusGeometry(0.43, 0.022, 8, 64), new THREE.MeshBasicMaterial({ color: col(s.c), toneMapped: false }));
  stoolRing.rotation.x = Math.PI / 2;
  stoolRing.position.y = 0.455;
  g.add(stoolRing);
  const orbMat = new THREE.MeshStandardMaterial({ color: col(s.c).multiplyScalar(0.35), emissive: col(s.c), emissiveIntensity: 0.8, roughness: 0.35, metalness: 0.1 });
  const orb = new THREE.Mesh(new THREE.SphereGeometry(0.4, 48, 32), orbMat);
  orb.position.y = 0.98;
  g.add(orb);
  const halo = glowSprite(s.c, 2.8);
  halo.position.y = 0.98;
  g.add(halo);
  const ringMat = new THREE.MeshBasicMaterial({ color: col(s.c), transparent: true, opacity: 0, toneMapped: false, depthWrite: false });
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.62, 0.018, 8, 96, Math.PI * 1.4), ringMat);
  ring.position.y = 0.98;
  g.add(ring);
  const ring2 = new THREE.Mesh(new THREE.TorusGeometry(0.74, 0.012, 8, 96, Math.PI * 0.9), ringMat);
  ring2.position.y = 0.98;
  g.add(ring2);
  const light = new THREE.PointLight(col(s.c), 6, 7, 1.6);
  light.position.y = 1.3;
  g.add(light);
  scene.add(g);
  return { g, orb, orbMat, halo, ring, ring2, ringMat, stoolRing, light, base: col(s.c) };
});

// The Chair: a gem over the middle of the table.
const chair = new THREE.Group();
scene.add(chair);
const gemMat = new THREE.MeshStandardMaterial({ color: "#5a4420", emissive: col(C.attention), emissiveIntensity: 0.75, roughness: 0.3, metalness: 0.3, flatShading: true });
const gem = new THREE.Mesh(new THREE.OctahedronGeometry(0.42, 0), gemMat);
chair.add(gem);
const gemWire = new THREE.Mesh(
  new THREE.OctahedronGeometry(0.56, 0),
  new THREE.MeshBasicMaterial({ color: col(C.attention), wireframe: true, transparent: true, opacity: 0.35, toneMapped: false }),
);
chair.add(gemWire);
const gemHalo = glowSprite(C.attention, 3.2);
chair.add(gemHalo);
const checkRingMat = new THREE.MeshBasicMaterial({ color: col(C.attention), transparent: true, opacity: 0, toneMapped: false, depthWrite: false });
const checkRing = new THREE.Mesh(new THREE.TorusGeometry(0.85, 0.022, 8, 120, Math.PI * 1.5), checkRingMat);
chair.add(checkRing);
const checkRing2 = new THREE.Mesh(new THREE.TorusGeometry(1.0, 0.014, 8, 120, Math.PI * 0.8), checkRingMat);
chair.add(checkRing2);
const chairLight = new THREE.PointLight(col(C.attention), 0, 6, 1.6);
chair.add(chairLight);
const CHAIR_Y = 1.75;

// Tubes that draw themselves: hand-offs from the Chair, and each seat's branch.
function tube(curve, radius, hex) {
  const mat = new THREE.ShaderMaterial({
    uniforms: { uColor: { value: col(hex) }, uFrom: { value: 0 }, uTo: { value: 0 }, uAlpha: { value: 1 }, uTime: { value: 0 }, uFlow: { value: 0 } },
    vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
    fragmentShader: `uniform vec3 uColor; uniform float uFrom, uTo, uAlpha, uTime, uFlow; varying vec2 vUv;
      void main(){
        float s = vUv.x; if (s < uFrom || s > uTo) discard;
        float head = smoothstep(uTo - 0.1, uTo, s);
        float pulse = 0.5 + 0.5*sin(s*46.0 - uTime*7.0);
        float a = uAlpha * (0.5 + 0.5*head + uFlow*0.45*pulse);
        gl_FragColor = vec4(uColor*(1.0 + head*0.8), a);
        #include <colorspace_fragment>
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  });
  const mesh = new THREE.Mesh(new THREE.TubeGeometry(curve, 160, radius, 10, false), mat);
  scene.add(mesh);
  return { mesh, mat, curve };
}
const beams = SEATS.map((s, i) => {
  const p = tablePos(i);
  const end = V(p.x * 0.9, 0.98, p.z * 0.9);
  return tube(new THREE.QuadraticBezierCurve3(V(0, CHAIR_Y, 0), V(p.x * 0.5, 2.9, p.z * 0.5), end), 0.03, s.c);
});
const branches = SEATS.map((s, i) => {
  const a = (SEATS[i].angle * Math.PI) / 180;
  const pt = (r, da) => V(Math.cos(a + da) * r, 0.03, Math.sin(a + da) * r);
  const curve = new THREE.CatmullRomCurve3([pt(4.2, 0), pt(5.2, 0.04), pt(6.3, 0.13), pt(7.4, 0.2)]);
  const b = tube(curve, 0.045, s.c);
  b.commits = [0.28, 0.55, 0.8, 0.98].map((f) => {
    const m = new THREE.Mesh(new THREE.SphereGeometry(0.11, 20, 12), new THREE.MeshBasicMaterial({ color: col(s.c), toneMapped: false }));
    m.position.copy(curve.getPoint(f));
    m.userData.f = f;
    scene.add(m);
    return m;
  });
  return b;
});

// Ripples on the floor (plan made, PR merged).
const ripple = (hex) => {
  const m = new THREE.Mesh(
    new THREE.RingGeometry(0.96, 1, 128),
    new THREE.MeshBasicMaterial({ color: col(hex), transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }),
  );
  m.rotation.x = -Math.PI / 2;
  m.position.y = 0.33;
  scene.add(m);
  return m;
};
const ripples = [
  { m: ripple(C.attention), t0: 14.0, r: [1, 6.5] },
  { m: ripple(C.attention), t0: 16.55, r: [1, 7.5] },
  { m: ripple(C.good), t0: 28.15, r: [1, 6.0] },
  { m: ripple(C.merged), t0: 32.75, r: [1, 9.0] },
  { m: ripple(C.danger), t0: 38.85, r: [0.6, 3.2], at: CLAUDE },
];

// Dust in the light.
const dust = (() => {
  const n = 420;
  const pos = new Float32Array(n * 3);
  const seed = new Float32Array(n * 4);
  let s = 7;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < n; i++) seed.set([rnd() * 30 - 15, rnd() * 6, rnd() * 26 - 15, rnd() * 6.28], i * 4);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  const pts = new THREE.Points(
    geo,
    new THREE.PointsMaterial({ map: GLOW, size: 0.09, color: col("#b4afa6"), transparent: true, opacity: 0.45, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }),
  );
  scene.add(pts);
  return { pts, pos, seed, n, geo };
})();

// ---------------------------------------------------------------- camera path
// [time, camera position, look-at]. The table slides left or right to make room for panels.
const CAM = [
  [0, [0, 5.2, 15.5], [0, 2.6, 0]],
  [7.3, [0, 5.6, 15.0], [0, 2.6, 0]],
  [9.8, [0, 10.0, 17.5], [0, 3.2, 1.0]],
  [11.7, [0, 10.0, 17.5], [0, 3.2, 1.0]],
  [13.7, [3.2, 8.6, 15.5], [3.2, 3.0, 0.8]],
  [17.5, [3.2, 8.6, 15.5], [3.2, 3.0, 0.8]],
  [18.8, [0, 8.6, 15.5], [0, 3.0, 0.8]],
  [23.4, [0, 8.9, 15.9], [0, 3.0, 0.8]],
  [24.5, [3.2, 8.6, 15.5], [3.2, 3.0, 0.8]],
  [29.9, [3.2, 8.6, 15.5], [3.2, 3.0, 0.8]],
  [31.0, [-1.0, 12.5, 21.0], [-1.0, 3.6, 1.0]],
  [34.9, [-1.0, 12.5, 21.0], [-1.0, 3.6, 1.0]],
  [36.0, [3.2, 8.6, 15.5], [3.2, 3.0, 0.8]],
  [43.0, [3.2, 8.6, 15.5], [3.2, 3.0, 0.8]],
  [45.4, [5.0, 19.5, 0.001], [5.0, 0, 0]],
  [DURATION, [5.0, 19.5, 0.001], [5.0, 0, 0]],
];
const camPos = V(0, 0, 0);
const camLook = V(0, 0, 0);
function placeCamera(t) {
  let i = 0;
  while (i < CAM.length - 2 && t > CAM[i + 1][0]) i++;
  const [t0, p0, l0] = CAM[i];
  const [t1, p1, l1] = CAM[i + 1];
  const u = ease(seg(t, t0, t1));
  camPos.set(lerp(p0[0], p1[0], u), lerp(p0[1], p1[1], u), lerp(p0[2], p1[2], u));
  camLook.set(lerp(l0[0], l1[0], u), lerp(l0[1], l1[1], u), lerp(l0[2], l1[2], u));
  const drift = 1 - seg(t, 43, 45);
  camPos.x += Math.sin(clk * 0.37) * 0.28 * drift + camShiftX;
  camPos.y += Math.sin(clk * 0.23 + 1) * 0.12 * drift;
  camLook.x += camShiftX;
  camera.position.copy(camPos);
  camera.up.set(0, 1, 0);
  camera.lookAt(camLook);
  camera.updateMatrixWorld();
}
const _v = V(0, 0, 0);
const project = (v) => {
  _v.copy(v).project(camera);
  return { x: (_v.x * 0.5 + 0.5) * W, y: (-_v.y * 0.5 + 0.5) * H };
};

// ---------------------------------------------------------------- seat state over time
/** Where seat i stands: scattered at first, then on its place at the table. */
function seatWorld(i, t) {
  const u = ease(seg(t, 7.5 + i * 0.12, 8.9 + i * 0.12));
  const p = scatterPos[i].clone().lerp(tablePos(i), u);
  p.y = Math.sin(Math.PI * u) * 1.4;
  return p;
}
const orbWorld = (i, t) => seatWorld(i, t).add(V(0, 0.98 + Math.sin(clk * 1.7 + i * 2.1) * 0.06, 0));
const chairWorld = () => V(0, CHAIR_Y + Math.sin(clk * 1.3) * 0.06, 0);

/** How busy each seat is, 0..1 (drives the spinning rings and the glow). */
const working = [
  (t) => Math.max(win(t, 0.9, 2.8, 0.3, 0.2), win(t, 18.9, 28.0, 0.4, 0.4), win(t, 33.2, 38.8, 0.4, 0.2)),
  (t) => win(t, 18.9, 27.5, 0.4, 0.4),
  (t) => Math.max(win(t, 4.4, 7.3, 0.3, 0.3), win(t, 18.9, 23.9, 0.4, 0.3), win(t, 26.7, 27.3, 0.2, 0.2), win(t, 40.1, 43.0, 0.4, 0.3)),
];
/** 1 when a seat has hit its limit (shown in red). */
const limited = [(t) => Math.max(win(t, 2.8, 7.6, 0.15, 0.5), win(t, 38.8, 43.2, 0.15, 0.6)), () => 0, () => 0];
const sleepDim = (t) => win(t, 40.95, 42.75, 0.4, 0.5);

function update3D(t) {
  const dim = 1 - sleepDim(t) * 0.75;
  const fin = seg(t, 43.2, 45.0);

  // floor
  floorMat.uniforms.uDots.value = 0.55 + 0.45 * seg(t, 7.5, 9.5);
  floorMat.uniforms.uCenter.value = (seg(t, 8.2, 9.6) * 0.6 + win(t, 13.8, 17.6) * 0.8) * dim;

  // table rises out of the floor, then its rim draws itself
  const rise = ease(seg(t, 7.7, 9.0));
  table.position.y = lerp(-0.62, 0, rise);
  table.visible = t > 7.6;
  rim.material.uniforms.uArc.value = ease(seg(t, 8.3, 9.6));
  innerRing.material.uniforms.uArc.value = ease(seg(t, 8.9, 10.2));
  rimGlow.material.opacity = (seg(t, 8.6, 9.8) * 0.18 + win(t, 9.4, 10.6, 0.3, 0.8) * 0.25 + fin * 0.05) * dim;
  tableTop.material.color.set("#23221f").lerp(col(C.bg), fin * 0.55);

  // seats
  for (let i = 0; i < 3; i++) {
    const s = seatObjs[i];
    const p = seatWorld(i, t);
    s.g.position.copy(p);
    const bob = Math.sin(clk * 1.7 + i * 2.1) * 0.06;
    s.orb.position.y = s.halo.position.y = s.ring.position.y = s.ring2.position.y = 0.98 + bob;
    const w = working[i](t);
    const lim = limited[i](t);
    const tint = s.base.clone().lerp(col(C.danger), lim);
    const flicker = lim > 0 ? 0.75 + 0.25 * Math.sin(clk * 22) : 1;
    s.orbMat.emissive.copy(tint);
    s.orbMat.color.copy(tint).multiplyScalar(0.3);
    s.orbMat.emissiveIntensity = (0.55 + 0.45 * w + 0.2 * Math.sin(clk * 5 + i) * w) * dim * flicker * (1 - lim * 0.25);
    s.halo.material.color.copy(tint);
    s.halo.material.opacity = (0.55 + 0.45 * w) * dim * (1 - fin * 0.25);
    const hs = 2.6 + w * 0.9 + Math.sin(clk * 3 + i) * 0.12 * w;
    s.halo.scale.set(hs, hs, 1);
    s.ringMat.color.copy(tint);
    s.ringMat.opacity = w * 0.95 * dim;
    s.ring.rotation.set(Math.PI / 2 + Math.sin(clk * 0.9 + i) * 0.4, clk * 2.4 + i, 0);
    s.ring2.rotation.set(Math.PI / 2 - 0.5, -clk * 1.7 + i, Math.cos(clk * 0.7) * 0.4);
    s.stoolRing.material.color.copy(tint);
    s.light.color.copy(tint);
    s.light.intensity = (4 + 5 * w) * dim;
    floorMat.uniforms.uGlowPos.value[i].copy(p);
    floorMat.uniforms.uGlowCol.value[i].copy(tint);
    floorMat.uniforms.uGlow.value[i] = (0.8 + 0.9 * w) * dim * (1 - fin * 0.6);
  }

  // the Chair
  const chairIn = backOut(seg(t, 13.55, 14.35));
  const chairOut = 1 - ease(seg(t, 43.2, 44.2));
  const cs = Math.max(0.0001, chairIn * chairOut);
  chair.position.copy(chairWorld(t));
  chair.scale.setScalar(cs);
  const thinking = Math.max(win(t, 13.9, 16.0, 0.3, 0.4), win(t, 24.4, 25.9, 0.3, 0.3), win(t, 27.7, 28.3, 0.2, 0.2));
  gem.rotation.set(0.3, clk * (0.8 + thinking * 4), 0.15);
  gemWire.rotation.set(-0.2, -clk * (0.5 + thinking * 2.5), 0.4);
  gemMat.emissiveIntensity = (0.6 + 0.6 * thinking) * dim;
  gemHalo.material.opacity = (0.55 + 0.45 * thinking) * dim;
  chairLight.intensity = (3 + 6 * thinking) * dim * chairIn;
  const checking = Math.max(win(t, 24.3, 25.9, 0.3, 0.3), win(t, 27.6, 28.3, 0.2, 0.2));
  checkRingMat.opacity = checking * 0.95;
  checkRing.rotation.set(Math.PI / 2 + 0.3, clk * 3.5, 0);
  checkRing2.rotation.set(Math.PI / 2 - 0.4, -clk * 2.6, 0.3);

  // hand-off beams: the plan goes out to all three; the check loop uses Codex's
  for (let i = 0; i < 3; i++) {
    const b = beams[i].mat.uniforms;
    b.uTime.value = clk;
    const d0 = 18.0 + i * 0.12;
    let from = ease(seg(t, d0 + 0.75, d0 + 1.35));
    let to = ease(seg(t, d0, d0 + 0.8));
    let alpha = 0.95;
    let flow = 0;
    if (i === CODEX && t > 23.8 && t < 28.4) {
      from = 0;
      to = 1;
      alpha = Math.max(win(t, 23.85, 24.7, 0.2, 0.3), win(t, 25.95, 26.8, 0.2, 0.3), win(t, 27.25, 28.0, 0.2, 0.3));
      flow = 1;
    }
    if (i === CODEX && t > 39.0 && t < 40.6) {
      from = 0;
      to = 1;
      alpha = win(t, 39.05, 40.3, 0.2, 0.4) * 0.8;
      flow = 1;
    }
    b.uFrom.value = from;
    b.uTo.value = to;
    b.uAlpha.value = alpha * dim;
    b.uFlow.value = flow;
    beams[i].mesh.visible = to > from + 0.001 && alpha > 0.001;
  }

  // branches: each AI's own copy of the project, growing while it works, folded back in as PRs
  const grow = [
    [19.0, 23.4],
    [19.25, 23.6],
    [19.5, 23.2],
  ];
  for (let i = 0; i < 3; i++) {
    const b = branches[i];
    const u = b.mat.uniforms;
    u.uTime.value = clk;
    const to = ease(seg(t, grow[i][0], grow[i][1])) * (1 - ease(seg(t, 30.3 + i * 0.15, 31.1 + i * 0.15)));
    u.uTo.value = to;
    u.uFrom.value = 0;
    u.uAlpha.value = 0.85 * dim;
    u.uFlow.value = working[i](t) > 0.5 ? 1 : 0.3;
    b.mesh.visible = to > 0.002;
    for (const m of b.commits) {
      const f = m.userData.f;
      const show = to >= f ? backOut(clamp((to - f) * 12)) : 0;
      m.visible = show > 0.01;
      m.scale.setScalar(Math.max(0.001, show));
      m.material.color.copy(seatObjs[i].base).multiplyScalar(dim);
    }
  }

  // ripples
  for (const r of ripples) {
    const u = seg(t, r.t0, r.t0 + 1.6);
    const s = lerp(r.r[0], r.r[1], easeOut(u));
    r.m.scale.set(s, s, 1);
    r.m.material.opacity = u > 0 && u < 1 ? (1 - u) * 0.8 : 0;
    r.m.visible = u > 0 && u < 1;
    if (r.at !== undefined) {
      const p = seatWorld(r.at, t);
      r.m.position.set(p.x, 0.05, p.z);
    }
  }

  // dust
  for (let i = 0; i < dust.n; i++) {
    const [x, y, z, ph] = dust.seed.subarray(i * 4, i * 4 + 4);
    dust.pos[i * 3] = x + Math.sin(clk * 0.2 + ph) * 0.6;
    dust.pos[i * 3 + 1] = ((y + clk * 0.12) % 6) + 0.2;
    dust.pos[i * 3 + 2] = z + Math.cos(clk * 0.17 + ph) * 0.6;
  }
  dust.geo.attributes.position.needsUpdate = true;
  dust.pts.material.opacity = 0.4 * dim * (1 - fin * 0.6);
}

// ================================================================= overlay UI
const ui = document.getElementById("ui");
function el(cls, html = "") {
  const d = document.createElement("div");
  d.className = cls;
  d.innerHTML = html;
  ui.appendChild(d);
  return d;
}
/** Positions an overlay element. (ax, ay) is the anchor inside it: 0.5, 0.5 is its centre. */
function place(e, x, y, o = 1, s = 1, ax = 0, ay = 0, rot = 0) {
  if (o <= 0.002) {
    e.style.opacity = "0";
    e.style.visibility = "hidden";
    return;
  }
  e.style.visibility = "visible";
  e.style.opacity = String(o);
  e.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px) translate(${-ax * 100}%,${-ay * 100}%) scale(${s})${rot ? ` rotate(${rot}deg)` : ""}`;
}
/** Sets innerHTML only when it changes, so each frame stays cheap. */
function html(e, h) {
  if (e._h !== h) {
    e._h = h;
    e.innerHTML = h;
  }
}

// ---------------------------------------------------------------- captions
const CAPTIONS = [
  [0.45, 3.55, "", "The problem", "You have three AI coding tools.", "Claude Code, Codex and Antigravity. Each one is great on its own."],
  [3.65, 7.45, "", "The problem", "But they work one at a time.", "Copy, paste, wait. Hit a usage limit. Explain the project again."],
  [11.8, 17.5, "1", "Plan", "Ask once. The Chair plans it.", "It splits your request into small tasks and picks the AI, model and effort for each. You approve."],
  [17.7, 20.65, "2", "Route", "Each task goes to the AI that fits it best.", "One that still has usage left, on the cheapest model that should pass."],
  [20.75, 23.95, "3", "Work", "They all work at the same time.", "Each AI gets its own copy of your project on its own branch. Nobody steps on anybody."],
  [24.05, 27.05, "4", "Check", "The Chair checks every task.", "It runs your tests and reviews the work against the task's done-when list."],
  [27.15, 30.25, "4", "Check", "Not right yet? Back with notes.", "Up to 3 rounds, then you decide. Lessons go in shared notes every AI reads."],
  [30.45, 35.05, "5", "Merge", "Good work lands as a pull request.", "Merge it from your phone. Label an issue <code>roundtable</code> and it becomes a task."],
  [35.3, 38.2, "6", "Usage", "Live usage meters for every AI.", "5-hour and weekly limits, with alerts at 75% and 90%."],
  [38.3, 40.85, "6", "Usage", "Out of usage? Work keeps moving.", "It waits for the reset, moves the task to another AI, or asks you."],
  [40.95, 43.05, "7", "Sleep-proof", "Close the lid. Nothing is lost.", "After sleep or a restart, it picks up where it left off."],
];
const captionEls = CAPTIONS.map(([, , n, k, h, p]) =>
  el("caption", `<div class="kicker">${n ? `<b>${n}</b>` : ""}${k}</div><h2>${h}</h2><p>${p}</p>`),
);
function updateCaptions(t) {
  CAPTIONS.forEach(([a, b], i) => {
    const o = win(t, a, b, 0.45, 0.35);
    place(captionEls[i], 96, 78 + (1 - o) * 18, o);
  });
}

// ---------------------------------------------------------------- seat labels
const labelEls = SEATS.map(() => el("seatlbl"));
const SEAT_STATUS = [
  [
    [0, ""],
    [0.9, "spin|Working..."],
    [2.8, "alert|Usage limit reached|bad"],
    [7.6, ""],
    [18.9, "spin|Working · round 1 of 3"],
    [28.0, "check|Passed · PR #21|good"],
    [30.6, "pr|PR #21 ready to merge|good"],
    [32.7, "merge|#21 merged|merged"],
    [33.2, "spin|Working · #24 header link"],
    [38.8, "alert|Out of usage · back at 4:10 PM|bad"],
  ],
  [
    [0, ""],
    [5.4, "hourglass|Waiting its turn|warn"],
    [7.6, ""],
    [18.9, "spin|Working · round 1 of 3"],
    [27.5, "check|Passed · PR #23|good"],
    [30.6, "pr|PR #23 ready to merge|good"],
    [36.0, "check|Idle · 46% of weekly left|"],
  ],
  [
    [0, ""],
    [4.4, "spin|Starting over..."],
    [7.6, ""],
    [18.9, "spin|Working · round 1 of 3"],
    [23.9, "hourglass|Being checked|warn"],
    [26.7, "spin|Working · round 2 of 3"],
    [27.9, "check|Passed · PR #22|good"],
    [30.6, "pr|PR #22 ready to merge|good"],
    [36.0, "check|Idle|"],
    [40.1, "spin|Working · #24 header link"],
  ],
];
const TONE = { good: C.good, bad: C.danger, warn: C.attention, merged: C.merged };
function updateSeatLabels(t) {
  const roles = seg(t, 9.2, 9.9);
  SEATS.forEach((s, i) => {
    const raw = at(SEAT_STATUS[i], t);
    const [ic, text, tone] = raw ? raw.split("|") : [];
    const st = raw ? `${icon(ic, ic === "spin" ? "spin" : "")}${text}` : "";
    const c = tone ? TONE[tone] : s.c;
    html(
      labelEls[i],
      `<div class="nm" style="--c:${s.c}"><i></i>${s.name}</div>${roles > 0 ? `<div class="rl" style="opacity:${roles}">${s.role}</div>` : ""}<div><span class="st" style="--c:${c}">${st}</span></div>`,
    );
    const p = project(orbWorld(i, t));
    const o = win(t, 0.25, 43.4, 0.6, 0.5) * (1 - sleepDim(t) * 0.5);
    place(labelEls[i], p.x, p.y + 50, o, 1);
  });
}

// ---------------------------------------------------------------- task cards
const S = (i, dx = 0, dy = -150) => (t) => {
  const p = project(orbWorld(i, t));
  return { x: p.x + dx, y: p.y + dy };
};
const CH = (dx = 0, dy = -120) => (t) => {
  const p = project(chairWorld(t));
  return { x: p.x + dx, y: p.y + dy };
};
const FIX = (x, y) => () => ({ x, y });

const ST = {
  work: (n) => `<span class="stt">${icon("spin", "spin")}round ${n} of 3</span>`,
  wait: (w) => `<span class="stt warn">${icon("hourglass")}${w}</span>`,
  check: `<span class="stt warn">${icon("flask")}checking</span>`,
  fail: `<span class="stt bad">${icon("x")}2 tests failing</span>`,
  pass: `<span class="stt good">${icon("check")}passed</span>`,
  limit: `<span class="stt bad">${icon("alert")}limit hit</span>`,
  moved: `<span class="stt warn">${icon("move")}moved</span>`,
  free: `<span class="stt good">${icon("check")}file is free</span>`,
  working: `<span class="stt">${icon("spin", "spin")}working</span>`,
  again: `<span class="stt">${icon("redo")}starting over</span>`,
};
const CARDS = [
  {
    // the problem: one task, passed around by hand
    num: "",
    title: "Add a contact page",
    vis: [0.85, 7.35],
    seat: [[0, CLAUDE], [4.1, CODEX]],
    start: S(CLAUDE),
    moves: [{ a: 3.45, b: 4.35, to: S(CODEX), arc: 140 }],
    status: [[0, ST.working], [2.8, ST.limit], [4.35, ST.again]],
    foot: [[0, "you pasted it in"], [4.35, "you pasted it in, again"]],
  },
  {
    num: "",
    title: "Fix the broken RSS feed",
    vis: [4.9, 7.35],
    seat: [[0, AGY]],
    start: S(AGY),
    moves: [],
    status: [[0, ST.wait("in line")]],
    foot: [[0, "waiting for you"]],
  },
  {
    num: "21",
    title: "Build the contact page",
    vis: [17.95, 30.9],
    seat: [[0, CLAUDE]],
    start: CH(0, -60),
    moves: [
      { a: 18.0, b: 18.85, to: S(CLAUDE, -170, -150), arc: 70 },
      { a: 30.3, b: 30.9, to: FIX(380, 420), arc: 40 },
    ],
    status: [[0, ST.work(1)], [28.0, ST.pass]],
    foot: [[0, "Sonnet · medium"], [18.9, "rt/21-contact-page"]],
  },
  {
    num: "22",
    title: "Fix the broken RSS feed",
    vis: [17.95, 30.9],
    seat: [[0, CODEX]],
    start: CH(0, -60),
    moves: [
      { a: 18.12, b: 19.0, to: S(CODEX), arc: 70 },
      { a: 23.9, b: 24.45, to: CH(-240, -40), arc: 80 },
      { a: 26.0, b: 26.65, to: S(CODEX), arc: 80 },
      { a: 27.3, b: 27.8, to: CH(-240, -40), arc: 80 },
      { a: 28.4, b: 29.0, to: S(CODEX), arc: 60 },
      { a: 30.4, b: 31.0, to: FIX(380, 500), arc: 40 },
    ],
    status: [[0, ST.work(1)], [24.0, ST.check], [24.95, ST.fail], [26.0, ST.work(2)], [27.3, ST.check], [28.1, ST.pass]],
    foot: [[0, "GPT-6.1 Terra · low"], [19.0, "rt/22-rss-feed"]],
  },
  {
    num: "23",
    title: "Write the contact page copy",
    vis: [17.95, 30.9],
    seat: [[0, AGY]],
    start: CH(0, -60),
    moves: [
      { a: 18.24, b: 19.1, to: S(AGY), arc: 70 },
      { a: 30.5, b: 31.1, to: FIX(380, 580), arc: 40 },
    ],
    status: [[0, ST.work(1)], [27.5, ST.pass]],
    foot: [[0, "Gemini 4 Hydrogen · medium"], [19.1, "rt/23-contact-copy"]],
  },
  {
    num: "24",
    title: "Add the contact link to the header",
    vis: [17.95, 43.1],
    seat: [[0, CLAUDE], [39.4, CODEX]],
    start: CH(0, -60),
    moves: [
      { a: 18.36, b: 19.2, to: S(CLAUDE, 170, -150), arc: 70 },
      { a: 33.0, b: 33.6, to: S(CLAUDE, 0, -150), arc: 40 },
      { a: 39.2, b: 40.1, to: S(CODEX), arc: 160 },
    ],
    status: [[0, ST.wait("waits for #21")], [32.75, ST.free], [33.6, ST.work(1)], [38.85, ST.limit], [39.2, ST.moved], [40.1, ST.work(1)]],
    foot: [[0, "Haiku · low"], [19.2, "#21 is editing header.tsx"], [32.75, "rt/24-header-link"], [39.2, "moved to Codex CLI"], [40.1, "rt/24-header-link"]],
  },
];
for (const c of CARDS) c.el = el("card");

function cardPos(card, t) {
  let from = card.start;
  let p = from(t);
  for (const m of card.moves) {
    if (t < m.a) break;
    if (t >= m.b) {
      from = m.to;
      p = from(t);
      continue;
    }
    const u = ease(seg(t, m.a, m.b));
    const f = from(t);
    const to = m.to(t);
    return { x: lerp(f.x, to.x, u), y: lerp(f.y, to.y, u) - Math.sin(Math.PI * u) * (m.arc ?? 90), tilt: Math.sin(Math.PI * u) * Math.sign(to.x - f.x) * 5, moving: true };
  }
  return { ...p, tilt: 0, moving: false };
}
function updateCards(t) {
  for (const c of CARDS) {
    const seat = at(c.seat, t);
    const st = at(c.status, t);
    const ft = at(c.foot, t);
    const need = st === ST.fail || st === ST.limit;
    const ok = st === ST.pass || st === ST.free;
    c.el.className = `card${need ? " need" : ""}${ok ? " ok" : ""}`;
    html(c.el, `<div class="top">${chip(seat)}${st}</div><div class="tt">${c.num ? `<span>${c.num}</span>` : ""}${c.title}</div><div class="ft">${ft}</div>`);
    const p = cardPos(c, t);
    const [a, b] = c.vis;
    const o = win(t, a, b, 0.35, 0.35);
    const pop = backOut(seg(t, a, a + 0.5));
    const s = (0.6 + 0.4 * pop) * (p.moving ? 1.04 : 1) * (1 - sleepDim(t) * 0.04);
    place(c.el, p.x, p.y, o * (1 - sleepDim(t) * 0.5), s, 0.5, 0.5, p.tilt);
  }
}

// ---------------------------------------------------------------- the problem: extras
const copyChip = el("pill dark", `${icon("copy")}<span class="mono">Ctrl+C</span>${icon("right")}<span class="mono">Ctrl+V</span>`);
const bubbles = [
  { e: el("bubble", `<b style="color:${SEATS[CODEX].c}">Codex CLI</b>Which files did Claude change?`), seat: CODEX, a: 4.55, b: 7.4, dx: 0, dy: -300, ax: 0.5 },
  { e: el("bubble", `<b style="color:${SEATS[AGY].c}">Antigravity CLI</b>What does this project do again?`), seat: AGY, a: 5.5, b: 7.4, dx: 0, dy: -300, ax: 0.5 },
  { e: el("bubble", `<b style="color:${SEATS[CLAUDE].c}">Claude Code</b>You've hit your limit. Try again at 4:10 PM.`), seat: CLAUDE, a: 3.0, b: 7.4, dx: 0, dy: -270, ax: 0.5 },
];
const counter = el("counter");
function updateProblem(t) {
  const a = project(orbWorld(CLAUDE, t));
  const b = project(orbWorld(CODEX, t));
  const u = ease(seg(t, 3.45, 4.35));
  place(copyChip, lerp(a.x, b.x, u), lerp(a.y, b.y, u) - 260 - Math.sin(Math.PI * u) * 140, win(t, 3.35, 4.6, 0.2, 0.3), 1, 0.5, 0.5);
  for (const bb of bubbles) {
    const p = project(orbWorld(bb.seat, t));
    const o = win(t, bb.a, bb.b, 0.3, 0.35);
    place(bb.e, p.x + bb.dx, p.y + bb.dy + (1 - o) * 14, o, 0.9 + 0.1 * backOut(seg(t, bb.a, bb.a + 0.4)), bb.ax, 1);
  }
  const n = Math.floor(lerp(3, 41, ease(seg(t, 1.0, 7.0))));
  const r = Math.floor(lerp(0, 6, ease(seg(t, 2.0, 7.0))));
  html(counter, `<span>copy-pastes today: <b>${n}</b></span><span>times you explained the project: <b>${r}</b></span>`);
  place(counter, 96, 990, win(t, 1.0, 7.4, 0.5, 0.35));
}

// ---------------------------------------------------------------- title
const title = el("title", `<div class="wm">${MARK}Roundtable</div><p>Your AI coding tools, working together as one team.</p>`);
function updateTitle(t) {
  const o = win(t, 8.75, 11.55, 0.7, 0.45);
  place(title, 0, 120 + (1 - o) * 30, o, 1);
}

// ---------------------------------------------------------------- chat bar
const REQUEST = "Add a contact page and fix the broken RSS feed";
const chat = el("chat");
function updateChat(t) {
  const n = Math.floor(REQUEST.length * seg(t, 11.95, 13.55));
  const sent = t > 13.7;
  const typed = sent ? "" : REQUEST.slice(0, n);
  const caret = !sent && Math.floor(t * 2.4) % 2 === 0 ? '<span class="caret"></span>' : "";
  html(
    chat,
    `<div class="tx">${typed ? typed + caret : `<span class="ph">Ask the Chair, or @claude @agy ...</span>`}</div><span class="kbd">/</span><div class="send ${n >= REQUEST.length && !sent ? "on" : ""}">${icon("up")}</div>`,
  );
  const press = win(t, 13.58, 13.78, 0.08, 0.1);
  const o = win(t, 11.55, 17.7, 0.4, 0.4);
  place(chat, 960, 960 + (1 - o) * 40, o, 1 - press * 0.03, 0.5, 0.5);
}

// ---------------------------------------------------------------- the plan
const PLAN = [
  [CLAUDE, "21", "Build the contact page", "Sonnet · medium", ""],
  [CODEX, "22", "Fix the broken RSS feed", "GPT-6.1 Terra · low", ""],
  [AGY, "23", "Write the contact page copy", "Gemini 4 Hydrogen · medium", ""],
  [CLAUDE, "24", "Add the contact link to the header", "Haiku · low", "waits for #21: same file"],
];
const plan = el("panel plan");
function updatePlan(t) {
  const rows = PLAN.map(([s, n, tt, model, wait], i) => {
    const o = easeOut(seg(t, 14.35 + i * 0.32, 14.75 + i * 0.32));
    return `<div class="row" style="opacity:${o};transform:translateX(${(1 - o) * 24}px)"><div class="t"><span>${n}</span>${tt}</div>${chip(s)}<div class="r">${icon("gauge")}${model}${wait ? `<span class="wait">${icon("hourglass")} ${wait}</span>` : ""}</div></div>`;
  });
  const approved = t > 16.55;
  const btn = approved ? `<span class="btn done">${icon("check")}Approved</span>` : `<span class="btn">${icon("check")}Approve the plan</span>`;
  html(
    plan,
    `<div class="hd"><h3><span style="color:${C.attention}">${icon("crown")}</span>The Chair's plan</h3><small>4 tasks · 3 AIs</small></div>${rows.join("")}<div class="ft">${btn}<span>or edit any task first</span></div>`,
  );
  const press = win(t, 16.35, 16.6, 0.1, 0.12);
  const o = win(t, 14.05, 17.7, 0.4, 0.45);
  place(plan, 1824, 250 + (1 - o) * 26, o, 1 - press * 0.02, 1, 0);
}

// ---------------------------------------------------------------- the check loop
const check = el("panel check");
function updateCheck(t) {
  const r2 = t > 27.75;
  let body;
  if (!r2) {
    const running = t < 24.95;
    body = `<div class="ln">${running ? `<span class="warn">${icon("spin", "spin")}</span>Running your check command <span class="mono">npm run check</span>` : `<span class="bad">${icon("x")}</span><span>Check command: <span class="mono">npm run check</span> <b class="bad">2 tests failing</b></span>`}</div>`;
    if (t > 25.2) body += `<div class="say"><b>The Chair says:</b> Feed dates are a day off for anyone west of UTC. Use each post's own time zone.</div>`;
    if (t > 25.75) body += `<div class="act"><span class="warn">${icon("redo")}</span>Sent back to Codex CLI with notes for round 2</div>`;
  } else {
    const running = t < 28.05;
    body = `<div class="ln">${running ? `<span class="warn">${icon("spin", "spin")}</span>Running your check command <span class="mono">npm run check</span>` : `<span class="good">${icon("check")}</span><span>Check command: <span class="mono">npm run check</span> <b class="good">passed</b></span>`}</div>`;
    if (t > 28.2) body += `<div class="say"><b>The Chair says:</b> The feed validates and every done-when item is met.</div>`;
    if (t > 28.55) body += `<div class="act"><span class="good">${icon("pr")}</span>Passed. Opening a pull request</div>`;
  }
  check.className = `panel check ${!r2 && t > 24.95 ? "fail" : ""}${r2 && t > 28.05 ? "pass" : ""}`;
  html(
    check,
    `<div class="hd"><h3>${chip(CODEX)} Fix the broken RSS feed</h3><small>Round ${r2 ? 2 : 1} of 3</small></div><div class="bd">${body}</div>`,
  );
  const o = win(t, 24.35, 30.1, 0.4, 0.4);
  place(check, 1824, 250 + (1 - o) * 24, o, 1, 1, 0);
}

const notes = el("panel notes");
html(
  notes,
  `<div class="hd"><h3>Notes</h3><small>shared by every seat</small></div><div class="it"><div class="who" style="color:${SEATS[CODEX].c}">Codex CLI <span>· #22 · just now</span></div><p>Feed dates use each post's own time zone now. Use <span class="mono">formatPostDate()</span> in <span class="mono">lib/dates.ts</span>.</p></div>`,
);
function updateNotes(t) {
  const o = win(t, 28.6, 30.15, 0.4, 0.35);
  place(notes, 1824, 735 + (1 - o) * 20, o, 1, 1, 0);
}

// ---------------------------------------------------------------- pull requests, phone, issues
const prs = el("panel prs");
const PRS = [
  ["22", "Fix the broken RSS feed", CODEX, "rt/22-rss-feed", 30.7],
  ["21", "Build the contact page", CLAUDE, "rt/21-contact-page", 30.9],
  ["23", "Write the contact page copy", AGY, "rt/23-contact-copy", 31.1],
];
function updatePRs(t) {
  const rows = PRS.map(([n, tt, s, br, t0]) => {
    const o = easeOut(seg(t, t0, t0 + 0.4));
    const merged = n === "21" && t > 32.7;
    return `<div class="row" style="opacity:${o}"><div class="ic ${merged ? "m" : ""}">${icon(merged ? "merge" : "pr")}</div><div class="mid"><div class="t"><span>#${n}</span> ${tt}</div><div class="s">${chip(s)}<span>${br}</span><span class="good">${icon("check")} checks passed</span></div></div><span class="tag ${merged ? "merged" : "ready"}">${merged ? "Merged" : "Ready to merge"}</span></div>`;
  });
  html(prs, `<div class="hd"><h3>${icon("pr")} Pull requests</h3><small>3 open · main untouched</small></div>${rows.join("")}`);
  const o = win(t, 30.45, 35.1, 0.4, 0.4);
  place(prs, 96, 352 + (1 - o) * 22, o, 1);
}

const issue = el("panel issue");
function updateIssue(t) {
  const turned = t > 34.05;
  html(
    issue,
    `<span class="ic">${icon(turned ? "check" : "issue")}</span><div><div class="t"><span>Issue #30</span> Add a dark mode toggle</div>${
      turned ? `<div class="mono" style="font-size:15px;color:${C.good};margin-top:4px">became task #25 · back on GitHub when merged</div>` : `<div class="mono muted" style="font-size:15px;margin-top:4px">opened on GitHub</div>`
    }</div><span class="lb" style="opacity:${seg(t, 33.6, 33.75)};transform:scale(${0.6 + 0.4 * backOut(seg(t, 33.6, 33.95))})">roundtable</span>`,
  );
  const o = win(t, 33.2, 35.1, 0.35, 0.35);
  place(issue, 96, 690 + (1 - o) * 20, o, 1);
}

const phone = el("phone");
function updatePhone(t) {
  const n1 = easeOut(seg(t, 31.1, 31.4));
  const n2 = easeOut(seg(t, 31.6, 31.9));
  const n3 = easeOut(seg(t, 32.85, 33.15));
  const tap = win(t, 32.25, 32.65, 0.1, 0.2);
  const y = (base, k) => base - (1 - k) * 30;
  html(
    phone,
    `<div class="scr"></div><div class="isl"></div><div class="dt">Sunday, December 13</div><div class="tm">2:41</div>
     <div class="nt" style="top:${y(212, n1) + n2 * 112 + n3 * 112}px;opacity:${n1}"><div class="h"><i>n</i>ntfy · Roundtable<em>now</em></div><div class="b"><b>Ready to merge</b>#22 Fix the broken RSS feed</div></div>
     <div class="nt" style="top:${y(212, n2) + n3 * 112}px;opacity:${n2};${tap > 0 ? `background:rgb(70 68 64 / 0.9)` : ""}"><div class="h"><i>n</i>ntfy · Roundtable<em>now</em></div><div class="b"><b>Ready to merge</b>#21 Build the contact page</div></div>
     <div class="nt gh" style="top:${y(212, n3)}px;opacity:${n3}"><div class="h"><i>${icon("merge")}</i>GitHub<em>now</em></div><div class="b"><b>Merged</b>#21 Build the contact page into main</div></div>
     <div class="tap" style="left:${150}px;top:${270}px;opacity:${tap};transform:scale(${0.7 + tap * 0.4})"></div>`,
  );
  const o = win(t, 30.7, 35.1, 0.5, 0.4);
  place(phone, 1820, 200 + (1 - o) * 80, o, 1, 1, 0);
}

// ---------------------------------------------------------------- usage
const usage = el("panel usage");
const tw = (t, pts) => {
  // piecewise-linear through [time, value] pairs, eased between them
  if (t <= pts[0][0]) return pts[0][1];
  for (let i = 0; i < pts.length - 1; i++) {
    const [a, va] = pts[i];
    const [b, vb] = pts[i + 1];
    if (t <= b) return lerp(va, vb, ease(seg(t, a, b)));
  }
  return pts[pts.length - 1][1];
};
const METERS = [
  [CLAUDE, (t) => tw(t, [[35.6, 48], [38.2, 92], [38.8, 100]]), (t) => tw(t, [[35.6, 61], [36.45, 75], [38.8, 79]])],
  [AGY, (t) => tw(t, [[35.6, 35], [40, 44]]), (t) => tw(t, [[35.6, 50], [40, 54]])],
  [CODEX, (t) => tw(t, [[35.6, 22], [40, 26], [42.5, 34]]), (t) => tw(t, [[35.6, 18], [42.5, 23]])],
];
function bar(label, v, c) {
  const color = v >= 99.5 ? C.danger : v >= 75 ? C.attention : c;
  return `<div class="bar"><div class="lb"><span>${label}</span><b style="color:${v >= 75 ? color : "inherit"}">${Math.round(v)}%</b></div><div class="tr"><s style="width:${v}%;background:${color}"></s><u style="left:75%"></u><u style="left:90%"></u></div></div>`;
}
function updateUsage(t) {
  const rows = METERS.map(([s, h5, wk]) => {
    const out = s === CLAUDE && t > 38.8;
    return `<div class="seat"><div class="n" style="--c:${SEATS[s].c}"><i></i>${SEATS[s].name}${s === CLAUDE ? ` <span class="chip" style="--c:${SEATS[CLAUDE].c};font-size:14px">${icon("crown")}Chair</span>` : ""}${out ? '<span class="out">Out of usage</span>' : ""}</div>${bar("5-hour", h5(t), SEATS[s].c)}${bar("Weekly", wk(t), SEATS[s].c)}</div>`;
  });
  html(usage, `<div class="hd"><h3>Seats &amp; usage</h3><small>live</small></div>${rows.join("")}`);
  const o = win(t, 35.35, 43.1, 0.4, 0.45);
  place(usage, 1824, 250 + (1 - o) * 22, o * (1 - sleepDim(t) * 0.5), 1, 1, 0);
}
const toasts = [
  { e: el("toast amber", `${icon("alert")}<div>Claude Code weekly limit at 75%<small>Heads-up sent to your phone</small></div>`), a: 36.45, b: 38.5 },
  { e: el("toast red", `${icon("alert")}<div>Claude Code is out of usage<small>Moved #24 to Codex CLI, which has room</small></div>`), a: 38.85, b: 40.85 },
];
function updateToasts(t) {
  for (const x of toasts) {
    const o = win(t, x.a, x.b, 0.3, 0.35);
    place(x.e, 1824, 140 - (1 - o) * 20, o, 1, 1, 0);
  }
}

const sleep = el("sleep");
function updateSleep(t) {
  const awake = t > 42.05;
  html(
    sleep,
    `<div class="m">${icon(awake ? "sun" : "moon")}<div>${awake ? "Woke up. Picking up where it left off." : "Laptop asleep"}</div><small>${awake ? "3 tasks resumed · nothing lost" : "lid closed · 2 tasks mid-run"}</small></div>`,
  );
  place(sleep, 0, 0, sleepDim(t));
}

// ---------------------------------------------------------------- finale
const cta = el(
  "cta",
  `<div class="wm">Roundtable</div><div class="oss">Free and open source.</div><div class="url">${icon("star")}github.com/Samit952/Roundtable</div><div class="row2"><span>Try it with no usage spent:</span><code>npm.cmd start -- --demo</code></div>`,
);
const FEATS = [
  ["laptop", "Runs on your own PC", C.ink],
  ["gauge", "Saves your usage", C.good],
  ["sparkles", "Learns who's best at what", SEATS[AGY].c],
  ["crown", "Claude or Codex as Chair", SEATS[CLAUDE].c],
  ["bell", "Phone alerts with ntfy", C.attention],
  ["issue", "GitHub Issues become tasks", SEATS[CODEX].c],
];
const featEls = FEATS.map(([ic, tx, c]) => el("feat", `<span style="--c:${c}">${icon(ic)}</span>${tx}`));
const byline = el("cta", `<div class="by">Made by Samit Myaka · MIT License · Windows · Node 22+</div>`);
function updateFinale(t) {
  const o = win(t, 44.4, DURATION + 1, 0.6, 0.1);
  place(cta, 1000, 170 + (1 - o) * 30, o, 1);
  FEATS.forEach((_, i) => {
    const a = 45.4 + i * 0.16;
    const fo = win(t, a, DURATION + 1, 0.4, 0.1);
    const colx = i % 2;
    const row = Math.floor(i / 2);
    place(featEls[i], 1000 + colx * 410, 600 + row * 88 + (1 - fo) * 18, fo, 0.94 + 0.06 * backOut(seg(t, a, a + 0.45)));
  });
  place(byline, 1000, 862, win(t, 46.6, DURATION + 1, 0.5, 0.1));
}

// ================================================================= extra scenes
// Shown on top of the table while the story is stopped (see timeline.js). They live in their
// own layer, #ui2, so the story's layer can fade out under them.
const ui2 = document.getElementById("ui2");
function el2(cls, h = "") {
  const d = document.createElement("div");
  d.className = cls;
  d.innerHTML = h;
  ui2.appendChild(d);
  return d;
}
const caption2 = (k, h, p) => el2("caption", `<div class="kicker">${k}</div><h2>${h}</h2><p>${p}</p>`);
/** Fades a caption in and out over [a, b] of the scene's local time. */
function showCaption(e, local, a, b) {
  const o = win(local, a, b, 0.5, 0.4);
  place(e, 96, 78 + (1 - o) * 18, o);
}
/** A panel that slides up into place on the right over [a, b]. */
function showPanel(e, local, a, b, y = 300) {
  const o = win(local, a, b, 0.55, 0.4);
  place(e, 1010, y + (1 - o) * 26, o);
}
const appear = (local, a) => easeOut(seg(local, a, a + 0.35));
const fadeRow = (local, a) => `opacity:${appear(local, a).toFixed(3)};transform:translateY(${((1 - appear(local, a)) * 10).toFixed(1)}px)`;
const chipOf = (s) => `<span class="chip" style="--c:${SEATS[s].c}"><i></i>${SEATS[s].name}</span>`;

// ---- setup: open a table and pick the Chair
const setupCap = caption2("Set up", "Open a project. Pick your Chair.", "Claude Code or Codex plans and checks the work. Any AI you don't have is just skipped.");
const setupPanel = el2("panel xp setup");
function updateSetup(local, len) {
  showCaption(setupCap, local, 0.2, len);
  const chairPick = local > 2.0 ? (local > 2.9 && local < 3.7 ? CODEX : CLAUDE) : -1;
  const opened = local > 4.7;
  const seatRow = [CLAUDE, CODEX, AGY]
    .map((s, i) => `<span class="seatpick" style="${fadeRow(local, 3.4 + i * 0.18)};--c:${SEATS[s].c}">${icon("check")}${SEATS[s].name}</span>`)
    .join("");
  const chairOpt = (s) =>
    `<div class="opt ${chairPick === s ? "on" : ""}" style="--c:${SEATS[s].c}"><i></i><div><b>${SEATS[s].name}</b><small>${s === CLAUDE ? "plans, routes, checks" : "can be the Chair too"}</small></div>${chairPick === s ? icon("crown") : ""}</div>`;
  html(
    setupPanel,
    `<div class="hd"><h3>${icon("folder")}Open a table</h3><small>runs on this PC</small></div>
    <div class="bd">
      <div class="fld" style="${fadeRow(local, 0.9)}"><span class="lb">Project</span><div class="in">${icon("folder")}<b>my-website</b><span class="muted mono">github.com/you/my-website</span></div></div>
      <div class="fld" style="${fadeRow(local, 1.5)}"><span class="lb">Chair</span><div class="opts">${chairOpt(CLAUDE)}${chairOpt(CODEX)}</div></div>
      <div class="fld" style="${fadeRow(local, 3.2)}"><span class="lb">Seats</span><div class="seats">${seatRow}</div></div>
      <div class="ft" style="${fadeRow(local, 4.0)}"><span class="btn ${opened ? "done" : ""}">${opened ? `${icon("check")}Table open` : "Open the table"}</span><span>${opened ? "3 seats ready" : "no account, no sign-up"}</span></div>
    </div>`,
  );
  showPanel(setupPanel, local, 0.4, len, 300);
}

// ---- modes: how much usage to spend
const modesCap = caption2("Models and usage", "The cheapest model that should pass.", "Pick <b>Save usage</b>, <b>Balanced</b> or <b>Best quality</b>, or pin a model and effort for any AI.");
const modesPanel = el2("panel xp modes");
const ROUTES = [
  [21, "Build the contact page", CLAUDE, "Sonnet 5.5", "medium"],
  [22, "Fix the broken RSS feed", CODEX, "gpt-6-luna", "low"],
  [23, "Write the contact page copy", AGY, "gemini-4-hydrogen", "low"],
];
function updateModes(local, len) {
  showCaption(modesCap, local, 0.2, len);
  const mode = local > 1.3 ? 0 : 1;
  const seg3 = ["Save usage", "Balanced", "Best quality"].map((m, i) => `<span class="${mode === i ? "on" : ""}">${m}</span>`).join("");
  const rows = ROUTES.map(
    ([n, tt, s, model, eff], i) =>
      `<div class="rt" style="${fadeRow(local, 2.0 + i * 0.3)}"><div class="t"><span>#${n}</span>${tt}</div><div class="r">${chipOf(s)}<span class="mono">${model}</span><span class="eff">${eff} effort</span></div></div>`,
  ).join("");
  html(
    modesPanel,
    `<div class="hd"><h3>${icon("gauge")}Models and usage</h3><small>per project</small></div>
    <div class="seg3" style="${fadeRow(local, 0.8)}">${seg3}</div>
    ${rows}
    <div class="up" style="${fadeRow(local, 3.6)}">${icon("redo")}<span>A check fails? It tries <b>more effort</b> first, then a <b>stronger model</b>.</span></div>`,
  );
  showPanel(modesPanel, local, 0.4, len, 290);
}

// ---- results: learns, savings, safe by design (one long stop, three parts)
const learnCap = caption2("Learns", "It learns what works.", "Every checked task is saved, and the next one is routed with it. Download it as data any time.");
const learnPanel = el2("panel xp learn");
const RUNS = [
  ["Small fix", CODEX, "gpt-6-luna · low", "passed", "good"],
  ["Page copy", AGY, "gemini-4-hydrogen · low", "passed", "good"],
  ["New page", CLAUDE, "Sonnet 5.5 · medium", "sent back once", "warn"],
  ["Tests", CODEX, "gpt-6-luna · medium", "passed", "good"],
];
function updateLearn(local) {
  showCaption(learnCap, local, 0.2, 6);
  const rows = RUNS.map(
    ([k, s, m, r, c], i) =>
      `<div class="rr" style="${fadeRow(local, 0.9 + i * 0.28)}"><span class="k">${k}</span>${chipOf(s)}<span class="mono m">${m}</span><span class="res ${c}">${c === "good" ? icon("check") : icon("redo")}${r}</span></div>`,
  ).join("");
  const dl = local > 3.9;
  html(
    learnPanel,
    `<div class="hd"><h3>${icon("sparkles")}Routing data</h3><small>${142 + Math.floor(seg(local, 0.9, 2.2) * 4)} checked runs</small></div>
    ${rows}
    <div class="ft" style="${fadeRow(local, 3.2)}"><span class="btn ${dl ? "done" : ""}">${icon(dl ? "check" : "download")}${dl ? "Saved routing-data.csv" : "Download data"}</span><span>which AI, which model, pass or fail</span></div>`,
  );
  showPanel(learnPanel, local, 0.4, 6, 300);
}

const saveCap = caption2("Results", "At least 5x less of your Claude limit.", "Same six tasks: Claude Code alone, then the team with Claude as the Chair.");
const savePanel = el2("panel xp save");
function updateSave(local) {
  showCaption(saveCap, local, 0.2, 11);
  const fill = ease(seg(local, 1.1, 2.6));
  const bar = (label, pts, max, c, sub) =>
    `<div class="br"><div class="lb"><span>${label}</span><b>${(pts * fill).toFixed(pts < 2 ? 0 : 0)} ${Math.round(pts * fill) === 1 ? "point" : "points"}</b></div><div class="tr"><s style="width:${((pts / max) * 100 * fill).toFixed(2)}%;background:${c}"></s></div><small>${sub}</small></div>`;
  const stamp = appear(local, 3.0);
  const tiles = [
    ["55 → 300+", "small tasks per Claude 5-hour limit", 5.2],
    ["1.6x faster", "4 minutes down to 2.5", 5.5],
    ["0 major bugs", "and 2 minor ones", 5.8],
  ]
    .map(([big, sm, a]) => `<div class="tile" style="${fadeRow(local, a)}"><b>${big}</b><small>${sm}</small></div>`)
    .join("");
  html(
    savePanel,
    `<div class="hd"><h3>${icon("gauge")}Claude's 5-hour limit used</h3><small>six small tasks</small></div>
    <div class="bd">
      ${bar("Claude Code alone", 15, 16, SEATS[CLAUDE].c, "Claude did all six tasks")}
      ${bar("Roundtable team", 1, 16, C.good, "Codex did 3, Antigravity did 3, Claude planned and checked")}
      <div class="stamp" style="opacity:${stamp.toFixed(3)};transform:scale(${(0.85 + 0.15 * backOut(seg(local, 3.0, 3.5))).toFixed(3)})">at least 5x less</div>
      <div class="tiles">${tiles}</div>
      <div class="note" style="${fadeRow(local, 6.6)}">A small test in December 2026: one run each way. Your numbers will differ.</div>
    </div>`,
  );
  showPanel(savePanel, local, 0.4, 11, 260);
}

const safeCap = caption2("Safe by design", "It all runs on your computer.", "With the AI plans and logins you already have. Nothing is hosted.");
const safePanel = el2("panel xp safe");
const SAFE = [
  ["laptop", "Runs on your own PC", "no account, no server, nothing to sign up for"],
  ["key", "Your AI logins stay yours", "it only starts the official programs"],
  ["branch", "Your main branch is never touched", "every AI works on its own branch, in its own copy"],
  ["shield", "Secrets stay out of prompts", ".env files and keys are never sent to an AI"],
];
function updateSafe(local) {
  showCaption(safeCap, local, 0.2, 6);
  const rows = SAFE.map(
    ([ic, b, sm], i) => `<div class="sf" style="${fadeRow(local, 0.9 + i * 0.35)}"><span class="ic">${icon(ic)}</span><div><b>${b}</b><small>${sm}</small></div></div>`,
  ).join("");
  html(safePanel, `<div class="hd"><h3>${icon("shield")}Built-in rules</h3><small>always on</small></div>${rows}`);
  showPanel(safePanel, local, 0.4, 6, 320);
}

const EXTRA_PARTS = [setupCap, setupPanel, modesCap, modesPanel, learnCap, learnPanel, saveCap, savePanel, safeCap, safePanel];
function updateExtras(where) {
  for (const e of EXTRA_PARTS) place(e, 0, 0, 0);
  const { scene, local, len } = where;
  if (scene === "setup") updateSetup(local, len);
  if (scene === "modes") updateModes(local, len);
  if (scene === "results") {
    if (local < 6) updateLearn(local);
    else if (local < 17) updateSave(local - 6);
    else updateSafe(local - 17);
  }
}

// ================================================================= frame
function drawStory(t) {
  t = clamp(t, 0, DURATION);
  placeCamera(t);
  update3D(t);
  renderer.render(scene, camera);
  updateCaptions(t);
  updateSeatLabels(t);
  updateProblem(t);
  updateTitle(t);
  updateChat(t);
  updatePlan(t);
  updateCards(t);
  updateCheck(t);
  updateNotes(t);
  updatePRs(t);
  updateIssue(t);
  updatePhone(t);
  updateUsage(t);
  updateToasts(t);
  updateSleep(t);
  updateFinale(t);
  for (const s of document.querySelectorAll(".spin")) s.style.transform = `rotate(${(clk * 400) % 360}deg)`;
}

/** Draws trailer time T: the story, plus any extra scene on top of it. */
function renderAt(T) {
  T = clamp(T, 0, TRAILER_LENGTH);
  clk = T;
  const where = locate(T);
  const on = where.scene ? win(where.local, 0, where.len, 0.55, 0.55) : 0;
  camShiftX = where.shift ? where.shift * ease(Math.min(seg(where.local, 0, 1.1), 1 - seg(where.local, where.len - 1.1, where.len))) : 0;
  drawStory(where.story);
  // The story's own captions and panels step aside while an extra scene plays.
  ui.style.opacity = String(1 - on);
  updateExtras(where);
  // fade in from black at the start, and out to black at the very end
  const black = Math.max(1 - seg(T, 0, 0.6), seg(T, TRAILER_LENGTH - 0.8, TRAILER_LENGTH));
  document.getElementById("stage").style.filter = black > 0 ? `brightness(${1 - black})` : "";
}

// ================================================================= boot
window.DURATION = TRAILER_LENGTH;
window.renderAt = (t) =>
  new Promise((resolve) => {
    renderAt(t);
    requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)));
  });

await document.fonts.ready;
await Promise.all([document.fonts.load('600 20px "Inter Variable"'), document.fonts.load('500 16px "JetBrains Mono Variable"')]);
renderAt(0);
window.__ready = true;

// Preview: play in real time, scaled to the window, with a scrubber.
if (!new URLSearchParams(location.search).has("render")) {
  const stage = document.getElementById("stage");
  const fit = () => {
    const s = Math.min(window.innerWidth / W, (window.innerHeight - 48) / H);
    stage.style.transform = `scale(${s})`;
  };
  fit();
  window.addEventListener("resize", fit);
  const controls = document.getElementById("controls");
  const scrub = document.getElementById("scrub");
  const clock = document.getElementById("clock");
  const play = document.getElementById("play");
  controls.hidden = false;
  scrub.max = String(TRAILER_LENGTH);
  let playing = true;
  let t = Number(new URLSearchParams(location.search).get("t") || 0);
  let last = performance.now();
  play.onclick = () => {
    playing = !playing;
    play.textContent = playing ? "Pause" : "Play";
  };
  scrub.oninput = () => {
    t = Number(scrub.value);
    renderAt(t);
  };
  window.addEventListener("keydown", (e) => {
    if (e.key === " ") play.onclick();
    if (e.key === "ArrowRight") t = Math.min(TRAILER_LENGTH, t + 1);
    if (e.key === "ArrowLeft") t = Math.max(0, t - 1);
  });
  const loop = (now) => {
    if (playing) t = (t + (now - last) / 1000) % TRAILER_LENGTH;
    last = now;
    renderAt(t);
    scrub.value = String(t);
    clock.textContent = `${t.toFixed(2)} s`;
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}
