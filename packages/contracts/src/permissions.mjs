// Role and permission catalog (plan section 4.1). The backend enforces every permission;
// the dashboard uses the same catalog only to decide which menu items to show.

export const ROLES = Object.freeze({
  PLATFORM_SUPER_ADMIN: 'platform_super_admin',
  BUSINESS_OWNER: 'business_owner',
  BUSINESS_ADMIN: 'business_admin',
  CAMPAIGN_MANAGER: 'campaign_manager',
  DEVELOPER: 'developer',
  SUPERVISOR: 'supervisor',
  AGENT: 'agent',
  ANALYST: 'analyst',
});

/** Roles that can be held inside a business workspace. */
export const BUSINESS_ROLES = Object.freeze([
  ROLES.BUSINESS_OWNER, ROLES.BUSINESS_ADMIN, ROLES.CAMPAIGN_MANAGER, ROLES.DEVELOPER, ROLES.SUPERVISOR, ROLES.AGENT, ROLES.ANALYST,
]);

export const ROLE_LABELS = Object.freeze({
  platform_super_admin: 'Platform Super Admin',
  business_owner: 'Business Owner',
  business_admin: 'Business Admin',
  campaign_manager: 'Campaign Manager',
  developer: 'Developer',
  supervisor: 'Supervisor',
  agent: 'Agent',
  analyst: 'Analyst',
});

export const ROLE_DESCRIPTIONS = Object.freeze({
  platform_super_admin: 'Platform-wide administration. Does not read workspace data unless it is also a member of that workspace.',
  business_owner: 'Full access to the workspace, including billing and team.',
  business_admin: 'Business configuration and users.',
  campaign_manager: 'Campaigns, workflows and reports.',
  developer: 'API keys, webhooks and integrations.',
  supervisor: 'Calls, agents and quality reports.',
  agent: 'Assigned calls and customer context only.',
  analyst: 'Read-only reports.',
});

/** Roles that must use two-step verification (plan section 15.1). */
export const PRIVILEGED_ROLES = Object.freeze([ROLES.PLATFORM_SUPER_ADMIN, ROLES.BUSINESS_OWNER, ROLES.BUSINESS_ADMIN]);

/** Business roles ordered from most to least privileged. A user may only grant roles below their own rank. */
const RANK = Object.freeze({ business_owner: 0, business_admin: 1, campaign_manager: 2, developer: 2, supervisor: 2, agent: 3, analyst: 3 });

export const PLATFORM_PERMISSIONS = Object.freeze([
  'platform.users.read', 'platform.users.manage', 'platform.businesses.read', 'platform.businesses.manage', 'platform.audit.read',
  'platform.billing.read', 'platform.billing.manage', 'platform.verifications.review', 'platform.support.manage', 'platform.status.manage',
  'platform.marketplace.manage', // Phase 8 part 4: review and moderate marketplace listings
  'platform.cluster.read', // Phase 8 part 5: running instances, shared state and queue health
]);

export const BUSINESS_PERMISSIONS = Object.freeze([
  'business.read', 'business.update',
  'members.read', 'members.manage',
  'audit.read', 'audit.verify',
  'apikeys.manage', 'webhooks.manage', 'integrations.read', 'integrations.manage',
  'events.read',
  'campaigns.read', 'campaigns.manage',
  'workflows.read', 'workflows.manage', 'workflows.publish',
  'calls.read', 'calls.read.assigned', 'calls.manage', 'calls.recordings.read',
  'monitor.read', 'monitor.control',
  'agents.read', 'agents.manage', 'agents.work',
  'voice.read', 'voice.manage',
  'customers.read', 'customers.read.context', 'customers.manage',
  'contactpolicy.read', 'contactpolicy.manage',
  'analytics.read',
  'billing.read', 'billing.manage',
  'settings.read', 'settings.manage',
  'privacy.manage',
  'support.read', 'support.manage',
  // Phase 8: provider routing and the advanced contact center
  'routing.read', 'routing.manage', 'contactcenter.read', 'contactcenter.manage', 'quality.review', 'quality.read.own',
  // Phase 8 part 2: connectors and inbound webhooks
  'connectors.read', 'connectors.manage',
  // Phase 8 part 3: advanced analytics and optimization (reading uses analytics.read; this one changes product groups, experiments and settings)
  'insights.manage',
  // Phase 8 part 4: sharing a workflow outward (marketplace.publish) and signing off a regional language for live calls (languages.manage). Browsing and installing use workflows.read and workflows.manage; language screens read with voice.read.
  'marketplace.publish', 'languages.manage',
]);

export const ALL_PERMISSIONS = Object.freeze([...PLATFORM_PERMISSIONS, ...BUSINESS_PERMISSIONS]);

const ALL_BUSINESS = [...BUSINESS_PERMISSIONS];

/** @type {Readonly<Record<string, readonly string[]>>} */
export const ROLE_PERMISSIONS = Object.freeze({
  platform_super_admin: PLATFORM_PERMISSIONS,
  business_owner: ALL_BUSINESS,
  business_admin: ALL_BUSINESS.filter((p) => p !== 'billing.manage'),
  campaign_manager: [
    'business.read', 'campaigns.read', 'campaigns.manage', 'workflows.read', 'workflows.manage', 'workflows.publish',
    'voice.read', 'voice.manage', 'events.read', 'calls.read', 'analytics.read', 'contactpolicy.read', 'settings.read', 'support.read', 'support.manage', 'connectors.read', 'insights.manage',
  ],
  developer: [
    'business.read', 'apikeys.manage', 'webhooks.manage', 'integrations.read', 'integrations.manage', 'events.read', 'settings.read', 'support.read', 'support.manage',
    'connectors.read', 'connectors.manage',
  ],
  supervisor: [
    'business.read', 'calls.read', 'calls.manage', 'calls.recordings.read', 'monitor.read', 'monitor.control',
    'agents.read', 'agents.manage', 'analytics.read', 'events.read', 'settings.read', 'support.read',
    'routing.read', 'contactcenter.read', 'contactcenter.manage', 'quality.review',
  ],
  agent: ['business.read', 'agents.work', 'calls.read.assigned', 'customers.read.context', 'quality.read.own'],
  analyst: ['business.read', 'analytics.read', 'campaigns.read', 'workflows.read', 'settings.read'],
});

export function roleHasPermission(role, permission) {
  return (ROLE_PERMISSIONS[role] ?? []).includes(permission);
}

export const isPrivilegedRole = (role) => PRIVILEGED_ROLES.includes(role);

/** Which business roles an actor in `actorRole` may assign, change from, or remove. */
export function canManageRole(actorRole, targetRole) {
  if (!(actorRole in RANK) || !(targetRole in RANK)) return false;
  if (actorRole === ROLES.BUSINESS_OWNER) return true;
  if (actorRole === ROLES.BUSINESS_ADMIN) return RANK[targetRole] > RANK[ROLES.BUSINESS_ADMIN];
  return false;
}

/** The 14 dashboard areas from plan section 12.1. `anyOf` lists permissions that reveal the item (UI convenience only). */
export const NAVIGATION = Object.freeze([
  { id: 'overview', label: 'Overview', group: 'Operate', anyOf: ['business.read'] },
  { id: 'live-monitor', label: 'Live Monitor', group: 'Operate', anyOf: ['monitor.read'] },
  { id: 'calls', label: 'Calls', group: 'Operate', anyOf: ['calls.read', 'calls.read.assigned'] },
  { id: 'orders-events', label: 'Orders and Events', group: 'Operate', anyOf: ['events.read'] },
  { id: 'workflows', label: 'Workflows', group: 'Automate', anyOf: ['workflows.read'] },
  { id: 'campaigns', label: 'Campaigns', group: 'Automate', anyOf: ['campaigns.read'] },
  { id: 'voice-studio', label: 'Voice Studio', group: 'Automate', anyOf: ['voice.read'] },
  { id: 'agents', label: 'Agents', group: 'Automate', anyOf: ['agents.read', 'agents.work'] },
  { id: 'integrations', label: 'Integrations', group: 'Connect', anyOf: ['integrations.read'] },
  { id: 'customers', label: 'Customers and Contact Policy', group: 'Connect', anyOf: ['customers.read', 'customers.read.context', 'contactpolicy.read'] },
  { id: 'analytics', label: 'Analytics', group: 'Insight', anyOf: ['analytics.read'] },
  { id: 'billing', label: 'Usage and Billing', group: 'Insight', anyOf: ['billing.read'] },
  { id: 'team', label: 'Team and Roles', group: 'Admin', anyOf: ['members.read'] },
  { id: 'settings', label: 'Settings', group: 'Admin', anyOf: [] }, // always visible: profile and security belong to every user
]);
