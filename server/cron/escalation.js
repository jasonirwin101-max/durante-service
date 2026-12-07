const cron = require('node-cron');
const sheets = require('../services/sheets');
const { sendEmail } = require('../services/outlook');

// From the People page once connected ("Escalation emails").
const ESCALATION_RECIPIENTS = require('../services/people').ESCALATION;

const CLOSED_STATUSES = ['Complete', 'Cancelled', 'Service Canceled', 'Cannot Repair'];
const THREE_DAYS_MS = 3 * 24 * 60 * 60 * 1000;

async function runEscalationCheck() {
  console.log('[Escalation] Running check...');
  try {
    const allSRs = await sheets.getAllServiceRequests();
    const now = Date.now();
    const toEscalate = [];

    for (const sr of allSRs) {
      if (CLOSED_STATUSES.includes(sr.Current_Status)) continue;
      if (sr.Escalation_Flag === 'TRUE') continue;
      if (!sr.Status_Updated_At) continue;

      const lastUpdate = new Date(sr.Status_Updated_At).getTime();
      if (now - lastUpdate > THREE_DAYS_MS) {
        toEscalate.push(sr);
      }
    }

    if (toEscalate.length === 0) {
      console.log('[Escalation] No SRs to escalate.');
      return;
    }

    console.log(`[Escalation] ${toEscalate.length} SR(s) to escalate.`);

    // Set Escalation_Flag = TRUE for each
    for (const sr of toEscalate) {
      await sheets.updateServiceRequestField(sr.SR_ID, 'Escalation_Flag', 'TRUE');
    }

    // Build alert email
    const rows = toEscalate.map(sr => {
      const days = Math.floor((now - new Date(sr.Status_Updated_At).getTime()) / 86400000);
      return `<tr>
        <td style="padding:8px;border-bottom:1px solid #eee;font-family:monospace;">${sr.SR_ID}</td>
        <td style="padding:8px;border-bottom:1px solid #eee;">${sr.Company_Name}</td>
        <td style="padding:8px;border-bottom:1px solid #eee;">${sr.Equipment_Description}</td>
        <td style="padding:8px;border-bottom:1px solid #eee;">${sr.Current_Status}</td>
        <td style="padding:8px;border-bottom:1px solid #eee;">${sr.Assigned_Tech || '<em>Unassigned</em>'}</td>
        <td style="padding:8px;border-bottom:1px solid #eee;color:#D42027;font-weight:bold;">${days} days</td>
      </tr>`;
    }).join('');

    // Durante email look (12/2/2026), same as the other service emails.
    const B = require('../services/emailBrand');
    const html = B.open({ title: 'Escalation alert', subtitle: `${toEscalate.length} service request(s) overdue: no update in 3+ days`, width: 700 })
      + `<tr><td style="padding:16px 24px 0 24px;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;border:1px solid ${B.LINE};font-family:${B.FONT};font-size:13px;">
          <thead>
            <tr style="background:#F9FAFB;">
              <th style="padding:8px;text-align:left;font-size:11px;text-transform:uppercase;letter-spacing:0.06em;color:${B.MUTED};">SR#</th>
              <th style="padding:8px;text-align:left;font-size:11px;text-transform:uppercase;letter-spacing:0.06em;color:${B.MUTED};">Company</th>
              <th style="padding:8px;text-align:left;font-size:11px;text-transform:uppercase;letter-spacing:0.06em;color:${B.MUTED};">Equipment</th>
              <th style="padding:8px;text-align:left;font-size:11px;text-transform:uppercase;letter-spacing:0.06em;color:${B.MUTED};">Status</th>
              <th style="padding:8px;text-align:left;font-size:11px;text-transform:uppercase;letter-spacing:0.06em;color:${B.MUTED};">Tech</th>
              <th style="padding:8px;text-align:left;font-size:11px;text-transform:uppercase;letter-spacing:0.06em;color:${B.MUTED};">Age</th>
            </tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
      </td></tr>
      <tr><td style="padding:14px 24px 0 24px;">${B.button(process.env.OFFICE_DASHBOARD_URL || 'https://durante-office.netlify.app', 'Open the Office Dashboard')}</td></tr>
      <tr><td style="padding:14px 24px 6px 24px;font-family:${B.FONT};font-size:12px;color:${B.MUTED};">This is an automated alert from the Durante Equipment service system.</td></tr>`
      + B.close();

    const subject = `Escalation: ${toEscalate.length} overdue service request${toEscalate.length === 1 ? '' : 's'}`;
    for (const email of ESCALATION_RECIPIENTS) {
      await sendEmail(email, subject, html);
    }

    console.log(`[Escalation] Alert sent to ${ESCALATION_RECIPIENTS.length} recipients for ${toEscalate.length} SR(s).`);
  } catch (err) {
    console.error('[Escalation] Error:', err.message);
  }
}

function startEscalationCron() {
  // 8:00 AM Eastern — node-cron supports timezone
  cron.schedule('0 8 * * *', runEscalationCheck, {
    timezone: 'America/New_York',
  });
  console.log('Escalation cron scheduled: daily 8:00 AM ET');
}

module.exports = { startEscalationCron, runEscalationCheck };
