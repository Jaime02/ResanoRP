export const DELIVERY_NOTES_LABEL = "Albaranes";
export const DELIVERY_NOTE_LABEL = "Albarán";
export const OPEN_DELIVERY_NOTE_LABEL = "Abrir Albarán";
export const DELIVERY_NOTES_COUNT_LABEL = (count: number) => `${count} albaranes`;
export const DELIVERY_NOTE_LINK_LABEL = (id: number) => `Albarán ${id}`;
export const DELIVERY_NOTE_NUMBER_LABEL = "Albarán Nº";
export const DELIVERY_NOTE_PRINT_NUMBER_LABEL = "Nº Albarán";
export const DELIVERY_NOTE_CREATE_TITLE = "Crear Albarán";
export const DELIVERY_NOTE_EDIT_TITLE = "Editar Albarán";
export const DELIVERY_NOTE_EDIT_ERROR_TITLE = "Error al editar el Albarán";
export const DELIVERY_NOTE_FETCH_ERROR_TITLE = "Error al obtener el Albarán";
export const DELIVERY_NOTE_FETCH_ERROR_MESSAGE = "Error al obtener los datos del Albarán";
export const DELIVERY_NOTE_DELETE_TITLE = "Eliminar Albarán";
export const DELIVERY_NOTE_NOT_FOUND_MESSAGE = (id: number) => `Albarán con ID ${id} no encontrado`;
export const DELIVERY_NOTE_DELETE_MESSAGE = "¿Estás seguro que quieres eliminar el Albarán?";
export const DELIVERY_NOTE_DELETED_MESSAGE = "Albarán eliminado";
export const DELIVERY_NOTE_DELETED_DESCRIPTION = (id: number) => `El albarán ${id} ha sido eliminado correctamente`;
export const DELIVERY_NOTE_NO_PARTS_MESSAGE = "El Albarán no tiene Artículos";
export const NO_PENDING_DELIVERY_NOTES_MESSAGE = "No hay Albaranes pendientes de facturar";
export const ADD_LINES_REQUIRES_DELIVERY_NOTE_MESSAGE = "Para añadir líneas al Albarán, primero debes crear el Albarán";
export const ADD_LINES_TO_DELIVERY_NOTE_TITLE = "Añadir líneas a un Albarán existente";
export const ADD_LINES_TO_DELIVERY_NOTE_INVOICED_MESSAGE =
  "Selecciona el Albarán al que añadir las líneas. Si su Factura está contabilizada o enviada, se marcará para contabilizarla y enviarla de nuevo";
export const ADD_LINES_TO_DELIVERY_NOTE_MESSAGE =
  "Selecciona el Albarán al que añadir las líneas. Los Albaranes de Facturas contabilizadas no se pueden modificar";
export const ADD_TO_DELIVERY_NOTE_LABEL = "Añadir a Albarán existente";
export const ADD_LINES_LABEL = "Añadir Líneas";
export const CANCEL_DELIVERY_NOTE_CREATION_TITLE = "Cancelar Albarán en creación";
export const CANCEL_DELIVERY_NOTE_CREATION_MESSAGE =
  "¿Estás seguro de que quieres cancelar la creación del Albarán? Se descartarán todas las líneas servidas";
export const PARTS_TO_SERVE_TITLE = "Artículos a servir";
export const LAST_DELIVERY_NOTES_TITLE = "Últimos Albaranes";
export const PENDING_SELL_ORDERS_FETCH_ERROR_TITLE = "Error al obtener Pedidos pendientes";
export const PENDING_SELL_ORDERS_FETCH_ERROR_MESSAGE = "Error al obtener los datos de los Pedidos pendientes";
export const PRINT_DELIVERY_NOTE_TITLE = "Imprimir Albarán";
export const PRINT_DELIVERY_NOTE_MESSAGE = "¿Quieres incluir los precios en el Albarán?";
export const PRINT_LABELS_TITLE = "Imprimir Etiquetas";
export const LABELS_LABEL = "Etiquetas";
export const DELIVERY_NOTE_LINE_CREATE_TITLE = "Crear línea";
export const DELIVERY_NOTE_LINE_DELETE_TITLE = "Eliminar Línea";
export const DELIVERY_NOTE_LINE_DELETE_MESSAGE = "¿Estás seguro que quieres eliminar la Línea?";
export const DELIVERY_NOTE_LINE_DELETED_MESSAGE = "Línea del Albarán eliminada";
export const DELIVERY_NOTE_LINE_PRICE_EDITED_MESSAGE = "Precio de la Línea del Albarán editado";
export const DELIVERY_NOTE_LINE_EDITED_MESSAGE = "Línea del Albarán editada";
export const DELIVERY_NOTE_LINE_VALIDATION_ERROR_MESSAGE = "Error al validar la línea del Albarán a editar";
export const DELIVERY_NOTE_LINE_CREATED_MESSAGE = "Línea de Albarán creada";
export const DELIVERY_NOTE_CREATED_MESSAGE = "Albarán creado";
export const DELIVERY_NOTE_EDITED_MESSAGE = "Albarán editado";
export const LINES_ADDED_TO_DELIVERY_NOTE_MESSAGE = "Líneas añadidas al Albarán";
export const INVOICED_DELIVERY_NOTE_SUFFIX_LABEL = " (Factura contabilizada)";
export const DISCARD_SERVED_LINES_LABEL = "Descartar líneas servidas";
export const WITHOUT_PRICES_LABEL = "Sin precios";
export const WITH_PRICES_LABEL = "Con precios";
export const PRINT_TWICE_LABEL = "Imprimir x2";
export const MERGE_TAG_SELL_ORDERS_LABEL = "Juntar Pedidos";
export function getPrintTagsConfirmationMessage(count: number) {
  return `Se van a imprimir ${count} etiquetas, es correcto?`;
}
export const SERVED_QUANTITY_LABEL = "Cantidad servida";
export const ADD_LABEL_GROUP_LABEL = "Añadir grupo de Etiquetas";
export const TAGS_QUANTITY_MISMATCH_MESSAGE =
  "La cantidad total de las etiquetas no es igual a la de las líneas servidas";
export const TAGS_SELL_ORDER_QUANTITY_MISMATCH_MESSAGE =
  "La cantidad de las etiquetas no es igual a la de las líneas servidas de este Pedido";
export const PENDING_QUANTITY_EXCEEDED_MESSAGE = (sellOrderLineId: number) =>
  `No se puede devolver lo que no se ha entregado en la Línea de pedido de venta ${sellOrderLineId}`;
export const SELL_ORDER_LINE_ALREADY_DELIVERED_MESSAGE = (sellOrderLineId: number) =>
  `La Línea de pedido de venta ${sellOrderLineId} ya está entregada por completo`;
export const SELL_ORDER_LINE_DELETED_NOT_DELIVERABLE_MESSAGE = (sellOrderLineId: number) =>
  `La Línea de pedido de venta ${sellOrderLineId} o su Pedido de venta están eliminados`;
export const ACCOUNTED_DELIVERY_NOTE_MESSAGE = (deliveryNoteId: number) =>
  `El Albarán ${deliveryNoteId} pertenece a una Factura contabilizada, solo el Administrador puede cambiar sus líneas`;
export const DELIVERY_NOTE_LINE_PRICE_ADMIN_ONLY_MESSAGE =
  "Solo el Administrador puede poner el precio de una Línea del Albarán";
export const SELL_ORDER_LINE_NOT_OF_CLIENT_MESSAGE = (sellOrderLineId: number) =>
  `La Línea de pedido de venta ${sellOrderLineId} no es del Cliente del Albarán`;
export const CLIENT_SPLITS_SELL_ORDERS_MESSAGE = "Este Cliente no admite Pedidos distintos en el mismo Albarán";
export const DELIVERY_NOTE_FILE_GENERATED_MESSAGE = "Albarán generado";
export const DELIVERY_DATE_IN_FUTURE_MESSAGE = "La fecha del Albarán no puede ser posterior a hoy";
export const DELIVERY_DATE_BEFORE_PREVIOUS_MESSAGE = (deliveryNoteId: number, deliveryDate: string) =>
  `La fecha no puede ser anterior a la del Albarán ${deliveryNoteId} (${deliveryDate})`;
export const DELIVERY_DATE_AFTER_NEXT_MESSAGE = (deliveryNoteId: number, deliveryDate: string) =>
  `La fecha no puede ser posterior a la del Albarán ${deliveryNoteId} (${deliveryDate})`;
export const DELIVERY_NOTE_NOT_A_GAP_MESSAGE = (deliveryNoteId: number) =>
  `El número ${deliveryNoteId} no es un hueco de la numeración de Albaranes`;
export const DELIVERY_NOTE_GAPS_WARNING_TITLE = "Hay huecos en la numeración de los Albaranes";
export const DELIVERY_NOTE_GAPS_WARNING_MESSAGE = "Crea un Albarán en cada número que falta:";
export const DELIVERY_NOTE_GAP_LABEL = (deliveryNoteId: number) => `Hueco ${deliveryNoteId}`;
export const NEXT_DELIVERY_NOTE_NUMBER_LABEL = "Siguiente número";
export const STAGE_LINE_LABEL = "Añadir al Albarán";
export const UNSTAGE_LINE_LABEL = "Quitar del Albarán";
export const REMOVE_LABEL_GROUP_LABEL = "Quitar grupo de Etiquetas";
