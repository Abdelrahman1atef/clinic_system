import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Badge, Button, buttonClassName } from '../ui';

export interface HelpTopicText {
  title: string;
  summary: string;
  steps: string[];
}

export interface HelpTopicProps {
  text: HelpTopicText;
  /** `{ id, title }` for every related topic the reader may also use (narrowed to their roles already). */
  related: { id: string; title: string }[];
  onBack: () => void;
  /** True when this is the topic the reader opened *Help* from (FR-054: "the current screen's topic first"). */
  isCurrentScreen?: boolean;
}

/**
 * 026 (R29, D19, FR-055): one task — a title, a short summary, numbered steps naming the controls to use, and
 * links to related topics. Pure presentation; `pages/Help.tsx` supplies the text (from the `help` i18next
 * namespace) and the related list (from `helpTopics.ts`'s metadata, narrowed to the reader's roles).
 */
export default function HelpTopic({ text, related, onBack, isCurrentScreen }: HelpTopicProps) {
  const { t } = useTranslation('help', { useSuspense: false });
  const { t: tCommon } = useTranslation();

  return (
    <div className="space-y-ds-5">
      <Button variant="ghost" size="sm" onClick={onBack}>
        {t('ui.back')}
      </Button>
      <div className="space-y-ds-2">
        <h1 className="flex flex-wrap items-center gap-ds-2 text-h2 font-bold text-text">
          <span>{text.title}</span>
          {isCurrentScreen && <Badge variant="info">{tCommon('help.this_screen')}</Badge>}
        </h1>
        <p className="text-md text-text-secondary">{text.summary}</p>
      </div>
      <ol className="list-decimal space-y-ds-2 ps-ds-6 text-md text-text">
        {text.steps.map((step, i) => (
          <li key={i}>{step}</li>
        ))}
      </ol>
      {related.length > 0 && (
        <div className="space-y-ds-2">
          <h2 className="text-h3 font-semibold text-text">{t('ui.related_heading')}</h2>
          <ul className="flex flex-wrap gap-ds-2">
            {related.map((r) => (
              <li key={r.id}>
                <Link to={`/help/${r.id}`} className={buttonClassName({ variant: 'secondary', size: 'sm' })}>
                  {r.title}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
