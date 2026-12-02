'use strict';

const { copyFileSync, mkdirSync, readdirSync } = require('node:fs');
const { join } = require('node:path');

const root = join(__dirname, '..');
const output = join(root, 'public-build');
const files = ['index.html', 'invitacion.html', 'invitacion.png', 'marca.svg', 'styles.css', 'store.js', 'admin-client.js'];
mkdirSync(output, { recursive: true });
if (readdirSync(output).some(name => !files.includes(name))) throw Error('Unexpected file in public-build');
for (const name of files) {
  copyFileSync(join(root, name), join(output, name));
}
