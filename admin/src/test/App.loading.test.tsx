import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { PageLoading } from '../App';

/**
 * 026 (FR-040), #120: a page is its own chunk now, so there is a moment before it arrives. That moment must not be an empty box - inside the
 * console the content area shows the guard's skeleton, and the two screens outside the frame say in words that the page is coming, because a
 * person arriving at the invite link or at MFA enrolment has no other context to read.
 */
describe('the page-loading placeholder', () => {
  it('says so, in words and to a screen reader, when there is no frame around it', () => {
    render(<PageLoading full />);
    const status = screen.getByRole('status');
    expect(status).toHaveTextContent('Loading…');
    expect(status).toHaveAttribute('aria-live', 'polite');
  });

  it('is the guard\'s own skeleton inside the console, where the frame already explains where you are', () => {
    const { container } = render(<PageLoading />);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(container.querySelector('.animate-pulse')).not.toBeNull();
  });
});
