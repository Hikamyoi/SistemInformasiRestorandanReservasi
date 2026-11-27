// app/api/midtrans/snap/route.ts
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { StatusReservasi } from "@prisma/client";

interface AddonItemInput {
  menuId: string;
  jumlah: number;
  catatanKhusus?: string;
}

interface MidtransItemDetail {
  id: string;
  price: number;
  quantity: number;
  name: string;
}

const MIDTRANS_SNAP_SANDBOX_URL =
  "https://app.sandbox.midtrans.com/snap/v1/transactions";

function sanitizeMidtransName(name: string): string {
  return (
    name
      .replace(/[^\w\s\-().&/]/g, " ")
      .trim()
      .slice(0, 50) || "Menu Elevenicious"
  );
}

function sanitizePhone(phone: string): string {
  return phone.replace(/[^0-9+]/g, "").slice(0, 20) || "08123456789";
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
    value,
  );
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
    const mode = String(body?.mode || "RESERVASI").toUpperCase();
    const kodeBookingInput =
      typeof body?.kodeBooking === "string" ? body.kodeBooking.trim() : "";
    const reservationIdInput =
      typeof body?.reservationId === "string" ? body.reservationId.trim() : "";

    const lookupId = reservationIdInput || kodeBookingInput;
    if (!lookupId) {
      return NextResponse.json(
        {
          success: false,
          error:
            "Identitas reservasi (reservationId atau kodeBooking) wajib diisi.",
        },
        { status: 400 },
      );
    }

    const reservasi = await prisma.reservasi.findFirst({
      where: isUuid(lookupId) ? { id: lookupId } : { kodeBooking: lookupId },
      include: {
        meja: true,
        detailMenu: {
          include: {
            menu: {
              select: {
                id: true,
                namaMenu: true,
                harga: true,
              },
            },
          },
        },
      },
    });

    if (!reservasi) {
      return NextResponse.json(
        { success: false, error: "Data reservasi tidak ditemukan." },
        { status: 404 },
      );
    }

    if (reservasi.statusReservasi === StatusReservasi.DIBATALKAN) {
      return NextResponse.json(
        {
          success: false,
          error: "Reservasi ini sudah dibatalkan sehingga tidak dapat dibayar.",
        },
        { status: 400 },
      );
    }

    let orderId = "";
    let grossAmount = 0;
    let itemDetails: MidtransItemDetail[] = [];

    if (mode === "ADDON") {
      if (reservasi.statusReservasi === StatusReservasi.SELESAI) {
        return NextResponse.json(
          {
            success: false,
            error:
              "Reservasi sudah selesai dan tidak dapat menerima pesanan add-on.",
          },
          { status: 400 },
        );
      }

      const rawItems = Array.isArray(body?.items)
        ? (body.items as AddonItemInput[])
        : [];
      const validItems = rawItems.filter(
        (item) =>
          item && typeof item.menuId === "string" && Number(item.jumlah) > 0,
      );

      if (validItems.length === 0) {
        return NextResponse.json(
          {
            success: false,
            error: "Pilih minimal 1 menu tambahan terlebih dahulu.",
          },
          { status: 400 },
        );
      }

      const menuIds = Array.from(new Set(validItems.map((i) => i.menuId)));
      const menusFromDb = await prisma.menu.findMany({
        where: { id: { in: menuIds } },
      });
      const menuMap = new Map(menusFromDb.map((m) => [m.id, m]));

      for (const item of validItems) {
        const menu = menuMap.get(item.menuId);
        if (!menu) {
          return NextResponse.json(
            {
              success: false,
              error: "Salah satu menu tambahan tidak ditemukan.",
            },
            { status: 400 },
          );
        }
        if (!menu.statusKetersediaan) {
          return NextResponse.json(
            {
              success: false,
              error: `Menu "${menu.namaMenu}" saat ini sedang habis/tidak tersedia.`,
            },
            { status: 400 },
          );
        }

        const unitPrice = Math.round(Number(menu.harga));
        const quantity = Math.floor(Number(item.jumlah));
        if (unitPrice <= 0 || quantity <= 0) continue;

        grossAmount += unitPrice * quantity;
        itemDetails.push({
          id: menu.id.slice(0, 50),
          price: unitPrice,
          quantity,
          name: sanitizeMidtransName(menu.namaMenu),
        });
      }

      if (grossAmount <= 0 || itemDetails.length === 0) {
        return NextResponse.json(
          {
            success: false,
            error: "Total tagihan menu tambahan harus lebih besar dari Rp 0.",
          },
          { status: 400 },
        );
      }

      // Format order_id unik untuk Add-on (tetap <= 50 karakter batas Midtrans)
      orderId = `${reservasi.kodeBooking}-ADDON-${Date.now()}`.slice(0, 50);
    } else {
      if (reservasi.statusPembayaran === "LUNAS") {
        return NextResponse.json(
          {
            success: false,
            error: "Reservasi ini sudah berstatus LUNAS.",
          },
          { status: 400 },
        );
      }

      const dbTotal = Math.round(Number(reservasi.totalBayar));
      if (dbTotal <= 0 || reservasi.detailMenu.length === 0) {
        return NextResponse.json(
          {
            success: false,
            error:
              "Pembayaran QRIS membutuhkan minimal 1 item menu pre-order dengan total lebih dari Rp 0.",
          },
          { status: 400 },
        );
      }

      let sumItems = 0;
      itemDetails = reservasi.detailMenu.map((detail) => {
        const quantity = Math.max(1, Math.floor(Number(detail.jumlah)));
        const price = Math.round(Number(detail.subtotal) / quantity);
        sumItems += price * quantity;
        return {
          id: detail.menuId.slice(0, 50),
          price,
          quantity,
          name: sanitizeMidtransName(
            detail.menu?.namaMenu || "Menu Elevenicious",
          ),
        };
      });

      // Pastikan gross_amount selalu sama persis dengan akumulasi item_details
      grossAmount = sumItems > 0 ? sumItems : dbTotal;
      if (sumItems !== dbTotal && itemDetails.length > 0) {
        const selisih = dbTotal - sumItems;
        if (selisih !== 0 && selisih > -grossAmount) {
          itemDetails.push({
            id: "ADJUSTMENT",
            price: selisih,
            quantity: 1,
            name: "Penyesuaian Pembulatan",
          });
          grossAmount = dbTotal;
        }
      }

      orderId = `${reservasi.kodeBooking}-${Date.now()}`.slice(0, 50);
    }

    const authHeader = `Basic ${Buffer.from(`${serverKey}:`).toString("base64")}`;
const snapPayload = {
      transaction_details: {
        order_id: orderId,
        gross_amount: grossAmount,
      },
      enabled_payments: ["other_qris", "gopay", "shopeepay"],
      item_details: itemDetails,
      customer_details: {
        first_name: reservasi.namaPemesan.slice(0, 100),
        phone: sanitizePhone(reservasi.noHp),
      },
    };

    const midtransRes = await fetch(MIDTRANS_SNAP_SANDBOX_URL, {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        Authorization: authHeader,
      },
      body: JSON.stringify(snapPayload),
      cache: "no-store",
    });

    const midtransJson = await midtransRes.json().catch(() => ({}));

    if (!midtransRes.ok || !midtransJson?.token) {
      const msg =
        (Array.isArray(midtransJson?.error_messages) &&
          midtransJson.error_messages.join(", ")) ||
        midtransJson?.status_message ||
        "Gagal membuat token pembayaran Midtrans Sandbox.";
      return NextResponse.json({ success: false, error: msg }, { status: 502 });
    }

    return NextResponse.json({
      success: true,
      data: {
        token: midtransJson.token as string,
        redirectUrl: (midtransJson.redirect_url as string) || null,
        orderId,
        grossAmount,
        kodeBooking: reservasi.kodeBooking,
        reservationId: reservasi.id,
      },
    });
  } catch (error: unknown) {
    console.error("Error POST /api/midtrans/snap:", error);
    const message =
      error instanceof Error
        ? error.message
        : "Terjadi kesalahan saat memproses token pembayaran QRIS.";
    return NextResponse.json(
      { success: false, error: message },
      { status: 500 },
    );
  }
}
