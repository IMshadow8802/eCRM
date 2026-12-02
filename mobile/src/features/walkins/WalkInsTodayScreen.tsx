import { useQuery } from "@tanstack/react-query";
import type { StackScreenProps } from "@react-navigation/stack";
import { Plus, Store } from "lucide-react-native";

import { fetchWalkIns } from "../../api/walkInQueries";
import type { RootStackParamList } from "../../navigation/RootNavigator";
import useAuthStore from "../../stores/useAuthStore";
import { Band, BandSheet, EmptyState, ErrorCard, HeaderButton, ListGroup, ListRow, Screen, SkeletonRows } from "../../ui";
import { clockTime } from "../notifications/timeLabels";
import { localDay, rupees } from "../sales/leadHelpers";
import { parseIst } from "../tasks/tatChip";
import { outcomeOf } from "./walkInHelpers";

/** `pushed`: opened from Home on the stack (back button); without it, the shop floor's tab. */
type Props = StackScreenProps<RootStackParamList, "WalkIns"> & { pushed?: boolean };

/**
 * Today's walk-ins the caller can see, newest first; pull to refresh. No
 * ServedBy filter: the server's reach decides, the same reach Home's
 * "Walk-ins today" figure counts with — a salesperson sees theirs, a showroom
 * manager the showroom's (it once asked for ServedBy = me: card 114, list 1).
 */
export default function WalkInsTodayScreen({ navigation, pushed = false }: Props) {
  const userId = useAuthStore((s) => s.UserId);
  // 500 = the server's page cap; the count below is its total either way.
  const params = { Day: localDay(new Date()), PageSize: 500 };
  const query = useQuery({ queryKey: ["walkins", "today-list", params], queryFn: () => fetchWalkIns(params) });
  const rows = query.data?.data?.walkIns ?? [];
  const total = query.data?.data?.pagination?.totalRecords ?? rows.length;

  let body;
  if (query.isError && !query.data) body = <ErrorCard onRetry={() => void query.refetch()} />;
  else if (query.isPending) body = <SkeletonRows rows={5} />;
  else if (!rows.length) body = <EmptyState icon={Store} title="No walk-ins yet today" message="Every customer logged today shows here." />;
  else {
    body = (
      <ListGroup testID="walkins-today">
        {rows.map((w, i) => {
          const o = outcomeOf(w.Outcome);
          const at = parseIst(w.VisitAt);
          return (
            <ListRow
              key={w.Id}
              noSeparator={i === 0}
              badge={o ? { tone: o.tone, icon: o.icon } : undefined}
              title={w.Name ?? (w.Mobile ? "No name given" : "Browser (no details)")}
              right={w.BillAmount != null ? { amount: rupees(w.BillAmount) ?? "" } : at ? { text: clockTime(at) } : undefined}
              meta={[o?.label, w.SoldProductName ?? w.ProductName, w.BranchName, w.ServedBy !== userId ? w.ServedByName : null].filter(Boolean).join(" · ")}
            />
          );
        })}
      </ListGroup>
    );
  }

  return (
    <Screen band>
      <Band
        title="Walk-ins today"
        count={query.data ? `${total} logged` : undefined}
        onBack={pushed ? () => navigation.goBack() : undefined}
        actions={<HeaderButton label="Log" icon={Plus} onPress={() => navigation.navigate("WalkInForm")} />}
      />
      <BandSheet scroll center={!rows.length} refresh={{ refreshing: query.isRefetching, onRefresh: () => void query.refetch() }}>
        {body}
      </BandSheet>
    </Screen>
  );
}
