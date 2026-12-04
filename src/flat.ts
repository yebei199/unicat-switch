import type { Ball, Renderer } from './glass.ts';

/**
 * 没有 WebGL 时（被禁用、驱动不给、上下文丢了）的退路：2D 画布铺同一帧场景，球是一块放大的圆镜加一圈高光，
 * 没有球面折射与色散，开关照样能用、看得出日夜。
 */
export class Flat implements Renderer {
  private readonly ctx: CanvasRenderingContext2D;
  private readonly frame: OffscreenCanvasRenderingContext2D;

  constructor(readonly canvas: HTMLCanvasElement) {
    const ctx = canvas.getContext('2d');
    const frame = new OffscreenCanvas(1, 1).getContext('2d');
    if (!ctx || !frame) throw new Error('2d context unavailable');
    this.ctx = ctx;
    this.frame = frame;
  }

  draw(scene: ImageData, ball: Ball, night: number): void {
    const { ctx, frame, canvas } = this;
    const { width: w, height: h } = canvas;
    const src = frame.canvas;
    if (src.width !== scene.width || src.height !== scene.height) {
      src.width = scene.width;
      src.height = scene.height;
    }
    frame.putImageData(scene, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.imageSmoothingEnabled = w < scene.width;
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(0, 0, w, h, h / 2);
    ctx.clip();
    ctx.drawImage(src, 0, 0, w, h);
    ctx.beginPath();
    ctx.ellipse(ball.x, ball.y, ball.rx, ball.ry, 0, 0, Math.PI * 2);
    ctx.save();
    ctx.clip();
    // 以球心为不动点放大 1.4 倍：p → c + k(p − c)。
    const k = 1.4;
    ctx.drawImage(src, ball.x * (1 - k), ball.y * (1 - k), w * k, h * k);
    ctx.fillStyle = `rgb(245 250 255 / ${0.22 - 0.12 * night})`;
    ctx.fill();
    ctx.restore();
    ctx.lineWidth = Math.max(1, ball.rx * 0.08);
    ctx.strokeStyle = `rgb(255 255 255 / ${0.55 - 0.3 * night})`;
    ctx.stroke();
    ctx.restore();
  }
}
