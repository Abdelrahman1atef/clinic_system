import { describe, it, expect, vi } from 'vitest';
import { screen } from '@testing-library/react';
import { renderPage } from '../../render';
import { LesionList } from '../../../components/derm/LesionList';
import type { SkinLesion } from '../../../api/derm';

/**
 * issue 111: this row had the staff-chat shape - a `Button` as wide as the row inside a `RecordListItem` with no layout class - so the
 * number the row's `::before` draws sat on its own line above the content. jsdom cannot measure the wrap, so the case pins the
 * shape the layout depends on: the row is a flex line and the button fills what the number leaves.
 */
const lesion = (id: string, number: number) =>
  ({ id, number, body_site: 'arm', side: 'left', lesion_type: 'macule', size_mm: 4, status: 'active', photo_count: 0, open_biopsy: false, clinical_concern: false }) as unknown as SkinLesion;

describe('the lesion list rows (issue 111)', () => {
  it('puts each lesion on the same line as its number', () => {
    renderPage(<LesionList lesions={[lesion('l1', 1), lesion('l2', 2)]} onSelect={vi.fn()} />);
    const row = screen.getAllByRole('button')[0].closest('li');
    expect(row).toHaveClass('record-list-item');
    expect(row?.className).toContain('flex');
    expect(row?.className).toContain('gap-ds-1');
    const button = screen.getAllByRole('button')[0];
    expect(button.className).toContain('flex-1');
    expect(button.className).not.toContain('w-full');
  });
});
