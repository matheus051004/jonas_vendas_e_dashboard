"use client";

import * as React from "react";
import Link from "next/link";
import { Paper, Tab, Tabs } from "@mui/material";
import PhoneInTalkIcon from "@mui/icons-material/PhoneInTalk";
import InsightsIcon from "@mui/icons-material/Insights";

export function ProspeccaoTabs({ active }: { active: "fila" | "insights" }) {
  return (
    <Paper variant="outlined" sx={{ mb: 3, borderRadius: 2 }}>
      <Tabs
        value={active}
        variant="scrollable"
        scrollButtons="auto"
        sx={{
          px: 2,
          borderBottom: 1,
          borderColor: "divider",
          "& .MuiTab-root": {
            minHeight: 52,
            textTransform: "none",
            fontSize: 15,
            fontWeight: 600,
          },
        }}
      >
        <Tab
          value="fila"
          component={Link}
          href="/prospeccao"
          icon={<PhoneInTalkIcon />}
          iconPosition="start"
          label="Fila de Prospecção"
        />
        <Tab
          value="insights"
          component={Link}
          href="/prospeccao/insights"
          icon={<InsightsIcon />}
          iconPosition="start"
          label="Insights das Ligações"
        />
      </Tabs>
    </Paper>
  );
}
