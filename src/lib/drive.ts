import { MAX_PDF_BYTES, validatePdf } from "./pdf";

const DRIVE_URL = /^https:\/\/(drive|docs)\.google\.com\//;

export function isDriveUrl(url: string): boolean {
  return DRIVE_URL.test(url.trim());
}

// Intenta obtener el ID del archivo; si el formato no se reconoce devuelve null.
export function extractDriveFileId(url: string): string | null {
  const u = url.trim();
  const byPath = u.match(/\/d\/([A-Za-z0-9_-]{10,})/);
  if (byPath) return byPath[1];
  const byQuery = u.match(/[?&]id=([A-Za-z0-9_-]{10,})/);
  return byQuery ? byQuery[1] : null;
}

type Reason = "offline" | "blocked" | "not_public" | "not_found" | "not_pdf" | "too_large" | "interrupted" | "aborted";

export type DriveResult =
  | { ok: true; blob: Blob }
  // detail: motivo técnico que informa Google (solo sirve para diagnosticar desde el panel de administración)
  | { ok: false; reason: Reason; message: string; detail?: string };

const fail = (reason: Reason, message: string, detail?: string): DriveResult => ({ ok: false, reason, message, detail });

type GoogleError = {
  error?: { status?: string; errors?: { reason?: string }[]; details?: { reason?: string }[] };
};

// Extrae el motivo técnico de una respuesta de error de la API de Google.
async function googleReason(res: Response): Promise<string | undefined> {
  try {
    const j = (await res.json()) as GoogleError;
    return j.error?.details?.find((d) => d.reason)?.reason ?? j.error?.errors?.[0]?.reason ?? j.error?.status;
  } catch {
    return undefined;
  }
}

// Descarga directa desde Google Drive, sin credenciales privadas. Con una clave pública de navegador (restringida
// a tu sitio y a la API de Drive) la API de Drive permite descargar archivos compartidos con «cualquier persona con el
// enlace». Sin clave, los navegadores suelen bloquear la descarga (CORS) y el cliente usa el respaldo manual.
export async function downloadFromDrive(
  fileId: string,
  opts: {
    apiKey?: string;
    signal?: AbortSignal;
    onProgress?: (received: number, total: number | null) => void;
    maxBytes?: number;
  } = {}
): Promise<DriveResult> {
  const max = opts.maxBytes ?? MAX_PDF_BYTES;
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return fail("offline", "No hay conexión a Internet. Conéctate e inténtalo de nuevo.");
  }

  const id = encodeURIComponent(fileId);
  const urls: string[] = [];
  if (opts.apiKey) {
    urls.push(
      `https://www.googleapis.com/drive/v3/files/${id}?alt=media&supportsAllDrives=true&key=${encodeURIComponent(opts.apiKey)}`
    );
  }
  urls.push(`https://drive.usercontent.google.com/download?id=${id}&export=download&confirm=t`);

  let lastHttp: number | null = null;
  let detail: string | undefined;
  for (const url of urls) {
    const viaApi = url.includes("googleapis.com");
    let res: Response;
    try {
      res = await fetch(url, { signal: opts.signal, credentials: "omit", redirect: "follow" });
    } catch {
      if (opts.signal?.aborted) return fail("aborted", "Descarga cancelada.");
      if (viaApi) detail = "network";
      continue; // bloqueo CORS o error de red: se prueba la siguiente vía
    }
    if (!res.ok) {
      lastHttp = res.status;
      if (viaApi) detail = await googleReason(res);
      continue;
    }
    if ((res.headers.get("content-type") ?? "").includes("text/html")) {
      return fail(
        "not_pdf",
        "Google Drive devolvió una página en lugar del archivo (puede ser un archivo grande o no estar compartido públicamente).",
        "html"
      );
    }
    const total = Number(res.headers.get("content-length")) || null;
    if (total && total > max) return fail("too_large", "El archivo es demasiado grande para guardarlo en tu teléfono.");

    try {
      const chunks: Uint8Array[] = [];
      let received = 0;
      if (res.body) {
        const reader = res.body.getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          chunks.push(value);
          received += value.length;
          if (received > max) {
            await reader.cancel();
            return fail("too_large", "El archivo es demasiado grande para guardarlo en tu teléfono.");
          }
          opts.onProgress?.(received, total);
        }
      } else {
        const buf = new Uint8Array(await res.arrayBuffer());
        chunks.push(buf);
        received = buf.length;
      }
      const blob = new Blob(chunks as BlobPart[], { type: "application/pdf" });
      const check = await validatePdf(blob, max);
      if (!check.ok) return fail(check.reason === "too_large" ? "too_large" : "not_pdf", check.message, check.reason);
      return { ok: true, blob };
    } catch {
      if (opts.signal?.aborted) return fail("aborted", "Descarga cancelada.");
      return fail("interrupted", "Se perdió la conexión durante la descarga. Inténtalo de nuevo.");
    }
  }

  if (lastHttp === 404) return fail("not_found", "No se encontró el archivo en Google Drive.", detail ?? "notFound");
  if (lastHttp === 403 || lastHttp === 401 || lastHttp === 400) {
    return fail("not_public", "Google Drive no permite descargar este archivo directamente desde la aplicación.", detail ?? "forbidden");
  }
  return fail("blocked", "Google Drive no permite la descarga directa desde la aplicación en este navegador.", detail);
}
