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
