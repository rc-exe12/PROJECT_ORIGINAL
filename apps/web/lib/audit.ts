/** Plain-language names for the activity log. Unknown types are shown as they are. */
const LABELS: Record<string, string> = {
  'setup.completed': 'Vault created',
  'setup.bad_code': 'Setup code refused',
  'setup.bad_totp': 'Setup authenticator code refused',
  'login.success': 'Signed in',
  'login.failed': 'Sign-in refused',
  'logout.all': 'Signed out everywhere',
  'stepup.granted': 'Password and code confirmed',
  'stepup.failed': 'Confirmation refused',
  'password.changed': 'Master password changed',
  'mfa.enroll_started': 'New authenticator started',
  'mfa.enroll_failed': 'New authenticator code refused',
  'mfa.enrolled': 'Authenticator changed',
  'mfa.disabled': 'Authenticator turned off',
  'recovery.started': 'Recovery started',
  'recovery.key_checked': 'Recovery key checked',
  'recovery.bad_key': 'Recovery key refused',
  'recovery.bad_code': 'Recovery code refused',
  'recovery.completed': 'Recovery completed',
  'item.created': 'Item added',
  'item.updated': 'Item changed',
  'item.trashed': 'Item moved to trash',
  'item.restored': 'Item restored',
  'item.purged': 'Item deleted for good',
  'item.conflict': 'Item changed somewhere else',
};

export function auditLabel(type: string): string {
  return LABELS[type] ?? type;
}
