import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import MyProfileDialog from '../../layout/MyProfileDialog';
import * as usersApi from '../../api/users';
import * as imagesApi from '../../api/images';
import { clearImageCache } from '../../components/imageStore';
import { renderPage } from '../render';
import { doctorUser, makeApiError } from '../mocks/api';

vi.mock('../../api/users');
vi.mock('../../api/images', () => ({ fetchImage: vi.fn() }));

const png = (bytes = 10) => new File([new Uint8Array(bytes)], 'me.png', { type: 'image/png' });
const pick = (file: File) => fireEvent.change(screen.getByTestId('my_photo-input'), { target: { files: [file] } });

const me = { ...doctorUser, employee_number: 'EMP-001', avatar_url: '/users/u2/avatar?v=aaa' };

/** 021 US18 (FR-116; MVP v1.16 §6 rule 13): *My profile* lets the user change their own photo. */
describe('<MyProfileDialog> — own photo', () => {
  beforeEach(() => {
    clearImageCache();
    vi.mocked(usersApi.uploadMyAvatar).mockReset().mockResolvedValue({ ...me, avatar_url: '/users/u2/avatar?v=bbb' } as unknown as usersApi.User);
    vi.mocked(imagesApi.fetchImage).mockReset().mockResolvedValue(new Blob(['img'], { type: 'image/png' }));
    let n = 0;
    URL.createObjectURL = vi.fn(() => `blob:me-${++n}`);
    URL.revokeObjectURL = vi.fn();
  });

  it('lets a provider manage their own saved stamp', async () => {
    vi.mocked(usersApi.getMyDocumentAssets).mockResolvedValue({ signature: false, stamp: false });
    vi.mocked(usersApi.uploadMyDocumentAsset).mockResolvedValue({ signature: false, stamp: true });
    vi.mocked(usersApi.removeMyDocumentAsset).mockResolvedValue({ signature: false, stamp: false });
    renderPage(<MyProfileDialog open onClose={vi.fn()} />, { user: { ...me, is_provider: true } });
    fireEvent.click(screen.getByRole('button', { name: 'Manage signature and stamp' }));
    await screen.findByText('Stamp');
    const file = png();
    fireEvent.change(screen.getByTestId('provider_stamp-input'), { target: { files: [file] } });
    expect(await screen.findByRole('button', { name: 'Remove' })).toBeInTheDocument();
    expect(usersApi.uploadMyDocumentAsset).toHaveBeenCalledWith('stamp', file);
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull());
    expect(usersApi.removeMyDocumentAsset).toHaveBeenCalledWith('stamp');
  });

  it('shows the photo and the employee number, uploads a new photo and keeps it in the session', async () => {
    renderPage(<MyProfileDialog open onClose={vi.fn()} />, { route: '/dashboard', path: '/dashboard', user: me });
    await waitFor(() => expect(screen.getByRole('img', { name: 'Dina Doctor' })).toHaveAttribute('src', 'blob:me-1'));
    expect(screen.getByText('EMP-001')).toBeInTheDocument();

    const file = png();
    pick(file);
    await waitFor(() => expect(usersApi.uploadMyAvatar).toHaveBeenCalledWith(file));
    expect(await screen.findByText('Photo saved')).toBeInTheDocument();
    // 026 (D2): the updated avatar lives only in the in-memory session now — proven by the re-fetch with the new
    // URL (there is no page-storage copy to inspect any more).
    await waitFor(() => expect(imagesApi.fetchImage).toHaveBeenLastCalledWith('/users/u2/avatar?v=bbb'));
  });

  it('refuses another format before sending it, and shows the server’s refusal', async () => {
    renderPage(<MyProfileDialog open onClose={vi.fn()} />, { route: '/dashboard', path: '/dashboard', user: me });
    pick(new File(['GIF89a'], 'me.gif', { type: 'image/gif' }));
    expect(await screen.findByText('The photo must be a JPEG or PNG image')).toBeInTheDocument();
    expect(usersApi.uploadMyAvatar).not.toHaveBeenCalled();

    vi.mocked(usersApi.uploadMyAvatar).mockRejectedValue(makeApiError(422, 'The image is larger than 2 MB'));
    pick(png());
    expect(await screen.findByText('The image is larger than 2 MB')).toBeInTheDocument();
  });
});
