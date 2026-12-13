// Oyun kimlikleri ve gizli anahtarlar
export const ROOM_LETTERS = 'ABCDEFGHJKLMNPRSTUVYZ';
export const TC_ALLOWED = new Set(['0', '60+2', '180+2', '300+0', '300+3', '600+0', '600+5', '900+10']);

const hex = n => Array.from(crypto.getRandomValues(new Uint8Array(n)), b => b.toString(16).padStart(2, '0')).join('');
export const newToken = () => hex(20);                 // 40 onaltılık karakter
export const newQuickId = () => 'Q' + hex(5);           // Q + 10 onaltılık karakter
export function newRoomCode() {
  const r = crypto.getRandomValues(new Uint8Array(4));
  return Array.from(r, x => ROOM_LETTERS[x % ROOM_LETTERS.length]).join('');
}
export const isRoomId = id => typeof id === 'string' && /^[ABCDEFGHJKLMNPRSTUVYZ]{4}$/.test(id);
export const isQuickId = id => typeof id === 'string' && /^Q[0-9a-f]{10}$/.test(id);
export const normTC = tc => (TC_ALLOWED.has(String(tc)) ? String(tc) : '0');
