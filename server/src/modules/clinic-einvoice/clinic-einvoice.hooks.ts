import { registerEInvoiceHooks } from '../../shared/einvoice-hooks';
import { einvoiceHooks } from './clinic-einvoice.documents';

/** 063: registered on import (`clinic-einvoice.routes.ts`), so billing reaches the module only through `shared/einvoice-hooks.ts`. */
registerEInvoiceHooks(einvoiceHooks);
