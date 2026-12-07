import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import AdminTextSuggestions from '../../pages/AdminTextSuggestions';
import * as textSuggestionsApi from '../../api/text-suggestions';
import { renderPage } from '../render';
import { switchLanguage } from '../setup';
import { adminUser } from '../mocks/api';
import { CLINICAL_CONTENT_PERMISSIONS, NAV_SECTIONS } from '../../layout/navigation';
import { HELP_TOPICS } from '../../components/help/helpTopics';

vi.mock('../../api/text-suggestions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/text-suggestions')>();
  return { ...actual, manage: vi.fn(), create: vi.fn(), update: vi.fn(), remove: vi.fn() };
});

const row = (over: Partial<textSuggestionsApi.TextSuggestion>): textSuggestionsApi.TextSuggestion => ({
  id: 'r1', context: 'chief_complaint', language: 'en', title: 'Pain on chewing', body: 'Pain on chewing on the lower left for one week.',
  sort_order: 10, is_active: true, scope: 'clinic', ...over,
});

const FIRST = row({});
const SECOND = row({ id: 'r2', title: 'Bleeding gums', body: 'Bleeding gums when brushing.', sort_order: 20 });
const OFF = row({ id: 'r3', title: 'Old wording', body: 'Old wording.', sort_order: 30, is_active: false });
const ARABIC = row({ id: 'r4', language: 'ar', title: 'ألم عند المضغ', body: 'ألم عند المضغ منذ أسبوع.' });

/** Owner and Admin maintain the clinic's suggestions (MVP v1.36 §20 *Text Suggestions — Write*). */
const manager = { ...adminUser, permissions: [...adminUser.permissions, 'text_suggestions:read', 'text_suggestions:write'] };

const renderAdmin = () => renderPage(<AdminTextSuggestions />, { route: '/admin/text-suggestions', path: '/admin/text-suggestions', user: manager });
const bodyRows = () => screen.getAllByRole('row').slice(1);

/** 040 (MVP v1.36 §3 S7): the clinic-wide suggestions, a kind of field and a language at a time. */
describe('<AdminTextSuggestions>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(textSuggestionsApi.manage).mockReset().mockResolvedValue([FIRST, SECOND, OFF, ARABIC]);
    vi.mocked(textSuggestionsApi.create).mockReset();
    vi.mocked(textSuggestionsApi.update).mockReset().mockImplementation(async (id, patch) => ({ ...FIRST, id, ...patch }));
    vi.mocked(textSuggestionsApi.remove).mockReset().mockResolvedValue(undefined);
  });

  it('is reached from Administration with Text Suggestions Write, and has a help topic', () => {
    expect(NAV_SECTIONS.flatMap((section) => section.items).find((item) => item.to === '/admin/clinical-content')?.permissions).toEqual(CLINICAL_CONTENT_PERMISSIONS);
    expect(HELP_TOPICS.find((topic) => topic.screens.includes('admin/text-suggestions'))).toBeTruthy();
  });

  it('lets a user without edit grants read clinic suggestions without mutation controls', async () => {
    renderPage(<AdminTextSuggestions />, { user: { ...adminUser, permissions: [] } });
    expect(await screen.findByText('Pain on chewing')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull();
    expect(textSuggestionsApi.update).not.toHaveBeenCalled();
  });

  it('lists the kind of field\'s suggestions in the chosen language, switched-off ones included', async () => {
    renderAdmin();
    expect(await screen.findByText('Pain on chewing')).toBeInTheDocument();
    expect(textSuggestionsApi.manage).toHaveBeenCalledWith('chief_complaint');
    expect(bodyRows()).toHaveLength(3);
    expect(within(bodyRows()[2]).getByText('Switched off')).toBeInTheDocument();
    expect(screen.queryByText('ألم عند المضغ')).toBeNull();

    await userEvent.click(screen.getByRole('radio', { name: 'Arabic' }));
    expect(screen.getByText('ألم عند المضغ')).toBeInTheDocument();
    expect(bodyRows()).toHaveLength(1);

    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Kind of field' }), 'examination_notes');
    await waitFor(() => expect(textSuggestionsApi.manage).toHaveBeenLastCalledWith('examination_notes'));
  });

  it('adds a clinic-wide suggestion for the chosen kind of field and language', async () => {
    vi.mocked(textSuggestionsApi.create).mockResolvedValue(row({ id: 'r9', title: 'Swelling' }));
    renderAdmin();
    await screen.findByText('Pain on chewing');
    await userEvent.click(screen.getByRole('button', { name: 'Add suggestion' }));
    const dialog = screen.getByRole('dialog', { name: 'Add suggestion' });
    await userEvent.type(within(dialog).getByRole('textbox', { name: /^Title/ }), 'Swelling');
    await userEvent.type(within(dialog).getByRole('textbox', { name: /^Text/ }), 'Swelling of the gum for two days.');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
    await waitFor(() =>
      expect(textSuggestionsApi.create).toHaveBeenCalledWith({
        context: 'chief_complaint', language: 'en', title: 'Swelling', body: 'Swelling of the gum for two days.', scope: 'clinic',
      }),
    );
    expect(await screen.findByText('Suggestion saved')).toBeInTheDocument();
    expect(textSuggestionsApi.manage).toHaveBeenCalledTimes(2);
  });

  it('edits a suggestion\'s wording', async () => {
    renderAdmin();
    await screen.findByText('Pain on chewing');
    await userEvent.click(within(bodyRows()[0]).getByRole('button', { name: 'Edit' }));
    const dialog = screen.getByRole('dialog', { name: 'Edit suggestion' });
    const title = within(dialog).getByRole('textbox', { name: /^Title/ });
    await userEvent.clear(title);
    await userEvent.type(title, 'Chewing pain');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
    await waitFor(() =>
      expect(textSuggestionsApi.update).toHaveBeenCalledWith('r1', { context: 'chief_complaint', language: 'en', title: 'Chewing pain', body: FIRST.body }),
    );
  });

  it('switches a suggestion off and moves one down the list', async () => {
    renderAdmin();
    await screen.findByText('Pain on chewing');
    await userEvent.click(within(bodyRows()[0]).getByRole('checkbox', { name: 'Offered: Pain on chewing' }));
    await waitFor(() => expect(textSuggestionsApi.update).toHaveBeenCalledWith('r1', { is_active: false }));

    vi.mocked(textSuggestionsApi.update).mockClear();
    await userEvent.click(within(bodyRows()[0]).getByRole('button', { name: 'Move down: Pain on chewing' }));
    await waitFor(() => expect(textSuggestionsApi.update).toHaveBeenCalledTimes(2));
    expect(textSuggestionsApi.update).toHaveBeenCalledWith('r1', { sort_order: 20 });
    expect(textSuggestionsApi.update).toHaveBeenCalledWith('r2', { sort_order: 10 });
    expect(within(bodyRows()[0]).getByRole('button', { name: 'Move up: Pain on chewing' })).toBeDisabled();
  });

  it('deletes a suggestion after a confirmation', async () => {
    renderAdmin();
    await screen.findByText('Pain on chewing');
    await userEvent.click(within(bodyRows()[1]).getByRole('button', { name: 'Delete' }));
    const dialog = screen.getByRole('dialog', { name: 'Delete suggestion' });
    expect(within(dialog).getByText(/Bleeding gums/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(textSuggestionsApi.remove).toHaveBeenCalledWith('r2'));
  });

  it('reads right to left in Arabic', async () => {
    await switchLanguage('ar');
    renderAdmin();
    expect(await screen.findByRole('heading', { name: 'النصوص المقترحة' })).toBeInTheDocument();
    expect(await screen.findByText('ألم عند المضغ')).toBeInTheDocument();
  });
});
