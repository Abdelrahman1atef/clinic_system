import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { GeneratedAt } from '../../../components/reports/GeneratedAt';
import { switchLanguage, t } from '../../setup';

/** 025 contracts/ui.md (*GeneratedAt*, FR-034): when the figures were worked out, and *Refresh*. */
describe('<GeneratedAt>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
  });

  it('says when the figures were worked out and recomputes them on Refresh', async () => {
    const onRefresh = vi.fn();
    render(<GeneratedAt generatedAt={new Date(2026, 9, 8, 14, 5).toISOString()} onRefresh={onRefresh} />);
    expect(screen.getByTestId('generated-at')).toHaveTextContent(/^As of (2:05 PM|14:05)$/);
    await userEvent.click(screen.getByRole('button', { name: t('reports.refresh') }));
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  it('says nothing before the first answer and offers no Refresh without a handler', () => {
    render(<GeneratedAt generatedAt={null} />);
    expect(screen.queryByTestId('generated-at')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
  });
});
