import { logger } from '../../src/config/logger';
import {
  registerFindingSuggestionSource, registerToothReadingSource, runFindingSuggestionSources, runToothReadingSources,
  type FindingSuggestionContext, type ToothReadingContext,
} from '../../src/shared/clinical-hooks';

/** 021 research R12 / R15: the two read seams added to the clinical hooks. Pure — no database. */
describe('clinical hooks — 021 sources', () => {
  let error: jest.SpyInstance;
  beforeEach(() => {
    error = jest.spyOn(logger, 'error').mockImplementation(() => logger);
  });
  afterEach(() => error.mockRestore());

  describe('finding suggestions', () => {
    const ctx: FindingSuggestionContext = { organization_id: 'org-1', encounter: { id: 'enc-1', patient_id: 'pat-1', branch_id: 'br-1', status: 'in_progress' } };

    it('answers with nothing while no module has registered', async () => {
      expect(await runFindingSuggestionSources(ctx)).toEqual([]);
    });

    it('collects every source, hands each the encounter, and keeps one suggestion per rule and tooth', async () => {
      const dental = jest.fn(async () => [
        { rule_key: 'caries_dentin_pit', tooth_number: 14, code: 'K02.52' },
        { rule_key: 'pulp_necrosis', tooth_number: 30, code: 'K04.1' },
      ]);
      registerFindingSuggestionSource(dental);
      registerFindingSuggestionSource(async () => [
        { rule_key: 'caries_dentin_pit', tooth_number: 14, code: 'K02.52' },
        { rule_key: 'caries_dentin_pit', tooth_number: 15, code: 'K02.52' },
      ]);
      const found = await runFindingSuggestionSources(ctx);
      expect(dental).toHaveBeenCalledWith(ctx);
      expect(found).toEqual([
        { rule_key: 'caries_dentin_pit', tooth_number: 14, code: 'K02.52' },
        { rule_key: 'pulp_necrosis', tooth_number: 30, code: 'K04.1' },
        { rule_key: 'caries_dentin_pit', tooth_number: 15, code: 'K02.52' },
      ]);
    });

    it('never fails the read when a source throws', async () => {
      registerFindingSuggestionSource(async () => {
        throw new Error('boom');
      });
      const found = await runFindingSuggestionSources(ctx);
      expect(found).toHaveLength(3);
      expect(error).toHaveBeenCalledWith('clinical-hook:findingSuggestionSource failed', expect.objectContaining({ encounter_id: 'enc-1' }));
    });
  });

  describe('tooth readings', () => {
    const ctx: ToothReadingContext = { organization_id: 'org-1', patient_id: 'pat-1' };

    it('answers with nothing while no module has registered', async () => {
      expect(await runToothReadingSources(ctx)).toEqual([]);
    });

    it('collects the readings of every source with their origin', async () => {
      const at = new Date('2026-09-01T09:00:00.000Z');
      const perio = jest.fn(async () => [{ tooth_number: 3, mobility: 2, at, source: 'perio' as const, source_id: 'exam-1' }]);
      registerToothReadingSource(perio);
      registerToothReadingSource(async () => {
        throw new Error('boom');
      });
      const readings = await runToothReadingSources(ctx);
      expect(perio).toHaveBeenCalledWith(ctx);
      expect(readings).toEqual([{ tooth_number: 3, mobility: 2, at, source: 'perio', source_id: 'exam-1' }]);
      expect(error).toHaveBeenCalledWith('clinical-hook:toothReadingSource failed', expect.objectContaining({ patient_id: 'pat-1' }));
    });
  });
});
