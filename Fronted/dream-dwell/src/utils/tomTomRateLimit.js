/**
 * Serializes TomTom routing calls with a minimum gap between completions
 * (default 210 ms, under ~5 req/s) to stay under typical TomTom rate limits when
 * many departAt slots fire in parallel.
 */
let chain = Promise.resolve();

export function enqueueTomTom(fn, gapMs = 210) {
  const run = chain.then(async () => {
    try {
      return await fn();
    } finally {
      await new Promise((r) => setTimeout(r, gapMs));
    }
  });
  chain = run.catch(() => {});
  return run;
}
