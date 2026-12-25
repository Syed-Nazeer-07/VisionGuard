/**
 * Shows a feed a fraction of a second late. Detection takes time, so drawing
 * the newest picture would put yesterday's boxes on today's traffic. Holding
 * frames lets each picture be drawn with boxes that belong to it.
 */
export type HeldFrame = { time: number; canvas: HTMLCanvasElement };

const FPS = 24;
const MAX_FRAMES = 48;

export class DelayedView {
  private frames: HeldFrame[] = [];
  private spare: HTMLCanvasElement[] = [];
  private delay = .5;
  private showing = -Infinity;

  clear() {
    this.spare.push(...this.frames.map(frame => frame.canvas));
    this.spare.length = Math.min(this.spare.length, 4);
    this.frames = [];
    this.showing = -Infinity;
  }

  /** Move the delay towards what the detector currently needs. */
  aim(seconds: number, longest = 1.6) {
    if (!Number.isFinite(seconds)) return;
    const target = Math.max(.25, Math.min(longest, seconds));
    // Small steps: a sudden change would look like a skip.
    this.delay += Math.max(-.01, Math.min(.03, target - this.delay));
  }

  get lag() { return this.delay; }

  push(source: CanvasImageSource, sourceWidth: number, sourceHeight: number, time: number, maxWidth = 640) {
    const last = this.frames[this.frames.length - 1];
    if (last && time < last.time) this.clear();
    else if (last && time - last.time < 1 / FPS - .004) return;
    if (!sourceWidth || !sourceHeight) return;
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

  /** The frame to show now. Never steps backwards. */
  frame(now: number): HeldFrame | undefined {
    const wanted = Math.max(this.showing, now - this.delay);
    let index = 0;
    while (index + 1 < this.frames.length && this.frames[index + 1].time <= wanted) index++;
    // Release everything older than the one being shown.
    if (index > 0) this.spare.push(...this.frames.splice(0, index).map(frame => frame.canvas));
    if (this.spare.length > 6) this.spare.length = 6;
    const frame = this.frames[0];
    if (frame) this.showing = frame.time;
    return frame;
  }
}
