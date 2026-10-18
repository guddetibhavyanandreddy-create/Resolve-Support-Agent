import { useCallback, useEffect, useState } from "react";

/** Runs an async function when the component appears (and when `deps` change); `reload()` runs it again. */
export function useLoad<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [state, setState] = useState<{ data?: T; error?: Error; loading: boolean }>({ loading: true });
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let current = true; // ignore results that arrive after the component moved on
    setState((s) => ({ ...s, loading: true, error: undefined }));
    fn()
      .then((data) => current && setState({ data, loading: false }))
      .catch((error: Error) => current && setState((s) => ({ ...s, error, loading: false })));
    return () => {
      current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);

  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { ...state, reload };
}
