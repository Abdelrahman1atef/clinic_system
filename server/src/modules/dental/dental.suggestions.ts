/**
 * 021 research R12 (MVP v1.16 §9 rule 22, §10 rule 21): the dental chart's answer to "which coded findings does this visit
 * suggest" — the published rule table (`shared/finding-rules.ts`) run over the conditions of the teeth the visit touched,
 * one suggestion per rule and tooth. Registered on the clinical-hooks read seam, so the encounter module never imports
 * dental; it resolves the codes to catalogue entries and leaves out what is recorded or dismissed.
 */
import * as repo from './dental.repository';
import { findingRulesFor } from '../../shared/finding-rules';
import { registerFindingSuggestionSource, type FindingSuggestion } from '../../shared/clinical-hooks';

registerFindingSuggestionSource(async ({ encounter }) => {
  const suggestions: FindingSuggestion[] = [];
  for (const tooth of await repo.findTeethTouchedBy(encounter.id, encounter.patient_id)) {
    const seen = new Set<string>();
    for (const condition of tooth.conditions) {
      for (const rule of findingRulesFor(condition, tooth)) {
        if (seen.has(rule.key)) continue;
        seen.add(rule.key);
        suggestions.push({ rule_key: rule.key, tooth_number: tooth.tooth_number, code: rule.code });
      }
    }
  }
  return suggestions;
});
