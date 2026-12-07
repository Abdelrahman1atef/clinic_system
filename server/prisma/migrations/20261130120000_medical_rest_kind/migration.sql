-- rollback-safe: The legacy API does not write this kind; strict-mode release gating keeps the new writer inactive until the compatible API is deployed.
ALTER TYPE "VisitDocumentKind" ADD VALUE 'medical_rest_recommendation';
