import {
  BufferAttribute,
  CatmullRomCurve3,
  CustomBlending,
  DepthTexture,
  DoubleSide,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  LatheGeometry,
  LinearMipmapLinearFilter,
  Matrix4,
  MaxEquation,
  Mesh,
  OneFactor,
  OrthographicCamera,
  RepeatWrapping,
  Scene,
  ShaderMaterial,
  TubeGeometry,
  Vector2,
  Vector3,
  WebGLRenderTarget,
  type WebGLRenderer,
} from 'three';
import { dice, KEY, LIGHT, type Light, NOISE } from './light';

/* A lotus that is grown, not modelled: every petal is a curved sheet worked out in the vertex shader,
   so the flower can open and close, breathe, and carry light from its heart through the petals. */

/** One ring of petals. Lean is the angle from upright where the petal starts, curl how far it bends on its way. */
interface Whorl {
  count: number;
  length: number;
  width: number;
  radius: number;
  height: number;
  cup: number;
  open: [lean: number, curl: number];
  closed: [lean: number, curl: number];
}

const WHORLS: Whorl[] = [
  { count: 9, length: 1.9, width: 1.16, radius: 0.16, height: 0.2, cup: 0.8, open: [1.8, -1.0], closed: [1.02, -2.12] },
  { count: 8, length: 1.86, width: 1.16, radius: 0.15, height: 0.24, cup: 0.94, open: [1.58, -1.06], closed: [0.96, -2.06] },
  { count: 8, length: 1.6, width: 1.0, radius: 0.13, height: 0.28, cup: 1.05, open: [1.38, -1.06], closed: [0.86, -1.95] },
  { count: 7, length: 1.14, width: 0.72, radius: 0.11, height: 0.32, cup: 1.12, open: [1.24, -1.0], closed: [0.72, -1.7] },
];

const GOLDEN = 2.399963;

const PETAL = /* glsl */ `
uniform float uOpen;
attribute vec4 aSize;    // length, width, radius and height where it starts
attribute vec4 aPose;    // lean and curl when open, lean and curl when closed
attribute vec4 aOwn;     // turn around the stem, cup, its own number, ring from 0 outside to 1 inside

float outline(float v) {
  float rise = mix(0.24, 1.0, smoothstep(-0.04, 0.6, v));
  float fall = pow(max(1.0 - pow(v, 3.3), 0.0), 0.72);
  return rise * fall;
}

vec3 petal(vec2 q) {
  float v = q.y, own = aOwn.z;
  // Outer petals move first, and each breathes in its own time.
  float open = smoothstep(aOwn.w * 0.28, 0.72 + aOwn.w * 0.28, uOpen);
  open += 0.018 * sin(uTime * 0.55 + own * 6.28);
  float lean = mix(aPose.z, aPose.x, open), curl = mix(aPose.w, aPose.y, open);
  lean += 0.012 * sin(uTime * 0.8 + own * 17.0);

  vec2 p = aSize.zw;
  float stride = v * aSize.x / 10.0, angle = lean;
  for (int i = 0; i < 10; i++) {
    float s = (float(i) + 0.5) * 0.1 * v;
    angle = lean + curl * s + 0.2 * open * smoothstep(0.66, 1.0, s);
    p += stride * vec2(sin(angle), cos(angle));
  }
  angle = lean + curl * v + 0.2 * open * smoothstep(0.66, 1.0, v);

  float half_ = aSize.y * 0.5 * outline(v);
  float cup = mix(1.35, aOwn.y, open) * mix(1.15, 0.62, v);
  float round_ = half_ / cup, a = q.x * cup;
  float across = round_ * sin(a), in_ = round_ * (1.0 - cos(a));
  // The edge is never quite even, and no petal is quite straight.
  float edge = q.x * q.x;
  in_ += edge * 0.035 * sin(v * 9.0 + own * 40.0 + q.x * 2.0) * smoothstep(0.15, 0.5, v);
  across += aSize.x * 0.05 * (own - 0.5) * v * v;
  p += in_ * vec2(-cos(angle), sin(angle));

  float c = cos(aOwn.x), s = sin(aOwn.x);
  return vec3(c * p.x - s * across, p.y, s * p.x + c * across);
}
`;

const AROUND = /* glsl */ `
/** The heart in the flower's own space, and where a direction from it lies on a map of all directions. */
const vec3 HEART = vec3(0.0, 0.92, 0.0);
vec2 around(vec3 away) { return vec2(atan(away.z, away.x) / 6.28318531, asin(clamp(away.y / length(away), -1.0, 1.0)) / 3.14159265) + 0.5; }
`;

const PETAL_VERTEX = /* glsl */ `
${LIGHT}
${PETAL}
varying vec2 vAt;
varying vec3 vPlace, vLocal, vInward, vAlong;
varying vec2 vOwn;
void main() {
  vec2 q = position.xy;
  vec2 safe = vec2(q.x, clamp(q.y, 0.012, 0.985));
  vec3 here = petal(q), base = petal(safe);
  vec3 across = petal(safe + vec2(0.012, 0.0)) - base;
  vec3 along = petal(safe - vec2(0.0, 0.012)) - base;
  vInward = mat3(modelMatrix) * normalize(cross(along, across));
  vAlong = mat3(modelMatrix) * normalize(-along);
  vec4 world = modelMatrix * vec4(here, 1.0);
  vPlace = world.xyz;
  vLocal = here;
  vAt = q;
  vOwn = aOwn.zw;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

const PETAL_FRAGMENT = /* glsl */ `
${LIGHT}
${NOISE}
${AROUND}
uniform sampler2D uShade, uVeils;
uniform mat4 uShadeMatrix;
varying vec2 vAt;
varying vec3 vPlace, vLocal, vInward, vAlong;
varying vec2 vOwn;

/** How much of the key light reaches this point past the other petals. */
float reached(vec3 normal) {
  vec3 p = (uShadeMatrix * vec4(vPlace + normal * 0.035, 1.0)).xyz;
  float turn = hash(gl_FragCoord.xy) * 6.28, sum = 0.0;
  for (int i = 0; i < 8; i++) {
    float r = sqrt((float(i) + 0.5) / 8.0) * 0.0075, a = float(i) * 2.4 + turn;
    sum += step(p.z - 0.0016, texture2D(uShade, p.xy + r * vec2(cos(a), sin(a))).r);
  }
  return sum / 8.0;
}

/** What is left of the light from the heart after it has come through the rings of petals further in. */
vec3 filtered(float ring) {
  vec3 away = vLocal - HEART;
  vec2 at = around(away);
  float far = length(away);
  vec3 cover = textureLod(uVeils, at, 1.2 + far * 1.3).rgb * 0.6 + textureLod(uVeils, at, 2.6 + far * 1.4).rgb * 0.4;
  // Red, green and blue hold the three inner rings, from the outside in. Only rings further in count.
  cover *= vec3(step(ring, 0.1), step(ring, 0.5), step(ring, 0.8));
  const vec3 THROUGH = vec3(0.58, 0.25, 0.38);
  return mix(vec3(1.0), THROUGH, cover.r) * mix(vec3(1.0), THROUGH, cover.g) * mix(vec3(1.0), THROUGH, cover.b);
}

void main() {
  if (uMirrored > 0.5 && vPlace.y < -0.2) discard;
  // Where a petal is seen edge-on, a pixel can fall a little outside of it.
  float u = clamp(vAt.x, -1.0, 1.0), v = clamp(vAt.y, 0.0, 1.0), own = vOwn.x, ring = vOwn.y;
  vec3 inward = normalize(vInward), view = normalize(uEye - vPlace);
  bool inside = gl_FrontFacing;

  // Veins run from the base to the tip, closer together towards the edge.
  float drift = noise(vec2(u * 5.0 + own * 31.0, v * 4.0)) - 0.5;
  float lane = u * 12.0 + drift * 0.9;
  float line = abs(fract(lane) - 0.5) * 2.0;
  float width = fwidth(lane) * 2.0, near = 1.0 - smoothstep(0.35, 1.0, width);
  float vein = smoothstep(0.78 - width, 0.98, line) * near;
  vein *= smoothstep(0.02, 0.2, v) * (1.0 - smoothstep(0.74, 1.0, v)) * (0.5 + 0.5 * noise(vec2(lane * 0.7, v * 14.0)));
  // Between the veins the petal swells a little, and it is never quite smooth.
  vec3 side = normalize(cross(vAlong, inward));
  float swell = sin(lane * 6.28318) * 0.085 * near + (noise(vec2(u * 7.0, v * 9.0) + own * 50.0) - 0.5) * 0.20;
  inward = normalize(inward + side * swell + normalize(vAlong) * (noise(vec2(u * 5.0, v * 12.0) + own * 20.0) - 0.5) * 0.16);
  vec3 normal = inside ? inward : -inward;

  // Cream where it starts, rose where it ends.
  float flush = smoothstep(0.20, 1.06, v + 0.26 * u * u * smoothstep(0.1, 0.6, v) + (noise(vec2(u * 3.0, v * 5.0) + own * 9.0) - 0.5) * 0.18 + (own - 0.5) * 0.12);
  vec3 skin = mix(vec3(0.99, 0.95, 0.86), vec3(0.98, 0.84, 0.89), smoothstep(0.0, 0.45, flush));
  skin = mix(skin, vec3(0.95, 0.50, 0.68), smoothstep(0.30, 0.95, flush));
  skin = mix(skin, vec3(0.86, 0.28, 0.52), smoothstep(0.80, 1.0, flush) * 0.8);
  if (!inside) skin *= mix(vec3(1.0), vec3(0.98, 0.84, 0.91), smoothstep(0.1, 0.5, v));
  // Fine streaks along the petal, as if it had been drawn by a soft brush, and the veins a little darker.
  float streak = noise(vec2(u * 34.0 + own * 60.0, v * 3.5)) * 0.6 + noise(vec2(u * 80.0, v * 6.0 + own * 7.0)) * 0.4;
  skin *= mix(vec3(0.93, 0.84, 0.89), vec3(1.03, 1.05, 1.04), streak);
  skin *= mix(vec3(1.0), vec3(0.92, 0.66, 0.77), vein * 0.5);
  skin *= skin;

  // The heart lights the inner face. Seen from outside, that light has come through the petal.
  vec3 toHeart = uHeart - vPlace;
  float far = length(toHeart);
  float facing = max(dot(inward, toHeart / far) * 0.86 + 0.14, 0.0);
  float thin = mix(0.34, 1.0, smoothstep(0.02, 0.75, v)) * (0.74 + 0.26 * u * u);
  vec3 warmth = vec3(1.0, 0.80, 0.68) * filtered(ring) * facing * uGlow * 3.3 / (0.30 + far * far * 1.15);
  vec3 color;
  if (inside) color = skin * warmth;
  else color = skin * warmth * vec3(1.05, 0.66, 0.90) * thin * (1.0 - vein * 0.32) * (0.9 + 0.9 * pow(abs(u), 6.0));

  // The soft light from above, in front or through.
  float shade = reached(normal);
  shade *= 1.0 - smoothstep(0.93, 1.0, v) * 0.8;
  float lit = dot(normal, KEY);
  color += skin * KEY_COLOR * shade * (max(lit, 0.0) + max(-lit, 0.0) * 0.45 * thin);

  // The sky, and what the petals give each other.
  float cover = mix(0.14, 1.0, smoothstep(0.0, 0.66, v)) * mix(1.0, 0.6, ring);
  color += skin * mix(vec3(0.016, 0.012, 0.020), vec3(0.030, 0.042, 0.080), normal.y * 0.5 + 0.5) * cover;
  color += skin * vec3(0.52, 0.16, 0.28) * uGlow * 0.10 * mix(0.4, 1.0, cover) / (0.5 + far * 0.6);

  // A waxy sheen, and light along the edges against the night.
  vec3 halfway = normalize(KEY + view);
  float sheen = pow(max(dot(normal, halfway), 0.0), 30.0) * 0.34 + pow(max(dot(normal, halfway), 0.0), 7.0) * 0.06;
  color += KEY_COLOR * sheen * shade;
  if (inside) color += warmth * pow(max(dot(normal, normalize(toHeart / far + view)), 0.0), 18.0) * 0.045;
  color += vec3(0.11, 0.14, 0.27) * pow(outlined(normal, view), 3.0) * 0.34 * cover;

  gl_FragColor = vec4(color, 1.0);
}
`;

/* Every petal drawn as the heart sees it: which directions each of the three inner rings covers.
   The second round draws the part of a petal that runs over the edge of this map once more on the other side. */
const VEIL_VERTEX = /* glsl */ `
uniform float uTime, uAgain;
${PETAL}
${AROUND}
varying vec3 vRing;
varying vec2 vAt;
void main() {
  vec3 away = petal(position.xy) - HEART;
  float turn = atan(sin(aOwn.x), cos(aOwn.x));
  float off = atan(away.z, away.x) - turn;
  off -= 6.28318531 * floor(off / 6.28318531 + 0.5);
  float x = (turn + off) / 3.14159265;
  float y = around(away).y * 2.0 - 1.0;
  vRing = vec3(aOwn.w > 0.2 && aOwn.w < 0.5, aOwn.w > 0.5 && aOwn.w < 0.8, aOwn.w > 0.8);
  vAt = position.xy;
  gl_Position = vec4(x - uAgain * 2.0 * sign(turn), y, 0.0, 1.0);
}
`;

const VEIL_FRAGMENT = /* glsl */ `
varying vec3 vRing;
varying vec2 vAt;
void main() { gl_FragColor = vec4(vRing * mix(1.0, 0.62, smoothstep(0.35, 1.0, vAt.y)), 1.0); }
`;

const SHADE_VERTEX = /* glsl */ `
uniform float uTime;
${PETAL}
void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(petal(position.xy), 1.0); }
`;

const STAMEN_VERTEX = /* glsl */ `
${LIGHT}
uniform float uOpen;
attribute vec4 aOwn;     // turn, place from the middle, lean, its own number
varying vec3 vPlace, vNormal_;
varying float vAlong;
void main() {
  float t = position.y, own = aOwn.w;
  float open = smoothstep(0.35, 1.0, uOpen);
  float lean = mix(-0.02, aOwn.z, open) + 0.03 * sin(uTime * 0.9 + own * 30.0);
  float length_ = mix(0.44, 0.60, own);
  vec2 p = vec2(aOwn.y, 0.36), stride = vec2(0.0);
  float angle = lean;
  for (int i = 0; i < 6; i++) {
    float s = (float(i) + 0.5) / 6.0 * t;
    angle = lean + (0.9 - own * 0.5) * open * s * s - 0.25 * s;
    p += length_ * t / 6.0 * vec2(sin(angle), cos(angle));
  }
  float body = mix(0.0058, 0.0042, t) + 0.0125 * smoothstep(0.66, 0.72, t) * (1.0 - smoothstep(0.90, 0.95, t));
  body *= 1.0 - smoothstep(0.985, 1.0, t) * 0.8;
  vec2 ring = vec2(cos(position.x), sin(position.x)) * body;
  p += ring.x * vec2(cos(angle), -sin(angle));
  float c = cos(aOwn.x), s = sin(aOwn.x);
  vec3 here = vec3(c * p.x - s * ring.y, p.y, s * p.x + c * ring.y);
  vec3 normal = vec3(c * cos(position.x) * cos(angle) - s * sin(position.x), -sin(angle) * cos(position.x), s * cos(position.x) * cos(angle) + c * sin(position.x));
  vec4 world = modelMatrix * vec4(here, 1.0);
  vPlace = world.xyz;
  vNormal_ = mat3(modelMatrix) * normal;
  vAlong = t;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

const STAMEN_FRAGMENT = /* glsl */ `
${LIGHT}
varying vec3 vPlace, vNormal_;
varying float vAlong;
void main() {
  if (uMirrored > 0.5 && vPlace.y < -0.2) discard;
  vec3 normal = normalize(vNormal_);
  vec3 thread = vec3(0.93, 0.78, 0.42), pollen = vec3(1.0, 0.62, 0.10), tip = vec3(0.98, 0.94, 0.82);
  vec3 skin = mix(thread, pollen, smoothstep(0.66, 0.70, vAlong));
  skin = mix(skin, tip, smoothstep(0.93, 0.96, vAlong));
  vec3 toHeart = uHeart - vPlace;
  float near = 1.0 / (0.3 + dot(toHeart, toHeart) * 2.2);
  float wrap = dot(normal, normalize(toHeart)) * 0.4 + 0.6;
  vec3 color = skin * skin * HEART_COLOR * (near * wrap * 0.85 + 0.25) * uGlow;
  color += skin * KEY_COLOR * max(dot(normal, KEY) * 0.7 + 0.3, 0.0) * 0.7;
  gl_FragColor = vec4(color, 1.0);
}
`;

const POD_VERTEX = /* glsl */ `
varying vec3 vPlace, vNormal_, vLocal;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vPlace = world.xyz;
  vLocal = position;
  vNormal_ = mat3(modelMatrix) * normal;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

const POD_FRAGMENT = /* glsl */ `
${LIGHT}
${NOISE}
varying vec3 vPlace, vNormal_, vLocal;
void main() {
  if (uMirrored > 0.5 && vPlace.y < -0.2) discard;
  vec3 normal = normalize(vNormal_);
  vec3 skin = mix(vec3(0.62, 0.66, 0.20), vec3(0.95, 0.80, 0.30), smoothstep(0.45, 0.72, vLocal.y));
  // Seeds sit in their hollows on top, laid out the way a real pod grows them.
  float top = smoothstep(0.6, 0.95, normal.y), hollow = 0.0, seed = 0.0;
  for (int i = 0; i < 21; i++) {
    float r = sqrt((float(i) + 0.4) / 21.0) * 0.215, a = float(i) * ${GOLDEN.toFixed(6)};
    float d = length(vLocal.xz - r * vec2(cos(a), sin(a)));
    hollow = max(hollow, 1.0 - smoothstep(0.016, 0.026, d));
    seed = max(seed, 1.0 - smoothstep(0.006, 0.012, d));
  }
  skin = mix(skin, vec3(0.30, 0.24, 0.05), hollow * top * 0.8);
  skin = mix(skin, vec3(1.0, 0.93, 0.62), seed * top);
  vec3 color = skin * skin * HEART_COLOR * uGlow * mix(0.5, 1.5, top);
  color += skin * KEY_COLOR * max(dot(normal, KEY), 0.0) * 0.6;
  gl_FragColor = vec4(color, 1.0);
}
`;

const STEM_FRAGMENT = /* glsl */ `
${LIGHT}
${NOISE}
varying vec3 vPlace, vNormal_, vLocal;
void main() {
  if (uMirrored > 0.5 && vPlace.y < -0.2) discard;
  vec3 normal = normalize(vNormal_), view = normalize(uEye - vPlace);
  vec3 skin = mix(vec3(0.16, 0.30, 0.12), vec3(0.34, 0.44, 0.20), noise(vec2(atan(vLocal.x, vLocal.z) * 6.0, vLocal.y * 30.0)));
  skin = mix(skin, vec3(0.55, 0.34, 0.30), smoothstep(0.0, 0.25, vLocal.y));
  vec3 color = skin * vec3(1.0, 0.36, 0.44) * uGlow * 0.30 * exp(-max(0.25 - vLocal.y, 0.0) * 2.2);
  color += skin * KEY_COLOR * (max(dot(normal, KEY), 0.0) * 0.9 + 0.12);
  color += vec3(0.05, 0.07, 0.13) * pow(outlined(normal, view), 3.0);
  gl_FragColor = vec4(color, 1.0);
}
`;

/** A grid that the shader bends into shape: x across from -1 to 1, y along from 0 to 1. */
function sheet(across: number, along: number, x: (i: number) => number): InstancedBufferGeometry {
  const points: number[] = [];
  const faces: number[] = [];
  for (let j = 0; j <= along; j++) for (let i = 0; i <= across; i++) points.push(x(i / across), j / along, 0);
  for (let j = 0; j < along; j++) {
    for (let i = 0; i < across; i++) {
      const a = j * (across + 1) + i;
      const b = a + across + 1;
      faces.push(a, a + 1, b, a + 1, b + 1, b);
    }
  }
  const geometry = new InstancedBufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(points), 3));
  geometry.setIndex(faces);
  return geometry;
}

function give(geometry: InstancedBufferGeometry, attributes: Record<string, number[][]>): InstancedBufferGeometry {
  for (const [name, rows] of Object.entries(attributes)) {
    geometry.setAttribute(name, new InstancedBufferAttribute(new Float32Array(rows.flat()), rows[0]!.length));
    geometry.instanceCount = rows.length;
  }
  return geometry;
}

const SHADE_SIZE = 1024;
const VEIL_SIZE = 512;

export class Lotus {
  readonly group = new Group();
  private readonly open = { value: 0 };
  private readonly shade = new WebGLRenderTarget(SHADE_SIZE, SHADE_SIZE, { depthTexture: new DepthTexture(SHADE_SIZE, SHADE_SIZE) });
  private readonly shadeMatrix = { value: new Matrix4() };
  private readonly shadeScene = new Scene();
  private readonly shadeCamera = new OrthographicCamera(-2.3, 2.3, 2.3, -2.3, 0.1, 9);
  private readonly shadePetals: Mesh;
  private readonly veils = new WebGLRenderTarget(VEIL_SIZE, VEIL_SIZE / 2, { depthBuffer: false, generateMipmaps: true, minFilter: LinearMipmapLinearFilter, wrapS: RepeatWrapping });
  private readonly veilScene = new Scene();

  constructor(light: Light) {
    const petals = this.petals();
    const mesh = new Mesh(
      petals,
      new ShaderMaterial({
        uniforms: { ...light, uOpen: this.open, uShade: { value: this.shade.depthTexture }, uShadeMatrix: this.shadeMatrix, uVeils: { value: this.veils.texture } },
        vertexShader: PETAL_VERTEX,
        fragmentShader: PETAL_FRAGMENT,
        side: DoubleSide,
      }),
    );
    const stamens = new Mesh(
      this.stamens(),
      new ShaderMaterial({ uniforms: { ...light, uOpen: this.open }, vertexShader: STAMEN_VERTEX, fragmentShader: STAMEN_FRAGMENT, side: DoubleSide }),
    );
    const pod = new Mesh(
      new LatheGeometry([[0, 0.28], [0.12, 0.3], [0.16, 0.42], [0.215, 0.6], [0.245, 0.7], [0.243, 0.725], [0.22, 0.738], [0.11, 0.75], [0, 0.753]].map(([x, y]) => new Vector2(x, y)), 40),
      new ShaderMaterial({ uniforms: light, vertexShader: POD_VERTEX, fragmentShader: POD_FRAGMENT }),
    );
    // The flower leans towards the viewer, and its stem curves back so that it enters the water straight.
    const green = new ShaderMaterial({ uniforms: light, vertexShader: POD_VERTEX, fragmentShader: STEM_FRAGMENT });
    const way = new CatmullRomCurve3([[0.25, 0], [0.05, 0.01], [-0.35, 0.1], [-1.2, 0.34]].map(([y, z]) => new Vector3(0, y, z)));
    const stem = new Mesh(new TubeGeometry(way, 24, 0.05, 12), green);
    const calyx = new Mesh(new LatheGeometry([[0.05, 0.05], [0.09, 0.11], [0.155, 0.19], [0.175, 0.27], [0.15, 0.3]].map(([x, y]) => new Vector2(x, y)), 28), green);
    for (const part of [mesh, stamens]) part.frustumCulled = false;
    this.group.add(mesh, stamens, pod, stem, calyx);

    this.shadePetals = new Mesh(
      petals,
      new ShaderMaterial({ uniforms: { uTime: light.uTime, uOpen: this.open }, vertexShader: SHADE_VERTEX, fragmentShader: 'void main() {}', side: DoubleSide, colorWrite: false }),
    );
    this.shadePetals.frustumCulled = false;
    this.shadeScene.add(this.shadePetals);
    for (const again of [0, 1]) {
      const veil = new Mesh(
        petals,
        new ShaderMaterial({
          uniforms: { uTime: light.uTime, uOpen: this.open, uAgain: { value: again } },
          vertexShader: VEIL_VERTEX,
          fragmentShader: VEIL_FRAGMENT,
          side: DoubleSide,
          blending: CustomBlending,
          blendEquation: MaxEquation,
          blendSrc: OneFactor,
          blendDst: OneFactor,
          depthTest: false,
          depthWrite: false,
        }),
      );
      veil.frustumCulled = false;
      this.veilScene.add(veil);
    }
    this.shadeCamera.position.copy(KEY).multiplyScalar(5);
    this.shadeCamera.position.y += 0.8;
    this.shadeCamera.lookAt(0, 0.8, 0);
    this.shadeCamera.updateMatrixWorld();
    this.shadeMatrix.value
      .set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1)
      .multiply(this.shadeCamera.projectionMatrix)
      .multiply(this.shadeCamera.matrixWorldInverse);
  }

  /** 0 is a bud, 1 is fully open. */
  set openness(value: number) {
    this.open.value = value;
  }

  /** Works out where the petals shade each other. Call once per frame, before drawing. */
  castShade(renderer: WebGLRenderer): void {
    this.group.updateMatrixWorld();
    this.shadePetals.matrixAutoUpdate = false;
    this.shadePetals.matrix.copy(this.group.matrixWorld);
    renderer.setRenderTarget(this.shade);
    renderer.clear();
    renderer.render(this.shadeScene, this.shadeCamera);
    renderer.setRenderTarget(this.veils);
    renderer.clear();
    renderer.render(this.veilScene, this.shadeCamera);
  }

  dispose(): void {
    this.shade.dispose();
    this.veils.dispose();
  }

  private petals(): InstancedBufferGeometry {
    const roll = dice(7);
    const size: number[][] = [];
    const pose: number[][] = [];
    const own: number[][] = [];
    WHORLS.forEach((whorl, ring) => {
      for (let i = 0; i < whorl.count; i++) {
        const vary = (amount: number) => 1 + (roll() - 0.5) * amount;
        const turn = ((i + (ring % 2) * 0.5 + (roll() - 0.5) * 0.22) / whorl.count) * Math.PI * 2 + ring * 0.21;
        size.push([whorl.length * vary(0.1), whorl.width * vary(0.14), whorl.radius, whorl.height + roll() * 0.02]);
        pose.push([whorl.open[0] + (roll() - 0.5) * 0.16, whorl.open[1] * vary(0.16), whorl.closed[0], whorl.closed[1]]);
        own.push([turn, whorl.cup * vary(0.2), roll(), ring / (WHORLS.length - 1)]);
      }
    });
    return give(sheet(18, 34, (x) => x * 2 - 1), { aSize: size, aPose: pose, aOwn: own });
  }

  private stamens(): InstancedBufferGeometry {
    const roll = dice(11);
    const own: number[][] = [];
    const count = 168;
    for (let i = 0; i < count; i++) {
      const out = i / count;
      own.push([i * GOLDEN + roll() * 0.2, 0.15 + out * 0.07, 0.35 + out * 0.62 + (roll() - 0.5) * 0.22, roll()]);
    }
    return give(sheet(5, 14, (x) => x * Math.PI * 2), { aOwn: own });
  }
}
