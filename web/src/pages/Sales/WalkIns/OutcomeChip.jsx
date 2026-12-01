// The walk-in outcome as a chip in its colour-key ink (reportKey; no new colours).
// Its own file so the footfall drill can show it without pulling in the walk-in form.
import { Chip } from "../../../components/ui";
import { outcomeOf } from "../../../api/shopQueries";
import { reportKey } from "../../../styles/tokens";

export default function OutcomeChip({ value }) {
  const o = outcomeOf(value);
  if (!o) return null;
  const k = reportKey[o.key];
  return <Chip size="sm" label={o.label} colors={{ bg: k.bg, text: o.key === "stock" ? k.chipText : k.text }} />;
}
