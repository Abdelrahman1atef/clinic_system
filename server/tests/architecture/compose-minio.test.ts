import fs from 'fs';
import path from 'path';

/** Finish plan D1 (audit OPS-08, C7-22): the bundled MinIO has no published default password and answers on this host only. */
describe('the local-s3 MinIO service', () => {
  const compose = fs.readFileSync(path.resolve(__dirname, '../../../deploy/compose.yaml'), 'utf8');
  const minio = compose.slice(compose.indexOf('\n  minio:'), compose.indexOf('\nvolumes:'));

  it('has no default root password', () => {
    expect(minio).toContain('MINIO_ROOT_PASSWORD: ${MINIO_ROOT_PASSWORD:-}');
    expect(compose).not.toContain('clinic-minio-password');
  });

  it('binds the S3 API and the console to 127.0.0.1', () => {
    expect(minio).toContain("'127.0.0.1:9000:9000'");
    expect(minio).toContain("'127.0.0.1:9001:9001'");
    expect(minio).not.toMatch(/-\s*'(?!127\.0\.0\.1)\d+:\d+'/);
  });
});
