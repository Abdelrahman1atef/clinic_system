import { ENTITY_TYPES, findResource } from '../../src/modules/audit/audit.registry';

/** 023 research R14 (contracts/endpoints.md *Audit*): what the audit middleware records and what services record themselves. */
describe('audit registry — communication (023 T012)', () => {
  it('records template writes generically, with a before-snapshot of the template', () => {
    expect(findResource('message-templates')).toEqual({ route: 'message-templates', entityType: 'message_template', model: 'messageTemplate', sensitiveRead: false });
  });

  it('leaves PUT /patients/:id/consent to the consent service', () => {
    expect(findResource('patients')?.selfAudited).toContain('consent');
  });

  it('lets the audit log filter by every communication entity type, each once', () => {
    expect(ENTITY_TYPES).toEqual(expect.arrayContaining(['message_template', 'message', 'communication_settings', 'marketing_consent', 'notification']));
    expect(new Set(ENTITY_TYPES).size).toBe(ENTITY_TYPES.length);
  });

  it('does not audit messages, notifications or settings through the middleware (their services record them)', () => {
    for (const route of ['messages', 'notifications', 'communication-settings', 'webhooks']) expect(findResource(route)).toBeUndefined();
  });
});
