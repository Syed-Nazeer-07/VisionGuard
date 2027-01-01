/**
 * Shows a feed a fraction of a second late. Detection takes time, so drawing
 * the newest picture would put old boxes on it. Holding pictures lets each one
 * be drawn with the boxes that belong to it.
 */
export type HeldFrame = { time: number; canvas: HTMLCanvasElement };

const MAX_FPS = 31;
const MAX_FRAMES = 75;
const SHORTEST = .45;

export class DelayedView {
  private frames: HeldFrame[] = [];
  private spare: HTMLCanvasElement[] = [];
  /** The delay detection needs, and the delay on screen that moves towards it. */
  private wanted = 0;
  private delay = 0;
  private showing = -Infinity;

  clear() {
    this.spare.push(...this.frames.map(frame => frame.canvas));
    this.spare.length = Math.min(this.spare.length, 4);
    this.frames = [];
    this.showing = -Infinity;
    this.delay = 0;
  }

  /** Say how long detection currently takes. Small changes are ignored: a
   * delay that follows every wobble would make the video speed up and slow down. */
  aim(seconds: number, longest = 2.2) {
    if (!Number.isFinite(seconds)) return;
    const target = Math.max(SHORTEST, Math.min(longest, seconds));
    if (!this.wanted || target > this.wanted + .04 || target < this.wanted - .25) this.wanted = target;
  }

  /** The delay that pictures are heading for. */
  get lag() { return this.wanted; }

  push(source: CanvasImageSource, sourceWidth: number, sourceHeight: number, time: number, maxWidth = 640) {
    const last = this.frames[this.frames.length - 1];
    if (last && time < last.time) this.clear();
    else if (last && time - last.time < 1 / MAX_FPS - .004) return;
    if (!sourceWidth || !sourceHeight) return;
    if (last && time > last.time) {
      // The video runs a little slower until the delay is there. It is never
      // stopped, and nothing is skipped.
      const passed = Math.min(.2, time - last.time);
      this.delay += Math.max(-.06 * passed, Math.min(.3 * passed, this.wanted - this.delay));
    }
    const scale = Math.min(1, maxWidth / sourceWidth);
    const width = Math.round(sourceWidth * scale), height = Math.round(sourceHeight * scale);
    const canvas = this.frames.length >= MAX_FRAMES ? this.frames.shift()!.canvas :
      this.spare.pop() ?? document.createElement('canvas');
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    const context = canvas.getContext('2d', { alpha: false });
    if (!context) return;
    context.drawImage(source, 0, 0, width, height);
    this.frames.push({ time, canvas });
  }

  /** The newest picture, which is the one to send to the detector. */
  latest(): HeldFrame | undefined { return this.frames[this.frames.length - 1]; }

  /** The picture on screen. */
  current(): HeldFrame | undefined { return this.showing === -Infinity ? undefined : this.frames[0]; }

  /** The picture to show now. Never steps backwards. */
  frame(now: number): HeldFrame | undefined {
    const wanted = Math.max(this.showing, now - this.delay);
    let index = 0;
    while (index + 1 < this.frames.length && this.frames[index + 1].time <= wanted + .002) index++;
    // Release everything older than the one being shown.
    if (index > 0) this.spare.push(...this.frames.splice(0, index).map(frame => frame.canvas));
    if (this.spare.length > 6) this.spare.length = 6;
    const frame = this.frames[0];
    if (frame) this.showing = frame.time;
    return frame;
  }
}

/** How late to show a feed, and how far past the picture on screen sightings
 * are then always known. `age` is how old a result is, `interval` the time
 * between two of them. */
export function pace(age: number, interval: number) {
  const settle = Math.max(.25, Math.min(.6, interval));
  return { delay: age + interval * 2 + settle, ahead: settle + interval * .5 };
}
