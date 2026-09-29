import { Request, Response } from 'express';
import * as dentalService from './dental.service';
import { successResponse, createdResponse } from '../../utils/response';
import { currentUser } from '../../middleware/auth.middleware';

const actorOf = (req: Request): dentalService.Actor => {
  const { id, organization_id, branch_id } = currentUser(req);
  return { id, organization_id, branch_id };
};

export const getChart = async (req: Request, res: Response) =>
  successResponse(res, await dentalService.getChartByPatient(req.params.patientId as string, actorOf(req)));

export const createChart = async (req: Request, res: Response) => {
  const chart = await dentalService.createChart(req.params.patientId as string, req.body, actorOf(req));
  return createdResponse(res, chart, 'messages.dental_chart_created');
};

export const updateChart = async (req: Request, res: Response) => {
  const chart = await dentalService.updateChartSettings(req.params.id as string, req.body, actorOf(req));
  return successResponse(res, chart, 'messages.dental_chart_updated');
};

export const listTeeth = async (req: Request, res: Response) =>
  successResponse(res, await dentalService.listTeethForChart(req.params.id as string, actorOf(req)));

export const updateTooth = async (req: Request, res: Response) => {
  const tooth = await dentalService.updateToothStatus(req.params.id as string, req.body, actorOf(req));
  return successResponse(res, tooth, 'messages.tooth_updated');
};

export const addCondition = async (req: Request, res: Response) => {
  const condition = await dentalService.addCondition(req.params.id as string, req.body, actorOf(req));
  return createdResponse(res, condition, 'messages.condition_added');
};

const requestMeta = (req: Request): dentalService.RequestMeta => {
  const forwarded = req.get('x-forwarded-for');
  return { ip_address: (forwarded ? forwarded.split(',')[0].trim() : req.ip) ?? null, user_agent: req.get('user-agent') ?? null };
};

export const addConditionsBulk = async (req: Request, res: Response) => {
  const items = await dentalService.addConditionsBulk(req.params.id as string, req.body, actorOf(req), requestMeta(req));
  return createdResponse(res, { items }, 'messages.conditions_added');
};

export const setStatusBulk = async (req: Request, res: Response) => {
  const result = await dentalService.setStatusBulk(req.params.id as string, req.body, actorOf(req), requestMeta(req));
  return successResponse(res, result, 'messages.teeth_status_updated');
};

export const updateCondition = async (req: Request, res: Response) => {
  const condition = await dentalService.updateConditionStatus(req.params.id as string, req.body, actorOf(req));
  return successResponse(res, condition, 'messages.condition_updated');
};

export const listToothProcedures = async (req: Request, res: Response) =>
  successResponse(res, await dentalService.listToothProcedureHistory(req.params.id as string, actorOf(req)));
