import { AdditiveBlending, BufferAttribute, BufferGeometry, Group, Mesh, PlaneGeometry, Points, ShaderMaterial } from 'three';
import { dice, LIGHT, type Light } from './light';

/* What hangs in the air around the flower: its glow in the haze, and pollen that drifts up and goes out. */

const GLOW_VERTEX = /* glsl */ `
${LIGHT}
varying vec2 vAt;
void main() {
  vAt = position.xy;
  vec4 middle = viewMatrix * vec4(uHeart + vec3(0.0, -0.05, 0.0), 1.0);
  gl_Position = projectionMatrix * (middle + vec4(position.xy * 4.2, 0.0, 0.0));
}
`;

const GLOW_FRAGMENT = /* glsl */ `
${LIGHT}
varying vec2 vAt;
void main() {
  float r = length(vAt);
  float edge = 1.0 - smoothstep(0.25, 1.0, r);
  vec3 color = vec3(1.0, 0.52, 0.42) * 0.085 * exp(-r * 6.0) + vec3(0.85, 0.30, 0.46) * 0.030 * exp(-r * 2.9);
  gl_FragColor = vec4(color * edge * uGlow, 1.0);
}
`;

const POLLEN_VERTEX = /* glsl */ `
${LIGHT}
uniform float uDot, uRise;
attribute vec4 aOwn;
varying float vBright;
void main() {
  float life = fract(uTime * (0.035 + aOwn.y * 0.035) + aOwn.x);
  float turn = aOwn.z * 6.28318 + life * (1.5 + aOwn.w * 2.0) * (aOwn.y > 0.5 ? 1.0 : -1.0);
  float out_ = 0.12 + aOwn.w * 0.25 + life * (0.5 + aOwn.z * 1.5);
  vec3 here = uHeart + vec3(cos(turn) * out_, life * (1.2 + aOwn.y * 1.9) - 0.1, sin(turn) * out_);
  vec4 seen = viewMatrix * vec4(here, 1.0);
  gl_Position = projectionMatrix * seen;
  gl_PointSize = uDot * (10.0 + aOwn.w * 16.0) * 2.2 / -seen.z;
  vBright = smoothstep(0.0, 0.12, life) * pow(1.0 - life, 1.6) * step(aOwn.y, uRise) * (0.55 + 0.45 * sin(uTime * (1.0 + aOwn.z * 2.0) + aOwn.x * 40.0));
}
`;

const POLLEN_FRAGMENT = /* glsl */ `
uniform float uGlow;
varying float vBright;
void main() {
  float r = length(gl_PointCoord - 0.5) * 2.0;
  gl_FragColor = vec4(vec3(1.0, 0.66, 0.34) * vBright * uGlow * (exp(-r * r * 14.0) * 1.1 + exp(-r * r * 3.0) * 0.06) * (1.0 - r * r), 1.0);
}
`;

const SPECKS = 110;

export class Air {
  readonly group = new Group();
  private readonly dot = { value: 1 };
  private readonly rise = { value: 0.4 };

  constructor(light: Light) {
    const shared = { blending: AdditiveBlending, transparent: true, depthWrite: false };
    const glow = new Mesh(new PlaneGeometry(2, 2), new ShaderMaterial({ ...shared, uniforms: light, vertexShader: GLOW_VERTEX, fragmentShader: GLOW_FRAGMENT, depthTest: false }));
    const geometry = new BufferGeometry();
    const roll = dice(5);
    geometry.setAttribute('position', new BufferAttribute(new Float32Array(SPECKS * 3), 3));
    geometry.setAttribute('aOwn', new BufferAttribute(Float32Array.from({ length: SPECKS * 4 }, roll), 4));
    const pollen = new Points(geometry, new ShaderMaterial({ ...shared, uniforms: { ...light, uDot: this.dot, uRise: this.rise }, vertexShader: POLLEN_VERTEX, fragmentShader: POLLEN_FRAGMENT }));
    for (const part of [glow, pollen]) part.frustumCulled = false;
    this.group.add(glow, pollen);
  }

  /** How much pollen rises, from 0 to 1. */
  set lift(amount: number) {
    this.rise.value = amount;
  }

  set sharpness(ratio: number) {
    this.dot.value = ratio;
  }
}
