'use strict';

const { copyFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');

const root = join(__dirname, '..');
const output = join(root, 'public-build');
const files = ['index.html', 'invitacion.html', 'invitacion.jpg', 'marca.svg', 'styles.css', 'coleccion.css', 'hero-diciembre.jpg', 'store.js', 'confirmacion.html', 'confirmacion.js', 'admin-client.js'];
const canonical = 'https://raspaygana-demo-sistemas-1879s-projects.vercel.app';
const previewHostname = process.env.VERCEL_ENV === 'preview' && process.env.VERCEL_URL;
const origin = /^raspaygana-demo-[a-z0-9-]+\.vercel\.app$/.test(previewHostname || '')
  ? 'https://' + previewHostname
  : canonical;
mkdirSync(output, { recursive: true });
if (readdirSync(output).some(name => !files.includes(name))) throw Error('Unexpected file in public-build');
for (const name of files) {
  if (name.endsWith('.html')) {
    const html = readFileSync(join(root, name), 'utf8')
      .replaceAll(canonical, origin)
      .replaceAll(encodeURIComponent(canonical), encodeURIComponent(origin));
    writeFileSync(join(output, name), html);
    continue;
  }
  copyFileSync(join(root, name), join(output, name));
}
