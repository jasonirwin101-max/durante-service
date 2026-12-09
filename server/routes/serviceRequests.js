const express = require('express');
const { authMiddleware } = require('../middleware/auth');
const { isValidStatus, canRoleSetStatus, STATUSES, SILENT_STATUSES, behaviorOf } = require('../utils/statusFlow');
const sheets = require('../services/sheets');
const { fireNotifications, sendApprovalRequest } = require('../services/notifications');
const { processNotes } = require('../services/translate');
const { formatNoteStamp, toIsoUtc, parseDate } = require('../utils/datetime');
const crypto = require('crypto');

const router = express.Router();

// All routes below require authentication
router.use(authMiddleware);

const CLOCK_RESUME_STATUSES = new Set(['Dispatched', 'On Site', 'Work Started']);
// Service Paused pauses the clock like Left Site (12/7/2026).
const CLOCK_PAUSE_STATUSES = new Set(['Left Site - Will Schedule Return', 'Service Paused']);

function formatTotalTime(totalSec) {
  const sec = Math.max(0, Math.floor(totalSec || 0));
  if (sec < 60) return `${sec}s`;
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return h > 0 ? `${h}h ${m}m ${s}s` : `${m}m ${s}s`;
}

// Compute clock-field updates for a status change. Returns an object of
// fields to merge into the sheet update batch. Defensive: never restarts a
// running clock, never adds elapsed when not running, handles Complete-while-
// paused correctly (no extra elapsed window to add).
function computeClockUpdates(sr, status, nowIso, srId) {
  const updates = {};
  const clockStatus = sr.Clock_Status || '';
  const clockTotalSec = parseInt(sr.Clock_Total_Seconds || '0', 10) || 0;
  const clockStartIso = sr.Clock_Start || '';

  if (CLOCK_RESUME_STATUSES.has(status)) {
    if (clockStatus === '' || clockStatus === 'paused') {
      updates.Clock_Start = nowIso;
      updates.Clock_Status = 'running';
      updates.Clock_Paused_At = '';
      console.log(`[CLOCK] ${clockStatus === 'paused' ? 'Resumed' : 'Started'} for SR: ${srId}`);
    }
    // Already running → no-op (preserve segment start)
  } else if (CLOCK_PAUSE_STATUSES.has(status)) {
    if (clockStatus === 'running' && clockStartIso) {
      const elapsed = Math.floor((new Date(nowIso).getTime() - new Date(clockStartIso).getTime()) / 1000);
      const newTotal = clockTotalSec + Math.max(0, elapsed);
      updates.Clock_Total_Seconds = String(newTotal);
      updates.Clock_Paused_At = nowIso;
      updates.Clock_Status = 'paused';
      console.log(`[CLOCK] Paused for SR: ${srId}, total so far: ${newTotal}s`);
    }
    // Not running → no-op
  } else if (status === STATUSES.COMPLETE || status === STATUSES.PENDING_APPROVAL) {
    // Pending Approval stops the clock too — work is done from the tech's
    // perspective, the office review is administrative. If the office
    // rejects, status flips to In Progress and the tech can tap Dispatched
    // / On Site again to resume.
    let finalTotal = clockTotalSec;
    if (clockStatus === 'running' && clockStartIso) {
      const elapsed = Math.floor((new Date(nowIso).getTime() - new Date(clockStartIso).getTime()) / 1000);
      finalTotal = clockTotalSec + Math.max(0, elapsed);
    }
    updates.Clock_Total_Seconds = String(finalTotal);
    updates.Clock_Status = 'stopped';
    updates.Total_Service_Time = formatTotalTime(finalTotal);
    console.log(`[CLOCK] Stopped for SR: ${srId}, total: ${updates.Total_Service_Time}`);
  }

  return updates;
}

function formatNoteDateTime(iso) {
  return formatNoteStamp(iso);
}

// ETA can be a free-text string ("Between 2-4 PM") OR a datetime-local value
// from the office picker ("2026-05-25T14:00"). Normalize the latter to a
// proper ISO UTC string so downstream formatters render the right wall-time
// regardless of where Node is running.
function normalizeDateTimeField(value) {
  if (!value) return value;
  const s = String(value).trim();
  if (!s) return s;
  // Naive datetime-local — looks like an ISO date+time with no TZ marker.
  if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(s)) {
    const d = parseDate(s); // treats as ET wall time
    if (d && !isNaN(d.getTime())) return d.toISOString();
  }
  return s;
}

// GET /api/requests — get all service requests (filtered by role)
router.get('/', async (req, res) => {
  try {
    const all = await sheets.getAllServiceRequests();
    const { role, name } = req.user;

    let results;
    if (role === 'Manager' || role === 'Sales') {
      results = all;
    } else if (role === 'Tech') {
      results = all.filter(sr => sr.Assigned_Tech === name);
    } else {
      results = [];
    }

    // Optional query filters
    const { status, tech, company } = req.query;
    if (status) results = results.filter(sr => sr.Current_Status === status);
    if (tech) results = results.filter(sr => sr.Assigned_Tech === tech);
    if (company) results = results.filter(sr =>
      sr.Company_Name.toLowerCase().includes(company.toLowerCase())
    );

    console.log(`[REQUESTS] role=${role} name=${name} total=${all.length} returned=${results.length}`);
    res.set('Cache-Control', 'no-store');
    res.json(results);
  } catch (err) {
    console.error('Get requests error:', err);
    res.status(500).json({ error: 'Failed to fetch service requests' });
  }
});

// GET /api/requests/completed — list archived completed SRs
router.get('/completed', async (req, res) => {
  try {
    const all = await sheets.getAllCompletedRequests();
    const { role, name } = req.user;

    let results;
    if (role === 'Manager' || role === 'Sales') {
      results = all;
    } else if (role === 'Tech') {
      results = all.filter(sr => sr.Assigned_Tech === name);
    } else {
      results = [];
    }

    console.log(`[COMPLETED] role=${role} name=${name} total=${all.length} returned=${results.length}`);
    res.set('Cache-Control', 'no-store');
    res.json(results);
  } catch (err) {
    console.error('Get completed error:', err);
    res.status(500).json({ error: 'Failed to fetch completed requests' });
  }
});

// GET /api/requests/:id — get single SR with history
router.get('/:id', async (req, res) => {
  try {
    const sr = await sheets.getServiceRequestById(req.params.id);
    if (!sr) return res.status(404).json({ error: 'Service request not found' });

    const history = await sheets.getStatusHistoryBySrId(req.params.id);

    res.json({ ...sr, statusHistory: history });
  } catch (err) {
    console.error('Get request error:', err);
    res.status(500).json({ error: 'Failed to fetch service request' });
  }
});

// PATCH /api/requests/:id/status — update status
router.patch('/:id/status', async (req, res) => {
  try {
    const { status, notes, internalNotes, customerNotes, eta, scheduledDate, unitNumber, resolutionNotes } = req.body;
    const { role, name } = req.user;
    // Offline tech app (12/9/2026): an update saved on the phone with no signal
    // arrives later with clientAt = when the tech tapped it. That time is used
    // for the history and the clock (so the time sheets stay right), within the
    // last 7 days and not in the future.
    const serverNow = Date.now();
    const clientMs = req.body.clientAt ? Date.parse(req.body.clientAt) : NaN;
    const useClient = Number.isFinite(clientMs) && clientMs <= serverNow + 2 * 60 * 1000 && clientMs >= serverNow - 7 * 864e5;
    const lateMin = useClient ? Math.max(0, (serverNow - clientMs) / 60000) : 0;

    if (!status) {
      return res.status(400).json({ error: 'Status is required' });
    }

    if (!isValidStatus(status)) {
      return res.status(400).json({ error: `Invalid status: ${status}` });
    }

    if (!canRoleSetStatus(role, status)) {
      return res.status(403).json({ error: `Role ${role} cannot set status to ${status}` });
    }

    // Tech-initiated Complete goes to Pending Approval first. Managers bypass
    // approval (they ARE the approver). Token is generated here, saved on the
    // SR row, and surfaced in the approval-request email below.
    let effectiveStatus = status;
    let approvalToken = null;
    if (status === STATUSES.COMPLETE) {
      // Log every Complete attempt so a stale-deploy / wrong-role situation is
      // visible in Railway logs without needing to bisect. role is exact-match
      // — only literal "Tech" triggers the two-stage flow.
      console.log(`[Approval] Status=Complete check: role="${role}" name="${name}" sr="${req.params.id}" — ${role === 'Tech' ? 'INTERCEPTING → Pending Approval' : 'BYPASSING approval (role !== Tech)'}`);
    }
    if (role === 'Tech' && status === STATUSES.COMPLETE) {
      effectiveStatus = STATUSES.PENDING_APPROVAL;
      approvalToken = crypto.randomBytes(16).toString('hex'); // 32 hex chars
      console.log(`[Approval] Tech ${name} marked ${req.params.id} Complete — converted to Pending Approval, token=${approvalToken.substring(0, 8)}...`);
    }

    // Customer-facing note required on Mark Complete
    const customerNotesRaw = (customerNotes !== undefined ? customerNotes : notes) || '';
    if (status === STATUSES.COMPLETE && !customerNotesRaw.trim()) {
      return res.status(400).json({ error: 'Customer Update is required when marking Complete' });
    }
    // Resolution notes required for Resolved via the Phone
    if (status === STATUSES.PHONE_RESOLVED && (!resolutionNotes || !resolutionNotes.trim())) {
      return res.status(400).json({ error: 'Resolution Notes are required for "Resolved via the Phone"' });
    }

    // Check SR exists
    const sr = await sheets.getServiceRequestById(req.params.id);
    if (!sr) return res.status(404).json({ error: 'Service request not found' });

    const now = useClient ? new Date(clientMs).toISOString() : new Date(serverNow).toISOString();
    let lateTag = '';
    let superseded = false;
    if (useClient) {
      // The phone retries until it hears back: the same tap is saved once.
      const hist = await sheets.getStatusHistoryBySrId(req.params.id).catch(() => []);
      if (hist.some((h) => h.Timestamp === now && h.Updated_By === name && h.Status === effectiveStatus)) {
        console.log(`[offline] ${req.params.id} ${effectiveStatus} by ${name} at ${now}: already saved, ignoring the repeat`);
        return res.json({ message: 'Already saved', srId: req.params.id, status: effectiveStatus, duplicate: true });
      }
      if (lateMin >= 2) {
        const sentAt = formatNoteDateTime(new Date(serverNow).toISOString());
        lateTag = `Saved on the tech's phone with no signal at ${formatNoteDateTime(now)}, received ${sentAt}`;
        // Someone changed the job after the tech's tap: keep the newer status,
        // record the tech's update in the history with its real time.
        const lastChange = Date.parse(sr.Status_Updated_At || '');
        if (Number.isFinite(lastChange) && lastChange > clientMs) {
          superseded = true;
          lateTag += `. Not made the current status: the job was updated after (${sr.Current_Status})`;
        }
        console.log(`[offline] ${req.params.id} ${effectiveStatus} by ${name}: ${lateTag}`);
      }
    }

    // Build updates
    const updates = superseded ? {} : {
      Current_Status: effectiveStatus,
      Status_Updated_At: now,
      Status_Updated_By: name,
    };

    if (effectiveStatus === STATUSES.PENDING_APPROVAL && !superseded) {
      // A manager can pick Pending Approval too (POR 740); the approval email
      // needs a token either way (it went out with token=null before).
      if (!approvalToken) approvalToken = crypto.randomBytes(16).toString('hex');
      updates.Approval_Token = approvalToken;
      updates.Approval_Token_Created_At = now;
      updates.Approval_Token_Used = 'FALSE';
    }
    if (effectiveStatus === STATUSES.PHONE_RESOLVED) {
      updates.Phone_Resolution_Notes = resolutionNotes.trim();
      updates.Resolved_By = name;
    }

    if (eta) {
      const normalizedEta = normalizeDateTimeField(eta);
      console.log(`[ETA DEBUG] Saving ETA: "${eta}" → "${normalizedEta}" (type: ${typeof eta})`);
      updates.ETA = normalizedEta;
    }
    if (scheduledDate) updates.Scheduled_Date = normalizeDateTimeField(scheduledDate);
    if (unitNumber) updates.Unit_Number = unitNumber;

    // New POR status names behave like the status they replace (12/7/2026).
    const behavior = behaviorOf(effectiveStatus);
    const clockKey = ['Work Started', 'Service Paused'].includes(effectiveStatus) ? effectiveStatus : behavior;
    if (!superseded) Object.assign(updates, computeClockUpdates(sr, clockKey, now, req.params.id));

    const stamp = formatNoteDateTime(now);

    // Process customer-facing notes (Tech_Notes column) — translate each new note
    // independently, prefix with timestamp, and APPEND to the existing column.
    // Capture the translated text for use in this status update's customer notification.
    let translatedCustomerNote = '';
    if (customerNotesRaw && customerNotesRaw.trim()) {
      const original = customerNotesRaw.trim();
      console.log('[TRANSLATE] Customer note (input):', original);
      const translated = await processNotes(original);
      console.log('[TRANSLATE] Customer translated:', translated.text, '| wasSpanish:', !!translated.original);
      translatedCustomerNote = translated.text;
      const newLine = `${stamp} — ${translated.text}`;
      updates.Tech_Notes = sr.Tech_Notes ? `${sr.Tech_Notes}\n${newLine}` : newLine;
      if (translated.original) {
        const origLine = `${stamp} — ${translated.original}`;
        updates.Tech_Notes_Original = sr.Tech_Notes_Original
          ? `${sr.Tech_Notes_Original}\n${origLine}`
          : origLine;
      }
    }

    // Process internal notes (Internal_Notes column) — same translate + stack flow.
    let translatedInternalNote = '';
    if (internalNotes && internalNotes.trim()) {
      const original = internalNotes.trim();
      console.log('[TRANSLATE] Internal note (input):', original);
      const translated = await processNotes(original);
      console.log('[TRANSLATE] Internal translated:', translated.text, '| wasSpanish:', !!translated.original);
      translatedInternalNote = translated.text;
      const newLine = `${stamp} — ${translated.text}`;
      updates.Internal_Notes = sr.Internal_Notes ? `${sr.Internal_Notes}\n${newLine}` : newLine;
      if (translated.original) {
        const origLine = `${stamp} — ${translated.original}`;
        updates.Internal_Notes_Original = sr.Internal_Notes_Original
          ? `${sr.Internal_Notes_Original}\n${origLine}`
          : origLine;
      }
    }

    // Service_Completed flag distinguishes successful completion vs cancellation
    // in reporting. Complete + Phone_Resolved → TRUE. Cancelled → FALSE.
    if (!superseded && (effectiveStatus === STATUSES.COMPLETE || effectiveStatus === STATUSES.PHONE_RESOLVED)) {
      updates.Service_Completed = 'TRUE';
    }
    if (!superseded && behavior === STATUSES.CANCELLED) {
      updates.Service_Completed = 'FALSE';
    }

    // Update ServiceRequests sheet
    if (Object.keys(updates).length) await sheets.updateServiceRequestFields(req.params.id, updates);

    // POR Operation for this status (12/7/2026). porSync comes from the test
    // dashboard; SERVICE_STATUS_TO_POR=on does it for every status change.
    // The dashboard keeps the change either way; a problem comes back as porWarning.
    let porUpdated = false, porWarning = null;
    // fromPor: this change came from POR (services/porStatusSync.js), so
    // nothing goes back to POR.
    const fromPor = req.body.fromPor ? String(req.body.fromPor) : '';
    const toPor = !fromPor && !superseded && (req.body.porSync === true || String(process.env.SERVICE_STATUS_TO_POR || '').toLowerCase() === 'on');
    if (toPor && (role === 'Manager' || role === 'Tech')) {
      const r = await require('../services/porStatusOps').setStatusOperation(sr, effectiveStatus);
      porUpdated = !!(r.ok && !r.skipped);
      if (!r.ok) porWarning = r.warning;
      // Remember what the dashboard set, so the POR sync doesn't treat it as a POR change.
      if (r.ok && r.label) {
        const c = (String(r.label).match(/^(\d+)/) || [])[1];
        if (c) await sheets.updateServiceRequestField(req.params.id, 'POR_Op_Seen', c).catch(() => {});
      }
    }

    // Re-read the SR with updated fields for notification templates
    const updatedSr = await sheets.getServiceRequestById(req.params.id);

    // Three paths from here:
    //   1. Pending Approval — send ONLY the approval-request email to service@.
    //   2. SILENT_STATUSES (Cancelled, Called Customer - Left Message, etc.)
    //      — write the status + history but suppress customer/submitter
    //      notifications. Manager can re-send manually via /api/notify if they
    //      later decide to inform the customer.
    //   3. Anything else — fire customer + submitter notifications.
    // Notification dispatch is wrapped in try/catch so a transient send failure
    // does not abort the archive step below — that was the original bug.
    let notifyResult = {
      customerNotified: false, submitterNotified: false,
      smsSent: false, emailSent: false, ratingToken: null,
    };
    // Test dashboard (12/7/2026, Jason): status changes sent with quiet:true
    // notify nobody (no customer, submitter or approval emails/texts).
    const quiet = req.body.quiet === true;
    // A late offline update: no customer/submitter texts about a status that is
    // already old (the approval email to service@ still goes out).
    const staleForCustomer = superseded || lateMin >= 15;
    if (superseded) {
      console.log(`[Status] ${req.params.id} ${effectiveStatus} by ${name}: offline update older than the current status, history only`);
    } else if (quiet) {
      console.log(`[Status] ${req.params.id} → ${effectiveStatus} by ${name} — test dashboard, no notifications sent`);
    } else if (effectiveStatus === STATUSES.PENDING_APPROVAL) {
      sendApprovalRequest(updatedSr, approvalToken).catch(err =>
        console.error('[Approval] Request email failed:', err.message)
      );
    } else if (SILENT_STATUSES.has(effectiveStatus)) {
      console.log(`[Status] ${req.params.id} → ${effectiveStatus} by ${name} — silent status, skipping notifications`);
    } else if (staleForCustomer) {
      console.log(`[Status] ${req.params.id} → ${effectiveStatus} by ${name} — sent ${Math.round(lateMin)} min late from an offline phone, customer and submitter not notified`);
    } else {
      const customerNoteForNotif = effectiveStatus === STATUSES.PHONE_RESOLVED
        ? (resolutionNotes || '').trim()
        : translatedCustomerNote;
      try {
        notifyResult = await fireNotifications(updatedSr, behavior, {
          customerNote: customerNoteForNotif,
          internalNote: translatedInternalNote,
        });
      } catch (err) {
        console.error(`[Status] fireNotifications threw for ${req.params.id} → ${effectiveStatus} — continuing to archive:`, err.message);
      }
    }

    // Build notes with rating token if COMPLETE
    let historyNotes = customerNotesRaw || '';
    if (effectiveStatus === STATUSES.PENDING_APPROVAL) {
      historyNotes = historyNotes
        ? `${historyNotes} | Awaiting service@ review`
        : 'Pending Approval — Awaiting service@ review';
    }
    if (effectiveStatus === STATUSES.PHONE_RESOLVED) {
      historyNotes = `Resolved via the Phone by ${name} — ${resolutionNotes.trim()}`;
    }
    if (effectiveStatus === STATUSES.COMPLETE) {
      const tag = `Marked Complete by ${name} from dashboard`;
      historyNotes = historyNotes ? `${historyNotes} | ${tag}` : tag;
    }
    if (behavior === STATUSES.CANCELLED) {
      const tag = `${effectiveStatus} by ${name} from dashboard`;
      historyNotes = historyNotes ? `${historyNotes} | ${tag}` : tag;
    }
    if (quiet) {
      historyNotes = historyNotes ? `${historyNotes} | Test dashboard: no notifications sent` : 'Test dashboard: no notifications sent';
    }
    if (fromPor) {
      const tag = `Status changed in POR (${fromPor})`;
      historyNotes = historyNotes ? `${historyNotes} | ${tag}` : tag;
    }
    if (lateTag) {
      const tag = lateTag + (!superseded && lateMin >= 15 && !SILENT_STATUSES.has(effectiveStatus) && effectiveStatus !== STATUSES.PENDING_APPROVAL ? '. Customer not notified (late)' : '');
      historyNotes = historyNotes ? `${historyNotes} | ${tag}` : tag;
    }
    if (notifyResult.ratingToken) {
      historyNotes = historyNotes
        ? `${historyNotes} | RATING_TOKEN:${notifyResult.ratingToken}`
        : `RATING_TOKEN:${notifyResult.ratingToken}`;
    }

    // Append to StatusHistory with notification results — wrapped so a sheet
    // hiccup here does not abort the archive step below.
    try {
      await sheets.appendStatusHistory({
        SR_ID: req.params.id,
        Status: effectiveStatus,
        Notes: historyNotes,
        Updated_By: name,
        Role: role,
        Timestamp: now,
        Customer_Notified: notifyResult.customerNotified ? 'TRUE' : 'FALSE',
        Submitter_Notified: notifyResult.submitterNotified ? 'TRUE' : 'FALSE',
        SMS_Sent: notifyResult.smsSent ? 'TRUE' : 'FALSE',
        Email_Sent: notifyResult.emailSent ? 'TRUE' : 'FALSE',
      });
    } catch (err) {
      console.error(`[Status] appendStatusHistory failed for ${req.params.id}:`, err.message);
    }

    // Archive on any terminal status. Pending Approval is NOT terminal — the
    // approve-completion endpoint archives. All three terminal states funnel
    // through sheets.archiveServiceRequest for consistency.
    const ARCHIVE_STATUSES = new Set([STATUSES.COMPLETE, STATUSES.PHONE_RESOLVED, STATUSES.CANCELLED]);
    let archived = false;
    if (ARCHIVE_STATUSES.has(behavior) && !superseded) {
      try {
        await sheets.archiveServiceRequest(req.params.id, updatedSr);
        archived = true;
        console.log(`[archive] ${req.params.id} moved to CompletedRequests (status=${effectiveStatus})`);
      } catch (err) {
        console.error(`[archive] Failed to archive ${req.params.id}:`, err.message);
      }
    }

    res.json({
      message: `Status updated to ${effectiveStatus}`,
      srId: req.params.id,
      status: effectiveStatus,
      updatedAt: now,
      notifications: notifyResult,
      archived,
      pendingApproval: effectiveStatus === STATUSES.PENDING_APPROVAL,
      porUpdated,
      porWarning,
      late: lateMin >= 2,
      superseded,
    });
  } catch (err) {
    console.error('Status update error:', err);
    res.status(500).json({ error: 'Failed to update status' });
  }
});

// PATCH /api/requests/:id — update other fields (office only)
router.patch('/:id', async (req, res) => {
  try {
    if (req.user.role !== 'Manager') {
      return res.status(403).json({ error: 'Only Managers can update SR fields' });
    }

    const sr = await sheets.getServiceRequestById(req.params.id);
    if (!sr) return res.status(404).json({ error: 'Service request not found' });

    const allowedFields = [
      'Assigned_Tech', 'ETA', 'Scheduled_Date', 'Internal_Notes',
      'Operator_Issue', 'Customer_Charged', 'Amount_Charged',
    ];

    const updates = {};
    for (const field of allowedFields) {
      if (req.body[field] !== undefined) {
        // Normalize naive datetime-local values on the time fields so they
        // round-trip through the sheet as ISO UTC.
        if (field === 'ETA' || field === 'Scheduled_Date') {
          updates[field] = normalizeDateTimeField(req.body[field]);
        } else {
          updates[field] = req.body[field];
        }
      }
    }

    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ error: 'No valid fields to update' });
    }

    // Assigned tech goes to the linked POR work order too (12/4/2026). The
    // dashboard keeps the change either way; a POR problem comes back as
    // porWarning for the office to see.
    let porWarning = null, porUpdated = false;
    if (updates.Assigned_Tech !== undefined && String(updates.Assigned_Tech || '') !== String(sr.Assigned_Tech || '') && sr.POR_Work_Order) {
      const r = await require('../services/porAssign').pushAssignment(sr, updates.Assigned_Tech);
      if (r.ok && r.seen) { updates.POR_Assigned_Seen = r.seen; porUpdated = true; }
      if (!r.ok) porWarning = r.warning;
    }

    await sheets.updateServiceRequestFields(req.params.id, updates);
    res.json({ message: 'Service request updated', srId: req.params.id, updates, porUpdated, porWarning });
  } catch (err) {
    console.error('Update SR error:', err);
    res.status(500).json({ error: 'Failed to update service request' });
  }
});

module.exports = router;
