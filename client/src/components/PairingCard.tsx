import { useCallback, useEffect, useState } from 'react';
import { Inbox } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import * as deviceApi from '../api/devices';
import { isApiError } from '../api/client';
import { usePermissions } from '../hooks/usePermissions';
import { dateLocale } from '../utils/date';
import { Alert, Button, Table, TableBody, TableCell, TableEmpty, TableHead, TableHeaderCell, TableRow } from './ui';

/**
 * T029 (079 WP-06, G19): the other machines on the clinic's own network, and the code that admits one.
 *
 * Until this card existed the Owner minted a pairing code with two `Invoke-RestMethod` calls in PowerShell - `docs/operations/multi-device-proof.md`
 * said so in its own words - while the setup's join page already told the person at the other machine to type "the pairing code the Owner reads off
 * the host". This is where it is read off.
 *
 * What it says, and what it refuses to imply:
 *
 *   - the **address** is the one the Owner is looking at. The host's own window is the only place that address is written without somebody typing it,
 *     and a workstation joins the clinic at exactly that address;
 *   - the **code** is shown with the time it stops working, because ten minutes is short enough that a person will walk away from it;
 *   - the **fingerprint** is shown beside the code, so both values a person can compare by eye on two machines are on one screen. The joining machine
 *     checks it against the certificate it is actually served and refuses a mismatch - it is not a warning;
 *   - and the table is **the machines that joined**, not the machines that are online. A machine that is switched off is still one this clinic
 *     admitted, and the row says when it was last seen rather than pretending to know now.
 *
 * It renders nothing for a user without `organization:write`: the routes refuse that user anyway, and a card whose every control is refused is a hole
 * where a control belongs.
 */
/** Five seconds while a code is live: the same cadence the export list above it polls at, and short enough that a person who walks back finds the machine. */
const POLL_MS = 5000;

export const PairingCard = () => {
  const { t, i18n } = useTranslation();
  const { can } = usePermissions();
  const [devices, setDevices] = useState<deviceApi.ClinicDevice[] | null>(null);
  const [minted, setMinted] = useState<deviceApi.PairingCode | null>(null);
  /** Set when the poll notices the code has run out, so the card says why the code is gone instead of quietly returning to the button. */
  const [expired, setExpired] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const allowed = can('organization', 'write');

  const load = useCallback(async () => {
    if (!allowed) return;
    try {
      setDevices(await deviceApi.listDevices());
    } catch (failure) {
      // The list is the smaller half of this card: a code can still be minted when the list cannot be read, and an empty table would read as "no
      // machine has ever joined this clinic", which is a different and worse statement.
      setError(isApiError(failure) ? failure.message : t('errors.unexpected'));
    }
  }, [allowed, t]);

  useEffect(() => {
    void load();
  }, [load]);

  // While a code is outstanding the list is read again every few seconds: the person mints a code, walks to the other machine, and comes back to a
  // page that should already show what happened rather than one they have to reload. The poll is bounded by the code itself - it stops when the code
  // expires, and the card then says so by going back to "create a code" instead of showing a value that no longer works.
  useEffect(() => {
    if (!minted || !allowed) return undefined;
    const timer = setInterval(() => {
      if (Date.now() > new Date(minted.expires_at).getTime()) {
        setMinted(null);
        setExpired(true);
        return;
      }
      void load();
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [minted, allowed, load]);

  if (!allowed) return null;

  const mint = async () => {
    setBusy(true);
    setError(null);
    setExpired(false);
    try {
      setMinted(await deviceApi.mintPairingCode());
    } catch (failure) {
      setError(isApiError(failure) ? failure.message : t('errors.unexpected'));
    } finally {
      setBusy(false);
    }
  };

  const when = (iso: string) => new Date(iso).toLocaleString(dateLocale(i18n.language), { dateStyle: 'medium', timeStyle: 'short' });

  return (
    <div>
      <p className="text-md text-text-secondary">{t('clinic_data.pairing_help')}</p>

      {error ? (
        <Alert variant="error" className="mt-ds-3">
          {error}
        </Alert>
      ) : null}

      <div className="mt-ds-4 flex flex-wrap items-center gap-ds-2">
        <Button disabled={busy} isLoading={busy} onClick={() => void mint()}>
          {t('clinic_data.pairing_mint')}
        </Button>
        {minted ? null : (
          <span className="text-md text-text-secondary">{expired ? t('clinic_data.pairing_expired') : t('clinic_data.pairing_no_code')}</span>
        )}
      </div>

      {minted ? (
        <div className="mt-ds-4 rounded-md border border-border p-ds-4">
          <p className="text-md">{t('clinic_data.pairing_on_the_other_machine')}</p>
          <dl className="mt-ds-3 grid gap-ds-3 text-md sm:grid-cols-2">
            <div>
              <dt className="text-text-secondary">{t('clinic_data.pairing_address')}</dt>
              <dd dir="ltr" className="font-mono">{window.location.origin}</dd>
            </div>
            <div>
              <dt className="text-text-secondary">{t('clinic_data.pairing_code')}</dt>
              <dd dir="ltr" className="font-mono text-xl tracking-widest">{minted.code}</dd>
            </div>
            <div>
              <dt className="text-text-secondary">{t('clinic_data.pairing_expires')}</dt>
              <dd>{when(minted.expires_at)}</dd>
            </div>
            <div>
              <dt className="text-text-secondary">{t('clinic_data.pairing_fingerprint')}</dt>
              <dd dir="ltr" className="break-all font-mono text-sm">{minted.fingerprint}</dd>
            </div>
          </dl>
          <p className="mt-ds-3 text-md text-text-secondary">{t('clinic_data.pairing_once')}</p>
        </div>
      ) : null}

      <div className="mt-ds-4">
        <h3 className="mb-ds-2 text-md font-medium">{t('clinic_data.pairing_devices')}</h3>
        {devices === null ? (
          // A list that could not be read says so above, in the alert. Saying "Reading the machines..." underneath it would be a page that looks like
          // it is still working when it has already failed.
          error ? null : <p className="text-md text-text-secondary">{t('clinic_data.pairing_devices_loading')}</p>
        ) : (
          <Table>
            <TableHead>
              <TableRow>
                <TableHeaderCell>{t('clinic_data.pairing_device_name')}</TableHeaderCell>
                <TableHeaderCell>{t('clinic_data.pairing_device_joined')}</TableHeaderCell>
                <TableHeaderCell>{t('clinic_data.pairing_device_seen')}</TableHeaderCell>
                <TableHeaderCell>{t('clinic_data.pairing_device_state')}</TableHeaderCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {devices.length === 0 ? (
                <TableEmpty message={t('clinic_data.pairing_devices_none')} colSpan={4} icon={<Inbox />} />
              ) : (
                devices.map((device) => (
                  <TableRow key={device.id}>
                    <TableCell>{device.name}</TableCell>
                    <TableCell>{when(device.enrolled_at)}</TableCell>
                    <TableCell>{device.last_seen_at ? when(device.last_seen_at) : t('clinic_data.pairing_never_seen')}</TableCell>
                    <TableCell>{device.revoked_at ? t('clinic_data.pairing_revoked') : t('clinic_data.pairing_admitted')}</TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        )}
      </div>
    </div>
  );
};
