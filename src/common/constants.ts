export const USER_ROLES = ['explorer', 'owner', 'admin'] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const RESTAURANT_STATUSES = [
  'draft',
  'pending_review',
  'active',
  'suspended',
] as const;
export type RestaurantStatus = (typeof RESTAURANT_STATUSES)[number];

export const RESTAURANT_AUDIT_DECISIONS = ['approved', 'changes_requested', 'rejected'] as const;
export type RestaurantAuditDecision = (typeof RESTAURANT_AUDIT_DECISIONS)[number];

export const RESTAURANT_AUDIT_MISSING_ITEMS = [
  'description',
  'contact',
  'cuisine',
  'location',
  'hours',
  'menu',
  'images',
  'other',
] as const;
export type RestaurantAuditMissingItem = (typeof RESTAURANT_AUDIT_MISSING_ITEMS)[number];

export const ANALYTICS_EVENT_TYPES = [
  'view_menu',
  'click_navigation',
  'save',
  'view_pin',
] as const;
export type AnalyticsEventType = (typeof ANALYTICS_EVENT_TYPES)[number];
