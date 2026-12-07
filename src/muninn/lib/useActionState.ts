"use client";

import { useCallback, useRef, useState } from "react";

// React 19's useActionState, for this site's React 18: returns [state, formAction, pending].
export function useActionState<S>(
  action: (prev: S, form: FormData) => Promise<S>,
  initial: S,
): [S, (form: FormData) => Promise<void>, boolean] {
  const [state, setState] = useState<S>(initial);
  const [pending, setPending] = useState(false);
  const latest = useRef(state);
  latest.current = state;
  const formAction = useCallback(
    async (form: FormData) => {
      setPending(true);
      try {
        const next = await action(latest.current, form);
        latest.current = next;
        setState(next);
      } finally {
        setPending(false);
      }
    },
    [action],
  );
  return [state, formAction, pending];
}
