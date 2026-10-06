import { useContext, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Mic, MicOff } from 'lucide-react';
import { Button, Popover } from '../../ui';
import { AuthContext } from '../../../context/AuthContext';
import { usePreference } from '../../../preferences/store';
import { useDictation, isDictationSupported } from './useDictation';
import { parseUtterance, type DictationAction } from './parseUtterance';

export interface DictationControlProps {
  onAction: (action: DictationAction) => void;
}

/**
 * Spec §10 FR-070 (021 US10, research R24): the dictation toggle on the periodontal grid. Hidden entirely unless
 * three things all hold: the organisation turned it on (`voice_dictation_enabled`), this user turned it on
 * (`voice_dictation` preference) and the browser supports speech recognition — in that order, so a user who
 * enabled their own preference still sees nothing once the Owner turns the organisation setting off.
 */
export function DictationControl({ onAction }: DictationControlProps) {
  const { t, i18n } = useTranslation();
  // `useContext` (not `useAuth`) so the control degrades to hidden, rather than throwing, outside an AuthProvider
  // (the periodontal grid is sometimes rendered in isolation in tests).
  const user = useContext(AuthContext)?.user ?? null;
  const userWantsIt = usePreference('voice_dictation');
  const [helpOpen, setHelpOpen] = useState(false);
  const buttonRef = useRef<HTMLSpanElement | null>(null);
  const lang = i18n.language.startsWith('ar') ? 'ar' : 'en';

  const orgEnabled = !!user?.organization?.voice_dictation_enabled;
  const supported = isDictationSupported();

  const { listening, onDevice, start, stop } = useDictation({
    lang,
    onUtterance: (text) => {
      const action = parseUtterance(text, lang);
      if (action) onAction(action);
    },
  });

  // Gate order matters (FR-070): organisation off hides it even when the user's own preference is on.
  if (!orgEnabled || !userWantsIt || !supported) return null;

  return (
    <span className="inline-flex items-center gap-ds-2">
      <span ref={buttonRef} className="inline-flex">
        <Button
          type="button"
          variant={listening ? 'primary' : 'secondary'}
          size="sm"
          aria-pressed={listening}
          onClick={() => (listening ? stop() : start())}
          onFocus={() => setHelpOpen(true)}
          onBlur={() => setHelpOpen(false)}
          onMouseEnter={() => setHelpOpen(true)}
          onMouseLeave={() => setHelpOpen(false)}
        >
          {listening ? <Mic className="h-4 w-4" aria-hidden="true" /> : <MicOff className="h-4 w-4" aria-hidden="true" />}
          {listening ? t('perio.dictation.listening') : t('perio.dictation.button')}
        </Button>
      </span>
      <Popover open={helpOpen} onClose={() => setHelpOpen(false)} anchor={buttonRef} label={t('perio.dictation.button')}>
        <div className="max-w-[320px] space-y-ds-2 p-ds-3 text-sm text-text-secondary">
          <p>{onDevice ? t('perio.dictation.notice_on_device') : t('perio.dictation.notice_vendor')}</p>
          {lang === 'ar' && <p>{t('perio.dictation.arabic_limited')}</p>}
          <p>{t('perio.dictation.help')}</p>
        </div>
      </Popover>
    </span>
  );
}

export default DictationControl;
