import { useEffect, useState } from 'react';
import { Alert, Button } from '@clinic/ui';
import type { Copy } from '../i18n';
import type { Lang } from '../data/site';
import { initIslandI18n } from './i18n';
import { baseOf } from './base';

/** 031 (MVP §26 G19): the one-click unsubscribe page of lead e-mails — checks the link, then one button withdraws. */
export function Unsubscribe({ lang, copy, apiBase }: { lang: Lang; copy: Copy; apiBase: string }) {
  initIslandI18n(lang, copy.kit);
  const t = copy.unsubscribe;
  const [token, setToken] = useState<string | null>(null);
  const [state, setState] = useState<'checking' | 'valid' | 'invalid' | 'done' | 'busy'>('checking');

  useEffect(() => {
    const value = new URL(window.location.href).searchParams.get('token');
    setToken(value);
    if (!value) {
      setState('invalid');
      return;
    }
    fetch(`${baseOf(apiBase)}/api/public/unsubscribe?token=${encodeURIComponent(value)}`)
      .then((res) => res.json())
      .then((json) => setState(json?.data?.status === 'valid' ? 'valid' : 'invalid'))
      .catch(() => setState('invalid'));
  }, [apiBase]);

  const confirm = async () => {
    setState('busy');
    const res = await fetch(`${baseOf(apiBase)}/api/public/unsubscribe`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token }) }).catch(() => null);
    setState(res?.ok ? 'done' : 'invalid');
  };

  if (state === 'invalid') return <Alert variant="error">{t.invalid}</Alert>;
  if (state === 'done') return <Alert variant="success">{t.done}</Alert>;
  return (
    <div className="space-y-ds-4">
      <p className="text-md text-text-secondary">{t.text}</p>
      <Button variant="danger" isLoading={state === 'busy' || state === 'checking'} disabled={state === 'checking'} onClick={() => void confirm()}>
        {t.confirm}
      </Button>
    </div>
  );
}

export default Unsubscribe;
