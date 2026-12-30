export const MATERIALS_LABEL = "Materiales";
export const NO_MATERIALS_ASSIGNED_MESSAGE = "Sin materiales asignados";
export const MATERIAL_CREATE_TITLE = "Crear Material";
export const MATERIAL_DELETE_TITLE = "Eliminar Material";
export const MATERIAL_DELETE_MESSAGE = "¿Estás seguro que quieres eliminar el Material?";
export const MATERIAL_DELETED_MESSAGE = "Material eliminado";
export const MATERIAL_RESTORE_TITLE = "Restaurar Material";
export const MATERIAL_RESTORE_MESSAGE = "¿Estás seguro que quieres restaurar el Material?";
export const MATERIAL_RESTORED_MESSAGE = "Material restaurado";
export const SHOW_DELETED_MATERIALS_LABEL = "Ver Materiales eliminados";
export const RAW_MATERIAL_LABEL = "Materia prima";
export const RAW_MATERIAL_PRICE_LABEL = "Precio (€ / kg)";
export const RAW_MATERIAL_DENSITY_LABEL = "Densidad";
export const RAW_MATERIAL_CREATE_TITLE = "Crear Materia prima";
export const RAW_MATERIAL_EDIT_TITLE = "Editar Materia prima";
export const RAW_MATERIAL_EDIT_ERROR_TITLE = "Error al editar la Materia prima";
export const RAW_MATERIAL_FETCH_ERROR_MESSAGE = "Error al obtener los datos de la Materia prima";
export const RAW_MATERIAL_DELETE_TITLE = "Eliminar Materia prima";
export const RAW_MATERIAL_DELETE_MESSAGE = "¿Estás seguro que quieres eliminar la Materia prima?";
export const RAW_MATERIAL_DELETED_MESSAGE = "Materia prima eliminada";
export const RAW_MATERIAL_RESTORE_TITLE = "Restaurar Materia prima";
export const RAW_MATERIAL_RESTORE_MESSAGE = "¿Estás seguro que quieres restaurar la Materia prima?";
export const RAW_MATERIAL_RESTORED_MESSAGE = "Materia prima restaurada";
export const SHOW_DELETED_RAW_MATERIALS_LABEL = "Ver Materias primas eliminadas";
export const WIDTH_ROUND_HINT_MESSAGE = "Diametro exterior en el caso de barras redondas";
export const WIDTH_HEX_HINT_MESSAGE = "Distancia entre caras en caso de barras hexagonales o cuadradas";
export const MATERIAL_CREATED_MESSAGE = "Material creado";
export const RAW_MATERIAL_CREATED_MESSAGE = "Materia prima creada";
export const RAW_MATERIAL_EDITED_MESSAGE = "Materia prima editada";
export const INACTIVE_MATERIAL_DELETED_MESSAGE = "El Material ha sido eliminado";
export const INACTIVE_RAW_MATERIAL_DELETED_MESSAGE = "La Materia prima del Material ha sido eliminada";
export const RAW_MATERIAL_NAME_TAKEN_MESSAGE = "Existe una Materia Prima con el mismo nombre";
export const MATERIAL_COMBINATION_TAKEN_MESSAGE = "Existe un Material con la misma Materia Prima, Forma y ancho";
export const MATERIAL_NOT_FOUND_MESSAGE = (materialId: number) => `Material con ID ${materialId} no encontrado`;
export const MATERIAL_NOT_DELETED_MESSAGE = (materialId: number) =>
  `Material con ID ${materialId} no encontrado o no eliminado`;
export const RAW_MATERIAL_NOT_FOUND_MESSAGE = (rawMaterialId: number) =>
  `Materia Prima con ID ${rawMaterialId} no encontrada`;
export const RAW_MATERIAL_NOT_DELETED_MESSAGE = (rawMaterialId: number) =>
  `Materia Prima con ID ${rawMaterialId} no encontrada o no eliminada`;
export const MATERIAL_NOT_DELETED_STOCK_MESSAGE = "No se puede eliminar el Material porque tiene Lotes en stock";
export const RAW_MATERIAL_NOT_DELETED_STOCK_MESSAGE =
  "No se puede eliminar la Materia prima porque tiene Materiales con Lotes en stock";
