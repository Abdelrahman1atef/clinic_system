import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DocumentsMenu } from '../../../components/visit-documents/DocumentsMenu';
import { documentsMenuItems } from '../../../components/visit-documents/visitDocuments';
import { renderPage } from '../../render';
import { switchLanguage } from '../../setup';
import { holding } from './fixtures';

/** v1.63.14 (MVP §29 VD12): documents and the visit-scoped Egyptian rest recommendation. */
describe('<DocumentsMenu>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
  });

  const open = async (pairs: string[], onChoose = vi.fn()) => {
    renderPage(<DocumentsMenu onChoose={onChoose} />, { user: holding(...pairs) });
    await userEvent.click(screen.getByRole('button', { name: 'Documents' }));
    return { menu: screen.getByRole('menu'), onChoose };
  };

  it('offers the review notice, the medical report and the detailed report to a doctor (print, read, encounters read)', async () => {
    const { menu, onChoose } = await open(['visit_documents:read', 'visit_documents:print', 'encounters:read']);
    expect(within(menu).getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['Review notice', 'Medical report', 'Detailed report']);
    await userEvent.click(within(menu).getByRole('menuitem', { name: 'Medical report' }));
    expect(onChoose).toHaveBeenCalledWith('medical_report');
  });

  it('keeps the review notice for Visit Documents Print and the detailed report for Encounters Read', async () => {
    const { menu } = await open(['visit_documents:read']);
    expect(within(menu).getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['Medical report']);
  });

  it('shows a print-only member (the receptionist) the review notice and the medical report, not the detailed report', async () => {
    const { menu } = await open(['visit_documents:print']);
    expect(within(menu).getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['Review notice', 'Medical report']);
  });

  it('has no button without Visit Documents Read or Print, whatever else is held', () => {
    renderPage(<DocumentsMenu onChoose={vi.fn()} />, { user: holding('encounters:read', 'visit_documents:write') });
    expect(screen.queryByRole('button', { name: 'Documents' })).toBeNull();
  });

  it('offers the rest recommendation only when the visit row reports availability and the reader has Read', async () => {
    renderPage(<DocumentsMenu restAvailable onChoose={vi.fn()} />, { user: holding('visit_documents:read') });
    await userEvent.click(screen.getByRole('button', { name: 'Documents' }));
    expect(await screen.findByRole('menuitem', { name: 'Medical rest recommendation' })).toBeInTheDocument();
  });

  it('does not offer the rest recommendation to a print-only member', async () => {
    renderPage(<DocumentsMenu restAvailable onChoose={vi.fn()} />, { user: holding('visit_documents:print') });
    await userEvent.click(screen.getByRole('button', { name: 'Documents' }));
    expect(screen.queryByRole('menuitem', { name: 'Medical rest recommendation' })).toBeNull();
  });

  it('names the visit on a row button', async () => {
    renderPage(<DocumentsMenu iconOnly ariaLabel="Documents of visit ENC-00001" onChoose={vi.fn()} />, { user: holding('visit_documents:read') });
    expect(screen.getByRole('button', { name: 'Documents of visit ENC-00001' })).toBeInTheDocument();
  });
});

describe('documentsMenuItems', () => {
  const canOf = (...pairs: string[]) => (resource: string, action: string) => pairs.includes(`${resource}:${action}`);

  it('is empty without Read or Print and gates the rest recommendation by Read', () => {
    expect(documentsMenuItems(canOf())).toEqual([]);
    expect(documentsMenuItems(canOf('encounters:read'))).toEqual([]);
    const all = documentsMenuItems(canOf('visit_documents:read', 'visit_documents:print', 'encounters:read'));
    expect(all).toEqual(['review_notice', 'medical_report', 'detailed_report']);
    expect(documentsMenuItems(canOf('visit_documents:read'), true)).toEqual(['medical_report', 'medical_rest_recommendation']);
    expect(documentsMenuItems(canOf('visit_documents:print'), true)).toEqual(['review_notice', 'medical_report']);
  });
});
