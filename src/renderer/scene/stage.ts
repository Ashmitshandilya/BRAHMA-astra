import { Color, PerspectiveCamera, Plane, Raycaster, Scene, Vector2, Vector3, WebGLRenderer } from 'three';
import { Air } from './air';
import { Finish } from './finish';
import { makeLight } from './light';
import { Lotus } from './lotus';
import { Pace } from './pace';
import { Sky } from './sky';
import { type Glow, Thread, Threads } from './threads';
import { Water } from './water';

/** The part of the window that is free for the scene, in CSS pixels. */
export interface Frame {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Where the camera stands: before the whole constellation, close to the flower, at one agent's star, or looking up. */
export type View = 'hub' | 'call' | 'agent' | 'sky';

export interface Star {
  id: string;
  hue: string;
  /** How awake it is: off and dim, ready, or at work. */
  light: 'dim' | 'ready' | 'working';
}

export interface Mood {
  /** How far the lotus is open, from 0 to 1. */
  open: number;
  /** How strongly it glows. 1 is at rest. */
  glow: number;
  /** How much pollen rises, from 0 to 1. */
  lift: number;
}

const FOV = 34;

/** Everything about the camera that moves. */
interface Shot {
  x: number;
  y: number;
  z: number;
  away: number;
  above: number;
  turn: number;
  shiftX: number;
  shiftY: number;
  spread: number;
  reach: number;
  base: number;
}

interface Kept {
  star: Star;
  angle: number;
  place: Vector3;
  thread: Thread;
  glow: Glow;
}

const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
/** How far to move in this much time to cover most of the way in `half` seconds, whatever the frame rate. */
const ease = (seconds: number, half: number) => 1 - Math.exp(-seconds / half);

/** Where the star at this angle of the arch stands. A narrow arch is a taller one. */
function standing(angle: number, spread: number, base: number): Vector3 {
  const up = Math.sin(angle);
  const tall = mix(3.7, 2.35, clamp((spread - 2.1) / 1.5, 0, 1));
  return new Vector3(Math.cos(angle) * spread, base + up * tall, 0.5 - up * 2.1);
}

/** What has to fit into the picture: the middle and the size of its subject, in the units of the scene. */
function subject(view: View, { width, height }: Frame) {
  const slim = clamp((1.3 - width / Math.max(height, 1)) / 0.65, 0, 1);
  const spread = mix(3.6, 2.1, slim);
  return {
    hub: { x: 0, y: mix(1.55, 2.35, slim), z: 0, w: spread * 2 + 1.5, h: mix(4.9, 7.2, slim), above: 0.066, turn: 0, spread, reach: 1, base: 1.05 },
    call: { x: 0, y: 1.45, z: 0, w: 8.4, h: 5.1, above: 0.1, turn: 0, spread: 3.5, reach: 0.7, base: 1.2 },
    agent: { x: 0, y: 2.2, z: 0, w: 1, h: 1, above: 0.03, turn: 0, spread, reach: 0.6, base: 1.05 },
    sky: { x: 0, y: 7.5, z: 0, w: 9, h: 7, above: 0.02, turn: 0, spread, reach: 0.25, base: 1.05 },
  }[view];
}

/** How many pixels one unit of the scene gets. */
function scaleOf(view: View, frame: Frame): number {
  const { w, h } = subject(view, frame);
  return Math.max(1, Math.min(frame.width / w, frame.height / h));
}

/** How many pixels there are from one star to the next. Every arch is about equally long. */
export function roomFor(view: View, frame: Frame, stars: number): number {
  return (scaleOf(view, frame) * 8.4) / Math.max(1, stars - 1);
}

/** The night, the water, the lotus and its constellation: one picture that lives behind the whole app. */
export class Stage {
  private readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(FOV, 1, 0.1, 400);
  private readonly light = makeLight();
  private readonly sky = new Sky(this.light);
  private readonly lotus = new Lotus(this.light);
  private readonly water = new Water(this.light);
  private readonly air = new Air(this.light);
  private readonly threads = new Threads(this.light);
  private readonly finish = new Finish();
  private readonly pace = new Pace();

  private kept = new Map<string, Kept>();
  private held = new Map<string, HTMLElement>();
  private size = { width: 1, height: 1, ratio: 1 };
  private view: View = 'hub';
  private frame_: Frame = { x: 0, y: 0, width: 1, height: 1 };
  private focus?: string;
  private goal = this.plan();
  /** The camera follows a point that follows the goal, so it starts as gently as it stops. */
  private lead = this.goal;
  private shot = this.goal;
  private mood: Mood = { open: 0.9, glow: 1, lift: 0.35 };
  private feel: Mood = { open: 0, glow: 0.5, lift: 0 };
  private voice = 0;
  private pointer = new Vector2();
  private sway = new Vector2();
  private dim = 0;
  private dimGoal = 1;
  private calm = false;
  private last = 0;
  private running = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: 'high-performance', stencil: false });
    this.renderer.autoClear = false;
    this.renderer.setClearColor(0x000000, 1);
    this.scene.add(this.sky.group, this.water.group, this.lotus.group, this.threads.group, this.air.group);
    this.lotus.group.rotation.x = 0.27;
    this.lotus.group.position.set(0, 0.16, 0);
    void this.sky.load(this.light);
  }

  /** Moves the camera. The focus is the agent to look at in the agent view. */
  look(view: View, frame: Frame, focus?: string): void {
    this.view = view;
    this.frame_ = frame;
    this.focus = focus;
    this.goal = this.plan();
  }

  set calmly(calm: boolean) {
    this.calm = calm;
  }

  feelLike(mood: Mood): void {
    this.mood = mood;
  }

  /** How loud the voice is right now, from 0 to 1. The flower and the water answer to it. */
  sound(level: number): void {
    this.voice = Math.max(this.voice, level);
  }

  /** Darkens the picture when something has to be read on top of it. */
  darken(amount: number): void {
    this.dimGoal = 1 - amount;
  }

  show(stars: Star[]): void {
    const before = this.kept;
    this.kept = new Map(
      stars.map((star, i) => {
        const angle = stars.length === 1 ? Math.PI / 2 : mix(Math.PI * 0.945, Math.PI * 0.055, i / (stars.length - 1));
        const old = before.get(star.id);
        if (old) return [star.id, Object.assign(old, { star, angle })];
        const thread = new Thread();
        const place = new Vector3();
        return [star.id, { star, angle, place, thread, glow: { place, hue: new Color(), bright: 0, size: 60 } }];
      }),
    );
    for (const kept of this.kept.values()) {
      kept.thread.hue.set(kept.star.hue);
      kept.glow.hue.copy(kept.thread.hue);
    }
    this.goal = this.plan();
  }

  /** Lets an element follow a star. */
  hold(id: string, element: HTMLElement | null): void {
    if (element) this.held.set(id, element);
    else this.held.delete(id);
  }

  /** Sends light to an agent, or brings light back from it. */
  send(id: string, way: 'out' | 'back'): void {
    const kept = this.kept.get(id);
    if (!kept) return;
    kept.thread.send(way, () => {
      if (way === 'back') this.ring(0.035);
    });
  }

  /** One ring that spreads from the flower. */
  ring(strength: number): void {
    for (let i = 0; i < 6; i++) {
      const angle = (i / 6) * Math.PI * 2;
      this.water.touch(Math.cos(angle) * 0.62, Math.sin(angle) * 0.62, strength, 0.34);
    }
  }

  /** The pointer moved over the scene. */
  point(x: number, y: number, touches: boolean): void {
    const { width, height } = this.size;
    this.pointer.set(clamp((x / width) * 2 - 1, -1, 1), clamp(1 - (y / height) * 2, -1, 1));
    if (!touches) return;
    const ray = new Raycaster();
    ray.setFromCamera(this.pointer, this.camera);
    const hit = ray.ray.intersectPlane(new Plane(new Vector3(0, 1, 0), 0), new Vector3());
    if (hit && hit.length() < 7) this.water.touch(hit.x, hit.z, 0.012, 0.16);
  }

  resize(width: number, height: number): void {
    const { level } = this.pace;
    const ratio = Math.min(window.devicePixelRatio, level.ratio);
    this.size = { width, height, ratio };
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(width, height, false);
    const real = this.renderer.getDrawingBufferSize(new Vector2());
    this.finish.resize(real.x, real.y);
    this.water.resize(real.x, real.y, level.mirror);
    this.sky.sharpness = ratio;
    this.air.sharpness = ratio;
    this.camera.aspect = width / height;
    this.goal = this.plan();
    // A canvas that changes its size is emptied. Drawing again at once keeps the window from blinking black.
    if (this.running) this.frame(0);
  }

  /** Call once the scene knows its size and its view. It comes up out of the dark while the camera draws near. */
  start(): void {
    this.lead = { ...this.goal };
    this.shot = { ...this.goal, away: this.goal.away * 1.3, above: this.goal.above + 0.05 };
    this.last = performance.now();
    const turn = (now: number) => {
      this.running = requestAnimationFrame(turn);
      const passed = now - this.last;
      const { pause } = this.pace.level;
      // Faster screens gain nothing here, and calm means half the work.
      if (passed < Math.max(this.calm ? 30 : 12, pause)) return;
      this.last = now;
      // Where frames are rare they take larger steps, or the camera would never arrive.
      this.frame(Math.min(passed / 1000, pause ? 1 : 0.1));
      if (this.pace.note(passed, this.calm, window.devicePixelRatio)) this.resize(this.size.width, this.size.height);
    };
    this.running = requestAnimationFrame(turn);
  }

  /** Moves everything on by this much time and draws it. */
  frame(seconds: number): void {
    this.move(seconds);
    const { renderer, scene, camera } = this;
    this.lotus.castShade(renderer);
    this.water.flow(renderer, seconds);
    this.water.reflect(renderer, scene, camera);
    renderer.setRenderTarget(this.finish.picture);
    renderer.clear();
    renderer.render(scene, camera);
    this.finish.draw(renderer, this.light.uTime.value, this.dim);
  }

  dispose(): void {
    cancelAnimationFrame(this.running);
    this.lotus.dispose();
    this.water.dispose();
    this.finish.dispose();
    this.renderer.dispose();
  }

  private move(seconds: number): void {
    const { light, shot, lead, goal, feel, mood } = this;
    light.uTime.value += seconds;
    const time = light.uTime.value;
    for (const key of Object.keys(goal) as (keyof Shot)[]) {
      lead[key] += (goal[key] - lead[key]) * ease(seconds, 0.42);
      shot[key] += (lead[key] - shot[key]) * ease(seconds, 0.3);
    }
    feel.open += (mood.open - feel.open) * ease(seconds, 1.5);
    feel.glow += (mood.glow - feel.glow) * ease(seconds, 0.6);
    feel.lift += (mood.lift - feel.lift) * ease(seconds, 1.2);
    this.dim += (this.dimGoal - this.dim) * ease(seconds, 0.35);
    this.voice *= 1 - ease(seconds, 0.12);

    this.lotus.openness = feel.open + this.voice * 0.06;
    light.uGlow.value = feel.glow * (1 + 0.05 * Math.sin(time * 0.75)) + this.voice * 0.9;
    this.air.lift = clamp(feel.lift + this.voice * 0.4, 0, 1);
    if (this.voice > 0.25 && Math.floor(time * 5) !== Math.floor((time - seconds) * 5)) this.ring(0.012 * this.voice);

    // The camera leans a little towards the pointer.
    this.sway.lerp(this.calm ? new Vector2() : this.pointer, ease(seconds, 0.5));
    const turn = shot.turn + this.sway.x * 0.045;
    const above = Math.max(0.02, shot.above + this.sway.y * -0.012 + (this.calm ? 0 : Math.sin(time * 0.21) * 0.004));
    const { camera } = this;
    camera.position.set(
      shot.x + Math.sin(turn) * Math.cos(above) * shot.away,
      shot.y + Math.sin(above) * shot.away,
      shot.z + Math.cos(turn) * Math.cos(above) * shot.away,
    );
    camera.up.set(0, 1, 0);
    camera.lookAt(shot.x, shot.y, shot.z);
    camera.updateProjectionMatrix();
    // Moving the picture inside the lens keeps the horizon level while the subject sits off centre.
    camera.projectionMatrix.elements[8]! = -shot.shiftX;
    camera.projectionMatrix.elements[9]! = -shot.shiftY;
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
    camera.updateMatrixWorld();
    light.uEye.value.copy(camera.position);

    this.lotus.group.updateMatrixWorld();
    light.uHeart.value.set(0, 0.92, 0).applyMatrix4(this.lotus.group.matrixWorld);
    this.constellation(seconds, time);
  }

  private constellation(seconds: number, time: number): void {
    const { shot, camera } = this;
    const all = [...this.kept.values()];
    const seen = new Vector3();
    for (const kept of all) {
      const { place, thread, glow, star, angle } = kept;
      place.copy(standing(angle, shot.spread, shot.base));
      place.y += Math.sin(time * 0.5 + angle * 4) * 0.035;
      thread.move(seconds);
      thread.from.copy(this.light.uHeart.value);
      thread.to.copy(place);
      thread.over.set(place.x * 0.32, mix(thread.from.y, place.y, 0.78), mix(thread.from.z, place.z, 0.4));
      const working = star.light === 'working';
      const bright = star.light === 'dim' ? 0.05 : working ? 0.7 + 0.2 * Math.sin(time * 3 + angle) : 0.2;
      thread.bright += (bright * shot.reach - thread.bright) * ease(seconds, 0.4);
      const shine = star.light === 'dim' ? 0.35 : working ? 1.7 : 1;
      glow.bright += (shine * mix(0.75, 1, shot.reach) - glow.bright) * ease(seconds, 0.4);
      glow.size = 64;
      const element = this.held.get(star.id);
      if (element) {
        seen.copy(place).project(camera);
        const x = (seen.x * 0.5 + 0.5) * this.size.width;
        const y = (0.5 - seen.y * 0.5) * this.size.height;
        element.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) translate(-50%, -50%)`;
      }
    }
    // Neighbours are joined too, faintly, the way constellations are drawn.
    const links = all.slice(1).map((kept, i) => {
      const link = new Thread();
      link.from.copy(all[i]!.place);
      link.to.copy(kept.place);
      link.over.addVectors(link.from, link.to).multiplyScalar(0.5);
      link.hue.set('#8fa3d8');
      link.bright = 0.055 * shot.reach;
      link.width = 5;
      return link;
    });
    const { width, height, ratio } = this.size;
    this.threads.draw([...links, ...all.map((kept) => kept.thread)], all.map((kept) => kept.glow), width * ratio, height * ratio, ratio);
  }

  /** Works out a shot that puts the subject of this view into the free part of the window. */
  private plan(): Shot {
    const { frame_: frame, size, view } = this;
    const fit = subject(view, frame);
    const focus = this.focus ? this.kept.get(this.focus) : undefined;
    if (view === 'agent' && focus) {
      const place = standing(focus.angle, fit.spread, fit.base);
      Object.assign(fit, { x: place.x, y: place.y, z: place.z, turn: Math.cos(focus.angle) * 0.16 });
    }
    // One star has no size of its own to fit, so how close the camera comes depends on the window alone.
    const scale = view === 'agent' ? size.height / 4.6 : scaleOf(view, frame);
    return {
      x: fit.x,
      y: fit.y,
      z: fit.z,
      away: size.height / 2 / (Math.tan((FOV * Math.PI) / 360) * scale),
      above: fit.above,
      turn: fit.turn,
      shiftX: ((frame.x + frame.width / 2) / size.width) * 2 - 1,
      shiftY: 1 - ((frame.y + frame.height / 2) / size.height) * 2,
      spread: fit.spread,
      reach: fit.reach,
      base: fit.base,
    };
  }
}
