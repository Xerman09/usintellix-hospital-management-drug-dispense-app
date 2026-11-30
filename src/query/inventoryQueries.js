import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { InventoryService, StockCountService, TransferService } from '../api/inventory';
import { unwrap } from './queryClient';

/**
 * Server state for the shelf-side inventory screens (Phase 13).
 *
 * Nothing here polls. Stock work is something a pharmacist does, not something
 * they watch, and a count sheet that refetched under their thumb would move the
 * line they were typing into. Lists refetch when opened and after every write.
 *
 * Writes are never retried (queryClient's mutation default). Receiving the same
 * delivery twice doubles the stock on the shelf; the pharmacist retries on
 * purpose, after seeing why it failed.
 */

const OPTIONS_STALE = 10 * 60 * 1000;

export function useInventoryOptions() {
  return useQuery({
    queryKey: ['inventory', 'options'],
    queryFn: () => unwrap(InventoryService.options()),
    staleTime: OPTIONS_STALE,
  });
}

export function useQuarantine(filters) {
  return useQuery({
    queryKey: ['inventory', 'quarantine', filters],
    queryFn: () => unwrap(InventoryService.quarantine(filters)),
  });
}

export function useQuarantineLogs(enabled) {
  return useQuery({
    queryKey: ['inventory', 'quarantine-logs'],
    queryFn: () => unwrap(InventoryService.quarantineLogs()),
    enabled,
  });
}

export function useRecalls(filters) {
  return useQuery({
    queryKey: ['inventory', 'recalls', filters],
    queryFn: () => unwrap(InventoryService.recalls(filters)),
  });
}

export function useRecallDetail(id) {
  return useQuery({
    queryKey: ['inventory', 'recall', id],
    queryFn: () => unwrap(InventoryService.recallDetail(id)),
    enabled: Boolean(id),
  });
}

export function useDestroyed(filters) {
  return useQuery({
    queryKey: ['inventory', 'destroyed', filters],
    queryFn: () => unwrap(InventoryService.destroyed(filters)),
    staleTime: 60 * 1000,
  });
}

export function useCounts(filters) {
  return useQuery({
    queryKey: ['inventory', 'counts', filters],
    queryFn: () => unwrap(StockCountService.list(filters)),
  });
}

export function useCountOptions() {
  return useQuery({
    queryKey: ['inventory', 'count-options'],
    queryFn: () => unwrap(StockCountService.options()),
    staleTime: 30 * 1000,
  });
}

export function useCount(id) {
  return useQuery({
    queryKey: ['inventory', 'count', id],
    queryFn: () => unwrap(StockCountService.detail(id)),
    enabled: Boolean(id),
  });
}

export function useTransfers(filters) {
  return useQuery({
    queryKey: ['inventory', 'transfers', filters],
    queryFn: () => unwrap(TransferService.list(filters)),
  });
}

export function useTransferOptions() {
  return useQuery({
    queryKey: ['inventory', 'transfer-options'],
    queryFn: () => unwrap(TransferService.options()),
    staleTime: 30 * 1000,
  });
}

export function useTransfer(id) {
  return useQuery({
    queryKey: ['inventory', 'transfer', id],
    queryFn: () => unwrap(TransferService.detail(id)),
    enabled: Boolean(id),
  });
}

/* ------------------------------------------------------------------ writes */

/**
 * Every inventory write moves stock, so on success OR failure it drops all
 * inventory reads, the dispensing lot picker's stock, and the pharmacy
 * dashboard -- a refusal usually means the tablet's copy was stale.
 */
function useInventoryWrite(fn) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (vars) => {
      const res = await fn(vars);
      if (!res.ok) {
        const error = new Error(res.message);
        error.errorKind = res.errorKind;
        error.httpStatus = res.httpStatus;
        error.serverErrors = res.payload?.errors || null;
        throw error;
      }
      return { data: res.data, message: res.message };
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ['inventory'] });
      qc.invalidateQueries({ queryKey: ['dispensing'] });
      qc.invalidateQueries({ queryKey: ['pharmacy', 'dashboard'] });
    },
  });
}

export const useReceiveStock = () => useInventoryWrite(({ body }) => InventoryService.receive(body));
export const useQuarantineScan = () => useInventoryWrite(({ days }) => InventoryService.quarantineScan(days));
export const useQuarantineRelease = () =>
  useInventoryWrite(({ lotId, reason }) => InventoryService.quarantineRelease(lotId, reason));
export const useRecallStatus = () =>
  useInventoryWrite(({ id, status, notes }) => InventoryService.recallStatus(id, status, notes));

export const useStartCount = () => useInventoryWrite(({ body }) => StockCountService.start(body));
export const useSaveCount = () => useInventoryWrite(({ body }) => StockCountService.save(body));
export const useCancelCount = () => useInventoryWrite(({ id, reason }) => StockCountService.cancel(id, reason));

export const useCreateTransfer = () => useInventoryWrite(({ body }) => TransferService.create(body));
export const useSendTransfer = () => useInventoryWrite(({ id, body }) => TransferService.send(id, body));
export const useReceiveTransfer = () => useInventoryWrite(({ id, body }) => TransferService.receive(id, body));
export const useCancelTransfer = () => useInventoryWrite(({ id, reason }) => TransferService.cancel(id, reason));
