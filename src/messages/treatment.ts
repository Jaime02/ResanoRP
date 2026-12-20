export const TREATMENT_LABEL = "Tratamiento";
export const IN_TREATMENT_TITLE = "En tratamiento";
export const TREATMENT_HISTORY_TITLE = "Historial";
export const TREATMENT_HISTORY_EMPTY_MESSAGE = "Selecciona una fecha o un Artículo para ver el historial";
export const PENDING_TO_SEND_TITLE = "Pendiente de enviar";
export const NO_PARTS_IN_TREATMENT_MESSAGE = "No hay Artículos enviados al Tratamiento";
export const NO_PARTS_PENDING_TO_BE_DELIVERED_TO_TREATMENT_MESSAGE =
  "No hay Artículos pendientes de ser enviados al Tratamiento";
export const SEND_PART_TO_TREATMENT_WITHOUT_ORDER_TITLE = "Enviar Artículo al Tratamiento sin Orden de producción";
export const PARTS_SENT_TO_TREATMENT_MESSAGE = "Artículos enviados al Tratamiento";
export const PARTS_RECEIVED_FROM_TREATMENT_MESSAGE = "Artículos recibidos del Tratamiento";
export const PRODUCED_QUANTITY_LABEL = "Fabricadas";
export const SENT_QUANTITY_LABEL = "Enviadas";
export const WITHOUT_ORDER_LABEL = "Sin Orden";
export const RECEPTIONS_LABEL = "Recepciones";
export const RECEIVE_LABEL = "Recibir";
export const SEND_LABEL = "Enviar";
export const SEND_WITHOUT_ORDER_LABEL = "Enviar sin Orden";
export const SEND_TO_TREATMENT_LABEL = "Enviar al Tratamiento";
export const DELETE_RECEPTION_TITLE = "Eliminar recepción";
export const DELETE_RECEPTION_MESSAGE = "¿Estás seguro que quieres eliminar la recepción de estos Artículos?";
export const RECEPTION_DELETED_MESSAGE = "Recepción eliminada";
export const DELETE_SHIPMENT_TITLE = "Eliminar envío";
export const DELETE_SHIPMENT_MESSAGE = "¿Estás seguro que quieres eliminar el envío de estos Artículos al Tratamiento?";
export const SHIPMENT_DELETED_MESSAGE = "Envío eliminado";
export const PRODUCTION_ORDER_PART_WITHOUT_COATING_MESSAGE = (productionOrderId: number) =>
  `El Artículo de la Orden de producción ${productionOrderId} no lleva Tratamiento`;
export const PRODUCTION_ORDER_NOT_SENDABLE_MESSAGE = (productionOrderId: number, status: string) =>
  `La Orden de producción ${productionOrderId} no se puede enviar al Tratamiento, su estado es "${status}"`;
export const DELETED_PART_NOT_SENDABLE_MESSAGE = (description: string) => `El Artículo "${description}" está eliminado`;
export const PART_WITHOUT_COATING_MESSAGE = (partDescription: string) =>
  `El Artículo "${partDescription}" no lleva Tratamiento`;
export const SHIPMENT_PENDING_QUANTITY_EXCEEDED_MESSAGE = (treatmentShipmentId: number, pendingQuantity: number) =>
  `El envío ${treatmentShipmentId} solo tiene ${pendingQuantity} Artículos pendientes de recibir`;
export const SHIPMENT_WITH_RECEPTIONS_MESSAGE =
  "El envío ya tiene Artículos recibidos, elimina primero sus recepciones";
export const SEND_ALL_PENDING_LABEL = "Enviar todas las pendientes";
export const RECEIVE_ALL_PENDING_LABEL = "Recibir todas las pendientes";
export const TREATMENT_SHIPMENT_NOT_FOUND_MESSAGE = (treatmentShipmentId: number) =>
  `Envío al tratamiento con ID ${treatmentShipmentId} no encontrado`;
export const TREATMENT_RECEPTION_NOT_FOUND_MESSAGE = (treatmentReceptionId: number) =>
  `Recepción del tratamiento con ID ${treatmentReceptionId} no encontrada`;
