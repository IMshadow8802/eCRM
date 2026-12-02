import { useState } from "react";
import { StyleSheet, View } from "react-native";
import type { StackScreenProps } from "@react-navigation/stack";
import { Footprints, MapPin, PackageSearch, Search } from "lucide-react-native";

import type { RootStackParamList } from "../../navigation/RootNavigator";
import { spacing } from "../../theme";
import type { ModelHit } from "../../types/api";
import { Band, BandSheet, Button, Card, Chip, EmptyState, ErrorCard, Facts, Footnote, Screen, SkeletonRows, Text } from "../../ui";
import { useAccess } from "../auth/useAccess";
import { dueTitle, rupees } from "../sales/leadHelpers";
import { useModelSearch } from "./useModelSearch";

type Props = StackScreenProps<RootStackParamList, "ModelLookup">;

const km = (d: number | null) => (d == null ? "" : ` · ${d < 10 ? d.toFixed(1) : Math.round(d)} km`);

/**
 * One model: price first (what the customer asks), then stock here and the nearest offices holding it.
 * 176: the per-unit commission is the salesperson's and the customer can see this screen, so it waits
 * behind "Show commission". `onLogWalkIn` adds "Log walk-in with this model".
 */
export function ModelCard({ m, onLogWalkIn }: { m: ModelHit; onLogWalkIn?: (m: ModelHit) => void }) {
  const [showCommission, setShowCommission] = useState(false);
  const commission = m.Incentive != null && m.Incentive > 0 ? rupees(m.Incentive) : null;
  return (
    <Card testID={`model-${m.ProductId}`}>
      <View style={styles.head}>
        <View style={styles.flex}>
          <Text variant="cardTitle" numberOfLines={1}>{m.Code ?? m.Name}</Text>
          {m.Code ? <Text variant="meta" numberOfLines={1}>{m.Name}</Text> : null}
        </View>
        {m.BrandName ? <Chip label={m.BrandName} tone="indigo" /> : null}
      </View>
      <Facts
        items={[
          { label: "Price", value: rupees(m.Price) ?? "—" },
          { label: "MRP", value: rupees(m.MRP) ?? "—" },
          { label: "Stock here", value: String(m.HomeQty ?? 0), tone: m.HomeQty ? undefined : "danger" },
        ]}
      />
      {m.nearest.length ? (
        <View style={styles.near}>
          {/* Without office coordinates the list is same-region offices, not a distance ranking. */}
          <Text variant="metaStrong">{m.nearest.some((n) => n.DistanceKm != null) ? "Nearest with stock" : "Other showrooms with stock"}</Text>
          {m.nearest.map((n) => (
            <Text key={n.BranchId} variant="meta" tabular>{`${n.BranchName} · ${n.Qty}${km(n.DistanceKm)}`}</Text>
          ))}
        </View>
      ) : null}
      <Footnote icon={MapPin}>
        {m.StockAsOf ? `Stock as of ${dueTitle(m.StockAsOf)}` : "No stock sheet uploaded yet"}
      </Footnote>
      {commission ? (
        showCommission
          ? <Text variant="metaStrong" tabular testID={`commission-${m.ProductId}`}>{`Commission ${commission} per unit`}</Text>
          : <Button variant="ghost" size="xs" title="Show commission" onPress={() => setShowCommission(true)} style={styles.left} />
      ) : null}
      {onLogWalkIn ? <Button size="sm" icon={Footprints} title="Log walk-in with this model" onPress={() => onLogWalkIn(m)} /> : null}
    </Card>
  );
}

/** Price & stock (plan §4): type a model number, read price, MRP and where it is; log a walk-in with it (176). */
export default function ModelLookupScreen({ navigation }: Props) {
  const [text, setText] = useState("");
  const search = useModelSearch(text);
  const models = search.data ?? [];
  const canLog = useAccess("leads").add;
  const logWalkIn = canLog ? (m: ModelHit) => navigation.navigate("WalkInForm", { model: m }) : undefined;

  let body;
  if (search.term.length < 2) {
    body = <EmptyState icon={PackageSearch} title="Type a model number" message="Price, MRP and stock — here and in the nearest stores." />;
  } else if (search.isError) {
    body = <ErrorCard onRetry={() => void search.refetch()} />;
  } else if (search.isPending) {
    body = <SkeletonRows rows={3} />;
  } else if (!models.length) {
    body = <EmptyState icon={Search} title="No model matches" message={`Nothing starts with or contains “${search.term}”.`} />;
  } else {
    body = <View style={styles.list}>{models.map((m) => <ModelCard key={m.ProductId} m={m} onLogWalkIn={logWalkIn} />)}</View>;
  }

  return (
    <Screen band>
      <Band
        variant="tabs"
        onBack={() => navigation.goBack()}
        search={{ value: text, onChangeText: setText, placeholder: "Model number or name", autoFocus: true, testID: "model-search" }}
      />
      <BandSheet scroll center={!models.length}>{body}</BandSheet>
    </Screen>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: "row", alignItems: "center", gap: spacing[2] },
  flex: { flex: 1, minWidth: 0 },
  near: { gap: spacing[1] },
  list: { gap: spacing[3] },
  left: { alignSelf: "flex-start" },
});
