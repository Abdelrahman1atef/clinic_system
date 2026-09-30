import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { Avatar } from '../../components/ui';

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
