import { Suspense, lazy, useContext, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { TextQuote } from 'lucide-react';
import { Button } from '../ui';
import { AuthContext } from '../../context/AuthContext';
import type { TextSuggestionContext } from '../../api/text-suggestions';

/** Loaded on the first click (its own chunk): the button sits on dozens of screens, the dialog is opened on few. */
const SuggestionsDialog = lazy(() => import('./SuggestionsDialog'));

export interface SuggestionsButtonProps {
  context: TextSuggestionContext;
  /** The field's text now (what *Save current text as my suggestion* keeps). */
  value: string;
  /** The field's name — in the button's accessible name and the dialog's title. */
  fieldLabel: string;
  /** Puts a suggestion's text into the field (see `insertText`); `false` when it would not fit. */
  onInsert: (text: string) => boolean;
}

/**
 * 040 (MVP v1.36 §3 S2): *Suggestions* on a long text field's label row, for Text Suggestions Read holders. Opens the
 * suggestions dialog in a portal, so a field inside another dialog's form never submits it.
 */
export function SuggestionsButton({ context, value, fieldLabel, onInsert }: SuggestionsButtonProps) {
  const { t } = useTranslation();
  const canRead = !!useContext(AuthContext)?.user?.permissions?.includes('text_suggestions:read');
  const [open, setOpen] = useState(false);
  if (!canRead) return null;

  return (
    <>
      <Button variant="ghost" size="sm" aria-haspopup="dialog" aria-label={t('text_suggestions.button_for', { field: fieldLabel })} onClick={() => setOpen(true)}>
        <TextQuote className="h-4 w-4" aria-hidden="true" />
        {t('text_suggestions.button')}
      </Button>
      {open &&
        createPortal(
          <Suspense fallback={null}>
            <SuggestionsDialog context={context} fieldLabel={fieldLabel} value={value} onInsert={onInsert} onClose={() => setOpen(false)} />
          </Suspense>,
          document.body,
        )}
    </>
  );
}
