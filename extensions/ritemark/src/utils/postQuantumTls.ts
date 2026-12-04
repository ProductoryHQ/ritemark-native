/**
 * Post-quantum key exchange for the extension host's own TLS (4 December 2026, Jarmo's yes through the Chief of Staff).
 *
 * Why: on 2 December Amazon, Anthropic, Apple, Cloudflare, Google, Microsoft, OpenAI and Oracle called for a fast move
 * to post-quantum cryptography. Traffic recorded today can be decrypted later once a quantum computer can break the
 * classic key exchange ("harvest now, decrypt later"), and Ritemark's direct AI calls carry people's documents. Ritemark
 * 2.4's extension host offered only X25519 (measured against pq.cloudflareresearch.com: kex=X25519).
 *
 * What: Node's default key-exchange groups for every TLS connection made in this process after activation (fetch and
 * https alike: Flows' LLM and image steps, the BYOK assistant, `geminiRequest`, model discovery, connectivity), with the
 * hybrid X25519MLKEM768 first and the classic groups kept as fallbacks, so a server without it still connects. Measured
 * with this value: kex=X25519MLKEM768 against pq.cloudflareresearch.com, api.anthropic.com, api.openai.com and
 * chatgpt.com; Google's Gemini API connects (on a classic group).
 *
 * What it doesn't reach: the agent CLIs (Claude Code, Codex, OpenCode, Google's agent) run their own processes and TLS
 * stacks and keep their own defaults.
 *
 * The value is set only when this process's TLS library accepts it. One that doesn't know X25519MLKEM768 would refuse
 * every connection with it ("Failed to set ECDH curve"), so the default is then left alone.
 *
 * The off switch (review of #1175): a company network's TLS-inspection proxy can drop the larger first message the
 * hybrid makes (about 1,470 bytes in two segments, up from about 250; the fault Chrome met in 2024), and Node doesn't
 * retry with the classic groups, so every BYOK, Flows and Gemini call would fail there. `ritemark.network.postQuantumTls`
 * (on by default) turns it off, read at activation, so a change takes effect when Ritemark restarts; an administrator
 * can also set `RITEMARK_POST_QUANTUM_TLS=0` in the environment.
 */

// The module object itself, not an `import * as` namespace: a namespace's properties are read-only getters, so
// setting `DEFAULT_ECDH_CURVE` through one throws (in tsx and in esbuild's bundle alike).
import nodeTls = require('tls');

/** The hybrid post-quantum group first, then the classic groups as fallbacks. */
export const POST_QUANTUM_ECDH_CURVE = 'X25519MLKEM768:X25519:P-256:P-384';

type TlsLike = Pick<typeof nodeTls, 'createSecureContext'> & { DEFAULT_ECDH_CURVE: string };

export type PostQuantumTlsResult = { applied: true } | { applied: false; reason: string };

/** The environment variable an administrator can set to `0` to keep the classic groups. */
export const POST_QUANTUM_TLS_ENV = 'RITEMARK_POST_QUANTUM_TLS';

/**
 * Whether to prefer the post-quantum group: on unless the setting is turned off (false) or the environment says `0`.
 * A setting that isn't a boolean counts as the default, on.
 */
export function postQuantumTlsWanted(setting: unknown, env: NodeJS.ProcessEnv = process.env): boolean {
  if (setting === false) return false;
  return env[POST_QUANTUM_TLS_ENV]?.trim() !== '0';
}

/** Activation's one call: prefer the post-quantum group unless it is switched off. */
export function applyPostQuantumTls(setting: unknown, env: NodeJS.ProcessEnv = process.env, tls?: TlsLike): PostQuantumTlsResult {
  if (!postQuantumTlsWanted(setting, env)) {
    console.log('[ritemark] Post-quantum TLS is switched off (ritemark.network.postQuantumTls or RITEMARK_POST_QUANTUM_TLS=0)');
    return { applied: false, reason: 'switched off' };
  }
  return preferPostQuantumTls(tls);
}

/** Prefer the post-quantum group for this process's TLS, when its TLS library accepts it. */
export function preferPostQuantumTls(tls: TlsLike = nodeTls): PostQuantumTlsResult {
  try {
    tls.createSecureContext({ ecdhCurve: POST_QUANTUM_ECDH_CURVE });
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    console.warn(`[ritemark] Post-quantum TLS not available here, keeping the default groups (${reason})`);
    return { applied: false, reason };
  }
  tls.DEFAULT_ECDH_CURVE = POST_QUANTUM_ECDH_CURVE;
  return { applied: true };
}
