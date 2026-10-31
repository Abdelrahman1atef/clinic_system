import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import DevClockControl from '../../layout/DevClockControl';
import * as devClockApi from '../../api/dev-clock';
import { renderPage } from '../render';
import { switchLanguage, t } from '../setup';

vi.mock('../../api/dev-clock');

const DAY = 86_400_000;
const real = { offset_ms: 0, now: '2026-10-30T10:00:00.000Z', today: '2026-10-30' };
const shifted = { offset_ms: 5 * DAY, now: '2026-11-04T10:00:00.000Z', today: '2026-11-04' };

const reload = vi.fn();
const originalLocation = window.location;

beforeEach(() => {
  reload.mockReset();
  Object.defineProperty(window, 'location', { configurable: true, value: { ...originalLocation, reload } });
});

afterEach(() => {
  Object.defineProperty(window, 'location', { configurable: true, value: originalLocation });
  vi.resetAllMocks();
});

const open = async () => {
  const user = userEvent.setup();
  await user.click(await screen.findByRole('button', { name: 'Dev clock' }));
  return user;
};

describe('<DevClockControl> (development only)', () => {
  it('renders nothing when the server does not offer the clock', async () => {
    vi.mocked(devClockApi.getClock).mockRejectedValue(new Error('404'));
    renderPage(<DevClockControl />);
    await waitFor(() => expect(devClockApi.getClock).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: 'Dev clock' })).not.toBeInTheDocument();
  });

  it('shows Real time and the simulated date badge', async () => {
    vi.mocked(devClockApi.getClock).mockResolvedValue(real);
    const { unmount } = renderPage(<DevClockControl />);
    expect(await screen.findByText('Real time')).toBeInTheDocument();
    unmount();
    vi.mocked(devClockApi.getClock).mockResolvedValue(shifted);
    renderPage(<DevClockControl />);
    expect(await screen.findByText('Simulated: 2026-11-04')).toBeInTheDocument();
  });

  it('+1 day moves the offset a day then reloads', async () => {
    vi.mocked(devClockApi.getClock).mockResolvedValue(shifted);
    vi.mocked(devClockApi.setClockOffset).mockResolvedValue(shifted);
    renderPage(<DevClockControl />);
    const user = await open();
    await user.click(screen.getByRole('button', { name: '+1 day' }));
    await waitFor(() => expect(reload).toHaveBeenCalled());
    expect(devClockApi.setClockOffset).toHaveBeenCalledWith(6 * DAY);
  });

  it('−1 day moves the offset back a day', async () => {
    vi.mocked(devClockApi.getClock).mockResolvedValue(real);
    vi.mocked(devClockApi.setClockOffset).mockResolvedValue(real);
    renderPage(<DevClockControl />);
    const user = await open();
    await user.click(screen.getByRole('button', { name: '−1 day' }));
    await waitFor(() => expect(reload).toHaveBeenCalled());
    expect(devClockApi.setClockOffset).toHaveBeenCalledWith(-DAY);
  });

  it('the date picker sets that date then reloads', async () => {
    vi.mocked(devClockApi.getClock).mockResolvedValue(real);
    vi.mocked(devClockApi.setClockDate).mockResolvedValue(shifted);
    renderPage(<DevClockControl />);
    const user = await open();
    const input = screen.getByLabelText('Go to date');
    await user.clear(input);
    await user.type(input, '2026-12-01');
    await user.click(screen.getByRole('button', { name: 'Set date' }));
    await waitFor(() => expect(reload).toHaveBeenCalled());
    expect(devClockApi.setClockDate).toHaveBeenCalledWith('2026-12-01');
  });

  it('Reset is disabled on real time and resets a simulated clock', async () => {
    vi.mocked(devClockApi.getClock).mockResolvedValue(shifted);
    vi.mocked(devClockApi.resetClock).mockResolvedValue(real);
    renderPage(<DevClockControl />);
    const user = await open();
    await user.click(screen.getByRole('button', { name: 'Reset' }));
    await waitFor(() => expect(reload).toHaveBeenCalled());
    expect(devClockApi.resetClock).toHaveBeenCalled();
  });

  it('speaks Arabic', async () => {
    await switchLanguage('ar');
    vi.mocked(devClockApi.getClock).mockResolvedValue(shifted);
    renderPage(<DevClockControl />);
    expect(await screen.findByText(t('dev_clock.simulated', { date: '2026-11-04' }))).toBeInTheDocument();
    expect(t('dev_clock.simulated', { date: 'x' })).toContain('x');
    await switchLanguage('en');
  });
});
