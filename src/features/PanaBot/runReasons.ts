const problems = {
  PANABOT_ACCOUNT_CHANGED: 'reason.identity',
  PANABOT_COMPUTER_BUSY: 'reason.computerUnavailable',
  PANABOT_COMPUTER_DECLINED: 'reason.computerDeclined',
  PANABOT_COMPUTER_UNAVAILABLE: 'reason.computerUnavailable',
  PANABOT_CONSENT_REQUIRED: 'reason.consent',
  PANABOT_DEVICE_LOCKED: 'reason.device',
  PANABOT_DOCUMENTS_UNWRITABLE: 'reason.documentsUnwritable',
  PANABOT_DOWNLOADS_UNREADABLE: 'reason.downloadsUnreadable',
  PANABOT_FILE_CHANGED: 'reason.file',
  PANABOT_FILE_FORMAT: 'reason.file',
  PANABOT_FILE_MISSING: 'reason.file',
  PANABOT_GITHUB_CONNECTION: 'reason.githubConnection',
  PANABOT_GITHUB_DECLINED: 'reason.githubDeclined',
  PANABOT_GITHUB_READ: 'reason.githubRead',
  PANABOT_KEYCHAIN_UNAVAILABLE: 'reason.vault',
  PANABOT_MODEL_DENIED: 'reason.model',
  PANABOT_OUTPUT_EXISTS: 'reason.outputExists',
  PANABOT_PREVIOUS_STEP_STOPPED: 'reason.previous',
  PANABOT_QUIT: 'reason.interrupted',
  PANABOT_RATE_LIMIT: 'reason.rate',
  PANABOT_REQUEST_UNCERTAIN: 'reason.uncertain',
  PANABOT_RUN_DEADLINE: 'reason.runDeadline',
  PANABOT_RUN_INTERRUPTED: 'reason.interrupted',
  PANABOT_SCOPE_DENIED: 'reason.identity',
  PANABOT_SIGN_IN: 'reason.identity',
  PANABOT_TOOL_INPUT: 'reason.tool',
  PANABOT_TOOL_LIMIT: 'reason.tool',
  PANABOT_UNAVAILABLE: 'reason.network',
  PANABOT_VAULT_UNREADABLE: 'reason.vault',
  PANABOT_WORKFLOW_CONDITION: 'tools.skipped',
  interrupted: 'reason.interrupted',
} as const;

export function runReasonKeys(organization: boolean) {
  return {
    ...problems,
    PANABOT_BILLING: organization ? 'reason.billingOrganization' : 'reason.billing',
    PANABOT_BILLING_INACTIVE: organization
      ? 'reason.billingOrganization'
      : 'reason.billingInactive',
    PANABOT_BILLING_KEY: 'reason.billingKey',
  } as const;
}
