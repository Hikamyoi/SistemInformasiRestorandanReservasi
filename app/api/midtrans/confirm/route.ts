// app/api/midtrans/confirm/route.ts
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { StatusReservasi } from "@prisma/client";

interface AddonItemInput {
  menuId: string;
  jumlah: number;
  catatanKhusus?: string;
}

interface MidtransStatusResponse {
  status_code?: string;
  status_message?: string;
  order_id?: string;
  gross_amount?: string;
  transaction_status?: string;
  fraud_status?: string;
  payment_type?: string;
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
    value,
  );
}

function isSafeOrderId(value: string): boolean {
  return /^[A-Za-z0-9\-_.]{5,50}$/.test(value);
}

function isMidtransSettled(data: MidtransStatusResponse): boolean {
  const status = String(data.transaction_status || "").toLowerCase();
  const fraud = String(data.fraud_status || "").toLowerCase();
  if (status === "settlement") return true;
  if (status === "capture" && (!fraud || fraud === "accept")) return true;
  return false;
}

async function fetchMidtransStatus(
  orderId: string,
  serverKey: string,
): Promise<MidtransStatusResponse> {
  const authHeader = `Basic ${Buffer.from(`${serverKey}:`).toString("base64")}`;
  const url = `https://api.sandbox.midtrans.com/v2/${encodeURIComponent(orderId)}/status`;

  let lastData: MidtransStatusResponse = {};
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch(url, {
      method: "GET",
      headers: {
        Accept: "application/json",
        Authorization: authHeader,
      },
      cache: "no-store",
    });

    const json = (await res.json().catch(() => ({}))) as MidtransStatusResponse;
    lastData = json;

    if (res.ok && isMidtransSettled(json)) {
      return json;
    }

    if (
      attempt < 2 &&
      (json.transaction_status === "pending" || res.status === 404)
    ) {
      await new Promise((r) => setTimeout(r, 600));
      continue;
    }
    break;
  }

  return lastData;
}

export async function POST(req: Request) {
  try {
    const serverKey = process.env.MIDTRANS_SERVER_KEY?.trim();
    if (!serverKey) {
      return NextResponse.json(
        {
          success: false,
          error:
            "Konfigurasi MIDTRANS_SERVER_KEY belum ditemukan pada environment server.",
        },
        { status: 500 },
      );
    }

    const body = await req.json();
    const orderId =
      typeof body?.orderId === "string" ? body.orderId.trim() : "";
    const mode = String(body?.mode || "RESERVASI").toUpperCase();
    const kodeBookingInput =
      typeof body?.kodeBooking === "string" ? body.kodeBooking.trim() : "";
    const reservationIdInput =
      typeof body?.reservationId === "string" ? body.reservationId.trim() : "";

    if (!isSafeOrderId(orderId)) {
      return NextResponse.json(
        { success: false, error: "Format order_id Midtrans tidak valid." },
        { status: 400 },
      );
    }

    const lookupId = reservationIdInput || kodeBookingInput;
    if (!lookupId) {
      return NextResponse.json(
        { success: false, error: "Identitas reservasi wajib dicantumkan." },
        { status: 400 },
      );
    }

    const reservasiAwal = await prisma.reservasi.findFirst({
      where: isUuid(lookupId) ? { id: lookupId } : { kodeBooking: lookupId },
    });

    if (!reservasiAwal) {
      return NextResponse.json(
        { success: false, error: "Data reservasi tidak ditemukan." },
        { status: 404 },
      );
    }

    if (!orderId.startsWith(`${reservasiAwal.kodeBooking}-`)) {
      return NextResponse.json(
        {
          success: false,
          error:
            "Order ID pembayaran tidak cocok dengan kode booking reservasi ini.",
        },
        { status: 403 },
      );
    }

    const midtransStatus = await fetchMidtransStatus(orderId, serverKey);

    if (!isMidtransSettled(midtransStatus)) {
      return NextResponse.json(
        {
          success: false,
          error: `Pembayaran belum terkonfirmasi lunas oleh Midtrans (status: ${
            midtransStatus.transaction_status ||
            midtransStatus.status_code ||
            "unknown"
          }).`,
          transactionStatus: midtransStatus.transaction_status || null,
        },
        { status: 402 },
      );
    }

    const paidGrossAmount = Math.round(
      Number(midtransStatus.gross_amount || 0),
    );

    if (mode === "ADDON") {
      if (!orderId.includes("-ADDON-")) {
        return NextResponse.json(
          {
            success: false,
            error: "Order ID bukan merupakan transaksi add-on.",
          },
          { status: 400 },
        );
      }

      const rawItems = Array.isArray(body?.items)
        ? (body.items as AddonItemInput[])
        : [];
      const validItems = rawItems.filter(
        (i) => i && typeof i.menuId === "string" && Number(i.jumlah) > 0,
      );

      if (validItems.length === 0) {
        return NextResponse.json(
          { success: false, error: "Daftar menu tambahan tidak boleh kosong." },
          { status: 400 },
        );
      }

      const menuIds = Array.from(new Set(validItems.map((i) => i.menuId)));
      const menusFromDb = await prisma.menu.findMany({
        where: { id: { in: menuIds } },
      });
      const menuMap = new Map(menusFromDb.map((m) => [m.id, m]));

      let tambahanTotal = 0;
      const preparedItems: {
        menuId: string;
        jumlah: number;
        subtotal: number;
        catatanKhusus: string;
      }[] = [];

      for (const item of validItems) {
        const menuItem = menuMap.get(item.menuId);
        if (!menuItem) {
          return NextResponse.json(
            { success: false, error: "Menu tambahan tidak ditemukan." },
            { status: 400 },
          );
        }
        const hargaSatuan = Math.round(Number(menuItem.harga));
        const jumlah = Math.floor(Number(item.jumlah));
        const subtotal = hargaSatuan * jumlah;
        tambahanTotal += subtotal;

        const cleanNote = item.catatanKhusus?.trim();
        preparedItems.push({
          menuId: item.menuId,
          jumlah,
          subtotal,
          catatanKhusus: cleanNote
            ? `[Add-On · ${orderId}] ${cleanNote}`
            : `[Add-On · ${orderId}]`,
        });
      }

      if (paidGrossAmount !== Math.round(tambahanTotal)) {
        return NextResponse.json(
          {
            success: false,
            error:
              "Nominal pembayaran Midtrans tidak sesuai dengan total menu tambahan.",
          },
          { status: 400 },
        );
      }

      const hasil = await prisma.$transaction(
        async (tx) => {
          const reservasi = await tx.reservasi.findUnique({
            where: { id: reservasiAwal.id },
          });
          if (!reservasi) {
            throw new Error("Reservasi tidak ditemukan.");
          }

          const sudahAda = await tx.detailReservasiMenu.findFirst({
            where: {
              reservasiId: reservasi.id,
              catatanKhusus: { contains: orderId },
            },
          });

          if (sudahAda) {
            return tx.reservasi.findUnique({
              where: { id: reservasi.id },
              include: {
                meja: true,
                detailMenu: {
                  include: {
                    menu: {
                      select: {
                        id: true,
                        namaMenu: true,
                        harga: true,
                        fotoUrl: true,
                      },
                    },
                  },
                },
              },
            });
          }

          await tx.detailReservasiMenu.createMany({
            data: preparedItems.map((item) => ({
              reservasiId: reservasi.id,
              menuId: item.menuId,
              jumlah: item.jumlah,
              subtotal: item.subtotal,
              catatanKhusus: item.catatanKhusus,
            })),
          });

          const totalBaru =
            Math.round(Number(reservasi.totalBayar)) +
            Math.round(tambahanTotal);

          return tx.reservasi.update({
            where: { id: reservasi.id },
            data: {
              totalBayar: totalBaru,
              statusPembayaran: "LUNAS",
              statusReservasi:
                reservasi.statusReservasi ===
                StatusReservasi.MENUNGGU_KONFIRMASI
                  ? StatusReservasi.DIKONFIRMASI
                  : reservasi.statusReservasi,
            },
            include: {
              meja: true,
              detailMenu: {
                include: {
                  menu: {
                    select: {
                      id: true,
                      namaMenu: true,
                      harga: true,
                      fotoUrl: true,
                    },
                  },
                },
              },
            },
          });
        },
        {
          maxWait: 20000,
          timeout: 25000,
        },
      );

      return NextResponse.json({
        success: true,
        message:
          "Pembayaran QRIS Add-On berhasil! Menu tambahan telah disimpan.",
        data: hasil,
      });
    }

    if (Math.round(Number(reservasiAwal.totalBayar)) !== paidGrossAmount) {
      return NextResponse.json(
        {
          success: false,
          error:
            "Nominal pembayaran Midtrans tidak cocok dengan tagihan reservasi.",
        },
        { status: 400 },
      );
    }

    const updatedReservasi = await prisma.reservasi.update({
      where: { id: reservasiAwal.id },
      data: {
        statusPembayaran: "LUNAS",
        statusReservasi:
          reservasiAwal.statusReservasi === StatusReservasi.DIBATALKAN
            ? StatusReservasi.DIBATALKAN
            : StatusReservasi.DIKONFIRMASI,
      },
      include: {
        meja: true,
        detailMenu: {
          include: {
            menu: {
              select: {
                id: true,
                namaMenu: true,
                harga: true,
                fotoUrl: true,
              },
            },
          },
        },
      },
    });

    return NextResponse.json({
      success: true,
      message:
        "Pembayaran QRIS berhasil diverifikasi! Status reservasi kini LUNAS.",
      data: updatedReservasi,
    });
  } catch (error: unknown) {
    console.error("Error POST /api/midtrans/confirm:", error);
    const message =
      error instanceof Error
        ? error.message
        : "Gagal mengonfirmasi pembayaran Midtrans.";
    return NextResponse.json(
      { success: false, error: message },
      { status: 500 },
    );
  }
}
