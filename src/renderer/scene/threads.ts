import {
  AdditiveBlending,
  BufferAttribute,
  Color,
  DoubleSide,
  DynamicDrawUsage,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  ShaderMaterial,
  Vector2,
  Vector3,
} from 'three';
import { LIGHT, type Light } from './light';

/* Threads of light between the lotus and its agents. When work goes out or a report comes back, light travels along them. */

const MOST = 40;
const TRAVELLERS = 3;

const THREAD_VERTEX = /* glsl */ `
${LIGHT}
uniform vec2 uScreen;
attribute vec3 aFrom, aOver, aTo, aHue;
attribute vec2 aLook;       // how bright, how wide
attribute vec3 aLights;     // where travelling lights are, from 0 to 1; below zero when there is none
varying float vAlong, vSide;
varying vec3 vHue, vLights, vPlace;
varying float vBright;
vec3 at(float t) { return mix(mix(aFrom, aOver, t), mix(aOver, aTo, t), t); }
void main() {
  float t = position.y;
  vec3 here = at(t);
  vec4 a = projectionMatrix * viewMatrix * vec4(here, 1.0);
  vec4 b = projectionMatrix * viewMatrix * vec4(at(t + 0.01), 1.0);
  vec2 way = (b.xy / b.w - a.xy / a.w) * uScreen;
  vec2 off = normalize(vec2(-way.y, way.x) + 1e-5) * position.x * aLook.y;
  a.xy += off / uScreen * 2.0 * a.w;
  vAlong = t; vSide = position.x; vHue = aHue; vLights = aLights; vBright = aLook.x; vPlace = here;
  gl_Position = a;
}
`;

const THREAD_FRAGMENT = /* glsl */ `
${LIGHT}
varying float vAlong, vSide;
varying vec3 vHue, vLights, vPlace;
varying float vBright;
void main() {
  if (uMirrored > 0.5 && vPlace.y < 0.0) discard;
  float side = vSide * vSide;
  float line = exp(-side * 42.0), halo = exp(-side * 5.0) * (1.0 - side);
  float ends = smoothstep(0.08, 0.55, vAlong) * (1.0 - smoothstep(0.94, 1.0, vAlong));
  vec3 color = vHue * line * vBright * ends * (0.85 + 0.15 * sin(vAlong * 30.0 - uTime * 0.7));
  for (int i = 0; i < ${TRAVELLERS}; i++) {
    float d = (vAlong - vLights[i]) * 26.0;
    float light = vLights[i] < 0.0 ? 0.0 : exp(-d * d);
    color += (vHue * 1.6 + vec3(1.0, 0.75, 0.5)) * light * (line * 2.6 + halo * 0.35);
  }
  gl_FragColor = vec4(color, 1.0);
}
`;

const STAR_VERTEX = /* glsl */ `
${LIGHT}
uniform vec2 uScreen;
attribute vec3 aTo, aHue;
attribute vec2 aLook;       // how bright, how large
varying vec2 vAt;
varying vec3 vHue;
varying float vBright, vHeight;
void main() {
  vec4 a = projectionMatrix * viewMatrix * vec4(aTo, 1.0);
  a.xy += position.xy * aLook.y / uScreen * 2.0 * a.w;
  vAt = position.xy; vHue = aHue; vBright = aLook.x; vHeight = aTo.y;
  gl_Position = a;
}
`;

const STAR_FRAGMENT = /* glsl */ `
${LIGHT}
varying vec2 vAt;
varying vec3 vHue;
varying float vBright, vHeight;
void main() {
  float r = length(vAt);
  if (r > 1.0 || (uMirrored > 0.5 && vHeight < 0.0)) discard;
  float soft = pow(1.0 - r, 3.0);
  gl_FragColor = vec4(vHue * vBright * (soft * 0.22 + exp(-r * r * 260.0) * 2.4), 1.0);
}
`;

/** One line from a place to another. The hue is linear light, not screen colour. */
export class Thread {
  readonly from = new Vector3();
  readonly over = new Vector3();
  readonly to = new Vector3();
  readonly hue = new Color();
  bright = 0;
  width = 7;
  private lights: { at: number; speed: number; done?: () => void }[] = [];

  /** Sends a light along the thread. It calls back when it arrives. */
  send(way: 'out' | 'back', done?: () => void): void {
    if (this.lights.length >= TRAVELLERS) this.lights.shift();
    this.lights.push(way === 'out' ? { at: 0, speed: 0.85, done } : { at: 1, speed: -0.75, done });
  }

  move(seconds: number): void {
    for (const light of this.lights) light.at += light.speed * seconds;
    this.lights = this.lights.filter((light) => {
      const going = light.at >= 0 && light.at <= 1;
      if (!going) light.done?.();
      return going;
    });
  }

  place(i: number): number {
    return this.lights[i]?.at ?? -1;
  }
}

export interface Glow {
  place: Vector3;
  hue: Color;
  bright: number;
  /** Radius on the screen, in real pixels. */
  size: number;
}

/** Keeps the instance attributes of a mesh in step with a list of things. */
class Drawn {
  readonly mesh: Mesh;
  private readonly geometry = new InstancedBufferGeometry();

  constructor(points: number[], faces: number[], private readonly sizes: Record<string, number>, material: ShaderMaterial) {
    this.geometry.setAttribute('position', new BufferAttribute(new Float32Array(points), 3));
    this.geometry.setIndex(faces);
    for (const [name, size] of Object.entries(sizes)) {
      this.geometry.setAttribute(name, new InstancedBufferAttribute(new Float32Array(MOST * size), size).setUsage(DynamicDrawUsage));
    }
    this.mesh = new Mesh(this.geometry, material);
    this.mesh.frustumCulled = false;
  }

  write(rows: Record<string, number[]>[]): void {
    this.geometry.instanceCount = Math.min(rows.length, MOST);
    for (const [name, size] of Object.entries(this.sizes)) {
      const attribute = this.geometry.getAttribute(name) as InstancedBufferAttribute;
      rows.slice(0, MOST).forEach((row, i) => attribute.set(row[name]!, i * size));
      attribute.needsUpdate = true;
    }
  }
}

export class Threads {
  readonly group = new Group();
  private readonly screen = { value: new Vector2(1, 1) };
  private readonly lines: Drawn;
  private readonly stars: Drawn;

  constructor(light: Light) {
    const shared = { blending: AdditiveBlending, transparent: true, depthWrite: false, side: DoubleSide };
    const uniforms = { ...light, uScreen: this.screen };
    const points: number[] = [];
    const faces: number[] = [];
    const pieces = 40;
    for (let j = 0; j <= pieces; j++) points.push(-1, j / pieces, 0, 1, j / pieces, 0);
    for (let j = 0; j < pieces; j++) faces.push(j * 2, j * 2 + 1, j * 2 + 2, j * 2 + 1, j * 2 + 3, j * 2 + 2);
    this.lines = new Drawn(
      points,
      faces,
      { aFrom: 3, aOver: 3, aTo: 3, aHue: 3, aLook: 2, aLights: 3 },
      new ShaderMaterial({ ...shared, uniforms, vertexShader: THREAD_VERTEX, fragmentShader: THREAD_FRAGMENT }),
    );
    this.stars = new Drawn(
      [-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0],
      [0, 1, 2, 0, 2, 3],
      { aTo: 3, aHue: 3, aLook: 2 },
      new ShaderMaterial({ ...shared, uniforms, vertexShader: STAR_VERTEX, fragmentShader: STAR_FRAGMENT }),
    );
    this.group.add(this.lines.mesh, this.stars.mesh);
  }

  draw(threads: Thread[], glows: Glow[], width: number, height: number, ratio: number): void {
    this.screen.value.set(width, height);
    this.lines.write(
      threads.map((thread) => ({
        aFrom: thread.from.toArray(),
        aOver: thread.over.toArray(),
        aTo: thread.to.toArray(),
        aHue: thread.hue.toArray(),
        aLook: [thread.bright, thread.width * ratio],
        aLights: [0, 1, 2].map((i) => thread.place(i)),
      })),
    );
    this.stars.write(glows.map((glow) => ({ aTo: glow.place.toArray(), aHue: glow.hue.toArray(), aLook: [glow.bright, glow.size * ratio] })));
  }
}
