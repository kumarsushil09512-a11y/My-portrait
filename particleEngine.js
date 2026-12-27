import * as THREE from 'three';

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(45, innerWidth / innerHeight, 0.1, 100);
camera.position.z = 4.5;

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(innerWidth, innerHeight);
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
document.body.appendChild(renderer.domElement);

const vertexShader = `
  attribute vec3 aStartPos;
  attribute float aScale;
  attribute float aSeed;
  attribute float aDelay;
  attribute vec3 aColor;

  uniform float uTime;
  uniform float uProgress;

  varying vec3 vColor;
  varying float vSeed;
  varying float vArrival;
  varying float vLocked;

  float easeOutCubic(float t) {
    float x = 1.0 - t;
    return 1.0 - x * x * x;
  }

  void main() {
    vColor = aColor;
    vSeed = aSeed;

    float span = 0.36;
    float localT = clamp((uProgress - aDelay) / span, 0.0, 1.0);
    float eased = easeOutCubic(localT);

    // 0 during flight -> 1 when completely locked in
    float locked = step(0.999, localT);
    vLocked = locked;
    vArrival = smoothstep(0.55, 1.0, localT);

    // Interpolate from outer 3D shell to exact target pixel
    vec3 pos = mix(aStartPos, position, eased);

    // Swirl only while in flight; strictly 0 once locked
    float swirlEnvelope = sin(localT * 3.14159265) * (1.0 - localT) * (1.0 - locked);
    float angle = swirlEnvelope * (1.8 + aSeed * 2.2);
    float cs = cos(angle);
    float sn = sin(angle);
    pos.xy = mat2(cs, -sn, sn, cs) * pos.xy;

    // Subtle motion only during flight; completely still after forming
    float driftAmp = (1.0 - vArrival) * (1.0 - locked) * 0.08;
    pos.xy += driftAmp * vec2(
      sin(uTime * 1.4 + aSeed * 6.2831),
      cos(uTime * 1.1 + aSeed * 6.2831)
    );

    // Snap exact final position when locked
    pos = mix(pos, position, locked);

    vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
    float sizeBoost = mix(1.25, 1.0, vArrival);
    gl_PointSize = aScale * sizeBoost * (15.5 / -mvPosition.z);
    gl_Position = projectionMatrix * mvPosition;
  }
`;

const fragmentShader = `
  precision highp float;
  uniform float uTime;
  varying vec3 vColor;
  varying float vSeed;
  varying float vArrival;
  varying float vLocked;

  void main() {
    vec2 uv = gl_PointCoord - 0.5;
    float d = length(uv);
    if (d > 0.5) discard;

    // Crisp, fine sprite falloff so adjacent particles blend into a clear portrait
    float core = smoothstep(0.5, 0.08, d);
    float flightPulse = 0.85 + 0.15 * sin(uTime * 2.4 + vSeed * 12.0);
    float pulse = mix(flightPulse, 1.0, vLocked);

    float alpha = mix(0.55, 1.0, vArrival) * core;
    gl_FragColor = vec4(vColor * pulse, alpha);
  }
`;

function randomSpherePoint(minR, maxR) {
  const u = Math.random();
  const v = Math.random();
  const theta = u * 2.0 * Math.PI;
  const phi = Math.acos(2.0 * v - 1.0);
  const r = minR + Math.random() * (maxR - minR);

  return [
    r * Math.sin(phi) * Math.cos(theta),
    r * Math.sin(phi) * Math.sin(theta),
    r * Math.cos(phi),
  ];
}

function buildParticlesFromImage(img) {
  const maxWidth = 360;
  const w = Math.min(maxWidth, img.width || maxWidth);
  const h = Math.max(1, Math.round((img.height / img.width) * w));
  const step = w * h > 95000 ? 2 : 1; // Keep frame rate smooth on very tall/wide images

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(img, 0, 0, w, h);
  const { data } = ctx.getImageData(0, 0, w, h);

  const positions = [];
  const startPositions = [];
  const colors = [];
  const scales = [];
  const seeds = [];
  const delays = [];

  const aspect = h / w;
  const planeW = 3.1;
  const planeH = planeW * aspect;

  for (let y = 0; y < h; y += step) {
    for (let x = 0; x < w; x += step) {
      const i = (y * w + x) * 4;
      const r = data[i] / 255;
      const g = data[i + 1] / 255;
      const b = data[i + 2] / 255;
      const a = data[i + 3] / 255;
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;

      if (a < 0.25 || lum < 0.06) continue;

      const px = (x / w - 0.5) * planeW;
      const py = -(y / h - 0.5) * planeH;
      const pz = (lum - 0.5) * 0.16;

      const [sx, sy, sz] = randomSpherePoint(4.5, 9.0);
      const seed = Math.random();
      const radialBias = Math.min(1, Math.hypot(px, py) / 2.0);
      const delay = Math.min(0.62, seed * 0.46 + radialBias * 0.16);

      positions.push(px, py, pz);
      startPositions.push(sx, sy, sz);

      // Preserve original tones with a subtle luminous lift
      colors.push(
        Math.min(1, r * 1.15 + 0.08),
        Math.min(1, g * 1.15 + 0.10),
        Math.min(1, b * 1.18 + 0.16)
      );
      scales.push(0.45 + lum * 0.75);
      seeds.push(seed);
      delays.push(delay);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('aStartPos', new THREE.Float32BufferAttribute(startPositions, 3));
  geometry.setAttribute('aColor', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setAttribute('aScale', new THREE.Float32BufferAttribute(scales, 1));
  geometry.setAttribute('aSeed', new THREE.Float32BufferAttribute(seeds, 1));
  geometry.setAttribute('aDelay', new THREE.Float32BufferAttribute(delays, 1));

  const material = new THREE.ShaderMaterial({
    vertexShader,
    fragmentShader,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uProgress: { value: 0 },
    },
  });

  const points = new THREE.Points(geometry, material);
  scene.add(points);
  return material;
}

const loader = new THREE.TextureLoader();
let shaderMaterial = null;
let animStartTime = null;
const DURATION = 3.2;

loader.load('./subject.png', (tex) => {
  shaderMaterial = buildParticlesFromImage(tex.image);
  animStartTime = performance.now();
});

function replay() {
  if (!shaderMaterial) return;
  animStartTime = performance.now();
}

addEventListener('click', replay);
addEventListener('keydown', (e) => {
  if (e.code === 'Space') replay();
});

const clock = new THREE.Clock();
function animate() {
  requestAnimationFrame(animate);
  const elapsed = clock.getElapsedTime();

  if (shaderMaterial && animStartTime !== null) {
    const progress = Math.min(1, (performance.now() - animStartTime) / (DURATION * 1000));
    shaderMaterial.uniforms.uTime.value = elapsed;
    shaderMaterial.uniforms.uProgress.value = progress;

    // Stop camera movement once assembly completes
    const camT = Math.min(1, progress * 1.15);
    camera.position.z = THREE.MathUtils.lerp(5.4, 4.3, camT);
  }

  renderer.render(scene, camera);
}
animate();

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});