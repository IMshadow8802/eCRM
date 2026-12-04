import { useState } from "react";
import { View } from "react-native";
import { X } from "lucide-react-native";

import type { ModelHit } from "../../types/api";
import { FieldLabel, IconButton, Input, ListGroup, ListRow } from "../../ui";
import { rupees } from "../sales/leadHelpers";
import { useModelSearch } from "./useModelSearch";

/**
 * A model picked by typing its number: the matches list under the field until
 * one is tapped (price and stock here on each row). The walk-in form and the
 * phone-enquiry lead form share it.
 */
export function ModelField({ label, picked, onPick, placeholder }: { label: string; picked: ModelHit | null; onPick: (m: ModelHit | null) => void; placeholder: string }) {
  const [text, setText] = useState("");
  const search = useModelSearch(picked ? "" : text);
  if (picked) {
    return (
      <View>
        <FieldLabel label={label} />
        <ListGroup>
          <ListRow
            noSeparator
            title={picked.Code ?? picked.Name}
            meta={[picked.Code ? picked.Name : null, rupees(picked.Price), picked.HomeQty == null ? null : `${picked.HomeQty} here`].filter(Boolean).join(" · ")}
            trailing={<IconButton icon={X} accessibilityLabel={`Clear ${label.toLowerCase()}`} onPress={() => onPick(null)} />}
          />
        </ListGroup>
      </View>
    );
  }
  const hits = (search.data ?? []).slice(0, 5);
  return (
    <View>
      <Input label={label} value={text} onChangeText={setText} placeholder={placeholder} autoCapitalize="characters" autoCorrect={false} />
      {hits.length ? (
        <ListGroup>
          {hits.map((m, i) => (
            <ListRow
              key={m.ProductId}
              noSeparator={i === 0}
              title={m.Code ?? m.Name}
              meta={[m.Code ? m.Name : null, rupees(m.Price), `${m.HomeQty ?? 0} here`].filter(Boolean).join(" · ")}
              onPress={() => {
                onPick(m);
                setText("");
              }}
            />
          ))}
        </ListGroup>
      ) : null}
    </View>
  );
}
