"use client";

import React, { useState, useEffect, useCallback, Suspense } from "react";
import Link from "next/link";
import Script from "next/script";
import { useParams } from "next/navigation";
import {
  CheckCircle2,
  Calendar,
  Clock,
  Users,
  MapPin,
  Eye,
  UtensilsCrossed,
  Plus,
  Copy,
  Check,
  Printer,
  ArrowLeft,
  ShieldAlert,
  Loader2,
  AlertCircle,
  QrCode,
} from "lucide-react";
import { getKeteranganViewMeja, getLabelRuangan } from "@/components/DenahMeja";

interface MidtransSnapResult {
  order_id?: string;
  transaction_status?: string;
  status_code?: string;
  gross_amount?: string;
}

declare global {
  interface Window {
    snap?: {
      pay: (
        token: string,
        options?: {
          onSuccess?: (result: MidtransSnapResult) => void;
          onPending?: (result: MidtransSnapResult) => void;
          onError?: (result: MidtransSnapResult) => void;
          onClose?: () => void;
        },
      ) => void;
    };
  }
}

interface DetailMenuItem {
  id: string;
  jumlah: number;
  subtotal: number | string;
  catatanKhusus?: string | null;
  menu: {
    id: string;
    namaMenu: string;
    harga: number | string;
    fotoUrl?: string | null;
  };
}

interface ReservasiDetail {
  id: string;
  kodeBooking: string;
  namaPemesan: string;
  noHp: string;
  tanggal: string;
  jamMulai: string;
  jamSelesai: string;
  jumlahTamu: number;
  statusReservasi: string;
  statusPembayaran: string;
  totalBayar: number;
  catatan?: string | null;
  meja: {
    id: string;
    nomorMeja: string;
    kapasitas: number;
    ruangan: string;
    viewMeja?: string | null;
    lokasiArea?: string | null;
  };
  detailMenu: DetailMenuItem[];
}

const rupiah = new Intl.NumberFormat("id-ID", {
  style: "currency",
  currency: "IDR",
  maximumFractionDigits: 0,
});

const MIDTRANS_SNAP_JS_URL = "https://app.sandbox.midtrans.com/snap/snap.js";

async function ensureMidtransSnapLoaded(): Promise<void> {
  if (typeof window === "undefined") return;
  if (window.snap && typeof window.snap.pay === "function") return;

  const clientKey = process.env.NEXT_PUBLIC_MIDTRANS_CLIENT_KEY || "";

  await new Promise<void>((resolve, reject) => {
    const existingScript = document.querySelector<HTMLScriptElement>(
      `script[src="${MIDTRANS_SNAP_JS_URL}"]`,
    );

    const waitUntilReady = () => {
      const started = Date.now();
      const timer = window.setInterval(() => {
        if (window.snap && typeof window.snap.pay === "function") {
          window.clearInterval(timer);
          resolve();
        } else if (Date.now() - started > 8000) {
          window.clearInterval(timer);
          reject(
            new Error(
              "Popup pembayaran Midtrans Snap belum siap. Muat ulang halaman lalu coba kembali.",
            ),
          );
        }
      }, 100);
    };

    if (existingScript) {
      waitUntilReady();
      return;
    }

    const script = document.createElement("script");
    script.src = MIDTRANS_SNAP_JS_URL;
    script.setAttribute("data-client-key", clientKey);
    script.async = true;
    script.onload = () => waitUntilReady();
    script.onerror = () =>
      reject(new Error("Gagal memuat script Midtrans Snap Sandbox."));
    document.body.appendChild(script);
  });
}

function formatTanggalID(tglStr: string): string {
  const d = new Date(tglStr);
  if (isNaN(d.getTime())) return tglStr;
  return d.toLocaleDateString("id-ID", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

function formatJamWIB(jamStr: string): string {
  if (!jamStr) return "--:--";
  const d = new Date(jamStr);
  if (!isNaN(d.getTime())) {
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
  }
  return String(jamStr).slice(0, 5);
}

function parseCatatanMenu(raw?: string | null): {
  isAddon: boolean;
  catatanBersih: string;
} {
  if (!raw) return { isAddon: false, catatanBersih: "" };
  const addonMatch = raw.match(/^\[Add-On(?:\s*·\s*[^\]]+)?\]\s*(.*)$/i);
  if (addonMatch) {
    const sisa = (addonMatch[1] || "").trim();
    return {
      isAddon: true,
      catatanBersih: sisa === "Pesanan" ? "" : sisa,
    };
  }
  return { isAddon: false, catatanBersih: raw };
}

async function safeReadJson(res: Response) {
  const rawText = await res.text();
  if (!rawText || !rawText.trim()) {
    throw new Error(
      `Respons API kosong (HTTP ${res.status}). Pastikan file app/api/reservasi/[kode]/route.ts sudah berisi fungsi GET dan tersimpan.`,
    );
  }
  try {
    return JSON.parse(rawText);
  } catch {
    throw new Error(`Respons API bukan JSON valid (HTTP ${res.status}).`);
  }
}

function KontenStrukReservasi() {
  const params = useParams();
  const kode =
    typeof params?.kode === "string" ? decodeURIComponent(params.kode) : "";

  const [reservasi, setReservasi] = useState<ReservasiDetail | null>(null);
  const [viewerRole, setViewerRole] = useState<string | null>(null);
  const [isLoggedIn, setIsLoggedIn] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(true);
  const [errorLoad, setErrorLoad] = useState<string | null>(null);
  const [copiedKode, setCopiedKode] = useState<boolean>(false);

  // State pembayaran QRIS ulang jika reservasi masih BELUM_BAYAR
  const [payingQris, setPayingQris] = useState<boolean>(false);
  const [paymentMessage, setPaymentMessage] = useState<{
    type: "error" | "success";
    text: string;
  } | null>(null);

  const fetchDetailReservasi = useCallback(async () => {
    if (!kode) return;
    try {
      const res = await fetch(`/api/reservasi/${encodeURIComponent(kode)}`);
      const json = await safeReadJson(res);
      if (!res.ok || !json.success) {
        throw new Error(json.error || "Reservasi tidak ditemukan.");
      }
      setReservasi(json.data);
      if (json.viewer && json.viewer.userId) {
        setIsLoggedIn(true);
        setViewerRole(json.viewer.role || "PELANGGAN");
      } else {
        setIsLoggedIn(false);
        setViewerRole(null);
      }
      setErrorLoad(null);
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : "Gagal memuat detail reservasi.";
      setErrorLoad(msg);
    } finally {
      setLoading(false);
    }
  }, [kode]);

  useEffect(() => {
    fetchDetailReservasi();
  }, [fetchDetailReservasi]);

  // Simpan juga ke localStorage agar tamu tetap mudah menemukan struknya
  useEffect(() => {
    if (!reservasi?.kodeBooking) return;
    try {
      localStorage.setItem("elevenicious_last_booking", reservasi.kodeBooking);
    } catch {
      // Abaikan
    }
  }, [reservasi?.kodeBooking]);

  const handleBayarQrisSekarang = async () => {
    if (!reservasi) return;
    setPayingQris(true);
    setPaymentMessage(null);
    try {
      const snapRes = await fetch("/api/midtrans/snap", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "RESERVASI",
          kodeBooking: reservasi.kodeBooking,
          reservationId: reservasi.id,
        }),
      });
      const snapJson = await safeReadJson(snapRes);
      if (!snapRes.ok || !snapJson.success || !snapJson.data?.token) {
        throw new Error(
          snapJson.error || "Gagal membuat token pembayaran QRIS Midtrans.",
        );
      }

      const orderId: string = snapJson.data.orderId;
      await ensureMidtransSnapLoaded();
      if (!window.snap || typeof window.snap.pay !== "function") {
        throw new Error("Midtrans Snap belum siap.");
      }

      window.snap.pay(snapJson.data.token, {
        onSuccess: async (result) => {
          try {
            const confirmRes = await fetch("/api/midtrans/confirm", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                orderId: result?.order_id || orderId,
                mode: "RESERVASI",
                kodeBooking: reservasi.kodeBooking,
                reservationId: reservasi.id,
              }),
            });
            const confirmJson = await safeReadJson(confirmRes);
            if (!confirmRes.ok || !confirmJson.success) {
              throw new Error(
                confirmJson.error || "Gagal memverifikasi pembayaran.",
              );
            }
            if (confirmJson.data) {
              setReservasi(confirmJson.data);
            } else {
              await fetchDetailReservasi();
            }
            setPaymentMessage({
              type: "success",
              text: "Pembayaran QRIS berhasil! Status reservasi kini LUNAS.",
            });
          } catch (err: unknown) {
            const msg =
              err instanceof Error
                ? err.message
                : "Gagal memperbarui status pembayaran.";
            setPaymentMessage({ type: "error", text: msg });
          } finally {
            setPayingQris(false);
          }
        },
        onPending: () => {
          setPaymentMessage({
            type: "error",
            text: "Pembayaran QRIS masih berstatus pending.",
          });
          setPayingQris(false);
        },
        onError: () => {
          setPaymentMessage({
            type: "error",
            text: "Pembayaran QRIS gagal diproses oleh Midtrans.",
          });
          setPayingQris(false);
        },
        onClose: () => {
          setPayingQris(false);
        },
      });
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : "Gagal memulai pembayaran QRIS.";
      setPaymentMessage({ type: "error", text: msg });
      setPayingQris(false);
    }
  };

  const salinKodeBooking = () => {
    if (!reservasi?.kodeBooking) return;
    navigator.clipboard.writeText(reservasi.kodeBooking);
    setCopiedKode(true);
    setTimeout(() => setCopiedKode(false), 2000);
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-[#FFFDF7] flex flex-col items-center justify-center p-6">
        <Loader2 className="h-8 w-8 animate-spin text-amber-500 mb-3" />
        <p className="text-sm font-medium text-neutral-600">
          Memuat struk digital reservasi...
        </p>
      </div>
    );
  }

  if (errorLoad || !reservasi) {
    return (
      <div className="min-h-screen bg-[#FFFDF7] flex items-center justify-center p-6">
        <div className="max-w-md w-full rounded-2xl border border-neutral-200 bg-white p-6 text-center shadow-xs">
          <AlertCircle className="h-10 w-10 text-rose-500 mx-auto mb-3" />
          <h1 className="text-lg font-bold text-neutral-900">
            Data Reservasi Tidak Ditemukan
          </h1>
          <p className="mt-1.5 text-sm text-neutral-600">
            {errorLoad ||
              `Kode booking "${kode}" tidak terdaftar dalam sistem kami.`}
          </p>
          <div className="mt-5 flex justify-center gap-3">
            <Link
              href="/reservasi"
              className="rounded-xl bg-amber-500 px-4 py-2.5 text-sm font-semibold text-white hover:bg-amber-600 transition"
            >
              Buat Reservasi Baru
            </Link>
            <Link
              href="/"
              className="rounded-xl border border-neutral-300 px-4 py-2.5 text-sm font-semibold text-neutral-700 hover:bg-neutral-50 transition"
            >
              Ke Beranda
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const isLunas = reservasi.statusPembayaran === "LUNAS";
  const isAktif =
    reservasi.statusReservasi !== "DIBATALKAN" &&
    reservasi.statusReservasi !== "SELESAI";
  const bisaTambahAddon = isLunas && isAktif;
  const bisaBayarQris = !isLunas && isAktif && Number(reservasi.totalBayar) > 0;
  const viewMeja = getKeteranganViewMeja(reservasi.meja);
  const zonaRuangan = getLabelRuangan(reservasi.meja.ruangan);

  const dashboardHref =
    viewerRole === "ADMIN"
      ? "/admin"
      : viewerRole === "STAF"
        ? "/staff/dashboard"
        : "/dashboard";

  return (
    <div className="min-h-screen bg-[#FFFDF7] text-neutral-900 py-5 px-3 sm:py-8 sm:px-6 print:bg-white print:py-0 print:px-0">
      <Script
        src={MIDTRANS_SNAP_JS_URL}
        data-client-key={process.env.NEXT_PUBLIC_MIDTRANS_CLIENT_KEY || ""}
        strategy="afterInteractive"
      />

      <div className="mx-auto max-w-3xl space-y-5">
        {/* Bar Navigasi Atas (sejajar penuh dengan kartu struk, disembunyikan saat print) */}
        <div className="flex w-full items-center justify-between gap-3 print:hidden">
          {isLoggedIn ? (
            <Link
              href={dashboardHref}
              className="inline-flex items-center gap-1.5 rounded-xl border border-neutral-300 bg-white px-3.5 py-2 text-xs font-semibold text-neutral-700 hover:border-amber-400 hover:text-amber-700 transition"
            >
              <ArrowLeft className="h-4 w-4" />
              <span>Dashboard Saya</span>
            </Link>
          ) : (
            <Link
              href="/"
              className="inline-flex items-center gap-1.5 rounded-xl border border-neutral-300 bg-white px-3.5 py-2 text-xs font-semibold text-neutral-700 hover:border-amber-400 hover:text-amber-700 transition"
            >
              <ArrowLeft className="h-4 w-4" />
              <span>Kembali ke Beranda</span>
            </Link>
          )}

          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-neutral-300 bg-white px-3.5 py-2 text-xs font-semibold text-neutral-700 hover:bg-neutral-50 transition cursor-pointer"
          >
            <Printer className="h-4 w-4" />
            <span>Cetak Struk</span>
          </button>
        </div>

        {/* Notifikasi Pembayaran QRIS */}
        {paymentMessage && (
          <div
            className={`rounded-xl border p-4 text-xs font-medium flex items-center gap-2 print:hidden ${
              paymentMessage.type === "success"
                ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                : "border-rose-200 bg-rose-50 text-rose-700"
            }`}
          >
            {paymentMessage.type === "success" ? (
              <CheckCircle2 className="h-4 w-4 shrink-0" />
            ) : (
              <AlertCircle className="h-4 w-4 shrink-0" />
            )}
            <span>{paymentMessage.text}</span>
          </div>
        )}

        {/* Kartu Struk Digital Reservasi */}
        <article className="rounded-2xl border border-neutral-200 bg-white shadow-sm overflow-hidden print:shadow-none print:border-neutral-300">
          {/* Header Status Pembayaran */}
          <div
            className={`border-b border-neutral-100 px-6 py-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${
              isLunas ? "bg-emerald-50/70" : "bg-amber-50/80"
            }`}
          >
            <div className="flex items-start sm:items-center gap-3">
              <div
                className={`h-11 w-11 rounded-xl text-white flex items-center justify-center shrink-0 ${
                  isLunas ? "bg-emerald-600" : "bg-amber-500"
                }`}
              >
                {isLunas ? (
                  <CheckCircle2 className="h-6 w-6" />
                ) : (
                  <Clock className="h-6 w-6" />
                )}
              </div>
              <div>
                <p
                  className={`text-xs font-semibold ${
                    isLunas ? "text-emerald-700" : "text-amber-700"
                  }`}
                >
                  Struk Digital Resmi · Elevenicious
                </p>
                <h1 className="text-xl font-extrabold text-neutral-900">
                  {isLunas ? "Reservasi Terkonfirmasi" : "Menunggu Pembayaran"}
                </h1>
              </div>
            </div>

            <div className="flex items-center gap-3 self-start sm:self-center">
              <span
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-extrabold tracking-wide ${
                  isLunas
                    ? "bg-emerald-600 text-white"
                    : "bg-amber-100 text-amber-800"
                }`}
              >
                {isLunas ? (
                  <CheckCircle2 className="h-3.5 w-3.5" />
                ) : (
                  <Clock className="h-3.5 w-3.5" />
                )}
                {isLunas ? "LUNAS (PAID)" : "BELUM BAYAR"}
              </span>
            </div>
          </div>

          {/* Kode Booking Banner */}
          <div className="px-6 py-4 bg-neutral-50/70 border-b border-neutral-100 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <span className="text-xs text-neutral-500">
                Kode Booking Anda
              </span>
              <p className="font-mono text-lg font-extrabold text-neutral-900 tracking-wider">
                {reservasi.kodeBooking}
              </p>
            </div>
            <button
              type="button"
              onClick={salinKodeBooking}
              className="inline-flex items-center gap-1.5 self-start sm:self-center rounded-lg border border-neutral-200 bg-white px-3 py-1.5 text-xs font-semibold text-neutral-700 hover:bg-neutral-50 transition print:hidden"
            >
              {copiedKode ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-600" />
                  <span className="text-emerald-700">Tersalin</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  <span>Salin Kode</span>
                </>
              )}
            </button>
          </div>

          {/* Informasi Pemesan, Jadwal, dan Meja + View */}
          <div className="p-4 sm:p-6 space-y-6">
            {/* Kartu Pembayaran QRIS Utama (khusus status BELUM BAYAR agar menonjol & nyaman di layar HP) */}
            {bisaBayarQris && (
              <div className="rounded-2xl border-2 border-amber-300 bg-gradient-to-br from-amber-50 via-white to-amber-50/70 p-4 sm:p-5 print:hidden">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="flex flex-col sm:flex-row items-center sm:items-start gap-3.5 text-center sm:text-left">
                    <div className="h-20 w-20 sm:h-16 sm:w-16 rounded-2xl bg-white border-2 border-amber-200 shadow-xs flex flex-col items-center justify-center shrink-0">
                      <QrCode className="h-11 w-11 sm:h-9 sm:w-9 text-neutral-900" />
                      <span className="text-[9px] font-extrabold tracking-widest text-amber-700 uppercase mt-0.5">
                        QRIS
                      </span>
                    </div>
                    <div className="space-y-1">
                      <span className="inline-block rounded-md bg-neutral-900 px-2 py-0.5 text-[10px] font-bold tracking-wide text-white">
                        MENUNGGU PEMBAYARAN QRIS
                      </span>
                      <p className="text-base sm:text-lg font-extrabold text-neutral-900">
                        Total Tagihan:{" "}
                        <span className="text-amber-600 tabular-nums">
                          {rupiah.format(Number(reservasi.totalBayar))}
                        </span>
                      </p>
                      <p className="text-xs text-neutral-600 leading-relaxed">
                        Scan via GoPay, ShopeePay, OVO, DANA, atau Mobile
                        Banking. Status langsung menjadi <strong>LUNAS</strong>{" "}
                        otomatis.
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={payingQris}
                    onClick={handleBayarQrisSekarang}
                    className="w-full sm:w-auto min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl bg-amber-500 px-5 py-3 text-sm font-bold text-white shadow-md shadow-amber-500/20 hover:bg-amber-600 disabled:opacity-50 transition cursor-pointer shrink-0"
                  >
                    {payingQris ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        Membuka QRIS...
                      </>
                    ) : (
                      <>
                        <QrCode className="h-4 w-4" />
                        Bayar via QRIS Sekarang
                      </>
                    )}
                  </button>
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-5 text-sm">
              {/* Info Pemesan & Jadwal */}
              <div className="space-y-3">
                <h2 className="text-xs font-bold text-neutral-500 uppercase tracking-wider">
                  Detail Pemesan &amp; Jadwal
                </h2>
                <div className="space-y-2">
                  <div>
                    <p className="text-xs text-neutral-500">Nama Pemesan</p>
                    <p className="font-bold text-neutral-900">
                      {reservasi.namaPemesan}
                    </p>
                    <p className="text-xs text-neutral-600 tabular-nums">
                      {reservasi.noHp}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 text-neutral-800 pt-1">
                    <Calendar className="h-4 w-4 text-amber-600 shrink-0" />
                    <span className="font-medium">
                      {formatTanggalID(reservasi.tanggal)}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 text-neutral-800">
                    <Clock className="h-4 w-4 text-amber-600 shrink-0" />
                    <span className="font-medium tabular-nums">
                      {formatJamWIB(reservasi.jamMulai)} –{" "}
                      {formatJamWIB(reservasi.jamSelesai)} WIB
                    </span>
                  </div>
                  <div className="flex items-center gap-2 text-neutral-800">
                    <Users className="h-4 w-4 text-amber-600 shrink-0" />
                    <span className="font-medium tabular-nums">
                      {reservasi.jumlahTamu} Tamu
                    </span>
                  </div>
                </div>
              </div>

              {/* Info Meja, Zona & View */}
              <div className="space-y-3">
                <h2 className="text-xs font-bold text-neutral-500 uppercase tracking-wider">
                  Lokasi Meja &amp; Ruangan
                </h2>
                <div className="rounded-xl border border-amber-200/80 bg-amber-50/50 p-4 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-neutral-600">
                      Nomor Meja
                    </span>
                    <span className="text-base font-extrabold text-neutral-900">
                      Meja {reservasi.meja.nomorMeja}
                    </span>
                  </div>
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-xs text-neutral-600 shrink-0">
                      Zona Ruangan
                    </span>
                    <span className="text-xs font-bold text-neutral-900 text-right">
                      {zonaRuangan}
                    </span>
                  </div>
                  <div className="flex items-start justify-between gap-2 pt-2 border-t border-amber-200/60">
                    <span className="text-xs text-neutral-600 inline-flex items-center gap-1 shrink-0">
                      <Eye className="h-3.5 w-3.5 text-amber-600" />
                      View Meja
                    </span>
                    <span className="text-xs font-semibold text-amber-800 text-right inline-flex items-center gap-1">
                      <MapPin className="h-3.5 w-3.5 shrink-0" />
                      {viewMeja}
                    </span>
                  </div>
                </div>

                {reservasi.catatan && (
                  <p className="text-xs text-neutral-600">
                    <span className="font-semibold text-neutral-800">
                      Catatan Reservasi:
                    </span>{" "}
                    {reservasi.catatan}
                  </p>
                )}
              </div>
            </div>

            {/* Daftar Menu Pesanan */}
            <div className="border-t border-neutral-100 pt-5">
              <div className="flex items-center justify-between gap-2 mb-3">
                <h2 className="text-sm font-bold text-neutral-900 flex items-center gap-2">
                  <UtensilsCrossed className="h-4 w-4 text-amber-600" />
                  Daftar Menu Pesanan
                </h2>
                <span className="text-xs text-neutral-500 tabular-nums">
                  {reservasi.detailMenu.length} item baris
                </span>
              </div>

              {reservasi.detailMenu.length === 0 ? (
                <div className="rounded-xl border border-dashed border-neutral-200 py-5 px-4 text-center text-xs text-neutral-500">
                  Belum ada menu yang dipesan.
                </div>
              ) : (
                <div className="divide-y divide-neutral-100 rounded-xl border border-neutral-200/80 overflow-hidden">
                  {reservasi.detailMenu.map((item) => {
                    const { isAddon, catatanBersih } = parseCatatanMenu(
                      item.catatanKhusus,
                    );
                    return (
                      <div
                        key={item.id}
                        className="flex items-start justify-between gap-3 px-4 py-3 bg-white text-sm"
                      >
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="font-semibold text-neutral-900">
                              <span className="tabular-nums text-amber-700 mr-1.5">
                                {item.jumlah}×
                              </span>
                              {item.menu?.namaMenu}
                            </p>
                            {isAddon && (
                              <span className="rounded-md bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-amber-800">
                                Add-On
                              </span>
                            )}
                          </div>
                          {catatanBersih && (
                            <p className="text-xs text-neutral-500 mt-0.5">
                              Catatan: {catatanBersih}
                            </p>
                          )}
                        </div>
                        <span className="font-bold text-neutral-900 tabular-nums shrink-0">
                          {rupiah.format(Number(item.subtotal))}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Total Pembayaran */}
              <div className="mt-4 flex items-center justify-between rounded-xl bg-neutral-900 px-5 py-4 text-white">
                <div>
                  <p className="text-xs text-neutral-300">
                    Total Pembayaran ({isLunas ? "Lunas" : "Tagihan Aktif"})
                  </p>
                  <p
                    className={`text-[11px] font-medium ${
                      isLunas ? "text-emerald-300" : "text-amber-300"
                    }`}
                  >
                    {isLunas
                      ? "Sudah terverifikasi lunas termasuk konfirmasi meja & add-on"
                      : "Selesaikan via QRIS Midtrans atau bayar di kasir restoran saat tiba"}
                  </p>
                </div>
                <span className="text-xl font-extrabold tabular-nums">
                  {rupiah.format(Number(reservasi.totalBayar))}
                </span>
              </div>
            </div>

            {/* Aturan Pembatalan (No-Cancel Policy) & Tombol Add-On / QRIS */}
            <div className="border-t border-neutral-100 pt-5 space-y-4 print:hidden">
              {isLunas && (
                <div className="rounded-xl border border-neutral-200 bg-neutral-50 px-4 py-3 flex items-start gap-2.5 text-xs text-neutral-600">
                  <ShieldAlert className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
                  <div>
                    <span className="font-bold text-neutral-800">
                      Kebijakan No-Cancel:
                    </span>{" "}
                    Reservasi yang sudah berstatus <strong>LUNAS</strong> tidak
                    dapat dibatalkan. Anda dapat menambahkan menu baru melalui
                    tombol <strong>Tambah Menu (Add-On)</strong> dengan meja dan
                    jam yang tetap terkunci.
                  </div>
                </div>
              )}

              <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
                {!isLunas && reservasi.statusReservasi !== "DIBATALKAN" ? (
                  <p className="text-xs text-neutral-500">
                    Ingin melunasi sekarang atau membayar di meja kasir nanti?
                  </p>
                ) : (
                  <div className="text-xs text-neutral-400">
                    Tunjukkan kode booking ini kepada resepsionis saat tiba.
                  </div>
                )}

                <div className="flex flex-col sm:flex-row flex-wrap items-stretch sm:items-center justify-end gap-2.5 w-full sm:w-auto">
                  <Link
                    href="/reservasi"
                    className="w-full sm:w-auto inline-flex items-center justify-center rounded-xl border border-neutral-300 bg-white px-4 py-3 text-sm font-semibold text-neutral-700 hover:bg-neutral-50 hover:border-neutral-400 transition"
                  >
                    Buat Reservasi Lain
                  </Link>

                  {bisaBayarQris && (
                    <button
                      type="button"
                      disabled={payingQris}
                      onClick={handleBayarQrisSekarang}
                      className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl bg-amber-500 px-5 py-3 text-sm font-bold text-white shadow-sm hover:bg-amber-600 disabled:opacity-50 transition cursor-pointer"
                    >
                      {payingQris ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" />
                          Membuka QRIS...
                        </>
                      ) : (
                        <>
                          <QrCode className="h-4 w-4" />
                          Bayar Sekarang via QRIS
                        </>
                      )}
                    </button>
                  )}

                  {bisaTambahAddon && (
                    <Link
                      href={`/reservasi?mode=addon&reservationId=${encodeURIComponent(
                        reservasi.id,
                      )}`}
                      className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl bg-amber-500 px-5 py-3 text-sm font-bold text-white shadow-sm hover:bg-amber-600 transition"
                    >
                      <Plus className="h-4 w-4" />
                      Tambah Menu (Add-On)
                    </Link>
                  )}
                </div>
              </div>
            </div>
          </div>
        </article>
      </div>
    </div>
  );
}

export default function HalamanDetailStrukReservasi() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-[#FFFDF7] flex flex-col items-center justify-center p-6">
          <Loader2 className="h-8 w-8 animate-spin text-amber-500 mb-3" />
          <p className="text-sm font-medium text-neutral-600">
            Memuat struk digital reservasi...
          </p>
        </div>
      }
    >
      <KontenStrukReservasi />
    </Suspense>
  );
}
