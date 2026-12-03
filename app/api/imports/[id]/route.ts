// Delete an import and everything it brought in (cascade), in any status. A
// running import stops at its next step. `DELETE /api/imports/{id}` with the
// owner's bearer token.

import { NextResponse, type NextRequest } from "next/server";
import { requireImportOwner } from "@/lib/import-auth";

export const dynamic = "force-dynamic";

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const auth = await requireImportOwner(request, id);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const { error } = await auth.db.from("imports").delete().eq("id", id);
  if (error) return NextResponse.json({ error: "bad_request" }, { status: 500 });
  return new NextResponse(null, { status: 204 });
}
