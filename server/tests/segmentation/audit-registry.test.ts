import { resolveRoute } from '../../src/modules/audit/audit.constants';
import { ENTITY_TYPES, findResource } from '../../src/modules/audit/audit.registry';

const ID = '00000000-0000-4000-8000-000000000024';

/** 024 T011 (research R5, R13, R18; contracts/endpoints.md *Audit*): what the middleware records for segments and campaigns. */
describe('audit registry — segmentation', () => {
  it('registers saved segments (soft delete; preview unaudited; export and campaign creation recorded by their services)', () => {
    expect(findResource('segments')).toEqual({
      route: 'segments',
      entityType: 'segment',
      model: 'savedSegment',
      sensitiveRead: false,
      softDelete: true,
      unaudited: ['preview'],
      selfAudited: ['export', 'send-message'],
    });
    expect(findResource('campaigns')).toEqual({ route: 'campaigns', entityType: 'campaign', model: 'campaign', sensitiveRead: false });
  });

  it('records segment writes generically: create, update with a before-snapshot, delete with a before-snapshot', () => {
    expect(resolveRoute('POST', '/api/v1/segments')).toMatchObject({ action: 'create', entityType: 'segment', needsBefore: false });
    expect(resolveRoute('PUT', `/api/v1/segments/${ID}`)).toMatchObject({ action: 'update', entityType: 'segment', id: ID, needsBefore: true });
    expect(resolveRoute('DELETE', `/api/v1/segments/${ID}`)).toMatchObject({ action: 'delete', entityType: 'segment', id: ID, needsBefore: true });
  });

  it('records no read, preview, known values, export or campaign creation through the middleware', () => {
    expect(resolveRoute('POST', '/api/v1/segments/preview')).toBeNull();
    expect(resolveRoute('GET', '/api/v1/segments/options')).toBeNull();
    expect(resolveRoute('GET', '/api/v1/segments')).toBeNull();
    expect(resolveRoute('GET', `/api/v1/segments/${ID}`)).toBeNull();
    expect(resolveRoute('POST', `/api/v1/segments/${ID}/export`)).toBeNull();
    expect(resolveRoute('POST', `/api/v1/segments/${ID}/send-message`)).toBeNull();
    expect(resolveRoute('POST', `/api/v1/segments/${ID}/send-message/preview`)).toBeNull();
  });

  it('records a campaign cancel as an update with a before-snapshot, and no campaign read', () => {
    expect(resolveRoute('POST', `/api/v1/campaigns/${ID}/cancel`)).toMatchObject({ action: 'update', entityType: 'campaign', id: ID, needsBefore: true });
    expect(resolveRoute('GET', '/api/v1/campaigns')).toBeNull();
    expect(resolveRoute('GET', `/api/v1/campaigns/${ID}`)).toBeNull();
    expect(resolveRoute('GET', `/api/v1/campaigns/${ID}/recipients`)).toBeNull();
  });

  it('lets the audit log filter by segment and campaign, each once', () => {
    expect(ENTITY_TYPES).toEqual(expect.arrayContaining(['segment', 'campaign']));
    expect(new Set(ENTITY_TYPES).size).toBe(ENTITY_TYPES.length);
  });
});
