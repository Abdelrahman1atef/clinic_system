import { describe, it, expect, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import CookieNotice from '../../../components/auth/CookieNotice';
import { t } from '../../setup';

const setCookieEnabled = (value: boolean) => {
  Object.defineProperty(navigator, 'cookieEnabled', { value, configurable: true });
};

/** 026 (edge case: cookies blocked) */
describe('<CookieNotice>', () => {
  afterEach(() => setCookieEnabled(true));

  it('renders nothing when cookies are enabled', () => {
    setCookieEnabled(true);
    const { container } = render(<CookieNotice />);
    expect(container).toBeEmptyDOMElement();
  });

  it('shows a warning when cookies are blocked', () => {
    setCookieEnabled(false);
    render(<CookieNotice />);
    expect(screen.getByText(t('auth.cookies_blocked'))).toBeInTheDocument();
  });
});
