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
  contentUpdates: vi.fn().mockResolvedValue([]),
}));

describe('clinical content settings', () => {
  beforeEach(() => {
    vi.mocked(catalogApi.list).mockReset().mockResolvedValue({ items: [], total: 0, limit: 25, page: 1 });
    vi.mocked(textSuggestionsApi.manage).mockReset().mockResolvedValue([]);
    // #604: the shipped-content card above the tabs reads both packs; nothing to decide in this fixture.
    vi.mocked(textSuggestionsApi.contentUpdates).mockReset().mockResolvedValue([]);
    vi.mocked(catalogApi.contentUpdates).mockReset().mockResolvedValue([]);
  });

  it('shows every reference tab and switches the catalogue table in place without edit grants', async () => {
    await switchLanguage('en');
    renderPage(<AdminClinicalContent />, {
      route: '/admin/clinical-content?tab=sign',
      path: '/admin/clinical-content',
      user: { ...adminUser, permissions: ['clinical_catalog:read', 'text_suggestions:write', 'services:read'] },
    });

    expect(screen.getByRole('tab', { name: 'Chief complaint' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Services' })).toBeInTheDocument();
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
      user: { ...adminUser, permissions: ['clinical_catalog:read', 'text_suggestions:write', 'services:read'] },
    });

    expect(screen.getByRole('heading', { name: 'إدارة محتوى العيادة' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'الحساسية' })).toBeInTheDocument();
    await screen.findByRole('table');
  });
});
