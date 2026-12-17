"use client";

import { QueueCapacity } from "@/components/booking/QueueCapacity";
import { VehicleInput } from '@/components/shared/VehicleInput';
import { VEHICLES } from '@/lib/catalog';
import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import * as z from "zod";
import { 
  User, 
  Phone, 
  Mail, 
  MapPin, 
  Wrench, 
  Calendar, 
  CheckCircle2, 
  Check, 
  Copy,
  Info, 
  Bike, 
  PenTool, 
  Loader2, 
  ArrowLeft, 
  ArrowRight, 
  LogIn, 
  Gauge, 
  ChevronRight 
} from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";
import { toast } from "sonner";
import { format } from "date-fns";
import { id } from "date-fns/locale";
import Link from "next/link";
import Image from "next/image";

import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Textarea } from "@/components/ui/Textarea";
import { Card, CardContent } from "@/components/ui/Card";
import { ThemeToggle } from "@/components/shared/ThemeToggle";
import { createBooking } from "@/lib/actions/orders";
import { formatWhatsAppNumber, formatOrderNo } from "@/lib/utils";
import { normalizeRole } from "@/lib/authCheck";
import { 
  DEFAULT_SERVICE_OPTIONS, 
  DefaultServiceOption 
} from "@/lib/constants/serviceDefaults";

const step1Schema = z.object({
  custName: z.string().min(3, "Nama lengkap minimal 3 karakter"),
  custPhone: z
    .string()
    .min(10, "Nomor HP minimal 10 digit")
    .regex(/^[0-9+]+$/, "Hanya angka dan tanda +"),
  email: z
    .union([z.string().email("Format email tidak valid"), z.literal("")])
    .optional(),
  address: z.string().optional(),
});

const step3Schema = z.object({
  vehicle: z.string().refine((value) => VEHICLES.includes(value), 'Pilih motor dari daftar.'),
  plateNumber: z.string().optional(),
  scheduledAt: z.string().min(1, "Tanggal & Jam Booking harus diisi"),
  complaint: z.string().min(10, "Keluhan minimal 10 karakter"),
});

export type Step1Data = z.infer<typeof step1Schema>;
export type Step3Data = z.infer<typeof step3Schema>;

export interface BookingWizardUserSession {
  user: {
    role: string;
  };
}

export interface GeneralSettings {
  phone?: string;
  days?: string[];
  openTime?: string;
  closeTime?: string;
}

export interface SelectedService {
  id: string;
  title: string;
  description?: string;
  desc?: string;
  serviceType: "LIGHT_SERVICE" | "MODIFICATION";
  icon: string;
}

export interface SuccessValues {
  id?: string;
  orderNumber?: string;
  queueNumber?: string;
  custName: string;
  vehicle: string;
  plateNumber?: string;
  scheduledAt: string;
}

export interface BookingWizardProps {
  serviceOptions?: DefaultServiceOption[];
  generalSettings?: GeneralSettings;
  session?: BookingWizardUserSession | null;
}

export function BookingWizard({ 
  serviceOptions = [], 
  generalSettings = {}, 
  session 
}: BookingWizardProps) {
  const [step, setStep] = useState(1);
  const [selectedService, setSelectedService] = useState<SelectedService | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [successValues, setSuccessValues] = useState<SuccessValues | null>(null);
  const [copiedOrderNo, setCopiedOrderNo] = useState(false);

  const step1Form = useForm<Step1Data>({
    resolver: zodResolver(step1Schema),
    defaultValues: {
      custName: "",
      custPhone: "",
      email: "",
      address: "",
    },
  });

  const step3Form = useForm<Step3Data>({
    resolver: zodResolver(step3Schema),
    defaultValues: {
      vehicle: "",
      plateNumber: "",
      scheduledAt: "",
      complaint: "",
    },
  });

  const services = serviceOptions.length > 0 ? serviceOptions : DEFAULT_SERVICE_OPTIONS;
  const step1Values = step1Form.watch();
  const step3Values = step3Form.watch();

  async function handleNextStep1() {
    const isValid = await step1Form.trigger();
    if (isValid) {
      setStep(2);
    }
  }

  function handleNextStep2() {
    if (!selectedService) {
      toast.error("Pilih Layanan", { 
        description: "Silakan pilih salah satu jenis layanan terlebih dahulu." 
      });
      return;
    }
    setStep(3);
  }

  async function handleNextStep3() {
    const isValid = await step3Form.trigger();
    if (isValid) {
      setStep(4);
    }
  }

  function handlePrevStep() {
    if (step > 1) {
      setStep(step - 1);
    }
  }

  function formatScheduledDate(dateStr: string): string {
    if (!dateStr) {
      return "-";
    }
    try {
      return format(new Date(dateStr), "dd MMMM yyyy, HH:mm", { locale: id });
    } catch {
      return dateStr;
    }
  }

  async function handleSubmitBooking() {
    setIsSubmitting(true);
    try {
      const data1 = step1Form.getValues();
      const data3 = step3Form.getValues();
      
      const isLightService = selectedService?.title?.toLowerCase().includes("fast") || 
        selectedService?.title?.toLowerCase().includes("ringan");
      const mappedServiceType: "LIGHT_SERVICE" | "MODIFICATION" = isLightService 
        ? "LIGHT_SERVICE" 
        : "MODIFICATION";

      const mergedComplaint = `[Email: ${data1.email}] [Alamat: ${data1.address}] [Layanan Pilihan: ${selectedService?.title}] Catatan: ${data3.complaint}`;

      const submitData = {
        custName: data1.custName,
        custPhone: data1.custPhone,
        vehicle: data3.vehicle,
        plateNumber: data3.plateNumber || "",
        serviceType: mappedServiceType,
        scheduledAt: data3.scheduledAt,
        complaint: mergedComplaint,
      };

      const result = await createBooking(submitData);

      if (result.success) {
        setSuccessValues(result.order as SuccessValues);
        toast.success("Booking Berhasil!", {
          description: "Silakan simpan nomor antrian Anda."
        });
      } else {
        if ((result as any).code === "GARAGE_CLOSED") {
          toast.error("Bengkel Sedang Tutup", {
            description: result.error || "Maaf, saat ini bengkel sedang libur dan tidak menerima booking.",
            duration: 8000,
          });
        } else {
          toast.error("Gagal", {
            description: result.error || "Terjadi kesalahan sistem."
          });
        }
      }
    } catch {
      toast.error("Error", { 
        description: "Gagal mengirim booking." 
      });
    } finally {
      setIsSubmitting(false);
    }
  }

  const garagePhone = generalSettings.phone || "0812-3456-7890";
  const cleanPhone = formatWhatsAppNumber(garagePhone);

  function getWaText(): string {
    if (!successValues) {
      return "";
    }
    const formattedDate = successValues.scheduledAt
      ? new Date(successValues.scheduledAt).toLocaleString("id-ID", {
          dateStyle: "medium",
          timeStyle: "short",
        })
      : "-";

    const orderNo = successValues.orderNumber || (successValues.id ? formatOrderNo(successValues.id) : "-");

    return encodeURIComponent(
      `Halo NopzGarage, saya ingin mengonfirmasi booking service:\n\n` +
      `*No. Order:* ${orderNo}\n` +
      `*No. Antrian:* ${successValues.queueNumber || "-"}\n` +
      `*Nama:* ${successValues.custName}\n` +
      `*Motor:* ${successValues.vehicle}\n` +
      `*Plat Nomor:* ${successValues.plateNumber || "-"}\n` +
      `*Jadwal:* ${formattedDate}\n` +
      `*Layanan:* ${selectedService?.title || "Servis"}\n` +
      `Mohon konfirmasinya. Terima kasih!`
    );
  }

  return (
    <div className="min-h-screen bg-background text-foreground overflow-x-hidden antialiased">
      <header className="sticky top-0 z-50 backdrop-blur-2xl bg-background/90 border-b border-border/50 shadow-sm">
        <div className="container mx-auto px-4 lg:px-6">
          <div className="flex justify-between items-center h-20">
            <Link 
              href="/" 
              className="flex flex-col items-start gap-1 group cursor-pointer transition-all duration-300 hover:scale-[1.02]"
            >
              <div className="relative">
                <Image 
                  src="/logo.svg" 
                  alt="NopzGarage" 
                  width={180} 
                  height={45} 
                  style={{ height: "auto" }}
                  className="relative z-10 transition-opacity duration-300 group-hover:opacity-90"
                  priority
                />
              </div>
              <p className="text-xs md:text-sm text-muted-foreground tracking-[0.2em] pl-0.5 font-nfs uppercase font-bold">
                REMAP N CUSTOM
              </p>
            </Link>

            <nav className="flex gap-3 md:gap-4 items-center">
              <Link 
                href="/status" 
                className="hidden md:flex group items-center gap-2 text-sm font-semibold text-muted-foreground hover:text-primary transition-all duration-300 px-4 py-2 rounded-lg hover:bg-primary/5"
              >
                <Gauge className="h-4 w-4 transition-transform duration-300 group-hover:rotate-12" />
                <span>Cek Status</span>
              </Link>
              
              <ThemeToggle />

              {session ? (
                <Link 
                  href={normalizeRole(session.user?.role) === "EMPLOYEE" ? "/employee" : "/admin"} 
                  className="group px-5 md:px-6 py-2.5 md:py-3 bg-primary hover:bg-primary/90 text-primary-foreground font-bold rounded-xl transition-all duration-300 hover:shadow-lg hover:shadow-primary/30 hover:-translate-y-0.5 flex items-center gap-2 text-sm"
                >
                  <span>Dashboard</span>
                  <ChevronRight className="h-4 w-4 transition-transform duration-300 group-hover:translate-x-0.5" />
                </Link>
              ) : (
                <Link 
                  href="/login" 
                  className="group px-5 md:px-6 py-2.5 md:py-3 bg-primary hover:bg-primary/90 text-primary-foreground font-bold rounded-xl transition-all duration-300 hover:shadow-lg hover:shadow-primary/30 hover:-translate-y-0.5 flex items-center gap-2 text-sm"
                >
                  <LogIn className="h-4 w-4" />
                  <span>Login</span>
                </Link>
              )}
            </nav>
          </div>
        </div>
      </header>

      <main className="container mx-auto px-4 py-8 lg:py-12 max-w-7xl">
        <div className="mb-6">
          <Link 
            href="/" 
            className="inline-flex items-center gap-2 px-4 py-2 border border-border bg-card hover:bg-muted text-foreground text-xs font-bold uppercase tracking-wider rounded-full transition-colors cursor-pointer"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Booking Servis</span>
          </Link>
        </div>

        {successValues ? (
          <motion.div 
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            className="max-w-xl mx-auto bg-card border border-border rounded-3xl p-8 text-center shadow-xl relative overflow-hidden mt-6"
          >
            <div className="absolute top-0 left-0 w-full h-2 bg-green-500" />
            <div className="mx-auto w-16 h-16 bg-green-100 dark:bg-green-950/30 rounded-full flex items-center justify-center mb-6">
              <CheckCircle2 className="h-8 w-8 text-green-600 dark:text-green-400" />
            </div>
            <h2 className="text-2xl font-black text-foreground mb-2">Booking Berhasil Dibuat!</h2>
            <p className="text-muted-foreground text-sm mb-6 max-w-sm mx-auto">
              Silakan simpan tiket antrian Anda. Anda bisa datang ke bengkel sesuai jadwal yang dipilih.
            </p>

            <div className="border border-border/80 rounded-2xl p-6 bg-muted/40 text-left font-mono text-xs space-y-4 mb-6 relative">
              <div className="absolute -left-2.5 top-1/2 -translate-y-1/2 w-5 h-5 rounded-full bg-background border-r border-border" />
              <div className="absolute -right-2.5 top-1/2 -translate-y-1/2 w-5 h-5 rounded-full bg-background border-l border-border" />

              <div className="flex flex-col sm:flex-row justify-between sm:items-center gap-3 border-b border-dashed border-border pb-4">
                <div>
                  <span className="text-muted-foreground uppercase font-bold tracking-wider text-[10px] block">Nomor Order</span>
                  <div className="flex items-center gap-2 mt-0.5">
                    <span className="text-lg font-black text-foreground font-mono">
                      {successValues.orderNumber || (successValues.id ? formatOrderNo(successValues.id) : "-")}
                    </span>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        const no = successValues.orderNumber || (successValues.id ? formatOrderNo(successValues.id) : "");
                        if (no) {
                          navigator.clipboard.writeText(no);
                          setCopiedOrderNo(true);
                          toast.success("Nomor order disalin ke clipboard!");
                          setTimeout(() => setCopiedOrderNo(false), 2000);
                        }
                      }}
                      className="h-7 px-2 text-xs gap-1 font-sans text-primary hover:bg-primary/10 rounded-lg"
                    >
                      {copiedOrderNo ? <Check className="h-3.5 w-3.5 text-green-600" /> : <Copy className="h-3.5 w-3.5" />}
                      <span className="text-[10px] font-semibold">{copiedOrderNo ? "Tersalin" : "Salin"}</span>
                    </Button>
                  </div>
                </div>
                <div className="sm:text-right">
                  <span className="text-muted-foreground uppercase font-bold tracking-wider text-[10px] block">Nomor Antrian</span>
                  <span className="text-xl font-black text-primary tracking-wider">{successValues.queueNumber || "Q-XX"}</span>
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Pelanggan:</span>
                  <span className="font-bold">{successValues.custName}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Kendaraan:</span>
                  <span className="font-bold">{successValues.vehicle}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Jadwal:</span>
                  <span className="font-bold">{formatScheduledDate(successValues.scheduledAt)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Layanan:</span>
                  <span className="font-bold">{selectedService?.title}</span>
                </div>
              </div>
            </div>

            <div className="flex flex-col gap-3">
              <Button 
                onClick={() => window.open(`https://wa.me/${cleanPhone}?text=${getWaText()}`, "_blank")} 
                className="w-full h-12 bg-[#25D366] hover:bg-[#20BA56] text-white font-bold gap-2 rounded-xl"
              >
                Kirim Konfirmasi WhatsApp
              </Button>
              <div className="grid grid-cols-2 gap-3">
                <Link 
                  href="/status" 
                  className="w-full"
                >
                  <Button 
                    variant="outline" 
                    className="w-full h-11 text-xs font-bold rounded-xl"
                  >
                    Cek Status Antrian
                  </Button>
                </Link>
                <Button 
                  onClick={() => {
                    setStep(1);
                    setSelectedService(null);
                    setSuccessValues(null);
                    step1Form.reset();
                    step3Form.reset();
                  }} 
                  variant="ghost" 
                  className="h-11 text-xs font-bold border border-border rounded-xl"
                >
                  Booking Baru
                </Button>
              </div>
            </div>
          </motion.div>
        ) : (
          <div className="grid lg:grid-cols-3 gap-8 items-start">
            <div className="lg:col-span-2 space-y-8">
              <div className="space-y-3">
                <h1 className="text-3xl sm:text-4xl md:text-5xl font-black tracking-tight leading-none text-foreground">
                  Siap untuk Performa Puncak?
                </h1>
                <p className="text-muted-foreground font-medium text-sm sm:text-base leading-relaxed">
                  Jangan biarkan motor Anda menunggu. Booking jadwal servis sekarang dan nikmati pelayanan tanpa antri.
                </p>
              </div>

              <div className="relative py-4">
                <div className="absolute top-1/2 left-0 right-0 h-0.5 bg-muted -translate-y-1/2 -z-10" />
                <div className="flex justify-between items-center w-full">
                  {[
                    { num: 1, label: "Data Diri" },
                    { num: 2, label: "Layanan" },
                    { num: 3, label: "Jadwal" },
                    { num: 4, label: "Konfirmasi" }
                  ].map((s) => {
                    const isCompleted = step > s.num;
                    const isActive = step === s.num;

                    return (
                      <div 
                        key={s.num} 
                        className="flex flex-col items-center gap-2 relative bg-background px-3"
                      >
                        <div 
                          className={`h-10 w-10 rounded-full flex items-center justify-center border-2 transition-all duration-300 font-bold ${
                            isCompleted 
                              ? "bg-primary border-primary text-primary-foreground" 
                              : isActive 
                              ? "bg-foreground border-foreground text-background" 
                              : "bg-background border-muted-foreground/35 text-muted-foreground"
                          }`}
                        >
                          {isCompleted ? <Check className="h-4.5 w-4.5" /> : s.num}
                        </div>
                        <span 
                          className={`text-xs font-bold tracking-tight ${
                            isActive ? "text-foreground" : "text-muted-foreground"
                          }`}
                        >
                          {s.label}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>

              <Card className="bg-card border border-border shadow-sm rounded-2xl">
                <CardContent className="p-6 md:p-8">
                  <AnimatePresence mode="wait">
                    {step === 1 && (
                      <motion.div 
                        key="step1" 
                        initial={{ opacity: 0, x: -10 }} 
                        animate={{ opacity: 1, x: 0 }} 
                        exit={{ opacity: 0, x: 10 }}
                        className="space-y-6"
                      >
                        <div className="flex items-center gap-2 text-sm font-black text-foreground uppercase tracking-wider mb-2">
                          <User className="h-4.5 w-4.5 text-primary" />
                          <span>DATA DIRI</span>
                        </div>

                        <div className="grid md:grid-cols-2 gap-5">
                          <div className="space-y-2">
                            <label className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Nama Lengkap *</label>
                            <div className="relative group">
                              <User className="absolute left-4 top-3.5 h-4 w-4 text-muted-foreground group-focus-within:text-primary transition-colors" />
                              <Input 
                                placeholder="Masukkan nama lengkap Anda" 
                                className="pl-11 h-12 bg-background/50 border-input"
                                {...step1Form.register("custName")}
                              />
                            </div>
                            {step1Form.formState.errors.custName && (
                              <p className="text-xs text-red-500 font-medium">{step1Form.formState.errors.custName.message}</p>
                            )}
                          </div>

                          <div className="space-y-2">
                            <label className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Nomor WhatsApp *</label>
                            <div className="relative group">
                              <Phone className="absolute left-4 top-3.5 h-4 w-4 text-muted-foreground group-focus-within:text-primary transition-colors" />
                              <Input 
                                placeholder="08xxxxxxxxxx" 
                                className="pl-11 h-12 bg-background/50 border-input"
                                {...step1Form.register("custPhone")}
                              />
                            </div>
                            {step1Form.formState.errors.custPhone && (
                              <p className="text-xs text-red-500 font-medium">{step1Form.formState.errors.custPhone.message}</p>
                            )}
                          </div>

                          <div className="space-y-2">
                            <label className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Email</label>
                            <div className="relative group">
                              <Mail className="absolute left-4 top-3.5 h-4 w-4 text-muted-foreground group-focus-within:text-primary transition-colors" />
                              <Input 
                                placeholder="nama@email.com (Opsional)" 
                                className="pl-11 h-12 bg-background/50 border-input"
                                {...step1Form.register("email")}
                              />
                            </div>
                            {step1Form.formState.errors.email && (
                              <p className="text-xs text-red-500 font-medium">{step1Form.formState.errors.email.message}</p>
                            )}
                          </div>

                          <div className="space-y-2">
                            <label className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Alamat</label>
                            <div className="relative group">
                              <MapPin className="absolute left-4 top-3.5 h-4 w-4 text-muted-foreground group-focus-within:text-primary transition-colors" />
                              <Input 
                                placeholder="Masukkan alamat lengkap Anda (Opsional)" 
                                className="pl-11 h-12 bg-background/50 border-input"
                                {...step1Form.register("address")}
                              />
                            </div>
                            {step1Form.formState.errors.address && (
                              <p className="text-xs text-red-500 font-medium">{step1Form.formState.errors.address.message}</p>
                            )}
                          </div>
                        </div>
                      </motion.div>
                    )}

                    {step === 2 && (
                      <motion.div 
                        key="step2" 
                        initial={{ opacity: 0, x: -10 }} 
                        animate={{ opacity: 1, x: 0 }} 
                        exit={{ opacity: 0, x: 10 }}
                        className="space-y-6"
                      >
                        <div className="flex items-center gap-2 text-sm font-black text-foreground uppercase tracking-wider mb-2">
                          <Wrench className="h-4.5 w-4.5 text-primary" />
                          <span>PILIH LAYANAN</span>
                        </div>

                        <div className="grid md:grid-cols-3 gap-4">
                          {services.map((svc) => (
                            <div 
                              key={svc.id}
                              onClick={() => setSelectedService(svc as SelectedService)}
                              className={`border-2 rounded-2xl p-5 cursor-pointer transition-all duration-300 relative overflow-hidden ${
                                selectedService?.id === svc.id 
                                  ? "border-primary bg-primary/5 shadow-md scale-[1.02]" 
                                  : "border-border bg-card/50 hover:border-primary/40 hover:bg-muted/30"
                              }`}
                            >
                              <div className="flex justify-between items-start mb-3">
                                <span className="p-2 rounded-xl text-primary bg-primary/10">
                                  <Wrench className="h-5 w-5" />
                                </span>
                                {selectedService?.id === svc.id && (
                                  <span className="p-1 bg-primary text-primary-foreground rounded-full">
                                    <Check className="h-3 w-3" />
                                  </span>
                                )}
                              </div>
                              <h3 className="font-bold text-sm text-foreground mb-1">{svc.title}</h3>
                              <p className="text-xs text-muted-foreground line-clamp-3 leading-relaxed">{svc.description}</p>
                            </div>
                          ))}
                        </div>
                      </motion.div>
                    )}

                    {step === 3 && (
                      <motion.div 
                        key="step3" 
                        initial={{ opacity: 0, x: -10 }} 
                        animate={{ opacity: 1, x: 0 }} 
                        exit={{ opacity: 0, x: 10 }}
                        className="space-y-6"
                      >
                        <div className="flex items-center gap-2 text-sm font-black text-foreground uppercase tracking-wider mb-2">
                          <Calendar className="h-4.5 w-4.5 text-primary" />
                          <span>JADWAL & DATA KENDARAAN</span>
                        </div>

                        <div className="grid md:grid-cols-2 gap-5">
                          <div className="space-y-2">
                            <label className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Merk & Tipe Motor *</label>
                            <div className="relative group">
                              <Bike className="absolute left-4 top-3.5 h-4 w-4 text-muted-foreground group-focus-within:text-primary transition-colors" />
                              <VehicleInput
                                className="pl-11 h-12 bg-background/50 border-input"
                                {...step3Form.register("vehicle")}
                              />
                            </div>
                            {step3Form.formState.errors.vehicle && (
                              <p className="text-xs text-red-500 font-medium">{step3Form.formState.errors.vehicle.message}</p>
                            )}
                          </div>

                          <div className="space-y-2">
                            <label className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Plat Nomor (Opsional)</label>
                            <div className="relative group">
                              <PenTool className="absolute left-4 top-3.5 h-4 w-4 text-muted-foreground group-focus-within:text-primary transition-colors" />
                              <Input 
                                placeholder="Contoh: B 1234 ABC" 
                                className="pl-11 h-12 bg-background/50 border-input uppercase"
                                {...step3Form.register("plateNumber")}
                              />
                            </div>
                          </div>

                          <div className="space-y-2">
                            <label className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Tanggal & Jam Kedatangan *</label>
                            <div className="relative group">
                              <Calendar className="absolute left-4 top-3.5 h-4 w-4 text-muted-foreground group-focus-within:text-primary transition-colors" />
                              <Input 
                                type="datetime-local" 
                                className="pl-11 h-12 bg-background/50 border-input"
                                {...step3Form.register("scheduledAt")}
                              />
                            </div>
                            <QueueCapacity key={step3Values.scheduledAt?.slice(0, 10)} arrival={step3Values.scheduledAt} />
                            {step3Form.formState.errors.scheduledAt && (
                              <p className="text-xs text-red-500 font-medium">{step3Form.formState.errors.scheduledAt.message}</p>
                            )}
                          </div>
                        </div>

                        <div className="space-y-2">
                          <label className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Keluhan / Catatan *</label>
                          <Textarea 
                            placeholder="Jelaskan secara detail keluhan motor Anda (misal: rem belakang seret, oli rembes, dll)..." 
                            className="min-h-[120px] bg-background/50 border-input"
                            {...step3Form.register("complaint")}
                          />
                          {step3Form.formState.errors.complaint && (
                            <p className="text-xs text-red-500 font-medium">{step3Form.formState.errors.complaint.message}</p>
                          )}
                        </div>
                      </motion.div>
                    )}

                    {step === 4 && (
                      <motion.div 
                        key="step4" 
                        initial={{ opacity: 0, x: -10 }} 
                        animate={{ opacity: 1, x: 0 }} 
                        exit={{ opacity: 0, x: 10 }}
                        className="space-y-6"
                      >
                        <div className="flex items-center gap-2 text-sm font-black text-foreground uppercase tracking-wider mb-2">
                          <CheckCircle2 className="h-4.5 w-4.5 text-primary" />
                          <span>KONFIRMASI DATA BOOKING</span>
                        </div>

                        <p className="text-sm text-muted-foreground leading-relaxed">
                          Silakan tinjau kembali data di bawah ini dan data pada **Ringkasan Booking** sebelum menekan tombol konfirmasi untuk membuat pesanan servis Anda.
                        </p>

                        <div className="bg-muted/40 border border-border rounded-xl p-5 space-y-3.5 text-xs">
                          <div className="flex justify-between border-b pb-2">
                            <span className="font-semibold text-muted-foreground">Nama Lengkap</span>
                            <span className="font-bold text-foreground">{step1Values.custName}</span>
                          </div>
                          <div className="flex justify-between border-b pb-2">
                            <span className="font-semibold text-muted-foreground">WhatsApp</span>
                            <span className="font-bold text-foreground">{step1Values.custPhone}</span>
                          </div>
                          <div className="flex justify-between border-b pb-2">
                            <span className="font-semibold text-muted-foreground">Email</span>
                            <span className="font-bold text-foreground">{step1Values.email || "-"}</span>
                          </div>
                          <div className="flex justify-between border-b pb-2">
                            <span className="font-semibold text-muted-foreground">Motor</span>
                            <span className="font-bold text-foreground">{step3Values.vehicle}</span>
                          </div>
                          <div className="flex justify-between border-b pb-2">
                            <span className="font-semibold text-muted-foreground">Layanan Pilihan</span>
                            <span className="font-bold text-foreground">{selectedService?.title}</span>
                          </div>
                          <div className="flex justify-between border-b pb-2">
                            <span className="font-semibold text-muted-foreground">Tanggal & Waktu</span>
                            <span className="font-bold text-foreground">{formatScheduledDate(step3Values.scheduledAt)}</span>
                          </div>
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>

                  <div className="flex items-center justify-between border-t border-border pt-6 mt-8">
                    {step > 1 ? (
                      <Button
                        variant="outline"
                        onClick={handlePrevStep}
                        className="gap-2 h-11 px-5 text-xs font-bold rounded-xl"
                      >
                        Kembali
                      </Button>
                    ) : (
                      <Link href="/">
                        <Button 
                          variant="outline" 
                          className="h-11 px-5 text-xs font-bold rounded-xl"
                        >
                          Batal
                        </Button>
                      </Link>
                    )}

                    {step === 1 && (
                      <Button 
                        onClick={handleNextStep1} 
                        className="gap-2 h-11 px-5 text-xs font-bold rounded-xl"
                      >
                        <span>Selanjutnya</span>
                        <ArrowRight className="h-3.5 w-3.5" />
                      </Button>
                    )}

                    {step === 2 && (
                      <Button 
                        onClick={handleNextStep2} 
                        className="gap-2 h-11 px-5 text-xs font-bold rounded-xl"
                      >
                        <span>Selanjutnya</span>
                        <ArrowRight className="h-3.5 w-3.5" />
                      </Button>
                    )}

                    {step === 3 && (
                      <Button 
                        onClick={handleNextStep3} 
                        className="gap-2 h-11 px-5 text-xs font-bold rounded-xl"
                      >
                        <span>Selanjutnya</span>
                        <ArrowRight className="h-3.5 w-3.5" />
                      </Button>
                    )}

                    {step === 4 && (
                      <Button 
                        onClick={handleSubmitBooking} 
                        disabled={isSubmitting} 
                        className="gap-2 h-11 px-6 text-xs font-bold rounded-xl"
                      >
                        {isSubmitting ? (
                          <>
                            <Loader2 className="h-4.5 w-4.5 animate-spin" />
                            <span>Mengirim...</span>
                          </>
                        ) : (
                          <>
                            <span>Booking Sekarang</span>
                            <ArrowRight className="h-3.5 w-3.5" />
                          </>
                        )}
                      </Button>
                    )}
                  </div>
                </CardContent>
              </Card>
            </div>

            <div className="space-y-6">
              <Card className="border border-border bg-card shadow-sm rounded-2xl overflow-hidden">
                <div className="p-4 bg-muted/40 border-b border-border">
                  <h3 className="text-xs font-black uppercase tracking-wider text-foreground flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 text-primary" />
                    <span>RINGKASAN BOOKING</span>
                  </h3>
                </div>
                <CardContent className="p-5 space-y-4">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 text-[10px] uppercase font-bold text-muted-foreground tracking-wider">
                      <User className="h-3 w-3" />
                      <span>Nama Lengkap</span>
                    </div>
                    <p className="text-xs font-semibold text-foreground pl-5 truncate">{step1Values.custName || "-"}</p>
                  </div>

                  <div className="space-y-1">
                    <div className="flex items-center gap-2 text-[10px] uppercase font-bold text-muted-foreground tracking-wider">
                      <Phone className="h-3 w-3" />
                      <span>No. WhatsApp</span>
                    </div>
                    <p className="text-xs font-semibold text-foreground pl-5">{step1Values.custPhone || "-"}</p>
                  </div>

                  <div className="h-px bg-border border-t border-dashed" />

                  <div className="space-y-3">
                    <span className="text-[10px] uppercase font-black text-muted-foreground tracking-widest block">DATA KENDARAAN</span>
                    <div className="space-y-2 pl-2">
                      <div className="space-y-1">
                        <div className="flex items-center gap-1.5 text-[10px] font-bold text-muted-foreground">
                          <Bike className="h-3.5 w-3.5" />
                          <span>Motor</span>
                        </div>
                        <p className="text-xs font-semibold text-foreground pl-5">{step3Values.vehicle || "-"}</p>
                      </div>
                      <div className="space-y-1">
                        <div className="text-[10px] font-bold text-muted-foreground pl-5">
                          <span>Plat Nomor (Opsional)</span>
                        </div>
                        <p className="text-xs font-semibold text-foreground pl-5 uppercase">{step3Values.plateNumber || "-"}</p>
                      </div>
                    </div>
                  </div>

                  <div className="h-px bg-border border-t border-dashed" />

                  <div className="space-y-3">
                    <span className="text-[10px] uppercase font-black text-muted-foreground tracking-widest block font-bold">DETAIL SERVIS</span>
                    <div className="space-y-3 pl-2">
                      <div className="space-y-1">
                        <div className="flex items-center gap-1.5 text-[10px] font-bold text-muted-foreground">
                          <Wrench className="h-3.5 w-3.5" />
                          <span>Layanan</span>
                        </div>
                        <p className="text-xs font-semibold text-foreground pl-5">{selectedService?.title || "-"}</p>
                      </div>
                      <div className="flex items-center gap-1.5 text-[10px] font-bold text-muted-foreground">
                        <Calendar className="h-3.5 w-3.5" />
                        <span>Tanggal & Jam</span>
                      </div>
                      <p className="text-xs font-semibold text-foreground pl-5">{formatScheduledDate(step3Values.scheduledAt)}</p>
                      <div className="space-y-1">
                        <div className="text-[10px] font-bold text-muted-foreground pl-5">
                          <span>Keluhan / Catatan</span>
                        </div>
                        <p className="text-xs font-semibold text-foreground pl-5 line-clamp-3 leading-relaxed">{step3Values.complaint || "-"}</p>
                      </div>
                    </div>
                  </div>

                  <div className="h-px bg-border/80 border-t border-dashed" />

                  <div className="flex justify-between items-center pt-2">
                    <span className="text-xs font-bold text-foreground">Total</span>
                    <span className="text-sm font-black text-green-600 dark:text-green-400">GRATIS</span>
                  </div>

                  <div className="flex items-start gap-2 bg-muted/60 border border-border p-3 rounded-xl text-[10px] text-muted-foreground leading-relaxed mt-2">
                    <Info className="h-3.5 w-3.5 shrink-0 text-primary mt-0.5" />
                    <p>Anda tidak akan dikenakan biaya saat melakukan booking.</p>
                  </div>
                </CardContent>
              </Card>

              <Card className="border border-border bg-card shadow-sm rounded-2xl overflow-hidden">
                <div className="p-4 bg-muted/40 border-b border-border">
                  <h3 className="text-xs font-black uppercase tracking-wider text-foreground">
                    BUTUH BANTUAN?
                  </h3>
                </div>
                <CardContent className="p-5 space-y-3.5 text-xs font-medium">
                  <div className="flex items-center gap-3">
                    <Phone className="h-4 w-4 text-primary shrink-0" />
                    <span>{generalSettings.phone || "0812-3456-7890"}</span>
                  </div>
                  <div className="flex items-center gap-3">
                    <Calendar className="h-4 w-4 text-primary shrink-0" />
                    <span>
                      {generalSettings.days?.join(" - ") || "Senin - Sabtu"} ({generalSettings.openTime || "08:00"} - {generalSettings.closeTime || "17:00"} WIB)
                    </span>
                  </div>
                </CardContent>
              </Card>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
