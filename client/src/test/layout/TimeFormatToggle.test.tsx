import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import TimeFormatToggle from '../../layout/TimeFormatToggle';
import * as usersApi from '../../api/users';
import { flushPreferences, getPreference } from '../../preferences/store';
import { renderPage } from '../render';
import { adminUser } from '../mocks/api';
import { formatTime } from '../../utils/time';
import { switchLanguage, t } from '../setup';

describe('<TimeFormatToggle>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(usersApi.updateMyPreferences).mockClear();
  });

  it('defaults to 12-hour and saves a switch to 24-hour on the account', async () => {
    renderPage(<TimeFormatToggle />, { user: { ...adminUser, preferences: {} } });
    expect(screen.getByRole('radio', { name: '12-hour' })).toBeChecked();
    await userEvent.click(screen.getByRole('radio', { name: '24-hour' }));
    expect(getPreference('time_format')).toBe('24h');
    await flushPreferences();
    await waitFor(() => expect(usersApi.updateMyPreferences).toHaveBeenLastCalledWith({ time_format: '24h' }));
  });

  it('shows the saved choice and has Arabic labels', async () => {
    await switchLanguage('ar');
    renderPage(<TimeFormatToggle />, { user: { ...adminUser, preferences: { time_format: '24h' } } });
    expect(screen.getByRole('radio', { name: '24 ساعة' })).toBeChecked();
    expect(formatTime('14:00', '12h', { am: t('common.am'), pm: t('common.pm') })).toBe('2:00 م');
  });
});
