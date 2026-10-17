/**
 * 023 research R9 (MVP v1.18 §13 rules 10 and 14, data-model.md *Seeds*): what every organisation starts with — the
 * default Arabic and English templates (message-template module) and the six automation rows with the rule 14
 * defaults. Insert-only: a template or an automation the clinic changed is never written again, so it can run at
 * organisation creation, at every boot (`provisionAllOrganizations`) and from `scripts/seed.ts`.
 *
 * A trigger that is on by default gets `enabled_at` = the moment it is seeded, so an organisation seeded at boot after
 * this feature lands is not flooded with messages for events before that moment.
 */
import * as templateService from '../message-template/message-template.service';
import * as communicationRepository from './communication.repository';
import { TRIGGERS, TRIGGER_DEFAULTS } from './communication.constants';
import { runAsOrganization } from '../../shared/request-context';

export interface SeedResult {
  templates: number;
  automations: number;
}

const seedOrganizationIn = async (organization_id: string, now: Date): Promise<SeedResult> => {
  const templates = await templateService.seedDefaultTemplates(organization_id);
  const have = new Set((await communicationRepository.findAutomations(organization_id)).map((a) => a.trigger));
  const missing = TRIGGERS.filter((trigger) => !have.has(trigger));
  if (missing.length > 0) {
    await communicationRepository.createAutomations(
      missing.map((trigger) => {
        const d = TRIGGER_DEFAULTS[trigger];
        return {
          organization_id,
          trigger,
          is_enabled: d.is_enabled,
          channels: [...d.channels],
          offset_minutes: d.offset_minutes,
          enabled_at: d.is_enabled ? now : null,
        };
      })
    );
  }
  return { templates, automations: missing.length };
};

/** 028: seeds one organisation's templates and automations as that organisation (row-level security). */
export const seedOrganization = (organization_id: string, now: Date = new Date()): Promise<SeedResult> =>
  runAsOrganization(organization_id, () => seedOrganizationIn(organization_id, now));
