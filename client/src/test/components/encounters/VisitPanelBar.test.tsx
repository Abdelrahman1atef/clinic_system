import { describe, it, expect, beforeEach } from 'vitest';
import { screen, within } from '@testing-library/react';
import { ClipboardCheck } from 'lucide-react';
import { renderPage } from '../../render';
import { VisitPanelBar } from '../../../components/encounters/VisitPanelBar';
import { switchLanguage } from '../../setup';

/**
 * Owner walk 2026-12-25: on the *Diagnosis* tab of a visit the count painted in the gap beside the pill instead of inside it. That section is the
 * one carrying two indicators - its own icon and the completion tick - and every child of the button's flex line was as wide as its content, so
 * the line overflowed a pill whose width the bar fixes.
 *
 * Owner 2026-12-31: that fix made the label the child that gave way, and nine sections in one row left each label about five characters - every
 * pill on the visit screen read "ال...". The name is never clipped now: it wraps between words inside its pill, and the icons and the count keep
 * their width. jsdom has no layout, so the classes are the record of that: `min-w-0` on the label, no `truncate`, `shrink-0` on the count.
 */
describe('<VisitPanelBar> — a section with two indicators and a count', () => {
  beforeEach(async () => {
    await switchLanguage('en');
  });

  const panels = [
    { id: 'history', label: 'Visits', icon: <span data-testid="icon-history" />, done: false, count: 3 },
    { id: 'diagnosis', label: 'Diagnosis', icon: <ClipboardCheck data-testid="icon-diagnosis" />, done: true, count: 1 },
  ];

  it('keeps both indicators and the count, and never clips the label', () => {
    renderPage(<VisitPanelBar panels={panels} active="diagnosis" onSelect={() => undefined} />);
    const diagnosis = within(screen.getByTestId('step-bar')).getAllByRole('button')[1];

    // Both indicators survive: the section's own icon and the completion tick say different things.
    expect(diagnosis.querySelector('[data-testid="icon-diagnosis"]')).not.toBeNull();
    expect(diagnosis.querySelectorAll('svg').length).toBe(2);

    // The label wraps instead of being cut: a pill reading "ال..." tells nobody which section it opens.
    const label = screen.getByText('Diagnosis');
    expect(label).toHaveClass('min-w-0');
    expect(label).not.toHaveClass('truncate');
    expect(label).not.toHaveClass('whitespace-nowrap');

    const count = within(diagnosis).getByText('1');
    expect(count).toHaveClass('shrink-0');
  });
});
