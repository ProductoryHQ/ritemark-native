import { useEffect, useMemo, useRef, useState, type ComponentProps } from 'react';
import type { PhoneAction, PhoneMessage, PhoneSetupStep, RolePhoneState } from '../../../../../src/phone/phoneProtocol';
import { vscode } from '../../../lib/vscode';
import { Button } from '../../ui/button';
import { Tooltip } from '../../ui/tooltip';
import { Icon } from '../../ui/Icon';
import { Dialog, DialogBody, DialogContent, DialogHeader, DialogTitle } from '../../ui/dialog';
import { Popover, PopoverContent, PopoverTrigger } from '../../ui/popover';
import { pageCodeOf, pageCodePath, QUIET_ZONE } from '../../decks/present/pageCode';

function Action({ children, ...props }: ComponentProps<typeof Button> & { children: string }) {
  return <Tooltip label={children}><Button type="button" size="compact" {...props}>{children}</Button></Tooltip>;
}

function deleteBotLine(name: string) {
  return `To remove ${name} from Telegram too, send /deletebot to @BotFather.`;
}

export function PhoneRow({ name, state, notice, busy, onSetup, onOff, onOpen }: {
  name: string; state: RolePhoneState; notice?: string; busy?: boolean;
  onSetup(): void; onOff(): void; onOpen(username: string): void;
}) {
  const [menu, setMenu] = useState(false);
  const line = state.status === 'off' ? `Text ${name} from Telegram`
    : state.status === 'on' ? 'On'
    : state.status === 'other-computer' ? 'Answering from your other computer'
    : `${name}'s Telegram contact stopped working`;
  return (
    <div className="mt-1 w-full border-t border-[var(--r-hairline)] px-2 pt-2 text-left text-[12px]">
      <div className="font-semibold text-[var(--r-ink-strong)]">On your phone</div>
      <div className="flex flex-wrap items-center justify-between gap-1">
        <span className="min-w-0 flex-1 text-[var(--r-ink-body)]">{line}</span>
        {state.status === 'off' && <Action variant="outline" disabled={busy} onClick={onSetup}>Set up</Action>}
        {state.status === 'stopped-working' && <Action variant="outline" disabled={busy} onClick={onSetup}>Set up again</Action>}
        {state.status === 'on' && <Action variant="link" onClick={() => onOpen(state.botUsername)}>Open in Telegram</Action>}
        {state.status !== 'off' && (
          <Popover open={menu} onOpenChange={setMenu}>
            <Tooltip label="Phone options" asChild>
              <PopoverTrigger asChild>
                <Button variant="ghost" size="icon-xs" aria-label="Phone options" disabled={busy}>
                  <Icon name="dots-three" />
                </Button>
              </PopoverTrigger>
            </Tooltip>
            <PopoverContent align="end" className="w-auto p-1">
              <Action variant="ghost" onClick={() => { setMenu(false); onOff(); }}>Turn off</Action>
            </PopoverContent>
          </Popover>
        )}
      </div>
      {notice && <p role="status" className="mb-0 mt-1 text-[var(--r-ink-muted)] break-words">{notice}</p>}
    </div>
  );
}

type Step = { kind: 'consent' | 'paste' | 'cancelling' } | PhoneSetupStep;

export function PhoneQr({ url }: { url: string }) {
  const code = useMemo(() => pageCodeOf(url), [url]);
  const side = code.size + QUIET_ZONE * 2;
  return (
    <svg role="img" aria-label="Telegram login code" viewBox={`0 0 ${side} ${side}`}
      className="mx-auto block w-52 max-w-full" shapeRendering="crispEdges">
      <rect width={side} height={side} fill="var(--r-slide-chip)" />
      <path d={pageCodePath(code)} fill="var(--r-slide-chip-ink)" />
    </svg>
  );
}

function SecretField({ label, action, onSubmit }: { label: string; action: string; onSubmit(value: string): void }) {
  const [value, setValue] = useState('');
  return (
    <form className="flex flex-col gap-2" onSubmit={event => {
      event.preventDefault();
      if (value) { onSubmit(value); setValue(''); }
    }}>
      <label className="flex flex-col gap-1">
        {label}
        <input type="password" autoComplete="off" spellCheck={false} value={value}
          onChange={event => setValue(event.target.value)}
          className="w-full rounded-md border border-[var(--r-hairline-strong)] bg-[var(--r-surface)] px-2 py-1.5 text-[var(--r-ink-strong)] rm-focus-ring" />
      </label>
      <Action type="submit" disabled={!value}>{action}</Action>
    </form>
  );
}

/** The dialog's body is also rendered directly by the component tests. */
export function PhoneSetupBody({ name, step, qrAvailable, onQr, onPaste, onKey, onPassword, onOwner }: {
  name: string; step: Step; qrAvailable: boolean;
  onQr(): void; onPaste(): void; onKey(key: string): void;
  onPassword(password: string): void; onOwner(yes: boolean): void;
}) {
  const paste = <Action variant="ghost" onClick={onPaste}>Paste a key instead</Action>;
  const lines = [
    `Ritemark signs in to your Telegram once, asks @BotFather to make ${name} a contact only you can write to, and signs out right after. It keeps only ${name}.`,
    'Your phone will show a "new login" notice from Telegram. That\'s this step.',
    `Messages between you and ${name} pass through Telegram. ${name} answers while Ritemark is open on this computer; until then, Telegram holds them for up to a day.`,
  ];
  return (
    <div className="flex flex-col gap-3 text-[13px] leading-relaxed text-[var(--r-ink-body)]">
      {step.kind === 'consent' && <>
        <ul className="m-0 list-none space-y-3 p-0">
          {(qrAvailable ? lines : lines.slice(2)).map(line => <li key={line} className="flex items-start gap-2"><Icon name="check" className="mt-0.5 shrink-0 text-[var(--r-success)]" /> <span>{line}</span></li>)}
        </ul>
        <p className="m-0 text-[12px] text-[var(--r-ink-muted)]">Ritemark uses the Telegram API.</p>
        <div className="flex flex-wrap items-center justify-end gap-2">
          {paste}
          {qrAvailable && <Action onClick={onQr}>Show the code</Action>}
        </div>
      </>}
      {step.kind === 'qr' && <>
        <p className="m-0">In Telegram, open Settings › Devices › Link Desktop Device and scan this code.</p>
        <PhoneQr url={step.url} />
        {paste}
      </>}
      {step.kind === 'password' && <>
        <p className="m-0">Your Telegram has a password. Type it here, or paste a key instead.</p>
        {step.invalid && <p role="alert" className="m-0 text-[var(--r-error)]">Check your password and try again.</p>}
        <SecretField key={String(step.invalid)} label="Telegram password" action="Continue" onSubmit={onPassword} />
        {paste}
      </>}
      {step.kind === 'paste' && <>
        <ol className="m-0 list-decimal space-y-2 pl-5">
          <li>In Telegram, open @BotFather and send /newbot.</li>
          <li>Name it {name}, and pick a username that ends in "bot".</li>
          <li>BotFather sends a key that looks like 123456:ABC…. Paste it here.</li>
        </ol>
        <p className="m-0 text-[12px] text-[var(--r-ink-muted)]">Messages between you and {name} pass through Telegram. {name} answers while Ritemark is open on this computer; until then, Telegram holds them for up to a day.</p>
        <p className="m-0 text-[12px] text-[var(--r-ink-muted)]">Ritemark uses the Telegram API.</p>
        <SecretField label="Key from BotFather" action="Connect" onSubmit={onKey} />
      </>}
      {step.kind === 'waiting' && <>
        <p className="m-0">Now send {name} any message from your phone, so it knows it's you.</p>
        <p role="status" className="m-0">Waiting for your message…</p>
      </>}
      {step.kind === 'owner' && <>
        <p className="m-0 break-words">{name} will answer only {step.name}{step.username ? ` (@${step.username})` : ''}. Is that you?</p>
        <div className="flex flex-wrap justify-end gap-2">
          <Action variant="ghost" onClick={() => onOwner(false)}>No, start over</Action>
          <Action onClick={() => onOwner(true)}>Yes</Action>
        </div>
      </>}
      {step.kind === 'connecting' && <p role="status" className="m-0">Connecting…</p>}
      {step.kind === 'cancelling' && <p role="status" className="m-0">Stopping setup…</p>}
      {step.kind === 'error' && <>
        <p role="alert" className="m-0 text-[var(--r-error)]">{step.message}</p>
        {step.madeBot && <p className="m-0 break-words">Telegram made @{step.madeBot}. {deleteBotLine(`@${step.madeBot}`)}</p>}
        {paste}
      </>}
    </div>
  );
}

export function RolePhone({ roleId, name }: { roleId: string; name: string }) {
  const [state, setState] = useState<RolePhoneState>();
  const [qrAvailable, setQrAvailable] = useState(false);
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<Step>({ kind: 'consent' });
  const [notice, setNotice] = useState<string>();
  const [busy, setBusy] = useState(false);
  const active = useRef(false);
  const opened = useRef(false);
  const pasteAfterCancel = useRef(false);
  const [requestId] = useState(() => `phone-${crypto.randomUUID()}`);
  const send = (payload: PhoneAction) => {
    // The browser-only VS Code mock logs messages. Secrets belong only in the real host channel.
    if ((payload.type === 'roles/phone-paste' || payload.type === 'roles/phone-password') && !window.__vscodeApi) return;
    vscode.postMessage({ ...payload, roleId, requestId });
  };

  useEffect(() => {
    const receive = (event: MessageEvent<PhoneMessage>) => {
      const message = event.data;
      if (message.roleId !== roleId || message.requestId !== requestId) return;
      if (message.type === 'roles/phone-state-result') {
        setState(message.state);
        setQrAvailable(message.qrAvailable);
        if (message.turnedOff) setNotice(`Turned off. ${deleteBotLine(name)}`);
        if (message.error) setNotice(message.error);
        setBusy(false);
      } else if (message.type === 'roles/phone-step') {
        const next = message.step;
        if (next.kind === 'done' || next.kind === 'cancelled' || next.kind === 'error') active.current = false;
        if (next.kind === 'done') {
          opened.current = false;
          setOpen(false);
        } else if (next.kind === 'cancelled') {
          if (pasteAfterCancel.current) setStep({ kind: 'paste' });
          pasteAfterCancel.current = false;
        } else if (next.kind === 'error' && !opened.current) {
          setNotice(next.madeBot ? `${next.message} Telegram made @${next.madeBot}. ${deleteBotLine(`@${next.madeBot}`)}` : next.message);
        } else if (opened.current && (!pasteAfterCancel.current || next.kind === 'error')) {
          pasteAfterCancel.current = false;
          setStep(next);
        }
      }
    };
    window.addEventListener('message', receive);
    send({ type: 'roles/phone-state' });
    return () => {
      window.removeEventListener('message', receive);
      if (active.current) send({ type: 'roles/phone-cancel' });
    };
  }, [roleId, requestId, name]);

  const close = () => {
    opened.current = false;
    pasteAfterCancel.current = false;
    setOpen(false);
    if (active.current) send({ type: 'roles/phone-cancel' });
  };
  const begin = (request: Parameters<typeof send>[0]) => {
    active.current = true;
    setBusy(true);
    setStep({ kind: 'connecting' });
    send(request);
  };
  const paste = () => {
    if (active.current) {
      pasteAfterCancel.current = true;
      setStep({ kind: 'cancelling' });
      send({ type: 'roles/phone-cancel' });
    } else setStep({ kind: 'paste' });
  };

  if (!state) return null;
  return <>
    <PhoneRow name={name} state={state} notice={notice} busy={busy}
      onSetup={() => { setNotice(undefined); setStep({ kind: 'consent' }); opened.current = true; setOpen(true); }}
      onOff={() => { setNotice(undefined); setBusy(true); send({ type: 'roles/phone-off' }); }}
      onOpen={username => { if (/^[A-Za-z0-9_]{1,32}$/.test(username)) vscode.postMessage({ type: 'openExternal', url: `https://t.me/${username}` }); }} />
    <Dialog open={open} onOpenChange={next => { if (!next) close(); }}>
      <DialogContent aria-describedby={undefined}>
        <DialogHeader onClose={close}><DialogTitle>Text {name} from your phone</DialogTitle></DialogHeader>
        <DialogBody>
          <PhoneSetupBody name={name} step={step} qrAvailable={qrAvailable}
            onQr={() => begin({ type: 'roles/phone-qr' })}
            onPaste={paste}
            onKey={key => begin({ type: 'roles/phone-paste', key })}
            onPassword={password => { setStep({ kind: 'connecting' }); send({ type: 'roles/phone-password', password }); }}
            onOwner={yes => {
              if (!yes) pasteAfterCancel.current = true;
              setStep({ kind: yes ? 'connecting' : 'cancelling' });
              send({ type: 'roles/phone-owner', yes });
            }} />
        </DialogBody>
      </DialogContent>
    </Dialog>
  </>;
}
