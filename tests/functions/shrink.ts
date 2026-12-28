// Delta-debugging (ddmin) sequence shrinker for tests/functions/booking_sequences_test.ts.
// Given an ordered list of recorded steps that reproduces a failure, drops chunks while preserving the failure
// predicate to report the smallest reproducible subsequence.

export interface ShrinkOptions {
  maxChecks?: number;
}

export async function shrinkSteps<T>(
  steps: readonly T[],
  fails: (candidate: readonly T[]) => boolean | Promise<boolean>,
  opts: ShrinkOptions = {},
): Promise<T[]> {
  const maxChecks = opts.maxChecks ?? 120;
  let current = [...steps];
  if (current.length <= 1) return current;

  let checks = 0;
  let chunkCount = 2;

  while (current.length >= 2 && checks < maxChecks) {
    const chunkSize = Math.ceil(current.length / chunkCount);
    let reduced = false;

    for (let start = 0; start < current.length && checks < maxChecks; start += chunkSize) {
      const end = Math.min(current.length, start + chunkSize);
      const candidate = [...current.slice(0, start), ...current.slice(end)];
      if (candidate.length === 0) continue;
      checks++;
      if (await fails(candidate)) {
        current = candidate;
        chunkCount = Math.max(2, chunkCount - 1);
        reduced = true;
        break;
      }
    }

    if (!reduced) {
      if (chunkCount >= current.length) break;
      chunkCount = Math.min(current.length, chunkCount * 2);
    }
  }
  return current;
}
