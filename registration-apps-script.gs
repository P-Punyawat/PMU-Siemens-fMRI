// Google Apps Script — pre-registration intake into a Google Sheet,
// with confirmation emails on submit and a manual bulk-announce function.
//
// Setup:
// 1. Create (or open) the Google Sheet you want registrations to land in.
// 2. Extensions > Apps Script. Paste this file's contents in as Code.gs.
// 3. Deploy > New deployment > type "Web app".
//    - Execute as: Me
//    - Who has access: Anyone
// 4. Copy the deployment's /exec URL and put it in index.html's
//    <form action="..."> in place of YOUR_SCRIPT_ID.
// 5. Re-deploy (new version) any time you edit this script — the /exec URL
//    only picks up new code after a fresh deployment.
//
// When registration officially opens:
// - Fill in the registration link/instructions in sendAnnouncementToAll below.
// - In the Apps Script editor, select sendAnnouncementToAll from the function
//   dropdown and click Run. It emails everyone in the sheet exactly once —
//   re-running it (e.g. after adding late pre-registrations) will only email
//   rows that haven't been marked as notified yet.
//
// Note: MailApp has a daily send quota (100/day on a plain Gmail account,
// much higher on Google Workspace) — fine for typical symposium volumes,
// but worth knowing if the list grows large.

var HEADERS = ['Timestamp', 'Name', 'Email', 'Affiliation', 'Dietary', 'Sessions', 'Notified'];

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
// don't send CORS headers, so index.html submits with fetch's no-cors mode
// and always shows "success" regardless of what happens here. That means
// failures below are invisible to the submitter by platform limitation, not
// by choice. The two things we CAN do: never let a failure here lose data
// that already made it into the sheet, and log every failure to the Errors
// sheet so it's visible to an organizer auditing the spreadsheet.
function doPost(e) {
  var params = (e && e.parameter) || {};
  try {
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

    if (params.email) {
      try {
        sendConfirmationEmail(params.name, params.email);
      } catch (emailErr) {
        // Registration is already saved above — a failed confirmation email
        // (e.g. daily MailApp quota) must not look like a lost registration.
        logError('sendConfirmationEmail', emailErr, params);
      }
    }

    return ContentService
      .createTextOutput(JSON.stringify({ result: 'success' }))
      .setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    logError('doPost', err, params);
    return ContentService
      .createTextOutput(JSON.stringify({ result: 'error', message: String(err) }))
      .setMimeType(ContentService.MimeType.JSON);
  }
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

function sendConfirmationEmail(name, email) {
  var subject = "You're on the list — Bangkok Brain Imaging Symposium (B-BIS)";
  var body =
    'Hi ' + (name || 'there') + ',\n\n' +
    'Thanks for pre-registering interest in the Bangkok Brain Imaging Symposium (B-BIS), ' +
    '29–30 January 2027 at the Rattana Wittayapat Building, Faculty of Medicine, Chulalongkorn University.\n\n' +
    "This confirms we've received your pre-registration of interest — it's not a confirmed ticket. " +
    "We'll email you again as soon as full registration opens.\n\n" +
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

// Run manually (function dropdown > sendAnnouncementToAll > Run) once
// registration officially opens. Safe to re-run — only emails rows where
// the Notified column isn't already checked.
function sendAnnouncementToAll() {
  var sheet = getRegistrationsSheet();
  var data = sheet.getDataRange().getValues();
  var subject = 'Registration is now open — Bangkok Brain Imaging Symposium (B-BIS)';

  for (var i = 1; i < data.length; i++) { // skip header row
    var name = data[i][1];
    var email = data[i][2];
    var notified = data[i][6];
    if (!email || notified === true) continue;

    var body =
      'Hi ' + (name || 'there') + ',\n\n' +
      'Registration for the Bangkok Brain Imaging Symposium (B-BIS) is now open.\n\n' +
      '[Add registration link/instructions here before running this function.]\n\n' +
      'Best,\nB-BIS Organizing Team';

    GmailApp.sendEmail(email, subject, body, FROM_OPTIONS);
    sheet.getRange(i + 1, 7).setValue(true); // mark Notified
  }
}
