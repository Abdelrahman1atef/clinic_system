import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ErrorBoundary } from '../../components/ErrorBoundary';
import { switchLanguage } from '../setup';
import { reportClientError } from '../../api/client-errors';

vi.mock('../../api/client-errors', () => ({ reportClientError: vi.fn() }));

const Bomb = () => {
  throw new Error('kaboom');
};

describe('<ErrorBoundary>', () => {
  afterEach(() => {
    vi.mocked(reportClientError).mockClear();
  });

  it('shows the translated message in Arabic and hides the raw error behind technical details (013 B001-1)', async () => {
    await switchLanguage('ar');
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    render(
      <ErrorBoundary>
        <Bomb />
      </ErrorBoundary>
    );
    spy.mockRestore();
    expect(screen.getByText('حدث خطأ ما')).toBeInTheDocument();
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('حدث خطأ غير متوقع.');
    expect(alert).not.toHaveTextContent('kaboom');
    const details = screen.getByText('kaboom').closest('details');
    expect(details).not.toBeNull();
    expect(details).not.toHaveAttribute('open');
    expect(details).toHaveTextContent('التفاصيل التقنية');
    expect(screen.getByRole('button', { name: 'تحديث الصفحة' })).toBeInTheDocument();
  });

  it('shows a reference (026 FR-018) on the crash screen', async () => {
    await switchLanguage('en');
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    render(
      <ErrorBoundary>
        <Bomb />
      </ErrorBoundary>
    );
    spy.mockRestore();
    const alert = screen.getByRole('alert');
    // formatReference inserts a dash: XXXX-XXXX (Crockford base32, no I/L/O/U).
    expect(alert.textContent).toMatch(/[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}/);
  });

  it('reports the crash exactly once, with the message and a reference (026 D7/FR-020)', async () => {
    await switchLanguage('en');
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    render(
      <ErrorBoundary>
        <Bomb />
      </ErrorBoundary>
    );
    spy.mockRestore();
    expect(reportClientError).toHaveBeenCalledTimes(1);
    const call = vi.mocked(reportClientError).mock.calls[0][0];
    expect(call.message).toBe('kaboom');
    expect(call.reference).toMatch(/^[0-9A-HJKMNP-TV-Z]{8}$/);
  });

  it('uses design-token surfaces only (013 B001-3)', async () => {
    await switchLanguage('en');
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { container } = render(
      <ErrorBoundary>
        <Bomb />
      </ErrorBoundary>
    );
    spy.mockRestore();
    expect(container.innerHTML).not.toMatch(/\bbg-white\b/);
    expect(container.querySelector('section')).toHaveClass('bg-surface');
  });

  it('renders children when nothing throws, and never reports anything', () => {
    render(
      <ErrorBoundary>
        <p>fine</p>
      </ErrorBoundary>
    );
    expect(screen.getByText('fine')).toBeInTheDocument();
    expect(reportClientError).not.toHaveBeenCalled();
  });
});
