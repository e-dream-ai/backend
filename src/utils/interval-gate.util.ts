type IntervalGateOptions = {
  readonly leading?: boolean;
};

export const createIntervalGate = (
  intervalMs: number,
  { leading = false }: IntervalGateOptions = {},
) => {
  let passedAt = leading ? 0 : Date.now();

  return (): boolean => {
    const now = Date.now();
    if (now - passedAt < intervalMs) return false;
    passedAt = now;
    return true;
  };
};
