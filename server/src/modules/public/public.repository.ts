/**
 * 031 (constitution VI): the public module stores nothing of its own — its reads come from the specialty, plan and lead
 * services and its writes go through the lead rules (`lead.service.submitFromPublicSite`), whose repositories hold the
 * data. The layer the architecture test requires is this note, the same as `client-error.repository.ts`.
 */
export {};
