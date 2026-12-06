export type NotificationEventKind =
  'approval_needed' | 'event_triggered' | 'run_completed' | 'run_failed';

export interface NotificationRule {
  botId?: string;
  channelId?: string;
  enabled: boolean;
  events: NotificationEventKind[];
  muted: boolean;
}

export interface DesktopDockPreference {
  collapsed: boolean;
  edge: 'left' | 'right';
  enabled: boolean;
}

export interface DesktopHostPreferences {
  dock: DesktopDockPreference;
  locationConsentGranted: boolean;
  windowsGpuAcceleration: boolean;
}

export const defaultDesktopHostPreferences: DesktopHostPreferences = {
  dock: { collapsed: true, edge: 'right', enabled: false },
  locationConsentGranted: false,
  windowsGpuAcceleration: true,
};

export function shouldNotifyEvent(
  rules: readonly NotificationRule[],
  event: { botId?: string; channelId?: string; kind: NotificationEventKind },
): boolean {
  const specific = rules.find(
    (r) =>
      r.enabled &&
      (r.botId === event.botId || !r.botId) &&
      (r.channelId === event.channelId || !r.channelId) &&
      r.events.includes(event.kind),
  );
  if (specific) return !specific.muted;
  // Default: always notify on approval_needed and run_failed.
  return event.kind === 'approval_needed' || event.kind === 'run_failed';
}

export type LiveVoiceState = 'idle' | 'listening' | 'speaking' | 'thinking';

export class LiveVoiceController {
  private state: LiveVoiceState = 'idle';
  private abort = new AbortController();

  get currentState(): LiveVoiceState {
    return this.state;
  }

  startListening(): void {
    this.abort.abort();
    this.abort = new AbortController();
    this.state = 'listening';
  }

  async processUtterance(
    audioPcm: Buffer,
    deps: {
      askAgent: (transcript: string, signal: AbortSignal) => Promise<string>;
      synthesize: (text: string, signal: AbortSignal) => Promise<Buffer>;
      transcribe: (audio: Buffer, signal: AbortSignal) => Promise<string>;
    },
  ): Promise<{ audio: Buffer; reply: string; transcript: string }> {
    const signal = this.abort.signal;
    signal.throwIfAborted();
    this.state = 'thinking';
    const transcript = (await deps.transcribe(audioPcm, signal)).trim();
    signal.throwIfAborted();
    if (!transcript) {
      this.state = 'listening';
      throw new Error('PANABOT_VOICE_EMPTY');
    }
    const reply = await deps.askAgent(transcript, signal);
    signal.throwIfAborted();
    this.state = 'speaking';
    const audio = await deps.synthesize(reply, signal);
    if (!signal.aborted) this.state = 'listening';
    return { audio, reply, transcript };
  }

  interrupt(): void {
    this.abort.abort();
    this.state = 'idle';
  }
}

export function settingsDeepLink(
  section: 'computer' | 'connectors' | 'email' | 'mcp' | 'voice' | 'wallet',
): string {
  return `panabot://settings/${section}`;
}
