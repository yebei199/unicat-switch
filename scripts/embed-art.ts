// art/*.png → src/art.ts：素材以 base64 写进模块，打进别的项目时不依赖打包器处理图片、也不必另放文件
// （浏览器扩展的内容脚本里，打包出的图片地址会按站点的源去取，取不到）。改了 art/*.png 后重跑（bun run art 会顺带跑）。
import { readFile, writeFile } from 'node:fs/promises';

const NAMES = { SCENE: 'scene', CAT_SIT: 'cat-sit', CAT_WALK: 'cat-walk' } as const;

export async function artModule(): Promise<string> {
  const lines = await Promise.all(
    Object.entries(NAMES).map(async ([name, file]) => {
      const bytes = await readFile(`art/${file}.png`);
      return `export const ${name} =\n  '${bytes.toString('base64')}';`;
    }),
  );
  return [
    '// 生成的文件（scripts/embed-art.ts）：art/*.png 的 base64，别手改。',
    '// Unicat Switch art (c) 2026 yebei199, AGPL-3.0-only with NOTICE terms.',
    ...lines,
    '',
  ].join('\n');
}

if (import.meta.main) await writeFile('src/art.ts', await artModule());
