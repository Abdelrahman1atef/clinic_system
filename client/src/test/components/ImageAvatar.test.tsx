import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { ImageAvatar } from '../../components/ImageAvatar';
import { clearImageCache, invalidateImage } from '../../components/imageStore';
import * as imagesApi from '../../api/images';
import { makeApiError } from '../mocks/api';

vi.mock('../../api/images', () => ({ fetchImage: vi.fn() }));

/**
 * 021 US18 (FR-114, FR-116; MVP v1.16 §7 rule 12): a person's photo on every card — fetched through the API client (it
 * needs the session), kept for the session, and the initials when there is none or it cannot be read.
 */
describe('<ImageAvatar>', () => {
  beforeEach(() => {
    clearImageCache();
    vi.mocked(imagesApi.fetchImage).mockReset().mockResolvedValue(new Blob(['png'], { type: 'image/png' }));
    let n = 0;
    URL.createObjectURL = vi.fn(() => `blob:photo-${++n}`);
    URL.revokeObjectURL = vi.fn();
  });

  it('shows the initials and asks for nothing when the person has no photo', () => {
    render(<ImageAvatar src={null} name="Sara Ali" />);
    expect(screen.getByRole('img', { name: 'Sara Ali' })).toHaveTextContent('SA');
    expect(imagesApi.fetchImage).not.toHaveBeenCalled();
  });

  it('shows the photo once it is fetched, initials meanwhile', async () => {
    render(<ImageAvatar src="/patients/p1/photo?v=abc" name="Sara Ali" />);
    expect(screen.getByRole('img', { name: 'Sara Ali' })).toHaveTextContent('SA');
    await waitFor(() => expect(screen.getByRole('img', { name: 'Sara Ali' })).toHaveAttribute('src', 'blob:photo-1'));
    expect(imagesApi.fetchImage).toHaveBeenCalledWith('/patients/p1/photo?v=abc');
  });

  it('falls back to the initials when the photo cannot be read', async () => {
    vi.mocked(imagesApi.fetchImage).mockRejectedValue(makeApiError(404, 'The patient has no photo'));
    render(<ImageAvatar src="/patients/p2/photo?v=abc" name="Omar Hasan" />);
    await waitFor(() => expect(imagesApi.fetchImage).toHaveBeenCalled());
    expect(screen.getByRole('img', { name: 'Omar Hasan' })).toHaveTextContent('OH');
    expect(screen.getByRole('img', { name: 'Omar Hasan' })).not.toHaveAttribute('src');
  });

  // 048 (MVP v1.46 §7 rule 12): a male or female patient without a photo shows the man or woman figure, not initials.
  it('shows the gender figure instead of the initials when there is no photo', () => {
    render(<ImageAvatar src={null} name="Sara Ali" gender="female" />);
    const avatar = screen.getByRole('img', { name: 'Sara Ali' });
    expect(avatar.querySelector('svg')).not.toBeNull();
    expect(avatar.textContent).toBe('');
    expect(imagesApi.fetchImage).not.toHaveBeenCalled();
  });

  it('shows the figure while the photo loads and when it cannot be read; the photo replaces it once fetched', async () => {
    render(<ImageAvatar src="/patients/p3/photo?v=abc" name="Omar Ali" gender="male" />);
    expect(screen.getByRole('img', { name: 'Omar Ali' }).querySelector('svg')).not.toBeNull();
    await waitFor(() => expect(screen.getByRole('img', { name: 'Omar Ali' })).toHaveAttribute('src', 'blob:photo-1'));

    vi.mocked(imagesApi.fetchImage).mockRejectedValue(makeApiError(404, 'The patient has no photo'));
    render(<ImageAvatar src="/patients/p4/photo?v=abc" name="Huda Saleh" gender="female" />);
    await waitFor(() => expect(imagesApi.fetchImage).toHaveBeenCalledWith('/patients/p4/photo?v=abc'));
    expect(screen.getByRole('img', { name: 'Huda Saleh' }).querySelector('svg')).not.toBeNull();
    expect(screen.getByRole('img', { name: 'Huda Saleh' })).not.toHaveAttribute('src');
  });

  it('keeps the initials for a gender that is other or not recorded', () => {
    render(
      <>
        <ImageAvatar src={null} name="Sami Noor" gender="other" />
        <ImageAvatar src={null} name="Lina Saad" gender={null} />
      </>
    );
    expect(screen.getByRole('img', { name: 'Sami Noor' })).toHaveTextContent('SN');
    expect(screen.getByRole('img', { name: 'Lina Saad' })).toHaveTextContent('LS');
    expect(screen.getByRole('img', { name: 'Lina Saad' }).querySelector('svg')).toBeNull();
  });

  it('fetches a photo once per session for every card that shows it; a replaced photo is fetched again', async () => {
    const { rerender } = render(
      <>
        <ImageAvatar src="/users/u2/avatar?v=1" name="Dina Doctor" />
        <ImageAvatar src="/users/u2/avatar?v=1" name="Dina Doctor" size="lg" />
      </>
    );
    await waitFor(() => expect(screen.getAllByRole('img', { name: 'Dina Doctor' })[1]).toHaveAttribute('src', 'blob:photo-1'));
    expect(imagesApi.fetchImage).toHaveBeenCalledTimes(1);

    invalidateImage('/users/u2/avatar?v=1');
    rerender(<ImageAvatar src="/users/u2/avatar?v=2" name="Dina Doctor" />);
    await waitFor(() => expect(screen.getByRole('img', { name: 'Dina Doctor' })).toHaveAttribute('src', 'blob:photo-2'));
    expect(imagesApi.fetchImage).toHaveBeenLastCalledWith('/users/u2/avatar?v=2');
  });
});
