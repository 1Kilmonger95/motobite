import type { DeliveryMode } from "./types";

export const MODE_LABEL: Record<DeliveryMode, string> = {
  offline: "Guardar en el teléfono (funciona sin conexión)",
  online: "Solo lectura en línea (no se guarda)",
  both: "Ambas: el cliente elige"
};

export const MODE_SHORT: Record<DeliveryMode, string> = {
  offline: "Guardar en el teléfono",
  online: "Solo en línea",
  both: "Ambas"
};

export const MODE_HELP: Record<DeliveryMode, string> = {
  offline:
    "El PDF queda guardado en el teléfono y se abre sin Internet. El enlace se consume cuando se ocupan todos los teléfonos permitidos.",
  online:
    "El PDF se lee desde Drive y no se guarda. Hace falta Internet cada vez y el enlace no se consume; para quitar el acceso, revoca el enlace.",
  both: "El cliente elige: guardarlo en el teléfono (cuenta como un cupo) o leerlo en línea (sin límite de teléfonos)."
};
