const path = require('node:path');
const sharp = require('sharp');

const source = path.join(__dirname, 'subscription-account-plans-egypt.svg');
const target = path.join(__dirname, 'subscription-plans-egypt-high-resolution.png');

sharp(source, { density: 300 })
  .resize({ width: 7200 })
  .flatten({ background: '#F5F8FC' })
  .withMetadata({ density: 300 })
  .png({ compressionLevel: 9 })
  .toFile(target)
  .catch((error) => {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  });
