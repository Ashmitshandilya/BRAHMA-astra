import {
  AdditiveBlending,
  BackSide,
  BufferAttribute,
  BufferGeometry,
  Group,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  Points,
  ShaderMaterial,
  SphereGeometry,
  Texture,
} from 'three';
import skyUrl from '../assets/sky.webp?url';
import starsUrl from '../assets/stars.bin?url';
import { LIGHT, type Light } from './light';

/* The real sky towards the centre of the Milky Way, as it stands over a dark horizon.
   The glow is NASA's Deep Star Map. The bright stars are drawn one by one from the same catalogue, so they stay sharp. */

const PLACE = /* glsl */ `
/* The picture covers 62 degrees to each side and runs from 3 below to 58 above the horizon.
   WIDE shows more of it at once, like a wider lens would. */
const float WIDE = 1.5;
float clearness(float height) { return exp(-0.055 / max(height + 0.02, 0.02)); }
`;

const SKY_VERTEX = /* glsl */ `
varying vec3 vWay;
void main() {
  vWay = position;
  gl_Position = (projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0)).xyww;
}
`;

const SKY_FRAGMENT = /* glsl */ `
${LIGHT}
${PLACE}
uniform sampler2D uSky;
varying vec3 vWay;
void main() {
  vec3 way = normalize(vWay);
  float aside = degrees(atan(way.x, -way.z)) * WIDE, up = degrees(asin(clamp(way.y, -1.0, 1.0))) * WIDE;
  vec2 at = vec2(aside / 124.0 + 0.5, (up + 3.0) / 61.0);
  vec3 glow = texture2D(uSky, at).rgb;
  glow = pow(glow, vec3(2.2));
  float inside = smoothstep(0.0, 0.10, at.x) * (1.0 - smoothstep(0.90, 1.0, at.x)) * (1.0 - smoothstep(0.82, 1.0, at.y));
  float clear = clearness(way.y);
  // A little more contrast than the map has: an eye sees the lanes of dust darker than a camera does.
  glow = pow(glow, vec3(1.22)) * vec3(0.96, 0.92, 1.10) * 0.44;
  gl_FragColor = vec4(glow * inside * clear + haze(way), 1.0);
}
`;

const STAR_VERTEX = /* glsl */ `
${LIGHT}
${PLACE}
uniform float uDot;
attribute vec2 aPlace;
attribute vec4 aLook;    // colour, strength
varying vec3 vColor;
void main() {
  float aside = radians(aPlace.x * 100.0 / WIDE), up = radians(aPlace.y * 100.0 / WIDE);
  vec3 way = vec3(sin(aside) * cos(up), sin(up), -cos(aside) * cos(up));
  float power = exp2(mix(-2.93, 3.98, aLook.w));
  // Stars flicker more the lower they stand.
  float own = fract(aPlace.x * 913.7 + aPlace.y * 417.3) * 6.28;
  float flicker = mix(0.42, 0.12, smoothstep(0.0, 0.35, way.y));
  float beat = sin(uTime * (1.3 + own * 0.5) + own * 9.0) * 0.6 + sin(uTime * (2.9 + own * 0.3) + own * 5.0) * 0.4;
  vColor = mix(vec3(0.86, 0.90, 1.0), aLook.rgb * aLook.rgb, 0.75) * power * 0.55 * (1.0 + flicker * beat) * clearness(way.y) * mix(1.0, 0.3, uMirrored);
  vec4 at = projectionMatrix * vec4(mat3(viewMatrix) * way, 1.0);
  gl_Position = way.y < 0.0 ? vec4(2.0, 2.0, 2.0, 1.0) : at.xyww;
  gl_PointSize = uDot * 7.0;
}
`;

const STAR_FRAGMENT = /* glsl */ `
varying vec3 vColor;
void main() {
  vec2 p = (gl_PointCoord - 0.5) * 7.0;
  float r = dot(p, p);
  gl_FragColor = vec4(vColor * (exp(-r * 1.55) + 0.018 * exp(-r * 0.28)), 1.0);
}
`;

export class Sky {
  readonly group = new Group();
  private readonly picture = new Texture();
  private readonly dot = { value: 1 };

  constructor(light: Light) {
    this.picture.minFilter = LinearMipmapLinearFilter;
    this.picture.magFilter = LinearFilter;
    const dome = new Mesh(
      new SphereGeometry(1, 48, 32),
      new ShaderMaterial({ uniforms: { ...light, uSky: { value: this.picture } }, vertexShader: SKY_VERTEX, fragmentShader: SKY_FRAGMENT, side: BackSide, depthWrite: false }),
    );
    // Last of the solid things, so that it is only worked out where nothing stands in front of it.
    dome.renderOrder = 1;
    dome.frustumCulled = false;
    this.group.add(dome);
  }

  /** How many real pixels one point of the screen has. */
  set sharpness(ratio: number) {
    this.dot.value = ratio;
  }

  /** Loads the picture and the stars. The scene can already be drawn before this is done. */
  async load(light: Light): Promise<void> {
    const [picture, stars] = await Promise.all([
      fetch(skyUrl).then((answer) => answer.blob()).then((blob) => createImageBitmap(blob, { imageOrientation: 'flipY', colorSpaceConversion: 'none' })),
      fetch(starsUrl).then((answer) => answer.arrayBuffer()),
    ]);
    this.picture.image = picture;
    this.picture.flipY = false;
    this.picture.needsUpdate = true;

    // Each star is 8 bytes: two 16-bit angles, its strength, and its colour.
    const view = new DataView(stars);
    const count = stars.byteLength / 8;
    const place = new Float32Array(count * 2);
    const look = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) {
      place.set([view.getInt16(i * 8, true) / 32767, view.getInt16(i * 8 + 2, true) / 32767], i * 2);
      const byte = (at: number) => view.getUint8(i * 8 + at) / 255;
      look.set([byte(5), byte(6), byte(7), byte(4)], i * 4);
    }
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(new Float32Array(count * 3), 3));
    geometry.setAttribute('aPlace', new BufferAttribute(place, 2));
    geometry.setAttribute('aLook', new BufferAttribute(look, 4));
    const points = new Points(
      geometry,
      new ShaderMaterial({ uniforms: { ...light, uDot: this.dot }, vertexShader: STAR_VERTEX, fragmentShader: STAR_FRAGMENT, blending: AdditiveBlending, depthWrite: false, transparent: true }),
    );
    points.renderOrder = -1;
    points.frustumCulled = false;
    this.group.add(points);
  }
}
