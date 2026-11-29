import type { ConnectorId } from '~common/panabot/integrations';

export const panabotNativeConnectors = {
  bitwarden: 'Bitwarden',
  discord: 'Discord',
  github: 'GitHub',
  onepassword: '1Password',
  protonpass: 'Proton Pass',
  slack: 'Slack',
  telegram: 'Telegram',
  whatsapp: 'WhatsApp',
} as const satisfies Record<ConnectorId, string>;
