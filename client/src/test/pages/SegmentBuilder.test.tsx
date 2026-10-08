import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, useLocation } from 'react-router-dom';
import SegmentBuilder from '../../pages/SegmentBuilder';
import * as segmentsApi from '../../api/segments';
import { renderPage } from '../render';
import { switchLanguage, t } from '../setup';
import { makeApiError } from '../mocks/api';
import { OPTIONS, PREVIEW, detail, marketer, segment, segmentReader } from '../components/segments/fixtures';
import * as campaignsApi from '../../api/campaigns';
import * as templatesApi from '../../api/message-templates';
import { MARKETING_TEMPLATES, fakePlan } from '../components/campaigns/fixtures';

vi.mock('../../api/segments', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/segments')>();
  return {
    ...actual,
    preview: vi.fn(),
    options: vi.fn(),
    get: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    remove: vi.fn(),
    exportCsv: vi.fn(),
  };
});

// 024 US4: the campaign dialog opened from a saved segment.
vi.mock('../../api/campaigns', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/campaigns')>();
  return { ...actual, preview: vi.fn(), create: vi.fn() };
});
vi.mock('../../api/message-templates');

const Where = () => {
  const location = useLocation();
  return <p data-testid="where">{location.pathname}</p>;
};

const renderBuilder = (route = '/marketing/segments/new', user: typeof marketer = marketer) =>
  renderPage(<><SegmentBuilder key={route} /><Where /></>, {
    route,
    path: route === '/marketing/segments/new' ? '/marketing/segments/new' : '/marketing/segments/:id',
    user,
    extraRoutes: (
      <>
        <Route path="/marketing/segments" element={<Where />} />
        {route === '/marketing/segments/new' && <Route path="/marketing/segments/:id" element={<><SegmentBuilder /><Where /></>} />}
      </>
    ),
  });

const previewCalls = () => vi.mocked(segmentsApi.preview).mock.calls.length;
/** A stat card by its label (the first element with it — the patients table may share the word). */
const statValue = (label: string) => within(screen.getAllByText(label)[0].parentElement!);

/** 024 T017 / T020 (contracts/ui.md *SegmentBuilder*): the builder — presets, conditions, live preview, save, saved view. */
describe('<SegmentBuilder>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(segmentsApi.preview).mockReset().mockResolvedValue(PREVIEW);
    vi.mocked(segmentsApi.options).mockReset().mockResolvedValue(OPTIONS);
    vi.mocked(segmentsApi.get).mockReset().mockResolvedValue(detail());
    vi.mocked(segmentsApi.create).mockReset().mockResolvedValue(segment({ id: 'seg-new' }));
    vi.mocked(segmentsApi.update).mockReset().mockResolvedValue(segment());
    vi.mocked(segmentsApi.remove).mockReset().mockResolvedValue({ id: 'seg-1', deleted_at: '2026-10-08T10:00:00.000Z' });
    vi.mocked(templatesApi.list).mockReset().mockResolvedValue(MARKETING_TEMPLATES);
    vi.mocked(campaignsApi.preview).mockReset().mockImplementation(fakePlan());
  });

  describe('a new segment (US1)', () => {
    it('previews every active patient, then a preset fills the conditions and the count follows', async () => {
      renderBuilder();
      expect(screen.getByRole('heading', { name: t('segments.builder.new_title') })).toBeInTheDocument();
      await waitFor(() => expect(segmentsApi.preview).toHaveBeenCalledWith({ logic: 'AND', conditions: [] }));
      expect(await screen.findByText('342')).toBeInTheDocument();

      await userEvent.click(screen.getByRole('button', { name: t('segments.presets.recall_due') }));
      expect(screen.getAllByTestId(/^condition-\d+$/)).toHaveLength(2);
      expect(screen.getByRole('textbox', { name: t('segments.name') })).toHaveValue(t('segments.presets.recall_due'));
      await waitFor(() =>
        expect(segmentsApi.preview).toHaveBeenLastCalledWith({
          logic: 'AND',
          conditions: [
            { field: 'last_visit_date', operator: 'more_than_days_ago', value: 180 },
            { field: 'has_upcoming_appointment', operator: 'eq', value: false },
          ],
        })
      );
      expect(statValue(t('segments.preview.whatsapp')).getByText('98')).toBeInTheDocument();
      expect(screen.getByTestId('segment-patient-P-00001')).toBeInTheDocument();
    });

    it('sends no preview while a row is invalid, and shows the row’s reason', async () => {
      renderBuilder();
      await waitFor(() => expect(previewCalls()).toBe(1));
      await userEvent.click(screen.getByRole('button', { name: t('segments.add_condition') }));
      await waitFor(() => expect(previewCalls()).toBe(2));
      // A city with no value yet: invalid.
      await userEvent.selectOptions(screen.getByRole('combobox', { name: t('segments.field') }), 'city');
      expect(within(screen.getByTestId('condition-0')).getByRole('alert')).toHaveTextContent(t('segments.errors.invalid_value'));
      expect(screen.getByText(t('segments.builder.invalid_rows'))).toBeInTheDocument();
      await new Promise((r) => setTimeout(r, 600));
      expect(previewCalls()).toBe(2);
      expect(screen.getByRole('button', { name: t('segments.builder.save') })).toBeDisabled();
    });

    it('switches between all and any conditions', async () => {
      renderBuilder();
      await userEvent.click(screen.getByRole('button', { name: t('segments.presets.recall_due') }));
      await userEvent.click(screen.getByRole('radio', { name: t('segments.match_any') }));
      await waitFor(() => expect(segmentsApi.preview).toHaveBeenLastCalledWith(expect.objectContaining({ logic: 'OR' })));
    });

    it('saves it (preset → Save) and opens the saved segment', async () => {
      renderBuilder();
      await userEvent.click(screen.getByRole('button', { name: t('segments.presets.owes_money') }));
      await userEvent.click(screen.getByRole('button', { name: t('segments.builder.save') }));
      await waitFor(() =>
        expect(segmentsApi.create).toHaveBeenCalledWith({
          name: t('segments.presets.owes_money'),
          description: null,
          filters: { logic: 'AND', conditions: [{ field: 'outstanding_balance', operator: 'gt', value: 0 }] },
        })
      );
      await waitFor(() => expect(screen.getAllByTestId('where').at(-1)).toHaveTextContent('/marketing/segments/seg-new'));
      expect(await screen.findByText(t('segments.builder.saved'))).toBeInTheDocument();
      await waitFor(() => expect(segmentsApi.get).toHaveBeenCalledWith('seg-new', { skip: 0, take: 25 }));
    });

    it('shows a name already used under the name box', async () => {
      vi.mocked(segmentsApi.create).mockRejectedValue(makeApiError(409, 'A segment with this name already exists', { name: 'A segment with this name already exists' }));
      renderBuilder();
      await userEvent.type(screen.getByRole('textbox', { name: t('segments.name') }), 'Recall due');
      await userEvent.click(screen.getByRole('button', { name: t('segments.presets.recall_due') }));
      await userEvent.click(screen.getByRole('button', { name: t('segments.builder.save') }));
      const name = screen.getByRole('textbox', { name: t('segments.name') });
      await waitFor(() => expect(name).toHaveAttribute('aria-invalid', 'true'));
      expect(screen.getAllByText('A segment with this name already exists').length).toBeGreaterThanOrEqual(1);
      expect(screen.getAllByTestId('where').at(-1)).toHaveTextContent('/marketing/segments/new');
    });

    it('is written in Arabic', async () => {
      await switchLanguage('ar');
      renderBuilder();
      expect(screen.getByRole('heading', { name: 'شريحة جديدة' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: t('segments.presets.recall_due') })).toHaveTextContent('حان موعد الاستدعاء');
      await userEvent.click(screen.getByRole('button', { name: t('segments.presets.recall_due') }));
      expect(screen.getAllByTestId(/^condition-\d+$/)).toHaveLength(2);
    });
  });

  describe('a saved segment (US2)', () => {
    it('opens it evaluated now: its conditions, the counts and its patients page by page — without a separate preview', async () => {
      vi.mocked(segmentsApi.get).mockResolvedValue(detail({ patients: { ...detail().patients, total: 30 } }));
      renderBuilder('/marketing/segments/seg-1');
      expect(await screen.findByRole('heading', { name: 'Recall due — 6 months' })).toBeInTheDocument();
      expect(segmentsApi.get).toHaveBeenCalledWith('seg-1', { skip: 0, take: 25 });
      expect(screen.getAllByTestId(/^condition-\d+$/)).toHaveLength(2);
      expect(within(screen.getByTestId('segment-patients')).getByTestId('segment-patient-P-00001')).toBeInTheDocument();
      expect(statValue(t('segments.preview.patients')).getByText('30')).toBeInTheDocument();
      await userEvent.click(screen.getByRole('button', { name: '2' }));
      await waitFor(() => expect(segmentsApi.get).toHaveBeenLastCalledWith('seg-1', { skip: 25, take: 25 }));
      await new Promise((r) => setTimeout(r, 500));
      expect(segmentsApi.preview).not.toHaveBeenCalled();
      expect(screen.getByRole('button', { name: t('segments.builder.save') })).toBeDisabled();
      expect(screen.getByRole('button', { name: t('segments.export.button') })).toBeInTheDocument();
    });

    it('saves an edit (name and conditions) and previews the edited conditions before that', async () => {
      renderBuilder('/marketing/segments/seg-1');
      const name = await screen.findByRole('textbox', { name: t('segments.name') });
      await userEvent.clear(name);
      await userEvent.type(name, 'Recall due');
      await userEvent.click(screen.getAllByRole('radio', { name: t('segments.values.yes') })[0]);
      await waitFor(() => expect(segmentsApi.preview).toHaveBeenCalledTimes(1));
      expect(screen.getByText(t('segments.builder.unsaved_preview'))).toBeInTheDocument();
      await userEvent.click(screen.getByRole('button', { name: t('segments.builder.save') }));
      await waitFor(() =>
        expect(segmentsApi.update).toHaveBeenCalledWith('seg-1', {
          name: 'Recall due',
          description: 'Patients to call back',
          filters: {
            logic: 'AND',
            conditions: [
              { field: 'last_visit_date', operator: 'more_than_days_ago', value: 180 },
              { field: 'has_upcoming_appointment', operator: 'eq', value: true },
            ],
          },
        })
      );
      expect(await screen.findByText(t('segments.builder.saved'))).toBeInTheDocument();
    });

    it('deletes it after a confirmation and returns to the list', async () => {
      renderBuilder('/marketing/segments/seg-1');
      await screen.findByRole('heading', { name: 'Recall due — 6 months' });
      await userEvent.click(screen.getByRole('button', { name: t('common.delete') }));
      const dialog = await screen.findByRole('dialog');
      expect(within(dialog).getByText(/Recall due — 6 months/)).toBeInTheDocument();
      await userEvent.click(within(dialog).getByRole('button', { name: t('common.delete') }));
      await waitFor(() => expect(segmentsApi.remove).toHaveBeenCalledWith('seg-1'));
      await waitFor(() => expect(screen.getAllByTestId('where').at(-1)).toHaveTextContent(/^\/marketing\/segments$/));
    });

    it('offers Send campaign (Segmentation Write + Messages Send) for this segment once its edits are saved (024 US4, 1 click)', async () => {
      renderBuilder('/marketing/segments/seg-1');
      await screen.findByRole('heading', { name: 'Recall due — 6 months' });
      const send = screen.getByRole('button', { name: t('campaigns.send_campaign') });
      expect(send).toBeEnabled();
      await userEvent.click(send);
      const dialog = await screen.findByRole('dialog', { name: t('campaigns.dialog.title', { name: 'Recall due — 6 months' }) });
      await waitFor(() => expect(campaignsApi.preview).toHaveBeenCalledWith('seg-1', expect.objectContaining({ channel: 'whatsapp' })));
      await userEvent.click(within(dialog).getByRole('button', { name: t('common.cancel') }));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      // Unsaved edits: the campaign would use the saved conditions — save first.
      const name = screen.getByRole('textbox', { name: t('segments.name') });
      await userEvent.type(name, ' 2');
      expect(screen.getByRole('button', { name: t('campaigns.send_campaign') })).toBeDisabled();
    });

    it('is read-only for a Segmentation Read holder without Segmentation Write', async () => {
      renderBuilder('/marketing/segments/seg-1', segmentReader);
      expect(await screen.findByText(t('segments.builder.read_only'))).toBeInTheDocument();
      expect(screen.getByRole('textbox', { name: t('segments.name') })).toBeDisabled();
      expect(screen.queryByRole('button', { name: t('segments.builder.save') })).toBeNull();
      expect(screen.queryByRole('button', { name: t('common.delete') })).toBeNull();
      expect(screen.queryByRole('button', { name: t('segments.add_condition') })).toBeNull();
      expect(screen.queryByRole('button', { name: t('campaigns.send_campaign') })).toBeNull();
      expect(screen.getAllByRole('combobox', { name: t('segments.field') })[0]).toBeDisabled();
      // Export stays: it needs only Segmentation Read.
      expect(screen.getByRole('button', { name: t('segments.export.button') })).toBeInTheDocument();
    });

    it('shows a missing segment’s message', async () => {
      vi.mocked(segmentsApi.get).mockRejectedValue(makeApiError(404, 'Segment not found'));
      renderBuilder('/marketing/segments/seg-gone');
      expect(await screen.findByText('Segment not found')).toBeInTheDocument();
      expect(screen.getByRole('link', { name: t('segments.builder.back') })).toHaveAttribute('href', '/marketing/segments');
    });
  });
});
