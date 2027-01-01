import { Vector3, type IUniform } from 'three';

/** What every part of the scene needs to know about the light. They all share these same objects. */
export interface Light {
  [name: string]: IUniform;
  uTime: IUniform<number>;
  /** Where the camera is. */
  uEye: IUniform<Vector3>;
  /** The glow inside the lotus: its place and how strong it is. */
  uHeart: IUniform<Vector3>;
  uGlow: IUniform<number>;
  /** 1 while the mirror image in the water is drawn, when nothing below the surface may show. */
  uMirrored: IUniform<number>;
}

export function makeLight(): Light {
  return {
    uTime: { value: 0 },
    uEye: { value: new Vector3() },
    uHeart: { value: new Vector3(0, 0.95, 0) },
    uGlow: { value: 1 },
    uMirrored: { value: 0 },
  };
}

/** Towards the soft light high on the left that gives everything its shape. */
export const KEY = new Vector3(-0.52, 0.74, 0.43).normalize();

export const LIGHT = /* glsl */ `
uniform float uTime, uGlow, uMirrored;
uniform vec3 uEye, uHeart;
const vec3 KEY = vec3(${KEY.x.toFixed(4)}, ${KEY.y.toFixed(4)}, ${KEY.z.toFixed(4)});
const vec3 KEY_COLOR = vec3(0.46, 0.60, 0.98) * 0.30;
const vec3 HEART_COLOR = vec3(1.0, 0.74, 0.42);
/** 0 where a surface faces the eye, 1 along its outline. Never outside of that, because some graphics cards
    answer a power of even the slightest negative number with a black hole. */
float outlined(vec3 normal, vec3 view) { return clamp(1.0 - dot(normal, view), 0.0, 1.0); }
/** The air just above the water, seen in this direction. The far water fades into the same colour. */
vec3 haze(vec3 way) {
  vec3 color = mix(vec3(0.0026, 0.0038, 0.0086), vec3(0.0010, 0.0015, 0.0042), smoothstep(0.0, 0.5, way.y));
  color += vec3(0.0036, 0.0064, 0.0130) * exp(-max(way.y, 0.0) * 11.0);
  return color + vec3(0.0095, 0.0042, 0.0058) * exp(-max(way.y, 0.0) * 22.0) * exp(-way.x * way.x * 14.0) * uGlow;
}
`;

export const NOISE = /* glsl */ `
float hash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
`;

/** Chance that falls the same way every time, so the flower always looks like itself. */
export function dice(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 16807) % 2147483647;
    return state / 2147483647;
  };
}
