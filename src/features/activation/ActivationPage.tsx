import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
  getStatus,
  releaseActivation,
  reserveActivation,
  type BlockedReason,
  type ReserveOk
} from "../../lib/activation";
import { deletePendingByActivation, findActiveByActivation, quickCheck } from "../../lib/idb";
import { clearReservation, readReservation, saveReservation } from "../../lib/reservation";
import { formatDate, STATUS_STYLE } from "../../lib/status";
import { Badge, ErrorBox, Spinner } from "../../components/ui";
import { ClientShell } from "./ClientShell";
import SavePanel from "./SavePanel";
import IosGuide from "./IosGuide";
import { isIosBrowserTab } from "../../lib/platform";
import { planOpen } from "../../lib/connection";
import type { DeliveryMode } from "../../lib/types";

const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

type View =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "blocked"; reason: BlockedReason }
  | { kind: "ready"; name: string; description: string; expiresAt: string; mode: DeliveryMode; slotsLeft: number; onlineAvailable: boolean; full: boolean }
  | { kind: "reserving" }
  | { kind: "reserved"; info: ReserveOk }
  | { kind: "lapsed" }
  | { kind: "offline" }
  | { kind: "damaged" };

const BLOCKED: Record<BlockedReason, { title: string; body: string }> = {
  not_found: {
    title: "Enlace no válido",
    body: "Este enlace no existe o está incompleto. Escanea de nuevo el código QR o acerca tu teléfono al chip."
  },
  expired: {
    title: "Enlace vencido",
    body: "Este enlace de activación ya venció. Pide a quien te lo entregó que genere uno nuevo."
  },
  revoked: {
    title: "Enlace revocado",
    body: "Este enlace fue cancelado. Si crees que es un error, pide uno nuevo a quien te lo entregó."
  },
  consumed: {
    title: "Enlace ya utilizado",
    body: "Este documento ya alcanzó el máximo de teléfonos permitidos. Si cambiaste de teléfono o perdiste tus datos, pide a quien te lo entregó que libere un cupo o genere una nueva activación."
  },
  chip_inactive: {
    title: "Documento no disponible",
    body: "Este documento está desactivado temporalmente. Contacta a quien te lo entregó."
  },
  reserved_by_other: {
    title: "Activación en curso",
    body: "Otro dispositivo está activando este enlace en este momento. Espera unos minutos y vuelve a intentarlo."
  }
};

export default function ActivationPage() {
  const { token = "" } = useParams();
  const activationKey = token.slice(0, 16);
  const navigate = useNavigate();
  const [view, setView] = useState<View>({ kind: "loading" });
  const needsIosGuide = isIosBrowserTab();
  const [ackSafari, setAckSafari] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);

  const load = useCallback(async () => {
    if (!TOKEN_RE.test(token)) {
      setView({ kind: "blocked", reason: "not_found" });
      return;
    }
    setView({ kind: "loading" });

    // 1) ¿Este teléfono ya tiene el documento de este enlace? Se abre guardado, con o sin Internet.
    let local: Awaited<ReturnType<typeof findActiveByActivation>>;
    try {
      local = await findActiveByActivation(activationKey);
    } catch {
      local = undefined; // sin almacenamiento disponible: se continúa con el flujo normal
    }
    const plan = planOpen({ hasLocal: !!local, online: navigator.onLine });
    if (plan === "open-local" && local) {
      if (await quickCheck(local.id)) {
        navigate(`/library/${local.id}`, { replace: true });
      } else {
        setView({ kind: "damaged" });
      }
      return;
    }

    // 2) Sin documento guardado y sin conexión: no se puede abrir (ni guardar ni leer en línea).
    if (plan === "need-internet") {
      setView({ kind: "offline" });
      return;
    }

    // Si el cliente ya tenía una reserva vigente (recargó o cerró la página), la retoma.
    const stored = readReservation(token);
    if (stored) {
      const r = await reserveActivation(token, stored);
      if (r.ok) {
        setView({ kind: "reserved", info: r });
        return;
      }
      if (r.code === "error") {
        setView({ kind: "error", message: r.message ?? "Ocurrió un error inesperado." });
        return;
      }
      clearReservation(token);
    }

    let plan2: ReturnType<typeof planOpen>;
    const s = await getStatus(token);
    if (s.kind === "error") {
      setView({ kind: "error", message: s.message });
    } else if (s.kind === "blocked") {
      if (s.reason !== "reserved_by_other") void deletePendingByActivation(activationKey).catch(() => undefined);
      setView({ kind: "blocked", reason: s.reason });
    } else if (!s.chipActive) {
      setView({ kind: "blocked", reason: "chip_inactive" });
    } else if (
      (plan2 = planOpen({ hasLocal: false, online: true, mode: s.mode, slotsLeft: s.slotsLeft, onlineAvailable: s.onlineAvailable })) === "open-online"
    ) {
      // Chip «solo en línea», o «ambas» y este teléfono no tiene cupo: se abre en línea automáticamente.
      navigate(`/view/${token}`, { replace: true, state: { reason: s.mode === "both" ? "no-slot" : "online-chip" } });
    } else if (plan2 === "blocked") {
      setView({ kind: "blocked", reason: "consumed" });
    } else {
      setView({
        kind: "ready",
        name: s.name,
        description: s.description,
        expiresAt: s.expiresAt,
        mode: s.mode,
        slotsLeft: s.slotsLeft,
        onlineAvailable: s.onlineAvailable,
        full: s.full
      });
    }
  }, [token, activationKey, navigate]);

  useEffect(() => {
    void load();
  }, [load]);

  // Si la conexión vuelve mientras se muestra un aviso de red, se reintenta solo. El aviso «online» del navegador puede
  // llegar antes de que la red esté lista, por eso se espera un momento y, si hace falta, se reintenta cada pocos segundos
  // (máximo 6 veces).
  const autoTries = useRef(0);
  useEffect(() => {
    if (view.kind !== "offline" && view.kind !== "error") {
      autoTries.current = 0;
      return;
    }
    let timer = 0;
    const attempt = () => {
      if (autoTries.current >= 6) return;
      autoTries.current += 1;
      void load();
    };
    const onOnline = () => {
      timer = window.setTimeout(attempt, 800);
    };
    window.addEventListener("online", onOnline);
    const poll = window.setInterval(() => {
      if (navigator.onLine) attempt();
    }, 5000);
    return () => {
      window.removeEventListener("online", onOnline);
      window.clearTimeout(timer);
      window.clearInterval(poll);
    };
  }, [view.kind, load]);

  async function start() {
    setView({ kind: "reserving" });
    const r = await reserveActivation(token, readReservation(token));
    if (r.ok) {
      saveReservation(token, r.reservationId);
      setView({ kind: "reserved", info: r });
    } else if (r.code === "online_only") {
      navigate(`/view/${token}`, { replace: true });
    } else if (r.code === "error") {
      setView({ kind: "error", message: r.message ?? "Ocurrió un error inesperado." });
    } else {
      setView({ kind: "blocked", reason: r.code });
    }
  }

  // Guardar en el teléfono; en iPhone/Safari primero se muestra la guía de instalación.
  function onSave() {
    if (needsIosGuide && !ackSafari) setGuideOpen(true);
    else void start();
  }

  const cancel = useCallback(
    async (info: ReserveOk) => {
      await releaseActivation(token, info.reservationId);
      clearReservation(token);
      await deletePendingByActivation(activationKey).catch(() => undefined);
      await load();
    },
    [token, activationKey, load]
  );

  const onBlocked = useCallback(
    (reason: BlockedReason) => {
      clearReservation(token);
      void deletePendingByActivation(activationKey).catch(() => undefined);
      setView({ kind: "blocked", reason });
    },
    [token, activationKey]
  );

  const onLapsed = useCallback(() => {
    clearReservation(token);
    setView({ kind: "lapsed" });
  }, [token]);

  return (
    <ClientShell>
      {view.kind === "loading" && <Spinner />}
      {view.kind === "reserving" && <Spinner label="Preparando tu activación…" />}

      {view.kind === "error" && (
        <div className="card space-y-4">
          <ErrorBox message={view.message} />
          <button type="button" className="btn btn-primary w-full" onClick={() => void load()}>Reintentar</button>
          <Link to="/library" className="btn btn-secondary w-full">Ir a Mis documentos</Link>
        </div>
      )}

      {view.kind === "offline" && (
        <div className="card space-y-3 text-center">
          <h1 className="text-xl font-bold">Sin conexión</h1>
          <p className="text-slate-600">
            Este teléfono todavía no tiene este documento guardado. Para abrirlo (guardarlo o leerlo en línea) necesitas Internet.
            Se reintentará solo cuando vuelva la conexión.
          </p>
          <button type="button" className="btn btn-primary w-full" onClick={() => void load()}>Reintentar</button>
          <Link to="/library" className="btn btn-secondary w-full">Ir a Mis documentos</Link>
        </div>
      )}

      {view.kind === "damaged" && (
        <div className="card space-y-3 text-center">
          <h1 className="text-xl font-bold">Documento incompleto en este teléfono</h1>
          <p className="text-slate-600">
            Este enlace ya se activó aquí, pero el archivo guardado falta o está dañado. Pide a quien te lo entregó una nueva activación.
          </p>
          <Link to="/library" className="btn btn-secondary w-full">Ir a Mis documentos</Link>
        </div>
      )}

      {view.kind === "blocked" && (
        <div className="card space-y-3 text-center">
          <h1 className="text-xl font-bold">{BLOCKED[view.reason].title}</h1>
          <p className="text-slate-600">{BLOCKED[view.reason].body}</p>
          {view.reason === "consumed" && <Link to="/library" className="btn btn-primary w-full">Ver mis documentos</Link>}
          {view.reason === "reserved_by_other" && (
            <button type="button" className="btn btn-primary w-full" onClick={() => void load()}>Reintentar</button>
          )}
        </div>
      )}

      {view.kind === "lapsed" && (
        <div className="card space-y-3 text-center">
          <h1 className="text-xl font-bold">La reserva venció</h1>
          <p className="text-slate-600">Pasó demasiado tiempo sin terminar. Tu enlace no se consumió: puedes empezar de nuevo.</p>
          <button type="button" className="btn btn-primary w-full" onClick={() => void load()}>Empezar de nuevo</button>
        </div>
      )}

      {view.kind === "ready" && (
        <>
          <div className="card space-y-2">
            <Badge className={view.full ? "bg-slate-200 text-slate-700" : STATUS_STYLE.pending}>
              {view.full ? "Cupos completos" : "Pendiente de activación"}
            </Badge>
            <h1 className="text-2xl font-bold">{view.name}</h1>
            {view.description && <p className="text-slate-600">{view.description}</p>}
            <p className="text-xs text-slate-500">Este enlace vence: {formatDate(view.expiresAt)}</p>
          </div>

          {view.mode === "offline" &&
            (needsIosGuide && !ackSafari ? (
              <IosGuide onContinue={() => setAckSafari(true)} />
            ) : (
              <div className="card space-y-3">
                <h2 className="font-semibold">Guarda tu documento en este teléfono</h2>
                <ol className="list-decimal space-y-1 pl-5 text-sm text-slate-600">
                  <li>Pulsa «Comenzar» y elige cómo guardarlo.</li>
                  <li>MotoBite guarda el PDF dentro de tu teléfono y comprueba que quedó completo.</li>
                  <li>Después podrás abrirlo siempre, incluso sin Internet.</li>
                </ol>
                <button type="button" className="btn btn-primary min-h-[56px] w-full text-base" onClick={() => void start()}>
                  Comenzar
                </button>
              </div>
            ))}

          {view.mode === "both" &&
            (guideOpen && needsIosGuide && !ackSafari ? (
              <IosGuide
                onContinue={() => {
                  setAckSafari(true);
                  setGuideOpen(false);
                  void start();
                }}
              />
            ) : (
              <div className="card space-y-3">
                <h2 className="font-semibold">¿Cómo quieres abrir tu documento?</h2>
                {!view.full ? (
                  <>
                    <button type="button" className="btn btn-primary min-h-[56px] w-full text-base" onClick={onSave}>
                      Guardar en este teléfono (sin conexión)
                    </button>
                    <p className="-mt-1 text-xs text-slate-500">Queda guardado en tu teléfono y lo abres siempre, incluso sin Internet.</p>
                  </>
                ) : (
                  <p className="text-sm text-slate-600">
                    Este documento ya ocupó el máximo de teléfonos para guardarlo. Puedes leerlo en línea, o pedir que liberen un cupo.
                  </p>
                )}
                {view.onlineAvailable && (
                  <>
                    <Link to={`/view/${token}`} className={`btn min-h-[56px] w-full text-base ${view.full ? "btn-primary" : "btn-secondary"}`}>
                      Abrir en línea (sin guardar)
                    </Link>
                    <p className="-mt-1 text-xs text-slate-500">No se guarda en tu teléfono y necesita Internet cada vez.</p>
                  </>
                )}
              </div>
            ))}
        </>
      )}

      {view.kind === "reserved" && (
        <div className="card">
          <SavePanel
            token={token}
            info={view.info}
            onBlocked={onBlocked}
            onCancel={() => void cancel(view.info)}
            onLapsed={onLapsed}
          />
        </div>
      )}
    </ClientShell>
  );
}
