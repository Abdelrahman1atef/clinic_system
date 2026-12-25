import { describe, it, expect, beforeEach } from 'vitest';
import { screen, within } from '@testing-library/react';
import { ClipboardCheck } from 'lucide-react';
import { renderPage } from '../../render';
import { VisitPanelBar } from '../../../components/encounters/VisitPanelBar';
import { switchLanguage } from '../../setup';

/**
 * Owner walk 2026-12-25: on the *Diagnosis* tab of a visit the count painted in the gap beside the pill instead of inside it. That section is the
 * one carrying two indicators - its own icon and the completion tick - and every child of the button's flex line was as wide as its content, so
 * the line overflowed a pill whose width the bar fixes. jsdom has no layout, so the classes are the only record of who gives way: the label
 * shrinks and truncates, the icons and the count never do.
 */
describe('<VisitPanelBar> — a section with two indicators and a count', () => {
  beforeEach(async () => {
    await switchLanguage('en');
  });

  const panels = [
    { id: 'history', label: 'Visits', icon: <span data-testid="icon-history" />, done: false, count: 3 },
    { id: 'diagnosis', label: 'Diagnosis', icon: <ClipboardCheck data-testid="icon-diagnosis" />, done: true, count: 1 },
  ];

  it('keeps both indicators and the count, and lets only the label give way', () => {
    renderPage(<VisitPanelBar panels={panels} active="diagnosis" onSelect={() => undefined} />);
    const diagnosis = within(screen.getByTestId('step-bar')).getAllByRole('button')[1];

    // Both indicators survive: the section's own icon and the completion tick say different things.
    expect(diagnosis.querySelector('[data-testid="icon-diagnosis"]')).not.toBeNull();
    expect(diagnosis.querySelectorAll('svg').length).toBe(2);

    // The label is the only child that may shrink, so the count cannot leave the pill.
    const label = screen.getByText('Diagnosis');
    expect(label).toHaveClass('min-w-0');
    expect(label).toHaveClass('truncate');

    const count = within(diagnosis).getByText('1');
    expect(count).toHaveClass('shrink-0');
  });
});
