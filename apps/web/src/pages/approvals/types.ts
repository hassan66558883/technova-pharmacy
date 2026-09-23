/** Les réponses de l'API approbations. */

export interface ApprovalStep {
  id: string;
  stepOrder: number;
  name: string;
  roleCode: string | null;
  permissionKey: string | null;
  minAmount: string | null;
  applies?: boolean;
}

export interface ApprovalAction {
  id: string;
  stepOrder: number;
  actorId: string;
  actorLabel: string | null;
  action: string;
  comment: string | null;
  actedAt: string;
}

export interface ApprovalRequestRow {
  id: string;
  number: string;
  entityType: string;
  entityId: string;
  entityNumber: string | null;
  amount: string;
  status: string;
  currentStep: number;
  currentStepName: string | null;
  summary: string | null;
  requestedById: string | null;
  requestedAt: string;
  completedAt: string | null;
  link: string;
  workflow: { id: string; code: string; name: string; thresholdAmount: string | null };
  steps: ApprovalStep[];
  actions: ApprovalAction[];
  canAct?: boolean;
}

export interface PendingApproval {
  kind: string;
  id: string;
  number: string;
  amount: string;
  summary: string;
  requestedBy: string | null;
  requestedAt: string;
  link: string;
  canAct: boolean;
}

export interface ApprovalWorkflowRow {
  id: string;
  code: string;
  name: string;
  entityType: string;
  thresholdAmount: string | null;
  isActive: boolean;
  description: string | null;
  requestCount: number;
  createdAt: string;
  updatedAt: string;
  steps: ApprovalStep[];
}
