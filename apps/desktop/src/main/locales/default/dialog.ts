const dialog = {
  'about.button': 'OK',
  'about.detail': 'An LLM-powered chat app',
  'about.message': '{{appName}} {{appVersion}}',
  'about.title': 'About',
  'computer.allow': 'Allow this session',
  'computer.explain':
    'This agent can see your windows and screen, send observations to the selected model, and use your mouse and keyboard. The agent can create new text files in Documents. Press Ctrl+Alt+Shift+F12 to stop, even outside Panachat.',
  'computer.scheduleAllow': 'Allow for this schedule',
  'computer.scheduleExplain':
    'When “{{routine}}” runs, {{bot}} may see the desktop and use the mouse and keyboard while Panachat is open and the desktop is unlocked. It can create new text files in Documents. You can revoke this permission in the schedule or press Ctrl+Alt+Shift+F12 to stop an active run.',
  'computer.scheduleTitle': 'Allow desktop control for this schedule?',
  'computer.title': 'Allow full desktop control?',
  'confirm.cancel': 'Cancel',
  'confirm.no': 'Cancel',
  'confirm.title': 'Please confirm',
  'confirm.yes': 'Continue',
  'connector.allowOnce': 'Allow once',
  'connector.details':
    '{{botName}} wants to run {{tool}} on the shared PanaChat connection {{connector}}. Review the arguments before allowing it.',
  'connector.title': 'Allow this connector action?',
  'error.button': 'OK',
  'error.detail': "Couldn't complete the action. Retry or try again later.",
  'error.message': 'An error occurred',
  'error.title': 'Error',
  'fullDiskAccess.message':
    'Panachat needs Full Disk Access to read files and enable knowledge base features. Please grant access in System Settings.',
  'fullDiskAccess.openSettings': 'Open Settings',
  'fullDiskAccess.skip': 'Later',
  'fullDiskAccess.title': 'Full Disk Access Required',
  'screenCaptureAccess.cancel': 'Later',
  'screenCaptureAccess.detail':
    'Open System Settings, enable Screen Recording for Panachat, then try Quick Composer again.',
  'screenCaptureAccess.message':
    'Quick Composer needs Screen Recording permission before it can capture screenshots.',
  'screenCaptureAccess.openSettings': 'Open Settings',
  'screenCaptureAccess.title': 'Screen Recording Permission Required',
  'update.downloadAndInstall': 'Download and Install',
  'update.downloadComplete': 'Download Complete',
  'update.downloadCompleteMessage': 'Update downloaded. Install now?',
  'update.installLater': 'Install Later',
  'update.installNow': 'Install Now',
  'update.later': 'Remind Me Later',
  'update.newVersion': 'New Version Found',
  'update.newVersionAvailable': 'New version: {{version}}',
  'update.skipThisVersion': 'Skip This Version',
};

export default dialog;
