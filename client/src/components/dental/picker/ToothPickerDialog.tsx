import { useTranslation } from 'react-i18next';
import { Modal } from '../../ui';
import { ToothPickerPanel, type ToothPickerPanelProps } from './ToothPickerPanel';

/** The picker in its own dialog — for screens with no dialog already open (017 uses it; 016 wires the panel in place). */
export function ToothPickerDialog({ open, title, ...panel }: ToothPickerPanelProps & { open: boolean; title?: string }) {
  const { t } = useTranslation();
  return (
    <Modal open={open} onClose={panel.onCancel} size="lg" title={title ?? t(panel.mode === 'single' ? 'dental.picker.title_single' : 'dental.picker.title_multiple')}>
      {open && <ToothPickerPanel {...panel} />}
    </Modal>
  );
}

export default ToothPickerDialog;
