/**
 * 079 (#284): the hooks modules a process needs, in one place.
 *
 * Every module that reacts to another module's events registers itself on import (`*.hooks.ts`), and the API gets them as
 * a side effect of loading its routes. A CLI loads no routes, so each one has been hand-importing the hooks its own calls
 * happen to need: `demo-clinic.ts` imported `clinic-einvoice.hooks` (063), `demo/showcase.ts` imports `dental.hooks` inside
 * the function that needs it. `invoice.hooks` was imported by nobody, so the demo clinic a person builds with
 * `node dist/cli/demo-clinic.js` was seeded with the check-in desk-payment gate **absent**, while the same seed under a
 * suite that imports `src/app` ran with it present - two different demos from one command.
 *
 * A growing list of hand imports is the wrong shape: the next hook added to the API is silently missing from every CLI.
 * So the set is here, the API imports it, and every entry point that builds real data imports it. `tests/architecture/
 * hooks-registration.test.ts` fails when a `*.hooks.ts` module exists and is not in this file, and when `src/app.ts` or
 * `src/cli/demo-clinic.ts` stops importing it.
 *
 * Import order does not matter: a hooks module registers on import and the module registry runs each file once, whichever
 * route, entry point or test reached it first.
 */
import './modules/clinic-einvoice/clinic-einvoice.hooks';
import './modules/dental/dental.hooks';
import './modules/invoice/invoice.hooks';
import './modules/prescription/prescription.hooks';
import './modules/treatment-plan/treatment-plan.hooks';
