import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { OnboardingChecklist } from '../../../components/dashboard/OnboardingChecklist';
import * as onboardingApi from '../../../api/onboarding';
import * as usersApi from '../../../api/users';
import { renderPage } from '../../render';
import { adminUser, doctorUser, ownerNonProvider } from '../../mocks/api';
import { switchLanguage } from '../../setup';

/** 031 (MVP v1.26 §26 G22; spec US5) and 049 (MVP v1.47 §5 SR1, SR7): the full-page clinic setup task list. */
vi.mock('../../../api/onboarding');

type Item = onboardingApi.OnboardingItem;
const item = (key: onboardingApi.OnboardingItemKey, done: boolean, required: boolean, path: string, extra: Partial<Item> = {}): Item => ({ key, done, required, path, ...extra });

const requiredItems = (done: boolean): Item[] => [
  item('provider', done, true, '/admin/users', { blocks: ['booking', 'visits'], missing: [] }),
  item('consultation_fees', done, true, '/admin/billing', {
    blocks: ['check_in', 'walk_in', 'visit_invoice'],
    missing: done ? [] : [{ kind: 'provider', id: 'd1', first_name: 'Sara', last_name: 'Nasser', first_name_ar: 'سارة', last_name_ar: 'ناصر', invited: true, fees: ['new_consultation', 'follow_up'] }],
  }),
  item('billing', done, true, '/admin/billing', { blocks: ['issue_invoice'], missing: [] }),
  item('hours', done, true, '/admin/branch', { blocks: ['booking'], missing: done ? [] : [{ kind: 'branch', id: 'b2', name: 'North', name_ar: 'الشمال' }] }),
];
const RECOMMENDED: Item[] = [
  item('profile', false, false, '/admin/org'),
  item('rooms', false, false, '/admin/branch'),
  item('services', false, false, '/admin/services'),
  item('staff', false, false, '/admin/users'),
  item('messaging', false, false, '/admin/communication'),
  item('first_patient', false, false, '/patients/new'),
  item('first_appointment', false, false, '/appointments'),
];
const state = (over: Partial<onboardingApi.Onboarding> = {}, done = false): onboardingApi.Onboarding => ({
  ready: done,
  hidden: false,
  signup_at: null,
  first_appointment_at: null,
  minutes_to_first_appointment: null,
  items: [...requiredItems(done), ...RECOMMENDED],
  ...over,
});

describe('<OnboardingChecklist> — Finish setup', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(onboardingApi.onboarding).mockReset();
    vi.mocked(onboardingApi.hideOnboarding).mockReset();
  });

  it('shows for a clinic made without sign-up: the steps needed before work, what each holds back, and who or what is missing', async () => {
    vi.mocked(onboardingApi.onboarding).mockResolvedValue(state());
    renderPage(<OnboardingChecklist />);
    expect(await screen.findByText('Finish setting up your clinic')).toBeInTheDocument();
    const required = screen.getByRole('region', { name: 'Needed before work' });
    expect(within(required).getByRole('link', { name: /Each doctor's consultation fees/ })).toHaveAttribute('href', '/admin/billing');
    expect(within(required).getByRole('link', { name: 'Sara Nasser — new consultation, follow-up fee not set' })).toHaveAttribute('href', '/admin/billing?provider=d1');
    expect(within(required).getByText('Invited')).toBeInTheDocument();
    // §5 SR10: the branch opens at its hours.
    expect(within(required).getByRole('link', { name: 'North — no working hours' })).toHaveAttribute('href', '/admin/branch?branch=b2#hours');
    expect(within(screen.getByTestId('setup-step-billing')).getByText('issuing invoices')).toBeInTheDocument();
    const recommended = screen.getByRole('region', { name: 'Recommended' });
    expect(within(recommended).getByRole('link', { name: /Connect WhatsApp or SMS/ })).toHaveTextContent('(optional)');
    expect(screen.queryByRole('button', { name: 'Hide' })).not.toBeInTheDocument();
  });

  it('lists what a new branch or member still needs (§5 SR10) — a doctor working there, rooms, services, invitations, Doctor-role members', async () => {
    const south = { kind: 'branch' as const, id: 'b3', name: 'South', name_ar: 'الجنوب' };
    const person = { first_name_ar: null, last_name_ar: null };
    vi.mocked(onboardingApi.onboarding).mockResolvedValue(
      state({
        ready: false,
        items: [
          ...requiredItems(true),
          item('branch_providers', false, true, '/admin/users', { blocks: ['booking', 'visits'], missing: [south] }),
          item('rooms', false, false, '/admin/branch', { missing: [south] }),
          item('services', false, false, '/admin/services', { missing: [south] }),
          item('staff', false, false, '/admin/users', {
            missing: [
              { kind: 'member', id: 'u1', first_name: 'Mona', last_name: 'Ali', ...person, reason: 'invited' },
              { kind: 'member', id: 'u2', first_name: 'Omar', last_name: 'Saad', ...person, reason: 'not_provider' },
            ],
          }),
        ],
      })
    );
    renderPage(<OnboardingChecklist />);
    const required = await screen.findByRole('region', { name: 'Needed before work' });
    expect(within(required).getByRole('link', { name: /A doctor working in every branch/ })).toHaveAttribute('href', '/admin/users');
    expect(within(required).getByRole('link', { name: 'South — no doctor works in this branch yet' })).toHaveAttribute('href', '/admin/users');
    const recommended = screen.getByRole('region', { name: 'Recommended' });
    expect(within(recommended).getByRole('link', { name: 'South — no rooms or chairs yet' })).toHaveAttribute('href', '/admin/branch?branch=b3#rooms');
    expect(within(recommended).getByRole('link', { name: /South — no services yet/ })).toHaveAttribute('href', '/admin/services');
    expect(within(recommended).getByRole('link', { name: 'Mona Ali — invited, has not joined yet' })).toHaveAttribute('href', '/admin/users');
    expect(within(recommended).getByRole('link', { name: 'Omar Saad — has the Doctor role but is not marked as treating patients' })).toHaveAttribute('href', '/admin/users');
  });

  it('offers the Owner who is not a provider "I treat patients myself" and marks them a provider in one click', async () => {
    vi.mocked(onboardingApi.onboarding).mockResolvedValue(state());
    const update = vi.spyOn(usersApi, 'update').mockResolvedValue({} as never);
    try {
      renderPage(<OnboardingChecklist />, { user: ownerNonProvider });
      await userEvent.click(await screen.findByRole('button', { name: 'I treat patients myself' }));
      await waitFor(() => expect(update).toHaveBeenCalledWith(ownerNonProvider.id, { is_provider: true }));
      expect(await screen.findByText('You are now a provider — patients can be booked with you.')).toBeInTheDocument();
      // The list is read again (the setup signal), so the provider step can tick itself.
      await waitFor(() => expect(onboardingApi.onboarding).toHaveBeenCalledTimes(2));
    } finally {
      update.mockRestore();
    }
  });

  it('offers *Add a doctor* but not "I treat patients myself" to an Owner who already is a provider', async () => {
    vi.mocked(onboardingApi.onboarding).mockResolvedValue(state());
    renderPage(<OnboardingChecklist />, { user: adminUser });
    expect(await screen.findByRole('link', { name: 'Add a doctor' })).toHaveAttribute('href', '/admin/users');
    expect(screen.queryByRole('button', { name: 'I treat patients myself' })).not.toBeInTheDocument();
  });

  it('hides once the clinic is ready (the recommended steps may stay open)', async () => {
    vi.mocked(onboardingApi.onboarding).mockResolvedValue(state({}, true));
    vi.mocked(onboardingApi.hideOnboarding).mockResolvedValue({ hidden: true });
    renderPage(<OnboardingChecklist />);
    expect(await screen.findByText('4 of 11 done')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Hide' }));
    await waitFor(() => expect(screen.queryByTestId('onboarding-checklist')).not.toBeInTheDocument());
    expect(onboardingApi.hideOnboarding).toHaveBeenCalledTimes(1);
  });

  it('stays away with no steps and without Organization Read, and can show saved tasks after Hide', async () => {
    vi.mocked(onboardingApi.onboarding).mockResolvedValue(state({ hidden: true }));
    renderPage(<OnboardingChecklist />, { user: adminUser });
    await waitFor(() => expect(onboardingApi.onboarding).toHaveBeenCalled());
    await userEvent.click(await screen.findByRole('button', { name: 'Show setup tasks' }));
    expect(await screen.findByRole('link', { name: /Each doctor's consultation fees/ })).toBeInTheDocument();
    const { container: noAccessContainer } = renderPage(<OnboardingChecklist />, { user: doctorUser });
    expect(noAccessContainer.querySelector('[data-testid="onboarding-checklist"]')).not.toBeInTheDocument();

    vi.mocked(onboardingApi.onboarding).mockResolvedValue(state({ items: [] }));
    const { container } = renderPage(<OnboardingChecklist />, { user: adminUser });
    await waitFor(() => expect(onboardingApi.onboarding).toHaveBeenCalledTimes(2));
    expect(container.querySelector('[data-testid="onboarding-checklist"]')).not.toBeInTheDocument();

    vi.mocked(onboardingApi.onboarding).mockClear();
    const { container: doctorContainer } = renderPage(<OnboardingChecklist />, { user: doctorUser });
    expect(onboardingApi.onboarding).not.toHaveBeenCalled();
    expect(doctorContainer.querySelector('[data-testid="onboarding-checklist"]')).not.toBeInTheDocument();
  });

  it('keeps the full setup list visible in its dedicated view without expand or hide controls', async () => {
    vi.mocked(onboardingApi.onboarding).mockResolvedValue(state({ hidden: true }));
    renderPage(<OnboardingChecklist alwaysVisible />, { user: adminUser });
    expect(await screen.findByRole('link', { name: /Each doctor's consultation fees/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Show setup tasks' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Hide' })).not.toBeInTheDocument();
  });

  it('renders in Arabic', async () => {
    await switchLanguage('ar');
    vi.mocked(onboardingApi.onboarding).mockResolvedValue(state());
    renderPage(<OnboardingChecklist />);
    expect(await screen.findByText('أكمل إعداد عيادتك')).toBeInTheDocument();
    expect(screen.getByText('لازمة قبل العمل')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'سارة ناصر — رسوم الكشف الجديد، المتابعة غير محدَّدة' })).toBeInTheDocument();
  });
});
