// Google Apps Script — registration intake into a Google Sheet, with a
// confirmation email sent on submit. Handles TWO separate forms posting to
// this same deployment: the Friday Symposium registration (index.html) and
// the Saturday Workshop registration (workshop.html) — routed by a hidden
// "formType" field into their own sheet tabs, so headcounts and
// notifications stay independent.
//
// Setup:
// 1. Create (or open) the Google Sheet you want registrations to land in.
// 2. Extensions > Apps Script. Paste this file's contents in as Code.gs.
// 3. Deploy > New deployment > type "Web app".
//    - Execute as: Me
//    - Who has access: Anyone
// 4. Copy the deployment's /exec URL and put it in both index.html's and
//    workshop.html's <form action="..."> in place of YOUR_SCRIPT_ID.
// 5. Re-deploy (new version) any time you edit this script — the /exec URL
//    only picks up new code after a fresh deployment.
//
// Note: MailApp/GmailApp has a daily send quota (100/day on a plain Gmail
// account, much higher on Google Workspace) — fine for typical symposium
// volumes, but worth knowing if either list grows large.

var HEADERS = ['Timestamp', 'Name', 'Email', 'Affiliation', 'Dietary', 'Sessions', 'Notified'];
var WORKSHOP_HEADERS = ['Timestamp', 'Name', 'Email', 'Affiliation', 'Dietary', 'Notified'];

// Use GmailApp (not MailApp) to send — MailApp's `from` option only reliably
// works for Google Workspace domain aliases; on a plain personal Gmail
// account it silently falls back to the account's own address even with a
// verified "Send mail as" alias. GmailApp sends through the same path as
// Gmail's own web UI, so it actually honors the alias (set up per
// DOMAIN_SETUP.md Section 2 Option B). Requires re-authorizing the script
// for Gmail's broader scope once — run authorizeMailApp() below after
// switching.
var FROM_OPTIONS = { name: 'B-BIS Organizing Team', from: 'info@bangkokbrainimaging.org' };

// Note: the browser can't read this response at all — Apps Script web apps
// don't send CORS headers, so both forms submit with fetch's no-cors mode
// and always show "success" regardless of what happens here. That means
// failures below are invisible to the submitter by platform limitation, not
// by choice. The two things we CAN do: never let a failure here lose data
// that already made it into the sheet, and log every failure to the Errors
// sheet so it's visible to an organizer auditing the spreadsheet.
function doPost(e) {
  var params = (e && e.parameter) || {};
  try {
    if (params.formType === 'workshop') {
      return handleWorkshopSubmission(e, params);
    }
    return handleSymposiumSubmission(e, params);
  } catch (err) {
    logError('doPost', err, params);
    return ContentService
      .createTextOutput(JSON.stringify({ result: 'error', message: String(err) }))
      .setMimeType(ContentService.MimeType.JSON);
  }
}

function handleSymposiumSubmission(e, params) {
  var botReason = detectBot(params);
  if (botReason) {
    logBlocked('symposium', botReason, params);
    return successResponse();
  }

  var sheet = getRegistrationsSheet();
  var sessions = e.parameters['session'] ? e.parameters['session'].join(', ') : '';

  sheet.appendRow([
    new Date(),
    params.name || '',
    params.email || '',
    params.affiliation || '',
    params.dietary || '',
    sessions,
    false
  ]);
  var rowIndex = sheet.getLastRow();

  if (params.email) {
    try {
      sendConfirmationEmail(params.name, params.email);
      sheet.getRange(rowIndex, HEADERS.length).setValue(true);
    } catch (emailErr) {
      // Registration is already saved above — a failed confirmation email
      // (e.g. daily send quota) must not look like a lost registration.
      logError('sendConfirmationEmail', emailErr, params);
    }
  }

  return successResponse();
}

function handleWorkshopSubmission(e, params) {
  var botReason = detectBot(params);
  if (botReason) {
    logBlocked('workshop', botReason, params);
    return successResponse();
  }

  var sheet = getWorkshopRegistrationsSheet();

  sheet.appendRow([
    new Date(),
    params.name || '',
    params.email || '',
    params.affiliation || '',
    params.dietary || '',
    false
  ]);
  var rowIndex = sheet.getLastRow();

  if (params.email) {
    try {
      sendWorkshopConfirmationEmail(params.name, params.email);
      sheet.getRange(rowIndex, WORKSHOP_HEADERS.length).setValue(true);
    } catch (emailErr) {
      logError('sendWorkshopConfirmationEmail', emailErr, params);
    }
  }

  return successResponse();
}

function successResponse() {
  return ContentService
    .createTextOutput(JSON.stringify({ result: 'success' }))
    .setMimeType(ContentService.MimeType.JSON);
}

// Catches basic spam bots without adding any friction (CAPTCHA, etc.) for
// real registrants: a hidden "bbis_hp" field that's invisible to humans but
// that simple bots fill in anyway, plus a hidden "bbis_ts" timestamp (set by
// JS on page load) — a real person can't fill out and submit the form in
// under a couple of seconds, but a script posting straight to this endpoint
// usually does.
function detectBot(params) {
  if (params.bbis_hp) return 'honeypot';
  var loadedAt = Number(params.bbis_ts);
  if (loadedAt && (Date.now() - loadedAt) < 3000) return 'too_fast';
  return null;
}

function logBlocked(where, reason, params) {
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Blocked');
  if (!sheet) {
    sheet = SpreadsheetApp.getActiveSpreadsheet().insertSheet('Blocked');
    sheet.appendRow(['Timestamp', 'Form', 'Reason', 'Name', 'Email']);
  }
  sheet.appendRow([new Date(), where, reason, params.name || '', params.email || '']);
}

function logError(where, err, params) {
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Errors');
  if (!sheet) {
    sheet = SpreadsheetApp.getActiveSpreadsheet().insertSheet('Errors');
    sheet.appendRow(['Timestamp', 'Where', 'Error', 'Name', 'Email']);
  }
  sheet.appendRow([new Date(), where, String(err), params.name || '', params.email || '']);
}

function getRegistrationsSheet() {
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Registrations');
  if (!sheet) {
    sheet = SpreadsheetApp.getActiveSpreadsheet().insertSheet('Registrations');
  }
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(HEADERS);
  }
  return sheet;
}

function getWorkshopRegistrationsSheet() {
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('WorkshopRegistrations');
  if (!sheet) {
    sheet = SpreadsheetApp.getActiveSpreadsheet().insertSheet('WorkshopRegistrations');
  }
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(WORKSHOP_HEADERS);
  }
  return sheet;
}

function sendConfirmationEmail(name, email) {
  var subject = "You're registered — Bangkok Brain Imaging Symposium (B-BIS)";
  var body =
    'Hi ' + (name || 'there') + ',\n\n' +
    'Thanks for registering for the Bangkok Brain Imaging Symposium (B-BIS), ' +
    '29 January 2027 at Rattana Witthayapat Building, 3rd Floor, King Chulalongkorn Memorial Hospital, ' +
    'Thai Red Cross Society, Henri Dunant Rd., Bangkok, Thailand.\n\n' +
    "This confirms your registration for the Symposium. Admission is free, and no further action is " +
    "needed before the event — we'll be in touch if anything changes.\n\n" +
    'Best,\nB-BIS Organizing Team';
  GmailApp.sendEmail(email, subject, body, FROM_OPTIONS);
}

function sendWorkshopConfirmationEmail(name, email) {
  var subject = "You're registered — B-BIS Educational Bootcamp";
  var body =
    'Hi ' + (name || 'there') + ',\n\n' +
    'Thanks for registering for the Bangkok Brain Imaging Symposium (B-BIS) Educational Bootcamp, ' +
    'Saturday, 30 January 2027, Rattana Witthayapat Building, 3rd Floor, King Chulalongkorn Memorial Hospital.\n\n' +
    "This confirms your registration for the Bootcamp — note this is separate from the Friday Symposium and " +
    "does not register you for that event. Admission is free, and space is limited, so please let us know " +
    "if your plans change.\n\n" +
    'Best,\nB-BIS Organizing Team';
  GmailApp.sendEmail(email, subject, body, FROM_OPTIONS);
}

// Run this manually from the editor (function dropdown > authorizeMailApp >
// Run) once, purely to trigger and approve the Gmail OAuth prompt — GmailApp
// needs a broader scope than MailApp, so re-run this after switching.
// Unlike doPost, it takes no event argument, so it won't crash when run
// with no parameters. Safe to delete after you've approved the prompt once.
function authorizeMailApp() {
  GmailApp.sendEmail(Session.getActiveUser().getEmail(), 'B-BIS script authorization test', 'If you got this, GmailApp is authorized.');
}

