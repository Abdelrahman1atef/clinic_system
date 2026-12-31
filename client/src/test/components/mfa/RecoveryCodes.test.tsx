import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import RecoveryCodes from '../../../components/mfa/RecoveryCodes';
import * as download from '../../../utils/download';
import { switchLanguage, t } from '../../setup';

vi.mock('../../../utils/download', () => ({ saveBlob: vi.fn() }));

/**
 * #1188: the download is the one action on this screen that can fail with nothing to show for it. `saveBlob` is synchronous and throws when the
 * browser refuses the file, and the button used to call it straight from its click handler - no `try`, no message - on the screen that says the codes
 * must be saved before anyone can continue.
 */
describe('<RecoveryCodes> - the download (#1188)', () => {
  const codes = ['AAAA-1111', 'BBBB-2222'];

  const renderCodes = () => render(<RecoveryCodes codes={codes} onConfirmed={vi.fn()} confirmLabel="Continue" />);

  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(download.saveBlob).mockReset();
  });

  it('saves the codes as a text file, once, from one click', async () => {
    renderCodes();
    await userEvent.click(screen.getByRole('button', { name: t('mfa.download') }));

    expect(download.saveBlob).toHaveBeenCalledTimes(1);
    const [blob, fileName] = vi.mocked(download.saveBlob).mock.calls[0];
    expect(fileName).toBe('recovery-codes.txt');
    expect(await (blob as Blob).text()).toBe(`${codes.join('\n')}\n`);
    expect(screen.queryByText(t('mfa.download_failed'))).toBeNull();
  });

  it('says so when the file cannot be saved, instead of a button that does nothing', async () => {
    vi.mocked(download.saveBlob).mockImplementation(() => {
      throw new Error('the browser refused the download');
    });
    renderCodes();

    await userEvent.click(screen.getByRole('button', { name: t('mfa.download') }));

    expect(screen.getByText(t('mfa.download_failed'))).toBeInTheDocument();
    // The screen still says the codes must be saved, so the person is told what to do instead: copy them.
    expect(screen.getByRole('button', { name: t('mfa.copy') })).toBeInTheDocument();
  });

  it('clears the message when a later save works', async () => {
    vi.mocked(download.saveBlob).mockImplementationOnce(() => {
      throw new Error('the browser refused the download');
    });
    renderCodes();
    const button = screen.getByRole('button', { name: t('mfa.download') });

    await userEvent.click(button);
    expect(screen.getByText(t('mfa.download_failed'))).toBeInTheDocument();

    await userEvent.click(button);
    expect(screen.queryByText(t('mfa.download_failed'))).toBeNull();
  });
});
