import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";

import { lookupModel } from "../../api/productQueries";

/** Waits this long after the last keystroke before asking. */
export const MODEL_SEARCH_DELAY_MS = 300;

/** "Type a model number": the matches for `text`, asked once typing pauses (2+ characters). */
export function useModelSearch(text: string) {
  const [term, setTerm] = useState(text.trim());
  useEffect(() => {
    const t = setTimeout(() => setTerm(text.trim()), MODEL_SEARCH_DELAY_MS);
    return () => clearTimeout(t);
  }, [text]);
  const query = useQuery({ queryKey: ["models", term], queryFn: () => lookupModel(term), enabled: term.length >= 2 });
  return { term, ...query };
}
