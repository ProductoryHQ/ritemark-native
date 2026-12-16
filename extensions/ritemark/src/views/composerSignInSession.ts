import type { RuntimeSignIn, SignInAttempt } from '../runtime/RuntimeSignIn';
import type { ComposerSignInRequest } from './agentSidebarProtocol';

type StartOptions = NonNullable<Parameters<RuntimeSignIn['start']>[1]>;

export interface ComposerSignInSession {
  request: ComposerSignInRequest;
  attempt: SignInAttempt;
  ownsAttempt: boolean;
  dispose(): Promise<void> | undefined;
}

/** The sign-in a single AI column is waiting on. */
export function startComposerSignIn(
  signIn: RuntimeSignIn,
  request: ComposerSignInRequest,
  waitForSettings: StartOptions['waitForSettings'],
  previous?: ComposerSignInSession,
): ComposerSignInSession | undefined {
  const { runtimeId } = request;
  if (previous && previous.request.runtimeId !== runtimeId) return;
  const running = signIn.getAttempt(runtimeId);
  const attempt = signIn.start(runtimeId, {
    joinExisting: true,
    fallbackToSettings: false,
    reportBrowserOpenFailure: true,
    waitForSettings,
  });
  if (!attempt) return;
  const ownsAttempt = attempt !== running || (attempt === previous?.attempt && previous.ownsAttempt);
  return {
    request,
    attempt,
    ownsAttempt,
    dispose: () => ownsAttempt ? attempt.cancel() : undefined,
  };
}
