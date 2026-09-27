import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ErrorBoundary } from '../../components/ErrorBoundary';
import { switchLanguage } from '../setup';

const Bomb = () => {
  throw new Error('kaboom');
};

describe('<ErrorBoundary>', () => {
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

  it('renders children when nothing throws', () => {
    render(
      <ErrorBoundary>
        <p>fine</p>
      </ErrorBoundary>
    );
    expect(screen.getByText('fine')).toBeInTheDocument();
  });
});
