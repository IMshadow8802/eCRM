import { useQuery } from "@tanstack/react-query";
import { IndianRupee } from "lucide-react-native";

import { fetchMyCommissions } from "../../api/commissionQueries";
import { HeroCard } from "../../ui";
import { rupees } from "../sales/leadHelpers";
import { MY_COMMISSION_QUERY, monthFigures, monthStart } from "./commissionHelpers";

// rupees() is null only for a null amount; these are always numbers.
const inr = (n: number) => rupees(n) as string;

/**
 * Home's "Commission this month" (168): the caller's own commission per unit on
 * this month's showroom sales. Shown only where the shop floor is on (Home
 * passes `enabled`); a figure, not a screen — the detail is the web's.
 */
export function CommissionCard({ enabled, size = "phone" }: { enabled: boolean; size?: "phone" | "tablet" }) {
  const from = monthStart();
  const query = useQuery({ queryKey: MY_COMMISSION_QUERY(from), queryFn: () => fetchMyCommissions({ FromDate: from }), enabled });
  if (!enabled) return null;
  const f = query.data ? monthFigures(query.data) : null;
  return (
    <HeroCard
      tone="plain"
      testID="commission-card"
      icon={IndianRupee}
      title="Commission this month"
      size={size}
      stats={[
        { label: "Earned", value: f ? inr(f.earned) : undefined },
        { label: "Sales", value: f?.sales },
        { label: "Paid", value: f ? inr(f.paid) : undefined },
      ]}
    />
  );
}
