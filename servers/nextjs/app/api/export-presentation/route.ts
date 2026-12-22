import { requireBackendState } from '@/lib/nimi-server';
import { NextRequest, NextResponse } from "next/server";
import fs from "fs/promises";
import path from "path";

import {
  BundledPresentationExportFormat,
  bundledExportPackageAvailable,
  runBundledPresentationExport,
} from "@/lib/run-bundled-presentation-export";
import {
  ExportCoordinator,
  isAbortError,
  normalizeExportId,
} from "@/lib/export-dedup";
import { authStatusForRequest } from "@/lib/server-auth-role";
import { canonicalExportDownloadUrl } from '@/lib/export-download-url';

const presentationExportCoordinator = new ExportCoordinator<{
  outPath: string;
  downloadUrl: string;
}>();

function isValidFormat(value: unknown): value is BundledPresentationExportFormat {
  return value === "pdf" || value === "pptx";
}

async function readExportRequestBody(req: NextRequest): Promise<{
  format?: unknown;
  id?: unknown;
  title?: unknown;
  exportId?: unknown;
}> {
  const rawBody = await req.text();
  if (!rawBody.trim()) {
    throw new Error("EMPTY_BODY");
  }

  const parsed = JSON.parse(rawBody) as unknown;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("INVALID_BODY");
  }

  return parsed as { format?: unknown; id?: unknown; title?: unknown; exportId?: unknown };
}

function buildExportDownloadUrl(outPath: string, appDataDirectory: string): string {
  if (!appDataDirectory) {
    throw new Error("APP_DATA_DIRECTORY is required to download exported files.");
  }

  const exportsDirectory = path.join(appDataDirectory, "exports");
  const relativePath = path.relative(exportsDirectory, outPath);
  if (
    !relativePath ||
    relativePath.startsWith("..") ||
    path.isAbsolute(relativePath)
  ) {
    throw new Error("Export finished outside the configured exports directory.");
  }

  return canonicalExportDownloadUrl(relativePath);
}

async function moveExportIntoOwnerDirectory(
  outPath: string,
  userId: string | null,
  appDataDirectory: string
): Promise<string> {
  if (!userId) {
    return outPath;
  }

  if (!appDataDirectory) {
    throw new Error("APP_DATA_DIRECTORY is required to scope exported files.");
  }

  const exportsDirectory = await fs.realpath(
    path.join(appDataDirectory, "exports")
  );
  const sourcePath = await fs.realpath(outPath);
  const ownerDirectory = path.join(exportsDirectory, "users", userId);
  await fs.mkdir(ownerDirectory, { recursive: true });

  const sourceParent = path.dirname(sourcePath);
  if (sourceParent === ownerDirectory) {
    return sourcePath;
  }
  const relativeSource = path.relative(exportsDirectory, sourcePath);
  if (
    !relativeSource ||
    relativeSource.startsWith("..") ||
    path.isAbsolute(relativeSource) ||
    relativeSource.split(path.sep)[0] === "users"
  ) {
    throw new Error("Export finished outside the current user's export directory.");
  }

  const destination = path.join(ownerDirectory, path.basename(sourcePath));
  await fs.rename(sourcePath, destination);
  return destination;
}

export async function POST(req: NextRequest) {
  const auth = await authStatusForRequest(req);
  if (!auth.authenticated) {
    return NextResponse.json({ detail: "Unauthorized" }, { status: 401 });
  }

  let body: Awaited<ReturnType<typeof readExportRequestBody>>;
  try {
    body = await readExportRequestBody(req);
  } catch (error) {
    if (
      error instanceof SyntaxError ||
      (error instanceof Error &&
        (error.message === "EMPTY_BODY" || error.message === "INVALID_BODY"))
    ) {
      return NextResponse.json(
        { error: "Invalid export request JSON body" },
        { status: 400 }
      );
    }
    throw error;
  }

  const { format, id, title, exportId: bodyExportId } = body;
  const exportId = normalizeExportId(bodyExportId ?? req.headers.get("x-export-id"));
  const state = requireBackendState(req.headers);
  const cookieHeader = `presenton_session=${state.key}`;

  if (typeof id !== "string" || !id.trim()) {
    return NextResponse.json(
      { error: "Missing Presentation ID" },
      { status: 400 }
    );
  }

  if (!isValidFormat(format)) {
    return NextResponse.json(
      { error: "Invalid export format" },
      { status: 400 }
    );
  }

  const presentationId = id.trim();
  const exportTitle = typeof title === "string" ? title : undefined;

  try {
    if (!(await bundledExportPackageAvailable())) {
      throw new Error(
        "presentation-export runtime is not available. Run scripts/sync-presentation-export.cjs to install it."
      );
    }

    const exported = await presentationExportCoordinator.run(
      {
        workspaceKey: state.key,
        userId: auth.user_id ?? "",
        presentationId,
        format,
        title: exportTitle ?? "",
        exportId,
      },
      async (jobSignal) => {
        const { path: unscopedOutPath } = await runBundledPresentationExport({
          format,
          presentationId,
          title: exportTitle,
          cookieHeader,
          signal: jobSignal,
        });
        jobSignal.throwIfAborted();
        const outPath = await moveExportIntoOwnerDirectory(
          unscopedOutPath,
          auth.user_id,
          state.dataDirectory
        );
        requireBackendState(req.headers);
        return {
          outPath,
          downloadUrl: buildExportDownloadUrl(outPath, state.dataDirectory),
        };
      },
      {
        signal: req.signal,
        verifyCompleted: async (result) => {
          try {
            const stats = await fs.stat(result.outPath);
            return stats.isFile() && stats.size > 0;
          } catch {
            return false;
          }
        },
      }
    );
    requireBackendState(req.headers);

    return NextResponse.json({
      success: true,
      path: exported.downloadUrl,
    });
  } catch (e) {
    if (req.signal.aborted || isAbortError(e)) {
      return NextResponse.json(
        { error: "Export cancelled because the client disconnected.", success: false },
        { status: 499 }
      );
    }
    const message = e instanceof Error ? e.message : String(e);
    console.error(`[export-presentation:${format}]`, message);
    return NextResponse.json(
      { error: message, success: false },
      { status: 500 }
    );
  }
}
