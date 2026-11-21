import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { MessagesSquare } from 'lucide-react';
import * as api from '../api/staffChat';
import { isApiError } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { Alert, Badge, Button, Card, PageHeader, Skeleton, Textarea } from '../components/ui';
import { dateLocale } from '../utils/date';
import { personNames } from '../utils/names';

const REFRESH_MS = 15_000;

function usePolling(load: (signal: AbortSignal) => Promise<void>, revision: number) {
  useEffect(() => {
    let request: AbortController | undefined;
    const refresh = () => {
      if (document.visibilityState === 'hidden') return;
      request?.abort();
      request = new AbortController();
      void load(request.signal);
    };
    refresh();
    const timer = window.setInterval(refresh, REFRESH_MS);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
      request?.abort();
    };
  }, [load, revision]);
}

function ConversationPanel({ id, userId, onRead, onUnavailable }: {
  id: string; userId: string; onRead: () => void; onUnavailable: () => void;
}) {
  const { t, i18n } = useTranslation();
  const [latest, setLatest] = useState<api.Message[] | null>(null);
  const [older, setOlder] = useState<api.Message[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);
  const retryId = useRef<string | null>(null);
  const readId = useRef<string | null>(null);
  const firstPageLoaded = useRef(false);
  const active = useRef(false);

  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);

  const reportError = useCallback((err: unknown) => {
    if (isApiError(err) && [401, 403, 404].includes(err.status)) {
      onUnavailable();
      return;
    }
    setError(isApiError(err) ? err.message : t('staffChat.error'));
  }, [onUnavailable, t]);

  const load = useCallback(async (signal: AbortSignal) => {
    try {
      const page = await api.messages(id, undefined, signal);
      if (signal.aborted) return;
      setLatest((items) => [...new Map([...(items ?? []), ...page.items].map((item) => [item.id, item])).values()]);
      if (!firstPageLoaded.current) {
        setCursor(page.next_cursor);
        firstPageLoaded.current = true;
      }
      const last = page.items.at(-1);
      if (last && last.id !== readId.current) {
        await api.markRead(id, last.id, signal);
        if (signal.aborted) return;
        readId.current = last.id;
        onRead();
      }
    } catch (err) {
      if (!signal.aborted) reportError(err);
    }
  }, [id, onRead, reportError]);
  usePolling(load, refresh);

  const earlier = async () => {
    if (!cursor) return;
    setLoadingEarlier(true);
    setError(null);
    try {
      const page = await api.messages(id, cursor);
      if (!active.current) return;
      setOlder((items) => [...page.items, ...items]);
      setCursor(page.next_cursor);
    } catch (err) {
      if (active.current) reportError(err);
    } finally {
      if (active.current) setLoadingEarlier(false);
    }
  };

  const send = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const body = draft.trim();
    if (!body || sending) return;
    retryId.current ??= crypto.randomUUID();
    setSending(true);
    setError(null);
    try {
      const sent = await api.send(id, body, retryId.current);
      if (!active.current) return;
      setLatest((items) => [...(items ?? []).filter((item) => item.id !== sent.id), sent]);
      setDraft('');
      retryId.current = null;
      setRefresh((value) => value + 1);
    } catch (err) {
      if (active.current) reportError(err);
    } finally {
      if (active.current) setSending(false);
    }
  };

  const items = [...new Map([...older, ...(latest ?? [])].map((item) => [item.id, item])).values()];
  return (
    <Card className="min-w-0 space-y-ds-3 p-ds-4 md:col-span-2">
      {error && <Alert variant="error">{error} <Button variant="secondary" size="sm" onClick={() => {
        setError(null);
        setRefresh((value) => value + 1);
      }}>{t('staffChat.retry')}</Button></Alert>}
      {latest === null ? <Skeleton /> : (
        <ol className="max-h-[55vh] space-y-ds-2 overflow-y-auto" aria-label={t('staffChat.messages')}>
          {cursor && <li><Button variant="secondary" size="sm" disabled={loadingEarlier} onClick={() => void earlier()}>{t('staffChat.earlier')}</Button></li>}
          {items.map((item) => (
            <li key={item.id} className={item.sender_id === userId ? 'ms-auto w-fit max-w-full rounded-md bg-surface-subtle p-ds-2' : 'me-auto w-fit max-w-full rounded-md border border-border p-ds-2'}>
              <p className="whitespace-pre-wrap break-words" dir="auto">{item.body}</p>
              <time className="text-xs text-text-muted" dateTime={item.created_at}>
                {new Date(item.created_at).toLocaleString(dateLocale(i18n.language), { dateStyle: 'short', timeStyle: 'short' })}
              </time>
            </li>
          ))}
        </ol>
      )}
      <form className="space-y-ds-2" onSubmit={(event) => void send(event)}>
        <Textarea name="staff-message" label={t('staffChat.message')} value={draft} dir="auto" rows={3} maxLength={2000} disabled={sending}
          onChange={(event) => { setDraft(event.target.value); retryId.current = null; }} />
        <Button type="submit" disabled={sending || !draft.trim()}>{t('staffChat.send')}</Button>
      </form>
    </Card>
  );
}

function Chat({ userId }: { userId: string }) {
  const { t, i18n } = useTranslation();
  const [params, setParams] = useSearchParams();
  const selected = params.get('conversation');
  const [data, setData] = useState<{ contacts: api.Contact[]; conversations: api.Conversation[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [blocked, setBlocked] = useState(false);
  const [opening, setOpening] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const conversationsByPeer = new Map(data?.conversations.map((item) => [item.peer_id, item]));

  const load = useCallback(async (signal: AbortSignal) => {
    try {
      const [contacts, conversations] = await Promise.all([api.contacts(signal), api.conversations(signal)]);
      if (signal.aborted) return;
      setBlocked(false);
      setData({ contacts, conversations });
    } catch (err) {
      if (signal.aborted) return;
      if (isApiError(err) && [401, 403].includes(err.status)) {
        setBlocked(true);
        setData(null);
        setError(t('staffChat.unavailable'));
      } else {
        setError(t('staffChat.error'));
      }
    }
  }, [t]);
  usePolling(load, refresh);

  const onRead = useCallback(() => {
    setData((current) => current && ({
      ...current, conversations: current.conversations.map((item) => item.id === selected ? { ...item, unread: 0 } : item),
    }));
  }, [selected]);

  const onUnavailable = useCallback(() => {
    setParams({});
    setError(t('staffChat.unavailable'));
    setRefresh((value) => value + 1);
  }, [setParams, t]);

  const show = (id: string) => { setError(null); setParams({ conversation: id }); };
  const selectContact = async (id: string) => {
    const existing = conversationsByPeer.get(id);
    if (existing) { show(existing.id); return; }
    setOpening(true);
    try {
      show((await api.open(id)).id);
      setRefresh((value) => value + 1);
    } catch (err) {
      setError(isApiError(err) ? err.message : t('staffChat.error'));
    } finally {
      setOpening(false);
    }
  };

  return (
    <div className="space-y-ds-4">
      <PageHeader title={t('staffChat.title')} icon={<MessagesSquare />} />
      {error && <Alert variant="error">{error} <Button variant="secondary" size="sm" onClick={() => {
        setError(null);
        setRefresh((value) => value + 1);
      }}>{t('staffChat.retry')}</Button></Alert>}
      <div className="grid grid-cols-1 gap-ds-4 md:grid-cols-3">
        <Card className="min-w-0 space-y-ds-3 p-ds-4">
          <h2 className="font-semibold">{t('staffChat.contacts')}</h2>
          {!data && !blocked && !error && <Skeleton />}
          {data?.contacts.length === 0 && <p>{t('staffChat.noContacts')}</p>}
          <ul className="max-h-[40vh] space-y-ds-1 overflow-y-auto">
            {data?.contacts.map((contact) => {
              const conversation = conversationsByPeer.get(contact.id);
              return (
                <li key={contact.id}>
                  <Button variant={conversation?.id === selected ? 'secondary' : 'ghost'} disabled={opening}
                    aria-pressed={conversation?.id === selected}
                    className="h-auto w-full justify-between whitespace-normal text-start" onClick={() => void selectContact(contact.id)}>
                    <span dir="auto" className="break-words">{personNames(contact, i18n.language).primary}</span>
                    {!!conversation?.unread && <Badge variant="info">{t('staffChat.unread', { count: conversation.unread })}</Badge>}
                  </Button>
                </li>
              );
            })}
          </ul>
        </Card>
        {selected && !blocked && (
          <ConversationPanel key={selected} id={selected} userId={userId} onRead={onRead} onUnavailable={onUnavailable} />
        )}
      </div>
    </div>
  );
}

export default function StaffChat() {
  const { user } = useAuth();
  return user ? <Chat key={user.id} userId={user.id} /> : null;
}
