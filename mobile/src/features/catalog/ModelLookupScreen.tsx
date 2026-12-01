import { useState } from "react";
import { StyleSheet, View } from "react-native";
import type { StackScreenProps } from "@react-navigation/stack";
import { MapPin, PackageSearch, Search } from "lucide-react-native";

import type { RootStackParamList } from "../../navigation/RootNavigator";
import { spacing } from "../../theme";
import type { ModelHit } from "../../types/api";
import { Band, BandSheet, Card, Chip, EmptyState, ErrorCard, Facts, Footnote, Screen, SkeletonRows, Text } from "../../ui";
import { dueTitle, rupees } from "../sales/leadHelpers";
import { useModelSearch } from "./useModelSearch";

type Props = StackScreenProps<RootStackParamList, "ModelLookup">;

const km = (d: number | null) => (d == null ? "" : ` · ${d < 10 ? d.toFixed(1) : Math.round(d)} km`);

/** One model: price first (what the customer asks), then stock here and the nearest offices holding it. */
export function ModelCard({ m }: { m: ModelHit }) {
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
          { label: "Incentive", value: rupees(m.Incentive) ?? "—" },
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
    </Card>
  );
}

/** Price & stock (plan §4): type a model number, read price, MRP, incentive and where it is. Read-only. */
export default function ModelLookupScreen({ navigation }: Props) {
  const [text, setText] = useState("");
  const search = useModelSearch(text);
  const models = search.data ?? [];

  let body;
  if (search.term.length < 2) {
    body = <EmptyState icon={PackageSearch} title="Type a model number" message="Price, MRP, incentive and stock — here and in the nearest stores." />;
  } else if (search.isError) {
    body = <ErrorCard onRetry={() => void search.refetch()} />;
  } else if (search.isPending) {
    body = <SkeletonRows rows={3} />;
  } else if (!models.length) {
    body = <EmptyState icon={Search} title="No model matches" message={`Nothing starts with or contains “${search.term}”.`} />;
  } else {
    body = <View style={styles.list}>{models.map((m) => <ModelCard key={m.ProductId} m={m} />)}</View>;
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
});
