import { useCallback, useEffect, useState } from "react";
import type { ApiRequestOptions } from "./api";

/** Runs an async function when the component appears (and when `deps` change); `reload()` runs it again. */
export function useLoad<T>(fn: (options: ApiRequestOptions) => Promise<T>, deps: unknown[]) {
  const [state, setState] = useState<{
    data?: T;
    error?: Error;
    loading: boolean;
    waking: boolean;
    retryExhausted: boolean;
  }>({ loading: true, waking: false, retryExhausted: false });
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let current = true; // ignore results that arrive after the component moved on
    let retried = false;
    const controller = new AbortController();
    setState((s) => ({ ...s, loading: true, error: undefined, waking: false, retryExhausted: false }));
    fn({
      signal: controller.signal,
      onRetry: () => {
        retried = true;
        if (current) setState((s) => ({ ...s, waking: true }));
      },
    })
      .then((data) => current && setState({ data, loading: false, waking: false, retryExhausted: false }))
      .catch((error: Error) =>
        current && setState((s) => ({ ...s, error, loading: false, waking: false, retryExhausted: retried })),
      );
    return () => {
      current = false;
      controller.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);

  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { ...state, reload };
}
