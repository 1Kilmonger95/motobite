import { useState } from "react";
import { downloadFromDrive, type DriveResult } from "../../lib/drive";
import { formatBytes } from "../../lib/pdf";
import type { Chip } from "../../lib/types";
import { ErrorBox } from "../../components/ui";

const API_KEY = import.meta.env.VITE_GOOGLE_API_KEY;

type Failure = Extract<DriveResult, { ok: false }>;

// Traduce el motivo técnico de Google a qué debe corregir el administrador.
function hint(r: Failure): string {
  switch (r.detail) {
    case "API_KEY_INVALID":
    case "keyInvalid":
      return "La clave de API no es válida. Revisa que la copiaste completa en la variable de GitHub y vuelve a ejecutar la Action.";
    case "SERVICE_DISABLED":
    case "accessNotConfigured":
      return "Falta habilitar «Google Drive API» en tu proyecto de Google Cloud (APIs y servicios → Biblioteca).";
    case "API_KEY_HTTP_REFERRER_BLOCKED":
      return "La clave está restringida a otro sitio. En Google Cloud, en «Restricciones de sitios web», agrega la dirección de este sitio (por ejemplo https://TU-USUARIO.github.io/*).";
    case "API_KEY_SERVICE_BLOCKED":
      return "La clave no permite Google Drive API. En «Restricciones de API», agrega Google Drive API.";
    case "fileNotDownloadable":
      return "Este archivo es un documento de Google (Docs, Sheets o Slides), no un PDF subido. Descárgalo como PDF y súbelo a Drive como archivo PDF.";
    case "downloadQuotaExceeded":
      return "Google limitó las descargas de este archivo por hoy. Inténtalo más tarde.";
    case "network":
      return "El navegador no pudo contactar a Google (bloqueador de anuncios, red o sin conexión).";
    case "notFound":
      return "No se encontró el archivo. Revisa el enlace del chip y que esté compartido como «Cualquier persona con el enlace».";
    case "html":
      return "Google devolvió una página en lugar del PDF: el archivo no está compartido como «Cualquier persona con el enlace».";
    default:
      break;
  }
  if (r.reason === "not_public") return "El archivo no está compartido como «Cualquier persona con el enlace», o la clave no tiene permiso. Revisa ambos.";
  if (r.reason === "not_pdf") return "Lo que se descargó no es un PDF válido. " + r.message;
  if (r.reason === "blocked") {
    return API_KEY
      ? "No se pudo completar la descarga directa. " + r.message
      : "Falta configurar la clave de API de Google: sin ella el navegador bloquea la descarga directa.";
  }
  return r.message;
}

export default function DriveTest({ chip }: { chip: Chip }) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: true; size: number } | { ok: false; text: string } | null>(null);

  async function run() {
    if (!chip.drive_file_id) {
      setResult({ ok: false, text: "No se detectó el ID del archivo en el enlace de Drive de este chip. Edita el chip y pega el enlace completo del PDF." });
      return;
    }
    setBusy(true);
    setResult(null);
    const r = await downloadFromDrive(chip.drive_file_id, { apiKey: API_KEY });
    setBusy(false);
    if (r.ok) setResult({ ok: true, size: r.blob.size });
    else {
      console.warn("Prueba de Drive:", r.reason, r.detail);
      setResult({ ok: false, text: hint(r) });
    }
  }

  return (
    <div className="card space-y-3">
      <h2 className="text-lg font-semibold">Descarga directa desde Drive</h2>
      <p className="text-sm text-slate-600">
        Comprueba, sin activar nada, si MotoBite puede descargar este PDF directamente.{" "}
        Clave de API de Google: <strong>{API_KEY ? "configurada" : "no configurada"}</strong>.
      </p>
      {!API_KEY && (
        <p className="text-xs text-slate-500">
          Sin clave, los clientes usan el respaldo (abrir Drive y elegir el PDF). Para activar la descarga directa sigue la guía
          docs/GOOGLE_DRIVE.md.
        </p>
      )}
      <button type="button" className="btn btn-secondary" onClick={() => void run()} disabled={busy}>
        {busy ? "Probando…" : "Probar descarga desde Drive"}
      </button>
      {result?.ok && (
        <p className="rounded-lg bg-emerald-50 p-3 text-sm font-semibold text-emerald-800">
          Descarga correcta: PDF válido de {formatBytes(result.size)}. Los clientes podrán descargarlo con un toque.
        </p>
      )}
      {result && !result.ok && <ErrorBox message={result.text} />}
    </div>
  );
}
