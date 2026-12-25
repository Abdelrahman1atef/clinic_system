// The Windows window proof is a desktop and certificate-store fixture, not a host installer.
import fs from 'node:fs';
import builder from 'electron-builder';

const { build: product } = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const { build, Platform, Arch } = builder;
await build({
  targets: Platform.WINDOWS.createTarget(['nsis'], Arch.x64),
  config: {
    ...product,
    artifactName: 'KelanCare-Window-Proof.exe',
    extraResources: product.extraResources.filter(({ from }) => from === 'installer/generated/trust-root.ps1'),
    nsis: { ...product.nsis, include: 'windows/window-proof.nsh' },
  },
});
