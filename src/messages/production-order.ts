export const PRODUCTION_LABEL = "Producción";
export const PRODUCTION_PANEL_TITLE = "Panel de producción";
export const PRODUCTION_HISTORY_TITLE = "Historial de Producción";
export const PRODUCTION_HISTORY_PAGE_TITLE = "Historial de producción";
export const PRODUCTION_ORDERS_LABEL = "Órdenes de producción";
export const PRODUCTION_ORDER_LABEL = "Orden de producción";
export const ORDER_LABEL = "Orden";
export const PRODUCTION_ORDER_CREATE_TITLE = "Crear Orden de producción";
export const ACTIVE_PRODUCTION_ORDER_NOT_FOUND_MESSAGE = "Error: Orden de producción activa no encontrada";
export const PRODUCTION_ORDER_NOT_FOUND_MESSAGE = (productionOrderId: number) =>
  `Orden de producción con ID ${productionOrderId} no encontrada`;
export const PRODUCTION_ORDER_DELETE_TITLE = "Eliminar Orden de producción";
export const PRODUCTION_ORDER_DELETE_MESSAGE = "¿Estás seguro que quieres eliminar la Orden de producción?";
export const PRODUCTION_ORDER_DELETED_MESSAGE = "Orden de producción eliminada";
export const PRODUCTION_ORDER_RESTORE_TITLE = "Restaurar Orden de producción";
export const PRODUCTION_ORDER_RESTORE_MESSAGE = "¿Estás seguro que quieres restaurar la Orden de producción?";
export const PRODUCTION_ORDER_RESTORED_MESSAGE = "Orden de producción restaurada";
export const PRODUCTION_ORDER_ASSIGNED_MESSAGE = "Orden de producción asignada";
export const PRODUCTION_ORDER_PRIORITIZED_MESSAGE = "Orden de producción priorizada";
export const ASSIGN_PRODUCTION_ORDER_REQUIRES_STOP_MESSAGE =
  "Para asignar una nueva Orden de producción, primero debes detener la Orden activa";
export const NEXT_PRODUCTION_ORDER_STARTS_ON_STOP_MESSAGE = (productionOrderId: number) =>
  `Al detener la Orden activa empezará la Orden de producción ${productionOrderId}`;
export const ASSIGN_PRODUCTION_ORDER_NO_ACTIVE_MACHINE_MESSAGE =
  "No se puede asignar la Orden de producción: no hay Máquina activa en el modo usuario";
export const NO_QUEUED_PRODUCTION_ORDERS_MESSAGE = "No hay órdenes de producción en la cola";
export const NO_PRODUCTIONS_MESSAGE = "No hay producciones registradas";
export const UNITS_TO_PRODUCE_LABEL = "Unidades a fabricar";
export const QUANTITY_TO_PRODUCE_LABEL = "Cantidad a fabricar";
export const UNITS_PRODUCED_LABEL = "Unidades fabricadas";
export const STOP_PRODUCTION_ORDER_TITLE = "Detener Orden de producción";
export const LABEL_NOT_PRINTED_TITLE = "Etiqueta no impresa";
export const MACHINE_ASSIGNED_MESSAGE = "Máquina asignada";
export const MACHINE_UNASSIGNED_MESSAGE = "Máquina desasignada";
export const ASSIGN_LABEL = "Asignar";
export const getAssignToMachineLabel = (machineName: string) => `${ASSIGN_LABEL} a ${machineName}`;
export const PRODUCTION_STATUS_PENDING_TOOLTIP_MESSAGE = "El artículo está pendiente de comenzar su producción";
export const PRODUCTION_STATUS_IN_PRODUCTION_TOOLTIP_MESSAGE = "El artículo está siendo fabricado en alguna máquina";
export const PRODUCTION_STATUS_PENDING_TREATMENT_TOOLTIP_MESSAGE =
  "El artículo ha sido fabricado y tiene piezas pendientes de enviar al tratamiento";
export const PRODUCTION_STATUS_IN_TREATMENT_TOOLTIP_MESSAGE = "El artículo tiene piezas en el tratamiento";
export const PRODUCTION_STATUS_COMPLETED_TOOLTIP_MESSAGE =
  "El artículo ha sido fabricado y, si lo requiere, ha vuelto del tratamiento";
export const PRODUCTION_STATUS_SELL_ORDER_LINE_DELETED_TOOLTIP_MESSAGE =
  "La Línea del Pedido de venta ha sido eliminada";
export const PRODUCTION_STATUS_SELL_ORDER_DELETED_TOOLTIP_MESSAGE = "El Pedido de venta ha sido eliminado";
export const PRODUCTION_STATUS_DELETED_TOOLTIP_MESSAGE = "La orden de producción no debe ser fabricada";
export const QUEUE_LABEL = "Cola";
export const QUEUE_TITLE_PREFIX = "Cola de producción de";
export const PRODUCTION_ORDER_QUEUE_DESCRIPTION =
  "Las Órdenes de producción superiores son más prioritarias que las inferiores. Esta tabla sólo muestra las Órdenes de producción asignadas a esta máquina.";
export const AVAILABLE_PRODUCTION_ORDERS_TITLE = "Órdenes disponibles";
export const NO_AVAILABLE_PRODUCTION_ORDERS_MESSAGE = "No hay órdenes de producción disponibles para esta máquina";
export const ADD_TO_QUEUE_LABEL = "Añadir a la cola";
export const PRODUCTION_ORDER_QUEUED_MESSAGE = "Orden de producción añadida a la cola";
export const REMOVE_FROM_QUEUE_LABEL = "Quitar de la cola";
export const REMOVE_LABEL = "Quitar";
export const REMOVE_FROM_QUEUE_DESCRIPTION =
  "La Orden de producción dejará de estar en la cola de esta Máquina. Podrás volver a añadirla desde Órdenes disponibles.";
export const PRODUCTION_ORDER_REMOVED_FROM_QUEUE_MESSAGE = "Orden de producción quitada de la cola";
export const ACTIVE_PRODUCTION_ORDER_NOT_REMOVED_FROM_QUEUE_MESSAGE = (
  machineName: string,
  productionOrderId: number,
) =>
  `La Máquina "${machineName}" está produciendo la Orden de producción ${productionOrderId}, detenla antes de quitarla de la cola`;
export const STOP_PRODUCTION_LABEL = "Detener producción";
export const PRINT_LABEL_LABEL = "Imprimir etiqueta";
export const NO_LABEL_PRINTED_MESSAGE =
  "No se ha impreso ninguna etiqueta para las unidades fabricadas. ¿Quieres detener la producción igualmente?";
export const PRODUCTION_ORDER_CREATED_MESSAGE = "Orden de producción creada";
export const PRODUCTION_ORDER_EDITED_MESSAGE = "Orden de producción editada";
export const PRODUCTION_ORDER_STOPPED_MESSAGE = "Orden de producción detenida";
export const MACHINE_PRODUCTION_ORDER_VALIDATION_ERROR_MESSAGE = "Error al validar la Orden de producción";
export const QUALITY_CONTROL_LABEL = "Control de calidad";
export const URGENT_LABEL = "Urgente";
export const QUALITY_CHECK_SAVED_MESSAGE = "Control de calidad guardado";
export const QUALITY_CHECK_MEASUREMENT_LABEL = "Medición";
export const REGISTER_QUALITY_CHECK_LABEL = "Registrar medición";
export const NO_PART_FEATURES_MESSAGE = "El Artículo no tiene Características";
export const NEW_QUALITY_CHECK_TITLE = "Registrar control de calidad";
export const SELL_ORDER_LINE_NOT_OF_PART_MESSAGE = (sellOrderLineId: number, partId: number) =>
  `La Línea de pedido de venta ${sellOrderLineId} no es del Artículo ${partId}`;
export const PRODUCTION_ORDER_NOT_ASSIGNABLE_MESSAGE = (productionOrderId: number, status: string) =>
  `La Orden de producción ${productionOrderId} no se puede asignar a una Máquina, su estado es "${status}"`;
export const PRODUCTION_ORDER_TAG_GENERATED_MESSAGE = "Etiqueta de Orden de producción generada";
export const OPEN_PRODUCTION_ORDER_LABEL = "Abrir Orden de producción";
export const ASSIGN_ANOTHER_MACHINE_LABEL = "Asignar otra Máquina";
export const UNASSIGN_MACHINE_LABEL = "Desasignar Máquina";
export const ASSIGNED_MACHINE_LABEL = "Máquina asignada";
export const PRODUCING_MACHINE_LABEL = "Máquina que la está fabricando";
export const PRODUCED_MACHINE_LABEL = "Máquina que la fabricó";
export const MOVE_TO_QUEUE_START_LABEL = "Mover al principio de la cola";
export const START_PRODUCTION_LABEL = "Empezar a fabricar";
export const PRODUCTION_ORDERS_COUNT_LABEL = (count: number) => `${count} órdenes`;
export const PRODUCTION_ORDER_LINK_LABEL = (id: number) => `Orden ${id}`;
