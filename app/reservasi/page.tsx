"use client";

import React, {
  useState,
  useEffect,
  useMemo,
  useCallback,
  Suspense,
} from "react";
import Link from "next/link";
import Script from "next/script";
import { useRouter, useSearchParams } from "next/navigation";
import { Baloo_2, Poppins } from "next/font/google";
import {
  Calendar,
  Clock,
  Users,
  UtensilsCrossed,
  User,
  Phone,
  QrCode,
  ArrowLeft,
  Plus,
  Minus,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Receipt,
  MapPin,
  Search,
  Star,
  Banknote,
  Lock,
  Eye,
} from "lucide-react";
import DenahMeja, {
  type MejaFloorplanItem,
  getKeteranganViewMeja,
  getLabelRuangan,
} from "@/components/DenahMeja";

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

const baloo = Baloo_2({
  subsets: ["latin"],
  weight: ["600", "700", "800"],
  variable: "--font-baloo",
});
const poppins = Poppins({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-poppins",
});

interface MenuItem {
  id: string;
  namaMenu: string;
  harga: number;
  fotoUrl?: string | null;
  deskripsi?: string | null;
  isPopuler: boolean;
  kategori: string;
}

interface CartItem {
  menu: MenuItem;
  jumlah: number;
  catatanKhusus: string;
}

interface ReservasiAwalData {
  id: string;
  kodeBooking: string;
  namaPemesan: string;
  noHp: string;
  mejaId: string;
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
  detailMenu: {
    id: string;
    jumlah: number;
    subtotal: number | string;
    menu: {
      id: string;
      namaMenu: string;
      harga: number | string;
    };
  }[];
}

// Daftar lengkap pilihan jam setiap 30 menit
// Jam Kedatangan: 10:00 s/d 21:00 WIB
const SLOT_JAM_DATANG: string[] = [];
for (let h = 10; h <= 21; h++) {
  const hh = String(h).padStart(2, "0");
  SLOT_JAM_DATANG.push(`${hh}:00`);
  if (h < 21) {
    SLOT_JAM_DATANG.push(`${hh}:30`);
  }
}

// Daftar pilihan jam selesai setiap 30 menit (10:30 s/d 22:00 WIB)
const SLOT_JAM_TUTUP: string[] = [];
for (let h = 10; h <= 22; h++) {
  const hh = String(h).padStart(2, "0");
  if (h > 10) SLOT_JAM_TUTUP.push(`${hh}:00`);
  if (h < 22) SLOT_JAM_TUTUP.push(`${hh}:30`);
}

function keMenit(jamStr: string): number {
  const [h, m] = jamStr.split(":").map(Number);
  return h * 60 + (m || 0);
}

function defaultJamSelesai(jamMulaiStr: string): string {
  const targetMenit = Math.min(keMenit(jamMulaiStr) + 120, 22 * 60);
  const hh = String(Math.floor(targetMenit / 60)).padStart(2, "0");
  const mm = String(targetMenit % 60).padStart(2, "0");
  return `${hh}:${mm}`;
}

function extractTanggalISO(tglStr: string): string {
  const d = new Date(tglStr);
  if (!isNaN(d.getTime())) return d.toISOString().split("T")[0];
  return String(tglStr).slice(0, 10);
}

function extractJamHHMM(jamStr: string): string {
  if (!jamStr) return "12:00";
  const d = new Date(jamStr);
  if (!isNaN(d.getTime())) {
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
  }
  return String(jamStr).slice(0, 5);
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

function KontenHalamanReservasi() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const modeQuery = (searchParams.get("mode") || "").toLowerCase();
  const reservationIdQuery = (searchParams.get("reservationId") || "").trim();
  const isAddonMode = modeQuery === "addon" && Boolean(reservationIdQuery);

  // State Mode Add-On
  const [reservasiAwal, setReservasiAwal] = useState<ReservasiAwalData | null>(
    null,
  );
  const [loadingAddonInit, setLoadingAddonInit] = useState<boolean>(false);
  const [errorAddonInit, setErrorAddonInit] = useState<string | null>(null);

  // State Jadwal & Tamu
  const [tanggal, setTanggal] = useState<string>("");
  const [minTanggal, setMinTanggal] = useState<string>("");
  const [jam, setJam] = useState<string>("12:00");
  const [jamSelesai, setJamSelesai] = useState<string>("14:00");
  const [jumlahTamu, setJumlahTamu] = useState<number>(2);

  // State Meja Real-Time
  const [daftarMeja, setDaftarMeja] = useState<MejaFloorplanItem[]>([]);
  const [loadingMeja, setLoadingMeja] = useState<boolean>(true);
  const [errorMeja, setErrorMeja] = useState<string | null>(null);
  const [selectedMejaId, setSelectedMejaId] = useState<string>("");

  // State Katalog Menu & Keranjang Pre-Order / Add-On
  const [daftarMenu, setDaftarMenu] = useState<MenuItem[]>([]);
  const [loadingMenu, setLoadingMenu] = useState<boolean>(true);
  const [kategoriAktif, setKategoriAktif] = useState<string>("SEMUA");
  const [kataCariMenu, setKataCariMenu] = useState<string>("");
  const [keranjang, setKeranjang] = useState<Record<string, CartItem>>({});
  const [brokenImages, setBrokenImages] = useState<Record<string, boolean>>({});

  // State Data Diri Tamu & Metode Pembayaran
  const [namaPemesan, setNamaPemesan] = useState<string>("");
  const [noHp, setNoHp] = useState<string>("");
  const [catatanReservasi, setCatatanReservasi] = useState<string>("");
  const [metodeBayar, setMetodeBayar] = useState<"QRIS" | "KASIR">("QRIS");

  // State Riwayat LocalStorage, Submit & Pending Midtrans
  const [riwayatBookingLokal, setRiwayatBookingLokal] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [verifyingPayment, setVerifyingPayment] = useState<boolean>(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [pendingQris, setPendingQris] = useState<{
    kodeBooking: string;
    snapToken: string;
    orderId: string;
  } | null>(null);

  // Inisialisasi tanggal default & riwayat kode booking dari localStorage
  useEffect(() => {
    const hariIni = new Date();
    const besok = new Date();
    besok.setDate(hariIni.getDate() + 1);
    setMinTanggal(hariIni.toISOString().split("T")[0]);
    if (!isAddonMode) {
      setTanggal((prev) => prev || besok.toISOString().split("T")[0]);
    }

    try {
      const savedList = localStorage.getItem("elevenicious_bookings");
      if (savedList) {
        const parsed = JSON.parse(savedList);
        if (Array.isArray(parsed)) {
          setRiwayatBookingLokal(parsed.slice(0, 3));
        }
      }
    } catch {
      // Abaikan jika localStorage tidak tersedia
    }
  }, [isAddonMode]);

  // Jika mode=addon, muat data reservasi awal dan kunci jadwal, meja, & pemesan
  useEffect(() => {
    if (!isAddonMode || !reservationIdQuery) {
      setReservasiAwal(null);
      setErrorAddonInit(null);
      return;
    }

    let aktif = true;
    async function loadReservasiAwal() {
      setLoadingAddonInit(true);
      setErrorAddonInit(null);
      try {
        const res = await fetch(
          `/api/reservasi?reservationId=${encodeURIComponent(reservationIdQuery)}`,
        );
        const json = await res.json();
        if (!res.ok || !json.success || !json.data) {
          throw new Error(json.error || "Data reservasi awal tidak ditemukan.");
        }

        const data: ReservasiAwalData = json.data;
        if (data.statusReservasi === "DIBATALKAN") {
          throw new Error(
            "Reservasi ini sudah dibatalkan sehingga tidak dapat menambah menu.",
          );
        }
        if (data.statusReservasi === "SELESAI") {
          throw new Error(
            "Reservasi ini sudah selesai dan tidak dapat menerima add-on baru.",
          );
        }

        if (!aktif) return;
        setReservasiAwal(data);
        setTanggal(extractTanggalISO(data.tanggal));
        setJam(extractJamHHMM(data.jamMulai));
        setJamSelesai(extractJamHHMM(data.jamSelesai));
        setJumlahTamu(data.jumlahTamu);
        setSelectedMejaId(data.mejaId);
        setNamaPemesan(data.namaPemesan);
        setNoHp(data.noHp);
        setCatatanReservasi(data.catatan || "");
        setMetodeBayar("QRIS");
        setLoadingMeja(false);
      } catch (err: unknown) {
        if (aktif) {
          const msg =
            err instanceof Error
              ? err.message
              : "Gagal memuat data reservasi awal.";
          setErrorAddonInit(msg);
        }
      } finally {
        if (aktif) setLoadingAddonInit(false);
      }
    }

    loadReservasiAwal();
    return () => {
      aktif = false;
    };
  }, [isAddonMode, reservationIdQuery]);

  // Muat katalog menu publik
  useEffect(() => {
    let aktif = true;
    async function loadMenu() {
      setLoadingMenu(true);
      try {
        const res = await fetch("/api/menu");
        const json = await res.json();
        if (aktif && res.ok && json.success) {
          setDaftarMenu(json.data || []);
        }
      } catch {
        // Silent fallback
      } finally {
        if (aktif) setLoadingMenu(false);
      }
    }
    loadMenu();
    return () => {
      aktif = false;
    };
  }, []);

  // Opsi jam selesai hanya menampilkan jam yang lebih besar dari jam kedatangan
  const opsiJamSelesai = useMemo(() => {
    const filtered = SLOT_JAM_TUTUP.filter((s) => keMenit(s) > keMenit(jam));
    if (jamSelesai && !filtered.includes(jamSelesai)) {
      return [jamSelesai, ...filtered];
    }
    return filtered;
  }, [jam, jamSelesai]);

  const handleUbahJamDatang = (jamBaru: string) => {
    if (isAddonMode) return;
    setJam(jamBaru);
    if (keMenit(jamSelesai) <= keMenit(jamBaru)) {
      setJamSelesai(defaultJamSelesai(jamBaru));
    }
  };

  // Sinkronisasi ketersediaan meja real-time saat tanggal / jam berubah (hanya mode reservasi baru)
  useEffect(() => {
    if (isAddonMode) {
      setLoadingMeja(false);
      return;
    }
    let aktif = true;
    async function loadMejaTersedia() {
      if (!tanggal || !jam || !jamSelesai) return;
      setLoadingMeja(true);
      setErrorMeja(null);
      try {
        const res = await fetch(
          `/api/meja/tersedia?tanggal=${encodeURIComponent(tanggal)}&jam=${encodeURIComponent(jam)}&jamSelesai=${encodeURIComponent(jamSelesai)}`,
        );
        const json = await res.json();
        if (!res.ok || !json.success) {
          throw new Error(json.error || "Gagal memuat ketersediaan meja.");
        }
        if (aktif) {
          const list: MejaFloorplanItem[] = json.data?.meja || [];
          setDaftarMeja(list);
          setSelectedMejaId((prevId) => {
            if (!prevId) return "";
            const masihValid = list.find(
              (m) =>
                m.id === prevId && m.isTersedia && m.kapasitas >= jumlahTamu,
            );
            return masihValid ? prevId : "";
          });
        }
      } catch (err: unknown) {
        if (aktif) {
          const msg =
            err instanceof Error ? err.message : "Gagal memuat data meja.";
          setErrorMeja(msg);
        }
      } finally {
        if (aktif) setLoadingMeja(false);
      }
    }
    loadMejaTersedia();
  }, [tanggal, jam, jamSelesai, jumlahTamu, isAddonMode]);

  const daftarKategori = useMemo(() => {
    const unik = Array.from(new Set(daftarMenu.map((m) => m.kategori)));
    return ["SEMUA", ...unik];
  }, [daftarMenu]);

  const menuTersaring = useMemo(() => {
    return daftarMenu.filter((m) => {
      const cocokKategori =
        kategoriAktif === "SEMUA" || m.kategori === kategoriAktif;
      const cocokCari =
        !kataCariMenu.trim() ||
        m.namaMenu.toLowerCase().includes(kataCariMenu.toLowerCase());
      return cocokKategori && cocokCari;
    });
  }, [daftarMenu, kategoriAktif, kataCariMenu]);

  const mejaTerpilih = useMemo(() => {
    if (isAddonMode && reservasiAwal?.meja) {
      return {
        ...reservasiAwal.meja,
        isTersedia: true,
      };
    }
    return daftarMeja.find((m) => m.id === selectedMejaId) || null;
  }, [isAddonMode, reservasiAwal, daftarMeja, selectedMejaId]);

  const itemKeranjang = useMemo(() => Object.values(keranjang), [keranjang]);

  const totalBayar = useMemo(
    () =>
      itemKeranjang.reduce(
        (sum, item) => sum + item.menu.harga * item.jumlah,
        0,
      ),
    [itemKeranjang],
  );

  const totalQtyMenu = useMemo(
    () => itemKeranjang.reduce((sum, item) => sum + item.jumlah, 0),
    [itemKeranjang],
  );

  const ubahQtyMenu = (menu: MenuItem, delta: number) => {
    setKeranjang((prev) => {
      const existing = prev[menu.id];
      const nextQty = (existing?.jumlah || 0) + delta;
      if (nextQty <= 0) {
        const copy = { ...prev };
        delete copy[menu.id];
        return copy;
      }
      return {
        ...prev,
        [menu.id]: {
          menu,
          jumlah: nextQty,
          catatanKhusus: existing?.catatanKhusus || "",
        },
      };
    });
  };

  const ubahCatatanMenu = (menuId: string, catatan: string) => {
    setKeranjang((prev) => {
      if (!prev[menuId]) return prev;
      return {
        ...prev,
        [menuId]: {
          ...prev[menuId],
          catatanKhusus: catatan,
        },
      };
    });
  };

  const simpanRiwayatLokal = (kodeBooking: string) => {
    try {
      localStorage.setItem("elevenicious_last_booking", kodeBooking);
      const existingRaw = localStorage.getItem("elevenicious_bookings");
      const existingArr: string[] = existingRaw ? JSON.parse(existingRaw) : [];
      const updatedArr = [
        kodeBooking,
        ...existingArr.filter((k) => k !== kodeBooking),
      ].slice(0, 10);
      localStorage.setItem("elevenicious_bookings", JSON.stringify(updatedArr));
    } catch {
      // Abaikan jika browser memblokir storage
    }
  };

  const bukaPopupMidtrans = useCallback(
    async ({
      snapToken,
      orderId,
      mode,
      kodeBooking,
      reservationId,
      itemsPayload,
    }: {
      snapToken: string;
      orderId: string;
      mode: "RESERVASI" | "ADDON";
      kodeBooking: string;
      reservationId?: string;
      itemsPayload?: {
        menuId: string;
        jumlah: number;
        catatanKhusus?: string;
      }[];
    }) => {
      await ensureMidtransSnapLoaded();
      if (!window.snap || typeof window.snap.pay !== "function") {
        throw new Error("Midtrans Snap belum tersedia di browser.");
      }

      window.snap.pay(snapToken, {
        onSuccess: async (result) => {
          setVerifyingPayment(true);
          setSubmitError(null);
          try {
            const confirmRes = await fetch("/api/midtrans/confirm", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                orderId: result?.order_id || orderId,
                mode,
                kodeBooking,
                reservationId,
                items: itemsPayload,
              }),
            });
            const confirmJson = await confirmRes.json();
            if (!confirmRes.ok || !confirmJson.success) {
              throw new Error(
                confirmJson.error ||
                  "Pembayaran berhasil, namun sinkronisasi database gagal.",
              );
            }
            setPendingQris(null);
            router.push(`/reservasi/${encodeURIComponent(kodeBooking)}`);
          } catch (err: unknown) {
            const msg =
              err instanceof Error
                ? err.message
                : "Gagal memverifikasi pembayaran QRIS.";
            setSubmitError(msg);
          } finally {
            setVerifyingPayment(false);
          }
        },
        onPending: () => {
          setSubmitError(
            "Pembayaran QRIS masih berstatus menunggu (pending). Selesaikan scan QRIS atau cek status pada halaman struk.",
          );
          if (mode === "RESERVASI") {
            router.push(`/reservasi/${encodeURIComponent(kodeBooking)}`);
          }
        },
        onError: () => {
          setSubmitError(
            "Pembayaran QRIS gagal diproses oleh Midtrans. Silakan coba lagi.",
          );
        },
        onClose: () => {
          if (mode === "RESERVASI") {
            setPendingQris({ kodeBooking, snapToken, orderId });
            setSubmitError(
              `Popup QRIS ditutup sebelum pembayaran selesai. Kode booking ${kodeBooking} masih menunggu pembayaran.`,
            );
          } else {
            setSubmitError(
              "Popup pembayaran Add-On ditutup. Menu tambahan belum disimpan.",
            );
          }
        },
      });
    },
    [router],
  );

  const handleBayarDanKonfirmasi = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError(null);

    // ------------------------------------------------------------------
    // ALUR 1: MODE TAMBAH MENU (ADD-ON) DENGAN MEJA & JAM TERKUNCI
    // ------------------------------------------------------------------
    if (isAddonMode) {
      if (!reservasiAwal) {
        setSubmitError("Data reservasi awal tidak ditemukan.");
        return;
      }
      if (itemKeranjang.length === 0 || totalBayar <= 0) {
        setSubmitError("Pilih minimal 1 item menu tambahan terlebih dahulu.");
        return;
      }

      setSubmitting(true);
      try {
        const itemsPayload = itemKeranjang.map((item) => ({
          menuId: item.menu.id,
          jumlah: item.jumlah,
          catatanKhusus: item.catatanKhusus.trim() || undefined,
        }));

        const snapRes = await fetch("/api/midtrans/snap", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            mode: "ADDON",
            reservationId: reservasiAwal.id,
            kodeBooking: reservasiAwal.kodeBooking,
            items: itemsPayload,
          }),
        });
        const snapJson = await snapRes.json();
        if (!snapRes.ok || !snapJson.success || !snapJson.data?.token) {
          throw new Error(
            snapJson.error || "Gagal membuat transaksi QRIS Add-On.",
          );
        }

        await bukaPopupMidtrans({
          snapToken: snapJson.data.token,
          orderId: snapJson.data.orderId,
          mode: "ADDON",
          kodeBooking: reservasiAwal.kodeBooking,
          reservationId: reservasiAwal.id,
          itemsPayload,
        });
      } catch (err: unknown) {
        const msg =
          err instanceof Error
            ? err.message
            : "Terjadi kesalahan saat memproses Add-On QRIS.";
        setSubmitError(msg);
      } finally {
        setSubmitting(false);
      }
      return;
    }

    // ------------------------------------------------------------------
    // ALUR 2: MODE RESERVASI BARU (QRIS MIDTRANS SNAP ATAU KASIR OFFLINE)
    // ------------------------------------------------------------------
    if (!selectedMejaId) {
      setSubmitError("Silakan pilih meja pada denah ruangan terlebih dahulu.");
      return;
    }
    if (!namaPemesan.trim()) {
      setSubmitError("Nama lengkap pemesan wajib diisi.");
      return;
    }
    if (!noHp.trim() || noHp.trim().length < 8) {
      setSubmitError("Nomor HP / WhatsApp yang valid wajib diisi.");
      return;
    }
    if (
      metodeBayar === "QRIS" &&
      (itemKeranjang.length === 0 || totalBayar <= 0)
    ) {
      setSubmitError(
        'Pembayaran QRIS Midtrans membutuhkan minimal 1 menu pre-order. Pilih menu atau gunakan opsi "Bayar Offline di Kasir (Saat Tiba)".',
      );
      return;
    }

    setSubmitting(true);
    try {
      // Jika sudah ada booking tertunda dari popup QRIS yang ditutup sebelumnya, buka ulang Snap-nya
      if (metodeBayar === "QRIS" && pendingQris) {
        await bukaPopupMidtrans({
          snapToken: pendingQris.snapToken,
          orderId: pendingQris.orderId,
          mode: "RESERVASI",
          kodeBooking: pendingQris.kodeBooking,
        });
        return;
      }

      const payload = {
        namaPemesan: namaPemesan.trim(),
        noHp: noHp.trim(),
        mejaId: selectedMejaId,
        tanggal,
        jam,
        jamSelesai,
        jumlahTamu,
        catatan: catatanReservasi.trim() || null,
        metodePembayaran: metodeBayar,
        items: itemKeranjang.map((item) => ({
          menuId: item.menu.id,
          jumlah: item.jumlah,
          catatanKhusus: item.catatanKhusus.trim() || undefined,
        })),
      };

      const res = await fetch("/api/reservasi", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(
          json.error || "Gagal memproses reservasi. Silakan coba lagi.",
        );
      }

      const kodeBooking: string = json.data?.kodeBooking;
      const reservationId: string = json.data?.id;
      if (!kodeBooking) {
        throw new Error("Kode booking tidak diterima dari server.");
      }

      simpanRiwayatLokal(kodeBooking);

      if (metodeBayar === "KASIR") {
        router.push(`/reservasi/${encodeURIComponent(kodeBooking)}`);
        return;
      }

      // Generate Midtrans Snap Token (QRIS)
      const snapRes = await fetch("/api/midtrans/snap", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "RESERVASI",
          kodeBooking,
          reservationId,
        }),
      });

      const snapJson = await snapRes.json();
      if (!snapRes.ok || !snapJson.success || !snapJson.data?.token) {
        throw new Error(
          snapJson.error || "Gagal membuat token pembayaran QRIS Midtrans.",
        );
      }

      setPendingQris({
        kodeBooking,
        snapToken: snapJson.data.token,
        orderId: snapJson.data.orderId,
      });

      await bukaPopupMidtrans({
        snapToken: snapJson.data.token,
        orderId: snapJson.data.orderId,
        mode: "RESERVASI",
        kodeBooking,
        reservationId,
      });
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : "Terjadi kesalahan pada server.";
      setSubmitError(msg);
    } finally {
      setSubmitting(false);
    }
  };

  const handleBatalkanPending = async () => {
    if (!pendingQris) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      await fetch(
        `/api/reservasi/${encodeURIComponent(pendingQris.kodeBooking)}/cancel`,
        { method: "PATCH" },
      );
      setPendingQris(null);
      setSubmitError(null);
    } catch {
      setSubmitError("Gagal membatalkan booking sementara.");
    } finally {
      setSubmitting(false);
    }
  };

  if (isAddonMode && loadingAddonInit) {
    return (
      <div
        className={`${baloo.variable} ${poppins.variable} min-h-screen bg-[#FFFDF7] flex flex-col items-center justify-center p-6`}
        style={{ fontFamily: "var(--font-poppins), system-ui, sans-serif" }}
      >
        <Loader2 className="h-8 w-8 animate-spin text-amber-500 mb-3" />
        <p className="text-sm font-medium text-neutral-600">
          Memuat data reservasi awal untuk pesanan Add-On...
        </p>
      </div>
    );
  }

  if (isAddonMode && (errorAddonInit || !reservasiAwal)) {
    return (
      <div
        className={`${baloo.variable} ${poppins.variable} min-h-screen bg-[#FFFDF7] flex items-center justify-center p-6`}
        style={{ fontFamily: "var(--font-poppins), system-ui, sans-serif" }}
      >
        <div className="max-w-md w-full rounded-2xl border border-neutral-200 bg-white p-6 text-center shadow-xs">
          <AlertCircle className="h-10 w-10 text-rose-500 mx-auto mb-3" />
          <h1 className="text-lg font-bold text-neutral-900">
            Mode Tambah Menu (Add-On) Tidak Tersedia
          </h1>
          <p className="mt-1.5 text-sm text-neutral-600">
            {errorAddonInit || "Reservasi yang dipilih tidak ditemukan."}
          </p>
          <div className="mt-5 flex flex-col sm:flex-row justify-center gap-3">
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

  return (
    <div
      className={`${baloo.variable} ${poppins.variable} min-h-screen bg-[#FFFDF7] text-neutral-900`}
      style={{ fontFamily: "var(--font-poppins), system-ui, sans-serif" }}
    >
      {/* Midtrans Snap Sandbox Script */}
      <Script
        src={MIDTRANS_SNAP_JS_URL}
        data-client-key={process.env.NEXT_PUBLIC_MIDTRANS_CLIENT_KEY || ""}
        strategy="afterInteractive"
      />

      {/* Top Bar Navigasi Publik */}
      <header className="sticky top-0 z-40 border-b border-amber-100 bg-[#FFFDF7]/95 backdrop-blur-xs">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 h-16 flex items-center justify-between gap-6">
          <Link
            href="/"
            className="flex items-center gap-2.5 whitespace-nowrap shrink-0"
          >
            <div className="flex h-8 w-8 items-center justify-center rounded-2xl bg-amber-500 p-1.5 shadow-sm">
              <svg
                viewBox="0 0 100 100"
                fill="none"
                xmlns="http://www.w3.org/2000/svg"
                className="h-full w-full"
                aria-hidden="true"
              >
                <g fill="#FFFFFF">
                  <path d="M35 18V38C35 41.5 37.5 44 41 45V80H45V45C48.5 44 51 41.5 51 38V18H48V34H46V18H44V34H42V18H39V34H37V18H35Z" />
                  <path d="M36 40L26 47V53L36 46V40Z" />
                </g>
                <g fill="#FFFFFF">
                  <path d="M57 18H62V42L68 56C68 68 63 80 57 80V18Z" />
                  <path d="M57 40L48 47V53L57 46V40Z" />
                </g>
              </svg>
            </div>
            <span className="font-[family-name:var(--font-baloo)] text-xl font-extrabold tracking-tight text-neutral-900 leading-none">
              Eleven<span className="text-amber-500">icious</span>
            </span>
          </Link>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-neutral-600">
            <Link
              href="/"
              className="hover:text-neutral-900 transition-colors whitespace-nowrap"
            >
              Beranda
            </Link>
            <Link
              href="/reservasi"
              className="text-amber-600 font-semibold whitespace-nowrap"
            >
              Reservasi Meja
            </Link>
            <Link
              href="/login"
              className="hover:text-neutral-900 transition-colors whitespace-nowrap"
            >
              Masuk / Login
            </Link>
          </nav>

          <Link
            href={
              isAddonMode && reservasiAwal
                ? `/reservasi/${encodeURIComponent(reservasiAwal.kodeBooking)}`
                : "/"
            }
            className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-semibold text-neutral-700 hover:text-neutral-900 whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="h-4 w-4" />
            <span>{isAddonMode ? "Kembali ke Struk" : "Kembali"}</span>
          </Link>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-3.5 sm:px-6 pt-6 pb-28 lg:py-10">
        {/* Banner Info Khusus Mode Add-On */}
        {isAddonMode && reservasiAwal && (
          <div className="mb-6 rounded-2xl border border-amber-300 bg-amber-50/90 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-xs">
            <div className="flex items-start gap-3">
              <div className="h-10 w-10 rounded-xl bg-amber-500 text-white flex items-center justify-center shrink-0">
                <Lock className="h-5 w-5" />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-md bg-amber-600 px-2 py-0.5 text-[11px] font-bold uppercase tracking-wider text-white">
                    Mode Tambah Menu (Add-On)
                  </span>
                  <span className="font-mono text-xs font-bold text-amber-900">
                    {reservasiAwal.kodeBooking}
                  </span>
                </div>
                <p className="mt-1 text-xs sm:text-sm text-neutral-800 leading-relaxed">
                  Pesanan tambahan ini terhubung dengan{" "}
                  <strong>Meja {reservasiAwal.meja.nomorMeja}</strong> (
                  {getLabelRuangan(reservasiAwal.meja.ruangan)}) pada{" "}
                  <strong>{tanggal}</strong> pukul{" "}
                  <strong className="tabular-nums">
                    {jam}–{jamSelesai} WIB
                  </strong>
                  . Nomor meja, tanggal, dan jam kedatangan terkunci otomatis.
                </p>
              </div>
            </div>

            <Link
              href={`/reservasi/${encodeURIComponent(reservasiAwal.kodeBooking)}`}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-amber-300 bg-white px-4 py-2 text-xs font-semibold text-amber-800 hover:bg-amber-100/60 transition whitespace-nowrap shrink-0"
            >
              <Receipt className="h-3.5 w-3.5" />
              Lihat Detail Reservasi
            </Link>
          </div>
        )}

        {/* Heading Halaman */}
        <div className="mb-8 flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div className="max-w-2xl">
            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-neutral-900">
              {isAddonMode
                ? "Tambah Menu Pesanan (Add-On)"
                : "Pesan Meja & Menu Favorit Anda"}
            </h1>
            <p className="mt-1.5 text-sm text-neutral-600">
              {isAddonMode
                ? "Pilih menu tambahan yang diinginkan lalu selesaikan pembayaran QRIS. Tagihan hanya menghitung item tambahan baru."
                : "Pilih jadwal kedatangan, tentukan posisi meja favorit pada denah interaktif, pre-order menu, dan bayar praktis via QRIS Midtrans atau di kasir."}
            </p>
          </div>

          {/* Akses Cepat Lacak Booking dari LocalStorage */}
          {!isAddonMode && riwayatBookingLokal.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="text-neutral-500 font-medium inline-flex items-center gap-1">
                <Receipt className="h-3.5 w-3.5 text-amber-600" />
                Reservasi terakhir:
              </span>
              {riwayatBookingLokal.map((kode) => (
                <Link
                  key={kode}
                  href={`/reservasi/${encodeURIComponent(kode)}`}
                  className="font-mono font-semibold text-amber-700 hover:text-amber-800 underline underline-offset-2"
                >
                  {kode}
                </Link>
              ))}
            </div>
          )}
        </div>

        {/* Form Utama 2 Kolom */}
        <form
          onSubmit={handleBayarDanKonfirmasi}
          className="grid grid-cols-1 lg:grid-cols-12 gap-7 items-start"
        >
          {/* Kolom Kiri (Langkah 1 - 4) */}
          <div className="lg:col-span-8 space-y-6">
            {/* LANGKAH 1: Tanggal, Jam, dan Jumlah Tamu */}
            <section
              className={`rounded-2xl border p-4 sm:p-6 shadow-xs ${
                isAddonMode
                  ? "border-amber-200 bg-neutral-50/80"
                  : "border-neutral-200/90 bg-white"
              }`}
            >
              <div className="flex items-center justify-between gap-2 mb-4">
                <div className="flex items-center gap-2.5">
                  <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-amber-500 text-xs font-bold text-white tabular-nums">
                    1
                  </span>
                  <div>
                    <h2 className="text-base sm:text-lg font-bold text-neutral-900">
                      Jadwal Kunjungan &amp; Jumlah Tamu
                    </h2>
                    <p className="text-xs text-neutral-500">
                      {isAddonMode
                        ? "Jadwal dikunci mengikuti reservasi awal Anda."
                        : "Restoran buka setiap hari pukul 10:00–22:00 WIB."}
                    </p>
                  </div>
                </div>
                {isAddonMode && (
                  <span className="inline-flex items-center gap-1 rounded-lg bg-neutral-200/80 px-2.5 py-1 text-[11px] font-semibold text-neutral-700 shrink-0">
                    <Lock className="h-3 w-3" />
                    Terkunci
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div>
                  <label
                    htmlFor="tanggal"
                    className="block text-xs font-semibold text-neutral-700 mb-1.5"
                  >
                    Tanggal Kedatangan
                  </label>
                  <div className="relative">
                    <Calendar className="h-4 w-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="tanggal"
                      type="date"
                      required
                      disabled={isAddonMode}
                      readOnly={isAddonMode}
                      min={!isAddonMode ? minTanggal || undefined : undefined}
                      value={tanggal}
                      onChange={(e) => {
                        if (!isAddonMode) setTanggal(e.target.value);
                      }}
                      className={`w-full rounded-xl border pl-9 pr-3 py-2.5 text-sm font-medium focus:outline-none ${
                        isAddonMode
                          ? "border-neutral-200 bg-neutral-100 text-neutral-600 cursor-not-allowed"
                          : "border-neutral-300 bg-white text-neutral-900 focus:border-amber-500 focus:ring-2 focus:ring-amber-500/20"
                      }`}
                    />
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="jam"
                    className="block text-xs font-semibold text-neutral-700 mb-1.5"
                  >
                    Jam Kedatangan
                  </label>
                  <div className="relative">
                    <Clock className="h-4 w-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <select
                      id="jam"
                      disabled={isAddonMode}
                      value={jam}
                      onChange={(e) => handleUbahJamDatang(e.target.value)}
                      className={`w-full rounded-xl border pl-9 pr-3 py-2.5 text-sm font-medium tabular-nums focus:outline-none ${
                        isAddonMode
                          ? "border-neutral-200 bg-neutral-100 text-neutral-600 cursor-not-allowed"
                          : "border-neutral-300 bg-white text-neutral-900 focus:border-amber-500 focus:ring-2 focus:ring-amber-500/20"
                      }`}
                    >
                      {!SLOT_JAM_DATANG.includes(jam) && (
                        <option value={jam}>{jam} WIB</option>
                      )}
                      {SLOT_JAM_DATANG.map((slot) => (
                        <option key={slot} value={slot}>
                          {slot} WIB
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="jamSelesai"
                    className="block text-xs font-semibold text-neutral-700 mb-1.5"
                  >
                    Jam Selesai
                  </label>
                  <div className="relative">
                    <Clock className="h-4 w-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <select
                      id="jamSelesai"
                      disabled={isAddonMode}
                      value={jamSelesai}
                      onChange={(e) => {
                        if (!isAddonMode) setJamSelesai(e.target.value);
                      }}
                      className={`w-full rounded-xl border pl-9 pr-3 py-2.5 text-sm font-medium tabular-nums focus:outline-none ${
                        isAddonMode
                          ? "border-neutral-200 bg-neutral-100 text-neutral-600 cursor-not-allowed"
                          : "border-neutral-300 bg-white text-neutral-900 focus:border-amber-500 focus:ring-2 focus:ring-amber-500/20"
                      }`}
                    >
                      {opsiJamSelesai.map((slot) => (
                        <option key={slot} value={slot}>
                          {slot} WIB
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="jumlahTamu"
                    className="block text-xs font-semibold text-neutral-700 mb-1.5"
                  >
                    Jumlah Tamu
                  </label>
                  <div className="relative">
                    <Users className="h-4 w-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="jumlahTamu"
                      type="number"
                      min={1}
                      max={12}
                      required
                      disabled={isAddonMode}
                      readOnly={isAddonMode}
                      value={jumlahTamu}
                      onChange={(e) => {
                        if (!isAddonMode) {
                          setJumlahTamu(
                            Math.max(1, Number(e.target.value) || 1),
                          );
                        }
                      }}
                      className={`w-full rounded-xl border pl-9 pr-3 py-2.5 text-sm font-medium tabular-nums focus:outline-none ${
                        isAddonMode
                          ? "border-neutral-200 bg-neutral-100 text-neutral-600 cursor-not-allowed"
                          : "border-neutral-300 bg-white text-neutral-900 focus:border-amber-500 focus:ring-2 focus:ring-amber-500/20"
                      }`}
                    />
                  </div>
                </div>
              </div>
            </section>

            {/* LANGKAH 2: Denah Grafis Ruangan & Pemilihan Meja */}
            <section
              className={`rounded-2xl border p-4 sm:p-6 shadow-xs ${
                isAddonMode
                  ? "border-amber-200 bg-neutral-50/80"
                  : "border-neutral-200/90 bg-white"
              }`}
            >
              <div className="flex items-center justify-between gap-2 mb-4">
                <div className="flex items-center gap-2.5">
                  <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-amber-500 text-xs font-bold text-white tabular-nums">
                    2
                  </span>
                  <div>
                    <h2 className="text-base sm:text-lg font-bold text-neutral-900">
                      {isAddonMode
                        ? "Meja Reservasi Anda (Terkunci)"
                        : "Pilih Ruangan & Denah Meja"}
                    </h2>
                    <p className="text-xs text-neutral-500">
                      {isAddonMode
                        ? "Menu tambahan akan disajikan langsung ke meja reservasi awal."
                        : "Pilih zona Non-Smoking atau Smoking, lalu klik meja yang masih tersedia."}
                    </p>
                  </div>
                </div>
                {isAddonMode && (
                  <span className="inline-flex items-center gap-1 rounded-lg bg-neutral-200/80 px-2.5 py-1 text-[11px] font-semibold text-neutral-700 shrink-0">
                    <Lock className="h-3 w-3" />
                    Terkunci
                  </span>
                )}
              </div>

              {isAddonMode && reservasiAwal ? (
                <div className="rounded-xl border border-amber-300 bg-amber-50/80 px-4 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-start sm:items-center gap-3">
                    <div className="h-10 w-10 rounded-xl bg-amber-500 text-white flex items-center justify-center shrink-0">
                      <Lock className="h-5 w-5" />
                    </div>
                    <div>
                      <p className="text-sm font-bold text-neutral-900">
                        Meja {reservasiAwal.meja.nomorMeja} ·{" "}
                        {getLabelRuangan(reservasiAwal.meja.ruangan)}
                      </p>
                      <p className="text-xs text-neutral-700 flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-0.5">
                        <span className="inline-flex items-center gap-1">
                          <Eye className="h-3.5 w-3.5 text-amber-600" />
                          {getKeteranganViewMeja(reservasiAwal.meja)}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">
                          Kapasitas {reservasiAwal.meja.kapasitas} kursi
                        </span>
                      </p>
                    </div>
                  </div>
                  <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-800 whitespace-nowrap">
                    <CheckCircle2 className="h-4 w-4 text-amber-600" />
                    Sesuai Booking Awal
                  </span>
                </div>
              ) : errorMeja ? (
                <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700 flex items-center gap-2">
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  <span>{errorMeja}</span>
                </div>
              ) : (
                <DenahMeja
                  daftarMeja={daftarMeja}
                  selectedMejaId={selectedMejaId}
                  onSelectMeja={(meja) => setSelectedMejaId(meja.id)}
                  jumlahTamu={jumlahTamu}
                  loading={loadingMeja}
                />
              )}
            </section>

            {/* LANGKAH 3: Pilih Menu Makanan & Minuman */}
            <section className="rounded-2xl border border-neutral-200/90 bg-white p-4 sm:p-6 shadow-xs">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
                <div className="flex items-center gap-2.5">
                  <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-amber-500 text-xs font-bold text-white tabular-nums">
                    3
                  </span>
                  <div>
                    <h2 className="text-base sm:text-lg font-bold text-neutral-900">
                      {isAddonMode
                        ? "Pilih Menu Tambahan (Add-On)"
                        : "Pre-Order Menu Makanan & Minuman"}
                    </h2>
                    <p className="text-xs text-neutral-500">
                      {isAddonMode
                        ? "Pilih hanya hidangan baru yang ingin ditambahkan ke meja Anda."
                        : "Hidangan disiapkan hangat saat Anda tiba di restoran."}
                    </p>
                  </div>
                </div>

                {/* Search Menu */}
                <div className="relative w-full sm:w-56">
                  <Search className="h-4 w-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    placeholder="Cari nama menu..."
                    value={kataCariMenu}
                    onChange={(e) => setKataCariMenu(e.target.value)}
                    className="w-full rounded-xl border border-neutral-200 bg-neutral-50 pl-9 pr-3 py-2 text-xs text-neutral-900 focus:border-amber-500 focus:bg-white focus:outline-none"
                  />
                </div>
              </div>

              {/* Tab Filter Kategori */}
              <div className="flex items-center gap-1.5 overflow-x-auto pb-3 mb-4 border-b border-neutral-100">
                {daftarKategori.map((kat) => (
                  <button
                    key={kat}
                    type="button"
                    onClick={() => setKategoriAktif(kat)}
                    className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition whitespace-nowrap shrink-0 ${
                      kategoriAktif === kat
                        ? "bg-neutral-900 text-white"
                        : "bg-neutral-100 text-neutral-600 hover:bg-neutral-200"
                    }`}
                  >
                    {kat === "SEMUA" ? "Semua Menu" : kat}
                  </button>
                ))}
              </div>

              {/* Grid Katalog Menu */}
              {loadingMenu ? (
                <div className="py-10 text-center text-sm text-neutral-500">
                  <Loader2 className="h-5 w-5 animate-spin mx-auto mb-2 text-amber-500" />
                  Memuat katalog menu...
                </div>
              ) : menuTersaring.length === 0 ? (
                <div className="py-10 text-center text-sm text-neutral-500">
                  Menu yang dicari tidak ditemukan.
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {menuTersaring.map((menu) => {
                    const qty = keranjang[menu.id]?.jumlah || 0;
                    const showFallbackImg =
                      !menu.fotoUrl || brokenImages[menu.id];

                    return (
                      <div
                        key={menu.id}
                        className={`flex flex-col justify-between rounded-xl border p-3.5 transition ${
                          qty > 0
                            ? "border-amber-400 bg-amber-50/40"
                            : "border-neutral-200 bg-white hover:border-neutral-300"
                        }`}
                      >
                        <div className="flex gap-3.5">
                          <div className="h-20 w-20 rounded-xl overflow-hidden bg-amber-50 border border-neutral-100 shrink-0 flex items-center justify-center">
                            {showFallbackImg ? (
                              <UtensilsCrossed className="h-6 w-6 text-amber-500" />
                            ) : (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img
                                src={menu.fotoUrl!}
                                alt={menu.namaMenu}
                                referrerPolicy="no-referrer"
                                onError={() =>
                                  setBrokenImages((prev) => ({
                                    ...prev,
                                    [menu.id]: true,
                                  }))
                                }
                                className="h-full w-full object-cover"
                              />
                            )}
                          </div>

                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 text-[11px] text-neutral-500">
                              <span>{menu.kategori}</span>
                              {menu.isPopuler && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="inline-flex items-center gap-0.5 text-amber-700 font-semibold">
                                    <Star className="h-3 w-3 fill-amber-500 text-amber-500" />
                                    Favorit
                                  </span>
                                </>
                              )}
                            </div>
                            <h3 className="text-sm font-bold text-neutral-900 leading-snug mt-0.5">
                              {menu.namaMenu}
                            </h3>
                            {menu.deskripsi && (
                              <p className="text-xs text-neutral-500 line-clamp-2 mt-1">
                                {menu.deskripsi}
                              </p>
                            )}
                          </div>
                        </div>

                        <div className="mt-3 pt-2.5 border-t border-neutral-100 flex items-center justify-between gap-2">
                          <span className="text-sm font-bold text-neutral-900 tabular-nums">
                            {rupiah.format(menu.harga)}
                          </span>

                          {qty === 0 ? (
                            <button
                              type="button"
                              onClick={() => ubahQtyMenu(menu, 1)}
                              className="inline-flex items-center gap-1 rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-600 transition cursor-pointer"
                            >
                              <Plus className="h-3.5 w-3.5" />
                              Tambah
                            </button>
                          ) : (
                            <div className="inline-flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => ubahQtyMenu(menu, -1)}
                                className="h-7 w-7 rounded-lg border border-neutral-300 bg-white flex items-center justify-center text-neutral-700 hover:bg-neutral-100 cursor-pointer"
                                aria-label="Kurangi jumlah"
                              >
                                <Minus className="h-3.5 w-3.5" />
                              </button>
                              <span className="w-5 text-center text-sm font-bold text-neutral-900 tabular-nums">
                                {qty}
                              </span>
                              <button
                                type="button"
                                onClick={() => ubahQtyMenu(menu, 1)}
                                className="h-7 w-7 rounded-lg bg-amber-500 text-white flex items-center justify-center hover:bg-amber-600 cursor-pointer"
                                aria-label="Tambah jumlah"
                              >
                                <Plus className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          )}
                        </div>

                        {qty > 0 && (
                          <input
                            type="text"
                            placeholder="Catatan khusus (mis. tidak pedas, es sedikit)"
                            value={keranjang[menu.id]?.catatanKhusus || ""}
                            onChange={(e) =>
                              ubahCatatanMenu(menu.id, e.target.value)
                            }
                            className="mt-2.5 w-full rounded-lg border border-amber-200 bg-white px-2.5 py-1.5 text-xs text-neutral-800 placeholder:text-neutral-400 focus:border-amber-500 focus:outline-none"
                          />
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* LANGKAH 4: Data Diri Pemesan */}
            <section
              className={`rounded-2xl border p-4 sm:p-6 shadow-xs ${
                isAddonMode
                  ? "border-amber-200 bg-neutral-50/80"
                  : "border-neutral-200/90 bg-white"
              }`}
            >
              <div className="flex items-center justify-between gap-2 mb-4">
                <div className="flex items-center gap-2.5">
                  <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-amber-500 text-xs font-bold text-white tabular-nums">
                    4
                  </span>
                  <div>
                    <h2 className="text-base sm:text-lg font-bold text-neutral-900">
                      Data Diri Pemesan
                    </h2>
                    <p className="text-xs text-neutral-500">
                      {isAddonMode
                        ? "Data pemesan otomatis mengikuti reservasi awal."
                        : "Digunakan untuk identifikasi kedatangan dan kode booking Anda."}
                    </p>
                  </div>
                </div>
                {isAddonMode && (
                  <span className="inline-flex items-center gap-1 rounded-lg bg-neutral-200/80 px-2.5 py-1 text-[11px] font-semibold text-neutral-700 shrink-0">
                    <Lock className="h-3 w-3" />
                    Terkunci
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label
                    htmlFor="namaPemesan"
                    className="block text-xs font-semibold text-neutral-700 mb-1.5"
                  >
                    Nama Lengkap Pemesan{" "}
                    {!isAddonMode && <span className="text-rose-500">*</span>}
                  </label>
                  <div className="relative">
                    <User className="h-4 w-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="namaPemesan"
                      type="text"
                      required
                      disabled={isAddonMode}
                      readOnly={isAddonMode}
                      placeholder="Contoh: Budi Santoso"
                      value={namaPemesan}
                      onChange={(e) => setNamaPemesan(e.target.value)}
                      className={`w-full rounded-xl border pl-9 pr-3 py-2.5 text-sm placeholder:text-neutral-400 focus:outline-none ${
                        isAddonMode
                          ? "border-neutral-200 bg-neutral-100 text-neutral-600 cursor-not-allowed"
                          : "border-neutral-300 bg-white text-neutral-900 focus:border-amber-500 focus:ring-2 focus:ring-amber-500/20"
                      }`}
                    />
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="noHp"
                    className="block text-xs font-semibold text-neutral-700 mb-1.5"
                  >
                    Nomor HP / WhatsApp{" "}
                    {!isAddonMode && <span className="text-rose-500">*</span>}
                  </label>
                  <div className="relative">
                    <Phone className="h-4 w-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="noHp"
                      type="tel"
                      required
                      disabled={isAddonMode}
                      readOnly={isAddonMode}
                      placeholder="Contoh: 081234567890"
                      value={noHp}
                      onChange={(e) => setNoHp(e.target.value)}
                      className={`w-full rounded-xl border pl-9 pr-3 py-2.5 text-sm tabular-nums placeholder:text-neutral-400 focus:outline-none ${
                        isAddonMode
                          ? "border-neutral-200 bg-neutral-100 text-neutral-600 cursor-not-allowed"
                          : "border-neutral-300 bg-white text-neutral-900 focus:border-amber-500 focus:ring-2 focus:ring-amber-500/20"
                      }`}
                    />
                  </div>
                </div>
              </div>

              {!isAddonMode && (
                <div className="mt-4">
                  <label
                    htmlFor="catatanReservasi"
                    className="block text-xs font-semibold text-neutral-700 mb-1.5"
                  >
                    Catatan Tambahan (Opsional)
                  </label>
                  <textarea
                    id="catatanReservasi"
                    rows={2}
                    placeholder="Misal: Minta kursi bayi, perayaan ulang tahun, atau alergi makanan tertentu"
                    value={catatanReservasi}
                    onChange={(e) => setCatatanReservasi(e.target.value)}
                    className="w-full rounded-xl border border-neutral-300 bg-white px-3.5 py-2.5 text-sm text-neutral-900 placeholder:text-neutral-400 focus:border-amber-500 focus:outline-none focus:ring-2 focus:ring-amber-500/20"
                  />
                </div>
              )}
            </section>
          </div>

          {/* Kolom Kanan: Ringkasan & Pembayaran Midtrans QRIS / Kasir */}
          <aside
            id="bagian-pembayaran"
            className="lg:col-span-4 lg:sticky lg:top-24 scroll-mt-20"
          >
            <div className="rounded-2xl border border-neutral-200 bg-white p-4 sm:p-6 shadow-sm space-y-5">
              <div>
                <h2 className="text-lg font-extrabold text-neutral-900">
                  {isAddonMode
                    ? "Ringkasan Add-On Menu"
                    : "Ringkasan & Pembayaran"}
                </h2>
                <p className="text-xs text-neutral-500 mt-0.5">
                  {isAddonMode
                    ? "Total hanya menghitung item tambahan yang baru dipilih."
                    : metodeBayar === "KASIR"
                      ? "Booking dikunci sekarang, pelunasan tagihan dilakukan di kasir restoran."
                      : "Bayar via QRIS Midtrans (Sandbox) untuk konfirmasi LUNAS otomatis."}
                </p>
              </div>

              {/* Detail Jadwal & Meja Terpilih */}
              <div className="space-y-2.5 text-sm border-y border-neutral-100 py-4">
                {isAddonMode && reservasiAwal && (
                  <div className="flex justify-between gap-2">
                    <span className="text-neutral-500">Kode Booking</span>
                    <span className="font-mono font-bold text-amber-700">
                      {reservasiAwal.kodeBooking}
                    </span>
                  </div>
                )}
                <div className="flex justify-between gap-2">
                  <span className="text-neutral-500">Jadwal</span>
                  <span className="font-semibold text-neutral-900 text-right tabular-nums">
                    {tanggal || "..."} · {jam} – {jamSelesai} WIB
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-neutral-500">Jumlah Tamu</span>
                  <span className="font-semibold text-neutral-900 tabular-nums">
                    {jumlahTamu} orang
                  </span>
                </div>
                <div className="flex justify-between items-start gap-2">
                  <span className="text-neutral-500">Meja</span>
                  {mejaTerpilih ? (
                    <div className="text-right">
                      <p className="font-bold text-neutral-900">
                        Meja {mejaTerpilih.nomorMeja}
                      </p>
                      <p className="text-xs text-neutral-500">
                        {getLabelRuangan(mejaTerpilih.ruangan)}
                      </p>
                      <p className="text-xs text-amber-700 font-medium inline-flex items-center justify-end gap-1 mt-0.5">
                        <MapPin className="h-3 w-3 shrink-0" />
                        {getKeteranganViewMeja(mejaTerpilih)}
                      </p>
                    </div>
                  ) : (
                    <span className="text-xs font-medium text-rose-600">
                      Belum dipilih
                    </span>
                  )}
                </div>
              </div>

              {/* Info Menu Awal (Hanya di Mode Add-On) */}
              {isAddonMode &&
                reservasiAwal &&
                reservasiAwal.detailMenu.length > 0 && (
                  <div className="rounded-xl bg-neutral-50 border border-neutral-200/80 p-3 space-y-1.5">
                    <div className="flex items-center justify-between text-[11px] font-semibold text-neutral-600">
                      <span>Menu Awal (Sudah Terpesan)</span>
                      <span className="text-emerald-700">LUNAS</span>
                    </div>
                    <ul className="space-y-1 max-h-24 overflow-y-auto text-[11px] text-neutral-500">
                      {reservasiAwal.detailMenu.map((d) => (
                        <li
                          key={d.id}
                          className="flex items-center justify-between gap-2"
                        >
                          <span className="truncate">
                            {d.jumlah}× {d.menu?.namaMenu}
                          </span>
                          <span className="tabular-nums shrink-0">
                            {rupiah.format(Number(d.subtotal))}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

              {/* Daftar Item Menu (Pre-order atau Add-on Baru) */}
              <div>
                <div className="flex items-center justify-between text-xs font-semibold text-neutral-600 mb-2">
                  <span>
                    {isAddonMode
                      ? `Menu Tambahan Baru (${totalQtyMenu} item)`
                      : `Pesanan Menu (${totalQtyMenu} item)`}
                  </span>
                </div>
                {itemKeranjang.length === 0 ? (
                  <p className="text-xs text-neutral-400 py-2">
                    {isAddonMode
                      ? "Belum ada menu tambahan dipilih. Silakan pilih dari katalog di samping."
                      : "Belum ada menu dipilih."}
                  </p>
                ) : (
                  <ul className="space-y-2 max-h-44 overflow-y-auto pr-1">
                    {itemKeranjang.map(({ menu, jumlah, catatanKhusus }) => (
                      <li
                        key={menu.id}
                        className="flex items-start justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0">
                          <p className="font-semibold text-neutral-800 truncate">
                            {jumlah}× {menu.namaMenu}
                          </p>
                          {catatanKhusus && (
                            <p className="text-[11px] text-neutral-500 italic">
                              Catatan: {catatanKhusus}
                            </p>
                          )}
                        </div>
                        <span className="font-semibold text-neutral-900 tabular-nums shrink-0">
                          {rupiah.format(menu.harga * jumlah)}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {/* Pilihan Metode Pembayaran */}
              <div className="border-t border-neutral-100 pt-4 space-y-3">
                <p className="text-xs sm:text-sm font-bold text-neutral-800">
                  Metode Pembayaran
                </p>

                {isAddonMode ? (
                  <div className="rounded-2xl border-2 border-amber-500 bg-amber-50/90 p-3.5 sm:p-4 flex items-center gap-3 text-xs sm:text-sm font-bold text-amber-900">
                    <div className="h-11 w-11 rounded-xl bg-amber-500 text-white flex items-center justify-center shrink-0">
                      <QrCode className="h-6 w-6" />
                    </div>
                    <div className="min-w-0">
                      <p className="leading-snug">
                        QRIS Midtrans Snap (Sandbox)
                      </p>
                      <p className="text-[11px] font-medium text-amber-700 mt-0.5">
                        Pembayaran instan khusus pesanan tambahan
                      </p>
                    </div>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 gap-2.5">
                    <button
                      type="button"
                      onClick={() => setMetodeBayar("QRIS")}
                      className={`w-full flex items-center gap-3 rounded-2xl border-2 px-3.5 py-3 sm:px-4 sm:py-3.5 text-left transition cursor-pointer ${
                        metodeBayar === "QRIS"
                          ? "border-amber-500 bg-amber-50/90 text-amber-950 shadow-xs"
                          : "border-neutral-200 bg-white text-neutral-700 hover:border-neutral-300 hover:bg-neutral-50"
                      }`}
                    >
                      <div
                        className={`h-11 w-11 rounded-xl flex items-center justify-center shrink-0 ${
                          metodeBayar === "QRIS"
                            ? "bg-amber-500 text-white"
                            : "bg-neutral-100 text-neutral-600"
                        }`}
                      >
                        <QrCode className="h-6 w-6" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-bold">
                            Bayar Online via QRIS
                          </span>
                          <span className="rounded-md bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-700 shrink-0">
                            Otomatis Lunas
                          </span>
                        </div>
                        <p className="text-xs text-neutral-500 mt-0.5">
                          GoPay, ShopeePay, OVO, DANA, &amp; Mobile Banking
                        </p>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => setMetodeBayar("KASIR")}
                      className={`w-full flex items-center gap-3 rounded-2xl border-2 px-3.5 py-3 sm:px-4 sm:py-3.5 text-left transition cursor-pointer ${
                        metodeBayar === "KASIR"
                          ? "border-amber-500 bg-amber-50/90 text-amber-950 shadow-xs"
                          : "border-neutral-200 bg-white text-neutral-700 hover:border-neutral-300 hover:bg-neutral-50"
                      }`}
                    >
                      <div
                        className={`h-11 w-11 rounded-xl flex items-center justify-center shrink-0 ${
                          metodeBayar === "KASIR"
                            ? "bg-amber-500 text-white"
                            : "bg-neutral-100 text-neutral-600"
                        }`}
                      >
                        <Banknote className="h-6 w-6" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <span className="text-sm font-bold block">
                          Bayar Offline di Kasir
                        </span>
                        <p className="text-xs text-neutral-500 mt-0.5">
                          Bayar Tunai atau QRIS saat tiba di restoran
                        </p>
                      </div>
                    </button>
                  </div>
                )}

                {/* Panel Visual Metode Pembayaran (Responsif HP & Desktop) */}
                {metodeBayar === "QRIS" || isAddonMode ? (
                  <div className="rounded-2xl border border-amber-200 bg-gradient-to-br from-amber-50/90 via-white to-amber-50/60 p-4 sm:p-5">
                    <div className="flex flex-col sm:flex-row items-center sm:items-start gap-4 text-center sm:text-left">
                      <div className="relative h-24 w-24 sm:h-20 sm:w-20 rounded-2xl bg-white border-2 border-amber-300 shadow-xs flex flex-col items-center justify-center shrink-0">
                        <QrCode className="h-14 w-14 sm:h-11 sm:w-11 text-neutral-900" />
                        <span className="text-[10px] font-extrabold tracking-widest text-amber-700 uppercase mt-0.5">
                          QRIS · GPN
                        </span>
                      </div>
                      <div className="space-y-1.5 min-w-0 flex-1">
                        <div className="inline-flex items-center gap-1.5 rounded-md bg-neutral-900 px-2.5 py-0.5 text-[10px] font-bold tracking-wide text-white">
                          MIDTRANS SNAP · SANDBOX
                        </div>
                        <p className="text-sm sm:text-base font-bold text-neutral-900">
                          Scan QRIS Instan dari HP Anda
                        </p>
                        <p className="text-xs text-neutral-600 leading-relaxed">
                          Popup kode QRIS akan muncul penuh dan siap di-scan
                          lewat GoPay, ShopeePay, OVO, DANA, atau Mobile Banking
                          setelah tombol bayar ditekan.
                        </p>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="rounded-2xl bg-neutral-50 border border-neutral-200/80 p-3.5 sm:p-4 text-xs text-neutral-600">
                    <div className="flex items-start gap-3">
                      <Banknote className="h-5 w-5 text-amber-600 shrink-0 mt-0.5" />
                      <div>
                        <p className="text-sm font-bold text-neutral-800">
                          Bayar di Kasir Restoran
                        </p>
                        <p className="text-xs text-neutral-500 mt-0.5 leading-relaxed">
                          Tagihan masuk ke Mesin Kasir POS (status{" "}
                          <strong>BELUM BAYAR</strong>) untuk dilunasi Tunai
                          atau QRIS saat Anda datang.
                        </p>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Total Bayar */}
              <div className="rounded-2xl bg-neutral-900 px-4 py-3.5 sm:px-5 sm:py-4 text-white flex items-center justify-between gap-3">
                <span className="text-xs sm:text-sm font-semibold text-neutral-300">
                  {isAddonMode ? "Total Tagihan Add-On" : "Total Pembayaran"}
                </span>
                <span className="text-xl sm:text-2xl font-extrabold text-amber-400 tabular-nums">
                  {rupiah.format(totalBayar)}
                </span>
              </div>

              {/* Pesan Error / Pending Midtrans */}
              {submitError && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 p-3.5 text-xs text-rose-700 space-y-2">
                  <div className="flex items-start gap-2">
                    <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                    <span>{submitError}</span>
                  </div>
                  {pendingQris && !isAddonMode && (
                    <div className="flex flex-wrap gap-2 pt-1">
                      <button
                        type="button"
                        onClick={handleBatalkanPending}
                        className="rounded-lg border border-rose-300 bg-white px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                      >
                        Batalkan &amp; Ubah Pesanan
                      </button>
                      <Link
                        href={`/reservasi/${encodeURIComponent(pendingQris.kodeBooking)}`}
                        className="rounded-lg bg-neutral-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-neutral-800"
                      >
                        Lihat Struk Booking
                      </Link>
                    </div>
                  )}
                </div>
              )}

              {/* Tombol Utama Checkout */}
              <button
                type="submit"
                disabled={submitting || verifyingPayment || loadingMeja}
                className="w-full min-h-[52px] inline-flex items-center justify-center gap-2.5 rounded-2xl bg-amber-500 px-5 py-4 text-sm sm:text-base font-bold text-white shadow-md shadow-amber-500/25 hover:bg-amber-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 focus-visible:ring-offset-2 disabled:opacity-50 transition cursor-pointer"
              >
                {verifyingPayment ? (
                  <>
                    <Loader2 className="h-5 w-5 animate-spin" />
                    Memverifikasi Pembayaran QRIS...
                  </>
                ) : submitting ? (
                  <>
                    <Loader2 className="h-5 w-5 animate-spin" />
                    {metodeBayar === "KASIR"
                      ? "Mengunci Meja..."
                      : "Menyiapkan QRIS Midtrans..."}
                  </>
                ) : isAddonMode ? (
                  <>
                    <QrCode className="h-5 w-5" />
                    Bayar Add-On via QRIS ({rupiah.format(totalBayar)})
                  </>
                ) : metodeBayar === "KASIR" ? (
                  <>
                    <CheckCircle2 className="h-5 w-5" />
                    Konfirmasi &amp; Bayar di Kasir
                  </>
                ) : pendingQris ? (
                  <>
                    <QrCode className="h-5 w-5" />
                    Lanjutkan Pembayaran QRIS
                  </>
                ) : (
                  <>
                    <QrCode className="h-5 w-5" />
                    Bayar via QRIS ({rupiah.format(totalBayar)})
                  </>
                )}
              </button>

              <p className="text-[11px] text-center text-neutral-500 leading-relaxed">
                {isAddonMode ? (
                  <>
                    Setelah pembayaran QRIS berhasil, menu tambahan langsung
                    ditambahkan ke{" "}
                    <strong className="text-neutral-700">
                      {reservasiAwal?.kodeBooking}
                    </strong>{" "}
                    dan laporan POS.
                  </>
                ) : metodeBayar === "KASIR" ? (
                  <>
                    Meja langsung terkunci dengan status{" "}
                    <strong className="text-neutral-700">BELUM BAYAR</strong>{" "}
                    dan siap dilunasi di kasir restoran.
                  </>
                ) : (
                  <>
                    Status reservasi otomatis menjadi{" "}
                    <strong className="text-neutral-700">LUNAS</strong> setelah
                    pembayaran QRIS Midtrans selesai.
                  </>
                )}
              </p>
            </div>
          </aside>
        </form>
      </main>

      {/* Bar Ringkasan Cepat Khusus Layar HP */}
      {((!isAddonMode && (totalQtyMenu > 0 || Boolean(selectedMejaId))) ||
        (isAddonMode && totalQtyMenu > 0)) && (
        <div className="lg:hidden fixed bottom-0 inset-x-0 z-30 border-t border-amber-200 bg-white/95 backdrop-blur-sm px-4 py-3 shadow-[0_-8px_24px_-12px_rgba(0,0,0,0.18)]">
          <div className="mx-auto max-w-6xl flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[11px] font-medium text-neutral-500 truncate">
                {mejaTerpilih ? `Meja ${mejaTerpilih.nomorMeja}` : "Pilih meja"}{" "}
                · {totalQtyMenu} item
              </p>
              <p className="text-base font-extrabold text-neutral-900 tabular-nums leading-tight">
                {rupiah.format(totalBayar)}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                document
                  .getElementById("bagian-pembayaran")
                  ?.scrollIntoView({ behavior: "smooth", block: "start" });
              }}
              className="shrink-0 inline-flex items-center justify-center gap-1.5 rounded-xl bg-amber-500 px-4 py-2.5 text-xs font-bold text-white shadow-sm hover:bg-amber-600 active:scale-[0.98] transition cursor-pointer"
            >
              {metodeBayar === "KASIR" && !isAddonMode ? (
                <>
                  <CheckCircle2 className="h-4 w-4" />
                  Ke Ringkasan
                </>
              ) : (
                <>
                  <QrCode className="h-4 w-4" />
                  Lanjut Bayar QRIS
                </>
              )}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export default function HalamanReservasiPublik() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-[#FFFDF7] flex flex-col items-center justify-center p-6">
          <Loader2 className="h-8 w-8 animate-spin text-amber-500 mb-3" />
          <p className="text-sm font-medium text-neutral-600">
            Menyiapkan halaman reservasi Elevenicious...
          </p>
        </div>
      }
    >
      <KontenHalamanReservasi />
    </Suspense>
  );
}
