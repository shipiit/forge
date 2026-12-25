/** Finding and moving in a list of options. */

export interface Option {
  value: string;
  name: string;
}

/** Those that have every word that was typed. */
export function matching<T extends Option>(options: readonly T[], typed: string): T[] {
  const words = typed.toLowerCase().split(/\s+/).filter(Boolean);
  return options.filter((o) => words.every((w) => o.name.toLowerCase().includes(w)));
}

/** Where a key goes from `at`. Undefined when it is not a key that moves. */
export function stepTo(key: string, at: number, count: number): number | undefined {
  if (count === 0) return undefined;
  switch (key) {
    case 'ArrowDown':
      return (at + 1) % count;
    case 'ArrowUp':
      return (at - 1 + count) % count;
    case 'Home':
      return 0;
    case 'End':
      return count - 1;
    default:
      return undefined;
  }
}

/** The next one after `at` that starts with a letter, going round. */
export function startingWith(options: readonly Option[], letter: string, at: number): number | undefined {
  for (let i = 1; i <= options.length; i++) {
    const n = (at + i) % options.length;
    if (options[n]?.name.toLowerCase().startsWith(letter.toLowerCase())) return n;
  }
  return undefined;
}
