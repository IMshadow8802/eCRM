// src/pages/Sales/Partners/MyCommissions.jsx — /sales/commissions (168).
// A salesperson's own commission from showroom sales: the Commissions list in
// its read-only "mine" mode (the server answers only the caller's rows).
import { Helmet } from "react-helmet-async";
import { Box } from "@mui/material";

import { PageHeader } from "../../../components/ui";
import Commissions from "./Commissions";

export default function MyCommissions() {
  return (
    <Box sx={{ display: "flex", flexDirection: "column", flexGrow: 1 }}>
      <Helmet><title>PRD Infotech | My commissions</title></Helmet>
      <PageHeader title="My commissions" subtitle="Your commission per unit on every sale you made, and whether it has been paid." />
      <Commissions mine />
    </Box>
  );
}
