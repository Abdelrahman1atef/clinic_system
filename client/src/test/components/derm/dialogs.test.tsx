import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { dermApi, type Consent, type Lesion } from '../../../api/derm';
import { LesionDialog } from '../../../components/derm/LesionDialog';
import { PhotoUploadDialog } from '../../../components/derm/PhotoUploadDialog';
import { BiopsyNotifyDialog } from '../../../components/derm/BiopsyDialogs';
import { DermSettingsSection, kindForService } from '../../../components/derm/DermSettingsSection';
import { hubTabsFor } from '../../../components/patients/hub/hubTabs';
import { renderPage } from '../../render';
import { switchLanguage } from '../../setup';

vi.mock('../../../api/derm', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../api/derm')>();
  return {
    ...actual,
    dermApi: {
      createLesion: vi.fn(),
      updateLesion: vi.fn(),
      addPhoto: vi.fn(),
      recordNotified: vi.fn(),
      settings: vi.fn(),
      skin: vi.fn(),
      saveSettings: vi.fn(),
    },
  };
});

const lesion: Lesion = {
  id: 'l1', patient_id: 'p1', number: 3, body_site: 'trunk', side: 'left', view: 'back', pos_x: 0.4, pos_y: 0.3, lesion_type: 'naevus', size_mm: 4,
  colour: null, border: null, distribution: null, note: null, status: 'active', status_on: null, warning_abcde: false, clinical_concern: false,
  first_encounter_id: null, created_by: null, created_at: '2026-10-23T08:00:00.000Z', updated_at: '2026-10-23T08:00:00.000Z',
};

const consent = (over: Partial<Consent> = {}): Consent => ({
  id: 'c1', patient_id: 'p1', clinical_record: true, teaching: false, publication: false, consented_on: '2026-10-01', verbal: false,
  signed_document_id: null, withdrawn_on: null, recorded_by: null, created_at: '2026-10-01T08:00:00.000Z', allows_photos: true, ...over,
});

/** 038 (MVP v1.34 §27): the lesion, photograph, biopsy and settings dialogs; the Skin tab's grant. */
describe('dermatology dialogs', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.clearAllMocks();
  });

  it('asks for the lesion type, then saves the placed lesion with the visit', async () => {
    vi.mocked(dermApi.createLesion).mockResolvedValue(lesion);
    const onSaved = vi.fn();
    renderPage(<LesionDialog patientId="p1" placed={{ body_site: 'trunk', view: 'back', side: 'left', pos_x: 0.4, pos_y: 0.3 }} encounterId="e1" onClose={() => undefined} onSaved={onSaved} />);
    await userEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
    expect(await screen.findByText('Choose the lesion type')).toBeInTheDocument();
    expect(dermApi.createLesion).not.toHaveBeenCalled();
    await userEvent.selectOptions(screen.getByLabelText(/^Type/), 'papule');
    await userEvent.type(screen.getByLabelText('Size (mm)'), '5');
    await userEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(dermApi.createLesion).toHaveBeenCalledWith('p1', expect.objectContaining({ body_site: 'trunk', view: 'back', side: 'left', lesion_type: 'papule', size_mm: 5, encounter_id: 'e1', pos_x: 0.4 }));
  });

  it('needs the verbal consent tick before a photograph when no consent is recorded', async () => {
    vi.mocked(dermApi.addPhoto).mockResolvedValue({} as never);
    const onSaved = vi.fn();
    renderPage(<PhotoUploadDialog lesion={lesion} observations={[]} consent={null} onClose={() => undefined} onSaved={onSaved} />);
    const file = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'lesion.png', { type: 'image/png' });
    await userEvent.upload(screen.getByLabelText(/Photograph/, { selector: 'input' }), file);
    await userEvent.click(screen.getByRole('button', { name: 'Upload' }));
    expect(await screen.findByText(/Confirm the patient's consent first/)).toBeInTheDocument();
    expect(dermApi.addPhoto).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('checkbox', { name: /agreed verbally/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Upload' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    const form = vi.mocked(dermApi.addPhoto).mock.calls[0][1] as FormData;
    expect(form.get('verbal_consent')).toBe('true');
  });

  it('sends no verbal flag under a recorded consent, and blocks uploads after a withdrawal', async () => {
    vi.mocked(dermApi.addPhoto).mockResolvedValue({} as never);
    const { unmount } = renderPage(<PhotoUploadDialog lesion={lesion} observations={[]} consent={consent()} onClose={() => undefined} onSaved={() => undefined} />);
    await userEvent.upload(screen.getByLabelText(/Photograph/, { selector: 'input' }), new File(['x'], 'a.png', { type: 'image/png' }));
    await userEvent.click(screen.getByRole('button', { name: 'Upload' }));
    await waitFor(() => expect(dermApi.addPhoto).toHaveBeenCalled());
    expect((vi.mocked(dermApi.addPhoto).mock.calls[0][1] as FormData).get('verbal_consent')).toBeNull();
    unmount();
    renderPage(<PhotoUploadDialog lesion={lesion} observations={[]} consent={consent({ withdrawn_on: '2026-10-20', allows_photos: false })} onClose={() => undefined} onSaved={() => undefined} />);
    expect(screen.getAllByText(/withdrew photo consent/).length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'Upload' })).toBeDisabled();
  });

  // Audit C4-15 (D11): a recorded refusal blocks the upload and offers no verbal tick - only a new consent lets photographs in.
  it('blocks uploads after a recorded refusal and offers no verbal tick', async () => {
    renderPage(<PhotoUploadDialog lesion={lesion} observations={[]} consent={consent({ clinical_record: false, allows_photos: false })} onClose={() => undefined} onSaved={() => undefined} />);
    expect(screen.getByText(/refused photo consent/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Upload' })).toBeDisabled();
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(dermApi.addPhoto).not.toHaveBeenCalled();
  });

  it('records that the patient was told only once the way is chosen', async () => {
    vi.mocked(dermApi.recordNotified).mockResolvedValue({} as never);
    const onSaved = vi.fn();
    const biopsy = { id: 'b1', lesion_id: 'l1', encounter_id: null, procedure_id: null, taken_on: '2026-10-01', method: 'punch', laboratory: null, specimen_label: null, status: 'resulted', cancel_reason: null, diagnosis: null, margins: 'clear', resulted_on: '2026-10-10', report_document_id: null, patient_informed_on: null, patient_informed_how: null, recorded_by: null, resulted_by: null } as const;
    renderPage(<BiopsyNotifyDialog biopsy={biopsy} onClose={() => undefined} onSaved={onSaved} />);
    await userEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
    expect(await screen.findByText('Choose how the patient was told')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('radio', { name: 'By phone' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(dermApi.recordNotified).toHaveBeenCalledWith('b1', expect.objectContaining({ patient_informed_how: 'phone' }));
  });

  it('asks to save a new procedure before its settings, and guesses the kind from the service', () => {
    renderPage(<DermSettingsSection procedureId={null} patientId="p1" serviceName="Cryotherapy" canWrite />);
    expect(screen.getByText(/Save the procedure first/)).toBeInTheDocument();
    expect(kindForService('Botulinum toxin injection')).toBe('injection');
    expect(kindForService('Cryotherapy')).toBe('cryotherapy');
    expect(kindForService('Renamed service')).toBe('laser');
  });

  it('saves laser settings for a saved procedure with the treated lesions', async () => {
    vi.mocked(dermApi.settings).mockResolvedValue(null);
    vi.mocked(dermApi.skin).mockResolvedValue({ lesions: [{ ...lesion, photo_count: 0, open_biopsy: false, latest_observation: null }], consent: null, counts: { active: 1, flagged: 0, resolved: 0 } });
    vi.mocked(dermApi.saveSettings).mockResolvedValue({} as never);
    renderPage(<DermSettingsSection procedureId="pr1" patientId="p1" serviceName="Laser skin session" canWrite />);
    await userEvent.type(await screen.findByLabelText('Wavelength (nm)'), '755');
    await userEvent.click(await screen.findByRole('checkbox', { name: /#3/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Save settings' }));
    await waitFor(() => expect(dermApi.saveSettings).toHaveBeenCalledWith('pr1', { kind: 'laser', settings: { wavelength_nm: 755 }, lesion_ids: ['l1'] }));
  });
});

describe('the Skin tab', () => {
  it('is offered only with Dermatology Read', () => {
    expect(hubTabsFor((r, a) => r === 'derm_chart' && a === 'read')).toContain('skin');
    expect(hubTabsFor((r) => r === 'dental_chart')).not.toContain('skin');
  });
});
