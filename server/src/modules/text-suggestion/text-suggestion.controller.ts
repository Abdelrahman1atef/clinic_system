import { Request, Response } from 'express';
import { matchedData } from 'express-validator';
import * as textSuggestionService from './text-suggestion.service';
import * as permissionService from '../permission/permission.service';
import { createdResponse, successResponse } from '../../utils/response';
import { currentUser } from '../../middleware/auth.middleware';
import { clientIp, userAgent } from '../../shared/request-meta';
import * as auditService from '../audit/audit.service';

/** The caller, and whether they may maintain the clinic-wide suggestions (Text Suggestions Write, MVP v1.36 §20). */
const actorOf = async (req: Request): Promise<textSuggestionService.Actor> => {
  const user = currentUser(req);
  const held = (await permissionService.effectivePermissions(user.id)) ?? [];
  return { id: user.id, organization_id: user.organization_id, canWrite: held.some((p) => p.resource === 'text_suggestions' && p.action === 'write') };
};

export const list = async (req: Request, res: Response) => {
  const user = currentUser(req);
  const query = matchedData(req, { locations: ['query'] }) as textSuggestionService.ListQuery;
  return successResponse(res, await textSuggestionService.list({ id: user.id, organization_id: user.organization_id, canWrite: false }, query));
};

export const manage = async (req: Request, res: Response) => {
  const query = matchedData(req, { locations: ['query'] }) as Partial<textSuggestionService.ListQuery>;
  return successResponse(res, await textSuggestionService.manage(currentUser(req).organization_id, query.context));
};

export const create = async (req: Request, res: Response) =>
  createdResponse(res, await textSuggestionService.create(await actorOf(req), req.body as textSuggestionService.CreateInput), 'messages.text_suggestion_saved');

export const update = async (req: Request, res: Response) =>
  successResponse(res, await textSuggestionService.update(req.params.id as string, await actorOf(req), req.body), 'messages.text_suggestion_saved');

export const remove = async (req: Request, res: Response) =>
  successResponse(res, await textSuggestionService.remove(req.params.id as string, await actorOf(req)), 'messages.text_suggestion_deleted');

export const listContentUpdates = async (req: Request, res: Response) =>
  successResponse(res, { items: await textSuggestionService.contentUpdates(currentUser(req).organization_id) });

/**
 * #604: the middleware audits by `:id`, and these routes carry a seed key instead - so the decision is recorded here,
 * against the row it changed, with the same fields the middleware would have written.
 */
const recordDecision = (req: Request, result: { seed_key: string; id: string }, decision: string) => {
  const user = currentUser(req);
  void auditService.record({
    organization_id: user.organization_id,
    branch_id: user.branch_id ?? null,
    user_id: user.id,
    action: 'update',
    entity_type: 'text_suggestion',
    entity_id: result.id,
    description: `shipped wording ${decision} (${result.seed_key})`,
    changes: null,
    ip_address: clientIp(req),
    user_agent: userAgent(req),
  });
};

export const applyContentUpdate = async (req: Request, res: Response) => {
  const result = await textSuggestionService.applyContentUpdate(req.params.seed_key as string, currentUser(req).organization_id);
  recordDecision(req, result, 'applied');
  return successResponse(res, result);
};

export const keepContentUpdate = async (req: Request, res: Response) => {
  const result = await textSuggestionService.keepContentUpdate(req.params.seed_key as string, currentUser(req).organization_id);
  recordDecision(req, result, 'kept');
  return successResponse(res, result);
};
