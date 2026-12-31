import { deriveKidFromPublicKey } from "kill-the-clipboard";

/**
 * This browser's own SMART Health Card signing key, for cards signed without shc-services.
 *
 * The ES256 key pair is generated on first use and kept in IndexedDB. The private key is
 * non-extractable: WebCrypto can sign with it, but no script (including this app) can read it
 * out. The public key is exported as a JWKS for the user to host at
 * `<issuer>/.well-known/jwks.json`, where SMART Health Card verifiers look for it.
 *
 * Each browser has its own key. Never put a shared signing key in a `VITE_*` variable: Vite
 * inlines those into the public bundle.
 */

export interface SigningKey {
  privateKey: CryptoKey;
  publicKey: CryptoKey;
  kid: string;
}

const DB_NAME = "wholehealth-signing";
const STORE = "keys";
const KEY_ID = "default";
const ISSUER_STORAGE_KEY = "wholehealth.shcIssuerUrl";

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function run<T>(
  mode: IDBTransactionMode,
  op: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(STORE, mode);
        const req = op(tx.objectStore(STORE));
        tx.oncomplete = () => {
          db.close();
          resolve(req.result);
        };
        tx.onerror = () => {
          db.close();
          reject(tx.error);
        };
      }),
  );
}

interface StoredKey {
  privateKey: CryptoKey;
  publicKey: CryptoKey;
}

let pending: Promise<SigningKey> | null = null;

/** This browser's signing key, generated and stored on first use. */
export function getOrCreateSigningKey(): Promise<SigningKey> {
  // One in-flight lookup at a time, so two quick calls can't each generate a key.
  pending ??= loadOrCreate().finally(() => {
    pending = null;
  });
  return pending;
}

async function loadOrCreate(): Promise<SigningKey> {
  let stored = await run<StoredKey | undefined>("readonly", (s) => s.get(KEY_ID));
  if (!stored) {
    const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, [
      "sign",
      "verify",
    ]);
    stored = { privateKey: pair.privateKey, publicKey: pair.publicKey };
    await run("readwrite", (s) => s.put(stored, KEY_ID));
  }
  return { ...stored, kid: await deriveKidFromPublicKey(stored.publicKey) };
}

/**
 * This browser's signing key if it has one, without creating it; undefined when there is none
 * or storage is unavailable. Used to verify cards this browser signed, with no fetch.
 */
export async function getStoredSigningKey(): Promise<SigningKey | undefined> {
  try {
    if (typeof indexedDB === "undefined") return undefined;
    const stored = await run<StoredKey | undefined>("readonly", (s) => s.get(KEY_ID));
    return stored && { ...stored, kid: await deriveKidFromPublicKey(stored.publicKey) };
  } catch {
    return undefined;
  }
}

/** Discard this browser's key. The next card gets a new key and kid; older cards stop verifying. */
export async function resetSigningKey(): Promise<void> {
  await run("readwrite", (s) => s.delete(KEY_ID));
}

/** The public key as a JWKS, ready to host at `<issuer>/.well-known/jwks.json`. */
export async function exportPublicJwks(): Promise<{ keys: JsonWebKey[] }> {
  const { publicKey, kid } = await getOrCreateSigningKey();
  const { kty, crv, x, y } = await crypto.subtle.exportKey("jwk", publicKey);
  return { keys: [{ kty, crv, x, y, kid, use: "sig", alg: "ES256" } as JsonWebKey] };
}

/**
 * A usable issuer URL, or null. SMART Health Cards require https and no trailing slash;
 * plain http is accepted only for localhost, for local testing.
 */
export function normalizeIssuerUrl(input: string): string | null {
  const trimmed = input.trim().replace(/\/+$/, "");
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
  if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) return null;
  if (url.search || url.hash || url.username || url.password) return null;
  return trimmed;
}

/**
 * The issuer URL the share dialog starts with until one is entered: the SMART Health Cards spec's
 * example issuer. It hosts only the spec's own keys, so a card signed in this browser under it
 * won't verify elsewhere; enter an issuer that serves this browser's jwks.json for that.
 */
export const DEFAULT_ISSUER_URL = "https://spec.smarthealth.cards/examples/issuer";

// Storage can be blocked (e.g. in a sandboxed EHR iframe); the issuer URL then lasts the session.
export function getIssuerUrl(): string {
  try {
    return localStorage.getItem(ISSUER_STORAGE_KEY) ?? DEFAULT_ISSUER_URL;
  } catch {
    return DEFAULT_ISSUER_URL;
  }
}

export function setIssuerUrl(value: string): void {
  try {
    localStorage.setItem(ISSUER_STORAGE_KEY, value);
  } catch {
    // Not remembered; the dialog still uses the value it holds.
  }
}
