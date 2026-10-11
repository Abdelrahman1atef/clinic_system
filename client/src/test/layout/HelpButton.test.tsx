import { describe, it, expect } from 'vitest';
import { screen } from '@testing-library/react';
import { Route } from 'react-router-dom';
import HelpButton from '../../components/help/HelpButton';
import { renderPage } from '../render';

/** 026 (D19, FR-054): reachable in one click, carrying the screen it was opened from. */
describe('<HelpButton>', () => {
  it('links to /help with the current pathname as ?from=', () => {
    renderPage(<HelpButton />, { route: '/patients/new', path: '/patients/new' });
    const link = screen.getByRole('link', { name: 'Help' });
    expect(link).toHaveAttribute('href', `/help?from=${encodeURIComponent('/patients/new')}`);
  });

  it('carries the same pathname on a nested screen', () => {
    renderPage(<HelpButton />, { route: '/patients/p1/edit', path: '/patients/:id/edit', extraRoutes: <Route path="/other" element={<p>other</p>} /> });
    const link = screen.getByRole('link', { name: 'Help' });
    expect(link).toHaveAttribute('href', `/help?from=${encodeURIComponent('/patients/p1/edit')}`);
  });
});
