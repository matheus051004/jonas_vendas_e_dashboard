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
