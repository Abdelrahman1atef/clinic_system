import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ErrorBoundary } from '../../components/ErrorBoundary';
import { switchLanguage } from '../setup';

const Bomb = () => {
  throw new Error('kaboom');
};

describe('<ErrorBoundary>', () => {
  it('renders the localised recovery screen in Arabic with a design-system button', async () => {
    await switchLanguage('ar');
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    render(
      <ErrorBoundary>
        <Bomb />
      </ErrorBoundary>
    );
    spy.mockRestore();
    expect(screen.getByText('حدث خطأ ما')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('kaboom');
    expect(screen.getByRole('button', { name: 'تحديث الصفحة' })).toBeInTheDocument();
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
