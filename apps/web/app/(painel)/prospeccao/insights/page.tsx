"use client";

import * as React from "react";
import Link from "next/link";
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  IconButton,
  InputAdornment,
  MenuItem,
  Paper,
  Select,
  Stack,
  TextField,
  Tooltip,
  Typography,
} from "@mui/material";
import Grid from "@mui/material/Grid2";
import { DataGrid, type GridColDef, type GridSortModel } from "@mui/x-data-grid";
import PhoneInTalkIcon from "@mui/icons-material/PhoneInTalk";
import CheckCircleOutlineIcon from "@mui/icons-material/CheckCircleOutline";
import PhoneMissedIcon from "@mui/icons-material/PhoneMissed";
import ErrorOutlineIcon from "@mui/icons-material/ErrorOutline";
import AccessTimeIcon from "@mui/icons-material/AccessTime";
import PublicIcon from "@mui/icons-material/Public";
import RefreshIcon from "@mui/icons-material/Refresh";
import SearchIcon from "@mui/icons-material/Search";
import SmsIcon from "@mui/icons-material/Sms";
import VolumeUpIcon from "@mui/icons-material/VolumeUp";
import DownloadIcon from "@mui/icons-material/Download";
import HourglassEmptyIcon from "@mui/icons-material/HourglassEmpty";
import type {
  CallInsightsResult,
  CallInsightsSortBy,
  CallInsightsStatusFilter,
  SortDirection,
} from "@jonas/shared";
import { DEFAULT_TIMEZONE, TIMEZONE_OPTIONS } from "@/lib/timezones";
import { formatCallDuration } from "@/lib/formatters";
import { ProspeccaoTabs } from "../prospeccao-tabs";

type PeriodPreset = "today" | "yesterday" | "last7" | "last30" | "thisMonth" | "all" | "custom";

const STATUS_META: Record<
  string,
  {
    label: string;
    color: "default" | "primary" | "secondary" | "error" | "info" | "success" | "warning";
    icon: React.ReactElement;
  }
> = {
  ATENDEU: { label: "Atendeu", color: "success", icon: <CheckCircleOutlineIcon fontSize="small" /> },
  NAO_ATENDEU: { label: "Não Atendeu / Rejeitou", color: "error", icon: <PhoneMissedIcon fontSize="small" /> },
  TEXTO_ENVIADO: { label: "Não Atendeu (Texto)", color: "secondary", icon: <SmsIcon fontSize="small" /> },
  EM_CHAMADA: { label: "Em Chamada", color: "info", icon: <PhoneInTalkIcon fontSize="small" /> },
  ERRO: { label: "Erro / Falha", color: "error", icon: <ErrorOutlineIcon fontSize="small" /> },
  PENDENTE: { label: "Pendente", color: "warning", icon: <HourglassEmptyIcon fontSize="small" /> },
};

const CRM_STAGE_LABELS: Record<string, string> = {
  NOVO_LEAD: "Novo lead",
  INTERESSADO: "Interessado",
  PAROU_DE_RESPONDER: "Sem resposta",
  ACHOU_CARO: "Achou caro",
  FECHOU_VENDA: "Fechou venda",
  DESISTIU: "Desistiu",
};

const CRM_STAGE_COLORS: Record<
  string,
  "default" | "primary" | "success" | "warning" | "error" | "info"
> = {
  NOVO_LEAD: "info",
  INTERESSADO: "primary",
  PAROU_DE_RESPONDER: "warning",
  ACHOU_CARO: "error",
  FECHOU_VENDA: "success",
  DESISTIU: "default",
};

function getTodayDateKeyInTimeZone(timeZone: string): string {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(new Date());
    const map: Record<string, string> = {};
    for (const p of parts) {
      if (p.type !== "literal") map[p.type] = p.value;
    }
    return `${map.year}-${map.month}-${map.day}`;
  } catch {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  }
}

function shiftDateKey(dateKey: string, deltaDays: number): string {
  const [y, m, d] = dateKey.split("-").map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1, d! + deltaDays));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
}

function computePresetRange(
  preset: Exclude<PeriodPreset, "custom">,
  timeZone: string
): { from: string; to: string } {
  if (preset === "all") {
    return { from: "", to: "" };
  }
  const today = getTodayDateKeyInTimeZone(timeZone);
  if (preset === "today") {
    return { from: today, to: today };
  }
  if (preset === "yesterday") {
    const yest = shiftDateKey(today, -1);
    return { from: yest, to: yest };
  }
  if (preset === "last7") {
    return { from: shiftDateKey(today, -6), to: today };
  }
  if (preset === "last30") {
    return { from: shiftDateKey(today, -29), to: today };
  }
  // thisMonth
  return { from: `${today.slice(0, 8)}01`, to: today };
}

function formatDateTimeInTimeZone(iso: string, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat("pt-BR", {
      timeZone,
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    }).format(new Date(iso));
  } catch {
    return new Date(iso).toLocaleString("pt-BR");
  }
}

function formatDateKeyBr(dateKey: string): string {
  const [y, m, d] = dateKey.split("-");
  if (!y || !m || !d) return dateKey;
  return `${d}/${m}/${y}`;
}

function getTimezoneLabel(tz: string): string {
  const match = TIMEZONE_OPTIONS.find((opt) => opt.value === tz);
  return match ? `${match.label}` : tz;
}

function SummaryCard({
  title,
  value,
  subtitle,
  icon,
  color,
  active = false,
  onClick,
}: {
  title: string;
  value: string | number;
  subtitle?: string;
  icon: React.ReactNode;
  color: string;
  active?: boolean;
  onClick?: () => void;
}) {
  return (
    <Card
      variant="outlined"
      onClick={onClick}
      sx={{
        height: "100%",
        cursor: onClick ? "pointer" : "default",
        borderColor: active ? color : "divider",
        borderWidth: active ? 2 : 1,
        bgcolor: active ? `${color}0d` : "background.paper",
        transition: "all 0.15s ease",
        "&:hover": onClick ? { borderColor: color, boxShadow: 1 } : undefined,
      }}
    >
      <CardContent sx={{ p: 2, "&:last-child": { pb: 2 } }}>
        <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={1}>
          <Box minWidth={0}>
            <Typography variant="caption" color="text.secondary" fontWeight={600} display="block" noWrap>
              {title}
            </Typography>
            <Typography variant="h4" fontWeight={700} sx={{ color, lineHeight: 1.2, mt: 0.5 }}>
              {value}
            </Typography>
            {subtitle ? (
              <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.5 }}>
                {subtitle}
              </Typography>
            ) : null}
          </Box>
          <Box
            sx={{
              p: 1,
              borderRadius: 2,
              bgcolor: `${color}15`,
              color,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              flexShrink: 0,
            }}
          >
            {icon}
          </Box>
        </Stack>
      </CardContent>
    </Card>
  );
}

const PRESET_BUTTONS: { key: Exclude<PeriodPreset, "custom">; label: string }[] = [
  { key: "today", label: "Hoje" },
  { key: "yesterday", label: "Ontem" },
  { key: "last7", label: "Últimos 7 dias" },
  { key: "last30", label: "Últimos 30 dias" },
  { key: "thisMonth", label: "Este mês" },
  { key: "all", label: "Todo o período" },
];

export default function ProspeccaoInsightsPage() {
  const [timezone, setTimezone] = React.useState<string>(DEFAULT_TIMEZONE);
  const [initialized, setInitialized] = React.useState(false);

  const [preset, setPreset] = React.useState<PeriodPreset>("last7");
  const [fromDate, setFromDate] = React.useState<string>("");
  const [toDate, setToDate] = React.useState<string>("");
  const [statusFilter, setStatusFilter] = React.useState<CallInsightsStatusFilter>("ALL");
  const [onlyWithAudio, setOnlyWithAudio] = React.useState<boolean>(false);
  const [sortBy, setSortBy] = React.useState<CallInsightsSortBy>("calledAt");
  const [sortDir, setSortDir] = React.useState<SortDirection>("desc");
  const [searchInput, setSearchInput] = React.useState<string>("");
  const [debouncedSearch, setDebouncedSearch] = React.useState<string>("");
  const [paginationModel, setPaginationModel] = React.useState({ page: 0, pageSize: 25 });

  const [data, setData] = React.useState<CallInsightsResult | null>(null);
  const [loading, setLoading] = React.useState<boolean>(true);
  const [error, setError] = React.useState<string | null>(null);
  const [refreshTick, setRefreshTick] = React.useState(0);
  const [audioModalItem, setAudioModalItem] = React.useState<CallInsightsResult["items"][number] | null>(
    null
  );

  // Carrega o fuso configurado antes de definir o intervalo inicial "Últimos 7 dias"
  React.useEffect(() => {
    let active = true;
    fetch("/api/configuracoes")
      .then((r) => (r.ok ? r.json() : null))
      .then((cfg: { timezone?: string } | null) => {
        if (!active) return;
        const tz = cfg?.timezone?.trim() || DEFAULT_TIMEZONE;
        setTimezone(tz);
        const range = computePresetRange("last7", tz);
        setFromDate(range.from);
        setToDate(range.to);
        setInitialized(true);
      })
      .catch(() => {
        if (!active) return;
        const range = computePresetRange("last7", DEFAULT_TIMEZONE);
        setFromDate(range.from);
        setToDate(range.to);
        setInitialized(true);
      });
    return () => {
      active = false;
    };
  }, []);

  React.useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
      setPaginationModel((prev) => (prev.page === 0 ? prev : { ...prev, page: 0 }));
    }, 350);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const fetchInsights = React.useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams();
        if (fromDate) params.set("from", fromDate);
        if (toDate) params.set("to", toDate);
        if (statusFilter !== "ALL") params.set("status", statusFilter);
        if (onlyWithAudio) params.set("onlyWithAudio", "1");
        params.set("sortBy", sortBy);
        params.set("sortDir", sortDir);
        if (debouncedSearch) params.set("search", debouncedSearch);
        params.set("page", String(paginationModel.page + 1));
        params.set("pageSize", String(paginationModel.pageSize));

        const res = await fetch(`/api/prospeccao/insights?${params.toString()}`, { signal });
        const json = (await res.json().catch(() => null)) as (CallInsightsResult & {
          ok?: boolean;
          error?: string;
        }) | null;

        if (!res.ok || !json?.ok) {
          throw new Error(json?.error || `Falha ao carregar insights (HTTP ${res.status})`);
        }

        setData(json);
        if (json.timezone) {
          setTimezone(json.timezone);
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setError(err instanceof Error ? err.message : "Erro ao carregar insights das ligações.");
      } finally {
        if (!signal?.aborted) {
          setLoading(false);
        }
      }
    },
    [
      fromDate,
      toDate,
      statusFilter,
      onlyWithAudio,
      sortBy,
      sortDir,
      debouncedSearch,
      paginationModel.page,
      paginationModel.pageSize,
    ]
  );

  React.useEffect(() => {
    if (!initialized) return;
    const controller = new AbortController();
    void fetchInsights(controller.signal);
    return () => controller.abort();
  }, [initialized, fetchInsights, refreshTick]);

  function handleSelectPreset(nextPreset: Exclude<PeriodPreset, "custom">) {
    setPreset(nextPreset);
    const range = computePresetRange(nextPreset, timezone);
    setFromDate(range.from);
    setToDate(range.to);
    setPaginationModel((prev) => ({ ...prev, page: 0 }));
  }

  function handleSelectStatus(next: CallInsightsStatusFilter) {
    setStatusFilter(next);
    setPaginationModel((prev) => ({ ...prev, page: 0 }));
  }

  function handleSortModelChange(model: GridSortModel) {
    const first = model[0];
    if (!first || !first.sort) {
      setSortBy("calledAt");
      setSortDir("desc");
    } else if (first.field === "callDurationSecs") {
      setSortBy("duration");
      setSortDir(first.sort);
    } else {
      setSortBy("calledAt");
      setSortDir(first.sort);
    }
    setPaginationModel((prev) => ({ ...prev, page: 0 }));
  }

  const sortModel = React.useMemo<GridSortModel>(
    () => [{ field: sortBy === "duration" ? "callDurationSecs" : "calledAt", sort: sortDir }],
    [sortBy, sortDir]
  );

  const columns = React.useMemo<GridColDef<CallInsightsResult["items"][number]>[]>(
    () => [
    {
      field: "calledAt",
      headerName: "Data / Hora",
      width: 185,
      sortable: true,
      renderCell: (params) => (
        <Box sx={{ py: 0.75, lineHeight: 1.3 }}>
          <Typography variant="body2" fontWeight={600}>
            {formatDateTimeInTimeZone(params.row.calledAt, timezone)}
          </Typography>
          <Typography variant="caption" color="text.secondary">
            {timezone}
          </Typography>
        </Box>
      ),
    },
    {
      field: "name",
      headerName: "Lead / Telefone",
      flex: 1,
      minWidth: 210,
      sortable: false,
      renderCell: (params) => (
        <Box sx={{ py: 0.75, lineHeight: 1.3, minWidth: 0 }}>
          <Typography variant="body2" fontWeight={600} noWrap>
            {params.row.name}
          </Typography>
          <Typography variant="caption" color="text.secondary" noWrap>
            {params.row.phone}
          </Typography>
        </Box>
      ),
    },
    {
      field: "status",
      headerName: "Resultado",
      width: 195,
      sortable: false,
      renderCell: (params) => {
        const meta = STATUS_META[params.row.status] ?? {
          label: params.row.status,
          color: "default" as const,
          icon: <PhoneInTalkIcon fontSize="small" />,
        };
        return (
          <Chip
            size="small"
            color={meta.color}
            icon={meta.icon}
            label={meta.label}
            variant="outlined"
            sx={{ fontWeight: 600 }}
          />
        );
      },
    },
    {
      field: "callDurationSecs",
      headerName: "Duração",
      width: 120,
      sortable: true,
      renderCell: (params) => (
        <Typography variant="body2" fontWeight={params.row.callDurationSecs != null ? 600 : 400}>
          {formatCallDuration(params.row.callDurationSecs, "-")}
        </Typography>
      ),
    },
    {
      field: "crmStage",
      headerName: "CRM",
      width: 145,
      sortable: false,
      renderCell: (params) => {
        const stage = params.row.client?.stage;
        if (!stage) {
          return (
            <Typography variant="caption" color="text.disabled">
              —
            </Typography>
          );
        }
        return (
          <Chip
            size="small"
            label={CRM_STAGE_LABELS[stage] ?? stage}
            color={CRM_STAGE_COLORS[stage] ?? "default"}
            variant="filled"
            sx={{ fontWeight: 600 }}
          />
        );
      },
    },
    {
      field: "notes",
      headerName: "Resumo / Motivo",
      flex: 1.3,
      minWidth: 230,
      sortable: false,
      renderCell: (params) => {
        const text = params.row.callSummary || params.row.notes || "";
        if (!text) {
          return (
            <Typography variant="caption" color="text.disabled">
              —
            </Typography>
          );
        }
        return (
          <Tooltip title={text} placement="top-start">
            <Typography variant="body2" color="text.secondary" noWrap>
              {text}
            </Typography>
          </Tooltip>
        );
      },
    },
    {
      field: "audio",
      headerName: "Gravação",
      width: 96,
      sortable: false,
      align: "center",
      headerAlign: "center",
      renderCell: (params) => {
        if (!params.row.callAudioMessageId) {
          return (
            <Typography variant="caption" color="text.disabled">
              —
            </Typography>
          );
        }
        return (
          <Tooltip title="Ouvir gravação da ligação">
            <IconButton
              size="small"
              color="primary"
              onClick={() => setAudioModalItem(params.row)}
              aria-label={`Ouvir gravação de ${params.row.name}`}
            >
              <VolumeUpIcon fontSize="small" />
            </IconButton>
          </Tooltip>
        );
      },
    },
  ],
    [timezone]
  );

  const summary = data?.summary;
  const maxDayTotal = React.useMemo(
    () => Math.max(1, ...(data?.byDay.map((d) => d.total) ?? [1])),
    [data?.byDay]
  );
  const maxHourTotal = React.useMemo(
    () => Math.max(1, ...(data?.byHour.map((h) => h.total) ?? [1])),
    [data?.byHour]
  );

  const crmEntries = React.useMemo(() => {
    if (!summary) return [];
    return Object.entries(summary.crmBreakdown).sort((a, b) => b[1] - a[1]);
  }, [summary]);

  return (
    <Box>
      {/* Cabeçalho */}
      <Box
        mb={3}
        display="flex"
        justifyContent="space-between"
        alignItems="flex-start"
        flexWrap="wrap"
        gap={2}
      >
        <Box>
          <Typography variant="h4" component="h1" gutterBottom sx={{ mb: 0.5, fontWeight: 700 }}>
            Insights das Ligações
          </Typography>
          <Typography variant="body1" color="text.secondary">
            Acompanhe data e hora das ligações realizadas, taxas de atendimento, rejeições e desempenho por horário.
          </Typography>
          <Box mt={1}>
            <Tooltip title="Clique para alterar o fuso horário nas Configurações">
              <Chip
                component={Link}
                href="/configuracoes?tab=0"
                clickable
                size="small"
                variant="outlined"
                color="primary"
                icon={<PublicIcon />}
                label={(() => {
                  const tzLabel = getTimezoneLabel(timezone);
                  return tzLabel === timezone ? `Fuso: ${timezone}` : `Fuso: ${tzLabel} (${timezone})`;
                })()}
              />
            </Tooltip>
          </Box>
        </Box>

        <Button
          variant="outlined"
          startIcon={loading ? <CircularProgress size={16} color="inherit" /> : <RefreshIcon />}
          onClick={() => setRefreshTick((t) => t + 1)}
          disabled={loading}
        >
          Atualizar
        </Button>
      </Box>

      <ProspeccaoTabs active="insights" />

      {/* Filtros de Período e Busca */}
      <Paper variant="outlined" sx={{ p: 2.5, mb: 3, borderRadius: 2 }}>
        <Stack spacing={2}>
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap alignItems="center">
            <Typography variant="body2" fontWeight={600} color="text.secondary" sx={{ mr: 0.5 }}>
              Período:
            </Typography>
            {PRESET_BUTTONS.map((btn) => (
              <Chip
                key={btn.key}
                label={btn.label}
                clickable
                size="small"
                color={preset === btn.key ? "primary" : "default"}
                variant={preset === btn.key ? "filled" : "outlined"}
                onClick={() => handleSelectPreset(btn.key)}
                sx={{ fontWeight: preset === btn.key ? 700 : 500 }}
              />
            ))}
            <Divider orientation="vertical" flexItem sx={{ mx: 0.5 }} />
            <Chip
              icon={<VolumeUpIcon fontSize="small" />}
              label="Somente com gravação"
              clickable
              size="small"
              color={onlyWithAudio ? "secondary" : "default"}
              variant={onlyWithAudio ? "filled" : "outlined"}
              onClick={() => {
                setOnlyWithAudio((prev) => !prev);
                setPaginationModel((prev) => ({ ...prev, page: 0 }));
              }}
              sx={{ fontWeight: onlyWithAudio ? 700 : 500 }}
            />
          </Stack>

          <Grid container spacing={2} alignItems="center">
            <Grid size={{ xs: 12, sm: 6, md: 2 }}>
              <TextField
                label="Data inicial"
                type="date"
                size="small"
                fullWidth
                value={fromDate}
                InputLabelProps={{ shrink: true }}
                onChange={(e) => {
                  setPreset("custom");
                  setFromDate(e.target.value);
                  setPaginationModel((prev) => ({ ...prev, page: 0 }));
                }}
              />
            </Grid>
            <Grid size={{ xs: 12, sm: 6, md: 2 }}>
              <TextField
                label="Data final"
                type="date"
                size="small"
                fullWidth
                value={toDate}
                InputLabelProps={{ shrink: true }}
                onChange={(e) => {
                  setPreset("custom");
                  setToDate(e.target.value);
                  setPaginationModel((prev) => ({ ...prev, page: 0 }));
                }}
              />
            </Grid>
            <Grid size={{ xs: 12, sm: 6, md: 2.5 }}>
              <Select
                size="small"
                fullWidth
                value={statusFilter}
                onChange={(e) => handleSelectStatus(e.target.value as CallInsightsStatusFilter)}
              >
                <MenuItem value="ALL">Todos os resultados</MenuItem>
                <MenuItem value="ATENDEU">Atenderam</MenuItem>
                <MenuItem value="UNANSWERED">Não atenderam / Rejeitaram (todos)</MenuItem>
                <MenuItem value="NAO_ATENDEU">Apenas Não Atendeu</MenuItem>
                <MenuItem value="TEXTO_ENVIADO">Não Atendeu → Texto Enviado</MenuItem>
                <MenuItem value="EM_CHAMADA">Em Chamada</MenuItem>
                <MenuItem value="ERRO">Erro / Falha</MenuItem>
              </Select>
            </Grid>
            <Grid size={{ xs: 12, sm: 6, md: 2.5 }}>
              <Select
                size="small"
                fullWidth
                value={`${sortBy}:${sortDir}`}
                onChange={(e) => {
                  const [nextBy, nextDir] = String(e.target.value).split(":") as [
                    CallInsightsSortBy,
                    SortDirection,
                  ];
                  setSortBy(nextBy);
                  setSortDir(nextDir);
                  setPaginationModel((prev) => ({ ...prev, page: 0 }));
                }}
              >
                <MenuItem value="calledAt:desc">Ordenar: Mais recentes</MenuItem>
                <MenuItem value="calledAt:asc">Ordenar: Mais antigas</MenuItem>
                <MenuItem value="duration:desc">Ordenar: Maior duração</MenuItem>
                <MenuItem value="duration:asc">Ordenar: Menor duração</MenuItem>
              </Select>
            </Grid>
            <Grid size={{ xs: 12, sm: 12, md: 3 }}>
              <TextField
                size="small"
                fullWidth
                placeholder="Buscar por nome, telefone ou motivo..."
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                InputProps={{
                  startAdornment: (
                    <InputAdornment position="start">
                      <SearchIcon fontSize="small" color="action" />
                    </InputAdornment>
                  ),
                }}
              />
            </Grid>
          </Grid>
        </Stack>
      </Paper>

      {error ? (
        <Alert severity="error" sx={{ mb: 3 }}>
          {error}
        </Alert>
      ) : null}

      {/* Cards de Resumo (KPIs) */}
      <Grid container spacing={2} mb={3}>
        <Grid size={{ xs: 12, sm: 6, md: 2.4 }}>
          <SummaryCard
            title="Ligações no período"
            value={summary?.totalCalls ?? 0}
            subtitle={
              summary && summary.inProgress > 0
                ? `${summary.inProgress} em andamento agora`
                : `${summary?.withAudioCount ?? 0} com gravação`
            }
            color="#1565c0"
            icon={<PhoneInTalkIcon />}
            active={statusFilter === "ALL"}
            onClick={() => handleSelectStatus("ALL")}
          />
        </Grid>
        <Grid size={{ xs: 12, sm: 6, md: 2.4 }}>
          <SummaryCard
            title="Atenderam"
            value={summary?.answered ?? 0}
            subtitle={`Taxa de atendimento: ${summary?.answerRate ?? 0}%`}
            color="#2e7d32"
            icon={<CheckCircleOutlineIcon />}
            active={statusFilter === "ATENDEU"}
            onClick={() => handleSelectStatus("ATENDEU")}
          />
        </Grid>
        <Grid size={{ xs: 12, sm: 6, md: 2.4 }}>
          <SummaryCard
            title="Não atenderam / Rejeitaram"
            value={summary?.unansweredTotal ?? 0}
            subtitle={
              summary
                ? `${summary.unansweredRate}% (${summary.textSent} receberam texto)`
                : "0%"
            }
            color="#d32f2f"
            icon={<PhoneMissedIcon />}
            active={statusFilter === "UNANSWERED"}
            onClick={() => handleSelectStatus("UNANSWERED")}
          />
        </Grid>
        <Grid size={{ xs: 12, sm: 6, md: 2.4 }}>
          <SummaryCard
            title="Erros / Falhas"
            value={summary?.error ?? 0}
            subtitle={
              summary && summary.totalCalls > 0
                ? `${Math.round((summary.error / summary.totalCalls) * 1000) / 10}% do total`
                : "0% do total"
            }
            color="#ed6c02"
            icon={<ErrorOutlineIcon />}
            active={statusFilter === "ERRO"}
            onClick={() => handleSelectStatus("ERRO")}
          />
        </Grid>
        <Grid size={{ xs: 12, sm: 12, md: 2.4 }}>
          <SummaryCard
            title="Duração média (atendidas)"
            value={formatCallDuration(summary?.avgDurationSecs ?? null, "-")}
            subtitle={`Total falado: ${formatCallDuration(summary?.totalDurationSecs ?? 0, "0s")}`}
            color="#6a1b9a"
            icon={<AccessTimeIcon />}
          />
        </Grid>
      </Grid>

      {/* Quebra por Dia e por Horário */}
      <Grid container spacing={2.5} mb={3}>
        <Grid size={{ xs: 12, lg: 7 }}>
          <Paper variant="outlined" sx={{ p: 2.5, borderRadius: 2, height: "100%" }}>
            <Stack
              direction="row"
              justifyContent="space-between"
              alignItems="center"
              flexWrap="wrap"
              gap={1}
              mb={2}
            >
              <Box>
                <Typography variant="subtitle1" fontWeight={700}>
                  Ligações por dia
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  Agrupado no fuso {timezone}
                </Typography>
              </Box>
              <Stack direction="row" spacing={1.5} alignItems="center">
                <Stack direction="row" spacing={0.5} alignItems="center">
                  <Box sx={{ width: 10, height: 10, borderRadius: "50%", bgcolor: "success.main" }} />
                  <Typography variant="caption">Atenderam</Typography>
                </Stack>
                <Stack direction="row" spacing={0.5} alignItems="center">
                  <Box sx={{ width: 10, height: 10, borderRadius: "50%", bgcolor: "error.main" }} />
                  <Typography variant="caption">Não atenderam</Typography>
                </Stack>
                <Stack direction="row" spacing={0.5} alignItems="center">
                  <Box sx={{ width: 10, height: 10, borderRadius: "50%", bgcolor: "warning.main" }} />
                  <Typography variant="caption">Erro</Typography>
                </Stack>
              </Stack>
            </Stack>

            {!data || data.byDay.length === 0 ? (
              <Typography variant="body2" color="text.secondary" py={3} textAlign="center">
                Nenhuma ligação encontrada no período selecionado.
              </Typography>
            ) : (
              <Stack spacing={1.25} sx={{ maxHeight: 320, overflowY: "auto", pr: 0.5 }}>
                {data.byDay.map((day) => {
                  const answeredW = (day.answered / maxDayTotal) * 100;
                  const unansweredW = (day.unanswered / maxDayTotal) * 100;
                  const errorW = (day.error / maxDayTotal) * 100;
                  return (
                    <Stack key={day.date} direction="row" alignItems="center" spacing={1.5}>
                      <Typography variant="body2" fontWeight={600} sx={{ width: 88, flexShrink: 0 }}>
                        {formatDateKeyBr(day.date)}
                      </Typography>
                      <Box
                        sx={{
                          flex: 1,
                          height: 22,
                          bgcolor: "grey.100",
                          borderRadius: 1,
                          overflow: "hidden",
                          display: "flex",
                        }}
                      >
                        {day.answered > 0 ? (
                          <Tooltip title={`Atenderam: ${day.answered}`}>
                            <Box sx={{ width: `${answeredW}%`, bgcolor: "success.main", height: "100%" }} />
                          </Tooltip>
                        ) : null}
                        {day.unanswered > 0 ? (
                          <Tooltip
                            title={`Não atenderam / Rejeitaram: ${day.unanswered} (${day.textSent} com texto)`}
                          >
                            <Box sx={{ width: `${unansweredW}%`, bgcolor: "error.main", height: "100%" }} />
                          </Tooltip>
                        ) : null}
                        {day.error > 0 ? (
                          <Tooltip title={`Erros: ${day.error}`}>
                            <Box sx={{ width: `${errorW}%`, bgcolor: "warning.main", height: "100%" }} />
                          </Tooltip>
                        ) : null}
                      </Box>
                      <Box sx={{ width: 130, textAlign: "right", flexShrink: 0 }}>
                        <Typography variant="caption" fontWeight={700} display="block">
                          {day.total} lig. ({day.answerRate}% at.)
                        </Typography>
                        <Typography variant="caption" color="text.secondary">
                          {day.answered} ok · {day.unanswered} rej.
                        </Typography>
                      </Box>
                    </Stack>
                  );
                })}
              </Stack>
            )}
          </Paper>
        </Grid>

        <Grid size={{ xs: 12, lg: 5 }}>
          <Paper variant="outlined" sx={{ p: 2.5, borderRadius: 2, height: "100%" }}>
            <Box mb={2}>
              <Typography variant="subtitle1" fontWeight={700}>
                Desempenho por horário
              </Typography>
              <Typography variant="caption" color="text.secondary">
                Horário da ligação em {timezone} (identifique os melhores horários de atendimento)
              </Typography>
            </Box>

            {!data || data.byHour.length === 0 ? (
              <Typography variant="body2" color="text.secondary" py={3} textAlign="center">
                Sem dados de horário para o período selecionado.
              </Typography>
            ) : (
              <Stack spacing={1} sx={{ maxHeight: 320, overflowY: "auto", pr: 0.5 }}>
                {data.byHour.map((h) => {
                  const answeredW = (h.answered / maxHourTotal) * 100;
                  const unansweredW = (h.unanswered / maxHourTotal) * 100;
                  const errorW = (h.error / maxHourTotal) * 100;
                  return (
                    <Stack key={h.hour} direction="row" alignItems="center" spacing={1.5}>
                      <Typography variant="body2" fontWeight={600} sx={{ width: 46, flexShrink: 0 }}>
                        {String(h.hour).padStart(2, "0")}h
                      </Typography>
                      <Box
                        sx={{
                          flex: 1,
                          height: 18,
                          bgcolor: "grey.100",
                          borderRadius: 1,
                          overflow: "hidden",
                          display: "flex",
                        }}
                      >
                        {h.answered > 0 ? (
                          <Box sx={{ width: `${answeredW}%`, bgcolor: "success.main", height: "100%" }} />
                        ) : null}
                        {h.unanswered > 0 ? (
                          <Box sx={{ width: `${unansweredW}%`, bgcolor: "error.main", height: "100%" }} />
                        ) : null}
                        {h.error > 0 ? (
                          <Box sx={{ width: `${errorW}%`, bgcolor: "warning.main", height: "100%" }} />
                        ) : null}
                      </Box>
                      <Typography
                        variant="caption"
                        fontWeight={600}
                        sx={{ width: 108, textAlign: "right", flexShrink: 0 }}
                      >
                        {h.answered}/{h.total} ({h.answerRate}%)
                      </Typography>
                    </Stack>
                  );
                })}
              </Stack>
            )}
          </Paper>
        </Grid>
      </Grid>

      {/* Resultado no CRM dos leads atendidos */}
      {crmEntries.length > 0 ? (
        <Paper variant="outlined" sx={{ p: 2, mb: 3, borderRadius: 2 }}>
          <Stack direction="row" spacing={1.5} alignItems="center" flexWrap="wrap" useFlexGap>
            <Typography variant="body2" fontWeight={700} color="text.secondary">
              Estágio no CRM (leads que atenderam):
            </Typography>
            {crmEntries.map(([stage, count]) => (
              <Chip
                key={stage}
                size="small"
                color={CRM_STAGE_COLORS[stage] ?? "default"}
                label={`${CRM_STAGE_LABELS[stage] ?? stage}: ${count}`}
                sx={{ fontWeight: 600 }}
              />
            ))}
          </Stack>
        </Paper>
      ) : null}

      {/* Tabela detalhada de ligações realizadas */}
      <Paper variant="outlined" sx={{ borderRadius: 2, overflow: "hidden" }}>
        <Box px={2.5} py={1.75} display="flex" justifyContent="space-between" alignItems="center" flexWrap="wrap" gap={1}>
          <Box>
            <Typography variant="subtitle1" fontWeight={700}>
              Histórico de ligações realizadas
            </Typography>
            <Typography variant="caption" color="text.secondary">
              Exibindo {data?.totalItems ?? 0} registro(s) · clique em Data / Hora ou Duração para ordenar
            </Typography>
          </Box>
          {statusFilter !== "ALL" ? (
            <Button size="small" onClick={() => handleSelectStatus("ALL")}>
              Limpar filtro de resultado
            </Button>
          ) : null}
        </Box>
        <Divider />
        <DataGrid
          rows={data?.items ?? []}
          columns={columns}
          rowCount={data?.totalItems ?? 0}
          loading={loading}
          paginationMode="server"
          paginationModel={paginationModel}
          onPaginationModelChange={setPaginationModel}
          sortingMode="server"
          sortingOrder={["desc", "asc", null]}
          sortModel={sortModel}
          onSortModelChange={handleSortModelChange}
          pageSizeOptions={[10, 25, 50, 100]}
          disableRowSelectionOnClick
          getRowHeight={() => "auto"}
          autoHeight
          sx={{
            border: 0,
            "& .MuiDataGrid-cell": {
              display: "flex",
              alignItems: "center",
            },
          }}
          localeText={{
            noRowsLabel: "Nenhuma ligação encontrada para os filtros aplicados.",
            MuiTablePagination: {
              labelRowsPerPage: "Linhas por página:",
              labelDisplayedRows: ({ from, to, count }) =>
                `${from}–${to} de ${count !== -1 ? count : `mais de ${to}`}`,
            },
          }}
        />
      </Paper>

      {/* Modal de Player da Gravação */}
      <Dialog
        open={Boolean(audioModalItem)}
        onClose={() => setAudioModalItem(null)}
        maxWidth="sm"
        fullWidth
      >
        <DialogTitle>Gravação da Ligação</DialogTitle>
        <DialogContent dividers>
          {audioModalItem ? (
            <Stack spacing={2}>
              <Box>
                <Typography variant="subtitle1" fontWeight={700}>
                  {audioModalItem.name}
                </Typography>
                <Typography variant="body2" color="text.secondary">
                  {audioModalItem.phone} · {formatDateTimeInTimeZone(audioModalItem.calledAt, timezone)} (
                  {timezone})
                </Typography>
                {audioModalItem.callDurationSecs != null ? (
                  <Typography variant="caption" color="text.secondary">
                    Duração: {formatCallDuration(audioModalItem.callDurationSecs, "-")}
                  </Typography>
                ) : null}
              </Box>
              <audio
                key={audioModalItem.callAudioMessageId ?? audioModalItem.id}
                controls
                preload="metadata"
                style={{ width: "100%" }}
                src={`/api/prospeccao/${audioModalItem.id}/audio?v=${encodeURIComponent(
                  audioModalItem.callAudioMessageId ?? ""
                )}`}
              />
              {audioModalItem.callSummary ? (
                <Alert severity="info" icon={false}>
                  <Typography variant="caption" fontWeight={700} display="block" gutterBottom>
                    Resumo da ligação
                  </Typography>
                  <Typography variant="body2">{audioModalItem.callSummary}</Typography>
                </Alert>
              ) : null}
            </Stack>
          ) : null}
        </DialogContent>
        <DialogActions>
          {audioModalItem ? (
            <Button
              component="a"
              href={`/api/prospeccao/${audioModalItem.id}/audio?download=1&v=${encodeURIComponent(
                audioModalItem.callAudioMessageId ?? ""
              )}`}
              startIcon={<DownloadIcon />}
            >
              Baixar MP3
            </Button>
          ) : null}
          <Button onClick={() => setAudioModalItem(null)} variant="contained">
            Fechar
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
