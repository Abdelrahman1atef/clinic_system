import { PatientDocumentsSection } from '../../documents/PatientDocumentsSection';

/** 021 contracts/ui.md §2: the hub's *Documents* tab — the patient's documents as the profile showed them (§16). */
export function DocumentsTab({ patientId }: { patientId: string }) {
  return <PatientDocumentsSection patientId={patientId} />;
}

export default DocumentsTab;
