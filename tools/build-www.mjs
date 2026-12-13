// Mobil uygulama için web dosyalarını www/ klasörüne kopyalar (Capacitor bu klasörü paketler).
// Sunucu kodu (server/), araçlar (tools/) ve geliştirme dosyaları uygulamaya girmez.
import { cpSync, rmSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const FILES = [
  'index.html', 'privacy.html', 'style.css',
  'i18n.js', 'analytics.js', 'online.js', 'sound.js', 'rules.js', 'core.js',
  'tutorial.js', 'puzzles.js', 'game.js',
  'config.json', 'manifest.webmanifest', 'manifest-tr.webmanifest',
];
rmSync('www', { recursive: true, force: true });
mkdirSync('www');
for (const f of FILES) cpSync(f, 'www/' + f);
cpSync('icons', 'www/icons', { recursive: true });

let out = readFileSync('www/index.html', 'utf8');
// --debug: dokunma olaylarını ekrana yazan geliştirme katmanı
if (process.argv.includes('--debug')) out = out.replace('</head>', readFileSync('tools/debug-overlay.html', 'utf8') + '</head>');
writeFileSync('www/index.html', out);
console.log('www/ hazır:', FILES.length, 'dosya + icons/');
