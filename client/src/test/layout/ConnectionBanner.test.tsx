import { describe, it, expect, afterEach, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import ConnectionBanner from '../../layout/ConnectionBanner';
import { __resetConnectionForTests, setServiceOk, setServiceRestarting, setServingSavedData } from '../../api/connection';
import { switchLanguage } from '../setup';

/** 026 (R28, D17, FR-041): *No connection* (offline) takes priority over *Service temporarily unavailable*; both are quiet
 * (render nothing) once the connection and the service are both fine. */
describe('<ConnectionBanner>', () => {
  afterEach(() => {
    cleanup();
    __resetConnectionForTests();
    vi.useRealTimers();
  });

  it('renders nothing while online and the service is ok', () => {
    render(<ConnectionBanner />);
    expect(screen.queryByText(/No connection|temporarily unavailable/i)).toBeNull();
  });

  it('shows "No connection" while offline, and it disappears once back online', () => {
    render(<ConnectionBanner />);
    act(() => window.dispatchEvent(new Event('offline')));
    expect(screen.getByText(/No connection/)).toBeInTheDocument();
    act(() => window.dispatchEvent(new Event('online')));
    expect(screen.queryByText(/No connection/)).toBeNull();
  });

  it('keeps "Service temporarily unavailable" visible through alternating API responses', () => {
    vi.useFakeTimers();
    render(<ConnectionBanner />);
    act(() => setServiceRestarting());
    expect(screen.getByText(/temporarily unavailable/i)).toBeInTheDocument();
    act(() => setServiceOk());
    act(() => vi.advanceTimersByTime(750));
    expect(screen.getByText(/temporarily unavailable/i)).toBeInTheDocument();
    act(() => setServiceRestarting());
    act(() => vi.advanceTimersByTime(1000));
    expect(screen.getByText(/temporarily unavailable/i)).toBeInTheDocument();
    act(() => setServiceOk());
    act(() => vi.advanceTimersByTime(1000));
    expect(screen.queryByText(/temporarily unavailable/i)).toBeNull();
  });

  it('says saved data when the page came from a kept copy, and never calls it an outage (#249)', () => {
    // #249: this state used to render the outage sentence, which told the clinic its work might not have saved. It is not an outage - every request on the
    // page may have answered - so it gets its own sentence and must not raise the outage one.
    render(<ConnectionBanner />);
    act(() => setServingSavedData());
    // The sentence has to be true: a fallback happens only when a request got no answer, so anything typed since may genuinely be lost - and the old banner
    // told the clinic the opposite ("check whether it was saved" at least, this one said the service was down; the reassuring version said it was fine).
    expect(screen.getByText(/did not answer/i)).toBeInTheDocument();
    expect(screen.getByText(/may not have been saved/i)).toBeInTheDocument();
    expect(screen.queryByText(/temporarily unavailable/i)).toBeNull();
    act(() => setServiceOk());
    expect(screen.queryByText(/did not answer/i)).toBeNull();
  });

  it('prefers "No connection" over "Service temporarily unavailable" when both are true at once', () => {
    render(<ConnectionBanner />);
    act(() => {
      setServiceRestarting();
      window.dispatchEvent(new Event('offline'));
    });
    expect(screen.getByText(/No connection/)).toBeInTheDocument();
    expect(screen.queryByText(/temporarily unavailable/i)).toBeNull();
  });

  it('renders the Arabic text', async () => {
    await switchLanguage('ar');
    render(<ConnectionBanner />);
    act(() => setServiceRestarting());
    expect(screen.getByText(/غير متاحة مؤقتًا/)).toBeInTheDocument();
  });
});
