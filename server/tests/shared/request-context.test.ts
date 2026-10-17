import { currentContext, currentOrganizationId, runAsOrganization, runWithContext, setContextActor } from '../../src/shared/request-context';

describe('runAsOrganization (028 T015)', () => {
  it('has no organisation outside any context', () => {
    expect(currentOrganizationId()).toBeUndefined();
  });

  it('starts a new context with a request reference', async () => {
    const seen = await runAsOrganization('org-a', async () => {
      await Promise.resolve();
      return { org: currentOrganizationId(), ref: currentContext()?.requestId };
    });
    expect(seen.org).toBe('org-a');
    expect(seen.ref).toMatch(/^[0-9A-Z]{8}$/);
    expect(currentOrganizationId()).toBeUndefined();
  });

  it('overrides inside a request context and keeps its reference and user, without changing the outer one', async () => {
    await runWithContext({ requestId: 'REQ00001', organizationId: 'org-a', userId: 'user-1' }, async () => {
      const inner = await runAsOrganization('org-b', () => ({ ...currentContext() }));
      expect(inner).toEqual({ requestId: 'REQ00001', userId: 'user-1', organizationId: 'org-b' });
      expect(currentOrganizationId()).toBe('org-a');
    });
  });

  it('runs a lazily evaluated query (a thenable) inside the scope', async () => {
    const lazy = { then: (resolve: (value: string | undefined) => void) => resolve(currentOrganizationId()) } as PromiseLike<string | undefined>;
    expect(await runAsOrganization('org-lazy', () => lazy)).toBe('org-lazy');
  });

  it('does not leak an actor set inside the nested context into the outer one', async () => {
    await runWithContext({ requestId: 'REQ00002' }, async () => {
      await runAsOrganization('org-c', () => setContextActor(undefined, 'user-2'));
      expect(currentContext()?.userId).toBeUndefined();
    });
  });

  it('keeps concurrent units of work apart', async () => {
    const run = (org: string, delay: number) =>
      runAsOrganization(org, async () => {
        await new Promise((resolve) => setTimeout(resolve, delay));
        return currentOrganizationId();
      });
    expect(await Promise.all([run('org-x', 20), run('org-y', 5)])).toEqual(['org-x', 'org-y']);
  });
});
