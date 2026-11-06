import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { VisitStatementButton } from '../../../components/billing/VisitStatementButton';
import * as documentsApi from '../../../api/documents';
import * as reportEventsApi from '../../../api/report-events';
import * as statementPdf from '../../../components/billing/statementPdf';
import { renderPage } from '../../render';
import { switchLanguage } from '../../setup';
import { adminUser } from '../../mocks/api';

vi.mock('../../../api/documents');
vi.mock('../../../api/report-events');
vi.mock('../../../api/organizations', () => ({ fetchLogo: vi.fn().mockRejectedValue(new Error('no logo')) }));
vi.mock('../../../components/billing/statementPdf', () => ({ buildPatientStatementBlob: vi.fn().mockResolvedValue(new Blob(['pdf'], { type: 'application/pdf' })) }));

const patient = { id: 'p1', patient_number: 'P-00001', first_name: 'Sara', last_name: 'Ali' };
const org = { id: 'org1', name: 'Clinic', name_ar: null, currency: 'SAR' };
const reader = {
  ...adminUser,
  permissions: [...adminUser.permissions, 'invoices:read'],
  scopes: { ...adminUser.scopes, 'invoices:read': 'all' },
  organization: org,
};
const withoutInvoices = { ...adminUser, permissions: adminUser.permissions.filter((p) => p !== 'invoices:read'), organization: org };

/** v1.63.11 (MVP §12 rule 45): *Patient statement* in the visit's billing area, with this visit's row marked. */
describe('<VisitStatementButton>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(reportEventsApi.recordReportEvent).mockReset().mockResolvedValue(undefined);
    vi.mocked(documentsApi.upload).mockReset().mockResolvedValue({ id: 'doc1' } as unknown as documentsApi.DocumentDto);
    vi.mocked(statementPdf.buildPatientStatementBlob).mockClear();
  });

  it('shows the button to a reader of invoices on a visit that is not cancelled', () => {
    renderPage(<VisitStatementButton patient={patient} encounterId="e1" />, { user: reader as typeof adminUser });
    expect(screen.getByRole('button', { name: 'Patient statement' })).toBeInTheDocument();
  });

  it('shows nothing without Invoices Read, and nothing on a cancelled visit', () => {
    const first = renderPage(<VisitStatementButton patient={patient} encounterId="e1" />, { user: withoutInvoices as typeof adminUser });
    expect(screen.queryByRole('button', { name: 'Patient statement' })).toBeNull();
    first.unmount();
    renderPage(<VisitStatementButton patient={patient} encounterId="e1" cancelled />, { user: reader as typeof adminUser });
    expect(screen.queryByRole('button', { name: 'Patient statement' })).toBeNull();
  });

  it("builds the patient's statement with this visit marked, records the print and files it under the visit", async () => {
    const user = userEvent.setup();
    renderPage(<VisitStatementButton patient={patient} encounterId="e1" />, { user: reader as typeof adminUser });
    await user.click(screen.getByRole('button', { name: 'Patient statement' }));
    await user.click(await screen.findByText(/save to documents/i));
    await waitFor(() => expect(documentsApi.upload).toHaveBeenCalled());
    expect(statementPdf.buildPatientStatementBlob).toHaveBeenCalledWith(expect.objectContaining({ patient, highlightVisitId: 'e1', language: 'en', organization: expect.objectContaining({ id: 'org1' }) }));
    expect(reportEventsApi.recordReportEvent).toHaveBeenCalledWith(expect.objectContaining({ kind: 'statement', patient_id: 'p1', format: 'pdf' }));
    const form = vi.mocked(documentsApi.upload).mock.calls[0][0] as FormData;
    expect(form.get('encounter_id')).toBe('e1');
    expect(form.get('patient_id')).toBe('p1');
  });
});
