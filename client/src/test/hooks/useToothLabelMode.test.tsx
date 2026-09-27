import { describe, it, expect, beforeEach } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { setToothLabelMode, useToothLabelMode } from '../../hooks/useToothLabelMode';

const Reader = ({ name }: { name: string }) => {
  const [mode] = useToothLabelMode();
  return <p>{`${name}:${mode}`}</p>;
};

describe('useToothLabelMode (013 R8)', () => {
  beforeEach(() => localStorage.clear());

  it('defaults to Universal and ignores a corrupt stored value', () => {
    localStorage.setItem('dental.labelMode', 'klingon');
    render(<Reader name="a" />);
    expect(screen.getByText('a:universal')).toBeInTheDocument();
  });

  it('keeps every reader in sync after a change', () => {
    render(
      <>
        <Reader name="chart" />
        <Reader name="documents" />
      </>
    );
    act(() => setToothLabelMode('fdi'));
    expect(screen.getByText('chart:fdi')).toBeInTheDocument();
    expect(screen.getByText('documents:fdi')).toBeInTheDocument();
    expect(localStorage.getItem('dental.labelMode')).toBe('fdi');
  });
});
