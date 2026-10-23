import { describe, it, expect, vi, beforeEach } from 'vitest';
import { useState } from 'react';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import * as textSuggestionsApi from '../../../api/text-suggestions';
import { SuggestedTextarea } from '../../../components/text-suggestions/SuggestedTextarea';
import { renderPage } from '../../render';
import { switchLanguage } from '../../setup';
import { adminUser, doctorUser, makeApiError } from '../../mocks/api';

vi.mock('../../../api/text-suggestions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../api/text-suggestions')>();
  return { ...actual, list: vi.fn(), create: vi.fn(), update: vi.fn(), remove: vi.fn() };
});

const suggestion = (over: Partial<textSuggestionsApi.TextSuggestion>): textSuggestionsApi.TextSuggestion => ({
  id: 's1', context: 'chief_complaint', language: 'en', title: 'Pain on chewing', body: 'Pain on chewing on the lower left for one week.',
  sort_order: 10, is_active: true, scope: 'clinic', ...over,
});

const CLINIC_EN = suggestion({});
const CLINIC_AR = suggestion({ id: 's2', language: 'ar', title: 'ألم عند المضغ', body: 'ألم عند المضغ في الجهة اليسرى السفلية منذ أسبوع.' });
const CLINIC_EN_2 = suggestion({ id: 's3', title: 'Bleeding gums', body: 'Bleeding gums when brushing.', sort_order: 20 });
const MINE = suggestion({ id: 's4', title: 'My phrase', body: 'Sensitive to cold on the upper right.', scope: 'mine' });

/** Text Suggestions Read, as every system role holds it (MVP v1.36 §20). */
const reader = { ...doctorUser, permissions: [...doctorUser.permissions, 'text_suggestions:read'] };

const Harness = ({ initial = '', maxLength, disabled, onSubmit }: { initial?: string; maxLength?: number; disabled?: boolean; onSubmit?: () => void }) => {
  const [value, setValue] = useState(initial);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit?.();
      }}
    >
      <SuggestedTextarea
        suggestions="chief_complaint"
        name="chief_complaint"
        label="Chief complaint"
        value={value}
        maxLength={maxLength}
        disabled={disabled}
        onValueChange={setValue}
      />
    </form>
  );
};

const renderField = (props: Parameters<typeof Harness>[0] = {}, user = reader) => renderPage(<Harness {...props} />, { user });
const field = () => screen.getByRole('textbox', { name: 'Chief complaint' }) as HTMLTextAreaElement;
const openDialog = async () => {
  await userEvent.click(screen.getByRole('button', { name: 'Suggestions for Chief complaint' }));
  return screen.findByRole('dialog', { name: 'Suggestions — Chief complaint' });
};

/** 040 (MVP v1.36 §3 S2–S6): the Suggestions button on a long field, its dialog, inserting and keeping one's own. */
describe('<SuggestedTextarea>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(textSuggestionsApi.list).mockReset().mockResolvedValue([CLINIC_AR, CLINIC_EN, CLINIC_EN_2, MINE]);
    vi.mocked(textSuggestionsApi.create).mockReset();
    vi.mocked(textSuggestionsApi.update).mockReset();
    vi.mocked(textSuggestionsApi.remove).mockReset();
  });

  it('offers the button only with Text Suggestions Read and on an editable field', () => {
    const { unmount } = renderField({}, { ...adminUser, permissions: adminUser.permissions.filter((p) => !p.startsWith('text_suggestions')) });
    expect(screen.queryByRole('button', { name: /Suggestions/ })).toBeNull();
    expect(field()).toBeInTheDocument();
    unmount();
    renderField({ disabled: true });
    expect(screen.queryByRole('button', { name: /Suggestions/ })).toBeNull();
  });

  it('lists the clinic\'s and my suggestions for the field, my language first, and loads them only when opened', async () => {
    renderField();
    expect(textSuggestionsApi.list).not.toHaveBeenCalled();
    const dialog = await openDialog();
    expect(textSuggestionsApi.list).toHaveBeenCalledWith('chief_complaint');
    const clinic = within(within(dialog).getByRole('region', { name: 'Clinic' }));
    const insertButtons = clinic.getAllByRole('button', { name: /^Insert:/ }).map((b) => b.getAttribute('aria-label'));
    expect(insertButtons).toEqual(['Insert: Pain on chewing', 'Insert: Bleeding gums', 'Insert: ألم عند المضغ']);
    const mine = within(within(dialog).getByRole('region', { name: 'Mine' }));
    expect(mine.getByRole('button', { name: 'Insert: My phrase' })).toBeInTheDocument();
    expect(mine.getByRole('button', { name: 'Edit: My phrase' })).toBeInTheDocument();
    expect(clinic.queryByRole('button', { name: /^Edit:/ })).toBeNull();
  });

  it('fills the field, adds the next one on a new line, and keeps the dialog open until Done', async () => {
    renderField();
    const dialog = await openDialog();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Insert: Pain on chewing' }));
    expect(field().value).toBe('Pain on chewing on the lower left for one week.');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Insert: Bleeding gums' }));
    expect(field().value).toBe('Pain on chewing on the lower left for one week.\nBleeding gums when brushing.');
    // The dialog's own live line (the toast region also sits in the top dialog as a status).
    expect(within(dialog).getByText('Inserted: Bleeding gums')).toHaveAttribute('aria-live', 'polite');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(field().value).toBe('Pain on chewing on the lower left for one week.\nBleeding gums when brushing.');
  });

  it('inserts at the cursor the user placed inside the text', async () => {
    renderField({ initial: 'Toothache. Swelling.' });
    const textarea = field();
    textarea.focus();
    textarea.setSelectionRange(11, 11);
    fireEvent.select(textarea);
    const dialog = await openDialog();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Insert: My phrase' }));
    expect(field().value).toBe('Toothache. Sensitive to cold on the upper right. Swelling.');
  });

  it('filters as I type, folding Arabic letter forms', async () => {
    renderField();
    const dialog = await openDialog();
    const search = within(dialog).getByRole('searchbox', { name: 'Search suggestions' });
    await userEvent.type(search, 'الم المضغ');
    expect(within(dialog).getAllByRole('button', { name: /^Insert:/ }).map((b) => b.getAttribute('aria-label'))).toEqual(['Insert: ألم عند المضغ']);
    await userEvent.clear(search);
    await userEvent.type(search, 'cold');
    expect(within(dialog).getAllByRole('button', { name: /^Insert:/ }).map((b) => b.getAttribute('aria-label'))).toEqual(['Insert: My phrase']);
    await userEvent.clear(search);
    await userEvent.type(search, 'nothing like this');
    expect(within(dialog).getByText('No suggestions match your search.')).toBeInTheDocument();
  });

  it('never submits the form the field is in when Enter is pressed in the search box', async () => {
    const onSubmit = vi.fn();
    renderField({ onSubmit });
    const dialog = await openDialog();
    await userEvent.type(within(dialog).getByRole('searchbox', { name: 'Search suggestions' }), 'pain{Enter}');
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('does not insert past the field\'s maximum length and says so', async () => {
    renderField({ initial: 'Toothache.', maxLength: 30 });
    const dialog = await openDialog();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Insert: Pain on chewing' }));
    expect(field().value).toBe('Toothache.');
    expect(within(dialog).getByText(/too long for this field/)).toHaveAttribute('aria-live', 'polite');
  });

  it('saves the current text as my suggestion: title from the first line, language from the text', async () => {
    vi.mocked(textSuggestionsApi.create).mockResolvedValue(suggestion({ id: 's9', scope: 'mine', title: 'ألم في اللثة', language: 'ar' }));
    renderField({ initial: 'ألم في اللثة\nعند تنظيف الأسنان' });
    const dialog = await openDialog();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save current text as my suggestion' }));
    expect(within(dialog).getByRole('textbox', { name: /^Title/ })).toHaveValue('ألم في اللثة');
    expect(within(dialog).getByRole('radio', { name: 'Arabic' })).toBeChecked();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(textSuggestionsApi.create).toHaveBeenCalledWith({
        context: 'chief_complaint', language: 'ar', title: 'ألم في اللثة', body: 'ألم في اللثة\nعند تنظيف الأسنان', scope: 'mine',
      }),
    );
    await waitFor(() => expect(textSuggestionsApi.list).toHaveBeenCalledTimes(2));
    expect(await within(dialog).findByText('Saved to your suggestions.')).toBeInTheDocument();
    expect(within(dialog).queryByRole('textbox', { name: /^Title/ })).toBeNull();
  });

  it('shows the server\'s refusal of a save', async () => {
    vi.mocked(textSuggestionsApi.create).mockRejectedValue(makeApiError(409, 'You already keep the most personal suggestions allowed.'));
    renderField({ initial: 'Something' });
    const dialog = await openDialog();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save current text as my suggestion' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await within(dialog).findByText('You already keep the most personal suggestions allowed.')).toBeInTheDocument();
  });

  it('edits and deletes my own suggestion', async () => {
    vi.mocked(textSuggestionsApi.update).mockResolvedValue({ ...MINE, title: 'Cold sensitivity' });
    vi.mocked(textSuggestionsApi.remove).mockResolvedValue(undefined);
    renderField();
    const dialog = await openDialog();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Edit: My phrase' }));
    const title = within(dialog).getByRole('textbox', { name: /^Title/ });
    await userEvent.clear(title);
    await userEvent.type(title, 'Cold sensitivity');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(textSuggestionsApi.update).toHaveBeenCalledWith('s4', { title: 'Cold sensitivity', body: MINE.body, language: 'en' }));
    await waitFor(() => expect(within(dialog).queryByRole('textbox', { name: /^Title/ })).toBeNull());
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete: My phrase' }));
    await waitFor(() => expect(textSuggestionsApi.remove).toHaveBeenCalledWith('s4'));
  });

  it('works in Arabic: the button, the dialog and Arabic suggestions first', async () => {
    await switchLanguage('ar');
    renderPage(
      <SuggestedTextarea suggestions="chief_complaint" name="chief_complaint" label="الشكوى الرئيسية" value="" onValueChange={() => undefined} />,
      { user: reader },
    );
    await userEvent.click(screen.getByRole('button', { name: 'اقتراحات الشكوى الرئيسية' }));
    const dialog = await screen.findByRole('dialog');
    const clinic = within(within(dialog).getByRole('region', { name: 'العيادة' }));
    expect(clinic.getAllByRole('button', { name: /^إدراج:/ })[0]).toHaveAccessibleName('إدراج: ألم عند المضغ');
    expect(within(dialog).getByRole('button', { name: 'تم' })).toBeInTheDocument();
  });
});
