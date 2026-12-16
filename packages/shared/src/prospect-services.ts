import * as xlsx from "xlsx";
import { prisma, ProspectStatus, SaleStage, type Prisma, type ProspectLead } from "@jonas/db";
import {
  prospectingQueue,
  createRedisClient,
  redisConnection,
} from "./queue";
import { updateSettings, getSettings, invalidateSettingsCache } from "./settings";
import { sendProspectingTextWebhook } from "./webhooks";
import { addSystemLog } from "./logger";
import { publishMessageChatEvent, saveMessage } from "./messages";
import {
  fetchElevenLabsConversationAudio,
  MAX_ELEVENLABS_CALL_AUDIO_BYTES,
} from "./elevenlabs";
import type { ElevenLabsWebhookEvent, ProspectLeadInput } from "./types";

function normalizeSinglePhoneToken(raw: string): string {
  let clean = raw.replace(/\D/g, "");
  if (!clean) return "";

  // Remove prefixo internacional 00 (ex.: 005561991640073 -> 5561991640073)
  if (clean.startsWith("00") && clean.length >= 12) {
    clean = clean.slice(2);
  }

  // Remove zero à esquerda do DDD brasileiro (ex.: 061991640073 -> 61991640073)
  if (clean.startsWith("0") && (clean.length === 11 || clean.length === 12)) {
    clean = clean.slice(1);
  }

  // Se já tem DDI 55 com 12 (fixo) ou 13 (celular) dígitos
  if (clean.startsWith("55") && (clean.length === 12 || clean.length === 13)) {
    return clean;
  }

  // Se tem DDD (2 dígitos) + 8 ou 9 dígitos (total 10 ou 11) sem zero inicial
  if (!clean.startsWith("0") && (clean.length === 10 || clean.length === 11)) {
    return `55${clean}`;
  }

  // Outros formatos internacionais válidos (E.164: 10 a 15 dígitos, sem zero inicial e sem 55 malformado)
  if (!clean.startsWith("0") && !clean.startsWith("55") && clean.length >= 10 && clean.length <= 15) {
    return clean;
  }

  return "";
}

/**
 * Normaliza um telefone brasileiro para o formato E.164 sem '+' (com DDI 55).
 * Aceita células com múltiplos números separados por '/', ';', ',' ou quebra de linha.
 * Ex: '61991640073' -> '5561991640073'
 * Ex: '061 98438-0780' -> '5561984380780'
 */
export function normalizePhone(raw: unknown): string {
  if (raw === null || raw === undefined) return "";
  const str = String(raw).trim();
  if (!str) return "";

  const candidates = str.split(/[/;,|\n]+/);
  for (const candidate of candidates) {
    const normalized = normalizeSinglePhoneToken(candidate);
    if (normalized) return normalized;
  }

  return "";
}

/**
 * Limpa o prefixo de documento/CNPJ do campo de Razão Social da planilha.
 * Ex: '10.666.669 CARLOS ROBERTO LOPES' -> { document: '10.666.669', name: 'CARLOS ROBERTO LOPES' }
 */
export function cleanNameAndDocument(raw: unknown): { name: string; document: string | null } {
  if (raw === null || raw === undefined) return { name: "", document: null };
  const str = String(raw).trim();
  if (!str) return { name: "", document: null };

  const match = str.match(/^([\d./-]+)\s+(.+)$/);
  if (match && match[1] && match[2]) {
    const doc = match[1].replace(/[^\d./-]/g, "");
    // Valida se parece um pedaço de documento/CNPJ
    if (doc.length >= 6) {
      return { document: doc, name: match[2].trim() };
    }
  }

  return { name: str, document: null };
}

export interface ImportResult {
  total: number;
  imported: number;
  skippedDuplicates: number;
  skippedInvalid: number;
}

interface XlsxColumnMap {
  name: number;
  document: number | null;
  streetType: number | null;
  street: number | null;
  number: number | null;
  complement: number | null;
  neighborhood: number | null;
  city: number | null;
  state: number | null;
  cep: number | null;
  phone: number;
  secondaryPhone: number | null;
  email: number | null;
}

const DEFAULT_XLSX_COLUMNS: XlsxColumnMap = {
  name: 0,
  document: null,
  streetType: 2,
  street: 3,
  number: 4,
  complement: 5,
  neighborhood: 6,
  city: 7,
  state: 8,
  cep: 9,
  phone: 10,
  secondaryPhone: 11,
  email: 12,
};

function normalizeHeaderCell(val: unknown): string {
  return String(val ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function detectXlsxColumns(firstRow: unknown[]): { columns: XlsxColumnMap; startRow: number } {
  // Se a coluna padrão de telefone na linha 0 já contém um número válido, a planilha não tem cabeçalho
  if (normalizePhone(firstRow[DEFAULT_XLSX_COLUMNS.phone])) {
    return { columns: DEFAULT_XLSX_COLUMNS, startRow: 0 };
  }

  const headers = firstRow.map(normalizeHeaderCell);
  const used = new Set<number>();

  const takeCol = (patterns: RegExp[]): number | null => {
    for (let i = 0; i < headers.length; i++) {
      if (used.has(i)) continue;
      const h = headers[i];
      // Cabeçalhos reais são curtos e não carregam CPF/CNPJ/telefones/CEPs numéricos
      if (!h || h.length > 40 || h.replace(/\D/g, "").length >= 4) continue;
      if (patterns.some((p) => p.test(h))) {
        used.add(i);
        return i;
      }
    }
    return null;
  };

  const phoneIdx = takeCol([
    /\b(telefone|celular|whatsapp|fone|phone|tel)\b/,
    /^ddd\s*tel/,
  ]);

  if (phoneIdx === null) {
    return { columns: DEFAULT_XLSX_COLUMNS, startRow: 0 };
  }

  const secondaryPhoneIdx = takeCol([
    /\b(telefone\s*2|celular\s*2|fone\s*2|tel\s*2|secundario|alternativo|telefone|celular|fone)\b/,
  ]);

  const matchedNameIdx = takeCol([/\b(razao\s*social|nome|empresa|cliente|lead|fantasia)\b/]);
  const fallbackNameIdx = !used.has(0) ? 0 : headers.findIndex((_, idx) => !used.has(idx));
  const nameIdx = matchedNameIdx ?? (fallbackNameIdx >= 0 ? fallbackNameIdx : 0);
  used.add(nameIdx);

  const documentIdx = takeCol([/\b(cnpj|cpf|documento|doc)\b/]);
  const streetTypeIdx = takeCol([/\b(tipo\s*logradouro|tipo\s*endereco|tipo)\b/]);
  const streetIdx = takeCol([/\b(logradouro|endereco|rua|avenida)\b/]);
  const numberIdx = takeCol([/\b(numero|num|nro)\b/]);
  const complementIdx = takeCol([/\b(complemento|compl)\b/]);
  const neighborhoodIdx = takeCol([/\b(bairro|setor)\b/]);
  const cityIdx = takeCol([/\b(cidade|municipio|localidade)\b/]);
  const stateIdx = takeCol([/^(uf|estado)$/]);
  const cepIdx = takeCol([/\bcep\b/]);
  const emailIdx = takeCol([/\b(e\s*mail|email|correio)\b/]);

  return {
    columns: {
      name: nameIdx,
      document: documentIdx,
      streetType: streetTypeIdx,
      street: streetIdx,
      number: numberIdx,
      complement: complementIdx,
      neighborhood: neighborhoodIdx,
      city: cityIdx,
      state: stateIdx,
      cep: cepIdx,
      phone: phoneIdx,
      secondaryPhone: secondaryPhoneIdx,
      email: emailIdx,
    },
    startRow: 1,
  };
}

/**
 * Lê uma planilha XLSX em buffer e importa leads para a tabela ProspectLead.
 * Detecta cabeçalhos automaticamente quando presentes ou usa o layout padrão (ceilandia.xlsx).
 * Ignora duplicados (mesmo telefone) já cadastrados ou repetidos na mesma planilha.
 */
export async function importLeadsFromXlsxBuffer(buffer: Buffer): Promise<ImportResult> {
  const workbook = xlsx.read(buffer, { type: "buffer" });
  const sheetName = workbook.SheetNames[0];
  if (!sheetName) {
    throw new Error("A planilha não contém nenhuma aba.");
  }

  const sheet = workbook.Sheets[sheetName];
  if (!sheet) {
    throw new Error("Aba da planilha vazia.");
  }

  // Converte a planilha em matriz de linhas (array de arrays)
  const rows: unknown[][] = xlsx.utils.sheet_to_json(sheet, {
    header: 1,
    defval: "",
    blankrows: false,
  });

  if (rows.length === 0) {
    return { total: 0, imported: 0, skippedDuplicates: 0, skippedInvalid: 0 };
  }

  const { columns, startRow } = detectXlsxColumns(rows[0] ?? []);
  const cell = (row: unknown[], idx: number | null) =>
    idx !== null && idx >= 0 && idx < row.length ? row[idx] : "";

  const seenInSheet = new Set<string>();
  const toInsert: Array<{
    name: string;
    phone: string;
    secondaryPhone: string | null;
    email: string | null;
    rawDocument: string | null;
    street: string | null;
    number: string | null;
    complement: string | null;
    neighborhood: string | null;
    city: string | null;
    state: string | null;
    cep: string | null;
    status: ProspectStatus;
  }> = [];

  let skippedDuplicates = 0;
  let skippedInvalid = 0;
  let totalProcessed = 0;

  for (let rowIndex = startRow; rowIndex < rows.length; rowIndex++) {
    const row = rows[rowIndex];
    if (!Array.isArray(row) || row.length === 0) continue;

    const rawPhone = cell(row, columns.phone);
    const phone = normalizePhone(rawPhone);

    // Se for cabeçalho sem detecção (linha 0) ou inválido/vazio
    if (!phone) {
      if (rowIndex === 0) continue;
      skippedInvalid++;
      continue;
    }

    totalProcessed++;

    if (seenInSheet.has(phone)) {
      skippedDuplicates++;
      continue;
    }

    seenInSheet.add(phone);

    const rawNameCell = cell(row, columns.name);
    const { name: parsedName, document: parsedDoc } = cleanNameAndDocument(rawNameCell);
    const explicitDoc = String(cell(row, columns.document) || "").trim() || null;
    const finalName = parsedName || `Lead ${phone}`;

    const tipoLogradouro = String(cell(row, columns.streetType) || "").trim();
    const logradouro = String(cell(row, columns.street) || "").trim();
    const street = [tipoLogradouro, logradouro].filter(Boolean).join(" ") || null;

    const number = String(cell(row, columns.number) || "").trim() || null;
    const complement = String(cell(row, columns.complement) || "").trim() || null;
    const neighborhood = String(cell(row, columns.neighborhood) || "").trim() || null;
    const city = String(cell(row, columns.city) || "").trim() || null;
    const state = String(cell(row, columns.state) || "").trim() || null;
    const cep = String(cell(row, columns.cep) || "").trim() || null;

    const rawPhone2 = cell(row, columns.secondaryPhone);
    const secondaryPhone = rawPhone2 ? normalizePhone(rawPhone2) || null : null;

    const emailRaw = String(cell(row, columns.email) || "").trim();
    const email = emailRaw && emailRaw.includes("@") ? emailRaw : null;

    toInsert.push({
      name: finalName,
      phone,
      secondaryPhone,
      email,
      rawDocument: explicitDoc ?? parsedDoc,
      street,
      number,
      complement,
      neighborhood,
      city,
      state,
      cep,
      status: ProspectStatus.PENDENTE,
    });
  }

  // Inserção em lotes de 1.000 para performance
  const CHUNK_SIZE = 1000;
  let importedCount = 0;
  for (let i = 0; i < toInsert.length; i += CHUNK_SIZE) {
    const chunk = toInsert.slice(i, i + CHUNK_SIZE);
    const result = await prisma.prospectLead.createMany({
      data: chunk,
      skipDuplicates: true,
    });
    importedCount += result.count;
  }

  skippedDuplicates += (toInsert.length - importedCount);

  return {
    total: totalProcessed,
    imported: importedCount,
    skippedDuplicates,
    skippedInvalid,
  };
}

export type ProspectLeadsSortBy = "createdAt" | "calledAt" | "duration";

export interface ListProspectLeadsParams {
  page?: number;
  pageSize?: number;
  search?: string;
  status?: ProspectStatus;
  onlyWithAudio?: boolean;
  sortBy?: ProspectLeadsSortBy;
  sortDir?: "asc" | "desc";
}

export async function listProspectLeads(params: ListProspectLeadsParams = {}) {
  const page = Math.max(1, params.page ?? 1);
  const pageSize = Math.min(200, Math.max(1, params.pageSize ?? 25));
  const skip = (page - 1) * pageSize;

  const where: Prisma.ProspectLeadWhereInput = {};

  if (params.status) {
    where.status = params.status;
  }

  if (params.onlyWithAudio) {
    where.callAudioMessageId = { not: null };
  }

  if (params.search && params.search.trim()) {
    const s = params.search.trim();
    where.OR = [
      { name: { contains: s, mode: "insensitive" } },
      { phone: { contains: s } },
      { email: { contains: s, mode: "insensitive" } },
      { neighborhood: { contains: s, mode: "insensitive" } },
      { rawDocument: { contains: s } },
    ];
  }

  const sortDir: "asc" | "desc" = params.sortDir === "asc" ? "asc" : "desc";
  const orderBy: Prisma.ProspectLeadOrderByWithRelationInput[] =
    params.sortBy === "duration"
      ? [
          { callDurationSecs: { sort: sortDir, nulls: "last" } },
          { calledAt: { sort: "desc", nulls: "last" } },
          { createdAt: "desc" },
        ]
      : params.sortBy === "calledAt"
        ? [{ calledAt: { sort: sortDir, nulls: "last" } }, { createdAt: "desc" }]
        : [{ createdAt: sortDir }];

  const [leads, total] = await Promise.all([
    prisma.prospectLead.findMany({
      where,
      orderBy,
      skip,
      take: pageSize,
      include: {
        client: {
          select: {
            id: true,
            stage: true,
            currentProvider: true,
            currentPrice: true,
          },
        },
      },
    }),
    prisma.prospectLead.count({ where }),
  ]);

  return {
    leads,
    total,
    page,
    pageSize,
    totalPages: Math.ceil(total / pageSize),
  };
}

export const DEFAULT_PROSPECTING_CONCURRENCY = 1;
export const MIN_PROSPECTING_CONCURRENCY = 1;
export const MAX_PROSPECTING_CONCURRENCY = 50;
export const PROSPECTING_CONFIG_CHANNEL = "prospect:config-updated";

export function normalizeProspectingConcurrency(value: unknown): number {
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num)) return DEFAULT_PROSPECTING_CONCURRENCY;
  return Math.min(
    MAX_PROSPECTING_CONCURRENCY,
    Math.max(MIN_PROSPECTING_CONCURRENCY, Math.trunc(num))
  );
}

export async function publishProspectingConcurrencyUpdate(concurrency: number): Promise<void> {
  const normalized = normalizeProspectingConcurrency(concurrency);
  try {
    await redisConnection.publish(
      PROSPECTING_CONFIG_CHANNEL,
      JSON.stringify({ concurrency: normalized })
    );
  } catch (err) {
    console.error("[prospecting] Falha ao publicar atualização de concorrência:", err);
  }
}

export async function getProspectMetrics() {
  const [
    total,
    pending,
    calling,
    answered,
    notAnswered,
    textSent,
    error,
    settings,
  ] = await Promise.all([
    prisma.prospectLead.count(),
    prisma.prospectLead.count({ where: { status: ProspectStatus.PENDENTE } }),
    prisma.prospectLead.count({ where: { status: ProspectStatus.EM_CHAMADA } }),
    prisma.prospectLead.count({ where: { status: ProspectStatus.ATENDEU } }),
    prisma.prospectLead.count({ where: { status: ProspectStatus.NAO_ATENDEU } }),
    prisma.prospectLead.count({ where: { status: ProspectStatus.TEXTO_ENVIADO } }),
    prisma.prospectLead.count({ where: { status: ProspectStatus.ERRO } }),
    getSettings({ bypassCache: true }),
  ]);

  return {
    total,
    pending,
    calling,
    answered,
    notAnswered,
    textSent,
    error,
    isProspectingActive: settings.isProspectingActive,
    prospectingConcurrency: normalizeProspectingConcurrency(settings.prospectingConcurrency),
  };
}

export async function createProspectLead(data: ProspectLeadInput) {
  const phone = normalizePhone(data.phone);
  if (!phone) {
    throw new Error("Telefone inválido. Informe DDD + número (ex.: 61991640073).");
  }

  const existing = await prisma.prospectLead.findUnique({ where: { phone } });
  if (existing) {
    throw new Error("Já existe um lead cadastrado com este telefone.");
  }

  return prisma.prospectLead.create({
    data: {
      name: data.name.trim(),
      phone,
      secondaryPhone: data.secondaryPhone ? normalizePhone(data.secondaryPhone) || null : null,
      email: data.email?.trim() || null,
      rawDocument: data.rawDocument?.trim() || null,
      street: data.street?.trim() || null,
      number: data.number?.trim() || null,
      complement: data.complement?.trim() || null,
      neighborhood: data.neighborhood?.trim() || null,
      city: data.city?.trim() || null,
      state: data.state?.trim() || null,
      cep: data.cep?.trim() || null,
      notes: data.notes?.trim() || null,
      status: ProspectStatus.PENDENTE,
    },
  });
}

export async function updateProspectLead(
  id: string,
  data: Partial<ProspectLeadInput & { status: ProspectStatus; notes: string | null }>
) {
  const updateData: Record<string, unknown> = {};

  if (data.name !== undefined) updateData.name = data.name.trim();
  if (data.phone !== undefined) {
    const p = normalizePhone(data.phone);
    if (!p) throw new Error("Telefone inválido. Informe DDD + número (ex.: 61991640073).");
    const duplicate = await prisma.prospectLead.findFirst({
      where: { phone: p, id: { not: id } },
      select: { id: true },
    });
    if (duplicate) {
      throw new Error("Já existe outro lead cadastrado com este telefone.");
    }
    updateData.phone = p;
  }
  if (data.secondaryPhone !== undefined) {
    updateData.secondaryPhone = data.secondaryPhone ? normalizePhone(data.secondaryPhone) || null : null;
  }
  if (data.email !== undefined) updateData.email = data.email?.trim() || null;
  if (data.rawDocument !== undefined) updateData.rawDocument = data.rawDocument?.trim() || null;
  if (data.street !== undefined) updateData.street = data.street?.trim() || null;
  if (data.number !== undefined) updateData.number = data.number?.trim() || null;
  if (data.complement !== undefined) updateData.complement = data.complement?.trim() || null;
  if (data.neighborhood !== undefined) updateData.neighborhood = data.neighborhood?.trim() || null;
  if (data.city !== undefined) updateData.city = data.city?.trim() || null;
  if (data.state !== undefined) updateData.state = data.state?.trim() || null;
  if (data.cep !== undefined) updateData.cep = data.cep?.trim() || null;
  if (data.notes !== undefined) updateData.notes = data.notes?.trim() || null;
  if (data.status !== undefined) updateData.status = data.status;

  return prisma.prospectLead.update({
    where: { id },
    data: updateData,
  });
}

function prospectJobId(leadId: string): string {
  return `prospect-${leadId}`;
}

async function removeQueuedProspectJobs(ids: string[]) {
  await Promise.all(
    ids.map(async (id) => {
      try {
        const job = await prospectingQueue.getJob(prospectJobId(id));
        if (job) {
          const state = await job.getState();
          if (state === "waiting" || state === "delayed" || state === "prioritized") {
            await job.remove();
          }
        }
      } catch {
        // Ignora caso o job já esteja ativo ou removido
      }
    })
  );
}

export async function deleteProspectLead(id: string) {
  await removeQueuedProspectJobs([id]);
  return prisma.prospectLead.delete({ where: { id } });
}

export async function deleteManyProspectLeads(ids: string[]) {
  if (!ids || ids.length === 0) return { count: 0 };
  await removeQueuedProspectJobs(ids);
  return prisma.prospectLead.deleteMany({
    where: { id: { in: ids } },
  });
}

/**
 * Inicia a campanha de prospecção.
 * Se leadIds forem fornecidos, enfileira apenas os elegíveis dessa seleção; caso contrário, enfileira todos com status PENDENTE.
 * Usa jobId determinístico (`prospect-<leadId>`) para evitar duplicações na fila.
 */
export async function startProspecting(
  leadIds?: string[]
): Promise<{ queuedCount: number; alreadyQueuedCount: number }> {
  const isSpecificSelection = !!(leadIds && leadIds.length > 0);
  const where: Record<string, unknown> = isSpecificSelection
    ? {
        id: { in: leadIds },
        status: {
          notIn: [ProspectStatus.ATENDEU, ProspectStatus.TEXTO_ENVIADO, ProspectStatus.EM_CHAMADA],
        },
      }
    : { status: ProspectStatus.PENDENTE };

  const leads = await prisma.prospectLead.findMany({
    where,
    select: { id: true },
    orderBy: { createdAt: "asc" },
  });

  const existingJobs = await prospectingQueue.getJobs(["waiting", "paused", "active", "delayed"]);
  const existingJobIds = new Set(existingJobs.map((j) => j.id).filter((id): id is string => Boolean(id)));

  const newLeads = leads.filter((lead) => !existingJobIds.has(prospectJobId(lead.id)));
  const alreadyQueuedCount = leads.length - newLeads.length;

  if (newLeads.length === 0 && alreadyQueuedCount === 0) {
    return { queuedCount: 0, alreadyQueuedCount: 0 };
  }

  // Publica concorrência atual e pausa brevemente a fila enquanto enfileira e ativa a flag,
  // evitando tanto o worker pegar job com isProspectingActive=false quanto corrida com deactivateProspectingIfIdle.
  const currentSettings = await getSettings({ bypassCache: true });
  const concurrency = normalizeProspectingConcurrency(currentSettings.prospectingConcurrency);
  await publishProspectingConcurrencyUpdate(concurrency);
  await prospectingQueue.pause();

  if (newLeads.length > 0) {
    await prospectingQueue.addBulk(
      newLeads.map((lead) => ({
        name: "call",
        data: { leadId: lead.id },
        opts: {
          jobId: prospectJobId(lead.id),
          removeOnComplete: true,
          removeOnFail: true,
        },
      }))
    );
  }

  await updateSettings({ isProspectingActive: true });
  await prospectingQueue.resume();

  await addSystemLog({
    level: "info",
    source: "prospecting",
    message: `Prospecção iniciada (${concurrency} em paralelo). ${newLeads.length} lead(s) enfileirado(s)${
      alreadyQueuedCount > 0 ? ` (${alreadyQueuedCount} já na fila)` : ""
    }.`,
    details: {
      count: newLeads.length,
      alreadyQueuedCount,
      specificSelection: isSpecificSelection,
      concurrency,
    },
  });

  return { queuedCount: newLeads.length, alreadyQueuedCount };
}

/**
 * Pausa a campanha de prospecção, pausa a fila BullMQ e limpa jobs aguardando (sem interromper chamada em andamento).
 */
export async function pauseProspecting(
  reason?: string,
  options?: { onlyIfActive?: boolean }
): Promise<void> {
  if (options?.onlyIfActive) {
    const res = await prisma.settings.updateMany({
      where: { id: "default", isProspectingActive: true },
      data: { isProspectingActive: false },
    });
    invalidateSettingsCache();
    if (res.count === 0) {
      return;
    }
  } else {
    await updateSettings({ isProspectingActive: false });
  }

  await prospectingQueue.pause();
  await prospectingQueue.drain(true);

  await addSystemLog({
    level: "info",
    source: "prospecting",
    message: reason || "Prospecção pausada pelo operador.",
  });
}

/**
 * Desativa automaticamente `isProspectingActive` quando não restam jobs ativos ou aguardando na fila.
 */
export async function deactivateProspectingIfIdle(): Promise<boolean> {
  const counts = await prospectingQueue.getJobCounts("active", "waiting", "paused", "delayed");
  const remaining =
    (counts.active ?? 0) +
    (counts.waiting ?? 0) +
    (counts.paused ?? 0) +
    (counts.delayed ?? 0);
  if (remaining > 0) return false;

  const settings = await getSettings({ bypassCache: true });
  if (!settings.isProspectingActive) return false;

  const res = await prisma.settings.updateMany({
    where: { id: "default", isProspectingActive: true },
    data: { isProspectingActive: false },
  });
  invalidateSettingsCache();
  if (res.count === 0) return false;

  await addSystemLog({
    level: "info",
    source: "prospecting",
    message: "Campanha de prospecção concluída automaticamente (fila vazia).",
  });
  return true;
}

export interface CallResultMessage {
  answered: boolean;
  reason?: string;
  conversationId?: string | null;
  durationSecs?: number | null;
}

export interface WaitForCallResultOutput {
  answered: boolean;
  timeout: boolean;
  reason?: string;
  conversationId?: string;
  durationSecs?: number | null;
}

function callResultChannel(leadId: string): string {
  return `prospect:call-result:${leadId}`;
}

/**
 * Publica o resultado da ligação de voz no Redis Pub/Sub para destravar o worker.
 */
export async function publishCallResult(
  leadId: string,
  result: CallResultMessage
): Promise<number> {
  const payload = JSON.stringify(result);
  return redisConnection.publish(callResultChannel(leadId), payload);
}

export interface CallResultWaiter {
  promise: Promise<WaitForCallResultOutput>;
  cancel: () => void;
}

/**
 * Inscreve-se no canal Redis Pub/Sub antes de disparar a chamada e retorna um handle com `promise` e `cancel()`.
 * Aguardar a inscrição elimina race conditions com falhas SIP imediatas; `cancel()` evita leak em caso de erro.
 */
export async function prepareCallResultWaiter(
  leadId: string,
  timeoutMs = 15 * 60 * 1000
): Promise<CallResultWaiter> {
  const channel = callResultChannel(leadId);
  const subClient = createRedisClient();
  subClient.on("error", (err) => console.error("[waitForCallResult] Redis sub error:", err));

  let settled = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let resolvePromise!: (val: WaitForCallResultOutput) => void;

  const promise = new Promise<WaitForCallResultOutput>((resolve) => {
    resolvePromise = resolve;
  });

  const onMessage = (_chan: string, message: string) => {
    try {
      const data = JSON.parse(message) as Partial<CallResultMessage> | null;
      if (data && typeof data.answered === "boolean" && !settled) {
        settled = true;
        cleanup();
        resolvePromise({
          answered: data.answered,
          timeout: false,
          reason: typeof data.reason === "string" ? data.reason : undefined,
          conversationId:
            typeof data.conversationId === "string" ? data.conversationId : undefined,
          durationSecs:
            typeof data.durationSecs === "number" && Number.isFinite(data.durationSecs)
              ? Math.max(0, Math.round(data.durationSecs))
              : undefined,
        });
      }
    } catch (err) {
      console.error("[waitForCallResult] Erro ao parsear mensagem do pubsub:", err);
    }
  };

  const cleanup = () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    subClient.removeListener("message", onMessage);
    subClient.unsubscribe(channel).catch(() => {});
    subClient.quit().catch(() => {
      subClient.disconnect();
    });
  };

  const cancel = () => {
    if (settled) return;
    settled = true;
    cleanup();
    resolvePromise({ answered: false, timeout: false });
  };

  subClient.on("message", onMessage);

  try {
    await subClient.subscribe(channel);
  } catch (err) {
    console.error("[waitForCallResult] Falha ao se inscrever no canal:", err);
    settled = true;
    cleanup();
    throw err;
  }

  if (!settled) {
    timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      resolvePromise({ answered: false, timeout: true });
    }, timeoutMs);
  }

  return { promise, cancel };
}

/**
 * Garante a criação do Cliente na tabela Client antes de disparar o contato,
 * preservando nome/metadados de clientes já existentes no CRM.
 */
export async function ensureClientForProspect(lead: ProspectLead) {
  let client = await prisma.client.upsert({
    where: { phone: lead.phone },
    update: {},
    create: {
      phone: lead.phone,
      name: lead.name,
      stage: SaleStage.NOVO_LEAD,
      metadata: {
        rawDocument: lead.rawDocument,
        street: lead.street,
        number: lead.number,
        complement: lead.complement,
        neighborhood: lead.neighborhood,
        city: lead.city,
        state: lead.state,
        cep: lead.cep,
        email: lead.email,
        source: "prospeccao_planilha",
      },
    },
  });

  if (!client.name?.trim() && lead.name.trim()) {
    client = await prisma.client.update({
      where: { id: client.id },
      data: { name: lead.name.trim() },
    });
  }

  if (lead.clientId !== client.id) {
    await prisma.prospectLead.update({
      where: { id: lead.id },
      data: { clientId: client.id },
    });
  }

  return client;
}

/**
 * Marca o lead como NAO_ATENDEU (somente se ainda estiver EM_CHAMADA) e dispara o fallback de texto (se configurado).
 */
export async function finalizeUnansweredProspect(
  lead: ProspectLead,
  clientId: string,
  reason: string,
  conversationId?: string | null,
  durationSecs?: number | null
): Promise<boolean> {
  const claimed = await prisma.prospectLead.updateMany({
    where: { id: lead.id, status: ProspectStatus.EM_CHAMADA },
    data: {
      status: ProspectStatus.NAO_ATENDEU,
      notes: reason,
      ...(conversationId ? { elevenLabsConversationId: conversationId } : {}),
      ...(typeof durationSecs === "number" && Number.isFinite(durationSecs) && durationSecs >= 0
        ? { callDurationSecs: Math.round(durationSecs) }
        : {}),
    },
  });

  if (claimed.count === 0) {
    return false;
  }

  await addSystemLog({
    level: "warn",
    source: "prospecting",
    message: `Lead ${lead.phone} (${lead.name}) NÃO atendeu (${reason}).`,
    phone: lead.phone,
  });

  try {
    const sent = await sendProspectingTextWebhook({
      leadId: lead.id,
      clientId,
      phone: lead.phone,
      name: lead.name,
      action: "TEXT",
      metadata: {
        reason,
        secondaryPhone: lead.secondaryPhone,
        email: lead.email,
        rawDocument: lead.rawDocument,
        street: lead.street,
        number: lead.number,
        complement: lead.complement,
        neighborhood: lead.neighborhood,
        city: lead.city,
        state: lead.state,
        cep: lead.cep,
      },
    });

    if (sent) {
      await prisma.prospectLead.update({
        where: { id: lead.id },
        data: {
          status: ProspectStatus.TEXTO_ENVIADO,
          lastAction: "TEXT",
          textSentAt: new Date(),
        },
      });
    }
  } catch (textErr) {
    console.error(`[prospecting] Falha ao disparar webhook de TEXT para ${lead.phone}:`, textErr);
    await addSystemLog({
      level: "error",
      source: "prospecting",
      message: `Falha ao disparar webhook de TEXT para ${lead.phone}: ${
        textErr instanceof Error ? textErr.message : String(textErr)
      }`,
      phone: lead.phone,
    });
  }

  return true;
}

function extractDynamicVariables(event: ElevenLabsWebhookEvent): Record<string, unknown> {
  if (event.type === "post_call_audio") {
    return {};
  }
  const fromInit = event.data.conversation_initiation_client_data?.dynamic_variables;
  const fromTop = event.data.dynamic_variables;
  return { ...(fromTop ?? {}), ...(fromInit ?? {}) };
}

export interface SaveProspectCallAudioResult {
  saved: boolean;
  duplicate?: boolean;
  messageId: string | null;
}

function formatCallRecordingLabel(durationSecs?: number | null): string {
  if (typeof durationSecs === "number" && Number.isFinite(durationSecs) && durationSecs > 0) {
    const mins = Math.floor(durationSecs / 60);
    const secs = Math.round(durationSecs % 60);
    const formatted = mins > 0 ? `${mins}m${String(secs).padStart(2, "0")}s` : `${secs}s`;
    return `Gravação da ligação de prospecção (${formatted})`;
  }
  return "Gravação da ligação de prospecção";
}

/**
 * Salva a gravação da chamada de prospecção no banco (Message.audioData) e vincula ao ProspectLead.
 * Garante idempotência (sem duplicar mensagens) mesmo sob corridas entre webhook e fallback REST.
 */
export async function saveProspectCallAudio(
  leadId: string,
  audioData: Buffer | Uint8Array,
  options?: {
    mimeType?: string;
    conversationId?: string | null;
    durationSecs?: number | null;
  }
): Promise<SaveProspectCallAudioResult> {
  if (!audioData || audioData.byteLength === 0) {
    throw new Error("Áudio da ligação vazio.");
  }
  if (audioData.byteLength > MAX_ELEVENLABS_CALL_AUDIO_BYTES) {
    throw new Error("A gravação excede o tamanho máximo suportado (25 MB).");
  }

  const lead = await prisma.prospectLead.findUnique({ where: { id: leadId } });
  if (!lead) {
    return { saved: false, messageId: null };
  }

  if (lead.callAudioMessageId) {
    return { saved: false, duplicate: true, messageId: lead.callAudioMessageId };
  }

  const clientId = lead.clientId ?? (await ensureClientForProspect(lead)).id;
  const mimeType = options?.mimeType?.trim() || "audio/mpeg";
  const label = formatCallRecordingLabel(options?.durationSecs ?? lead.callDurationSecs);

  const message = await saveMessage(
    clientId,
    "system",
    label,
    "audio",
    {
      data: audioData,
      mimeType,
    },
    undefined,
    { publishEvent: false }
  );

  const conversationGuard = options?.conversationId
    ? {
        OR: [
          { elevenLabsConversationId: options.conversationId },
          { elevenLabsConversationId: null },
        ],
      }
    : {};

  // Vincula atomicamente apenas se ainda não houver gravação associada a esta chamada (e sem sobrescrever redial)
  const linked = await prisma.prospectLead.updateMany({
    where: {
      id: lead.id,
      callAudioMessageId: null,
      ...conversationGuard,
    },
    data: {
      callAudioMessageId: message.id,
      ...(options?.conversationId && !lead.elevenLabsConversationId
        ? { elevenLabsConversationId: options.conversationId }
        : {}),
    },
  });

  if (linked.count === 0) {
    // Outro processo gravou a mesma ligação concorrentemente ou o lead foi rediscado; remove a duplicata
    await prisma.message.delete({ where: { id: message.id } }).catch(() => {});
    const current = await prisma.prospectLead.findUnique({
      where: { id: lead.id },
      select: { callAudioMessageId: true },
    });
    return {
      saved: false,
      duplicate: true,
      messageId: current?.callAudioMessageId ?? null,
    };
  }

  await publishMessageChatEvent(clientId, message, true);

  await addSystemLog({
    level: "info",
    source: "prospecting",
    message: `Gravação da ligação salva para ${lead.phone} (${lead.name}, ${Math.round(audioData.byteLength / 1024)} KB).`,
    phone: lead.phone,
    details: {
      leadId: lead.id,
      messageId: message.id,
      conversationId: options?.conversationId ?? lead.elevenLabsConversationId,
      sizeBytes: audioData.byteLength,
    },
  });

  return { saved: true, messageId: message.id };
}

/**
 * Baixa a gravação da ligação na API REST da ElevenLabs e salva no banco, caso ainda não esteja salva.
 */
export async function syncProspectCallAudioFromElevenLabs(
  leadId: string
): Promise<SaveProspectCallAudioResult> {
  const lead = await prisma.prospectLead.findUnique({ where: { id: leadId } });
  if (!lead) {
    throw new Error("Lead não encontrado.");
  }
  if (lead.callAudioMessageId) {
    return { saved: false, duplicate: true, messageId: lead.callAudioMessageId };
  }
  const conversationId = lead.elevenLabsConversationId?.trim();
  if (!conversationId) {
    throw new Error("Este lead não possui Conversation ID da ElevenLabs registrado.");
  }

  const audio = await fetchElevenLabsConversationAudio(conversationId);
  return saveProspectCallAudio(lead.id, audio.data, {
    mimeType: audio.mimeType,
    conversationId,
    durationSecs: lead.callDurationSecs,
  });
}

async function resolveProspectLeadForWebhook(
  event: ElevenLabsWebhookEvent,
  dynamicVars: Record<string, unknown>
): Promise<ProspectLead | null> {
  const conversationId = event.data.conversation_id;
  if (conversationId) {
    const byConversation = await prisma.prospectLead.findFirst({
      where: { elevenLabsConversationId: conversationId },
    });
    if (byConversation) return byConversation;
  }

  const leadIdVar = dynamicVars.lead_id;
  if (typeof leadIdVar === "string" && leadIdVar.trim()) {
    const byId = await prisma.prospectLead.findUnique({ where: { id: leadIdVar.trim() } });
    if (byId) return byId;
  }

  const rawPhoneCandidates: unknown[] = [
    dynamicVars.phone,
    event.type === "call_initiation_failure" ? event.data.destination_phone_number : undefined,
    event.type === "post_call_transcription"
      ? event.data.metadata?.phone_call?.external_number
      : undefined,
  ];

  for (const candidate of rawPhoneCandidates) {
    const normalized = normalizePhone(candidate);
    if (!normalized) continue;
    const byPhone = await prisma.prospectLead.findUnique({ where: { phone: normalized } });
    if (byPhone) return byPhone;
  }

  return null;
}

export interface ElevenLabsWebhookProcessResult {
  handled: boolean;
  duplicate?: boolean;
  leadId?: string;
  status?: ProspectStatus;
  reason?: string;
}

async function handleUnansweredWebhookEvent(
  lead: ProspectLead,
  reason: string,
  conversationId: string | null,
  durationSecs?: number | null
): Promise<ElevenLabsWebhookProcessResult> {
  const subscribers = await publishCallResult(lead.id, {
    answered: false,
    reason,
    conversationId,
    durationSecs: durationSecs ?? null,
  });

  if (subscribers === 0 && lead.status === ProspectStatus.EM_CHAMADA) {
    const client = await ensureClientForProspect(lead);
    await finalizeUnansweredProspect(lead, client.id, reason, conversationId, durationSecs);
  }

  return {
    handled: true,
    leadId: lead.id,
    status: ProspectStatus.NAO_ATENDEU,
    reason,
  };
}

/**
 * Processa eventos recebidos no Post-Call Webhook da ElevenLabs (`post_call_transcription` e `call_initiation_failure`).
 */
export async function processElevenLabsWebhookEvent(
  event: ElevenLabsWebhookEvent
): Promise<ElevenLabsWebhookProcessResult> {
  const dynamicVars = extractDynamicVariables(event);
  const lead = await resolveProspectLeadForWebhook(event, dynamicVars);

  if (!lead) {
    await addSystemLog({
      level: "warn",
      source: "elevenlabs-webhook",
      message: `Webhook ${event.type} recebido sem lead correspondente (conversation_id=${event.data.conversation_id ?? "n/a"}).`,
      details: { type: event.type, conversationId: event.data.conversation_id ?? null },
    });
    return { handled: false, reason: "lead_not_found" };
  }

  const conversationId = event.data.conversation_id ?? null;

  if (event.type === "post_call_audio") {
    const rawBase64 = event.data.full_audio.trim();
    const maxBase64Chars = Math.ceil((MAX_ELEVENLABS_CALL_AUDIO_BYTES * 4) / 3) + 4;
    if (rawBase64.length > maxBase64Chars) {
      await addSystemLog({
        level: "warn",
        source: "elevenlabs-webhook",
        message: `Áudio post_call_audio ignorado por exceder 25 MB (lead=${lead.phone}, base64Length=${rawBase64.length}).`,
        phone: lead.phone,
        details: { conversationId, base64Length: rawBase64.length },
      });
      return {
        handled: false,
        leadId: lead.id,
        status: lead.status,
        reason: "audio_too_large",
      };
    }

    const audioBuffer = Buffer.from(rawBase64, "base64");
    if (audioBuffer.byteLength === 0) {
      return {
        handled: false,
        leadId: lead.id,
        status: lead.status,
        reason: "empty_audio",
      };
    }
    if (audioBuffer.byteLength > MAX_ELEVENLABS_CALL_AUDIO_BYTES) {
      await addSystemLog({
        level: "warn",
        source: "elevenlabs-webhook",
        message: `Áudio post_call_audio ignorado por exceder 25 MB (lead=${lead.phone}, size=${audioBuffer.byteLength}).`,
        phone: lead.phone,
        details: { conversationId, sizeBytes: audioBuffer.byteLength },
      });
      return {
        handled: false,
        leadId: lead.id,
        status: lead.status,
        reason: "audio_too_large",
      };
    }

    const saved = await saveProspectCallAudio(lead.id, audioBuffer, {
      mimeType: "audio/mpeg",
      conversationId,
      durationSecs: lead.callDurationSecs,
    });

    return {
      handled: true,
      duplicate: saved.duplicate,
      leadId: lead.id,
      status: lead.status,
    };
  }

  // Idempotência: ignora retries quando o lead não está mais EM_CHAMADA (inclusive call_initiation_failure sem conversationId)
  if (lead.status !== ProspectStatus.EM_CHAMADA) {
    return { handled: true, duplicate: true, leadId: lead.id, status: lead.status };
  }

  if (event.type === "call_initiation_failure") {
    const reason =
      event.data.error_reason?.trim() ||
      event.data.failure_reason?.trim() ||
      event.data.error?.trim() ||
      "Falha ao iniciar chamada SIP";

    return handleUnansweredWebhookEvent(lead, reason, conversationId);
  }

  // post_call_transcription
  const validTurns = event.data.transcript
    .map((turn) => ({
      role: turn.role,
      text: (turn.message ?? "").trim(),
      timeInCallSecs: typeof turn.time_in_call_secs === "number" ? turn.time_in_call_secs : null,
    }))
    .filter((turn) => turn.text.length > 0);

  const userTurns = validTurns.filter((turn) => turn.role === "user");

  const durationSecs =
    typeof event.data.metadata?.call_duration_secs === "number"
      ? Math.round(event.data.metadata.call_duration_secs)
      : null;

  const summary = event.data.analysis?.transcript_summary?.trim() || null;
  const terminationReason = event.data.metadata?.termination_reason?.trim() || "";
  const isVoicemail = /voicemail|caixa\s*postal|answering.?machine/i.test(terminationReason);

  // Só considera atendido quando não falhou, não caiu em caixa postal e houve ao menos 1 fala do lead
  const answered = event.data.status !== "failed" && !isVoicemail && userTurns.length > 0;

  if (!answered) {
    const reason = isVoicemail
      ? "Caixa postal detectada"
      : event.data.status === "failed"
        ? terminationReason || "Chamada encerrada com falha"
        : terminationReason
          ? `Sem resposta do lead (${terminationReason})`
          : "Lead não falou na chamada (desligou ou sem resposta)";

    return handleUnansweredWebhookEvent(lead, reason, conversationId, durationSecs);
  }

  // Reivindica atomicamente o lead antes de gravar mensagens para evitar duplicação em retries concorrentes
  const claimed = await prisma.prospectLead.updateMany({
    where: { id: lead.id, status: ProspectStatus.EM_CHAMADA },
    data: {
      status: ProspectStatus.ATENDEU,
      elevenLabsConversationId: conversationId,
      callDurationSecs: durationSecs,
      callSummary: summary,
      notes: summary ?? "Lead atendeu a chamada de voz (ElevenLabs).",
    },
  });

  if (claimed.count === 0) {
    return {
      handled: true,
      duplicate: true,
      leadId: lead.id,
      status: lead.status,
    };
  }

  const clientId = lead.clientId ?? (await ensureClientForProspect(lead)).id;

  const nowMs = Date.now();
  const baseMs =
    durationSecs != null && durationSecs > 0
      ? nowMs - durationSecs * 1000
      : nowMs - validTurns.length * 1000;
  let lastMs = baseMs - 1;

  for (let i = 0; i < validTurns.length; i++) {
    const turn = validTurns[i]!;
    const role = turn.role === "user" ? "user" : "assistant";
    const candidateMs =
      turn.timeInCallSecs !== null
        ? baseMs + Math.round(turn.timeInCallSecs * 1000)
        : baseMs + i * 1000;
    const timestampMs = Math.max(lastMs + 1, candidateMs);
    lastMs = timestampMs;
    await saveMessage(clientId, role, turn.text, "text", undefined, new Date(timestampMs));
  }

  await addSystemLog({
    level: "info",
    source: "prospecting",
    message: `Lead ${lead.phone} (${lead.name}) ATENDEU a chamada ElevenLabs (${durationSecs ?? 0}s, ${validTurns.length} turnos salvos).`,
    phone: lead.phone,
    details: { conversationId, durationSecs },
  });

  await publishCallResult(lead.id, {
    answered: true,
    conversationId,
  });

  return {
    handled: true,
    leadId: lead.id,
    status: ProspectStatus.ATENDEU,
  };
}
