CREATE FUNCTION "keep_total_produced_quantity"() RETURNS trigger AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    UPDATE "production_order" SET "totalProducedQuantity" = "totalProducedQuantity" - OLD."quantity"
    WHERE "id" = OLD."productionOrderId";
  END IF;
  IF TG_OP <> 'DELETE' THEN
    UPDATE "production_order" SET "totalProducedQuantity" = "totalProducedQuantity" + NEW."quantity"
    WHERE "id" = NEW."productionOrderId";
  END IF;
  RETURN NULL;
END
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER "part_production_total_produced_quantity" AFTER INSERT OR UPDATE OR DELETE ON "part_production"
FOR EACH ROW EXECUTE FUNCTION "keep_total_produced_quantity"();
--> statement-breakpoint
CREATE FUNCTION "keep_total_sent_quantity"() RETURNS trigger AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    UPDATE "production_order" SET "totalSentQuantity" = "totalSentQuantity" - OLD."quantity"
    WHERE "id" = OLD."productionOrderId";
  END IF;
  IF TG_OP <> 'DELETE' THEN
    UPDATE "production_order" SET "totalSentQuantity" = "totalSentQuantity" + NEW."quantity"
    WHERE "id" = NEW."productionOrderId";
  END IF;
  RETURN NULL;
END
$$ LANGUAGE plpgsql;
--> statement-breakpoint
-- Not on an update of its received total, which would rewrite the Orden de producción on every reception
CREATE TRIGGER "treatment_shipment_total_sent_quantity"
AFTER INSERT OR DELETE OR UPDATE OF "quantity", "productionOrderId" ON "treatment_shipment"
FOR EACH ROW EXECUTE FUNCTION "keep_total_sent_quantity"();
--> statement-breakpoint
CREATE FUNCTION "keep_total_received_quantity"() RETURNS trigger AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    UPDATE "treatment_shipment" SET "totalReceivedQuantity" = "totalReceivedQuantity" - OLD."quantity"
    WHERE "id" = OLD."treatmentShipmentId";
  END IF;
  IF TG_OP <> 'DELETE' THEN
    UPDATE "treatment_shipment" SET "totalReceivedQuantity" = "totalReceivedQuantity" + NEW."quantity"
    WHERE "id" = NEW."treatmentShipmentId";
  END IF;
  RETURN NULL;
END
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER "treatment_reception_total_received_quantity" AFTER INSERT OR UPDATE OR DELETE ON "treatment_reception"
FOR EACH ROW EXECUTE FUNCTION "keep_total_received_quantity"();
--> statement-breakpoint
-- Without the part's lock, an Orden de producción created while its part got a coating read the part from before it,
-- and the part's trigger did not see the uncommitted order yet, so it kept "needsTreatment" false. Locked, the later of
-- the two waits for the other and reads it
CREATE FUNCTION "set_production_order_needs_treatment"() RETURNS trigger AS $$
BEGIN
  PERFORM FROM "part" WHERE "id" = NEW."partId" FOR SHARE;
  NEW."needsTreatment" := EXISTS (SELECT FROM "part" WHERE "id" = NEW."partId" AND "coatingId" IS NOT NULL);
  RETURN NEW;
END
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER "production_order_needs_treatment" BEFORE INSERT OR UPDATE OF "partId" ON "production_order"
FOR EACH ROW EXECUTE FUNCTION "set_production_order_needs_treatment"();
--> statement-breakpoint
CREATE FUNCTION "keep_production_orders_need_treatment"() RETURNS trigger AS $$
BEGIN
  UPDATE "production_order" SET "needsTreatment" = NEW."coatingId" IS NOT NULL WHERE "partId" = NEW."id";
  RETURN NULL;
END
$$ LANGUAGE plpgsql;
--> statement-breakpoint
-- Only when the part gains or loses its coating, not when it changes it for another one
CREATE TRIGGER "part_production_orders_need_treatment" AFTER UPDATE OF "coatingId" ON "part"
FOR EACH ROW WHEN ((OLD."coatingId" IS NULL) IS DISTINCT FROM (NEW."coatingId" IS NULL))
EXECUTE FUNCTION "keep_production_orders_need_treatment"();
--> statement-breakpoint
-- The seed of the tests, the reset of an environment and the RAIO import write in replica mode, which skips the
-- triggers that are not ALWAYS
ALTER TABLE "part_production" ENABLE ALWAYS TRIGGER "part_production_total_produced_quantity";
--> statement-breakpoint
ALTER TABLE "treatment_shipment" ENABLE ALWAYS TRIGGER "treatment_shipment_total_sent_quantity";
--> statement-breakpoint
ALTER TABLE "treatment_reception" ENABLE ALWAYS TRIGGER "treatment_reception_total_received_quantity";
--> statement-breakpoint
ALTER TABLE "production_order" ENABLE ALWAYS TRIGGER "production_order_needs_treatment";
--> statement-breakpoint
ALTER TABLE "part" ENABLE ALWAYS TRIGGER "part_production_orders_need_treatment";
