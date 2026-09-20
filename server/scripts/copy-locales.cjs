// Copies the i18n catalogues next to the compiled output (tsc does not emit JSON).
const fs = require('fs');
const path = require('path');
const src = path.join(__dirname, '..', 'src', 'config', 'locales');
const dest = path.join(__dirname, '..', 'dist', 'config', 'locales');
fs.mkdirSync(dest, { recursive: true });
fs.cpSync(src, dest, { recursive: true });
console.log(`locales copied to ${path.relative(process.cwd(), dest)}`);
