import { Request, Response, NextFunction } from 'express';
import * as patientService from './patient.service';
import { successResponse, createdResponse, errorResponse } from '../../utils/response';

export const createPatient = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const user_id = (req as any).user.id;
    const patient = await patientService.createPatient(req.body, user_id);
    return createdResponse(res, patient, 'messages.patient_created');
  } catch (error) {
    next(error);
  }
};

export const getPatients = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const branch_id = req.query.branch_id as string || (req as any).user.branch_id;
    const skip = parseInt(req.query.skip as string) || 0;
    const take = parseInt(req.query.take as string) || 20;
    const patients = await patientService.getPatients(branch_id, skip, take);
    return successResponse(res, patients);
  } catch (error) {
    next(error);
  }
};

export const searchPatients = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const branch_id = req.query.branch_id as string || (req as any).user.branch_id;
    const q = req.query.q as string;
    const patients = await patientService.searchPatients(branch_id, q);
    return successResponse(res, patients);
  } catch (error) {
    next(error);
  }
};

export const getPatientById = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = req.params.id as string;
    const patient = await patientService.getPatientById(id);
    if (!patient) {
      return errorResponse(res, 404, 'errors.patient_not_found');
    }
    return successResponse(res, patient);
  } catch (error) {
    next(error);
  }
};

export const updatePatient = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = req.params.id as string;
    const patient = await patientService.updatePatient(id, req.body);
    return successResponse(res, patient);
  } catch (error) {
    next(error);
  }
};

export const deletePatient = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = req.params.id as string;
    const patient = await patientService.deletePatient(id);
    return successResponse(res, patient, 'messages.patient_deleted');
  } catch (error) {
    next(error);
  }
};
