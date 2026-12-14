// Testlerde oyuncu davranışı: sırası gelince ilk geçerli hamleyi yapar (sunucunun gönderdiği görünümden)
import Core from '../../server/src/shared/core.js';

let rid = 1;
export function request(c, msg) {
  const id = rid++;
  c.send({ rid: id, ...msg });
  return c.next(['ack', 'err'], 8000, m => m.rid === id);
}

// Görünümdeki duruma göre bir sonraki eylemi seç
export function chooseAction(view, side) {
  if (view.drawn) {
    const card = view.hands[side].find(c => c.id === view.drawn);
    const o = card && Core.cardOptions(view, side, card)[0];
    return o ? { a: 'play', cardId: o.card.id, move: o.move ? { fr: o.move.fr, fc: o.move.fc, tr: o.move.tr, tc: o.move.tc } : null, color: o.card.kind === 'wild' ? 0 : undefined }
      : { a: 'pass' };
  }
  const o = Core.optionsFor(view, side)[0];
  if (!o) return { a: 'draw' };
  return { a: 'play', cardId: o.card.id, move: o.move ? { fr: o.move.fr, fc: o.move.fc, tr: o.move.tr, tc: o.move.tc } : null, color: o.card.kind === 'wild' ? 0 : undefined };
}

// İki istemciyi oyun bitene kadar oynat; her gelen durum mesajını `check(msg, side)` ile denetle
export async function playToEnd(clients, check, maxSteps = 600) {
  let last = [await clients[0].next('state'), await clients[1].next('state')];
  for (let step = 0; step < maxSteps; step++) {
    const view = last[0].p.view;
    if (view.over) return last;
    const side = view.turn;
    const res = await request(clients[side], chooseAction(last[side].p.view, side));
    if (res.t === 'err') throw new Error('beklenmeyen hata: ' + res.code);
    last = [await clients[0].next('state'), await clients[1].next('state')];
    check && (check(last[0], 0), check(last[1], 1));
  }
  throw new Error('oyun bitmedi');
}
