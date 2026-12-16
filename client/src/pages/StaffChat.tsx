import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { MessagesSquare } from 'lucide-react';
import * as api from '../api/staffChat';
import { isApiError } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { RecordListItem, Alert, Badge, Button, Card, PageHeader, Skeleton, Textarea } from '../components/ui';
import { dateLocale } from '../utils/date';
import { personNames } from '../utils/names';

const REFRESH_MS = 15_000;

interface Draft {
  body: string;
  clientId?: string;
}
const EMPTY_DRAFT: Draft = { body: '' };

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

function ConversationPanel({ id, userId, peerName, draft, saveDraft, clearSentDraft, onRead, onUnavailable }: {
  id: string;
  userId: string;
  peerName?: string;
  draft: Draft;
  saveDraft: (id: string, value: Draft) => void;
  clearSentDraft: (id: string, clientId: string) => void;
  onRead: () => void;
  onUnavailable: () => void;
}) {
  const { t, i18n } = useTranslation();
  const [latest, setLatest] = useState<api.Message[] | null>(null);
  const [older, setOlder] = useState<api.Message[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);
  const readId = useRef<string | null>(null);
  const recent = useRef<api.Message[] | null>(null);
  const earlierRequest = useRef<AbortController | null>(null);
  const timeline = useRef<HTMLOListElement>(null);
  const followNewest = useRef(true);
  const active = useRef(false);

  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      earlierRequest.current?.abort();
    };
  }, []);

  const reportError = useCallback((err: unknown) => {
    if (isApiError(err) && [401, 403, 404].includes(err.status)) {
      onUnavailable();
      return;
    }
    setError(isApiError(err) ? err.message : t('staffChat.error'));
  }, [onUnavailable, t]);

  useLayoutEffect(() => {
    const list = timeline.current;
    if (list && followNewest.current) list.scrollTop = list.scrollHeight;
  }, [latest]);

  const load = useCallback(async (signal: AbortSignal) => {
    try {
      const page = await api.messages(id, undefined, signal);
      if (signal.aborted) return;
      const fresh = new Set(page.items.map((item) => item.id));
      const previous = recent.current;
      const gap = previous && page.next_cursor && !previous.some((item) => fresh.has(item.id));
      if (!previous || gap) {
        earlierRequest.current?.abort();
        setLoadingEarlier(false);
        setOlder([]);
        setCursor(page.next_cursor);
        setLatest(page.items);
      } else {
        setLatest((items) => [...(items ?? []).filter((item) => !fresh.has(item.id)), ...page.items]);
      }
      recent.current = page.items;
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
    if (!cursor || loadingEarlier) return;
    const request = new AbortController();
    earlierRequest.current = request;
    setLoadingEarlier(true);
    setError(null);
    try {
      const page = await api.messages(id, cursor, request.signal);
      if (request.signal.aborted) return;
      setOlder((items) => [...page.items, ...items]);
      setCursor(page.next_cursor);
    } catch (err) {
      if (!request.signal.aborted) reportError(err);
    } finally {
      if (earlierRequest.current === request) {
        earlierRequest.current = null;
        if (!request.signal.aborted) setLoadingEarlier(false);
      }
    }
  };

  const send = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const body = draft.body.trim();
    if (!body || sending) return;
    const clientId = draft.clientId ?? crypto.randomUUID();
    saveDraft(id, { ...draft, clientId });
    setSending(true);
    setError(null);
    try {
      const sent = await api.send(id, body, clientId);
      clearSentDraft(id, clientId);
      if (!active.current) return;
      followNewest.current = true;
      setLatest((items) => [...(items ?? []).filter((item) => item.id !== sent.id), sent]);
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
      {peerName && <h2 className="break-words font-semibold" dir="auto">{peerName}</h2>}
      {error && <Alert variant="error">{error} <Button variant="secondary" size="sm" onClick={() => {
        setError(null);
        setRefresh((value) => value + 1);
      }}>{t('staffChat.retry')}</Button></Alert>}
      {latest === null ? <Skeleton /> : (
        <ol ref={timeline} className="max-h-[55vh] space-y-ds-2 overflow-y-auto" aria-label={t('staffChat.messages')} onScroll={(event) => {
          const list = event.currentTarget;
          followNewest.current = list.scrollHeight - list.clientHeight - list.scrollTop <= 32;
        }}>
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
        <Textarea name="staff-message" label={t('staffChat.message')} value={draft.body} dir="auto" rows={3} maxLength={2000} disabled={sending}
          onChange={(event) => saveDraft(id, { body: event.target.value })}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
            event.preventDefault();
            if (!event.repeat) event.currentTarget.form?.requestSubmit();
          }} />
        <Button type="submit" disabled={sending || !draft.body.trim()}>{t('staffChat.send')}</Button>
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
  const [unavailableConversationId, setUnavailableConversationId] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [drafts, setDrafts] = useState(() => new Map<string, Draft>());
  const pendingOpen = useRef<AbortController | null>(null);
  const conversationsByPeer = new Map(data?.conversations.map((item) => [item.peer_id, item]));
  const peer = data?.conversations.find((item) => item.id === selected);
  useEffect(() => () => pendingOpen.current?.abort(), []);

  const load = useCallback(async (signal: AbortSignal) => {
    try {
      const [contacts, conversations] = await Promise.all([api.contacts(signal), api.conversations(signal)]);
      if (signal.aborted) return;
      setBlocked(false);
      setData({ contacts, conversations });
    } catch (err) {
      if (signal.aborted) return;
      if (isApiError(err) && [401, 403].includes(err.status)) {
        pendingOpen.current?.abort();
        setOpening(false);
        setBlocked(true);
        setData(null);
        setDrafts(new Map());
        setError(t('staffChat.unavailable'));
      } else {
        setError(t('staffChat.error'));
      }
    }
  }, [t]);
  usePolling(load, refresh);

  const saveDraft = useCallback((id: string, draft: Draft) => {
    setDrafts((current) => {
      const next = new Map(current);
      if (draft.body) next.set(id, draft);
      else next.delete(id);
      return next;
    });
  }, []);
  const clearSentDraft = useCallback((id: string, clientId: string) => {
    setDrafts((current) => {
      if (current.get(id)?.clientId !== clientId) return current;
      const next = new Map(current);
      next.delete(id);
      return next;
    });
  }, []);

  const onRead = useCallback(() => {
    setData((current) => current && ({
      ...current, conversations: current.conversations.map((item) => item.id === selected ? { ...item, unread: 0 } : item),
    }));
  }, [selected]);

  const onUnavailable = useCallback(() => {
    if (selected) {
      setUnavailableConversationId(selected);
      saveDraft(selected, EMPTY_DRAFT);
    }
    setParams({});
    setError(t('staffChat.unavailable'));
    setRefresh((value) => value + 1);
  }, [saveDraft, selected, setParams, t]);

  const show = (id: string) => { setUnavailableConversationId(null); setError(null); setParams({ conversation: id }); };
  const selectContact = async (id: string) => {
    const existing = conversationsByPeer.get(id);
    if (existing) { show(existing.id); return; }
    pendingOpen.current?.abort();
    const request = new AbortController();
    pendingOpen.current = request;
    setOpening(true);
    try {
      const conversation = await api.open(id, request.signal);
      if (request.signal.aborted) return;
      show(conversation.id);
      setRefresh((value) => value + 1);
    } catch (err) {
      if (!request.signal.aborted) setError(isApiError(err) ? err.message : t('staffChat.error'));
    } finally {
      if (pendingOpen.current === request) {
        pendingOpen.current = null;
        if (!request.signal.aborted) setOpening(false);
      }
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
                <RecordListItem key={contact.id} className="flex items-center gap-ds-1">
                  {/* issue 111: the row is a flex line, so the number `record-list-item::before` renders sits beside the button instead
                      of being pushed onto a line of its own by a button as wide as the row. `flex-1` lets the button fill what is
                      left, which is what `w-full` was reaching for; a fixed width cannot share a line with the marker.
                      issue 114: `justify-start`, not `justify-between` - Button's base carries `justify-center` for every button and
                      the stylesheet emits it after `justify-between`, so a name list asked for the wrong class and its names sat
                      centred. A list of names reads down a fixed edge; the unread badge follows the name rather than sitting at the
                      far end of the row. */}
                  <Button data-row-details variant={conversation?.id === selected ? 'secondary' : 'ghost'} disabled={opening}
                    aria-pressed={conversation?.id === selected}
                    className="h-auto min-w-0 flex-1 justify-start whitespace-normal text-start" onClick={() => void selectContact(contact.id)}>
                    <span dir="auto" className="break-words">{personNames(contact, i18n.language).primary}</span>
                    {!!conversation?.unread && <Badge variant="info">{t('staffChat.unread', { count: conversation.unread })}</Badge>}
                  </Button>
                </RecordListItem>
              );
            })}
          </ul>
        </Card>
        {selected && selected !== unavailableConversationId && !blocked && (
          <ConversationPanel key={selected} id={selected} userId={userId} peerName={peer && personNames(peer, i18n.language).primary}
            draft={drafts.get(selected) ?? EMPTY_DRAFT}
            saveDraft={saveDraft} clearSentDraft={clearSentDraft} onRead={onRead} onUnavailable={onUnavailable} />
        )}
      </div>
    </div>
  );
}

export default function StaffChat() {
  const { user } = useAuth();
  return user ? <Chat key={user.id} userId={user.id} /> : null;
}
