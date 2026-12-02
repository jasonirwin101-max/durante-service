// Durante email look (12/2/2026, Jason: "update all the service emails to
// what the others look like now"), the same as the Quote Tracker, Web Quotes
// and Rep Revenue emails: black header with the logo, a red rule, the title in
// caps, Durante red (#D42027) buttons, the tagline at the bottom. Tables and
// inline styles only, so Outlook shows it right.
//
// The logo travels as an inline attachment (cid:durante-logo); outlook.js
// attaches it whenever an email's HTML uses it. The status email templates in
// templates/emails use the same markup.
'use strict';
const fs = require('fs');
const path = require('path');

const BLACK = '#181617';
const RED = '#D42027';
const PAGE = '#F4F2F2';
const LINE = '#E5E7EB';
const INK = '#111827';
const MUTED = '#6B7280';
const FONT = 'Arial,Helvetica,sans-serif';
const LOGO_CID = 'durante-logo';
const TAGLINE = 'Old School Values. New School Speed.';

let LOGO_B64 = null;
try {
  LOGO_B64 = fs.readFileSync(path.join(__dirname, '..', 'assets', 'durante-logo-email.png')).toString('base64');
} catch {
  LOGO_B64 = null;
}

const esc = (s) => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function open({ title, subtitle = '', label = 'Service', width = 640 }) {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width,initial-scale=1" /><title>${esc(title)}</title></head>
<body style="margin:0;padding:0;background-color:${PAGE};font-family:${FONT};color:${INK};line-height:1.5;">
<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" bgcolor="${PAGE}" style="background-color:${PAGE};">
  <tr><td align="center" style="padding:20px 12px;">
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" bgcolor="#ffffff" style="width:100%;max-width:${width}px;background-color:#ffffff;border:1px solid ${LINE};">
      <tr><td bgcolor="${BLACK}" style="background:${BLACK};padding:18px 24px;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
          <td valign="middle"><img src="cid:${LOGO_CID}" width="221" height="47" alt="Durante Equipment" style="display:block;border:0;outline:none;"></td>
          <td align="right" valign="middle" style="font-family:${FONT};font-size:11px;letter-spacing:0.12em;text-transform:uppercase;color:#D1D5DB;font-weight:700;white-space:nowrap;padding-left:12px;">${esc(label)}</td>
        </tr></table>
      </td></tr>
      <tr><td height="4" bgcolor="${RED}" style="background:${RED};font-size:0;line-height:0;">&nbsp;</td></tr>
      <tr><td style="padding:20px 24px 0 24px;">
        <div style="font-family:${FONT};font-size:20px;font-weight:800;letter-spacing:0.04em;text-transform:uppercase;color:${BLACK};">${esc(title)}</div>
        ${subtitle ? `<div style="font-family:${FONT};font-size:13px;color:${MUTED};margin-top:2px;">${esc(subtitle)}</div>` : ''}
      </td></tr>`;
}

function button(url, text) {
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
    <td bgcolor="${RED}" style="background:${RED};border-radius:6px;"><a href="${esc(url)}" style="display:inline-block;padding:11px 20px;font-family:${FONT};font-size:14px;font-weight:700;color:#ffffff;text-decoration:none;">${esc(text)}</a></td>
  </tr></table>`;
}

function close({ note = 'Durante Equipment &middot; Service' } = {}) {
  return `
      <tr><td style="padding:18px 24px;border-top:1px solid ${LINE};font-family:${FONT};font-size:11px;color:${MUTED};">
        <div style="font-weight:700;color:${BLACK};letter-spacing:0.02em;">${TAGLINE}</div>
        <div style="margin-top:2px;">${note}</div>
      </td></tr>
    </table>
  </td></tr>
</table>
</body></html>`;
}

// Graph fileAttachment for the inline logo (outlook.js adds it when the HTML uses it).
function logoAttachment() {
  if (!LOGO_B64) return null;
  return {
    '@odata.type': '#microsoft.graph.fileAttachment',
    name: 'durante-logo.png',
    contentType: 'image/png',
    contentBytes: LOGO_B64,
    contentId: LOGO_CID,
    isInline: true,
  };
}
function withLogo(html, attachments = []) {
  const logo = String(html || '').includes(`cid:${LOGO_CID}`) && !attachments.some((a) => a.contentId === LOGO_CID) ? logoAttachment() : null;
  return logo ? [...attachments, logo] : attachments;
}

module.exports = { BLACK, RED, PAGE, LINE, INK, MUTED, FONT, LOGO_CID, TAGLINE, esc, open, button, close, logoAttachment, withLogo };
