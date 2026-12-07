import { param, query } from 'express-validator';
export const validateFinancialReport = [param('kind').isIn(['trial_balance','income_statement','balance_sheet','direct_cash_flow','branch_profitability','receivable_aging','payable_aging','cost_allocation_detail',
  'service_profitability','doctor_profitability','department_profitability']),
  query('from').optional().isISO8601({ strict: true, strictSeparator: true }), query('through').isISO8601({ strict: true, strictSeparator: true }),
  query('branch_id').optional().isUUID(), query('format').optional().isIn(['json','csv'])];
