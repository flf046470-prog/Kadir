import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { loadScan } from './scan.js';

describe('photographs kept squeezed (scan.ts)', () => {
  // The loader and the transcoder it starts speak to each other, and only the pair is tested upstream.
  it('serves the transcoder that came with the three.js this is built with', () => {
    for (const file of ['basis_transcoder.js', 'basis_transcoder.wasm']) {
      const ours = readFileSync(new URL(`../../public/basis/${file}`, import.meta.url));
      const theirs = readFileSync(new URL(`../../../../node_modules/three/examples/jsm/libs/basis/${file}`, import.meta.url));
      expect(ours.equals(theirs), file).toBe(true);
    }
  });

  it('answers nothing, rather than failing, where there is nothing to decode with', async () => {
    expect(await loadScan('/textures/none.ktx2', 'color')).toBeNull();
  });
});
