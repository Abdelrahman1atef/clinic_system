import { describe, it, expect } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route } from 'react-router-dom';
import Help from '../../pages/Help';
import { renderPage } from '../render';
import { adminUser } from '../mocks/api';
import { switchLanguage } from '../setup';

const receptionist = { ...adminUser, roles: ['receptionist'], permissions: [] };
const accountant = { ...adminUser, roles: ['accountant'], permissions: [] };

const renderHelp = (opts: Parameters<typeof renderPage>[1] = {}) =>
  renderPage(<Help />, {
    route: '/help',
    path: '/help',
    extraRoutes: <Route path="/help/:topicId" element={<Help />} />,
    ...opts,
  });

/** 026 (R29, D19, FR-054/FR-055/FR-056, T074): the guide — role-filtered list, the current screen's topic
 * first, search, a topic's numbered steps, and the support contact (hidden when none is configured). */
describe('<Help>', () => {
  it('lists only the signed-in role\'s own tasks under "Your tasks"', async () => {
    renderHelp({ user: accountant });
    await waitFor(() => expect(screen.getByText('Read the cash summary')).toBeInTheDocument());
    expect(screen.getByText('Issue an invoice')).toBeInTheDocument();
    // An Owner/Admin-only setup task never shows for an Accountant.
    expect(screen.queryByText('Set up rooms and working hours')).toBeNull();
  });

  it('puts the current screen\'s topic first and marks it, from ?from=', async () => {
    renderHelp({ user: receptionist, route: '/help?from=%2Fpatients%2Fnew' });
    await waitFor(() => expect(screen.getByText('Register a patient')).toBeInTheDocument());
    const items = screen.getAllByRole('listitem');
    expect(items[0]).toHaveTextContent('Register a patient');
    expect(items[0]).toHaveTextContent('This screen');
  });

  it('search narrows the list to matching titles/summaries', async () => {
    renderHelp({ user: receptionist });
    await waitFor(() => expect(screen.getByText('Book an appointment')).toBeInTheDocument());
    await userEvent.type(screen.getByLabelText('Search the guide'), 'payment reminder');
    expect(screen.getByText('Send a payment reminder')).toBeInTheDocument();
    expect(screen.queryByText('Register a patient')).toBeNull();
  });

  it('opens a topic with its numbered steps and a Back link', async () => {
    renderHelp({ user: receptionist });
    await waitFor(() => expect(screen.getByText('Register a patient')).toBeInTheDocument());
    await userEvent.click(screen.getByText('Register a patient'));
    expect(await screen.findByRole('heading', { name: 'Register a patient' })).toBeInTheDocument();
    expect(screen.getAllByRole('listitem').length).toBeGreaterThan(0);
    expect(screen.getByText(/Watch for a possible-duplicate warning/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Back to Help' }));
    expect(await screen.findByText('Book an appointment')).toBeInTheDocument();
  });

  it('hides the support line when none is configured', async () => {
    renderHelp({ user: receptionist, support: null });
    await waitFor(() => expect(screen.getByText('Register a patient')).toBeInTheDocument());
    expect(screen.queryByText('Still stuck?')).toBeNull();
  });

  it('shows the configured support contact as clickable links', async () => {
    renderHelp({ user: receptionist, support: { phone: '+966500000000', email: 'support@clinic.test' } });
    await waitFor(() => expect(screen.getByText('Still stuck?')).toBeInTheDocument());
    expect(screen.getByRole('link', { name: /Phone: \+966500000000/ })).toHaveAttribute('href', 'tel:+966500000000');
    expect(screen.getByRole('link', { name: /Email: support@clinic.test/ })).toHaveAttribute('href', 'mailto:support@clinic.test');
  });

  it('renders every piece of text through t() in Arabic', async () => {
    await switchLanguage('ar');
    renderHelp({ user: receptionist });
    await waitFor(() => expect(screen.getByText('تسجيل مريض جديد')).toBeInTheDocument());
    expect(screen.getByText('مهامك')).toBeInTheDocument();
    await userEvent.click(screen.getByText('تسجيل مريض جديد'));
    expect(await screen.findByRole('heading', { name: 'تسجيل مريض جديد' })).toBeInTheDocument();
  });
});
