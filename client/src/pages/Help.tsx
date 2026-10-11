import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Mail, MessageCircle, Phone } from 'lucide-react';
import i18n from '../i18n';
import { useAuth } from '../context/AuthContext';
import { usePermissions } from '../hooks/usePermissions';
import HelpTopic, { type HelpTopicText } from '../components/help/HelpTopic';
import { HELP_TOPICS, topicForScreen, topicsForRoles } from '../components/help/helpTopics';
import { Badge, EmptyState, Input, PageHeader, Skeleton } from '../components/ui';

type HelpTopics = Record<string, HelpTopicText & { related?: string[] }>;

/** Whether the `help` namespace resources are already there for the reader's current language — the HTTP
 * backend fetches it the first time `Help`/`HelpTopic` mounts (never in the initial bundle, R29). */
const namespaceReady = () => i18n.hasResourceBundle(i18n.language, 'help');

/**
 * 026 (R29, D19, FR-054/FR-055/FR-056): the in-app guide. `/help` lists the reader's own tasks (their roles)
 * first, with a search box; `/help/:topicId` opens one task. `?from=<pathname>` (set by `HelpButton`) puts that
 * screen's own topic first in the list and opens it directly when it is the topic requested.
 */
export default function Help() {
  const { topicId } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { t: tCommon } = useTranslation();
  const { t } = useTranslation('help', { useSuspense: false });
  const { roles } = usePermissions();
  const { support } = useAuth();
  const [ready, setReady] = useState(namespaceReady);
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (namespaceReady()) {
      setReady(true);
      return;
    }
    setReady(false);
    let cancelled = false;
    void i18n.loadNamespaces('help').then(() => {
      if (!cancelled) setReady(true);
    });
    return () => {
      cancelled = true;
    };
    // Re-checked whenever the reader switches language (en/ar), each with its own resource bundle.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [i18n.language]);

  const from = searchParams.get('from');
  const fromTopic = useMemo(() => (from ? topicForScreen(from) : undefined), [from]);
  const myTopics = useMemo(() => topicsForRoles(roles), [roles]);
  const ordered = useMemo(() => {
    if (!fromTopic || !myTopics.some((topic) => topic.id === fromTopic.id)) return myTopics;
    return [myTopics.find((topic) => topic.id === fromTopic.id)!, ...myTopics.filter((topic) => topic.id !== fromTopic.id)];
  }, [myTopics, fromTopic]);

  if (!ready) {
    return (
      <div className="space-y-ds-4">
        <Skeleton variant="block" />
        <Skeleton variant="block" />
      </div>
    );
  }

  const topics = t('topics', { returnObjects: true }) as HelpTopics;
  const titleOf = (id: string) => topics[id]?.title ?? id;

  if (topicId) {
    const text = topics[topicId];
    const meta = HELP_TOPICS.find((topic) => topic.id === topicId);
    if (!text || !meta) {
      return (
        <EmptyState title={t('ui.no_results')} action={<Link to="/help">{t('ui.back')}</Link>} />
      );
    }
    const related = (text.related ?? []).filter((id) => topics[id]).map((id) => ({ id, title: titleOf(id) }));
    return <HelpTopic text={text} related={related} onBack={() => navigate('/help')} isCurrentScreen={fromTopic?.id === topicId} />;
  }

  const filtered = query.trim()
    ? ordered.filter((topic) => {
        const text = topics[topic.id];
        const haystack = `${text?.title ?? ''} ${text?.summary ?? ''}`.toLowerCase();
        return haystack.includes(query.trim().toLowerCase());
      })
    : ordered;

  const supportLinks = [
    support?.phone ? { key: 'phone', icon: Phone, href: `tel:${support.phone}`, label: `${tCommon('support.phone')}: ${support.phone}` } : null,
    support?.whatsapp ? { key: 'whatsapp', icon: MessageCircle, href: `https://wa.me/${support.whatsapp.replace(/[^\d]/g, '')}`, label: `${tCommon('support.whatsapp')}: ${support.whatsapp}` } : null,
    support?.email ? { key: 'email', icon: Mail, href: `mailto:${support.email}`, label: `${tCommon('support.email')}: ${support.email}` } : null,
  ].filter((link): link is { key: string; icon: typeof Phone; href: string; label: string } => link !== null);

  return (
    <div className="space-y-ds-6">
      <PageHeader title={t('ui.title')} />
      <Input
        name="help_search"
        label={t('ui.search_placeholder')}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      <section aria-label={t('ui.your_tasks')} className="space-y-ds-2">
        <h2 className="text-h3 font-semibold text-text">{t('ui.your_tasks')}</h2>
        {filtered.length === 0 ? (
          <EmptyState title={t('ui.no_results')} />
        ) : (
          <ul className="space-y-ds-1">
            {filtered.map((topic) => (
              <li key={topic.id}>
                <Link
                  to={`/help/${topic.id}`}
                  className="flex items-center gap-ds-2 rounded-sm px-ds-2 py-ds-2 text-md text-text transition-colors duration-base ease-ds hover:bg-sidebar-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span className="min-w-0 flex-1 truncate">{titleOf(topic.id)}</span>
                  {fromTopic?.id === topic.id && <Badge variant="info">{tCommon('help.this_screen')}</Badge>}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
      {supportLinks.length > 0 && (
        <section aria-label={t('ui.support_heading')} className="space-y-ds-2 border-t border-border pt-ds-4">
          <h2 className="text-h3 font-semibold text-text">{t('ui.support_heading')}</h2>
          <ul className="space-y-ds-1">
            {supportLinks.map(({ key, icon: Icon, href, label }) => (
              <li key={key}>
                <a href={href} target={key === 'whatsapp' ? '_blank' : undefined} rel={key === 'whatsapp' ? 'noreferrer' : undefined} className="inline-flex items-center gap-ds-2 text-primary hover:underline">
                  <Icon className="h-4 w-4" aria-hidden="true" />
                  {label}
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
