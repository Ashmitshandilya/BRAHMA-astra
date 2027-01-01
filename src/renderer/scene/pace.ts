interface Level {
  /** Pixels drawn for each pixel of the page. The screen itself may have fewer. */
  ratio: number;
  /** How finely the water mirrors, compared with that. */
  mirror: number;
  /** A frame that takes longer than this is late, in milliseconds. Without it, frames have to be as quick as this PC can be. */
  late?: number;
  /** The least time between two frames. */
  pause: number;
}

/** Each step down draws fewer pixels. The last one also draws rarely, for PCs without a graphics card. */
export const LEVELS: Level[] = [
  { ratio: 2, mirror: 0.5, pause: 0 },
  { ratio: 1.5, mirror: 0.5, pause: 0 },
  { ratio: 1, mirror: 0.5, pause: 0 },
  { ratio: 0.8, mirror: 0.4, pause: 0 },
  { ratio: 0.6, mirror: 0.34, late: 80, pause: 0 },
  { ratio: 0.6, mirror: 0.34, late: Infinity, pause: 500 },
];

/** So many milliseconds of late frames are enough to step down. */
const PATIENCE = 1500;
/** Sixty pictures a second is the usual, and twenty is the least that a screen is taken to show. */
const QUICK = 25;
const SLOWEST_SCREEN = 50;
/** After so many good ones, one step up is worth a try. Every try that fails makes the wait longer, and one that works makes it short again. */
const HOPE = 30_000;
const LONGEST_HOPE = 1_800_000;

/** Finds how much this PC can draw while the window stays quick, also when something else keeps it busy for a while. */
export class Pace {
  private at = 0;
  private late = 0;
  private good = 0;
  private hope = HOPE;
  private trying = false;
  /** How long a frame takes as a rule. */
  private usual = 0;
  /** As long as a frame may take on this PC and still be quick. */
  private quick = QUICK;

  get level(): Level {
    return LEVELS[this.at]!;
  }

  /** Takes note of how long a frame took. True when the level is another one now. */
  note(passed: number, calm: boolean, screen: number): boolean {
    // Levels finer than the screen all look the same on it.
    const top = Math.max(0, LEVELS.findLastIndex(({ ratio }) => ratio >= screen));
    const { late = this.quick, pause } = this.level;
    // A window that was out of sight leaves a long gap, which says nothing about the PC.
    this.usual += (Math.min(passed, 250) - this.usual) * 0.05;
    if (passed > Math.max(late, calm ? 50 : 0)) {
      this.late += Math.min(passed, 250);
      this.good = Math.max(0, this.good - 1000);
    } else {
      this.late = Math.max(0, this.late - 12);
      this.good += passed;
    }
    if (this.late > PATIENCE) {
      if (this.trying) this.hope = Math.min(this.hope * 4, LONGEST_HOPE);
      return this.go(Math.max(this.at, top) + 1, false);
    }
    if (this.good < this.hope || this.at <= top) return false;
    if (this.trying) this.hope = HOPE;
    // When the least work takes longer than that too, the screen itself may be slow, as over a remote connection.
    if (this.level.late && !pause && !calm) this.quick = Math.min(Math.max(this.usual * 1.2, QUICK), SLOWEST_SCREEN);
    return this.go(this.at - 1, true);
  }

  private go(level: number, trying: boolean): true {
    Object.assign(this, { at: level, late: 0, good: 0, trying });
    return true;
  }
}
