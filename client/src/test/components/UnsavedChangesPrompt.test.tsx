import { describe, it, expect, vi } from 'vitest';
import { fireEvent, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Link, Route } from 'react-router-dom';
import UnsavedChangesPrompt from '../../components/UnsavedChangesPrompt';
import { flushRouteCommit, renderPage } from '../render';

const Page = ({ dirty }: { dirty: boolean }) => (
  <>
    <UnsavedChangesPrompt when={dirty} />
    <Link to="/elsewhere">away</Link>
    <Link to="/login">sign out</Link>
  </>
);

const extraRoutes = (
  <>
    <Route path="/elsewhere" element={<p>elsewhere page</p>} />
    <Route path="/login" element={<p>login page</p>} />
  </>
);

describe('<UnsavedChangesPrompt> (013 R1)', () => {
  it('asks before leaving with unsaved work; Stay keeps the page, Leave navigates', async () => {
    const user = userEvent.setup();
    renderPage(<Page dirty />, { route: '/work', path: '/work', extraRoutes });
    await user.click(screen.getByText('away'));
    expect(await screen.findByRole('dialog', { name: 'Leave without saving?' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Stay' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByText('elsewhere page')).toBeNull();

    await user.click(screen.getByText('away'));
    await user.click(await screen.findByRole('button', { name: 'Leave' }));
    await flushRouteCommit(() => screen.queryByText('elsewhere page') !== null);
    expect(await screen.findByText('elsewhere page')).toBeInTheDocument();
  });

  it('never blocks without unsaved work or when signing out', async () => {
    const user = userEvent.setup();
    renderPage(<Page dirty />, { route: '/work', path: '/work', extraRoutes });
    await user.click(screen.getByText('sign out'));
    await flushRouteCommit(() => screen.queryByText('login page') !== null);
    expect(await screen.findByText('login page')).toBeInTheDocument();

    renderPage(<Page dirty={false} />, { route: '/work', path: '/work', extraRoutes });
    await user.click(screen.getAllByText('away').at(-1)!);
    await flushRouteCommit(() => screen.queryByText('elsewhere page') !== null);
    expect(await screen.findByText('elsewhere page')).toBeInTheDocument();
  });

  it('asks the browser before a reload while dirty', () => {
    renderPage(<Page dirty />, { route: '/work', path: '/work', extraRoutes });
    const event = new Event('beforeunload', { cancelable: true });
    const spy = vi.spyOn(event, 'preventDefault');
    fireEvent(window, event);
    expect(spy).toHaveBeenCalled();
  });
});
