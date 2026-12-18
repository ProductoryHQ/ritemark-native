/** Only display data crosses from the host to the role card. */
export type RolePhoneState =
  | { status: 'off' }
  | { status: 'on' | 'other-computer' | 'stopped-working'; botUsername: string };

export type PhoneSetupStep =
  | { kind: 'connecting' | 'waiting' | 'done' | 'cancelled' }
  | { kind: 'qr'; url: string }
  | { kind: 'password'; invalid: boolean }
  | { kind: 'owner'; name: string; username?: string }
  | { kind: 'error'; message: string; madeBot?: string };

type Request = { roleId: string; requestId: string };
export type PhoneAction =
  | { type: 'roles/phone-state' | 'roles/phone-qr' | 'roles/phone-cancel' | 'roles/phone-off' }
  | { type: 'roles/phone-password'; password: string }
  | { type: 'roles/phone-paste'; key: string }
  | { type: 'roles/phone-owner'; yes: boolean };

export type PhoneRequest = Request & PhoneAction;

export type PhoneMessage = Request & (
  | { type: 'roles/phone-state-result'; state: RolePhoneState; qrAvailable: boolean; turnedOff?: boolean; error?: string }
  | { type: 'roles/phone-step'; step: PhoneSetupStep }
);
