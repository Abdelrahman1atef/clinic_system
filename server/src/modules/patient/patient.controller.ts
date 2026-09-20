import { Request, Response } from 'express';
import * as patientService from './patient.service';
import { successResponse, createdResponse } from '../../utils/response';
import { currentUser } from '../../middleware/auth.middleware';

export const createPatient = async (req: Request, res: Response) => {
  const patient = await patientService.createPatient(req.body, currentUser(req).id);
  return createdResponse(res, patient, 'messages.patient_created');
};

export const getPatients = async (req: Request, res: Response) => {
  const branch_id = (req.query.branch_id as string) || currentUser(req).branch_id;
  const skip = typeof req.query.skip === 'number' ? req.query.skip : parseInt(String(req.query.skip ?? '0'), 10) || 0;
  const take = typeof req.query.take === 'number' ? req.query.take : parseInt(String(req.query.take ?? '20'), 10) || 20;
  const patients = await patientService.listPatients(branch_id, skip, take);
  return successResponse(res, patients);
};

export const searchPatients = async (req: Request, res: Response) => {
  const branch_id = (req.query.branch_id as string) || currentUser(req).branch_id;
  const patients = await patientService.searchPatients(branch_id, String(req.query.q));
  return successResponse(res, patients);
};

export const getPatientById = async (req: Request, res: Response) => {
  const patient = await patientService.getPatientById(req.params.id as string);
  return successResponse(res, patient);
};

export const updatePatient = async (req: Request, res: Response) => {
  const patient = await patientService.updatePatient(req.params.id as string, req.body);
  return successResponse(res, patient, 'messages.patient_updated');
};

export const deletePatient = async (req: Request, res: Response) => {
  const patient = await patientService.deletePatient(req.params.id as string);
  return successResponse(res, patient, 'messages.patient_deleted');
};
