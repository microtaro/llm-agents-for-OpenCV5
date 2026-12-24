export function typedNumber(text: string): number | null {
  const [stop, ban] = [0x3002, 0x756a].map((c) => String.fromCharCode(c));
  const found = new RegExp(`^\\s*([1-9]\\d*)\\s*[.${stop}${ban}]?\\s*$`).exec(
    text.normalize("NFKC"),
  );
  return found && Number.isSafeInteger(Number(found[1])) ? Number(found[1]) : null;
}
