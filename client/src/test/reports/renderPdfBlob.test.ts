import { describe, expect, it, vi } from 'vitest';

/**
 * 062 FR-070: renderPdfBlob queues builds and starts each from freshly loaded fonts. The real renderer is replaced by a recorder, so the test sees the order and the
 * overlap of builds and the state of the font source at the start of each one.
 */
const state = vi.hoisted(() => ({
  active: 0,
  maxActive: 0,
  log: [] as string[],
  source: { data: 'parsed' as unknown, loadResultPromise: 'loading' as unknown },
  fail: new Set<string>(),
}));

vi.mock('@react-pdf/renderer', () => ({
  Font: {
    register: () => undefined,
    registerHyphenationCallback: () => undefined,
    // #650: renderPdfBlob parses the report faces before each build, so a report that measures a text reads the metrics the layout uses
    load: async () => undefined,
    get fontFamilies() {
      return { Cairo: { sources: [state.source] } };
    },
  },
  pdf: (doc: { id: string }) => ({
    toBlob: async () => {
      state.active += 1;
      state.maxActive = Math.max(state.maxActive, state.active);
      state.log.push(`start ${doc.id} data=${String(state.source.data)}`);
      state.source.data = `parsed-by-${doc.id}`;
      await new Promise((resolve) => setTimeout(resolve, 5));
      state.active -= 1;
      if (state.fail.has(doc.id)) throw new Error(`boom ${doc.id}`);
      return { id: doc.id };
    },
  }),
}));

const element = (id: string) => ({ id }) as never;

describe('renderPdfBlob (FR-070)', () => {
  it('runs overlapping builds one at a time, in order, each from freshly loaded fonts', async () => {
    const { renderPdfBlob } = await import('../../reports/pdf');
    state.log.length = 0;
    const blobs = await Promise.all([renderPdfBlob(element('a')), renderPdfBlob(element('b')), renderPdfBlob(element('c'))]);
    expect(blobs.map((b) => (b as unknown as { id: string }).id)).toEqual(['a', 'b', 'c']);
    expect(state.maxActive).toBe(1);
    expect(state.log).toEqual(['start a data=null', 'start b data=null', 'start c data=null']);
  });

  it('a failed build rejects its own caller only and the queue goes on', async () => {
    const { renderPdfBlob } = await import('../../reports/pdf');
    state.fail.add('bad');
    const first = renderPdfBlob(element('bad'));
    const second = renderPdfBlob(element('after'));
    await expect(first).rejects.toThrow('boom bad');
    expect(((await second) as unknown as { id: string }).id).toBe('after');
    state.fail.clear();
  });
});
