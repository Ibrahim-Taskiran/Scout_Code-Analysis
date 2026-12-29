'use strict';

const { Notification } = require('electron');
const { t } = require('./i18n');

/**
 * Send an OS notification.
 * @param {string} title - Notification title
 * @param {string} body - Notification body text
 */
function sendNotification(title, body) {
  if (!Notification.isSupported()) {
    console.warn('[NotificationService] OS notifications not supported on this platform.');
    return;
  }

  const notification = new Notification({
    title,
    body,
    silent: false,
  });

  notification.show();
}

/**
 * Send a formatted notification when analysis is complete.
 * @param {string} projectName - Name of the analyzed project
 * @param {number} score - Overall analysis score (0-10)
 * @param {string} language - 'tr' or 'en'
 */
function notifyAnalysisComplete(projectName, score, language) {
  sendNotification(
    t(language, 'notification.complete', { name: projectName }),
    `${t(language, 'results.overallScore')}: ${score.toFixed(1)} / 10`
  );
}

module.exports = {
  notifyAnalysisComplete,
};
