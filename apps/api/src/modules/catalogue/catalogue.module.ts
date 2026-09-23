import { Module } from "@nestjs/common";
import { BrandsController } from "./brands.controller.js";
import { CatalogueController } from "./catalogue.controller.js";
import { CatalogueService } from "./catalogue.service.js";
import { CategoriesController } from "./categories.controller.js";
import { ManufacturersController } from "./manufacturers.controller.js";
import { ReferencesService } from "./references.service.js";
import { TaxRatesController } from "./tax-rates.controller.js";
import { UnitsController } from "./units.controller.js";

/** Catalogue (§9) : produits et leurs référentiels. */
@Module({
  controllers: [CatalogueController, CategoriesController, BrandsController, ManufacturersController, UnitsController, TaxRatesController],
  providers: [CatalogueService, ReferencesService],
  exports: [CatalogueService, ReferencesService],
})
export class CatalogueModule {}
