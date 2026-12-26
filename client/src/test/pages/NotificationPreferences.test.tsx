import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import NotificationPreferences from '../../pages/NotificationPreferences';
import * as notificationsApi from '../../api/notifications';
import { ApiError } from '../../api/client';
import { renderPage } from '../render';
import { switchLanguage } from '../setup';

vi.mock('../../api/notifications', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/notifications')>();
  return { ...actual, preferences: vi.fn(), setPreference: vi.fn() };
});

/**
 * A row that has to name every field the screen reads. `switchable` is the server's answer, not the screen's, so a fixture that left it
 * to a default would let a case pass on a shape the server never sends - and the whole point of the screen is what it does with a type the
 * clinic will not let this person switch off.
 */
const preference = (
  row: Pick<notificationsApi.NotificationPreference, 'type' | 'enabled' | 'switchable'> & Partial<notificationsApi.NotificationPreference>,
): notificationsApi.NotificationPreference => ({ channel: 'in_app', ...row });

const LIST: notificationsApi.NotificationPreference[] = [
  preference({ type: 'appointment', enabled: true, switchable: true }),
  preference({ type: 'payment', enabled: true, switchable: false }),
  preference({ type: 'system', enabled: false, switchable: true }),
  preference({ type: 'alert', enabled: true, switchable: false }),
];

/**
 * What the server answers for a fixed type: **400** from `validationError`, with a localised message written from its key and **no `code`** -
 * `error.middleware.ts` adds `code` only when the field failure has one. The fixture is built from that shape rather than from a 422 with a
 * code the route cannot produce, which would have made the case pass whatever the screen did.
 */
const refusal = (message: string) =>
  new ApiError(400, message, {}, undefined, undefined, undefined, [{ field: 'type', message }]);

const renderScreen = () => renderPage(<NotificationPreferences />, { route: '/settings/notifications', path: '/settings/notifications' });
const toggleIn = (type: string) => within(screen.getByTestId(`preference-${type}`)).getByRole('checkbox');

/** 079 WP-14 T095: what this person is told, and the few things the clinic will always tell them. */
describe('<NotificationPreferences>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(notificationsApi.preferences).mockReset().mockResolvedValue(LIST);
    vi.mocked(notificationsApi.setPreference).mockReset().mockImplementation(async (type, enabled) => preference({ type, enabled, switchable: true }));
  });

  it('draws the server\'s list, each row at its own state', async () => {
    renderScreen();

    await waitFor(() => expect(screen.getByTestId('preference-appointment')).toBeInTheDocument());
    expect(screen.getByTestId('preference-appointment')).toHaveTextContent('Appointments');
    expect(screen.getByTestId('preference-system')).toHaveTextContent('Daily summary');
    expect(toggleIn('appointment')).toBeChecked();
    // The server said this one is off, and the screen shows it off rather than assuming the default.
    expect(toggleIn('system')).not.toBeChecked();
  });

  it('keeps a type the clinic will not stop sending on, disabled, with the reason beside it', async () => {
    renderScreen();

    await waitFor(() => expect(toggleIn('payment')).toBeDisabled());
    expect(toggleIn('payment')).toBeChecked();
    expect(screen.getByTestId('preference-payment')).toHaveTextContent('This clinic always sends this one');
    // And the switchable row beside it is not disabled: the reason is about that type, not about the screen.
    expect(toggleIn('appointment')).toBeEnabled();
  });

  it('saves a switchable change and leaves it where it was put', async () => {
    renderScreen();

    await waitFor(() => expect(toggleIn('system')).toBeInTheDocument());
    await userEvent.click(toggleIn('system'));

    await waitFor(() => expect(notificationsApi.setPreference).toHaveBeenCalledWith('system', true));
    expect(toggleIn('system')).toBeChecked();
  });

  it('puts a refused change back and shows the sentence the server sent', async () => {
    // The server refuses a fixed type with a 400 and a localised message and no code; the screen must not leave the switch looking saved,
    // and must show that sentence rather than a code it invented.
    // The server's own sentence for `notification.type_not_switchable`, so the case proves the screen shows what it was sent rather than its own
    // wording - and so the assertion below cannot also match the row's own explanation of the fixed types.
    vi.mocked(notificationsApi.setPreference).mockRejectedValueOnce(refusal('This notification cannot be switched off: someone has to act on it'));
    renderScreen();

    await waitFor(() => expect(toggleIn('appointment')).toBeInTheDocument());
    await userEvent.click(toggleIn('appointment'));

    await waitFor(() => expect(toggleIn('appointment')).toBeChecked());
    expect(notificationsApi.setPreference).toHaveBeenCalledWith('appointment', false);
    expect(await screen.findByText('This notification cannot be switched off: someone has to act on it')).toBeInTheDocument();
  });

  it('shows why the list is missing, and reads it again on retry', async () => {
    vi.mocked(notificationsApi.preferences).mockRejectedValueOnce(new ApiError(500, 'Something broke', {}, undefined, undefined, undefined, []));
    renderScreen();

    await waitFor(() => expect(screen.getByText('Something broke')).toBeInTheDocument());
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));

    await waitFor(() => expect(screen.getByTestId('preference-appointment')).toBeInTheDocument());
    expect(notificationsApi.preferences).toHaveBeenCalledTimes(2);
  });
});
