"use client";

import { readServices, type CatalogService } from '@/lib/catalog';
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { Loader2, Calculator, UserPlus, Trash2, Wrench, Package } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/Dialog";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/Select";
import { Badge } from "@/components/ui/Badge";
import { toast } from "@/hooks/useToast";
import { notifyOrderUpdated } from "@/hooks/useNotification";
import { CustomerNoticeResult } from "@/components/shared/CustomerNoticeResult";
import { approvalDraftError, initialEstimateDraft } from "@/lib/approvalDraft";
import { type OrderItem, getOrderApprovalSummary, processOrder, resendOrderApproval, sendEstimate } from "@/lib/actions/orders";
import { getMechanics } from "@/lib/actions/employees";
import { getSpareParts } from "@/lib/actions/inventory";
import { calculateCommission } from "@/lib/payroll/calculations";
import { getContent } from "@/lib/actions/content";
import { ApprovalDecision } from "./ApprovalDecision";

interface ProcessOrderDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  order: {
    id: string;
    custName: string;
    vehicle: string;
    items?: unknown;
  };
  onSuccess?: () => void;
}

interface Employee {
  id: string;
  name: string;
  role: string;
  salaryType?: string;
  commissionRate?: number;
}

interface FeeAllocation {
  employeeId: string;
  name: string;
  amount: number | string;
  note?: string;
}

export function ProcessOrderDialog({
  open,
  onOpenChange,
  order,
  onSuccess,
}: ProcessOrderDialogProps) {
  const [loading, setLoading] = useState(false);
  // Both parents key each opening separately but share the same close callback.
  const sessionActive = useRef(false);
  useLayoutEffect(() => {
    sessionActive.current = open;
    return () => {
      sessionActive.current = false;
    };
  }, [open]);

  function finishOrderAction() {
    if (sessionActive.current) {
      onOpenChange(false);
    }
    onSuccess?.();
  }

  const [approval, setApproval] = useState<Awaited<ReturnType<typeof getOrderApprovalSummary>>>(null);
  const [summaryState, setSummaryState] = useState<"loading" | "ready" | "error">("loading");
  const [refresh, setRefresh] = useState(0);
  function refreshApproval() {
    setSummaryState("loading");
    setRefresh((previous) => previous + 1);
  }
  const [delivery, setDelivery] = useState<{
    version: number;
    notice: Awaited<ReturnType<typeof resendOrderApproval>>;
  } | null>(null);
  const deliveryRequest = useRef(0);

  async function handleResend(version: number) {
    const request = ++deliveryRequest.current;
    setDelivery(null);
    setLoading(true);
    let notice;
    try {
      notice = await resendOrderApproval(order.id, version);
    } catch {
      notice = { info: "Pengiriman belum dapat dipastikan. Periksa gateway sebelum mencoba lagi." };
    }
    if (sessionActive.current && request === deliveryRequest.current) {
      setDelivery({ version, notice });
      refreshApproval();
      setLoading(false);
    }
  }
  const [draftItems, setItems] = useState<OrderItem[] | null>(null);
  const items = draftItems ?? [];
  const applySummary = useEffectEvent((result: typeof approval) => {
    if (delivery && (!result || result.version !== delivery.version ||
        (delivery.notice.attempt !== undefined && delivery.notice.attempt !== result.deliveryAttempt))) {
      setDelivery(null);
    }
    // Only the first successful load seeds the editor. An empty draft is an edit.
    if (draftItems === null) {
      setItems(initialEstimateDraft(order.items, result));
    }
    setApproval(result);
    setSummaryState("ready");
  });

  useEffect(() => {
    if (!open) return;
    let active = true;
    getOrderApprovalSummary(order.id).then(result => {
      if (active) {
        applySummary(result);
      }
    }).catch(() => {
      if (active) setSummaryState("error");
    });
    return () => { active = false; };
  }, [open, order.id, refresh]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  
  // Lead Mechanic for Kanban display
  const [selectedLeadId, setSelectedLeadId] = useState("");
  
  // Fee Allocations
  const [fees, setFees] = useState<FeeAllocation[]>([]);
  const [spareParts, setSpareParts] = useState<any[]>([]);
  const [availableServices, setAvailableServices] = useState<CatalogService[]>([]);
  const [showConfirmation, setShowConfirmation] = useState(false);

  async function loadData() {
    const [empRes, partRes, contentRes] = await Promise.all([
      getMechanics(),
      getSpareParts(),
      getContent("services")
    ]);

    setEmployees(empRes.success && empRes.mechanics ? empRes.mechanics : []);
    if (partRes.success && partRes.spareParts) {
      setSpareParts(partRes.spareParts);
    }
    setAvailableServices(readServices(contentRes.data?.content));
  }

  useEffect(() => {
    if (open) {
      loadData();
    }
  }, [open]);

  // Calculations
  const totalPrice = items.reduce((sum, item) => sum + (Number(item.qty) || 0) * (Number(item.price) || 0), 0);
  const workItems = approval ? approval.items.filter(item => item.selected) : items;
  const draft = items.map((item) => ({
    ...item,
    qty: Number(item.qty),
    price: Number(item.price),
  }));
  const draftError = approval ? approvalDraftError(draft, approval.items) : null;
  const canProcess = summaryState === "ready" && !draftError && (!approval || (
    ["APPROVED", "PARTIALLY_APPROVED"].includes(approval.status) && workItems.length > 0
  ));
  const workTotal = approval ? workItems.reduce((sum, item) => sum + item.qty * item.price, 0) : totalPrice;
  const serviceSubtotal = workItems.filter(item => item.type === "service")
    .reduce((sum, item) => sum + (Number(item.qty) || 0) * (Number(item.price) || 0), 0);
  const workFees = approval && serviceSubtotal <= 0 ? [] : fees;
  const totalFee = workFees.reduce(
    (sum, fee) => sum + calculateDefaultFee(employees.find((employee) => employee.id === fee.employeeId)),
    0
  );

  function handleAddService() {
    setItems([...items, { name: "", qty: 1, price: 0, type: "service" }]);
  }

  function handleAddPart() {
    setItems([...items, { name: "", qty: 1, price: 0, type: "part" }]);
  }

  function handleRemoveItem(index: number) {
    setItems(items.filter((_, i) => i !== index));
  }

  function handleUpdateItem(index: number, updates: Partial<OrderItem>) {
    setItems(prevItems => {
      if (prevItems === null) return null;
      const newItems = [...prevItems];
      newItems[index] = { ...newItems[index], ...updates };
      return newItems;
    });
  }

  // Helper to calculate default commission fee from service subtotal
  function calculateDefaultFee(emp?: Employee | null): number {
    if (!emp || emp.salaryType !== "COMMISSION" || !emp.commissionRate) {
      return 0;
    }
    try {
      return calculateCommission(serviceSubtotal, emp.commissionRate);
    } catch {
      return 0;
    }
  }

  // Fee Handlers
  function handleAddFee() {
    setFees([...fees, { employeeId: "", name: "", amount: 0 }]);
  }

  function handleUpdateFee(index: number, field: keyof FeeAllocation, value: any) {
    const newFees = [...fees];
    if (field === "employeeId") {
      const emp = employees.find((e) => e.id === value);
      const defaultAmount = calculateDefaultFee(emp);

      newFees[index] = { 
        ...newFees[index], 
        employeeId: value, 
        name: emp?.name || "", 
        amount: defaultAmount
      };
      
      if (!selectedLeadId && emp) {
        setSelectedLeadId(value);
      }
    } else {
      newFees[index] = { ...newFees[index], [field]: value };
    }
    setFees(newFees);
  }

  function handleRemoveFee(index: number) {
    setFees(fees.filter((_, i) => i !== index));
  }

  function handleLeadMechanicChange(value: string) {
    setSelectedLeadId(value);
    if (value) {
      const isAlreadyInFees = fees.some((f) => f.employeeId === value);
      if (!isAlreadyInFees) {
        const emp = employees.find((e) => e.id === value);
        if (emp?.salaryType === "COMMISSION") {
          const defaultAmount = calculateDefaultFee(emp);
          setFees((prev) => [
            ...prev,
            {
              employeeId: value,
              name: emp.name,
              amount: defaultAmount,
            },
          ]);
        }
      }
    }
  }

  // Validate and show confirmation
  function handleValidateAndConfirm() {
    if (loading || !canProcess) return;
    if (!selectedLeadId) {
      toast({
        variant: "destructive",
        title: "Pilih Penanggung Jawab",
        description: "Harap tentukan 1 Penanggung Jawab Pengerjaan (Mekanik Utama).",
      });
      return;
    }

    if (!workItems.length) {
      toast({ variant: "destructive", title: "Belum ada item yang disetujui untuk dikerjakan." });
      return;
    }
    for (let i = 0; i < workItems.length; i++) {
      const item = workItems[i];
      if (!item.name || item.price < 0) {
        toast({
          variant: "destructive",
          title: "Periksa Item",
          description: `Item baris ke-${i + 1} tidak valid. Pastikan nama terisi dan harga valid.`,
        });
        return;
      }
      
      if (item.type === "part") {
        const part = spareParts.find(p => p.id === item.sparePartId);
        if (part && item.qty > part.stock) {
          toast({
            variant: "destructive",
            title: "Stok Barang Kurang",
            description: `Stok ${item.name} hanya tersisa ${part.stock}, diminta ${item.qty}.`,
          });
          return;
        }
      }
    }
    
    const leadEmployee = employees.find((employee) => employee.id === selectedLeadId);
    const commissionLeadHasAllocation = fees.some(
      (fee) => fee.employeeId === selectedLeadId
    );

    if (leadEmployee?.salaryType === "COMMISSION" && !commissionLeadHasAllocation &&
        (!approval || serviceSubtotal > 0)) {
      toast({
        variant: "destructive",
        title: "Periksa Alokasi Fee",
        description: "Mekanik utama dengan sistem komisi wajib memiliki alokasi fee.",
      });
      return;
    }

    if (
      workFees.some(
        (fee) =>
          !fee.employeeId ||
          calculateDefaultFee(employees.find((employee) => employee.id === fee.employeeId)) <= 0
      )
    ) {
      toast({
        variant: "destructive",
        title: "Periksa Alokasi Fee",
        description: "Pastikan penerima komisi valid dan subtotal jasa menghasilkan nominal di atas 0.",
      });
      return;
    }

    setShowConfirmation(true);
  }

  async function handleSendEstimate() {
    setLoading(true);
    try {
      const result = await sendEstimate({
        orderId: order.id,
        items: draft,
      });
      if (!result.success) {
        toast({ variant: "destructive", title: "Estimasi gagal", description: result.error });
        refreshApproval();
        return;
      }
      toast({
        title: "Estimasi tersimpan. Tunggu persetujuan pelanggan.",
        description: <CustomerNoticeResult notice={result.notice} />,
        duration: 20000,
      });
      finishOrderAction();
    } catch {
      toast({ variant: "destructive", title: "Periksa status estimasi dan koneksi." });
      refreshApproval();
    } finally {
      setLoading(false);
    }
  }

  // Actual submit after confirmation
  async function handleConfirmedSubmit() {
    if (loading || !canProcess) return;
    setLoading(true);

    try {
      const parsedFees = workFees.map(f => ({
        ...f,
        amount: calculateDefaultFee(employees.find((employee) => employee.id === f.employeeId)),
      }));

      const result = await processOrder({
        orderId: order.id,
        approvalVersion: approval?.version,
        itemSource: "editor",
        items: draft,
        mechanicId: selectedLeadId,
        fees: parsedFees,
      });

      if (result.success) {
        toast({
          title: "Order Diproses!",
          description: <CustomerNoticeResult notice={result.notice} />,
          duration: 20000,
        });
        
        notifyOrderUpdated(order.custName, order.id, "IN_PROGRESS");
        
        finishOrderAction();
      } else {
        toast({
          variant: "destructive",
          title: "Gagal",
          description: result.error || "Gagal memproses order",
        });
        refreshApproval();
      }
    } catch (error) {
      toast({ variant: "destructive", title: "Error sistem" });
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      <Dialog
        open={open}
        onOpenChange={onOpenChange}
      >
        <DialogContent className="sm:max-w-6xl max-h-[90vh] overflow-y-auto w-full">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-foreground">
              <Calculator className="h-5 w-5 text-primary" />
              Estimasi & Alokasi Fee
            </DialogTitle>
            <DialogDescription>
              Input biaya customer dan alokasi komisi mekanik berdasarkan persentase subtotal jasa.
            </DialogDescription>
          </DialogHeader>
          {items.map((item, index) => item.type === "service" && item.name ? (
            <label key={index} className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={item.standaloneService ?? false}
                onChange={event => {
                  const checked = event.target.checked;
                  handleUpdateItem(index, { standaloneService: checked });
                }} />
              {item.name} dapat dikerjakan tanpa sparepart
            </label>
          ) : null)}
          {summaryState === "ready" && approval && <section className="space-y-1 rounded border p-3 text-sm">
            <p className="font-medium">ACC pelanggan · Estimasi v{approval.version}</p>
            <p>{{ PENDING: "Menunggu keputusan", APPROVED: "Disetujui", PARTIALLY_APPROVED: "Disetujui sebagian", REJECTED: "Ditolak", REVISION_REQUESTED: "Minta revisi", EXPIRED: "Kedaluwarsa" }[approval.status]}</p>
            <ApprovalDecision approval={approval} />
            {approval.items.map(item => <p key={item.lineId}>{item.name} × {item.qty}{item.selected ? " — Disetujui" : ""}</p>)}
            {!draftError && approval.canResend && (
              <Button
                type="button"
                variant="outline"
                disabled={loading}
                onClick={() => handleResend(approval.version)}
              >
                Kirim ulang tautan
              </Button>
            )}
            {approval.history.length > 0 && <details>
              <summary>Riwayat estimasi</summary>
              {approval.history.map(entry => <p key={entry.version}>
                Versi {entry.version} — {entry.status === "PENDING" ? "Digantikan sebelum dijawab" : {
                  APPROVED: "Disetujui", PARTIALLY_APPROVED: "Disetujui sebagian", REJECTED: "Ditolak",
                  REVISION_REQUESTED: "Minta revisi",
                }[entry.status]}{entry.customerNote ? `: ${entry.customerNote}` : ""}
              </p>)}
            </details>}
          </section>}

          {delivery && (
            <p role="status" className="text-sm">
              <CustomerNoticeResult
                notice={summaryState === "ready" && approval?.canResend &&
                  approval.status === "PENDING" && !draftError
                  ? delivery.notice
                  : { info: delivery.notice.info }}
              />
            </p>
          )}

          {draftItems !== null && <div className="grid md:grid-cols-2 gap-8 py-4">
            {/* LEFT COLUMN: Customer Items */}
            <div className="space-y-4">
              <div className="bg-muted/40 p-3 rounded-lg text-sm mb-4 border border-border">
                <div className="font-semibold text-foreground border-b border-border pb-2 mb-2">
                  {approval ? "Draft estimasi lengkap" : "Tagihan Customer (Invoice)"}
                </div>
                <div>Customer: <b className="text-foreground">{order.custName}</b></div>
                <div>Unit: <b className="text-foreground">{order.vehicle}</b></div>
              </div>

              <div className="flex justify-between items-center">
                <Label>Item Barang & Jasa</Label>
                <div className="flex gap-1.5">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={handleAddService}
                    className="h-7 text-xs border-primary/40 text-primary hover:bg-primary/10"
                  >
                    <Wrench className="h-3 w-3 mr-1" /> + Jasa
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={handleAddPart}
                    className="h-7 text-xs border-muted-foreground/40 hover:bg-muted/50"
                  >
                    <Package className="h-3 w-3 mr-1" /> + Part
                  </Button>
                </div>
              </div>
              
              <div className="space-y-2 max-h-[300px] overflow-y-auto pr-2">
                {items.map((item, index) => (
                  <ItemInput
                    key={index}
                    index={index}
                    item={item}
                    spareParts={spareParts}
                    availableServices={availableServices}
                    onUpdate={handleUpdateItem}
                    onRemove={handleRemoveItem}
                  />
                ))}
              </div>

              <div className="bg-primary/10 p-3 rounded text-right mt-4">
                <span className="text-xs text-muted-foreground">
                  {approval ? "Total draft estimasi" : "Total Tagihan Ke Customer"}
                </span>
                <div className="text-xl font-bold text-primary">Rp {totalPrice.toLocaleString("id-ID")}</div>
                {approval && canProcess && (
                  <p className="text-sm font-medium">
                    Disetujui: {workItems.length} item · Rp {workTotal.toLocaleString("id-ID")}
                  </p>
                )}
              </div>
            </div>

            {/* RIGHT COLUMN: Internal Fee Allocation */}
            <div className="space-y-4 border-l pl-8 border-border">
              <div className="bg-orange-500/10 p-3 rounded-lg text-sm mb-4 border border-orange-500/20">
                <div className="font-semibold text-orange-600 dark:text-orange-400 border-b border-orange-500/20 pb-2 mb-2">Internal: Alokasi Fee Tim</div>
                <div className="text-xs text-orange-600/80 dark:text-orange-400/80">
                  Nominal komisi dihitung otomatis dari subtotal jasa dan rate karyawan. Tidak masuk tagihan customer.
                </div>
              </div>

              <div className="flex justify-between items-center">
                <Label>Penerima Fee & Gaji</Label>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={handleAddFee}
                  className="h-7 text-xs border-dashed"
                >
                  <UserPlus className="h-3 w-3 mr-1" /> Add Person
                </Button>
              </div>

              {fees.length === 0 && (
                <div className="text-center py-6 text-muted-foreground text-xs border-2 border-dashed border-muted rounded bg-muted/20">
                  Belum ada alokasi fee.
                  <br />Klik "Add Person" untuk tambah Admin/Teknisi.
                </div>
              )}

              <div className="space-y-2 max-h-[300px] overflow-y-auto pr-2">
                {fees.map((fee, index) => (
                  <div
                    key={index}
                    className="flex gap-2 items-start bg-card p-2 border border-border rounded shadow-sm"
                  >
                    <div className="w-[190px]">
                      <Select
                        value={fee.employeeId}
                        onValueChange={(v) => handleUpdateFee(index, "employeeId", v)}
                      >
                        <SelectTrigger className="w-full h-8 text-xs border-0 focus:ring-0 bg-muted/50">
                          <SelectValue placeholder="Pilih Karyawan" />
                        </SelectTrigger>
                        <SelectContent>
                          {employees
                            .filter(e => e.salaryType === "COMMISSION")
                            .map(e => (
                            <SelectItem
                              key={e.id}
                              value={e.id}
                            >
                              {e.name} {e.salaryType === "COMMISSION" && e.commissionRate ? `(${e.commissionRate}%)` : ""} - <span className="text-gray-400 text-[10px]">{e.role}</span>
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>

                    <div className="flex-1">
                      <Input
                        placeholder="Ket. (Opsional)"
                        className="h-8 text-xs border-0 bg-transparent focus-visible:ring-0 px-2"
                        value={fee.note || ""}
                        onChange={(e) => handleUpdateFee(index, "note", e.target.value)}
                      />
                    </div>

                    <div className="flex items-center border-l pl-2 w-[120px]">
                      {(() => {
                        const emp = employees.find(e => e.id === fee.employeeId);
                        return emp?.salaryType === "COMMISSION" && emp?.commissionRate ? (
                          <span className="text-[10px] bg-primary/10 text-primary font-bold px-1.5 py-0.5 rounded mr-1 shrink-0">
                            {emp.commissionRate}%
                          </span>
                        ) : (
                          <span className="text-[10px] text-gray-400 mr-1">Rp</span>
                        );
                      })()}
                      <Input 
                        type="number"
                        className="h-8 text-xs border-0 focus-visible:ring-0 text-right p-0 font-bold text-orange-600"
                        placeholder="0"
                        value={calculateDefaultFee(employees.find((employee) => employee.id === fee.employeeId))}
                        readOnly
                        aria-label="Nominal komisi hasil kalkulasi otomatis"
                      />
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      onClick={() => handleRemoveFee(index)}
                      className="h-8 w-6 text-muted-foreground hover:text-destructive"
                    >
                      <Trash2 className="h-3 w-3" />
                    </Button>
                  </div>
                ))}
              </div>

              <div className="pt-4 border-t border-border">
                <div className="mb-4">
                  <Label className="text-xs mb-1 block">Penanggung Jawab Utama (Lead)</Label>
                  <Select
                    value={selectedLeadId}
                    onValueChange={handleLeadMechanicChange}
                  >
                    <SelectTrigger className="h-9">
                      <SelectValue placeholder="Pilih Lead Mechanic..." />
                    </SelectTrigger>
                    <SelectContent>
                      {employees.map(e => (
                        <SelectItem
                          key={e.id}
                          value={e.id}
                        >
                          {e.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                
                <div className="flex justify-between items-center text-sm">
                  <span className="text-muted-foreground">Total Pengeluaran Fee:</span>
                  <span className="font-bold text-foreground">Rp {totalFee.toLocaleString("id-ID")}</span>
                </div>
              </div>
            </div>
          </div>}

          {summaryState === "loading" && <p role="status">Memuat status ACC…</p>}
          {summaryState === "error" && (
            <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-destructive">
              Status ACC tidak dapat dimuat.
              <Button type="button" variant="outline" onClick={refreshApproval}>Coba lagi</Button>
            </div>
          )}
          {summaryState === "ready" && draftError && (
            <p role="alert" className="text-sm font-medium text-destructive">{draftError}</p>
          )}
          {summaryState === "ready" && approval && !draftError && !canProcess && (
            <p role="status" className="text-sm">Belum ada ACC yang dapat diproses.</p>
          )}
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              Batal
            </Button>
            <Button variant="outline" onClick={handleSendEstimate} disabled={loading || summaryState !== "ready"}>
              Kirim Estimasi
            </Button>
            <Button
              onClick={handleValidateAndConfirm}
              disabled={loading || !canProcess}
              className="gap-2 bg-primary hover:bg-primary/90 text-primary-foreground"
            >
              {loading && <Loader2 className="h-4 w-4 animate-spin" />}
              Simpan & Kerjakan
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Confirmation Dialog */}
      <Dialog
        open={showConfirmation && canProcess}
        onOpenChange={setShowConfirmation}
      >
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Calculator className="h-5 w-5 text-primary" />
              Konfirmasi Estimasi Order
            </DialogTitle>
            <DialogDescription>
              Periksa kembali detail estimasi sebelum menyimpan.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-4">
            {/* Customer Info */}
            <div className="p-3 bg-muted/50 rounded-lg">
              <h4 className="font-bold text-sm mb-1">Informasi Customer</h4>
              <p className="text-sm">{order.custName} - {order.vehicle}</p>
            </div>

            {/* Items List */}
            <div>
              <h4 className="font-bold text-sm mb-2">Detail Pekerjaan ({workItems.length} item)</h4>
              <div className="space-y-2">
                {workItems.map((item, idx) => (
                  <div
                    key={idx}
                    className="flex justify-between text-sm p-2 bg-muted/20 rounded"
                  >
                    <span>{item.name} x{item.qty}</span>
                    <span className="font-bold">Rp {(item.qty * item.price).toLocaleString("id-ID")}</span>
                  </div>
                ))}
              </div>
            </div>

            {/* Total */}
            <div className="flex justify-between items-center p-3 bg-primary/10 rounded-lg border-l-4 border-primary">
              <span className="font-bold">TOTAL ESTIMASI</span>
              <span className="text-2xl font-black text-primary">Rp {workTotal.toLocaleString("id-ID")}</span>
            </div>

            {/* Fee Allocation */}
            <div>
              <h4 className="font-bold text-sm mb-2">Alokasi Fee ({workFees.length} orang)</h4>
              <div className="space-y-1">
                {workFees.map((fee, idx) => {
                  const emp = employees.find(e => e.id === fee.employeeId);
                  return (
                    <div
                      key={idx}
                      className="flex justify-between text-sm p-2 bg-muted/20 rounded"
                    >
                      <span className="flex items-center gap-1.5">
                        <span>{emp?.name || "Unknown"}</span>
                        {emp?.salaryType === "COMMISSION" && emp?.commissionRate && (
                          <span className="text-xs text-muted-foreground font-mono">
                            (Rate: {emp.commissionRate}%)
                          </span>
                        )}
                      </span>
                      <span className="font-bold">Rp {calculateDefaultFee(emp).toLocaleString("id-ID")}</span>
                    </div>
                  );
                })}
                <div className="flex justify-between text-sm p-2 bg-yellow-50 dark:bg-yellow-950/20 rounded border border-yellow-200 dark:border-yellow-800 mt-2">
                  <span className="font-bold">Total Fee</span>
                  <span className="font-bold text-yellow-700 dark:text-yellow-400">Rp {totalFee.toLocaleString("id-ID")}</span>
                </div>
              </div>
            </div>

            {/* Mechanic */}
            <div className="p-3 bg-muted/50 rounded-lg">
              <h4 className="font-bold text-sm mb-1">Penanggung Jawab</h4>
              <p className="text-sm">{employees.find(e => e.id === selectedLeadId)?.name || "-"}</p>
            </div>
          </div>

          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setShowConfirmation(false)}
            >
              Periksa Lagi
            </Button>
            <Button 
              onClick={() => {
                setShowConfirmation(false);
                handleConfirmedSubmit();
              }} 
              disabled={loading || !canProcess}
              className="gap-2 bg-green-600 hover:bg-green-700"
            >
              {loading && <Loader2 className="h-4 w-4 animate-spin" />}
              Pelanggan Setuju, Kerjakan
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

// Helper component for item input
interface ItemInputProps {
  item: OrderItem;
  index: number;
  spareParts: any[];
  availableServices: CatalogService[];
  onUpdate: (index: number, updates: Partial<OrderItem>) => void;
  onRemove: (index: number) => void;
}

function ItemInput({ 
  item, 
  index, 
  spareParts, 
  availableServices,
  onUpdate, 
  onRemove 
}: ItemInputProps) {


  return (
    <div className="flex flex-wrap sm:flex-nowrap gap-2 items-start py-1">
      {/* Type Badge */}
      <div className="w-[80px] h-10 flex items-center gap-1.5 px-2 rounded-md border border-border bg-muted/40 text-xs font-medium shrink-0">
        {item.type === "service" ? (
          <>
            <Wrench className="h-3 w-3 text-primary" />
            <span className="text-primary">Jasa</span>
          </>
        ) : (
          <>
            <Package className="h-3 w-3 text-muted-foreground" />
            <span>Part</span>
          </>
        )}
      </div>

      {/* Name / Product Select */}
      <div className="flex-1 min-w-[160px]">
        {item.type === "part" ? (
          <div className="relative">
            <Select
              value={spareParts.find((part) => part.id === item.sparePartId &&
                part.sellPrice === item.price && part.name === item.name)?.id || ''}
              onValueChange={(value) => {
                const part = spareParts.find((candidate) => candidate.id === value);
                if (part) {
                  onUpdate(index, {
                    name: part.name,
                    price: part.sellPrice,
                    sparePartId: part.id,
                  });
                }
              }}
            >
              <SelectTrigger className={`w-full h-10 text-xs text-left shadow-sm ${!item.name ? "border-destructive ring-1 ring-destructive" : ""}`}>
                <SelectValue placeholder="Pilih oli / sparepart..." />
              </SelectTrigger>
              <SelectContent className="max-h-[200px]">
                {spareParts.map((part: any) => (
                  <SelectItem
                    key={part.id}
                    value={part.id}
                  >
                    <div className="flex justify-between w-full gap-4 items-center">
                      <span className="font-medium">{part.name}</span>
                      <Badge
                        variant={part.stock > 0 ? "outline" : "destructive"}
                        className="text-[10px] h-5"
                      >
                        Stok: {part.stock}
                      </Badge>
                    </div>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        ) : (
          <Select
            value={availableServices.find((service) => service.id === item.serviceId &&
              service.price === item.price && service.title === item.name)?.id || ''}
            onValueChange={(id) => {
              const service = availableServices.find((entry) => entry.id === id);
              if (service) {
                onUpdate(index, { serviceId: id, name: service.title, price: service.price });
              }
            }}
          >
            <SelectTrigger aria-label="Jasa" className="w-full h-10 text-xs">
              <SelectValue placeholder={availableServices.length ? 'Pilih jasa' : 'Belum ada tarif jasa'} />
            </SelectTrigger>
            <SelectContent>
              {availableServices.map((service) => (
                <SelectItem key={service.id} value={service.id}>
                  {service.title} - Rp{service.price.toLocaleString('id-ID')}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </div>

      {/* Qty Input */}
      <div className="w-[70px]">
        <div className="relative">
          <Input
            type="number"
            value={item.qty}
            onChange={(e) => onUpdate(index, { qty: e.target.value as unknown as number })}
            className="w-full h-10 text-xs text-center shadow-sm"
            min="1"
          />
          <span className="absolute right-2 top-2.5 text-[10px] text-muted-foreground pointer-events-none">x</span>
        </div>
      </div>

      {/* Price Input */}
      <div className="w-[140px]">
        <div className="relative">
          <span className="absolute left-2 top-2.5 text-[10px] text-muted-foreground pointer-events-none">Rp</span>
          <Input
            type="number"
            placeholder="0"
            value={item.price}
            readOnly aria-label="Harga satuan katalog"
            className="w-full h-10 text-xs text-right pl-6 font-medium shadow-sm"
            min="0"
          />
        </div>
      </div>

      <Button
        type="button"
        variant="ghost"
        size="icon"
        onClick={() => onRemove(index)}
        className="h-10 w-8 text-muted-foreground hover:text-red-500 hover:bg-red-50"
      >
        <Trash2 className="h-4 w-4" />
      </Button>
    </div>
  );
}
