import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Textarea } from '../src/Textarea';
import { Button } from '../src/Button';

describe('<Textarea>', () => {
  it('links the label to the control and shows the required marker', () => {
    render(<Textarea label="Notes" name="notes" required />);
    expect(screen.getByRole('textbox', { name: /Notes/ })).toHaveAttribute('id', 'notes');
    expect(screen.getByText('*')).toBeInTheDocument();
  });

  // 040 (MVP v1.36 §3 S2): an action on the label row — the clinic app's *Suggestions* button.
  it('puts a label action on the label row, the label still naming the control', () => {
    render(<Textarea label="Notes" name="notes" labelAction={<Button size="sm">Suggestions</Button>} />);
    const label = screen.getByText('Notes');
    const action = screen.getByRole('button', { name: 'Suggestions' });
    expect(label.tagName).toBe('LABEL');
    expect(label.parentElement).toBe(action.parentElement?.parentElement);
    expect(screen.getByRole('textbox', { name: 'Notes' })).toBeInTheDocument();
  });

  it('shows the action without a visible label (a field named by aria-label)', () => {
    render(<Textarea aria-label="Chief complaint" name="cc" labelAction={<Button size="sm">Suggestions</Button>} />);
    expect(screen.getByRole('button', { name: 'Suggestions' })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Chief complaint' })).toBeInTheDocument();
    expect(document.querySelector('label')).toBeNull();
  });

  it('renders no label row wrapper without an action', () => {
    const { container } = render(<Textarea label="Notes" name="notes" />);
    expect(container.querySelector('label')?.parentElement).toBe(container.firstElementChild);
  });
});
