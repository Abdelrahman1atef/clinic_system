import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Badge } from '../../components/ui/Badge';

describe('<Badge>', () => {
  it.each([
    ['success', 'bg-success-bg', 'text-success-text'],
    ['warning', 'bg-warning-bg', 'text-warning-text'],
    ['info', 'bg-info-bg', 'text-info-text'],
    ['danger', 'bg-danger-bg', 'text-danger-text'],
    ['primary', 'bg-primary-soft', 'text-primary-strong'],
    ['secondary', 'bg-table-header', 'text-text-secondary'],
    ['neutral', 'bg-accent-soft', 'text-text-secondary'],
  ] as const)('%s variant uses its token classes', (variant, bg, text) => {
    render(<Badge variant={variant}>x</Badge>);
    const el = screen.getByText('x');
    expect(el.className).toContain(bg);
    expect(el.className).toContain(text);
  });

  it('defaults to neutral, renders children and supports the large size', () => {
    render(<Badge size="lg">Big</Badge>);
    const el = screen.getByText('Big');
    expect(el.className).toContain('bg-accent-soft');
    expect(el.className).toContain('text-md');
    expect(el.className).toContain('rounded-pill');
  });
});
