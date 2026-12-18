import { useEffect, useState } from "react";
import type { DeliveryMode } from "./types";

// ¿Hay conexión? El navegador solo es fiable cuando dice «no»: si dice «sí» puede haber wifi sin Internet. Por eso las
// llamadas al servidor también manejan el fallo de red (aviso con «Reintentar») y no dependen solo de este valor.
export function isOnline(): boolean {
  return typeof navigator === "undefined" ? true : navigator.onLine;
}

export function useOnline(): boolean {
  const [online, setOnline] = useState(isOnline);
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
    };
  }, []);
  return online;
}

export type OpenPlan =
  | "open-local" // el teléfono ya tiene el documento guardado: se abre sin servidor, con o sin Internet
  | "ask-server" // con Internet pero aún no se conoce el modo del chip: hay que consultar al servidor
  | "open-online" // se abre en línea (chip «solo en línea», o «ambas» y este teléfono no tiene cupo)
  | "choose" // «ambas» con cupos libres: el cliente elige guardar o leer en línea
  | "save" // «guardar» con cupos libres
  | "need-internet" // no hay copia guardada y no hay conexión: no se puede abrir
  | "blocked"; // sin copia, con conexión, pero el chip no permite leer en línea y no quedan cupos

// Decide cómo abrir el documento al tocar el chip o escanear el QR.
export function planOpen(i: {
  hasLocal: boolean;
  online: boolean;
  mode?: DeliveryMode;
  slotsLeft?: number;
  onlineAvailable?: boolean;
}): OpenPlan {
  if (i.hasLocal) return "open-local";
  if (!i.online) return "need-internet";
  if (!i.mode) return "ask-server";
  const slots = i.slotsLeft ?? 0;
  switch (i.mode) {
    case "online":
      return i.onlineAvailable === false ? "blocked" : "open-online";
    case "both":
      return slots > 0 ? "choose" : i.onlineAvailable ? "open-online" : "blocked";
    case "offline":
      return slots > 0 ? "save" : "blocked";
  }
}
