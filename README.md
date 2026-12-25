![unicat-switch demo: click into night, drag back to dusk, release into day](docs/demo.gif)

[Try it live](https://yebei199.github.io/unicat-switch/) — click it, or grab the glass ball and drag it slowly.

# unicat-switch

A day/night toggle. The pill-shaped track holds a pixel-art yard, and the thumb is a glass ball that refracts the scene
behind it. Click (or drag) and the sun sets, the sky passes through dusk into night, the window lights up, and the
tuxedo cat walks from the tree back to the doorstep. Click again: morning comes and the cat walks back to the tree.

## Run

```sh
bun install      # dev dependencies only: types, biome, vitest, and playwright-core for recording the GIF
bun run dev      # dev server, http://localhost:3000 by default
bun run build    # static build into dist/
bun run check    # tsc + biome
bun run test     # src/art.ts is in sync with art/*.png
bun run record   # re-record docs/demo.gif (frame-stepped screenshots; needs Chrome and ffmpeg)
```

## Use it as a library

`src/lib.ts` mounts the switch into any element. It is plain TypeScript source with no runtime dependencies; depend on
the repository pinned to a commit (`bun add github:yebei199/unicat-switch#<sha>`) and let your bundler compile it.

```ts
import { mountUnicatSwitch } from 'unicat-switch';

const host = document.querySelector<HTMLElement>('#theme')!; // give it a width; height is about 0.45 of it
const view = mountUnicatSwitch(host, {
  checked: matchMedia('(prefers-color-scheme: dark)').matches, // true = night
  label: 'Dark theme', // aria-label
  onChange: (night) => applyTheme(night), // user click, drag, Space or Enter only
});
view.set(false); // the theme changed elsewhere: animates over, does not call onChange
view.set(true, true); // jump without animating
view.label('深色'); // the UI language changed
view.destroy();
```

| Option / member          | Meaning                                                                                                   |
| ------------------------ | --------------------------------------------------------------------------------------------------------- |
| `checked`                | Initial state, applied without animation (`true` = night)                                                 |
| `label`                  | Accessible name; the element is a `<button role="switch">` with `aria-checked`, so Space and Enter toggle |
| `onChange(checked)`      | Called once per user toggle, never for `set()`                                                            |
| `onPhase(t)`             | Every frame, the sky phase `t` (0 day → 1 night), e.g. to tint the page                                   |
| `manual`                 | Don't animate on its own; advance with `step(dt)` after `ready` (used to record the GIF)                  |
| `set(checked, instant?)` | Follow a change made elsewhere                                                                            |
| `label(text)`            | Change the accessible name                                                                                |
| `destroy()`              | Stop animating and remove listeners; the host element stays yours                                         |

- The switch renders into its own shadow root with its own `<style>`, nothing goes to `document.head`, so it also works
  inside another shadow tree (a browser extension's UI). The host is `display: inline-block` and defaults to 540 px
  wide; set its `width` and the bezel, padding and shadows scale with it (container query units). The focus ring color
  is `--unicat-focus` on the host (custom properties inherit into the shadow root). On touch screens
  (`pointer: coarse`) a switch shorter than 44 px gets a transparent hit area extended to 44 px tall.
- The art is embedded in `src/art.ts` as base64 PNGs (`bun run embed` regenerates it from `art/*.png`; `bun run test` checks
  they match) and decoded with `createImageBitmap`, so there are no asset URLs to serve and a page's CSP `img-src` does
  not apply.
- Without WebGL (disabled, no driver, or the context is lost) it falls back to a 2D canvas (`src/flat.ts`): the same
  scene with a magnifying lens for a ball, no refraction. It stays a working switch either way.
- It animates every frame only while something moves (the ball, the sky, the cat, a hovering pointer). At rest it
  redraws 4 times a second for the drifting clouds and twinkling stars, in idle time (`requestIdleCallback`) so it
  never competes with the page's own work, and not at all when off screen, in a hidden tab, or with
  `prefers-reduced-motion`.
- The license terms below apply: keep the attribution line in derived works.

## How it works

| Layer     | Files                            | What it does                                                                                                                                                                                                                                                                                                                   |
| --------- | -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Scene     | `src/scene.ts`, `src/sky.ts`     | Composites a 224×96 float canvas: sky gradient, sun, moon, stars, clouds, the relit foreground, lamplight, the cat                                                                                                                                                                                                             |
| Dither    | `src/dither.ts`                  | 4×4 Bayer ordered dithering, quantized in gamma space; the dotted sky bands and grainy glow come from here                                                                                                                                                                                                                     |
| Glass     | `src/glass.ts`                   | WebGL: nearest-neighbour upscale, pill mask and inner shadow, spherical refraction via `asin(r)` with chromatic split, fresnel and specular                                                                                                                                                                                    |
| Motion    | `src/switch.ts`, `src/spring.ts` | An underdamped spring drives the ball (it overshoots), a slower critically damped one drives the sky; velocity-based squash and stretch, the ball leans toward the cursor on hover and shrinks when pressed. Drag slowly and the sky follows the ball; on release a fast flick goes by direction, otherwise to the nearer side |
| Character | `src/cat.ts`                     | The cat walking between the tree and the doorstep                                                                                                                                                                                                                                                                              |

A single time parameter `t` (0 day → 0.5 dusk → 1 night) drives everything: sky, lighting, page background and the
bezel glow are all functions of it (`src/daylight.ts`).

## Art

`art/src/` holds the originals generated with Codex (`image_gen`) on a magenta key, with the cat drawn from our tuxedo-cat
design sheets. `bun run art` uses ImageMagick to key out the background, area-downscale, harden the alpha edge and reduce
the palette into `art/*.png`, then embeds them into `src/art.ts`. At 18 px tall the cat turns to mush, so contrast is boosted first and colors are mapped to
a fixed seven-color cat palette. Object coordinates (window, door, tree) in `src/layout.ts` were measured on the
processed `art/scene.png`; re-measure them after regenerating the scene.

With `prefers-reduced-motion`, the springs become critically damped and stop bouncing.

## Slint

`slint/` is the same switch as a Rust crate, `unicat-switch-slint`, for [Slint](https://slint.dev) apps. The scene,
dither and glass are ported file by file and computed on the CPU into a pixel buffer, so it runs on every Slint
renderer (software, FemtoVG, Skia) without shaders. Against the web version it differs by under 0.02/255 mean RGB in
the day, dusk and night states (`slint/compare/`).

```sh
cd slint
cargo run --example demo   # a window with the switch
cargo test                 # unit tests and a headless component test
```

The frame timer runs only while a spring is moving, so an idle switch costs no CPU. One consequence: unlike the web
version, the clouds and stars don't drift while it sits still. A frame at 270 px wide takes about 4 ms on one core at
2× scale. The crate embeds `../art`, so use it as a git or path dependency.

## License

AGPL-3.0-only, with additional terms under section 7 (see `LICENSE` and `NOTICE`). Covers both the code and the images in `art/`.

The additional terms require every derivative work to preserve the attribution `Based on Unicat Switch by yebei199 - https://github.com/yebei199/unicat-switch`, and to show it in its about or legal notice if it has a user interface. Modified versions must be marked as changed and must not be presented as the original Unicat Switch.

<sub>Inspired by [a demo video by @Lattice_Node](https://x.com/Lattice_Node/status/2119392949813555224); code and art are independent work.</sub>
