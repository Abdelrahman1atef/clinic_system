import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { Avatar, PersonFigure } from '../src';

describe('<Avatar> gender', () => {
  it('shows a symbol instead of initials for male and female', () => {
    const male = render(<Avatar name="Omar Ali" gender="male" />);
    expect(male.container.querySelector('svg')).not.toBeNull();
    expect(male.container.textContent).toBe('');
    const female = render(<Avatar name="Sara Ali" gender="female" />);
    expect(female.container.querySelector('svg')).not.toBeNull();
  });

  it('keeps the initials when the gender is other or unknown', () => {
    const other = render(<Avatar name="Sara Ali" gender="other" />);
    expect(other.container.textContent).toBe('SA');
    const none = render(<Avatar name="Omar Ali" />);
    expect(none.container.textContent).toBe('OA');
  });
});

/**
 * 048 (MVP v1.46 §7 rule 12, `gender` row): the man and woman figures are one kit export — the Male / Female buttons
 * and every patient picture without a photo draw the same shapes, decorative (the label or the name says who it is).
 */
describe('<PersonFigure>', () => {
  it.each(['male', 'female'] as const)('keeps the %s figure decorative and out of keyboard navigation', (gender) => {
    const { container } = render(<PersonFigure gender={gender} className="h-5 w-5" />);
    const svg = container.querySelector('svg');
    expect(svg).not.toBeNull();
    expect(svg).toHaveAttribute('aria-hidden', 'true');
    expect(svg).toHaveAttribute('focusable', 'false');
    expect(svg).toHaveAttribute('fill', 'currentColor');
    expect(svg).toHaveClass('h-5', 'w-5');
  });

  it('draws a different figure for a woman than for a man', () => {
    const male = render(<PersonFigure gender="male" />).container.innerHTML;
    const female = render(<PersonFigure gender="female" />).container.innerHTML;
    expect(male).not.toBe(female);
  });

  it('is the figure the avatar shows', () => {
    for (const gender of ['male', 'female'] as const) {
      const figure = render(<PersonFigure gender={gender} />).container.querySelector('svg');
      const avatar = render(<Avatar name="Omar Ali" gender={gender} />).container.querySelector('svg');
      expect(avatar?.innerHTML).toBe(figure?.innerHTML);
    }
  });
});
