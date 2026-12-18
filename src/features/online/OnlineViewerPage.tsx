import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { openOnline } from "../../lib/activation";
import { downloadFromDrive } from "../../lib/drive";
import { findActiveByActivation, quickCheck } from "../../lib/idb";
import { Spinner } from "../../components/ui";
import { ClientShell } from "../activation/ClientShell";
import PdfView from "../library/PdfView";

const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

type State =
  | { kind: "loading"; progress: number | null }
  | { kind: "blocked"; title: string; body: string; retry?: boolean }
  | { kind: "pdf"; blob: Blob; name: string }
  | { kind: "frame"; src: string; name: string };

const BLOCKED: Record<string, { title: string; body: string }> = {
  not_found: { title: "Enlace no válido", body: "Este enlace no existe o está incompleto. Escanea de nuevo el código QR o acerca tu teléfono al chip." },
  revoked: { title: "Enlace revocado", body: "Este enlace fue cancelado. Si crees que es un error, pide uno nuevo a quien te lo entregó." },
  expired: { title: "Enlace vencido", body: "Este enlace ya venció. Pide a quien te lo entregó que genere uno nuevo." },
  chip_inactive: { title: "Documento no disponible", body: "Este documento está desactivado temporalmente. Contacta a quien te lo entregó." }
};

function banner(reason: string | undefined) {
  return (
    <p className="rounded-lg bg-white/10 px-3 py-2 text-xs">
      {reason === "no-slot"
        ? "Este teléfono no tiene cupo para guardar el documento, así que se abre en línea. No se guarda y necesita Internet cada vez."
        : "Lectura en línea: este documento no se guarda en tu teléfono y necesita Internet cada vez que lo abras."}
    </p>
  );
}

// Lectura en línea (sin guardar): el PDF se descarga a la memoria del navegador y se muestra; no se escribe en el teléfono.
export default function OnlineViewerPage() {
  const { token = "" } = useParams();
  const navigate = useNavigate();
  const reason = (useLocation().state as { reason?: string } | null)?.reason;
  const [state, setState] = useState<State>({ kind: "loading", progress: null });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const ctrl = new AbortController();
    let cancelled = false;
    const set = (s: State) => {
      if (!cancelled) setState(s);
    };
    (async () => {
      if (!TOKEN_RE.test(token)) return set({ kind: "blocked", ...BLOCKED.not_found });
      // Si este teléfono ya tiene el documento guardado, se abre guardado (con o sin Internet).
      try {
        const local = await findActiveByActivation(token.slice(0, 16));
        if (local && (await quickCheck(local.id))) {
          navigate(`/library/${local.id}`, { replace: true });
          return;
        }
      } catch {
        /* sin almacenamiento: se sigue en línea */
      }
      if (!navigator.onLine) {
        return set({
          kind: "blocked",
          title: "Sin conexión",
          body: "Este documento se lee en línea: conéctate a Internet e inténtalo de nuevo. Si lo guardaste en este teléfono, ábrelo desde Mis documentos.",
          retry: true
        });
      }
      set({ kind: "loading", progress: null });
      const r = await openOnline(token);
      if (!r.ok) {
        if (r.code === "offline_only") {
          navigate(`/a/${token}`, { replace: true });
          return;
        }
        if (r.code === "error") return set({ kind: "blocked", title: "No se pudo conectar", body: r.message ?? "Inténtalo de nuevo.", retry: true });
        return set({ kind: "blocked", ...BLOCKED[r.code] });
      }
      const key = import.meta.env.VITE_GOOGLE_API_KEY;
      if (key && r.driveFileId) {
        const d = await downloadFromDrive(r.driveFileId, {
          apiKey: key,
          signal: ctrl.signal,
          onProgress: (rec, total) => set({ kind: "loading", progress: total ? rec / total : null })
        });
        if (d.ok) return set({ kind: "pdf", blob: d.blob, name: r.name });
        if (d.reason === "aborted") return;
        console.warn("Lectura en línea, descarga desde Drive:", d.reason, d.detail);
      }
      // Respaldo: visor de Drive incrustado (no necesita la clave de API).
      if (r.driveFileId) {
        return set({ kind: "frame", src: `https://drive.google.com/file/d/${encodeURIComponent(r.driveFileId)}/preview`, name: r.name });
      }
      set({ kind: "blocked", title: "No se pudo abrir", body: "No pudimos abrir este documento en línea. Contacta a quien te lo entregó." });
    })();
    return () => {
      cancelled = true;
      ctrl.abort();
    };
  }, [token, navigate, attempt]);

  // Si la conexión vuelve mientras se muestra el aviso, se reintenta solo.
  const retryable = state.kind === "blocked" && !!state.retry;
  useEffect(() => {
    if (!retryable) return;
    let timer = 0;
    const onOnline = () => {
      timer = window.setTimeout(() => setAttempt((n) => n + 1), 800);
    };
    window.addEventListener("online", onOnline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.clearTimeout(timer);
    };
  }, [retryable]);

  if (state.kind === "pdf") {
    return <PdfView blob={state.blob} title={state.name} backTo="/library" backLabel="← Mis documentos" allowDownload={false} banner={banner(reason)} />;
  }

  if (state.kind === "frame") {
    return (
      <div className="flex min-h-screen flex-col bg-slate-200">
        <header className="space-y-2 bg-brand-900 p-3 text-white">
          <div className="flex items-center justify-between gap-2">
            <Link to="/library" className="text-sm underline">← Mis documentos</Link>
            <span className="truncate text-sm font-semibold">{state.name}</span>
            <span className="w-4" />
          </div>
          {banner(reason)}
        </header>
        <iframe title={state.name} src={state.src} className="w-full flex-1" style={{ minHeight: "80vh" }} allow="fullscreen" referrerPolicy="no-referrer" />
      </div>
    );
  }

  return (
    <ClientShell>
      {state.kind === "loading" && (
        <div className="space-y-3">
          <Spinner label="Abriendo documento en línea…" />
          {state.progress !== null && (
            <div className="h-2 overflow-hidden rounded-full bg-slate-200">
              <div className="h-full bg-brand-500 transition-all" style={{ width: `${Math.round(state.progress * 100)}%` }} />
            </div>
          )}
        </div>
      )}
      {state.kind === "blocked" && (
        <div className="card space-y-3 text-center">
          <h1 className="text-xl font-bold">{state.title}</h1>
          <p className="text-slate-600">{state.body}</p>
          {state.retry && <button type="button" className="btn btn-primary w-full" onClick={() => setAttempt((n) => n + 1)}>Reintentar</button>}
          <Link to="/library" className="btn btn-secondary w-full">Ir a Mis documentos</Link>
        </div>
      )}
    </ClientShell>
  );
}
