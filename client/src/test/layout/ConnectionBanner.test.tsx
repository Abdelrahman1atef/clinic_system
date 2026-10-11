import { describe, it, expect, afterEach } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import ConnectionBanner from '../../layout/ConnectionBanner';
import { __resetConnectionForTests, setServiceOk, setServiceRestarting } from '../../api/connection';
import { switchLanguage } from '../setup';

/** 026 (R28, D17, FR-041): *No connection* (offline) takes priority over *Service restarting*; both are quiet
 * (render nothing) once the connection and the service are both fine. */
describe('<ConnectionBanner>', () => {
  afterEach(() => {
    cleanup();
    __resetConnectionForTests();
  });

  it('renders nothing while online and the service is ok', () => {
    render(<ConnectionBanner />);
    expect(screen.queryByText(/No connection|restarting/i)).toBeNull();
  });

  it('shows "No connection" while offline, and it disappears once back online', () => {
    render(<ConnectionBanner />);
    act(() => window.dispatchEvent(new Event('offline')));
    expect(screen.getByText(/No connection/)).toBeInTheDocument();
    act(() => window.dispatchEvent(new Event('online')));
    expect(screen.queryByText(/No connection/)).toBeNull();
  });

  it('shows "Service restarting" while the API looks down, and it clears on the next success', () => {
    render(<ConnectionBanner />);
    act(() => setServiceRestarting());
    expect(screen.getByText(/restarting/i)).toBeInTheDocument();
    act(() => setServiceOk());
    expect(screen.queryByText(/restarting/i)).toBeNull();
  });

  it('prefers "No connection" over "Service restarting" when both are true at once', () => {
    render(<ConnectionBanner />);
    act(() => {
      setServiceRestarting();
      window.dispatchEvent(new Event('offline'));
    });
    expect(screen.getByText(/No connection/)).toBeInTheDocument();
    expect(screen.queryByText(/restarting/i)).toBeNull();
  });

  it('renders the Arabic text', async () => {
    await switchLanguage('ar');
    render(<ConnectionBanner />);
    act(() => setServiceRestarting());
    expect(screen.getByText(/إعادة التشغيل/)).toBeInTheDocument();
  });
});
