import { AUDIT_DETAILS, type AuditedRequest } from './audit.interceptor';

type CreatedLabel = { id: string; aiScan?: { id: string } | null };

// One request creates the label and its optional scan in the same transaction.
// Attach IDs only after commit and let the interceptor emit a single event.
export async function auditLabelCreation<T extends CreatedLabel>(
  request: AuditedRequest,
  kind: 'tag' | 'category',
  create: () => Promise<T>,
): Promise<T> {
  const details: AuditedRequest[typeof AUDIT_DETAILS] = {
    action: kind + '.create',
    resourceType: kind,
  };
  request[AUDIT_DETAILS] = details;
  const label = await create();
  details.resourceId = label.id;
  if (label.aiScan) details.metadata = { scanId: label.aiScan.id };
  return label;
}
