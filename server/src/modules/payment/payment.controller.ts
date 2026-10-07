import { Request, Response } from 'express';
import { matchedData } from 'express-validator';
import * as paymentService from './payment.service';
import { createdResponse, successResponse } from '../../utils/response';
import { currentUser } from '../../middleware/auth.middleware';

const actorOf = (req: Request): paymentService.Actor => {
  const { id, organization_id, branch_id } = currentUser(req);
  return { id, organization_id, branch_id };
};

export const createPayment = async (req: Request, res: Response) =>
  createdResponse(res, await paymentService.createPayment(req.params.id as string, req.body, actorOf(req)), 'messages.payment_recorded');

export const listPayments = async (req: Request, res: Response) =>
  successResponse(res, await paymentService.listPayments(matchedData(req, { locations: ['query'] }) as paymentService.ListQuery, actorOf(req)));

export const refundPayment = async (req: Request, res: Response) =>
  createdResponse(res, await paymentService.refundPayment(req.params.id as string, req.body, actorOf(req)), 'messages.refund_recorded');
