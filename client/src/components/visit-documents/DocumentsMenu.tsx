import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FileText } from 'lucide-react';
import { usePermissions } from '../../hooks/usePermissions';
import { Button, Popover } from '../ui';
import { documentsMenuItems, type DocumentKind } from './visitDocuments';

export interface DocumentsMenuProps {
  /** The item chosen - the host opens that document's dialog. */
  onChoose: (kind: DocumentKind) => void;
  /** A visit row's button is an icon with the visit's number as its name. */
  iconOnly?: boolean;
  ariaLabel?: string;
  size?: 'sm' | 'md';
  variant?: 'primary' | 'secondary' | 'ghost';
  restAvailable?: boolean;
}

/**
 * v1.63.14 (MVP §29 VD12): the one *Documents* button of a visit - in the visit page's header and in each visit row of the patient file - and the small menu behind it:
 * *Review notice*, *Medical report*, *Detailed report*, and the Egyptian rest recommendation where available. Each item checks its own grant.
 */
export function DocumentsMenu({ onChoose, iconOnly = false, ariaLabel, size = 'sm', variant = 'secondary', restAvailable }: DocumentsMenuProps) {
  const { t } = useTranslation();
  const { can } = usePermissions();
  const [open, setOpen] = useState(false);
  const anchorRef = useRef<HTMLButtonElement | null>(null);
  const items = documentsMenuItems(can, restAvailable);
  if (items.length === 0) return null;

  const label = t('visitDocuments.menu.label');
  const icon = <FileText className="h-4 w-4" aria-hidden="true" />;
  return (
    <>
      {iconOnly ? (
        <Button ref={anchorRef} iconOnly variant={variant} size={size} aria-label={ariaLabel ?? label} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          {icon}
        </Button>
      ) : (
        <Button ref={anchorRef} variant={variant} size={size} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          {icon}
          {label}
        </Button>
      )}
      <Popover open={open} onClose={() => setOpen(false)} anchor={anchorRef} label={label}>
        <div role="menu" className="flex min-w-[190px] flex-col gap-ds-1 p-ds-1">
          {items.map((kind) => (
            <Button
              key={kind}
              role="menuitem"
              variant="ghost"
              size="sm"
              className="justify-start"
              onClick={() => {
                setOpen(false);
                onChoose(kind);
              }}
            >
              {t(`visitDocuments.menu.${kind}`)}
            </Button>
          ))}
        </div>
      </Popover>
    </>
  );
}

export default DocumentsMenu;
