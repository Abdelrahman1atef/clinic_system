import { describe, it, expect } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { setToothLabelMode, useToothLabelMode } from '../../hooks/useToothLabelMode';
import { hydratePreferences, getPreference } from '../../preferences/store';

const Reader = ({ name }: { name: string }) => {
  const [mode] = useToothLabelMode();
  return <p>{`${name}:${mode}`}</p>;
};

describe('useToothLabelMode (013 R8, 014 FR-046)', () => {
  it('defaults to Universal and ignores a value outside the list', () => {
    hydratePreferences({ tooth_label_mode: 'klingon' });
    render(<Reader name="a" />);
    expect(screen.getByText('a:universal')).toBeInTheDocument();
  });

  it("starts from the user's preference", () => {
    hydratePreferences({ tooth_label_mode: 'palmer' });
    render(<Reader name="a" />);
    expect(screen.getByText('a:palmer')).toBeInTheDocument();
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
    expect(getPreference('tooth_label_mode')).toBe('fdi');
  });
});
