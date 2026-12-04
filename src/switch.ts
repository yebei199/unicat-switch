import { Cat } from './cat.ts';
import { clamp01, css, hex, lerp, mix } from './color.ts';
import { daylight } from './daylight.ts';
import { Flat } from './flat.ts';
import { type Ball, Glass, type Renderer } from './glass.ts';
import { DOOR, TREE } from './layout.ts';
import type { Scene } from './scene.ts';
import { Spring } from './spring.ts';

const BEZEL_HI = [hex('#fdfaf3'), hex('#3b3b55')] as const;
const BEZEL_LO = [hex('#d8cfbc'), hex('#17182b')] as const;
const BALL_FILL = 0.88;
const DRAG_SLOP = 4;
const FLICK = 1.5;
/**
 * 静止时云和星星仍在动，但不必每帧画：4 帧每秒。云在 224 像素宽的场景里每秒走 1.2 像素、每 0.8 秒才挪一格，
 * 星星闪一下约两秒，4 帧看不出差别；一帧的场景合成要一两毫秒，放在页头里常开着，12 帧每秒就占掉主线程几个百分点。
 */
const IDLE_MS = 250;
const REST = 1e-3;

type Track = { r: number; x0: number; x1: number; h: number };
type Timer = { raf: number } | { timeout: ReturnType<typeof setTimeout> } | { idle: number };
type Drag = { startX: number; startTarget: number; moved: boolean; lastX: number; lastTime: number; velocity: number };

export type Hooks = {
  /** 不自己跑动画，由调用方逐帧推进（录 GIF，scripts/record.ts）。 */
  manual?: boolean | undefined;
  /** 用户点、拖、按键切换后调用一次；set() 不调用。 */
  onChange?: ((checked: boolean) => void) | undefined;
  /** 每帧的天色 t（0 白天 → 0.5 黄昏 → 1 夜里），给页面跟着换底色用。 */
  onPhase?: ((t: number) => void) | undefined;
};

/** 拖过两端时按 1/4 的比例继续走，松手再弹回。 */
const rubber = (v: number): number => (v < 0 ? v * 0.25 : v > 1 ? 1 + (v - 1) * 0.25 : v);

const resting = (s: Spring, target: number): boolean =>
  Math.abs(s.value - target) < REST && Math.abs(s.velocity) < REST;

/**
 * 先试 WebGL 的玻璃球；拿不到（或着色器编不过）换一块新画布走 2D 退路——画布一旦取过 webgl 上下文就取不到 2d。
 * 连 2D 也没有就不画：胶囊底下按开关状态垫着天色（lib.ts 的样式），照样是一个能用的开关。
 */
function renderer(canvas: HTMLCanvasElement): Renderer {
  try {
    return new Glass(canvas);
  } catch {
    const fresh = canvas.cloneNode() as HTMLCanvasElement;
    canvas.replaceWith(fresh);
    try {
      return new Flat(fresh);
    } catch {
      return { canvas: fresh, blank: true, draw: () => {} };
    }
  }
}

export class Switch {
  private checked: boolean;
  private target: number;
  private pointer: number | null = null;
  private pressed = false;
  private drag: Drag | null = null;
  private swallowClick = false;
  private readonly cat = new Cat();
  private readonly pos: Spring;
  private readonly sky: Spring;
  private readonly lean = new Spring(0, 220, 22);
  private readonly press = new Spring(1, 420, 26);
  private view: Renderer;
  private scene: Scene | null = null;
  private visible = true;
  private timer: Timer | null = null;
  private last = 0;
  /** 有要重画的（画布换了尺寸、刚开始、跳到一边）：减少动态时静止也画这一帧。 */
  private dirty = true;
  private stopped = false;
  private readonly resize: ResizeObserver;
  private readonly seen: IntersectionObserver;
  private readonly off: (() => void)[] = [];

  private clock = 0;

  constructor(
    private readonly button: HTMLButtonElement,
    canvas: HTMLCanvasElement,
    checked: boolean,
    private readonly calm: boolean,
    private readonly hooks: Hooks,
  ) {
    // 欠阻尼：球冲过头再弹回；天色用更慢的临界阻尼，让黄昏停留得久一点。
    this.pos = calm ? new Spring(0, 400, 40) : new Spring(0, 190, 15);
    this.sky = calm ? new Spring(0, 40, 12.6) : new Spring(0, 12, 6.9);
    this.checked = checked;
    this.target = checked ? 1 : 0;
    this.settle();
    this.view = renderer(canvas);
    this.watchContext();
    this.resize = new ResizeObserver(([entry]) => this.fit(entry));
    this.resize.observe(this.view.canvas);
    this.seen = new IntersectionObserver(([entry]) => {
      this.visible = entry?.isIntersecting ?? true;
      this.wake();
    });
    this.seen.observe(button);
    this.listen(button, 'click', () => this.click());
    this.listen(button, 'pointerdown', (e) => this.down(e as PointerEvent));
    this.listen(button, 'pointermove', (e) => this.move(e as PointerEvent));
    this.listen(button, 'pointerup', () => this.up());
    this.listen(button, 'pointercancel', () => this.up());
    this.listen(button, 'pointerleave', () => {
      this.pointer = null;
    });
    this.listen(document, 'visibilitychange', () => this.wake());
    this.paintBezel(this.target);
  }

  /** 素材解码好了才开始画。 */
  start(scene: Scene): void {
    this.scene = scene;
    this.wake();
  }

  /** 手动推进 dt 秒（manual 时）。 */
  step(dt: number): void {
    this.clock += dt;
    this.frame(dt, this.clock);
  }

  /** 外面换了状态（主题在别处改了）：球与天色照样走过去，但不回调 onChange；instant 时直接跳到。 */
  set(checked: boolean, instant = false): void {
    if (checked === this.checked && !instant) return;
    this.checked = checked;
    this.target = checked ? 1 : 0;
    this.button.setAttribute('aria-checked', String(checked));
    if (instant) {
      this.settle();
      this.dirty = true;
    }
    this.wake();
  }

  destroy(): void {
    this.stopped = true;
    this.cancel();
    this.resize.disconnect();
    this.seen.disconnect();
    for (const off of this.off) off();
  }

  /** 弹簧、猫都停在当前一边（首次挂上、instant 的 set）。 */
  private settle(): void {
    for (const s of [this.pos, this.sky]) {
      s.value = this.target;
      s.velocity = 0;
    }
    this.cat.x = this.target > 0.5 ? DOOR.x : TREE.x;
  }

  private listen(target: EventTarget, type: string, fn: (e: Event) => void): void {
    target.addEventListener(type, fn);
    this.off.push(() => target.removeEventListener(type, fn));
  }

  /** WebGL 上下文丢了（标签页太多、驱动重置）：换成 2D 退路接着画。 */
  private watchContext(): void {
    const canvas = this.view.canvas;
    if (!(this.view instanceof Glass)) return;
    this.listen(canvas, 'webglcontextlost', () => {
      const fresh = canvas.cloneNode() as HTMLCanvasElement;
      canvas.replaceWith(fresh);
      this.view = renderer(fresh);
      this.watchContext();
      this.resize.disconnect();
      this.resize.observe(this.view.canvas);
      this.dirty = true;
      this.wake();
    });
  }

  private fit(entry: ResizeObserverEntry | undefined): void {
    if (!entry) return;
    const canvas = this.view.canvas;
    const box = entry.devicePixelContentBoxSize?.[0];
    canvas.width = Math.max(1, box ? box.inlineSize : Math.round(entry.contentRect.width * devicePixelRatio));
    canvas.height = Math.max(1, box ? box.blockSize : Math.round(entry.contentRect.height * devicePixelRatio));
    this.dirty = true;
    this.wake();
  }

  private down(e: PointerEvent): void {
    this.pressed = true;
    this.swallowClick = false;
    const x = this.devicePixels(e.clientX);
    this.drag = { startX: x, startTarget: this.target, moved: false, lastX: x, lastTime: e.timeStamp, velocity: 0 };
    this.button.setPointerCapture(e.pointerId);
    this.wake();
  }

  private move(e: PointerEvent): void {
    const x = this.devicePixels(e.clientX);
    this.pointer = x;
    this.wake();
    const drag = this.drag;
    if (!drag) return;
    const dx = x - drag.startX;
    if (!drag.moved && Math.abs(dx) < DRAG_SLOP * devicePixelRatio) return;
    drag.moved = true;
    const { x0, x1 } = this.track();
    this.target = rubber(drag.startTarget + dx / (x1 - x0));
    const dt = (e.timeStamp - drag.lastTime) / 1000;
    if (dt > 0) drag.velocity = lerp(drag.velocity, (x - drag.lastX) / (x1 - x0) / dt, 0.5);
    drag.lastX = x;
    drag.lastTime = e.timeStamp;
  }

  /** 拖动松手：快速甩动按方向定，否则停在离哪边近就去哪边；随后那次 click 不再切换。 */
  private up(): void {
    this.pressed = false;
    const drag = this.drag;
    this.drag = null;
    this.wake();
    if (!drag?.moved) return;
    this.swallowClick = true;
    this.commit(Math.abs(drag.velocity) > FLICK ? drag.velocity > 0 : this.target > 0.5);
  }

  /** 点击，以及按钮上的空格、回车（浏览器把它们转成 click）。 */
  private click(): void {
    if (this.swallowClick) {
      this.swallowClick = false;
      return;
    }
    this.commit(!this.checked);
  }

  private devicePixels(clientX: number): number {
    const canvas = this.view.canvas;
    const rect = canvas.getBoundingClientRect();
    return ((clientX - rect.left) * canvas.width) / Math.max(1, rect.width);
  }

  private commit(checked: boolean): void {
    const changed = checked !== this.checked;
    this.checked = checked;
    this.target = checked ? 1 : 0;
    this.button.setAttribute('aria-checked', String(checked));
    this.wake();
    if (changed) this.hooks.onChange?.(checked);
  }

  private track(): Track {
    const { width: w, height: h } = this.view.canvas;
    const r = h * 0.5 * BALL_FILL;
    const margin = h * 0.5 - r;
    return { r, x0: margin + r, x1: w - margin - r, h };
  }

  private ball(dt: number): Ball {
    const { r, x0, x1, h } = this.track();
    const x = lerp(x0, x1, this.pos.step(this.target, dt));
    const toward = this.pointer === null || this.drag?.moved ? 0 : (this.pointer - x) * 0.15;
    const lean = this.lean.step(Math.max(-0.14 * r, Math.min(0.14 * r, toward)), dt);
    const stretch = 1 + Math.min(Math.abs(this.pos.velocity * (x1 - x0)) / (r * 28), 0.22);
    const s = this.press.step(this.pressed ? 0.93 : 1, dt);
    return { x: x + lean, y: h / 2, rx: r * stretch * s, ry: (r / stretch) * s };
  }

  /** 推进 dt 秒并画一帧；time 是云和星星用的时钟（秒）。 */
  private frame(dt: number, time: number): void {
    const t = clamp01(this.sky.step(clamp01(this.target), dt));
    const night = daylight(t).night;
    this.cat.update(dt, this.target > 0.5);
    const ball = this.ball(dt);
    if (this.scene && !this.view.blank) {
      this.view.draw(this.scene.render(t, time, this.cat), ball, night);
      // 画上第一帧前画布底下垫着天色（lib.ts 的样式），免得先露出一块空的。
      this.view.canvas.dataset.ready = '';
    }
    this.paintBezel(t, night);
  }

  private paintBezel(t: number, night = daylight(t).night): void {
    const style = this.button.style;
    style.setProperty('--hi', css(mix(BEZEL_HI[0], BEZEL_HI[1], t)));
    style.setProperty('--lo', css(mix(BEZEL_LO[0], BEZEL_LO[1], t)));
    style.setProperty('--glow', String(night));
    style.setProperty('--drop', String(1 - night));
    this.hooks.onPhase?.(t);
  }

  /** 弹簧在动、猫在走、指针在上面：每帧画；不然静止。 */
  private busy(): boolean {
    return (
      this.drag !== null ||
      this.pressed ||
      this.pointer !== null ||
      this.cat.walking ||
      !resting(this.pos, this.target) ||
      !resting(this.sky, clamp01(this.target)) ||
      !resting(this.lean, 0) ||
      !resting(this.press, 1)
    );
  }

  /**
   * 排下一帧：在动时跟着 rAF；静止时 4 帧每秒（云、星星慢慢动），且等主线程闲下来（requestIdleCallback，
   * 没有它的浏览器直接画），不跟页面自己的活抢；减少动态（prefers-reduced-motion）时静止就不画；滚出视口、标签页藏着时都不画。
   */
  private wake(): void {
    if (this.stopped || this.hooks.manual || !this.scene) return;
    if (!this.visible || document.hidden) return;
    const urgent = this.dirty || this.busy();
    // 已排着 rAF，或排着的静止帧也够用：不动。人刚点、刚拖时把等着的静止帧换成马上的 rAF。
    if (this.timer && ('raf' in this.timer || !urgent)) return;
    this.cancel();
    const raf = (): void => {
      this.timer = { raf: requestAnimationFrame((now) => this.tick(now)) };
    };
    const idle = (): void => {
      if (typeof requestIdleCallback !== 'function') {
        raf();
        return;
      }
      this.timer = { idle: requestIdleCallback(() => this.tick(performance.now()), { timeout: 1000 }) };
    };
    if (urgent) raf();
    else if (!this.calm) this.timer = { timeout: setTimeout(idle, IDLE_MS) };
  }

  private cancel(): void {
    const timer = this.timer;
    this.timer = null;
    if (!timer) return;
    if ('raf' in timer) cancelAnimationFrame(timer.raf);
    else if ('idle' in timer) cancelIdleCallback(timer.idle);
    else clearTimeout(timer.timeout);
  }

  private tick(now: number): void {
    this.timer = null;
    this.dirty = false;
    const dt = this.last === 0 ? 0 : Math.min((now - this.last) / 1000, 0.05);
    this.last = now;
    this.frame(dt, now / 1000);
    this.wake();
  }
}
