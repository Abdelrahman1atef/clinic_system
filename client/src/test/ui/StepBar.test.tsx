import { describe, it, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StepBar } from '../../components/ui';

const steps = [
  { id: 'a', label: 'Alpha', done: true },
  { id: 'b', label: 'Beta', done: false },
  { id: 'c', label: 'Gamma', done: false },
];

describe('<StepBar>', () => {
  it('is a labelled nav with an ordered list of steps', () => {
    render(<StepBar label="Visit steps" steps={steps} current="b" onSelect={() => undefined} />);
    const nav = screen.getByRole('navigation', { name: 'Visit steps' });
    expect(within(nav).getByRole('list')).toBeInTheDocument();
    expect(within(nav).getAllByRole('listitem')).toHaveLength(3);
  });

  it('marks only the current step with aria-current="step"', () => {
    render(<StepBar label="x" steps={steps} current="b" onSelect={() => undefined} />);
    const current = document.querySelectorAll('[aria-current="step"]');
    expect(current).toHaveLength(1);
    expect(current[0]).toHaveAttribute('data-step', 'b');
  });

  it('shows a tick with hidden text for done steps and the number for the others', () => {
    render(<StepBar label="x" steps={steps} current={null} onSelect={() => undefined} />);
    const done = document.querySelector('[data-step="a"]') as HTMLElement;
    expect(within(done).getByText('Completed')).toHaveClass('sr-only');
    expect(within(done).queryByText('1')).toBeNull();
    const open = document.querySelector('[data-step="c"]') as HTMLElement;
    expect(within(open).getByText('3')).toBeInTheDocument();
    expect(within(open).queryByText('Completed')).toBeNull();
  });

  it('calls onSelect with the step id on click', async () => {
    const onSelect = vi.fn();
    render(<StepBar label="x" steps={steps} current="a" onSelect={onSelect} />);
    await userEvent.click(screen.getByRole('button', { name: /Gamma/ }));
    expect(onSelect).toHaveBeenCalledWith('c');
  });

  it('renders under dir="rtl"', () => {
    render(
      <div dir="rtl">
        <StepBar label="x" steps={steps} current="a" onSelect={() => undefined} />
      </div>
    );
    expect(screen.getByTestId('step-bar').closest('[dir="rtl"]')).not.toBeNull();
    expect(screen.getAllByRole('button')).toHaveLength(3);
  });
});
