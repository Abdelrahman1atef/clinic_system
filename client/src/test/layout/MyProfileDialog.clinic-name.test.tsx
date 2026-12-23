import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, screen } from '@testing-library/react';
import MyProfileDialog from '../../layout/MyProfileDialog';
import * as usersApi from '../../api/users';
import * as imagesApi from '../../api/images';
import { renderPage } from '../render';
import { doctorUser } from '../mocks/api';
import { switchLanguage } from '../setup';
import { clinicName } from '../../utils/names';

vi.mock('../../api/users');
vi.mock('../../api/images', () => ({ fetchImage: vi.fn() }));

const withClinic = (name: string, name_ar: string | null) => ({
  ...doctorUser,
  organization: { id: 'org1', name, name_ar },
});

const show = async (language: 'ar' | 'en', user: ReturnType<typeof withClinic>) => {
  await act(() => switchLanguage(language));
  const view = renderPage(<MyProfileDialog open onClose={vi.fn()} />, { user });
  return view;
};

afterEach(() => act(() => switchLanguage('en')));

/**
 * The clinic's name is shown whatever language the interface is in: the Arabic name in an Arabic interface, the English one otherwise, and - when the clinic was
 * only ever named in one language - the other language's name rather than a blank. A clinic named in Arabic only used to print nothing in the profile.
 */
describe('<MyProfileDialog> the clinic name', () => {
  it('shows an Arabic-only clinic by its Arabic name in the Arabic interface', async () => {
    await show('ar', withClinic('', 'عيادة النور'));
    expect(await screen.findByText('عيادة النور')).toBeInTheDocument();
  });

  it('shows an Arabic-only clinic by its Arabic name in the English interface too', async () => {
    await show('en', withClinic('', 'عيادة النور'));
    expect(await screen.findByText('عيادة النور')).toBeInTheDocument();
  });

  it('shows an English-only clinic by its English name in both interfaces', async () => {
    const ar = await show('ar', withClinic('El Nour Clinic', null));
    expect(await screen.findByText('El Nour Clinic')).toBeInTheDocument();
    ar.unmount();
    await show('en', withClinic('El Nour Clinic', null));
    expect(await screen.findByText('El Nour Clinic')).toBeInTheDocument();
  });

  it('shows the interface language’s name when the clinic has both', async () => {
    const both = withClinic('El Nour Clinic', 'عيادة النور');
    const ar = await show('ar', both);
    expect(await screen.findByText('عيادة النور')).toBeInTheDocument();
    ar.unmount();
    await show('en', both);
    expect(await screen.findByText('El Nour Clinic')).toBeInTheDocument();
  });
});

describe('clinicName', () => {
  it('falls back to the other language rather than printing nothing', () => {
    expect(clinicName('', 'عيادة', 'en')).toBe('عيادة');
    expect(clinicName('Clinic', null, 'ar')).toBe('Clinic');
    expect(clinicName('Clinic', 'عيادة', 'ar')).toBe('عيادة');
    expect(clinicName('Clinic', 'عيادة', 'en')).toBe('Clinic');
    expect(clinicName('  ', '  ', 'en')).toBe('');
  });
});
