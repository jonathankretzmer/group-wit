export function getOrCreatePlayerId(code: string): string {
  const key = `gw:pid:${code}`;
  let id = localStorage.getItem(key);
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem(key, id);
  }
  return id;
}

export function getHostToken(code: string): string | null {
  return localStorage.getItem(`gw:host:${code}`);
}

export function setHostToken(code: string, token: string): void {
  localStorage.setItem(`gw:host:${code}`, token);
}

const NICKNAME_KEY = "gw:nickname";

export function getStoredNickname(): string {
  return localStorage.getItem(NICKNAME_KEY) ?? "";
}

export function setStoredNickname(nickname: string): void {
  localStorage.setItem(NICKNAME_KEY, nickname);
}

export type HostDefaults = { libraryIds: string[]; settings: Record<string, unknown> };

const HOST_DEFAULTS_KEY = "gw:hostDefaults";

export function getHostDefaults(): HostDefaults | null {
  const raw = localStorage.getItem(HOST_DEFAULTS_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as HostDefaults;
  } catch {
    return null;
  }
}

export function setHostDefaults(defaults: HostDefaults): void {
  localStorage.setItem(HOST_DEFAULTS_KEY, JSON.stringify(defaults));
}

export function clearHostDefaults(): void {
  localStorage.removeItem(HOST_DEFAULTS_KEY);
}
