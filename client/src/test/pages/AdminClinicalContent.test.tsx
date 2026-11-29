import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import AdminClinicalContent from '../../pages/AdminClinicalContent';
import { adminUser } from '../mocks/api';
import { renderPage } from '../render';
import { switchLanguage } from '../setup';

describe('clinical content settings', () => {
  it('links to the allergy editor and hides editors without the corresponding permission', async () => {
    await switchLanguage('en');
    renderPage(<AdminClinicalContent />, {
      user: { ...adminUser, permissions: ['clinical_catalog:read'] },
    });

    expect(screen.getByRole('link', { name: 'Allergies' })).toHaveAttribute('href', '/admin/clinical-catalog?kind=allergy');
    expect(screen.queryByRole('link', { name: 'Chief complaint' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Services' })).toBeNull();
  });

  it('shows the translated management page and options in Arabic', async () => {
    await switchLanguage('ar');
    renderPage(<AdminClinicalContent />, {
      user: { ...adminUser, permissions: ['clinical_catalog:read'] },
    });

    expect(screen.getByRole('heading', { name: 'إدارة الخيارات السريرية' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'الحساسية' })).toBeInTheDocument();
  });
});
