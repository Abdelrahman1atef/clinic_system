import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ProgressBar } from '../../components/ui';

describe('<ProgressBar>', () => {
  it('exposes role=progressbar with the current value, min and max', () => {
    render(<ProgressBar value={40} min={0} max={100} />);
    const bar = screen.getByRole('progressbar');
    expect(bar).toHaveAttribute('aria-valuenow', '40');
    expect(bar).toHaveAttribute('aria-valuemin', '0');
    expect(bar).toHaveAttribute('aria-valuemax', '100');
  });

  it('clamps a value above max down to max', () => {
    render(<ProgressBar value={150} max={100} />);
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '100');
  });

  it('clamps a value below min up to min', () => {
    render(<ProgressBar value={-10} min={0} max={100} />);
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '0');
  });

  it('shows the optional label', () => {
    render(<ProgressBar value={5} max={10} label="5 / 10" />);
    expect(screen.getByText('5 / 10')).toBeInTheDocument();
  });

  it('fills from the logical start (a start-0 utility, not a fixed left offset)', () => {
    const { container } = render(<ProgressBar value={50} max={100} />);
    const fill = container.querySelector('[role="progressbar"] > div');
    expect(fill?.className).toContain('start-0');
    expect(fill).toHaveStyle({ width: '50%' });
  });
});
