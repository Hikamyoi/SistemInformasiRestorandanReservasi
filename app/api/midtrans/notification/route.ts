// app/api/midtrans/notification/route.ts
import crypto from "crypto";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { StatusReservasi } from "@prisma/client";

function isSignatureValid(
  orderId: string,
  statusCode: string,
  grossAmount: string,
  serverKey: string,
  receivedSignature: string,
): boolean {
  const expected = crypto
    .createHash("sha512")
    .update(`${orderId}${statusCode}${grossAmount}${serverKey}`)
    .digest("hex");

  const expectedBuf = Buffer.from(expected, "utf8");
  const receivedBuf = Buffer.from(receivedSignature, "utf8");
  if (expectedBuf.length !== receivedBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, receivedBuf);
}

export async function POST(req: Request) {
  try {
    const serverKey = process.env.MIDTRANS_SERVER_KEY?.trim();
    if (!serverKey) {
      return NextResponse.json(
        { success: false, error: "MIDTRANS_SERVER_KEY belum dikonfigurasi." },
        { status: 500 },
      );
    }

    const body = await req.json();
    const orderId = String(body?.order_id || "");
    const statusCode = String(body?.status_code || "");
    const grossAmount = String(body?.gross_amount || "");
    const signatureKey = String(body?.signature_key || "");
    const transactionStatus = String(
      body?.transaction_status || "",
    ).toLowerCase();
    const fraudStatus = String(body?.fraud_status || "").toLowerCase();

    if (!orderId || !statusCode || !grossAmount || !signatureKey) {
      return NextResponse.json(
        { success: false, error: "Payload notifikasi Midtrans tidak lengkap." },
        { status: 400 },
      );
    }

    if (
      !isSignatureValid(
        orderId,
        statusCode,
        grossAmount,
        serverKey,
        signatureKey,
      )
    ) {
      return NextResponse.json(
        { success: false, error: "Signature webhook Midtrans tidak valid." },
        { status: 403 },
      );
    }

    const isPaid =
      transactionStatus === "settlement" ||
      (transactionStatus === "capture" &&
        (!fraudStatus || fraudStatus === "accept"));

    const kodeMatch = orderId.match(/^(RSV-[A-Z0-9]+)-/i);
    const kodeBooking = kodeMatch ? kodeMatch[1].toUpperCase() : "";

    if (!kodeBooking) {
      return NextResponse.json({ success: true, message: "Order diabaikan." });
    }

    const reservasi = await prisma.reservasi.findUnique({
      where: { kodeBooking },
    });

    if (!reservasi) {
      return NextResponse.json({
        success: true,
        message: "Reservasi tidak ditemukan.",
      });
    }

    const isAddonOrder = orderId.includes("-ADDON-");

    if (!isAddonOrder && isPaid) {
      const amountNumeric = Math.round(Number(grossAmount));
      if (Math.round(Number(reservasi.totalBayar)) === amountNumeric) {
        await prisma.reservasi.update({
          where: { id: reservasi.id },
          data: {
            statusPembayaran: "LUNAS",
            statusReservasi:
              reservasi.statusReservasi === StatusReservasi.DIBATALKAN
                ? StatusReservasi.DIBATALKAN
                : StatusReservasi.DIKONFIRMASI,
          },
        });
      }
    }

    return NextResponse.json({
      success: true,
      message: "Notifikasi Midtrans diterima dan diproses.",
    });
  } catch (error: unknown) {
    console.error("Error POST /api/midtrans/notification:", error);
    const message =
      error instanceof Error
        ? error.message
        : "Gagal memproses webhook Midtrans.";
    return NextResponse.json(
      { success: false, error: message },
      { status: 500 },
    );
  }
}
