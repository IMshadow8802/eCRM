import { Share, StyleSheet } from "react-native";
import { useQuery } from "@tanstack/react-query";
import type { StackScreenProps } from "@react-navigation/stack";
import { FileText, Share2 } from "lucide-react-native";

import { apiErrorMessage } from "../../api/errors";
import { fetchDailySummary } from "../../api/reportQueries";
import type { RootStackParamList } from "../../navigation/RootNavigator";
import { spacing } from "../../theme";
import { Band, BandSheet, Button, Card, EmptyState, ErrorCard, Footnote, Screen, SkeletonRows, Text, useToast } from "../../ui";
import { dueTitle } from "../sales/leadHelpers";

type Props = StackScreenProps<RootStackParamList, "Summary">;

/** WhatsApp markup `*bold*` (never across a line) → segments; the asterisks are dropped. */
export function splitBold(text: string): { text: string; bold: boolean }[] {
  return text.split(/\*([^*\n]+)\*/).map((part, i) => ({ text: part, bold: i % 2 === 1 })).filter((p) => p.text);
}

/**
 * The nightly summary a `daily_summary` notification opens (plan §5): the text
 * and the OS share sheet (WhatsApp, mail, Copy all live there). It is a long
 * notification body, not a report.
 */
export default function SummaryScreen({ route, navigation }: Props) {
  const { day } = route.params;
  const toast = useToast();
  const query = useQuery({ queryKey: ["dailySummary", day], queryFn: () => fetchDailySummary({ Day: day }) });
  const summary = query.data;

  const share = () => {
    if (!summary) return;
    Share.share({ message: summary.body }).catch((err: unknown) => toast.error(apiErrorMessage(err, "Could not open sharing.")));
  };

  let body;
  if (query.isError) body = <ErrorCard message={apiErrorMessage(query.error, "Could not load the summary.")} onRetry={() => void query.refetch()} />;
  else if (query.isPending) body = <SkeletonRows rows={6} />;
  else if (!summary?.body) body = <EmptyState icon={FileText} title="No summary for this day" />;
  else {
    body = (
      <>
        <Card>
          <Text variant="body" selectable testID="summary-text">
            {/* Shown without the markup; Share still sends the raw text. */}
            {splitBold(summary.body).map((p, i) => (p.bold ? <Text key={i} variant="bodyStrong">{p.text}</Text> : p.text))}
          </Text>
        </Card>
        <Button title="Share" icon={Share2} onPress={share} fullWidth style={styles.share} />
        <Footnote icon={FileText}>
          {summary.stored ? `Sent ${dueTitle(summary.createdAt)} · long-press the text to copy` : "Built just now for your stores · long-press the text to copy"}
        </Footnote>
      </>
    );
  }

  return (
    <Screen band>
      <Band variant="record" title="Daily summary" titleVariant="h2" subtitle={dueTitle(day)} onBack={() => navigation.goBack()} />
      <BandSheet scroll>{body}</BandSheet>
    </Screen>
  );
}

const styles = StyleSheet.create({ share: { marginTop: spacing[4] } });
