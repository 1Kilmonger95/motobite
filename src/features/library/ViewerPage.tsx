import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { getBlob, getMeta } from "../../lib/idb";
import { Spinner } from "../../components/ui";
import PdfView from "./PdfView";

type State =
  | { kind: "loading" }
  | { kind: "error"; text: string }
  | { kind: "ok"; blob: Blob; name: string };

// Abre un documento guardado en este teléfono (funciona sin conexión).
export default function ViewerPage() {
  const { id = "" } = useParams();
  const [state, setState] = useState<State>({ kind: "loading" });

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const meta = await getMeta(id);
        const blob = await getBlob(id);
        if (cancelled) return;
        if (!meta || meta.status !== "active" || !blob) setState({ kind: "error", text: "No encontramos este documento en tu teléfono." });
        else setState({ kind: "ok", blob, name: meta.name });
      } catch {
        if (!cancelled) setState({ kind: "error", text: "No pudimos leer el documento guardado en tu teléfono." });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [id]);

  if (state.kind === "loading") return <div className="min-h-screen bg-slate-200"><Spinner label="Abriendo documento…" /></div>;
  if (state.kind === "error") {
    return (
      <div className="min-h-screen space-y-4 bg-slate-200 p-4">
        <div className="card text-sm text-red-800">{state.text}</div>
        <Link to="/library" className="btn btn-secondary w-full">← Mis documentos</Link>
      </div>
    );
  }
  return <PdfView blob={state.blob} title={state.name} backTo="/library" backLabel="← Mis documentos" allowDownload />;
}
