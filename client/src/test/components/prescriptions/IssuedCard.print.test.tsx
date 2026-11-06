import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { IssuedCard } from '../../../components/prescriptions/IssuedCard';
import { printPrescription } from '../../../components/prescriptions/print';
import { ApiError } from '../../../api/client';
import { renderPage } from '../../render';
import { switchLanguage } from '../../setup';
import { issued, letterhead } from './fixtures';

vi.mock('../../../components/prescriptions/print', () => ({
  printPrescription: vi.fn(async () => undefined),
  prescriptionPdf: vi.fn(async () => new Blob()),
  prescriptionFileName: () => 'prescription.pdf',
}));

const card = () =>
  renderPage(<IssuedCard prescription={issued({ id: 'rx1' })} letterhead={letterhead} canPrint canWrite={false} windowOpen={false} onCancel={() => undefined} onCorrect={() => undefined} />);

/** 062 (FR-051): the issued prescription's Print never fails silently. */
describe('<IssuedCard> print', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(printPrescription).mockReset().mockResolvedValue(undefined);
  });

  it('prints the prescription on a click', async () => {
    card();
    await userEvent.click(screen.getByRole('button', { name: 'Print' }));
    await waitFor(() => expect(printPrescription).toHaveBeenCalledTimes(1));
  });

  it('shows an error toast with the reference when the print fails', async () => {
    vi.mocked(printPrescription).mockRejectedValueOnce(new ApiError(500, 'boom', {}, undefined, 'ref-rx'));
    card();
    await userEvent.click(screen.getByRole('button', { name: 'Print' }));
    expect(await screen.findByText('Could not produce the report (ref-rx)')).toBeInTheDocument();
  });
});
