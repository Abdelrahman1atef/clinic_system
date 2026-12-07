import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as catalogApi from '../../api/clinical-catalog';
import * as textSuggestionsApi from '../../api/text-suggestions';
import AdminClinicalContent from '../../pages/AdminClinicalContent';
import { adminUser } from '../mocks/api';
import { renderPage } from '../render';
import { switchLanguage } from '../setup';

vi.mock('../../api/clinical-catalog');
vi.mock('../../api/text-suggestions', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../api/text-suggestions')>()),
  manage: vi.fn().mockResolvedValue([]),
}));

describe('clinical content settings', () => {
  beforeEach(() => {
    vi.mocked(catalogApi.list).mockReset().mockResolvedValue({ items: [], total: 0, limit: 25, page: 1 });
    vi.mocked(textSuggestionsApi.manage).mockReset().mockResolvedValue([]);
  });

  it('switches the catalogue table in place and hides tabs without the corresponding permission', async () => {
    await switchLanguage('en');
    renderPage(<AdminClinicalContent />, {
      user: { ...adminUser, permissions: ['clinical_catalog:read'] },
    });

    expect(screen.queryByRole('tab', { name: 'Chief complaint' })).toBeNull();
    expect(screen.queryByRole('tab', { name: 'Services' })).toBeNull();
    await within(screen.getByRole('tabpanel', { name: 'Sign' })).findByRole('table');
    expect(catalogApi.list).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'sign' }));

    const allergies = screen.getByRole('tab', { name: 'Allergies' });
    await userEvent.click(allergies);
    const panel = screen.getByRole('tabpanel', { name: 'Allergies' });
    await within(panel).findByRole('table');
    expect(allergies).toHaveAttribute('aria-selected', 'true');
    expect(screen.getAllByRole('table')).toHaveLength(1);
    expect(catalogApi.list).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'allergy' }));
  });

  it('shows the translated management page and options in Arabic', async () => {
    await switchLanguage('ar');
    renderPage(<AdminClinicalContent />, {
      user: { ...adminUser, permissions: ['clinical_catalog:read'] },
    });

    expect(screen.getByRole('heading', { name: 'إدارة محتوى العيادة' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'الحساسية' })).toBeInTheDocument();
    await screen.findByRole('table');
  });
});
