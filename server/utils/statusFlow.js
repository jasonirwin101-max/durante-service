const STATUSES = {
  RECEIVED: 'Received',
  ACKNOWLEDGED: 'Acknowledged',
  CALLED_LEFT_MESSAGE: 'Called Customer - Left Message',
  WAITING_ON_CUSTOMER_CALLBACK: 'Waiting on Customer to call back',
  SCHEDULED: 'Scheduled',
  DISPATCHED: 'Dispatched',
  OUTSIDE_VENDOR_DISPATCHED: 'Outside Vendor Dispatched',
  ON_SITE: 'On Site',
  DIAGNOSING: 'Diagnosing',
  IN_PROGRESS: 'In Progress',
  PARTS_NEEDED: 'Parts Needed',
  PARTS_ORDERED: 'Parts Ordered',
  PARTS_ARRIVED: 'Parts Arrived',
  ON_HOLD: 'Service is on hold',
  LEFT_SITE: 'Left Site - Will Schedule Return',
  UNIT_TO_BE_SWAPPED: 'Unit to be Swapped',
  UNIT_HAS_BEEN_SWAPPED: 'Unit Has Been Swapped',
  PENDING_APPROVAL: 'Pending Approval',
  PHONE_RESOLVED: 'Resolved via the Phone',
  COMPLETE: 'Complete',
  FOLLOW_UP_REQUIRED: 'Follow-Up Required',
  CANNOT_REPAIR: 'Cannot Repair',
  CANCELLED: 'Cancelled',
  // POR 700-series names (12/7/2026) that differ from the older statuses.
  WORK_STARTED: 'Work Started',
  SERVICE_PAUSED: 'Service Paused',
  UNIT_NEEDS_SWAP: 'Unit Needs to be Swapped',
  SERVICE_CANCELED: 'Service Canceled',
  // POR Internal Repair Order parts operations, added 12/7/2026.
  PARTS_REQUEST_SENT: 'Parts Request Sent',
  PARTS_ON_ORDER: 'Parts On Order',
  PARTS_RECEIVED: 'Parts Received',
};

// The office dashboard's status list since 12/7/2026: POR's Work Order
// Operations 700-799 in POR's order, with the three parts operations (305,
// 310, 320) after Parts Needed (Received stays as the starting status).
const DASHBOARD_STATUSES = [
  'Acknowledged', 'Called Customer - Left Message', 'Waiting on Customer to call back',
  'Resolved via the Phone', 'Outside Vendor Dispatched', 'Dispatched', 'On Site',
  'Work Started', 'Parts Needed', 'Parts Request Sent', 'Parts On Order', 'Parts Received',
  'Service Paused', 'Left Site - Will Schedule Return',
  'Unit Needs to be Swapped', 'Unit Has Been Swapped', 'Pending Approval',
  'Cannot Repair', 'Service Canceled',
];

// POR Work Order Operation for each dashboard status (services/porStatusOps.js
// uses POR's own spelling from its lookup, matched by number).
const POR_OPERATIONS = {
  'Acknowledged': '700 - Acknowledged',
  'Called Customer - Left Message': '701 - Called Customer - Left Message',
  'Waiting on Customer to call back': '702 - Waiting on Customer to call back',
  'Resolved via the Phone': '703 - Resolved via the phone',
  'Outside Vendor Dispatched': '704 - Outside Vendor Dispatched',
  'Dispatched': '710 - Dispatched',
  'On Site': '711 - On Site',
  'Work Started': '720 - Work Started',
  'Parts Needed': '721 - Parts Needed',
  'Parts Request Sent': '305 - Parts Request Sent',
  'Parts On Order': '310 - Parts On Order',
  'Parts Received': '320 - Parts received',
  'Service Paused': '722 - Service Paused',
  'Left Site - Will Schedule Return': '723 - Left Site - Will Schedule Return',
  'Unit Needs to be Swapped': '730 - Unit Needs to be Swapped',
  'Unit Has Been Swapped': '731 - Unit Has Been Swapped',
  'Pending Approval': '740 - Pending Approval',
  'Cannot Repair': '798 - CANNOT REPAIR',
  'Service Canceled': '799 - Service Canceled',
};

// New names behave like the older status they replace (notifications, clock,
// archiving). The new name is what's saved and shown.
const BEHAVES_LIKE = {
  'Work Started': 'In Progress',
  'Service Paused': 'Service is on hold',
  'Unit Needs to be Swapped': 'Unit to be Swapped',
  'Service Canceled': 'Cancelled',
  'Parts Request Sent': 'Parts Needed',
  'Parts On Order': 'Parts Ordered',
  'Parts Received': 'Parts Arrived',
};
const behaviorOf = (status) => BEHAVES_LIKE[status] || status;

// Status changes that must NOT send customer or submitter notifications.
// The route writes the sheet + StatusHistory normally, then short-circuits
// before the notify dispatch. Office can still manually re-send via
// POST /api/notify/:srId if they later decide to inform the customer.
//
//   Called Customer - Left Message — internal trail only
//   Pending Approval               — has its own approval-request email path
//   Cancelled                      — handled out of band by phone
const SILENT_STATUSES = new Set([
  'Called Customer - Left Message',
  'Waiting on Customer to call back',
  'Pending Approval',
  'Cancelled',
  'Service Canceled',
]);

const TECH_STATUSES = [
  // Tech app buttons since 12/7/2026 (Work Started / Service Paused replace
  // Diagnosing / In Progress; the older names stay allowed).
  'Work Started',
  'Service Paused',
  'Dispatched',
  'On Site',
  'Diagnosing',
  'In Progress',
  'Parts Needed',
  'Left Site - Will Schedule Return',
  'Complete',
];

const ALL_STATUS_VALUES = Object.values(STATUSES);

function isValidStatus(status) {
  return ALL_STATUS_VALUES.includes(status);
}

function canTechSetStatus(status) {
  return TECH_STATUSES.includes(status);
}

function canRoleSetStatus(role, status) {
  if (role === 'Manager') return isValidStatus(status);
  if (role === 'Tech') return canTechSetStatus(status);
  return false;
}

module.exports = { STATUSES, TECH_STATUSES, ALL_STATUS_VALUES, SILENT_STATUSES, DASHBOARD_STATUSES, POR_OPERATIONS, behaviorOf, isValidStatus, canTechSetStatus, canRoleSetStatus };
