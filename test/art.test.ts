import { readFile } from 'node:fs/promises';
import { expect, test } from 'vitest';
import { artModule } from '../scripts/embed-art.ts';

test('src/art.ts matches art/*.png', async () => {
  expect(await readFile('src/art.ts', 'utf8')).toBe(await artModule());
});
