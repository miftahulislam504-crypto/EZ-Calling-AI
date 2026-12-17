import { createAuditService, auditQuerySchema } from './audit.service.mjs';
import { auditRoutes } from './audit.routes.mjs';

export function createAuditModule(core) {
  const service = createAuditService(core);
  service.querySchema = auditQuerySchema;
  core.services.audit = service;
  return { name: 'audit', routes: auditRoutes(core) };
}
