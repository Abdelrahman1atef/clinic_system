// The Windows window proof is a desktop and certificate-store fixture, not a host installer.
import fs from 'node:fs';
import builder from 'electron-builder';

const { build: product } = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const { build, Platform, Arch } = builder;
// Its own output directory, so the fixture never writes into the tree a product build owns. It shared `dist` until a run failed with
// `EBUSY: resource busy or locked, copyfile ... dist\win-unpacked\resources\trust-root.ps1` - a fixture that packages over the product's unpacked
// build is one lock away from a red lane that says nothing about either of them.
const OUTPUT = 'dist-window-proof';
const fixture = () =>
  build({
    targets: Platform.WINDOWS.createTarget(['nsis'], Arch.x64),
    config: {
      ...product,
      directories: { ...(product.directories ?? {}), output: OUTPUT },
      artifactName: 'KelanCare-Window-Proof.exe',
      extraResources: product.extraResources.filter(({ from }) => from === 'installer/generated/trust-root.ps1'),
      nsis: { ...product.nsis, include: 'windows/window-proof.nsh' },
    },
  });
try {
  await fixture();
} catch (error) {
  // A Windows runner's scanner can hold a file it has just written, which failed this lane once on a commit that had passed. One retry, only for that
  // error and only after clearing the half-written tree - not a general retry, which would turn a real packaging failure into a slow one.
  if (!/EBUSY/.test(String(error && error.message))) throw error;
  fs.rmSync(new URL(`../${OUTPUT}`, import.meta.url), { recursive: true, force: true });
  await fixture();
}
