import { NextResponse, type NextRequest } from "next/server";
import {
  getProspectCallInsights,
  ProspectStatus,
  type CallInsightsSortBy,
  type CallInsightsStatusFilter,
  type SortDirection,
} from "@jonas/shared";

const ALLOWED_STATUSES = new Set<string>([
  "ALL",
  "UNANSWERED",
  ...Object.values(ProspectStatus),
]);

export async function GET(req: NextRequest) {
  const { searchParams } = req.nextUrl;
  const from = searchParams.get("from");
  const to = searchParams.get("to");
  const rawSearch = searchParams.get("search")?.trim().slice(0, 200);
  const search = rawSearch || undefined;
  const rawStatus = searchParams.get("status") || "ALL";
  const status: CallInsightsStatusFilter = ALLOWED_STATUSES.has(rawStatus)
    ? (rawStatus as CallInsightsStatusFilter)
    : "ALL";

  const rawOnlyWithAudio = searchParams.get("onlyWithAudio");
  const onlyWithAudio = rawOnlyWithAudio === "1" || rawOnlyWithAudio === "true";

  const rawSortBy = searchParams.get("sortBy");
  const sortBy: CallInsightsSortBy = rawSortBy === "duration" ? "duration" : "calledAt";
  const rawSortDir = searchParams.get("sortDir");
  const sortDir: SortDirection = rawSortDir === "asc" ? "asc" : "desc";

  const parsedPage = Number.parseInt(searchParams.get("page") || "1", 10);
  const parsedPageSize = Number.parseInt(searchParams.get("pageSize") || "25", 10);
  const page = Number.isFinite(parsedPage) && parsedPage > 0 ? parsedPage : 1;
  const pageSize =
    Number.isFinite(parsedPageSize) && parsedPageSize > 0
      ? Math.min(parsedPageSize, 100)
      : 25;

  const insights = await getProspectCallInsights({
    from,
    to,
    status,
    search,
    onlyWithAudio,
    sortBy,
    sortDir,
    page,
    pageSize,
  });

  return NextResponse.json({
    ok: true,
    ...insights,
  });
}
