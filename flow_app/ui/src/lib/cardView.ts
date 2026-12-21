export function typedChoice(text: string): 1 | 2 | null {

  const [one, two, stop, wideStop, ban] = [0xff11, 0xff12, 0x3002, 0xff0e, 0x756a].map((c) =>
    String.fromCharCode(c),
  );
  const found = new RegExp(`^\\s*([12${one}${two}])\\s*[.${stop}${wideStop}${ban}]?\\s*$`).exec(
    text,
  );
  if (!found) return null;
  return found[1] === "1" || found[1] === one ? 1 : 2;
}
