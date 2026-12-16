import fs from 'fs';
import path from 'path';
import { workflowDeclaring } from './workflows';

/** D3 P10 (audit SEC-10): image scan and SBOM in CI, attestations on the published images. */
const ci = fs.readFileSync(path.resolve(__dirname, '../../../.github/workflows/ci.yml'), 'utf8');

describe('CI supply-chain steps (P10)', () => {
  it('loads the three images locally and scans each with a digest-pinned Trivy that fails on a fixable critical vulnerability', () => {
    for (const tag of ['clinic-api:ci', 'clinic-web:ci', 'clinic-backup:ci']) expect(ci).toMatch(new RegExp(`load: true\\n\\s+tags: ${tag}`));
    expect(ci).toMatch(/aquasec\/trivy@sha256:[0-9a-f]{64} image --no-progress --exit-code 1 --severity CRITICAL --ignore-unfixed/);
  });

  it('writes a CycloneDX SBOM per image and keeps them as an artifact', () => {
    expect(ci).toContain('--format cyclonedx');
    expect(ci).toMatch(/name: sbom\n\s+path: sbom/);
  });

  it('attaches an SBOM and provenance attestation to every published image', () => {
    const publish = workflowDeclaring('publish').text;
    expect(publish.match(/sbom: true\n\s+provenance: mode=max/g)).toHaveLength(3);
  });

  it('every action is pinned by commit sha', () => {
    const uses = [...ci.matchAll(/^\s*- uses: (\S+)/gm)].map((m) => m[1]);
    expect(uses.length).toBeGreaterThan(5);
    for (const u of uses) expect(u).toMatch(/@[0-9a-f]{40}$/);
  });
});
