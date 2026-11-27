// src/pages/Sales/CallingLists/Tip.jsx — one sentence of what a button will do, on hover.
// The span keeps the tooltip working on a disabled button (MUI needs a child that gets events).
import { Tooltip } from "../../../components/ui";

export default function Tip({ title, children }) {
  return (
    <Tooltip title={title}>
      <span style={{ display: "inline-flex" }}>{children}</span>
    </Tooltip>
  );
}
