export const SELL_ORDERS_LABEL = "Pedidos de venta";
export const VIEW_SELL_ORDERS_LABEL = "Ver Pedidos de venta";
export const SELL_ORDER_LABEL = "Pedido";
export const SELL_ORDER_CREATE_TITLE = "Crear Pedido de venta";
export const VIEW_SELL_ORDER_LABEL = "Ver Pedido";
export const NO_SELL_ORDER_MESSAGE = "No hay ningún pedido asociado";
export const SELL_ORDER_LOAD_ERROR_MESSAGE = "Error al cargar el Pedido de venta";
export const SELL_ORDER_DELETE_TITLE = "Eliminar Pedido de venta";
export const SELL_ORDER_DELETE_MESSAGE = "¿Estás seguro que quieres eliminar el Pedido de venta?";
export const SELL_ORDER_DELETED_MESSAGE = "Pedido de venta eliminado";
export const SELL_ORDER_RESTORE_TITLE = "Restaurar Pedido de venta";
export const SELL_ORDER_RESTORE_MESSAGE = "¿Estás seguro que quieres restaurar el Pedido de venta?";
export const SELL_ORDER_RESTORED_MESSAGE = "Pedido de venta restaurado";
export const SELL_ORDER_LINES_LABEL = "Líneas";
export const RECEPTION_DATE_LABEL = "Fecha de recepción";
export const CLIENT_REFERENCE_LABEL = "Referencia del Cliente";
export const CLIENT_REFERENCE_COLUMN_LABEL = "Referencia";
export const ADD_LINES_REQUIRES_SELL_ORDER_MESSAGE =
  "Para añadir líneas al Pedido de venta, primero debes crear el Pedido de venta";
export const VIEW_FILE_LABEL = "Ver Archivo";
export const REPLACE_SELL_ORDER_FILE_TITLE = "Reemplazar archivo";
export const REPLACE_SELL_ORDER_FILE_MESSAGE = "¿Reemplazar el archivo actual del Pedido de venta?";
export const getSellOrderFileUploadedAtLabel = (uploadedAt: string) => `Subido el ${uploadedAt}`;
export const DELETE_SELL_ORDER_FILE_TITLE = "Eliminar archivo";
export const DELETE_SELL_ORDER_FILE_MESSAGE = "¿Estás seguro de que deseas eliminar el archivo del Pedido de venta?";
export const SELL_ORDER_FILE_DELETED_MESSAGE = "Archivo eliminado";
export const SELL_ORDER_LINE_CREATE_TITLE = "Crear línea";
export const SELL_ORDER_LINE_DELETE_TITLE = "Eliminar Línea";
export const SELL_ORDER_LINE_DELETE_MESSAGE = "¿Estás seguro que quieres eliminar la Línea?";
export const SELL_ORDER_LINE_DELETED_MESSAGE = "Línea eliminada";
export const SELL_ORDER_LINE_RESTORE_TITLE = "Restaurar Línea";
export const SELL_ORDER_LINE_RESTORE_MESSAGE = "¿Estás seguro que quieres restaurar la Línea?";
export const SELL_ORDER_LINE_RESTORED_MESSAGE = "Línea restaurada";
export const SELL_ORDER_LINE_VALIDATION_ERROR_MESSAGE = "Error al validar la línea del Pedido de venta a editar";
export const SELL_ORDER_LINE_EDITED_MESSAGE = "Línea del Pedido de venta editada";
export const SELL_ORDER_LINE_QUANTITY_SIGN_CHANGED_MESSAGE = (sellOrderLineId: number) =>
  `La Línea de pedido de venta ${sellOrderLineId} no puede pasar de pedido a devolución ni al revés`;
export const REQUESTED_DELIVERY_DATE_LABEL = "Fecha de entrega solicitada";
export const SELL_ORDER_LINE_PENDING_SHIPMENT_TOOLTIP_MESSAGE = "La línea está pendiente de ser enviada al Cliente";
export const SELL_ORDER_LINE_PENDING_PRODUCTION_LABEL = "En cola";
export const SELL_ORDER_LINE_DELETED_TOOLTIP_MESSAGE = "La línea ha sido eliminada";
export const SELL_ORDER_LINE_PENDING_PRODUCTION_TOOLTIP_MESSAGE =
  "El Artículo está pendiente de comenzar su producción";
export const SELL_ORDER_LINE_IN_PRODUCTION_LABEL = "En producción";
export const SELL_ORDER_LINE_PRODUCTION_FINISHED_LABEL = "Fabricado";
export const SELL_ORDER_LINE_IN_PRODUCTION_TOOLTIP_MESSAGE = "El Artículo está siendo fabricado en alguna Máquina";
export const SELL_ORDER_LINE_PENDING_TREATMENT_LABEL = "Pendiente de tratamiento";
export const SELL_ORDER_LINE_PENDING_TREATMENT_TOOLTIP_MESSAGE =
  "El Artículo ha sido fabricado y tiene piezas pendientes de enviar al tratamiento";
export const SELL_ORDER_LINE_IN_TREATMENT_LABEL = "En tratamiento";
export const SELL_ORDER_LINE_IN_TREATMENT_TOOLTIP_MESSAGE = "El Artículo tiene piezas en el tratamiento";
export const SELL_ORDER_LINE_COMPLETED_TOOLTIP_MESSAGE =
  "El Artículo ha sido fabricado y, si lo requiere, ha vuelto del tratamiento";
export const SELL_ORDER_LINE_SHIPPED_TOOLTIP_MESSAGE = "El Artículo ha sido enviado al Cliente";
export const SELL_ORDER_LINE_ORDER_DELETED_LABEL = "Pedido eliminado";
export const SELL_ORDER_LINE_ORDER_DELETED_TOOLTIP_MESSAGE =
  "El Pedido de venta al que pertenece esta línea ha sido eliminado";
export const SELL_ORDER_STATUS_DELETED_TOOLTIP_MESSAGE =
  "El pedido de venta ha sido eliminado y no se pueden realizar acciones sobre él";
export const SELL_ORDER_STATUS_CLIENT_DELETED_LABEL = "Cliente eliminado";
export const SELL_ORDER_STATUS_CLIENT_DELETED_TOOLTIP_MESSAGE =
  "El cliente del pedido de venta ha sido eliminado y no se pueden realizar acciones sobre él";
export const SELL_ORDER_STATUS_PENDING_TOOLTIP_MESSAGE = "Ninguna línea del pedido ha sido completada";
export const SELL_ORDER_STATUS_COMPLETED_TOOLTIP_MESSAGE =
  "Todas las líneas del pedido han sido fabricadas y preparadas para ser enviadas al cliente";
export const PENDING_SELL_ORDERS_TITLE = "Pedidos pendientes";
export const PENDING_SELL_ORDERS_COPIED_MESSAGE = "Pedidos pendientes copiados";
export const PRINT_PENDING_SELL_ORDERS_TITLE = "Imprimir Pedidos pendientes";
export const PRINT_PENDING_SELL_ORDERS_MESSAGE = '¿Quieres incluir las columnas "Preparado" y "Fabricar"?';
export const SELECT_CLIENT_FOR_PENDING_SELL_ORDERS_MESSAGE = "Selecciona un Cliente para ver sus Pedidos pendientes";
export const NO_PENDING_SELL_ORDERS_MESSAGE = "No hay Pedidos pendientes";
export const NO_SELECTED_PARTS_MESSAGE = "No hay Artículos seleccionados";
export const DELIVERY_LABEL = "Entrega";
export const DELIVERY_DUE_LABEL = "Hoy o con retraso";
export const DELIVERY_THIS_WEEK_LABEL = "Esta semana";
export const DELIVERY_NEXT_WEEK_LABEL = "La semana que viene";
export const DELIVERY_LATER_LABEL = "Más adelante";
export const PREPARED_LABEL = "Preparado";
export const MANUFACTURE_LABEL = "Fabricar";
export const SELL_ORDER_NOTES_LABEL = "Notas:";
export const SELL_ORDER_REFERENCE_NOTES_LABEL = "Notas del Pedido";
export const SELL_ORDER_TITLE_LABEL = "Pedido de venta";
export const SELL_ORDER_CREATED_MESSAGE = "Pedido de venta creado";
export const SELL_ORDER_EDITED_MESSAGE = "Pedido de venta editado";
export const SELL_ORDER_REFERENCE_EXISTS_MESSAGE = "Existe un pedido con la misma referencia";
export const SELL_ORDER_REFERENCE_IN_USE_MESSAGE = "Esta referencia ya está en uso";
export const SELL_ORDER_LINE_CREATED_MESSAGE = "Línea de Pedido creada";
export const LINE_WITHOUT_REFERENCE_LABEL = "Línea sin Referencia";
export const SHOW_PREPARED_LINES_LABEL = "Mostrar líneas preparadas";
export const SHOW_TOTAL_QUANTITY_LABEL = "Mostrar cantidad total";
export const WITH_COLUMNS_LABEL = "Con columnas";
export const WITHOUT_COLUMNS_LABEL = "Sin columnas";
export const SELL_ORDER_REFERENCE_TAKEN_MESSAGE = "El Cliente ya tiene un Pedido de venta con esa referencia";
export const COPY_PENDING_SELL_ORDERS_LABEL = "Copiar Pedidos pendientes";
export const DELETED_SELL_ORDER_NOT_ASSIGNABLE_MESSAGE = "El Pedido de venta está eliminado";
export const SELL_ORDER_NOT_FOUND_MESSAGE = (sellOrderId: number) =>
  `Pedido de venta con ID ${sellOrderId} no encontrado`;
export const SELL_ORDER_NOT_DELETED_MESSAGE = (sellOrderId: number) =>
  `Pedido de venta con ID ${sellOrderId} no encontrado o no eliminado`;
export const SELL_ORDER_FILE_PATH_NOT_FOUND_MESSAGE = (sellOrderId: number) =>
  `No se encontró la ruta del archivo para el Pedido de venta con ID ${sellOrderId}`;
export const SELL_ORDER_LINE_NOT_FOUND_MESSAGE = (sellOrderLineId: number) =>
  `Línea del Pedido de venta con ID ${sellOrderLineId} no encontrada`;
export const SELL_ORDER_LINE_NOT_DELETED_MESSAGE = (sellOrderLineId: number) =>
  `Línea del Pedido de venta con ID ${sellOrderLineId} no encontrada o no eliminada`;
