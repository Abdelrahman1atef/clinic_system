import { Request, Response } from 'express';
import { matchedData } from 'express-validator';
import * as patientService from './patient.service';
import { successResponse, createdResponse } from '../../utils/response';
import { currentUser } from '../../middleware/auth.middleware';
import * as permissionService from '../permission/permission.service';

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

export const getTimeline = async (req: Request, res: Response) => {
  const q = matchedData(req, { locations: ['query'] }) as { types?: string; take?: number };
  const types = q.types ? q.types.split(',').map((t) => t.trim()).filter(Boolean) : undefined;
  const permissions = await permissionService.effectivePermissions(currentUser(req).id);
  const permissionSet = new Set(permissionService.permissionKeys(permissions ?? []));
  return successResponse(
    res,
    await patientService.patientTimeline(req.params.id as string, currentUser(req).organization_id, types, q.take ?? 50, permissionSet, {
      id: currentUser(req).id,
      permissions: permissionSet,
    }),
  );
};

export const getPatientAppointments = async (req: Request, res: Response) => {
  const { skip, take } = pageOf(req);
  return successResponse(res, await patientService.patientAppointments(req.params.id as string, currentUser(req).organization_id, skip, take));
};

export const getBalance = async (req: Request, res: Response) =>
  successResponse(res, await patientService.patientBalance(req.params.id as string, currentUser(req).organization_id));
