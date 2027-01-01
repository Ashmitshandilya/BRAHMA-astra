import { describe, expect, it } from 'vitest';
import { LEVELS, Pace } from '../src/renderer/scene/pace';

/* How the scene finds out what a PC can draw. */

/** Lets a PC draw for so many seconds. It needs `cost` milliseconds for a frame at each level. Returns the levels it was at. */
function draw(pace: Pace, seconds: number, cost: (level: number) => number, { screen = 2, calm = false } = {}): number[] {
  const at = [LEVELS.indexOf(pace.level)];
  for (let time = 0; time < seconds * 1000; ) {
    const passed = Math.max(calm ? 33 : 16.7, cost(at.at(-1)!), pace.level.pause);
    time += passed;
    if (pace.note(passed, calm, screen)) at.push(LEVELS.indexOf(pace.level));
  }
  return at;
}

describe('the scene', () => {
  it('is drawn as finely as the screen allows on a PC that can', () => {
    expect(draw(new Pace(), 600, () => 8)).toEqual([0]);
    expect(draw(new Pace(), 600, () => 8, { calm: true })).toEqual([0]);
    // One long frame now and then, as at the start, changes nothing.
    let frame = 0;
    expect(draw(new Pace(), 600, () => (frame++ % 60 === 0 ? 400 : 8))).toEqual([0]);
  });

  it('gets coarser until a weaker PC keeps up, and seldom tries for more', () => {
    const cost = (level: number) => [60, 40, 20, 12, 8, 8][level]!;
    const pace = new Pace();
    expect(draw(pace, 10, cost)).toEqual([0, 1, 2]);
    expect(draw(pace, 3600, cost).filter((level) => level === 1).length).toBeLessThan(5);
  });

  it('skips levels that would look the same on this screen', () => {
    expect(draw(new Pace(), 10, (level) => (level < 3 ? 60 : 8), { screen: 1 })).toEqual([0, 3]);
    expect(draw(new Pace(), 10, (level) => (level < 2 ? 60 : 8), { screen: 1.25 })).toEqual([0, 2]);
  });

  it('gives way to the rest of the window on a PC without a graphics card', () => {
    const pace = new Pace();
    draw(pace, 20, (level) => [900, 800, 550, 400, 250, 250][level]!, { screen: 1, calm: true });
    expect(pace.level.pause).toBeGreaterThan(0);
  });

  it('never moves in jerks on a PC that can do better at its coarsest', () => {
    const pace = new Pace();
    draw(pace, 600, (level) => [200, 150, 100, 70, 50, 50][level]!);
    expect(pace.level).toMatchObject({ ratio: 0.6, pause: 0 });
  });

  it('does not take a slow screen for a slow PC', () => {
    const pace = new Pace();
    draw(pace, 180, () => 33.3);
    expect(LEVELS.indexOf(pace.level)).toBe(0);
    expect(draw(pace, 600, () => 33.3)).toEqual([0]);
  });

  it('still asks for quick frames after it was busy with something else', () => {
    const pace = new Pace();
    draw(pace, 120, () => 70);
    draw(pace, 600, () => 8);
    expect(LEVELS.indexOf(pace.level)).toBe(0);
    expect(draw(pace, 10, () => 60).length).toBeGreaterThan(1);
  });

  it('comes back when whatever kept the PC busy is over', () => {
    const pace = new Pace();
    draw(pace, 60, () => 300);
    expect(pace.level.pause).toBeGreaterThan(0);
    draw(pace, 360, () => 8);
    expect(LEVELS.indexOf(pace.level)).toBe(0);
  });
});
