import { prisma, ProspectStatus, type Prisma } from "@jonas/db";
import { getSettings, normalizeTimeZone } from "./settings";

const DATE_KEY_REGEX = /^\d{4}-\d{2}-\d{2}$/;

export type CallInsightsStatusFilter =
  | "ALL"
  | "UNANSWERED"
  | ProspectStatus;

export type CallInsightsSortBy = "calledAt" | "duration";
export type SortDirection = "asc" | "desc";

export interface CallInsightsParams {
  from?: string | null;
  to?: string | null;
  status?: CallInsightsStatusFilter;
  search?: string;
  onlyWithAudio?: boolean;
  sortBy?: CallInsightsSortBy;
  sortDir?: SortDirection;
  page?: number;
  pageSize?: number;
}

export interface CallInsightsDayBucket {
  date: string; // YYYY-MM-DD no fuso configurado
  total: number;
  answered: number;
  unanswered: number; // NAO_ATENDEU + TEXTO_ENVIADO
  notAnsweredOnly: number;
  textSent: number;
  error: number;
  inProgress: number;
  answerRate: number;
}

export interface CallInsightsHourBucket {
  hour: number; // 0..23 no fuso configurado
  total: number;
  answered: number;
  unanswered: number;
  error: number;
  answerRate: number;
}

export interface CallInsightsItem {
  id: string;
  name: string;
  phone: string;
  status: ProspectStatus;
  calledAt: string;
  textSentAt: string | null;
  callDurationSecs: number | null;
  callSummary: string | null;
  notes: string | null;
  callAudioMessageId: string | null;
  elevenLabsConversationId: string | null;
  client: {
    id: string;
    stage: string;
  } | null;
}

export interface CallInsightsResult {
  timezone: string;
  period: {
    from: string | null;
    to: string | null;
    startIso: string | null;
    endIso: string | null;
  };
  summary: {
    totalCalls: number;
    answered: number;
    unansweredTotal: number;
    notAnsweredOnly: number;
    textSent: number;
    inProgress: number;
    error: number;
    answerRate: number;
    unansweredRate: number;
    avgDurationSecs: number | null;
    totalDurationSecs: number;
    withAudioCount: number;
    crmBreakdown: Record<string, number>;
  };
  byDay: CallInsightsDayBucket[];
  byHour: CallInsightsHourBucket[];
  items: CallInsightsItem[];
  totalItems: number;
  page: number;
  pageSize: number;
}

function isValidDateKey(value: string): boolean {
  if (!DATE_KEY_REGEX.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  if (!y || !m || !d) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

function addDaysToDateKey(dateKey: string, days: number): string {
  const [y, m, d] = dateKey.split("-").map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1, d! + days));
  const year = dt.getUTCFullYear();
  const month = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const day = String(dt.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function getTimeZoneOffsetMs(date: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);

  const map: Record<string, number> = {};
  for (const p of parts) {
    if (p.type !== "literal") {
      map[p.type] = Number(p.value);
    }
  }

  const hour = map.hour === 24 ? 0 : (map.hour ?? 0);
  const asUtc = Date.UTC(
    map.year ?? 1970,
    (map.month ?? 1) - 1,
    map.day ?? 1,
    hour,
    map.minute ?? 0,
    map.second ?? 0
  );
  const dateFloored = Math.floor(date.getTime() / 1000) * 1000;
  return asUtc - dateFloored;
}

/**
 * Converte meia-noite (00:00:00) de uma data YYYY-MM-DD no fuso horário IANA informado para Date UTC.
 * Trata transições DST de avanço à meia-noite (00:00 -> 01:00) sem recuar para o dia anterior.
 */
export function zonedMidnightToUtc(dateKey: string, timeZone: string): Date {
  const [y, m, d] = dateKey.split("-").map(Number);
  const utcGuess = Date.UTC(y!, m! - 1, d!, 0, 0, 0);
  const offset1 = getTimeZoneOffsetMs(new Date(utcGuess), timeZone);
  const adjusted1 = utcGuess - offset1;
  const offset2 = getTimeZoneOffsetMs(new Date(adjusted1), timeZone);
  const candidate = new Date(utcGuess - offset2);

  if (offset2 > offset1) {
    const formatter = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      hourCycle: "h23",
    });
    const { dateKey: candidateDateKey } = extractDateAndHourInTimeZone(candidate, formatter);
    if (candidateDateKey < dateKey) {
      return new Date(adjusted1);
    }
  }

  return candidate;
}

function extractDateAndHourInTimeZone(
  date: Date,
  formatter: Intl.DateTimeFormat
): { dateKey: string; hour: number } {
  const parts = formatter.formatToParts(date);
  let year = "1970";
  let month = "01";
  let day = "01";
  let hour = 0;

  for (const p of parts) {
    if (p.type === "year") year = p.value;
    else if (p.type === "month") month = p.value;
    else if (p.type === "day") day = p.value;
    else if (p.type === "hour") {
      const h = Number(p.value);
      hour = h === 24 ? 0 : h;
    }
  }

  return { dateKey: `${year}-${month}-${day}`, hour };
}

function roundPct(part: number, total: number): number {
  if (total <= 0) return 0;
  return Math.round((part / total) * 1000) / 10;
}

export async function getProspectCallInsights(
  params: CallInsightsParams = {}
): Promise<CallInsightsResult> {
  const settings = await getSettings();
  const timezone = normalizeTimeZone(settings.timezone);

  const rawFrom = params.from?.trim() || null;
  const rawTo = params.to?.trim() || null;
  let fromKey = rawFrom && isValidDateKey(rawFrom) ? rawFrom : null;
  let toKey = rawTo && isValidDateKey(rawTo) ? rawTo : null;

  if (fromKey && toKey && fromKey > toKey) {
    const tmp = fromKey;
    fromKey = toKey;
    toKey = tmp;
  }

  const startUtc = fromKey ? zonedMidnightToUtc(fromKey, timezone) : null;
  const endUtcExclusive = toKey
    ? zonedMidnightToUtc(addDaysToDateKey(toKey, 1), timezone)
    : null;

  const calledAtFilter: Prisma.DateTimeNullableFilter = { not: null };
  if (startUtc) calledAtFilter.gte = startUtc;
  if (endUtcExclusive) calledAtFilter.lt = endUtcExclusive;

  const baseWhere: Prisma.ProspectLeadWhereInput = {
    calledAt: calledAtFilter,
  };

  const search = params.search?.trim();
  if (search) {
    baseWhere.OR = [
      { name: { contains: search, mode: "insensitive" } },
      { phone: { contains: search, mode: "insensitive" } },
      { notes: { contains: search, mode: "insensitive" } },
      { callSummary: { contains: search, mode: "insensitive" } },
    ];
  }

  const tableWhere: Prisma.ProspectLeadWhereInput = { ...baseWhere };
  const statusFilter = params.status;
  if (statusFilter && statusFilter !== "ALL") {
    if (statusFilter === "UNANSWERED") {
      tableWhere.status = {
        in: [ProspectStatus.NAO_ATENDEU, ProspectStatus.TEXTO_ENVIADO],
      };
    } else if (Object.values(ProspectStatus).includes(statusFilter)) {
      tableWhere.status = statusFilter;
    }
  }
  if (params.onlyWithAudio) {
    tableWhere.callAudioMessageId = { not: null };
  }

  const sortBy: CallInsightsSortBy = params.sortBy === "duration" ? "duration" : "calledAt";
  const sortDir: SortDirection = params.sortDir === "asc" ? "asc" : "desc";
  const orderBy: Prisma.ProspectLeadOrderByWithRelationInput[] =
    sortBy === "duration"
      ? [{ callDurationSecs: { sort: sortDir, nulls: "last" } }, { calledAt: "desc" }]
      : [{ calledAt: sortDir }];

  const page = Math.max(1, params.page ?? 1);
  const pageSize = Math.min(100, Math.max(1, params.pageSize ?? 25));

  const [allInPeriod, totalItems, rows] = await Promise.all([
    prisma.prospectLead.findMany({
      where: baseWhere,
      select: {
        status: true,
        calledAt: true,
        callDurationSecs: true,
        callAudioMessageId: true,
        client: {
          select: {
            stage: true,
          },
        },
      },
    }),
    prisma.prospectLead.count({ where: tableWhere }),
    prisma.prospectLead.findMany({
      where: tableWhere,
      orderBy,
      skip: (page - 1) * pageSize,
      take: pageSize,
      select: {
        id: true,
        name: true,
        phone: true,
        status: true,
        calledAt: true,
        textSentAt: true,
        callDurationSecs: true,
        callSummary: true,
        notes: true,
        callAudioMessageId: true,
        elevenLabsConversationId: true,
        client: {
          select: {
            id: true,
            stage: true,
          },
        },
      },
    }),
  ]);

  let answered = 0;
  let notAnsweredOnly = 0;
  let textSent = 0;
  let inProgress = 0;
  let error = 0;
  let totalDurationSecs = 0;
  let durationCount = 0;
  let withAudioCount = 0;
  const crmBreakdown: Record<string, number> = {};

  const dayMap = new Map<
    string,
    {
      total: number;
      answered: number;
      notAnsweredOnly: number;
      textSent: number;
      error: number;
      inProgress: number;
    }
  >();

  const hourBuckets = Array.from({ length: 24 }, (_, hour) => ({
    hour,
    total: 0,
    answered: 0,
    unanswered: 0,
    error: 0,
    inProgress: 0,
  }));

  const tzFormatter = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
  });

  for (const row of allInPeriod) {
    if (!row.calledAt) continue;

    const { dateKey, hour } = extractDateAndHourInTimeZone(row.calledAt, tzFormatter);
    let dayEntry = dayMap.get(dateKey);
    if (!dayEntry) {
      dayEntry = {
        total: 0,
        answered: 0,
        notAnsweredOnly: 0,
        textSent: 0,
        error: 0,
        inProgress: 0,
      };
      dayMap.set(dateKey, dayEntry);
    }

    const hourEntry = hourBuckets[hour]!;

    dayEntry.total += 1;
    hourEntry.total += 1;

    if (row.callAudioMessageId) {
      withAudioCount += 1;
    }

    switch (row.status) {
      case ProspectStatus.ATENDEU:
        answered += 1;
        dayEntry.answered += 1;
        hourEntry.answered += 1;
        if (typeof row.callDurationSecs === "number" && row.callDurationSecs >= 0) {
          totalDurationSecs += row.callDurationSecs;
          durationCount += 1;
        }
        if (row.client?.stage) {
          crmBreakdown[row.client.stage] = (crmBreakdown[row.client.stage] ?? 0) + 1;
        }
        break;
      case ProspectStatus.NAO_ATENDEU:
        notAnsweredOnly += 1;
        dayEntry.notAnsweredOnly += 1;
        hourEntry.unanswered += 1;
        break;
      case ProspectStatus.TEXTO_ENVIADO:
        textSent += 1;
        dayEntry.textSent += 1;
        hourEntry.unanswered += 1;
        break;
      case ProspectStatus.EM_CHAMADA:
        inProgress += 1;
        dayEntry.inProgress += 1;
        hourEntry.inProgress += 1;
        break;
      case ProspectStatus.ERRO:
        error += 1;
        dayEntry.error += 1;
        hourEntry.error += 1;
        break;
      default:
        break;
    }
  }

  const totalCalls = allInPeriod.length;
  const unansweredTotal = notAnsweredOnly + textSent;
  const completedForRate = Math.max(0, totalCalls - inProgress);

  const byDay: CallInsightsDayBucket[] = Array.from(dayMap.entries())
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([date, stats]) => {
      const unanswered = stats.notAnsweredOnly + stats.textSent;
      const completed = Math.max(0, stats.total - stats.inProgress);
      return {
        date,
        total: stats.total,
        answered: stats.answered,
        unanswered,
        notAnsweredOnly: stats.notAnsweredOnly,
        textSent: stats.textSent,
        error: stats.error,
        inProgress: stats.inProgress,
        answerRate: roundPct(stats.answered, completed),
      };
    });

  const byHour: CallInsightsHourBucket[] = hourBuckets
    .filter((h) => h.total > 0)
    .map((h) => {
      const completed = Math.max(0, h.total - h.inProgress);
      return {
        hour: h.hour,
        total: h.total,
        answered: h.answered,
        unanswered: h.unanswered,
        error: h.error,
        answerRate: roundPct(h.answered, completed),
      };
    });

  const items: CallInsightsItem[] = rows
    .filter((r): r is typeof r & { calledAt: Date } => r.calledAt !== null)
    .map((r) => ({
      id: r.id,
      name: r.name,
      phone: r.phone,
      status: r.status,
      calledAt: r.calledAt.toISOString(),
      textSentAt: r.textSentAt ? r.textSentAt.toISOString() : null,
      callDurationSecs: r.callDurationSecs,
      callSummary: r.callSummary,
      notes: r.notes,
      callAudioMessageId: r.callAudioMessageId,
      elevenLabsConversationId: r.elevenLabsConversationId,
      client: r.client,
    }));

  return {
    timezone,
    period: {
      from: fromKey,
      to: toKey,
      startIso: startUtc ? startUtc.toISOString() : null,
      endIso: endUtcExclusive ? endUtcExclusive.toISOString() : null,
    },
    summary: {
      totalCalls,
      answered,
      unansweredTotal,
      notAnsweredOnly,
      textSent,
      inProgress,
      error,
      answerRate: roundPct(answered, completedForRate),
      unansweredRate: roundPct(unansweredTotal, completedForRate),
      avgDurationSecs: durationCount > 0 ? Math.round(totalDurationSecs / durationCount) : null,
      totalDurationSecs,
      withAudioCount,
      crmBreakdown,
    },
    byDay,
    byHour,
    items,
    totalItems,
    page,
    pageSize,
  };
}
