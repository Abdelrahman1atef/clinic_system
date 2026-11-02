import { s3Credentials } from '../../src/shared/storage';

/** D3 P8: static S3 keys only when both are set; otherwise the SDK's default credential chain (an instance or workload identity). */
describe('s3Credentials', () => {
  it('uses the configured pair', () => {
    expect(s3Credentials({ S3_ACCESS_KEY_ID: 'id', S3_SECRET_ACCESS_KEY: 'secret' })).toEqual({ accessKeyId: 'id', secretAccessKey: 'secret' });
  });

  it.each([{}, { S3_ACCESS_KEY_ID: '', S3_SECRET_ACCESS_KEY: '' }, { S3_ACCESS_KEY_ID: 'id' }, { S3_SECRET_ACCESS_KEY: 'secret' }])(
    'leaves the SDK on its default credential chain when the pair is not complete (%j)',
    (keys) => {
      expect(s3Credentials(keys)).toBeUndefined();
    }
  );
});
