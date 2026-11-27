import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { z } from "zod";

// Skema Validasi Zod untuk Input Menu
const menuCreateSchema = z.object({
  namaMenu: z.string().trim().min(2, "Nama menu minimal 2 karakter").max(150),
  kategoriId: z.string().uuid("ID Kategori harus UUID yang valid"),
  harga: z.coerce.number().positive("Harga harus lebih dari 0"),
  fotoUrl: z.string().trim().optional().nullable(),
  deskripsi: z.string().trim().optional().nullable(),
  statusKetersediaan: z.boolean().default(true),
  isPopuler: z.boolean().optional().default(false),
});

const menuUpdateSchema = menuCreateSchema.partial();

// 1. GET: Ambil semua data menu beserta kategori
export async function GET(request) {
  const { searchParams } = new URL(request.url);
  const kategoriId = searchParams.get("kategoriId");

  try {
    const [menus, categories] = await Promise.all([
      prisma.menu.findMany({
        where: kategoriId ? { kategoriId } : undefined,
        include: {
          kategori: {
            select: { id: true, namaKategori: true, urutan: true },
          },
        },
        orderBy: [{ kategori: { urutan: "asc" } }, { namaMenu: "asc" }],
      }),
      prisma.kategoriMenu.findMany({
        orderBy: { urutan: "asc" },
        select: { id: true, namaKategori: true, urutan: true },
      }),
    ]);

    const formatted = menus.map((m) => ({
      ...m,
      harga: Number(m.harga),
    }));

    return NextResponse.json({
      success: true,
      data: formatted,
      categories,
    });
  } catch (error) {
    if (
      error &&
      typeof error === "object" &&
      error.digest === "NEXT_PRERENDER_INTERRUPTED"
    ) {
      throw error;
    }
    console.error("Error GET Menu:", error);
    return NextResponse.json(
      {
        success: false,
        message:
          error instanceof Error ? error.message : "Gagal mengambil menu",
      },
      { status: 500 },
    );
  }
}

// 2. POST: Tambah menu baru
export async function POST(request) {
  try {
    const body = await request.json();
    const validation = menuCreateSchema.safeParse(body);

    if (!validation.success) {
      const pesanPertama =
        validation.error.issues?.[0]?.message || "Data menu tidak valid";
      return NextResponse.json(
        {
          success: false,
          message: pesanPertama,
          errors: validation.error.flatten().fieldErrors,
        },
        { status: 400 },
      );
    }

    const {
      namaMenu,
      kategoriId,
      harga,
      fotoUrl,
      deskripsi,
      statusKetersediaan,
      isPopuler,
    } = validation.data;

    const newMenu = await prisma.menu.create({
      data: {
        namaMenu,
        kategoriId,
        harga,
        fotoUrl: fotoUrl || null,
        deskripsi: deskripsi || null,
        statusKetersediaan,
        isPopuler,
      },
      include: {
        kategori: {
          select: { id: true, namaKategori: true },
        },
      },
    });

    return NextResponse.json(
      {
        success: true,
        message: "Menu berhasil ditambahkan",
        data: { ...newMenu, harga: Number(newMenu.harga) },
      },
      { status: 201 },
    );
  } catch (error) {
    console.error("Error POST Menu:", error);
    return NextResponse.json(
      { success: false, message: "Gagal menambahkan menu" },
      { status: 500 },
    );
  }
}

// 3. PUT: Update menu berdasarkan ID
export async function PUT(request) {
  try {
    const body = await request.json();
    const { id, ...dataToUpdate } = body;

    if (!id) {
      return NextResponse.json(
        { success: false, message: "ID Menu wajib disertakan" },
        { status: 400 },
      );
    }

    const validation = menuUpdateSchema.safeParse(dataToUpdate);
    if (!validation.success) {
      const pesanPertama =
        validation.error.issues?.[0]?.message || "Data update menu tidak valid";
      return NextResponse.json(
        {
          success: false,
          message: pesanPertama,
          errors: validation.error.flatten().fieldErrors,
        },
        { status: 400 },
      );
    }

    const dataBersih = { ...validation.data };
    if ("fotoUrl" in dataBersih) {
      dataBersih.fotoUrl = dataBersih.fotoUrl || null;
    }
    if ("deskripsi" in dataBersih) {
      dataBersih.deskripsi = dataBersih.deskripsi || null;
    }

    const updatedMenu = await prisma.menu.update({
      where: { id },
      data: dataBersih,
      include: {
        kategori: {
          select: { id: true, namaKategori: true },
        },
      },
    });

    return NextResponse.json({
      success: true,
      message: "Menu berhasil diupdate",
      data: { ...updatedMenu, harga: Number(updatedMenu.harga) },
    });
  } catch (error) {
    console.error("Error PUT Menu:", error);
    return NextResponse.json(
      { success: false, message: "Gagal mengupdate menu" },
      { status: 500 },
    );
  }
}

// 4. DELETE: Hapus menu (?id=uuid)
export async function DELETE(request) {
  const { searchParams } = new URL(request.url);
  const id = searchParams.get("id");

  try {
    if (!id) {
      return NextResponse.json(
        { success: false, message: "Parameter id wajib disertakan" },
        { status: 400 },
      );
    }

    await prisma.menu.delete({
      where: { id },
    });

    return NextResponse.json({
      success: true,
      message: "Menu berhasil dihapus",
    });
  } catch (error) {
    console.error("Error DELETE Menu:", error);
    const isForeignKey =
      error instanceof Error && error.message.includes("Foreign key");
    return NextResponse.json(
      {
        success: false,
        message: isForeignKey
          ? "Menu sudah pernah dipesan pada transaksi, nonaktifkan ketersediaan saja."
          : "Gagal menghapus menu",
      },
      { status: isForeignKey ? 400 : 500 },
    );
  }
}
