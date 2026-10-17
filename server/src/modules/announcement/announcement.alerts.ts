import { registerAlertSource } from '../user/user.alerts';
import * as service from './announcement.service';

/**
 * 028 US14 (FR-064, research R9): active announcements that match the viewer's clinic and role, not yet dismissed by them, as
 * bell items already written in the reader's language. The source needs no permission: every signed-in user sees the notice.
 */
registerAlertSource({
  kind: 'announcement',
  load: async (viewer) =>
    (await service.bellItems({ id: viewer.id, organization_id: viewer.organization_id, language: viewer.language ?? 'en', roles: viewer.roles ?? [] })).map((item) => ({
      kind: item.kind,
      severity: item.severity,
      title_key: 'alerts.announcement',
      params: {},
      link: '',
      id: item.id,
      title: item.title,
      body: item.body,
      dismissible: item.dismissible,
    })),
});
