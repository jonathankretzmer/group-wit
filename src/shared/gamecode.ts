const CODE_ALPHABET = "BCDFGHJKLMNPQRSTVWXZ";
const CODE_LENGTH = 4;

export const CODE_PATTERN = /^[BCDFGHJKLMNPQRSTVWXZ]{4}$/;

export function generateGameCode(random: () => number = Math.random): string {
  let code = "";
  for (let i = 0; i < CODE_LENGTH; i++) {
    code += CODE_ALPHABET[Math.floor(random() * CODE_ALPHABET.length)];
  }
  return code;
}

export function isValidGameCode(code: string): boolean {
  return CODE_PATTERN.test(code);
}
