/**
 * Lets at most `n` calls run at the same time; the rest wait their turn. A browser has
 * six connections to one address, and a push or a look at GitHub can hold one for
 * minutes. With these held back, Stop and the other buttons always find one free.
 */
export function atMost(n: number): <T>(work: () => Promise<T>) => Promise<T> {
  let running = 0;
  const waiting: (() => void)[] = [];
  return async (work) => {
    if (running >= n) await new Promise<void>((go) => waiting.push(go));
    else running++;
    try {
      return await work();
    } finally {
      // The next one takes over this place.
      const next = waiting.shift();
      if (next) next();
      else running--;
    }
  };
}
