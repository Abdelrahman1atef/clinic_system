import { Request, Response } from 'express';
import { matchedData } from 'express-validator';
import * as patientService from './patient.service';
import * as coverageService from './patient.coverage.service';
import { successResponse, createdResponse, fileResponse } from '../../utils/response';
import { IMAGE_CACHE_CONTROL } from '../../shared/images';
import { currentUser } from '../../middleware/auth.middleware';
import * as permissionService from '../permission/permission.service';
import { DEFAULT_TIMELINE_LIMIT, decodeCursor } from '../../shared/timeline-page';

const pageOf = (req: Request) => {
  const q = matchedData(req, { locations: ['query'] }) as { skip?: number; take?: number };
  return { skip: q.skip ?? 0, take: q.take ?? 20 };
};

export const createPatient = async (req: Request, res: Response) => {
  const user = currentUser(req);
  const patient = await patientService.createPatient(req.body, user.id, user.organization_id);
  return createdResponse(res, patient, 'messages.patient_created');
};

export const getPatients = async (req: Request, res: Response) => {
  const branch_id = (req.query.branch_id as string) || currentUser(req).branch_id;
  const { skip, take } = pageOf(req);
  const patients = await patientService.listPatients(branch_id, skip, take);
  return successResponse(res, patients);
};

export const searchPatients = async (req: Request, res: Response) => {
  const branch_id = (req.query.branch_id as string) || currentUser(req).branch_id;
  const patients = await patientService.searchPatients(branch_id, String(req.query.q));
  return successResponse(res, patients);
};

export const advancedSearch = async (req: Request, res: Response) => {
  const branch_id = (req.body.branch_id as string) || currentUser(req).branch_id;
  const input = matchedData(req, { locations: ['body'] }) as patientService.AdvancedSearchInput;
  return successResponse(res, await patientService.advancedSearch(branch_id, input));
};

export const findDuplicates = async (req: Request, res: Response) => {
  const { phone, first_name, last_name } = matchedData(req, { locations: ['query'] }) as { phone: string; first_name: string; last_name: string };
  const user = currentUser(req);
  // The registering user's branch supplies the dialling code of a number typed without one (MVP v1.5 §7 rule 3).
  return successResponse(res, await patientService.findDuplicates(user.organization_id, { phone, first_name, last_name, branch_id: user.branch_id }));
};

export const getPatientById = async (req: Request, res: Response) => {
  const patient = await patientService.getPatientById(req.params.id as string, currentUser(req).organization_id);
  return successResponse(res, patient);
};

export const updatePatient = async (req: Request, res: Response) => {
  const patient = await patientService.updatePatient(req.params.id as string, req.body, currentUser(req).organization_id);
  return successResponse(res, patient, 'messages.patient_updated');
};

export const deletePatient = async (req: Request, res: Response) => {
  const patient = await patientService.deletePatient(req.params.id as string, currentUser(req).organization_id);
  return successResponse(res, patient, 'messages.patient_deleted');
};

/** The caller's grants and their scopes, for the sources that filter per viewer. */
const viewerOf = async (req: Request) => {
  const grants = (await permissionService.effectivePermissions(currentUser(req).id)) ?? [];
  return { id: currentUser(req).id, permissions: new Set(permissionService.permissionKeys(grants)), scopes: permissionService.permissionScopes(grants) };
};

export const getTimeline = async (req: Request, res: Response) => {
  const q = matchedData(req, { locations: ['query'] }) as { types?: string; take?: number; limit?: number; before?: string };
  const types = q.types ? q.types.split(',').map((t) => t.trim()).filter(Boolean) : undefined;
  const viewer = await viewerOf(req);
  // MVP v1.16 §7 rule 11: `take` stays an alias of `limit` for one release (021 research R5).
  const page = { before: q.before ? decodeCursor(q.before) ?? undefined : undefined, limit: q.limit ?? q.take ?? DEFAULT_TIMELINE_LIMIT };
  return successResponse(
    res,
    await patientService.patientTimeline(req.params.id as string, currentUser(req).organization_id, page, types, viewer.permissions, viewer),
  );
};

/** 021 US1 — the hub's header and Overview (MVP v1.16 §7 rule 8). */
export const getSummary = async (req: Request, res: Response) =>
  successResponse(res, await patientService.patientSummary(req.params.id as string, currentUser(req).organization_id, await viewerOf(req)));

/** 021 US2 — everything about one tooth (MVP v1.16 §7 rule 10); `kinds` narrows it. */
export const getToothHistory = async (req: Request, res: Response) => {
  const { toothNumber, kinds } = matchedData(req, { locations: ['params', 'query'] }) as { toothNumber: number; kinds?: string };
  const wanted = kinds ? kinds.split(',').map((kind) => kind.trim()).filter(Boolean) : undefined;
  return successResponse(
    res,
    await patientService.patientToothHistory(req.params.id as string, currentUser(req).organization_id, toothNumber, await viewerOf(req), wanted),
  );
};

// ---- 021 US19: file type and coverage (MVP v1.16 §7 rule 13) --------------------------------------------------

const coverageActorOf = (req: Request): coverageService.CoverageActor => {
  const { id, organization_id, branch_id } = currentUser(req);
  return { id, organization_id, branch_id };
};

const requestMeta = (req: Request): coverageService.RequestMeta => {
  const forwarded = req.get('x-forwarded-for');
  return { ip_address: (forwarded ? forwarded.split(',')[0].trim() : req.ip) ?? null, user_agent: req.get('user-agent') ?? null };
};

export const getCoverage = async (req: Request, res: Response) =>
  successResponse(res, await coverageService.currentCoverage(req.params.id as string, currentUser(req).organization_id));

export const getCoverageHistory = async (req: Request, res: Response) =>
  successResponse(res, await coverageService.coverageHistory(req.params.id as string, currentUser(req).organization_id));

export const saveCoverage = async (req: Request, res: Response) =>
  successResponse(
    res,
    await coverageService.saveCoverage(req.params.id as string, matchedData(req, { locations: ['body'] }), coverageActorOf(req), requestMeta(req)),
    'messages.coverage_saved'
  );

export const getPatientAppointments = async (req: Request, res: Response) => {
  const { skip, take } = pageOf(req);
  return successResponse(res, await patientService.patientAppointments(req.params.id as string, currentUser(req).organization_id, skip, take));
};

export const getBalance = async (req: Request, res: Response) =>
  successResponse(res, await patientService.patientBalance(req.params.id as string, currentUser(req).organization_id));

// ---- 021 US18: the patient's photo (MVP v1.16 §7 rule 12) ---------------------------------------------------------

export const uploadPhoto = async (req: Request, res: Response) => {
  const file = req.file as unknown as { buffer: Buffer };
  return successResponse(res, await patientService.uploadPhoto(req.params.id as string, file, currentUser(req).organization_id), 'messages.patient_photo_updated');
};

export const getPhoto = async (req: Request, res: Response) => {
  const image = await patientService.openPhoto(req.params.id as string, currentUser(req).organization_id);
  return fileResponse(res, { ...image, inline: true, cacheControl: IMAGE_CACHE_CONTROL });
};
