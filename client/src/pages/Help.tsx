import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ArrowUpRight, BookOpen, FileText, Mail, MessageCircle, Phone, Search } from 'lucide-react';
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
      <section className="relative overflow-hidden rounded-lg border border-border bg-surface-subtle p-ds-6 md:p-ds-8">
        <div aria-hidden="true" className="absolute -end-8 -top-10 h-40 w-40 rounded-full border-[24px] border-primary/10" />
        <div className="relative max-w-2xl">
          <div aria-hidden="true" className="mb-ds-3 inline-flex h-10 w-10 items-center justify-center rounded-md border border-border bg-surface text-primary">
            <BookOpen className="h-5 w-5" />
          </div>
          <h2 className="text-h2 font-bold text-text">{t('ui.title')}</h2>
          <p className="mt-ds-2 text-md text-text-secondary">{t('ui.subtitle')}</p>
          <div className="relative mt-ds-5">
            <Search className="pointer-events-none absolute start-3 top-[42px] z-10 h-4 w-4 text-text-faint" aria-hidden="true" />
            <Input
              name="help_search"
              label={t('ui.search_placeholder')}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="ps-10"
            />
          </div>
        </div>
      </section>
      <section aria-label={t('ui.your_tasks')} className="space-y-ds-3">
        <div className="flex items-end justify-between gap-ds-3">
          <div>
            <h2 className="text-h3 font-semibold text-text">{t('ui.your_tasks')}</h2>
          </div>
        </div>
        {filtered.length === 0 ? (
          <EmptyState title={t('ui.no_results')} />
        ) : (
          <ul className="grid gap-ds-3 sm:grid-cols-2 xl:grid-cols-3">
            {filtered.map((topic) => (
              <li key={topic.id}>
                <Link
                  to={`/help/${topic.id}`}
                  className="group flex h-full min-h-28 items-start gap-ds-3 rounded-md border border-border bg-surface p-ds-4 text-text shadow-xs transition-colors duration-base ease-ds hover:border-primary/40 hover:bg-sidebar-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary"><BookOpen className="h-5 w-5" aria-hidden="true" /></span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-start justify-between gap-ds-2">
                      <span className="font-semibold leading-snug">{titleOf(topic.id)}</span>
                      <ArrowUpRight className="h-4 w-4 shrink-0 text-text-faint transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5" aria-hidden="true" />
                    </span>
                    {fromTopic?.id === topic.id && <span className="mt-ds-2 inline-block"><Badge variant="info">{tCommon('help.this_screen')}</Badge></span>}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
      {/* 079 (WP-03 T128): where a clinic reads the third-party notices the installation carries. */}
      <section aria-label={tCommon('licences.title')} className="border-t border-border pt-ds-4">
        <Link to="/licences" className="inline-flex items-center gap-ds-2 text-primary hover:underline">
          <FileText className="h-4 w-4" aria-hidden="true" />
          {tCommon('licences.title')}
        </Link>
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
