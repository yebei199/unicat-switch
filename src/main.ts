// 演示页：库入口（lib.ts）挂一个开关，页面底色跟着天色走。?capture 时不跑动画，由 scripts/record.ts 逐帧推进。
import { css, hex, mix } from './color.ts';
import { mountUnicatSwitch } from './lib.ts';

const PAGE = [hex('#ece5d4'), hex('#0a0d1d')] as const;

const host = document.querySelector<HTMLElement>('.switch');
if (!host) throw new Error('missing .switch');
const manual = new URLSearchParams(location.search).has('capture');
const view = mountUnicatSwitch(host, {
  checked: false,
  label: 'Night mode',
  manual,
  onPhase: (t) => document.documentElement.style.setProperty('--page', css(mix(PAGE[0], PAGE[1], t))),
});
if (manual) {
  await view.ready;
  Object.assign(window, { unicat: { frame: view.step } });
}
