// Unicat Switch 的库入口：在任意元素里挂一个日夜开关。开关自带 Shadow 根与样式（不往 document.head 里写），
// 放进别的 Shadow DOM（浏览器扩展的界面）里一样能用；素材是模块里的 base64（art.ts），不按地址去取。
import { CAT_SIT, CAT_WALK, SCENE } from './art.ts';
import { type Art, Scene } from './scene.ts';
import { type Hooks, Switch } from './switch.ts';

export type UnicatOptions = Hooks & {
  /** true 是夜里（开）。 */
  checked: boolean;
  /** 开关的无障碍名称（aria-label），如「深色」。 */
  label: string;
};

export type UnicatSwitch = {
  /** 外面换了状态：开关动画走过去，不调 onChange。instant 时直接跳到。 */
  set(checked: boolean, instant?: boolean): void;
  /** 换无障碍名称（界面换了语言）。 */
  label(text: string): void;
  /** 停掉动画与监听、清空开关；宿主元素留给调用方。 */
  destroy(): void;
  /** 素材解码好、可以画了。 */
  ready: Promise<void>;
  /** manual 时推进 dt 秒、画一帧。 */
  step(dt: number): void;
};

/**
 * 宽度由宿主定（给宿主设 width，高约为宽的 0.45），里面的边框、阴影按宽度缩放。焦点环的颜色可由宿主上的
 * --unicat-focus 改（CSS 变量穿过 Shadow 边界继承）。
 */
const STYLE = `
:host {
  display: inline-block;
  vertical-align: middle;
  container-type: inline-size;
  width: 540px;
  line-height: 0;
}
button {
  position: relative;
  box-sizing: border-box;
  display: block;
  width: 100%;
  margin: 0;
  padding: 2.2cqw;
  border: 0;
  border-radius: 999px;
  cursor: pointer;
  background: linear-gradient(180deg, var(--hi), var(--lo));
  box-shadow:
    0 4.4cqw 8cqw -3.7cqw rgb(70 52 25 / calc(0.5 * var(--drop))),
    0 0 8.8cqw 1.1cqw rgb(255 166 77 / calc(0.38 * var(--glow))),
    inset 0 0.4cqw 0.2cqw rgb(255 255 255 / 0.5),
    inset 0 -0.55cqw 1.1cqw rgb(0 0 0 / 0.15);
  touch-action: pan-y;
  user-select: none;
  -webkit-tap-highlight-color: transparent;
}
/* 触屏上点得到的高度至少 44px：胶囊矮于 44px 时，上下各伸出一截透明的点按区。 */
@media (pointer: coarse) {
  button::before {
    content: "";
    position: absolute;
    inset: min(0px, calc(50% - 22px)) 0;
  }
}
button:focus-visible {
  outline: 2px solid var(--unicat-focus, #f5a54a);
  outline-offset: 3px;
}
canvas {
  display: block;
  width: 100%;
  aspect-ratio: 224 / 96;
  border-radius: 999px;
}
button[aria-checked='false'] canvas:not([data-ready]) { background: #9cbde0; }
button[aria-checked='true'] canvas:not([data-ready]) { background: #121738; }
`;

/** base64 的 PNG → 像素。createImageBitmap 解 Blob 不走网络，页面的 CSP（img-src）挡不住。 */
async function pixels(base64: string): Promise<ImageData> {
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
  const ctx = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d');
  if (!ctx) throw new Error('2d context unavailable');
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();
  return ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height);
}

let decoded: Promise<Art> | null = null;
/** 三张素材只解一次，同一页上的几个开关共用；Scene 每个开关一份（它带着自己的画布）。 */
const sceneArt = async (): Promise<Scene> => {
  decoded ??= Promise.all([pixels(SCENE), pixels(CAT_SIT), pixels(CAT_WALK)]).then(([scene, sit, walk]) => ({
    scene,
    sit,
    walk,
  }));
  return new Scene(await decoded);
};

export function mountUnicatSwitch(host: HTMLElement, options: UnicatOptions): UnicatSwitch {
  const root = host.shadowRoot ?? host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = STYLE;
  const button = document.createElement('button');
  button.type = 'button';
  button.setAttribute('role', 'switch');
  button.setAttribute('aria-checked', String(options.checked));
  button.setAttribute('aria-label', options.label);
  const canvas = document.createElement('canvas');
  button.append(canvas);
  root.replaceChildren(style, button);
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const view = new Switch(button, canvas, options.checked, calm, options);
  let live = true;
  // 解不了素材（没有 createImageBitmap、OffscreenCanvas 的环境）就不画，开关照样能用。
  const ready = sceneArt().then(
    (scene) => {
      if (live) view.start(scene);
    },
    () => {},
  );
  return {
    ready,
    step: (dt) => view.step(dt),
    set: (checked, instant) => view.set(checked, instant),
    label: (text) => button.setAttribute('aria-label', text),
    destroy: () => {
      live = false;
      view.destroy();
      root.replaceChildren();
    },
  };
}
