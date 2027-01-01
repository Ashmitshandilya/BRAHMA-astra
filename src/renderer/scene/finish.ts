import { HalfFloatType, Mesh, OrthographicCamera, PlaneGeometry, ShaderMaterial, type Texture, Vector2, WebGLRenderTarget, type WebGLRenderer } from 'three';

/* The last step of every picture: bright things bleed into their surroundings as they do in an eye or a lens,
   then the light is fitted to what a screen can show. */

const LEVELS = 6;

const FLAT = /* glsl */ `
varying vec2 vAt;
void main() { vAt = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

const SHRINK = /* glsl */ `
uniform sampler2D uFrom;
uniform vec2 uDot;
uniform float uFirst;
varying vec2 vAt;
vec4 tap(float x, float y) {
  vec3 c = min(texture2D(uFrom, vAt + uDot * vec2(x, y)).rgb, vec3(24.0));
  // On the first step single bright dots count for less, so that stars do not flash.
  return vec4(c, 1.0) * (uFirst > 0.5 ? 1.0 / (1.0 + max(c.r, max(c.g, c.b))) : 1.0);
}
void main() {
  vec4 sum = tap(0.0, 0.0) * 0.5;
  sum += (tap(-1.0, -1.0) + tap(1.0, -1.0) + tap(-1.0, 1.0) + tap(1.0, 1.0)) * 0.125;
  gl_FragColor = vec4(sum.rgb / sum.a, 1.0);
}
`;

const GROW = /* glsl */ `
uniform sampler2D uFrom, uBase;
uniform vec2 uDot;
uniform float uSpread;
varying vec2 vAt;
vec3 tap(float x, float y) { return texture2D(uFrom, vAt + uDot * vec2(x, y)).rgb; }
void main() {
  vec3 sum = tap(0.0, 0.0) * 4.0;
  sum += (tap(-1.0, 0.0) + tap(1.0, 0.0) + tap(0.0, -1.0) + tap(0.0, 1.0)) * 2.0;
  sum += tap(-1.0, -1.0) + tap(1.0, -1.0) + tap(-1.0, 1.0) + tap(1.0, 1.0);
  gl_FragColor = vec4(texture2D(uBase, vAt).rgb + sum / 16.0 * uSpread, 1.0);
}
`;

const DEVELOP = /* glsl */ `
uniform sampler2D uPicture, uBloom;
uniform float uTime, uDim, uVeil;
varying vec2 vAt;
float hash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
/* A film-like curve that keeps rose from turning orange when it gets bright. */
float curve(float x) { return x * (2.51 * x + 0.03) / (x * (2.43 * x + 0.59) + 0.14); }
vec3 film(vec3 x) {
  float peak = max(x.r, max(x.g, x.b));
  vec3 each = vec3(curve(x.r), curve(x.g), curve(x.b));
  return mix(each, x / max(peak, 1e-4) * curve(peak), 0.5);
}
void main() {
  vec3 color = texture2D(uPicture, vAt).rgb;
  color += texture2D(uBloom, vAt).rgb * uVeil;
  vec2 off = vAt - 0.5;
  color *= 1.0 - dot(off, off) * 0.55;
  color = film(color * 1.05) * uDim;
  color = mix(color * 12.92, 1.055 * pow(max(color, 0.0031308), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, color));
  // Less than one step of brightness of noise hides the bands that smooth dark skies get on a screen.
  float one = hash(gl_FragCoord.xy + fract(uTime) * 61.0), two = hash(gl_FragCoord.yx + fract(uTime * 1.7) * 97.0);
  gl_FragColor = vec4(color + (one + two - 1.0) / 255.0 * 1.25, 1.0);
}
`;

export class Finish {
  /** Where the scene is drawn before it is finished. */
  readonly picture = new WebGLRenderTarget(4, 4, { type: HalfFloatType, samples: 4 });
  private readonly small = Array.from({ length: LEVELS }, () => new WebGLRenderTarget(4, 4, { type: HalfFloatType, depthBuffer: false }));
  private readonly grown = Array.from({ length: LEVELS - 1 }, () => new WebGLRenderTarget(4, 4, { type: HalfFloatType, depthBuffer: false }));
  private readonly flat = new OrthographicCamera();
  private readonly quad = new Mesh(new PlaneGeometry(2, 2));
  private readonly shrink = this.pass(SHRINK, { uFrom: null, uDot: new Vector2(), uFirst: 0 });
  private readonly grow = this.pass(GROW, { uFrom: null, uBase: null, uDot: new Vector2(), uSpread: 1 });
  private readonly develop = this.pass(DEVELOP, { uPicture: null, uBloom: null, uTime: 0, uDim: 1, uVeil: 0.036 });

  constructor() {
    this.quad.frustumCulled = false;
  }

  resize(width: number, height: number): void {
    this.picture.setSize(width, height);
    for (const [i, target] of this.small.entries()) {
      const scale = 2 ** (i + 1);
      const size = [Math.max(2, Math.round(width / scale)), Math.max(2, Math.round(height / scale))] as const;
      target.setSize(...size);
      this.grown[i]?.setSize(...size);
    }
  }

  /** Finishes the picture on the screen. Dim darkens it, for when something lies on top. */
  draw(renderer: WebGLRenderer, time: number, dim: number): void {
    let from: Texture = this.picture.texture;
    this.small.forEach((target, i) => {
      const { uniforms } = this.shrink;
      uniforms.uFrom!.value = from;
      (uniforms.uDot!.value as Vector2).set(0.5 / target.width, 0.5 / target.height);
      uniforms.uFirst!.value = i === 0 ? 1 : 0;
      this.paint(renderer, this.shrink, target);
      from = target.texture;
    });
    for (let i = LEVELS - 2; i >= 0; i--) {
      const { uniforms } = this.grow;
      uniforms.uFrom!.value = from;
      uniforms.uBase!.value = this.small[i]!.texture;
      (uniforms.uDot!.value as Vector2).set(1 / this.small[i + 1]!.width, 1 / this.small[i + 1]!.height);
      this.paint(renderer, this.grow, this.grown[i]!);
      from = this.grown[i]!.texture;
    }
    const { uniforms } = this.develop;
    uniforms.uPicture!.value = this.picture.texture;
    uniforms.uBloom!.value = from;
    uniforms.uTime!.value = time;
    uniforms.uDim!.value = dim;
    this.paint(renderer, this.develop, null);
  }

  dispose(): void {
    for (const target of [this.picture, ...this.small, ...this.grown]) target.dispose();
  }

  private pass(fragmentShader: string, values: Record<string, unknown>): ShaderMaterial {
    const uniforms = Object.fromEntries(Object.entries(values).map(([name, value]) => [name, { value }]));
    return new ShaderMaterial({ uniforms, vertexShader: FLAT, fragmentShader, depthTest: false, depthWrite: false });
  }

  private paint(renderer: WebGLRenderer, material: ShaderMaterial, target: WebGLRenderTarget | null): void {
    this.quad.material = material;
    renderer.setRenderTarget(target);
    renderer.render(this.quad, this.flat);
  }
}
