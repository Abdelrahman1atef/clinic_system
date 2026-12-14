import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as dentalApi from '../../../api/dental';
import { TeethNotOnChartError, addToChart, chartActionOf } from '../../../components/encounters/findings/addToChart';

vi.mock('../../../api/dental');

const ctx = { patientId: 'p1', patientDateOfBirth: '1990-05-01', encounterId: 'e1' };
const teeth = [{ id: 't3', tooth_number: 3 }, { id: 't14', tooth_number: 14 }] as unknown as dentalApi.Tooth[];
const condition = (over = {}) => ({ tooth_numbers: [3, 14], severity: null, catalog_item: { dental_condition: 'caries' as const, tooth_status: null }, ...over });

describe('chartActionOf', () => {
  it('maps a condition, a status, and nothing', () => {
    expect(chartActionOf({ catalog_item: { dental_condition: 'caries', tooth_status: null } })).toEqual({ kind: 'condition', condition: 'caries' });
    expect(chartActionOf({ catalog_item: { dental_condition: null, tooth_status: 'missing' } })).toEqual({ kind: 'status', status: 'missing' });
    expect(chartActionOf({ catalog_item: { dental_condition: null, tooth_status: null } })).toBeNull();
    expect(chartActionOf({ catalog_item: null })).toBeNull();
  });
});

describe('addToChart (017 research R9)', () => {
  beforeEach(() => {
    vi.mocked(dentalApi.getChart).mockReset().mockResolvedValue({ id: 'ch1', chart_type: 'adult' } as dentalApi.DentalChart);
    vi.mocked(dentalApi.initChart).mockReset().mockResolvedValue({ id: 'ch-new', chart_type: 'adult' } as dentalApi.DentalChart);
    vi.mocked(dentalApi.listTeeth).mockReset().mockResolvedValue(teeth);
    vi.mocked(dentalApi.addConditionsBulk).mockReset().mockResolvedValue([]);
    vi.mocked(dentalApi.setStatusBulk).mockReset().mockResolvedValue({ updated: [], unchanged: 0 });
  });

  it('adds a condition to every tooth, linked to the visit, with the finding severity', async () => {
    await addToChart(condition({ severity: 'severe' }), ctx);
    expect(dentalApi.addConditionsBulk).toHaveBeenCalledWith('ch1', { tooth_ids: ['t3', 't14'], condition: 'caries', severity: 'severe', encounter_id: 'e1' });
    expect(dentalApi.initChart).not.toHaveBeenCalled();
  });

  it('uses moderate severity when the finding has none', async () => {
    await addToChart(condition(), ctx);
    expect(dentalApi.addConditionsBulk).toHaveBeenCalledWith('ch1', expect.objectContaining({ severity: 'moderate' }));
  });

  it('sets a status for a status mapping', async () => {
    await addToChart(condition({ catalog_item: { dental_condition: null, tooth_status: 'missing' } }), ctx);
    expect(dentalApi.setStatusBulk).toHaveBeenCalledWith('ch1', ['t3', 't14'], 'missing', 'e1');
    expect(dentalApi.addConditionsBulk).not.toHaveBeenCalled();
  });

  it('creates the chart by the patient age when there is none, then adds', async () => {
    vi.mocked(dentalApi.getChart).mockResolvedValue(null);
    await addToChart(condition(), ctx);
    expect(dentalApi.initChart).toHaveBeenCalledWith('p1', { chart_type: 'adult', encounter_id: 'e1' });
    expect(dentalApi.listTeeth).toHaveBeenCalledWith('ch-new');
    expect(dentalApi.addConditionsBulk).toHaveBeenCalledWith('ch-new', expect.objectContaining({ tooth_ids: ['t3', 't14'] }));
  });

  it('creates a child chart for a young patient', async () => {
    vi.mocked(dentalApi.getChart).mockResolvedValue(null);
    await addToChart(condition(), { ...ctx, patientDateOfBirth: new Date().toISOString().slice(0, 10) });
    expect(dentalApi.initChart).toHaveBeenCalledWith('p1', { chart_type: 'child', encounter_id: 'e1' });
  });

  it('sends nothing and names the missing teeth when the chart lacks some', async () => {
    vi.mocked(dentalApi.listTeeth).mockResolvedValue([teeth[0]]);
    await expect(addToChart(condition(), ctx)).rejects.toMatchObject({ name: 'TeethNotOnChartError', missing: [14] });
    await expect(addToChart(condition(), ctx)).rejects.toBeInstanceOf(TeethNotOnChartError);
    expect(dentalApi.addConditionsBulk).not.toHaveBeenCalled();
    expect(dentalApi.setStatusBulk).not.toHaveBeenCalled();
  });

  it('skips teeth that already have the condition active and adds only the others', async () => {
    vi.mocked(dentalApi.listTeeth).mockResolvedValue([
      { id: 't3', tooth_number: 3, conditions: [{ condition: 'caries', status: 'active' }] },
      { id: 't14', tooth_number: 14, conditions: [{ condition: 'caries', status: 'treated' }] },
    ] as unknown as dentalApi.Tooth[]);
    const result = await addToChart(condition(), ctx);
    expect(dentalApi.addConditionsBulk).toHaveBeenCalledWith('ch1', expect.objectContaining({ tooth_ids: ['t14'] }));
    expect(result).toEqual({ added: 1, skipped: 1 });
  });

  it('sends nothing when every tooth already has the condition', async () => {
    vi.mocked(dentalApi.listTeeth).mockResolvedValue(
      teeth.map((tooth) => ({ ...tooth, conditions: [{ condition: 'caries', status: 'active' }] })) as unknown as dentalApi.Tooth[],
    );
    expect(await addToChart(condition(), ctx)).toEqual({ added: 0, skipped: 2 });
    expect(dentalApi.addConditionsBulk).not.toHaveBeenCalled();
  });

  it('does nothing without a mapping or without teeth', async () => {
    await addToChart(condition({ catalog_item: null }), ctx);
    await addToChart(condition({ tooth_numbers: [] }), ctx);
    expect(dentalApi.getChart).not.toHaveBeenCalled();
  });
});
