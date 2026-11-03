import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { EditedMark } from '../../../components/encounters/EditedMark';
import { switchLanguage } from '../../setup';

/** 046 (MVP v1.44 §9 rule 25): a completed visit reopened later is marked *Edited after completion*, with who and when. */
describe('<EditedMark>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
  });

  it('marks a reopened visit with who reopened it', () => {
    render(<EditedMark at="2026-10-27T09:30:00.000Z" by="Owner User" />);
    const mark = screen.getByText('Edited after completion');
    expect(mark).toHaveAttribute('title', expect.stringContaining('Reopened by Owner User'));
  });

  // Audit T2-4 (D21): the reason a visit was reopened rides with the mark.
  it('shows the reason it was reopened', () => {
    render(<EditedMark at="2026-10-27T09:30:00.000Z" by="Owner User" reason="Forgot the second filling" />);
    expect(screen.getByText('Edited after completion')).toHaveAttribute('title', expect.stringContaining('Reason: Forgot the second filling'));
  });

  it('shows nothing for a visit never reopened', () => {
    const { container } = render(<EditedMark at={null} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('reads in Arabic', async () => {
    await switchLanguage('ar');
    render(<EditedMark at="2026-10-27T09:30:00.000Z" by="مالك" />);
    expect(screen.getByText('عُدّلت بعد الإكمال')).toBeInTheDocument();
  });
});
