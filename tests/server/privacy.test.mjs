import { test } from 'node:test';
import assert from 'node:assert/strict';
import Core from '../../server/src/shared/core.js';

// Rakibin kart numarası kartın ne olduğunu ele vermemeli:
// bir destedeki en küçük numaralı kart her oyunda başka bir kart olmalı.
test('kart numaraları kartın türünü ele vermez', () => {
  const kinds = new Set();
  for (let g = 0; g < 30; g++) {
    const S = Core.newGame('0');
    const all = [...S.deck, ...S.hands[0], ...S.hands[1], ...(S.discard || [])];
    const first = all.reduce((a, c) => (c.id < a.id ? c : a));
    kinds.add(`${first.kind}:${first.color}:${first.piece || ''}`);
  }
  assert.ok(kinds.size > 3, 'en küçük numaralı kart hep aynı tür: ' + [...kinds].join(','));
});
