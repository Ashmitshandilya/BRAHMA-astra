import {
  Group,
  HalfFloatType,
  InstancedBufferAttribute,
  InstancedMesh,
  LinearFilter,
  LinearMipmapLinearFilter,
  Matrix4,
  Mesh,
  OrthographicCamera,
  PerspectiveCamera,
  PlaneGeometry,
  RingGeometry,
  type Scene,
  ShaderMaterial,
  type Texture,
  Vector2,
  Vector3,
  Vector4,
  WebGLRenderTarget,
  type WebGLRenderer,
} from 'three';
import { LIGHT, type Light, NOISE } from './light';

/** How wide the stretch of water is that can carry ripples, and into how many cells it is cut. */
const SPAN = 15;
const CELLS = 256;
const MOST_DROPS = 6;
const STEP_SECONDS = 1 / 60;

const FLAT = /* glsl */ `
varying vec2 vAt;
void main() { vAt = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

/* The height of the water, now and one step ago. Every cell is pulled by its neighbours, which is all a wave is. */
const WAVE = /* glsl */ `
uniform sampler2D uPast;
uniform vec4 uDrops[${MOST_DROPS}];   // place, width, strength
varying vec2 vAt;
void main() {
  const float cell = 1.0 / ${CELLS}.0;
  vec2 now = texture2D(uPast, vAt).rg;
  float around = texture2D(uPast, vAt + vec2(cell, 0.0)).r + texture2D(uPast, vAt - vec2(cell, 0.0)).r
    + texture2D(uPast, vAt + vec2(0.0, cell)).r + texture2D(uPast, vAt - vec2(0.0, cell)).r;
  float next = now.r + (now.r - now.g) * 0.986 + 0.13 * (around - 4.0 * now.r);
  for (int i = 0; i < ${MOST_DROPS}; i++) {
    vec2 d = (vAt - uDrops[i].xy) / uDrops[i].z;
    float r = dot(d, d);
    next += uDrops[i].w * (1.0 - r) * exp(-r);
  }
  vec2 edge = smoothstep(vec2(0.0), vec2(0.08), vAt) * smoothstep(vec2(1.0), vec2(0.92), vAt);
  gl_FragColor = vec4(next * mix(0.9, 1.0, edge.x * edge.y), now.r, 0.0, 1.0);
}
`;

const WATER_VERTEX = /* glsl */ `
varying vec3 vPlace;
void main() {
  vPlace = (modelMatrix * vec4(position, 1.0)).xyz;
  gl_Position = projectionMatrix * viewMatrix * vec4(vPlace, 1.0);
}
`;

const WATER_FRAGMENT = /* glsl */ `
${LIGHT}
${NOISE}
uniform sampler2D uMirror, uWaves;
uniform vec2 uScreen;
varying vec3 vPlace;

float height(vec2 p) { return texture2D(uWaves, p / ${SPAN.toFixed(1)} + 0.5).r; }

/** The slow breathing of a calm surface. */
vec2 swell(vec2 p, float far) {
  vec2 slope = vec2(0.0);
  float size = 1.0, strength = 0.011;
  for (int i = 0; i < 4; i++) {
    vec2 q = p * size + vec2(0.11, 0.17) * uTime * (0.6 + float(i) * 0.5);
    float here = noise(q);
    slope += vec2(noise(q + vec2(0.06, 0.0)) - here, noise(q + vec2(0.0, 0.06)) - here) * strength / 0.06 * exp(-far * size * 0.045);
    size *= 2.3; strength *= 0.52; p = p.yx * 1.03 + 7.0;
  }
  return slope;
}

void main() {
  vec3 view = uEye - vPlace;
  float far = length(view);
  view /= far;
  const float cell = ${(SPAN / CELLS).toFixed(5)};
  vec2 p = vPlace.xz;
  vec2 slope = swell(p, far);
  slope += vec2(height(p + vec2(cell, 0.0)) - height(p - vec2(cell, 0.0)), height(p + vec2(0.0, cell)) - height(p - vec2(0.0, cell))) / (2.0 * cell);
  vec3 normal = normalize(vec3(-slope.x, 1.0, -slope.y));

  // The mirror image was drawn from below and stands upright, so it is looked up upside down.
  vec2 at = gl_FragCoord.xy / uScreen;
  at.y = 1.0 - at.y;
  at += normal.xz * vec2(0.55, 1.25);
  // Small waves smear a reflection up and down, more so the further away it is.
  float smear = 0.0016 + 0.010 * smoothstep(5.0, 26.0, far);
  vec3 mirror = vec3(0.0);
  float all = 0.0;
  for (int i = -3; i <= 3; i++) {
    float weight = exp(-float(i * i) * 0.16);
    mirror += textureLod(uMirror, at + vec2(0.0, float(i) * smear), 0.6 + abs(float(i)) * 0.35).rgb * weight;
    all += weight;
  }
  mirror /= all;

  float facing = max(dot(normal, view), 0.0);
  float bright = 0.02 + 0.98 * pow(1.0 - facing, 5.0);
  vec3 deep = vec3(0.0012, 0.0020, 0.0042);
  float away = length(p - uHeart.xz);
  deep += vec3(0.060, 0.016, 0.022) * uGlow * exp(-away * 1.25);
  vec3 color = mix(deep, mirror * vec3(0.92, 0.95, 1.0), bright);
  // Far away the water dissolves into the air above it.
  color = mix(color, haze(vec3(-view.x, 0.0, -view.z)), smoothstep(14.0, 120.0, far));
  // The crests of ripples catch the light of the lotus.
  vec3 glint = reflect(-view, normal);
  vec3 toHeart = normalize(uHeart - vPlace);
  color += vec3(1.0, 0.60, 0.42) * uGlow * pow(max(dot(glint, toHeart), 0.0), 220.0) * 0.55 * smoothstep(0.004, 0.05, length(slope));
  gl_FragColor = vec4(color, 1.0);
}
`;

const PAD_VERTEX = /* glsl */ `
attribute float aOwn;    // its own number
varying vec3 vPlace, vNormal_;
varying vec2 vAt;
varying float vOwn;
float bend(vec2 p, float own) {
  float r = length(p), a = atan(p.y, p.x);
  return 0.055 * pow(r, 4.0) * (1.0 + 0.55 * sin(a * 3.0 + own * 20.0) + 0.3 * sin(a * 7.0 + own * 9.0)) - 0.014 * exp(-r * r * 60.0);
}
void main() {
  vec2 p = position.xy;
  float d = 0.02, h = bend(p, aOwn);
  vec3 normal = normalize(vec3((h - bend(p + vec2(d, 0.0), aOwn)) / d, 1.0, (bend(p + vec2(0.0, d), aOwn) - h) / d));
  vec4 world = modelMatrix * instanceMatrix * vec4(p.x, h, -p.y, 1.0);
  vPlace = world.xyz;
  vNormal_ = mat3(modelMatrix) * mat3(instanceMatrix) * normal;
  vAt = p;
  vOwn = aOwn;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

const PAD_FRAGMENT = /* glsl */ `
${LIGHT}
${NOISE}
varying vec3 vPlace, vNormal_;
varying vec2 vAt;
varying float vOwn;
void main() {
  float r = length(vAt), a = atan(vAt.y, vAt.x);
  // Veins leave the middle like spokes and fork on the way out.
  float spokes = 11.0 + floor(vOwn * 4.0);
  float wander = (noise(vAt * 2.2 + vOwn * 30.0) - 0.5) * 0.16 * r;
  float one = abs(fract((a + wander) / 6.28318 * spokes) - 0.5);
  float two = abs(fract((a + wander * 1.4) / 6.28318 * spokes * 2.0 + 0.25) - 0.5);
  float fine = fwidth(r) * 1.2;
  float vein = (1.0 - smoothstep(0.0, (0.022 + fine) / max(r, 0.08), 0.5 - one)) + 0.45 * smoothstep(0.30, 0.55, r) * (1.0 - smoothstep(0.0, (0.03 + fine) / r, 0.5 - two));
  vein = clamp(vein, 0.0, 1.0) * smoothstep(0.02, 0.1, r) * (1.0 - smoothstep(0.55, 0.95, r)) / (1.0 + fine * 30.0);

  vec3 normal = normalize(vNormal_ + vec3(noise(vAt * 9.0) - 0.5, 0.0, noise(vAt.yx * 9.0) - 0.5) * 0.16);
  vec3 view = normalize(uEye - vPlace);
  vec3 skin = mix(vec3(0.014, 0.060, 0.040), vec3(0.034, 0.105, 0.060), noise(vAt * 3.0 + vOwn * 11.0));
  skin = mix(skin, vec3(0.085, 0.165, 0.095), vein * 0.6);
  // Dust-fine wax makes the leaf look mottled, and water stands on it in a few drops.
  skin *= 0.75 + 0.5 * noise(vAt * 24.0 + vOwn * 7.0);
  skin = mix(skin, vec3(0.16, 0.055, 0.055), smoothstep(0.90, 1.0, r) * 0.7);

  vec3 toHeart = uHeart - vPlace;
  float far = length(toHeart);
  toHeart /= far;
  vec3 warm = vec3(1.0, 0.62, 0.56) * uGlow * 7.5 / (0.4 + far * far);
  vec3 color = skin * warm * (max(dot(normal, toHeart), 0.0) * 0.9 + 0.06);
  color += warm * pow(max(dot(normal, normalize(toHeart + view)), 0.0), 40.0) * 0.07;
  color += skin * KEY_COLOR * max(dot(normal, KEY), 0.0) * 0.75;
  color += KEY_COLOR * pow(max(dot(normal, normalize(KEY + view)), 0.0), 40.0) * 0.16;
  color += vec3(0.012, 0.018, 0.034) * pow(1.0 - max(dot(normal, view), 0.0), 3.0);
  gl_FragColor = vec4(color, 1.0);
}
`;

/** Leaves floating around the flower: where they lie, how large they are, and how far they are turned. */
const PADS: [x: number, z: number, size: number, turn: number][] = [
  [-2.15, 0.75, 0.74, 0.4],
  [2.3, 0.35, 0.62, 2.1],
  [1.45, 1.85, 0.5, 4.0],
  [-3.35, -0.9, 0.95, 1.2],
  [3.5, -1.5, 0.88, 5.2],
  [-1.0, 2.35, 0.36, 3.3],
  [-4.7, 1.0, 0.7, 2.6],
  [4.6, 0.9, 0.56, 0.9],
  [0.6, -3.2, 0.92, 1.9],
  [-2.4, -3.6, 0.8, 0.2],
];

interface Drop {
  x: number;
  z: number;
  width: number;
  strength: number;
}

export class Water {
  readonly group = new Group();
  private readonly mirror = new WebGLRenderTarget(4, 4, { type: HalfFloatType, generateMipmaps: true, minFilter: LinearMipmapLinearFilter });
  private readonly screen = { value: new Vector2(1, 1) };
  private readonly below = new PerspectiveCamera();
  private readonly waves: { value: Texture | null } = { value: null };
  private readonly past: { value: Texture | null } = { value: null };
  private readonly drops = Array.from({ length: MOST_DROPS }, () => new Vector4(0, 0, 1, 0));
  private readonly waiting: Drop[] = [];
  private fields = [0, 1].map(() => new WebGLRenderTarget(CELLS, CELLS, { type: HalfFloatType, minFilter: LinearFilter, depthBuffer: false }));
  private readonly painter: Mesh;
  private readonly flat = new OrthographicCamera();
  private owed = 0;

  constructor(private readonly light: Light) {
    const surface = new Mesh(
      new PlaneGeometry(240, 240).rotateX(-Math.PI / 2).translate(0, 0, -60),
      new ShaderMaterial({
        uniforms: { ...light, uMirror: { value: this.mirror.texture }, uWaves: this.waves, uScreen: this.screen },
        vertexShader: WATER_VERTEX,
        fragmentShader: WATER_FRAGMENT,
      }),
    );
    this.group.add(surface, this.pads());
    this.painter = new Mesh(
      new PlaneGeometry(2, 2),
      new ShaderMaterial({ uniforms: { uPast: this.past, uDrops: { value: this.drops } }, vertexShader: FLAT, fragmentShader: WAVE, depthTest: false, depthWrite: false }),
    );
    this.waves.value = this.fields[0]!.texture;
  }

  resize(width: number, height: number, detail: number): void {
    this.screen.value.set(width, height);
    this.mirror.setSize(Math.max(4, Math.round(width * detail)), Math.max(4, Math.round(height * detail)));
  }

  /** Lets something touch the water. */
  touch(x: number, z: number, strength = 0.02, width = 0.22): void {
    if (this.waiting.length < 40) this.waiting.push({ x, z, strength, width });
  }

  /** Moves the waves on. */
  flow(renderer: WebGLRenderer, seconds: number): void {
    this.owed = Math.min(this.owed + seconds, STEP_SECONDS * 4);
    while (this.owed >= STEP_SECONDS) {
      this.owed -= STEP_SECONDS;
      for (const slot of this.drops) {
        const drop = this.waiting.shift();
        if (drop) slot.set(drop.x / SPAN + 0.5, drop.z / SPAN + 0.5, drop.width / SPAN, drop.strength);
        else slot.w = 0;
      }
      const [now, next] = this.fields as [WebGLRenderTarget, WebGLRenderTarget];
      this.past.value = now.texture;
      renderer.setRenderTarget(next);
      renderer.render(this.painter, this.flat);
      this.fields = [next, now];
      this.waves.value = next.texture;
    }
  }

  /** Draws what the water will show: the same scene, seen from as far below the surface as the camera is above it. */
  reflect(renderer: WebGLRenderer, scene: Scene, camera: PerspectiveCamera): void {
    const { below } = this;
    below.position.copy(camera.position).setY(-camera.position.y);
    // Looking up where the camera looks down is the same turn with two signs changed.
    below.quaternion.set(-camera.quaternion.x, camera.quaternion.y, -camera.quaternion.z, camera.quaternion.w);
    below.updateMatrixWorld();
    below.projectionMatrix.copy(camera.projectionMatrix);
    below.projectionMatrix.elements[9]! *= -1;
    below.projectionMatrixInverse.copy(below.projectionMatrix).invert();
    this.group.visible = false;
    this.light.uMirrored.value = 1;
    renderer.setRenderTarget(this.mirror);
    renderer.clear();
    renderer.render(scene, below);
    this.light.uMirrored.value = 0;
    this.group.visible = true;
  }

  dispose(): void {
    for (const target of [this.mirror, ...this.fields]) target.dispose();
  }

  private pads(): InstancedMesh {
    const material = new ShaderMaterial({ uniforms: this.light, vertexShader: PAD_VERTEX, fragmentShader: PAD_FRAGMENT });
    const mesh = new InstancedMesh(new RingGeometry(0.001, 1, 80, 14), material, PADS.length);
    PADS.forEach(([x, z, size, turn], i) => {
      mesh.setMatrixAt(i, new Matrix4().makeRotationY(turn).scale(new Vector3(size, size, size)).setPosition(x, 0.018, z));
    });
    mesh.geometry.setAttribute('aOwn', new InstancedBufferAttribute(new Float32Array(PADS.map((_, i) => (i * 0.618) % 1)), 1));
    mesh.frustumCulled = false;
    return mesh;
  }
}
