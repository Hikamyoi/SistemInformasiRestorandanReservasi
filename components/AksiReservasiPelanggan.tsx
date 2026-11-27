"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

export interface MenuOption {
  id: string;
  namaMenu: string;
  harga: number;
  kategori?: string | null;
}

interface Props {
  kodeBooking: string;
  reservationId?: string;
  statusPembayaran: string;
  statusReservasi: string;
  menuOptions?: MenuOption[];
  daftarMenu?: MenuOption[];
}

export default function AksiReservasiPelanggan({
  kodeBooking,
  reservationId,
  statusPembayaran,
  statusReservasi,
}: Props) {
  const router = useRouter();
  const [konfirmasiBatal, setKonfirmasiBatal] = useState(false);
  const [loadingCancel, setLoadingCancel] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: "error" | "success";
    text: string;
  } | null>(null);

  const handleBatalkan = async () => {
    setLoadingCancel(true);
    setFeedback(null);
    try {
      const res = await fetch(
        `/api/reservasi/${encodeURIComponent(kodeBooking)}/cancel`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            alasan: "Permintaan pembatalan dari pelanggan di dashboard",
          }),
        },
      );

      const data = await res.json();

      if (!res.ok) {
        setKonfirmasiBatal(false);
        if (res.status === 403) {
          setFeedback({
            type: "error",
            text:
              data.error ||
              "Reservasi yang sudah berstatus LUNAS tidak dapat dibatalkan sesuai kebijakan restoran.",
          });
          return;
        }
        setFeedback({
          type: "error",
          text: data.error || "Gagal membatalkan reservasi.",
        });
        return;
      }

      setKonfirmasiBatal(false);
      setFeedback({
        type: "success",
        text: "Reservasi berhasil dibatalkan.",
      });
      router.refresh();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Koneksi bermasalah";
      setFeedback({
        type: "error",
        text: `Terjadi kesalahan koneksi: ${msg}`,
      });
    } finally {
      setLoadingCancel(false);
    }
  };

  const reservasiAktif =
    statusReservasi !== "DIBATALKAN" && statusReservasi !== "SELESAI";
  const isLunas = statusPembayaran === "LUNAS";
  const targetAddonId = encodeURIComponent(reservationId || kodeBooking);

  return (
    <div className="mt-4 space-y-2 border-t border-amber-100/60 pt-3">
      <div className="flex flex-wrap items-center gap-2">
        {reservasiAktif && isLunas && (
          <Link
            href={`/reservasi?mode=addon&reservationId=${targetAddonId}`}
            className="inline-flex items-center gap-1.5 rounded-full bg-amber-500 px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-amber-600 transition"
          >
            <svg
              className="w-3.5 h-3.5"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2.5}
                d="M12 4v16m8-8H4"
              />
            </svg>
            Tambah Menu (Add-on)
          </Link>
        )}

        {reservasiAktif && !isLunas && (
          <Link
            href={`/reservasi/${encodeURIComponent(kodeBooking)}`}
            className="inline-flex items-center gap-1.5 rounded-full bg-amber-500 px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-amber-600 transition"
          >
            Bayar QRIS / Detail
          </Link>
        )}

        {statusReservasi !== "DIBATALKAN" && !konfirmasiBatal && (
          <button
            type="button"
            disabled={loadingCancel}
            onClick={() => {
              setFeedback(null);
              setKonfirmasiBatal(true);
            }}
            className="inline-flex items-center gap-1 rounded-full border border-neutral-200 bg-white px-3 py-1.5 text-xs font-medium text-neutral-600 hover:bg-red-50 hover:text-red-600 hover:border-red-200 transition disabled:opacity-50"
            title="Uji coba kebijakan No-Cancel pasca bayar"
          >
            Batalkan
          </button>
        )}

        {konfirmasiBatal && (
          <div className="inline-flex items-center gap-1.5">
            <button
              type="button"
              disabled={loadingCancel}
              onClick={handleBatalkan}
              className="rounded-full bg-red-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
            >
              {loadingCancel ? "Memproses..." : "Ya, Batalkan"}
            </button>
            <button
              type="button"
              disabled={loadingCancel}
              onClick={() => setKonfirmasiBatal(false)}
              className="rounded-full border border-neutral-200 bg-white px-3 py-1.5 text-xs font-medium text-neutral-600 hover:bg-neutral-50"
            >
              Batal
            </button>
          </div>
        )}
      </div>

      {feedback && (
        <p
          className={`text-xs font-medium rounded-lg px-3 py-2 ${
            feedback.type === "error"
              ? "bg-red-50 text-red-700"
              : "bg-emerald-50 text-emerald-700"
          }`}
        >
          {feedback.text}
        </p>
      )}
    </div>
  );
}
