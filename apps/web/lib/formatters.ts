/**
 * Intervalos padrão de follow-up em minutos (1h, 2h, 3h).
 */
export const DEFAULT_FOLLOW_UP_INTERVALS = [60, 120, 180];

/**
 * Converte minutos em representação legível em português (ex: "15 min", "1 hora", "2 horas", "1 dia").
 */
export function formatMinutes(minutes: number): string {
  if (minutes <= 0) return "0 min";
  if (minutes % 1440 === 0) {
    const days = minutes / 1440;
    return `${days} ${days === 1 ? "dia" : "dias"}`;
  }
  if (minutes % 60 === 0) {
    const hours = minutes / 60;
    return `${hours} ${hours === 1 ? "hora" : "horas"}`;
  }
  if (minutes > 60) {
    const hours = Math.floor(minutes / 60);
    const mins = minutes % 60;
    return `${hours}h ${mins}m`;
  }
  return `${minutes} min`;
}

/**
 * Formata uma duração em segundos (ex.: 84 -> "1m 24s", 45 -> "45s", 3660 -> "1h 01m").
 */
export function formatCallDuration(secs: number | null | undefined, empty = "—"): string {
  if (secs === null || secs === undefined || !Number.isFinite(secs)) return empty;
  const rounded = Math.max(0, Math.round(secs));
  const hours = Math.floor(rounded / 3600);
  const mins = Math.floor((rounded % 3600) / 60);
  const rem = rounded % 60;
  if (hours > 0) return `${hours}h ${String(mins).padStart(2, "0")}m`;
  if (mins > 0) return `${mins}m ${String(rem).padStart(2, "0")}s`;
  return `${rem}s`;
}
