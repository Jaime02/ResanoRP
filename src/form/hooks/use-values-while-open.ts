import { shallowEqual } from "fast-equals";
import { useState } from "react";

// Closing a dialog clears the url search params it is built from, which would change its contents while it fades out
export default function useValuesWhileOpen<T extends object>(open: boolean, values: T): T {
  const [lastOpenValues, setLastOpenValues] = useState(values);

  if (!open) return lastOpenValues;

  if (!shallowEqual(values, lastOpenValues)) setLastOpenValues(values);

  return values;
}
