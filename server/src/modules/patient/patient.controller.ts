import { Request, Response, NextFunction } from 'express';
import * as patientService from './patient.service';

export const createPatient = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const user_id = (req as any).user.id;
    const patient = await patientService.createPatient(req.body, user_id);
    res.status(201).json(patient);
  } catch (error) {
    next(error);
  }
};

export const getPatients = async (req: Request, res: Response, next: NextFunction) => {
  try {
    // Assuming branch_id is passed as query or from user's context
    const branch_id = req.query.branch_id as string || (req as any).user.branch_id;
    const skip = parseInt(req.query.skip as string) || 0;
    const take = parseInt(req.query.take as string) || 20;
    
    const patients = await patientService.getPatients(branch_id, skip, take);
    res.status(200).json(patients);
  } catch (error) {
    next(error);
  }
};

export const getPatientById = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = req.params.id as string;
    const patient = await patientService.getPatientById(id);
    if (!patient) {
      return res.status(404).json({ message: 'Patient not found' });
    }
    res.status(200).json(patient);
  } catch (error) {
    next(error);
  }
};

export const updatePatient = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = req.params.id as string;
    const patient = await patientService.updatePatient(id, req.body);
    res.status(200).json(patient);
  } catch (error) {
    next(error);
  }
};

export const deletePatient = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = req.params.id as string;
    const patient = await patientService.deletePatient(id);
    res.status(200).json({ message: 'Patient deleted', patient });
  } catch (error) {
    next(error);
  }
};

export const searchPatients = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const branch_id = req.query.branch_id as string || (req as any).user.branch_id;
    const q = req.query.q as string;
    const patients = await patientService.searchPatients(branch_id, q);
    res.status(200).json(patients);
  } catch (error) {
    next(error);
  }
};
