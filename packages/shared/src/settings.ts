import { prisma, type Settings } from "@jonas/db";

const SETTINGS_ID = "default";

// Cache curto em memória: Settings é lido a cada mensagem processada pelo worker,
// não faz sentido bater no Postgres toda vez. Painel invalida ao salvar (invalidateSettingsCache).
let cached: { value: Settings; expiresAt: number } | null = null;
const TTL_MS = 30_000;

export async function getSettings(options?: { bypassCache?: boolean }): Promise<Settings> {
  if (!options?.bypassCache && cached && cached.expiresAt > Date.now()) return cached.value;

  const settings = await prisma.settings.upsert({
    where: { id: SETTINGS_ID },
    update: {},
    create: { id: SETTINGS_ID },
  });

  cached = { value: settings, expiresAt: Date.now() + TTL_MS };
  return settings;
}

export function invalidateSettingsCache() {
  cached = null;
}

export async function updateSettings(data: Partial<Omit<Settings, "id">>): Promise<Settings> {
  const settings = await prisma.settings.update({
    where: { id: SETTINGS_ID },
    data,
  });
  invalidateSettingsCache();
  return settings;
}

export const DEFAULT_TIMEZONE = "America/Sao_Paulo";

export interface TimeZoneOption {
  value: string;
  label: string;
}

export const TIMEZONE_OPTIONS: readonly TimeZoneOption[] = [
  { value: "America/Sao_Paulo", label: "Brasília / São Paulo (UTC-3)" },
  { value: "America/Fortaleza", label: "Fortaleza / Nordeste (UTC-3)" },
  { value: "America/Recife", label: "Recife (UTC-3)" },
  { value: "America/Bahia", label: "Salvador / Bahia (UTC-3)" },
  { value: "America/Belem", label: "Belém (UTC-3)" },
  { value: "America/Manaus", label: "Manaus / Amazonas (UTC-4)" },
  { value: "America/Cuiaba", label: "Cuiabá / Mato Grosso (UTC-4)" },
  { value: "America/Campo_Grande", label: "Campo Grande / MS (UTC-4)" },
  { value: "America/Porto_Velho", label: "Porto Velho / Rondônia (UTC-4)" },
  { value: "America/Boa_Vista", label: "Boa Vista / Roraima (UTC-4)" },
  { value: "America/Rio_Branco", label: "Rio Branco / Acre (UTC-5)" },
  { value: "America/Noronha", label: "Fernando de Noronha (UTC-2)" },
  { value: "UTC", label: "UTC (Tempo Universal Coordenado)" },
  { value: "America/Argentina/Buenos_Aires", label: "Buenos Aires (UTC-3)" },
  { value: "America/New_York", label: "Nova York (UTC-5 / UTC-4)" },
  { value: "Europe/Lisbon", label: "Lisboa (UTC+0 / UTC+1)" },
  { value: "Europe/London", label: "Londres (UTC+0 / UTC+1)" },
] as const;

export function isValidIanaTimeZone(tz: string): boolean {
  const trimmed = tz.trim();
  if (!trimmed || trimmed.length > 64) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: trimmed });
    return true;
  } catch {
    return false;
  }
}

export function normalizeTimeZone(tz?: string | null): string {
  const trimmed = tz?.trim();
  if (trimmed && isValidIanaTimeZone(trimmed)) return trimmed;
  return DEFAULT_TIMEZONE;
}

/**
 * Verifica se a data/hora fornecida está dentro da janela permitida de follow-up,
 * considerando o fuso horário configurado (padrão: America/Sao_Paulo).
 *
 * Formato esperado de startTime e endTime: "HH:mm" (ex: "08:00", "20:00").
 * Se algum horário não for informado ou for inválido, considera dentro da janela (sem restrição).
 */
export function isWithinFollowUpWindow(
  now = new Date(),
  startTime?: string | null,
  endTime?: string | null,
  timeZone?: string | null
): boolean {
  if (!startTime || !endTime) return true;
  const timeRegex = /^([01]\d|2[0-3]):[0-5]\d$/;
  if (!timeRegex.test(startTime) || !timeRegex.test(endTime)) return true;

  const resolvedTz = normalizeTimeZone(timeZone);
  const cur = now.toLocaleTimeString("en-GB", {
    timeZone: resolvedTz,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });

  if (startTime <= endTime) {
    return cur >= startTime && cur <= endTime;
  }
  // Janela que cruza meia-noite (ex.: 22:00 às 06:00)
  return cur >= startTime || cur <= endTime;
}

