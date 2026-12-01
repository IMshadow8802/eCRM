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

type Props = StackScreenProps<RootStackParamList, "WalkIns">;

/** The walk-ins I served today, newest first; pull to refresh. */
export default function WalkInsTodayScreen({ navigation }: Props) {
  const userId = useAuthStore((s) => s.UserId);
  const params = { Day: localDay(new Date()), ServedBy: userId };
  const query = useQuery({ queryKey: ["walkins", "mine", params], queryFn: () => fetchWalkIns(params) });
  const rows = query.data?.data?.walkIns ?? [];

  let body;
  if (query.isError && !query.data) body = <ErrorCard onRetry={() => void query.refetch()} />;
  else if (query.isPending) body = <SkeletonRows rows={5} />;
  else if (!rows.length) body = <EmptyState icon={Store} title="No walk-ins yet today" message="Every customer you log shows here." />;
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
              title={w.Name}
              right={w.BillAmount != null ? { amount: rupees(w.BillAmount) ?? "" } : at ? { text: clockTime(at) } : undefined}
              meta={[o?.label, w.SoldProductName ?? w.ProductName, w.BranchName].filter(Boolean).join(" · ")}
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
        count={query.data ? `${rows.length} logged` : undefined}
        onBack={() => navigation.goBack()}
        actions={<HeaderButton label="Log" icon={Plus} onPress={() => navigation.navigate("WalkInForm")} />}
      />
      <BandSheet scroll center={!rows.length} refresh={{ refreshing: query.isRefetching, onRefresh: () => void query.refetch() }}>
        {body}
      </BandSheet>
    </Screen>
  );
}
