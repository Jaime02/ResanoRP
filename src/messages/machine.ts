export const MACHINE_FETCH_ERROR_TITLE = "Error al obtener la Máquina";
export const MACHINE_FETCH_ERROR_MESSAGE = "Error al obtener los datos de la Máquina";
export const MACHINE_CREATE_TITLE = "Crear Máquina";
export const MACHINE_DELETE_TITLE = "Eliminar Máquina";
export const MACHINE_DELETE_MESSAGE = "¿Estás seguro que quieres eliminar la Máquina?";
export const MACHINE_DELETED_MESSAGE = "Máquina eliminada";
export const MACHINE_RESTORE_TITLE = "Restaurar Máquina";
export const MACHINE_RESTORE_MESSAGE = "¿Estás seguro que quieres restaurar la Máquina?";
export const MACHINE_RESTORED_MESSAGE = "Máquina restaurada";
export const SHOW_DELETED_MACHINES_LABEL = "Ver Máquinas eliminadas";
export const MACHINE_MIN_DIAMETER_LABEL = "Diámetro mínimo";
export const MACHINE_MAX_DIAMETER_LABEL = "Diámetro máximo";
export const COMPATIBLE_MACHINES_LABEL = "Máquinas compatibles";
export const VIEW_MACHINES_LABEL = "Ver Máquinas";
export const MACHINE_EDIT_TITLE = "Editar Máquina";
export const MACHINE_CREATED_MESSAGE = "Máquina creada";
export const MACHINE_EDITED_MESSAGE = "Máquina editada";
export const MACHINE_DIAMETER_RANGE_ERROR_MESSAGE = "El diámetro máximo no puede ser menor que el mínimo";
export const MACHINE_NAME_TAKEN_MESSAGE = "Existe una Máquina con el mismo nombre";
export const OPEN_MACHINE_LABEL = "Abrir Máquina";
export const MACHINE_NOT_FOUND_MESSAGE = (machineId: number) => `Máquina con ID ${machineId} no encontrada`;
export const MACHINE_NOT_DELETED_MESSAGE = (machineId: number) =>
  `Máquina con ID ${machineId} no encontrada o no eliminada`;
export const MACHINE_WITHOUT_ACTIVE_PRODUCTION_ORDER_MESSAGE = (machineName: string) =>
  `La máquina "${machineName}" no tiene una orden de producción activa`;
export const PRODUCTION_ORDER_NOT_IN_MACHINE_QUEUE_MESSAGE = (productionOrderId: number, machineName: string) =>
  `La Orden de producción ${productionOrderId} no está en la cola de la Máquina "${machineName}"`;
