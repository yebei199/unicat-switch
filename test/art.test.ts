import { expect, test } from 'bun:test';
import { artModule } from '../scripts/embed-art.ts';

test('src/art.ts matches art/*.png', async () => {
  expect(await Bun.file('src/art.ts').text()).toBe(await artModule());
});
