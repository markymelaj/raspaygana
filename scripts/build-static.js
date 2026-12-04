'use strict';

const { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');

const root = join(__dirname, '..');
const output = join(root, 'public-build');
const files = ['index.html', 'invitacion.html', 'invitacion.jpg', 'marca.svg', 'styles.css', 'coleccion.css', 'hero-diciembre.jpg',
  'regalos.css', 'regalos-hero.jpg', 'personajes.jpg', 'entrega.js', 'store.js', 'confirmacion.html', 'confirmacion.js',
  'regalo.html', 'regalo.js', 'sacos.html', 'sacos.css', 'sacos.js', 'sacos-juego.js', 'sacos-entrega.css', 'sacos-hero.jpg', 'sacos-personajes.jpg', 'admin-client.js', 'operacion.js', 'referidos.js', 'acceso.js', 'resultados.html', 'resultados.js'];
const termsDir = join(root, 'bases');
const terms = existsSync(termsDir)
  ? readdirSync(termsDir, { withFileTypes: true }).filter(file => file.isFile() && /^[a-z0-9-]+\.html$/.test(file.name))
  : [];
const canonical = 'https://raspayganachile.vercel.app';
const previewHostname = process.env.VERCEL_ENV === 'preview' && process.env.VERCEL_URL;
const origin = /^raspaygana-demo-[a-z0-9-]+\.vercel\.app$/.test(previewHostname || '')
  ? 'https://' + previewHostname
  : canonical;
mkdirSync(output, { recursive: true });
if (readdirSync(output).some(name => !files.includes(name) && !(terms.length && name === 'bases'))) {
  throw Error('Unexpected file in public-build');
}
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
if (process.env.RYG_MP_FIRST_PURCHASE === '1' && !terms.length) throw Error('Approved campaign terms are required');
if (terms.length) {
  const publicTerms = join(output, 'bases');
  mkdirSync(publicTerms, { recursive: true });
  if (readdirSync(publicTerms).some(name => !terms.some(file => file.name === name))) throw Error('Unexpected terms file');
  for (const file of terms) copyFileSync(join(termsDir, file.name), join(publicTerms, file.name));
}
